import AccessKit
import Foundation
import Network

// A separate session uses the system route, outside Aegis's WebKit stores and Access proxy.
enum AccessNetworkRegionLookup {
    enum Failure: Error { case unavailable, rateLimited(TimeInterval?) }

    private struct Reply: Decodable {
        struct Payload: Decodable {
            struct Location: Decodable {
                let countryCode: String?
                let normalizedCountryCode: String?
            }
            struct Consistency: Decodable { let locationCountry: String? }
            let ok: Bool
            let location: Location?
            let geoConsistency: Consistency?
        }
        let code: Int
        let data: Payload
    }

    private static let validCodes = Set(Locale.Region.isoRegions.map(\.identifier))

    static func region(in body: Data) throws -> AccessGeoSiteCache.Region {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let reply = try decoder.decode(Reply.self, from: body)
        guard reply.code == 0, reply.data.ok else { throw Failure.unavailable }
        let location = reply.data.location
        let normalized = try validated(location?.normalizedCountryCode)
        let consistency = try validated(reply.data.geoConsistency?.locationCountry)
        if let normalized, let consistency, normalized != consistency { throw Failure.unavailable }
        if let code = normalized ?? consistency { return code == "CN" ? .mainland : .outsideMainland }
        guard let raw = try validated(location?.countryCode), raw != "CN" else { throw Failure.unavailable }
        return .outsideMainland
    }

    private static func validated(_ code: String?) throws -> String? {
        guard let code else { return nil }
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.utf8.count == 2, trimmed.allSatisfy({ $0.isASCII && $0.isLetter })
        else { throw Failure.unavailable }
        let value = trimmed.uppercased()
        guard validCodes.contains(value) else { throw Failure.unavailable }
        return value
    }

    private final class Delegate: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }

        func urlSession(_ session: URLSession, task: URLSessionTask,
                        didReceive challenge: URLAuthenticationChallenge) async
            -> (URLSession.AuthChallengeDisposition, URLCredential?) {
            challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
                ? (.performDefaultHandling, nil) : (.cancelAuthenticationChallenge, nil)
        }

        func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge) async
            -> (URLSession.AuthChallengeDisposition, URLCredential?) {
            challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
                ? (.performDefaultHandling, nil) : (.cancelAuthenticationChallenge, nil)
        }
    }

    static func resolve(channel: AccessReleaseChannel) async throws -> AccessGeoSiteCache.Region {
        let host = channel == .dev || channel == .alpha ? "ip.erjinyi.com" : "ip.gcsa.com"
        let url = URL(string: "https://\(host)/api/ipasn?include_location=1")!
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 6
        configuration.timeoutIntervalForResource = 6
        let session = URLSession(configuration: configuration, delegate: Delegate(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(from: url)
        guard let http = response as? HTTPURLResponse else { throw Failure.unavailable }
        if http.statusCode == 429 {
            throw Failure.rateLimited(retryDelay(http.value(forHTTPHeaderField: "Retry-After")))
        }
        guard http.statusCode == 200 else { throw Failure.unavailable }
        var body = Data()
        for try await byte in bytes {
            guard body.count < 64 * 1024 else { throw Failure.unavailable }
            body.append(byte)
        }
        return try region(in: body)
    }

    private static func retryDelay(_ header: String?) -> TimeInterval? {
        guard let value = header?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        if let seconds = UInt(value) { return TimeInterval(seconds) }
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US_POSIX")
        date.timeZone = TimeZone(secondsFromGMT: 0)
        date.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return date.date(from: value).map { max(0, $0.timeIntervalSinceNow) }
    }
}

@MainActor
final class AccessNetworkRegionResolver {
    typealias Lookup = @Sendable () async throws -> AccessGeoSiteCache.Region
    enum State: Equatable { case idle, checking, resolved(AccessGeoSiteCache.Region), unavailable }

    private let lookup: Lookup
    private let uptime: () -> TimeInterval
    private let monitor: NWPathMonitor?
    private var path: NWPath?
    private var connected = false
    private var demand: () -> Bool = { false }
    private var nextAttempt: TimeInterval = 0
    private var rateLimit: TimeInterval = 0
    private var expires: TimeInterval = 0
    private var request: UUID?
    private var task: Task<Void, Never>?
    private(set) var appliedRegion: AccessGeoSiteCache.Region?
    private(set) var state: State = .idle
    var onChange: ((Bool) -> Void)?

    var currentRegion: AccessGeoSiteCache.Region? { uptime() < expires ? appliedRegion : nil }
    var currentState: State {
        if case .resolved = state, currentRegion == nil { return .idle }
        return state
    }

    init(lookup: @escaping Lookup, uptime: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
         monitorNetwork: Bool = true) {
        self.lookup = lookup
        self.uptime = uptime
        monitor = monitorNetwork ? NWPathMonitor() : nil
        monitor?.pathUpdateHandler = { [weak self] path in
            Task { @MainActor [weak self] in self?.applyPath(path) }
        }
        monitor?.start(queue: DispatchQueue(label: "aegis.network-region.path"))
    }

    deinit {
        monitor?.cancel()
        task?.cancel()
    }

    private func applyPath(_ path: NWPath) {
        guard self.path != path else { return }
        self.path = path
        networkChanged(connected: path.status == .satisfied)
    }

    func networkChanged(connected: Bool) {
        self.connected = connected
        cancel()
        nextAttempt = 0
        expires = 0
        publish(nil, state: demand() && !connected ? .unavailable : .idle, reconcile: appliedRegion != nil)
        start()
    }

    func setDemand(_ needed: @escaping () -> Bool) {
        demand = needed
        if demand() { start() }
        else if task != nil {
            cancel()
            publish(appliedRegion, state: currentRegion.map(State.resolved) ?? .idle, reconcile: false)
        }
    }

    func reset() {
        demand = { false }
        cancel()
        nextAttempt = 0
        expires = 0
        publish(nil, state: .idle, reconcile: false)
    }

    func retry() { start(force: true) }

    private func start(force: Bool = false) {
        guard task == nil, demand() else { return }
        guard connected else { publish(nil, state: .unavailable, reconcile: false); return }
        let now = uptime()
        guard now >= rateLimit, force || (currentRegion == nil && now >= nextAttempt) else { return }
        expires = 0
        let id = UUID()
        request = id
        let lookup = self.lookup
        task = Task { [weak self] in
            let result: Result<AccessGeoSiteCache.Region, Error>
            do { result = .success(try await lookup()) }
            catch { result = .failure(error) }
            guard !Task.isCancelled else { return }
            self?.complete(result, request: id)
        }
        publish(appliedRegion, state: .checking, reconcile: false)
    }

    private func complete(_ result: Result<AccessGeoSiteCache.Region, Error>, request id: UUID) {
        guard request == id else { return }
        task = nil
        request = nil
        guard demand() else {
            publish(appliedRegion, state: currentRegion.map(State.resolved) ?? .idle, reconcile: false)
            return
        }
        let now = uptime()
        switch result {
        case .success(let value):
            expires = now + 180
            publish(value, state: .resolved(value), reconcile: true)
        case .failure(let error):
            nextAttempt = now + 30
            if case AccessNetworkRegionLookup.Failure.rateLimited(let delay) = error {
                rateLimit = now + max(30, delay ?? 30)
            }
            // A same-path failure makes new routes unknown. Keep the last
            // applied policy for comparing already committed documents.
            publish(appliedRegion, state: .unavailable, reconcile: false)
        }
    }

    private func cancel() {
        task?.cancel()
        task = nil
        request = nil
    }

    private func publish(_ region: AccessGeoSiteCache.Region?, state: State, reconcile: Bool) {
        guard self.state != state || appliedRegion != region else { return }
        appliedRegion = region
        self.state = state
        onChange?(reconcile)
    }
}
