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

    // Officially assigned ISO 3166-1 alpha-2 codes from the ISO Online Browsing Platform.
    private static let validCodes = Set("""
        AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
        CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
        GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP
        KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT
        MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW
        SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG
        UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
        """.split(whereSeparator: \.isWhitespace).map(String.init))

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
    enum Change: Equatable { case state, invalidated, resolved, lookupFailed }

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
    private var previewRequest: UUID?
    private var previewOwnsTask = false
    private struct Preview {
        let eligible: () -> Bool
        let changed: (State) -> Void
    }
    private var previews: [UUID: Preview] = [:]
    private var pendingPreviewIDs: Set<UUID> = []
    private var hasEligiblePreview: Bool {
        pendingPreviewIDs.contains { previews[$0]?.eligible() == true }
    }
    private var expiryTask: Task<Void, Never>?
    private(set) var appliedRegion: AccessGeoSiteCache.Region?
    private(set) var state: State = .idle
    var onChange: ((Change) -> Void)?

    var currentRegion: AccessGeoSiteCache.Region? { uptime() < expires ? appliedRegion : nil }
    var currentState: State {
        if case .resolved = state, currentRegion == nil { return .idle }
        return state
    }

    init(lookup: @escaping Lookup, uptime: (() -> TimeInterval)? = nil,
         monitorNetwork: Bool = true) {
        self.lookup = lookup
        let clock = ContinuousClock()
        let start = clock.now
        self.uptime = uptime ?? {
            let elapsed = start.duration(to: clock.now).components
            return Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
        }
        monitor = monitorNetwork ? NWPathMonitor() : nil
        monitor?.pathUpdateHandler = { [weak self] path in
            Task { @MainActor [weak self] in self?.applyPath(path) }
        }
        monitor?.start(queue: DispatchQueue(label: "aegis.network-region.path"))
    }

    deinit {
        monitor?.cancel()
        task?.cancel()
        expiryTask?.cancel()
    }

    private func applyPath(_ path: NWPath) {
        guard self.path != path else { return }
        self.path = path
        networkChanged(connected: path.status == .satisfied || path.status == .requiresConnection)
    }

    func networkChanged(connected: Bool) {
        self.connected = connected
        cancelPreview()
        cancel()
        invalidateExpiry()
        nextAttempt = 0
        publish(nil, state: demand() && !connected ? .unavailable : .idle,
                change: appliedRegion == nil ? .state : .invalidated)
        start()
    }

    func setDemand(startIfNeeded: Bool = true, _ needed: @escaping () -> Bool) {
        demand = needed
        if !demand(), task != nil, !(request == previewRequest && hasEligiblePreview) {
            cancel()
            publish(appliedRegion, state: currentRegion.map(State.resolved) ?? .idle)
        } else if startIfNeeded { start() }
    }

    func reset() {
        demand = { false }
        if !(request == previewRequest && hasEligiblePreview) { cancel() }
        invalidateExpiry()
        nextAttempt = 0
        publish(nil, state: .idle)
    }

    func retry() { start(force: true) }

    func preview(id: UUID = UUID(), eligible: @escaping () -> Bool, changed: @escaping (State) -> Void) {
        guard eligible() else { changed(.unavailable); return }
        if pendingPreviewIDs.contains(id), task != nil, previewRequest == request { return }
        previews[id] = Preview(eligible: eligible, changed: changed)
        if let request, task != nil {
            if previewRequest != request { previewOwnsTask = false }
            previewRequest = request
            pendingPreviewIDs.insert(id)
            changed(.checking)
            return
        }
        guard connected, uptime() >= rateLimit else { changed(.unavailable); return }
        pendingPreviewIDs.insert(id)
        let requestID = UUID()
        previewRequest = requestID
        previewOwnsTask = true
        request = requestID
        let lookup = self.lookup
        task = Task { [weak self] in
            guard !Task.isCancelled else { return }
            guard self?.hasEligiblePreview == true else { self?.validatePreview(); return }
            let result: Result<AccessGeoSiteCache.Region, Error>
            do { result = .success(try await lookup()) }
            catch { result = .failure(error) }
            guard !Task.isCancelled else { return }
            self?.completePreview(result, request: requestID)
        }
        changed(.checking)
    }

    func cancelPreview(id: UUID) {
        guard let preview = previews.removeValue(forKey: id) else { return }
        pendingPreviewIDs.remove(id)
        preview.changed(.idle)
        if pendingPreviewIDs.isEmpty {
            let wasRunning = request == previewRequest && (previewOwnsTask || !demand())
            previewRequest = nil
            previewOwnsTask = false
            if wasRunning { cancel() }
        }
    }

    func cancelPreview() {
        let old = Array(previews.values)
        previews.removeAll()
        pendingPreviewIDs.removeAll()
        let wasRunning = request == previewRequest && (previewOwnsTask || !demand())
        previewRequest = nil
        previewOwnsTask = false
        if wasRunning { cancel() }
        for preview in old { preview.changed(.idle) }
    }

    func validatePreview() {
        for (id, preview) in previews where !preview.eligible() { cancelPreview(id: id) }
    }

    private func completePreview(_ result: Result<AccessGeoSiteCache.Region, Error>, request id: UUID) {
        guard previewRequest == id, request == id else { return }
        task = nil
        request = nil
        publishPreview(result)
        start()
    }

    private func publishPreview(_ result: Result<AccessGeoSiteCache.Region, Error>) {
        if case .failure(let error) = result,
           case AccessNetworkRegionLookup.Failure.rateLimited(let delay) = error {
            rateLimit = uptime() + max(30, delay ?? 30)
        }
        validatePreview()
        for id in pendingPreviewIDs {
            guard let preview = previews[id] else { continue }
            switch result {
            case .success(let region): preview.changed(.resolved(region))
            case .failure:
                nextAttempt = uptime() + 30
                preview.changed(.unavailable)
            }
        }
        pendingPreviewIDs.removeAll()
    }

    private func start(force: Bool = false) {
        guard task == nil, demand() else { return }
        guard connected else { publish(nil, state: .unavailable); return }
        let now = uptime()
        guard now >= rateLimit, force || (currentRegion == nil && now >= nextAttempt) else { return }
        invalidateExpiry()
        let id = UUID()
        request = id
        let lookup = self.lookup
        task = Task { [weak self] in
            guard !Task.isCancelled else { return }
            guard self?.demand() == true || self?.hasEligiblePreview == true else {
                self?.complete(.failure(AccessNetworkRegionLookup.Failure.unavailable), request: id)
                return
            }
            let result: Result<AccessGeoSiteCache.Region, Error>
            do { result = .success(try await lookup()) }
            catch { result = .failure(error) }
            guard !Task.isCancelled else { return }
            self?.complete(result, request: id)
        }
        publish(appliedRegion, state: .checking)
    }

    private func complete(_ result: Result<AccessGeoSiteCache.Region, Error>, request id: UUID) {
        guard request == id else { return }
        task = nil
        request = nil
        if previewRequest == id { publishPreview(result) }
        guard demand() else {
            publish(appliedRegion, state: currentRegion.map(State.resolved) ?? .idle)
            return
        }
        let now = uptime()
        switch result {
        case .success(let value):
            expires = now + 180
            expiryTask = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(180)) } catch { return }
                guard let self, self.currentRegion == nil, case .resolved = self.state else { return }
                self.publish(self.appliedRegion, state: .idle)
            }
            publish(value, state: .resolved(value), change: .resolved)
        case .failure(let error):
            nextAttempt = now + 30
            if case AccessNetworkRegionLookup.Failure.rateLimited(let delay) = error {
                rateLimit = now + max(30, delay ?? 30)
            }
            // A same-path failure makes new routes unknown. Keep the last
            // applied policy for comparing already committed documents.
            publish(appliedRegion, state: .unavailable, change: .lookupFailed)
        }
    }

    private func cancel() {
        task?.cancel()
        task = nil
        request = nil
    }

    private func invalidateExpiry() {
        expiryTask?.cancel()
        expiryTask = nil
        expires = 0
    }

    private func publish(_ region: AccessGeoSiteCache.Region?, state: State, change: Change = .state) {
        guard self.state != state || appliedRegion != region else { return }
        appliedRegion = region
        self.state = state
        onChange?(change)
    }
}
