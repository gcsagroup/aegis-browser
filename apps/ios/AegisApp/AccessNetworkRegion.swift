import AccessKit
import Foundation
import CoreText
import Network
import os

// A separate session uses the system route, outside Aegis's WebKit stores and Access proxy.
enum AccessNetworkRegionLookup {
    enum Failure: Error {
        case unavailable
        case rateLimited(untilEndpointUptime: TimeInterval)
        case injectedRateLimit(retryAfter: TimeInterval?)
        case coolingDown
    }
    private static let timeout: TimeInterval = 6
    fileprivate static let failureCooldown: TimeInterval = 30
    private static let processClockStart = ContinuousClock().now
    private static let endpointDeadlines = OSAllocatedUnfairLock(initialState: [String: TimeInterval]())

    fileprivate static var endpointUptime: TimeInterval {
        let elapsed = processClockStart.duration(to: ContinuousClock().now).components
        return Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
    }

    fileprivate static func rateLimitDuration(_ delay: TimeInterval?) -> TimeInterval {
        guard let delay, delay.isFinite else { return failureCooldown }
        return max(failureCooldown, delay)
    }

    struct Detection: Equatable, Sendable {
        let region: AccessGeoSiteCache.Region
        let countryCode: String?

        // A binary-only injected result cannot imply a country.
        init(region: AccessGeoSiteCache.Region, countryCode: String? = nil) {
            self.region = region
            self.countryCode = countryCode
        }
    }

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

    // Apple's real geographical territory leaves, excluding macroregions and
    // organizations. Snapshot once per process without network or location access.
    private static let validCodes = Set(Locale.Region.isoRegions.filter { region in
        region.identifier.utf8.count == 2
            && region.identifier.utf8.allSatisfy { (65...90).contains($0) }
            && region.containingRegion != nil && region.subRegions.isEmpty
    }.map(\.identifier))

    static func detection(in body: Data) throws -> Detection {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let reply = try decoder.decode(Reply.self, from: body)
        guard reply.code == 0, reply.data.ok else { throw Failure.unavailable }
        let location = reply.data.location
        let normalized = try validated(location?.normalizedCountryCode)
        let consistency = try validated(reply.data.geoConsistency?.locationCountry)
        if let normalized, let consistency, normalized != consistency { throw Failure.unavailable }
        if let code = normalized ?? consistency {
            return Detection(region: code == "CN" ? .mainland : .outsideMainland, countryCode: code)
        }
        guard let raw = try validated(location?.countryCode), raw != "CN" else { throw Failure.unavailable }
        return Detection(region: .outsideMainland, countryCode: raw)
    }

    fileprivate static func validated(_ code: String?) throws -> String? {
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

    static func resolve(channel: AccessReleaseChannel) async throws -> Detection {
        let host = channel == .dev || channel == .alpha ? "ip.erjinyi.com" : "ip.gcsa.com"
        let url = URL(string: "https://\(host)/api/ipasn?include_location=1")!
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout
        let session = URLSession(configuration: configuration, delegate: Delegate(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        try Task.checkCancellation()
        let blockedUntil = endpointDeadlines.withLock { deadlines -> TimeInterval? in
            guard let deadline = deadlines[host], endpointUptime < deadline else { return nil }
            return deadline
        }
        if let blockedUntil { throw Failure.rateLimited(untilEndpointUptime: blockedUntil) }
        let (bytes, response) = try await session.bytes(from: url)
        guard let http = response as? HTTPURLResponse else { throw Failure.unavailable }
        if http.statusCode == 429 {
            let observedAt = endpointUptime
            let delay = retryDelay(http.value(forHTTPHeaderField: "Retry-After"))
            let deadline = endpointDeadlines.withLock { deadlines in
                let deadline = max(deadlines[host] ?? 0, observedAt + rateLimitDuration(delay))
                deadlines[host] = deadline
                return deadline
            }
            throw Failure.rateLimited(untilEndpointUptime: deadline)
        }
        guard http.statusCode == 200 else { throw Failure.unavailable }
        var body = Data()
        for try await byte in bytes {
            guard body.count < 64 * 1024 else { throw Failure.unavailable }
            body.append(byte)
        }
        return try detection(in: body)
    }

    static func retryDelay(_ header: String?, now: Date = .now) -> TimeInterval? {
        guard let value = header?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
        if value.utf8.allSatisfy({ (48...57).contains($0) }) {
            guard let seconds = TimeInterval(value), seconds.isFinite else { return nil }
            return seconds
        }
        let date = DateFormatter()
        date.locale = Locale(identifier: "en_US_POSIX")
        date.timeZone = TimeZone(secondsFromGMT: 0)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = date.timeZone
        date.calendar = calendar
        // RFC 9110 HTTP-date also accepts the older RFC 850 and asctime forms.
        date.twoDigitStartDate = calendar.date(byAdding: .year, value: -50, to: now)
        for format in ["EEE, dd MMM yyyy HH:mm:ss 'GMT'", "EEEE, dd-MMM-yy HH:mm:ss 'GMT'",
                       "EEE MMM dd HH:mm:ss yyyy", "EEE MMM  d HH:mm:ss yyyy"] {
            date.dateFormat = format
            if let parsed = date.date(from: value), date.string(from: parsed) == value {
                return max(0, parsed.timeIntervalSince(now))
            }
        }
        return nil
    }
}

@MainActor
final class AccessNetworkRegionResolver {
    typealias Lookup = @Sendable () async throws -> AccessNetworkRegionLookup.Detection
    enum State: Equatable { case idle, checking, resolved(AccessGeoSiteCache.Region), unavailable }
    enum Change: Equatable { case state, invalidated, resolved, lookupFailed }

    private static let cacheLifetime = 180
    private static let failureCooldown = AccessNetworkRegionLookup.failureCooldown
    private let lookup: Lookup
    private let uptime: () -> TimeInterval
    private let endpointUptime: () -> TimeInterval
    private let monitor: NWPathMonitor?
    private var path: NWPath?
    private var connected = false
    private var demand: () -> Bool = { false }
    private var nextAttempt: TimeInterval = 0
    private var endpointRateLimit: TimeInterval = 0
    private var injectedRateLimit: TimeInterval = 0
    private var expires: TimeInterval = 0
    private var request: UUID?
    private var task: Task<Void, Never>?
    private var servesFormalDemand = false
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
    private var countryCode: String?
    private(set) var appliedRegion: AccessGeoSiteCache.Region?
    private(set) var state: State = .idle
    var onChange: ((Change) -> Void)?

    var currentCountryCode: String? {
        guard uptime() < expires, case .resolved = state else {
            return nil
        }
        return countryCode
    }

    var currentRegion: AccessGeoSiteCache.Region? { uptime() < expires ? appliedRegion : nil }
    var isRateLimited: Bool { endpointUptime() < endpointRateLimit || uptime() < injectedRateLimit }
    var currentState: State {
        if case .resolved = state, currentRegion == nil { return .idle }
        return state
    }

    init(lookup: @escaping Lookup, uptime: (() -> TimeInterval)? = nil,
         endpointUptime: (() -> TimeInterval)? = nil,
         monitorNetwork: Bool = true) {
        self.lookup = lookup
        self.endpointUptime = endpointUptime ?? { AccessNetworkRegionLookup.endpointUptime }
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
        cancel()
        invalidateExpiry()
        cancelPreview()
        nextAttempt = 0
        let blocked = !connected || isRateLimited
        publish(nil, state: demand() && blocked ? .unavailable : .idle,
                change: appliedRegion == nil ? .state : .invalidated)
        start()
    }

    func setDemand(startIfNeeded: Bool = true, _ needed: @escaping () -> Bool) {
        demand = needed
        if !demand() { discardUnneededRequest() }
        else if startIfNeeded { start() }
    }

    func reset() {
        demand = { false }
        servesFormalDemand = false
        if !hasEligiblePreview { cancel() }
        invalidateExpiry()
        nextAttempt = 0
        publish(nil, state: .idle)
    }

    func retry() { start(force: true) }

    func preview(id: UUID = UUID(), eligible: @escaping () -> Bool, changed: @escaping (State) -> Void) {
        guard eligible() else { changed(.unavailable); return }
        if pendingPreviewIDs.contains(id) { return }
        previews[id] = Preview(eligible: eligible, changed: changed)
        guard connected, !isRateLimited else { changed(.unavailable); return }
        pendingPreviewIDs.insert(id)
        if task == nil { launch() }
        changed(.checking)
    }

    func cancelPreview(id: UUID) {
        guard let preview = previews.removeValue(forKey: id) else { return }
        pendingPreviewIDs.remove(id)
        preview.changed(.idle)
        discardUnneededRequest()
    }

    private func cancelPreview() {
        let old = Array(previews.values)
        previews.removeAll()
        pendingPreviewIDs.removeAll()
        for preview in old { preview.changed(.idle) }
    }

    func validatePreview() {
        for (id, preview) in previews where !preview.eligible() { cancelPreview(id: id) }
    }

    private func publishPreview(_ result: Result<AccessNetworkRegionLookup.Detection, Error>) {
        let completed = pendingPreviewIDs
        pendingPreviewIDs.removeAll()
        for id in completed {
            guard let preview = previews[id], preview.eligible() else {
                cancelPreview(id: id)
                continue
            }
            switch result {
            case .success(let detection): preview.changed(.resolved(detection.region))
            case .failure: preview.changed(.unavailable)
            }
        }
    }

    private func start(force: Bool = false) {
        guard !servesFormalDemand, demand(), force || currentRegion == nil else { return }
        let now = uptime()
        guard connected, !isRateLimited else {
            invalidateExpiry()
            // A rate-limited path has no pending lookup to wait for. An offline
            // page can still wait for reconnection unless this was a manual retry.
            let change: Change = connected || force ? .lookupFailed : .state
            publish(appliedRegion, state: .unavailable, change: change)
            return
        }
        guard force || now >= nextAttempt else { return }
        invalidateExpiry()
        servesFormalDemand = true
        if task == nil { launch() }
        publish(appliedRegion, state: .checking)
    }

    private func launch() {
        let id = UUID()
        request = id
        let lookup = self.lookup
        task = Task { [weak self] in
            guard !Task.isCancelled else { return }
            if let self {
                self.validatePreview()
                self.discardUnneededRequest()
                guard self.request == id, !Task.isCancelled else { return }
                // A cancelled lookup may have observed a 429 after this task was queued.
                guard !self.isRateLimited else {
                    self.complete(.failure(AccessNetworkRegionLookup.Failure.coolingDown), request: id)
                    return
                }
            } else { return }
            let result: Result<AccessNetworkRegionLookup.Detection, Error>
            do { result = .success(try await lookup()) }
            catch { result = .failure(error) }
            // A reply can lose publication eligibility while still rate-limiting the endpoint.
            if case .failure(let error) = result { self?.recordRateLimit(error) }
            guard !Task.isCancelled else { return }
            self?.complete(result, request: id)
        }
    }

    private func recordRateLimit(_ error: Error) {
        switch error as? AccessNetworkRegionLookup.Failure {
        case .rateLimited(let deadline)?:
            endpointRateLimit = max(endpointRateLimit, deadline)
        case .injectedRateLimit(let delay)?:
            let deadline = uptime() + AccessNetworkRegionLookup.rateLimitDuration(delay)
            injectedRateLimit = max(injectedRateLimit, deadline)
        default:
            break
        }
    }

    private func complete(_ result: Result<AccessNetworkRegionLookup.Detection, Error>, request id: UUID) {
        guard request == id else { return }
        let formalResult = servesFormalDemand && demand()
        task = nil
        request = nil
        servesFormalDemand = false
        let now = uptime()
        publishPreview(result)
        guard formalResult else {
            if state == .checking { publish(appliedRegion, state: .idle) }
            return
        }
        switch result {
        case .success(let value):
            expires = now + TimeInterval(Self.cacheLifetime)
            expiryTask = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(Self.cacheLifetime)) } catch { return }
                guard let self, self.currentRegion == nil, case .resolved = self.state else { return }
                self.publish(self.appliedRegion, state: .idle)
            }
            publish(value.region, state: .resolved(value.region), change: .resolved, countryCode: value.countryCode)
        case .failure(let error):
            // A refused send must not prolong the wait across the 429 boundary.
            switch error as? AccessNetworkRegionLookup.Failure {
            case .rateLimited?, .injectedRateLimit?, .coolingDown?:
                break
            default:
                nextAttempt = now + Self.failureCooldown
            }
            // A same-path failure makes new routes unknown. Keep the last
            // applied policy for comparing already committed documents.
            publish(appliedRegion, state: .unavailable, change: .lookupFailed)
        }
    }

    private func discardUnneededRequest() {
        guard task != nil else { return }
        if servesFormalDemand && !demand() {
            servesFormalDemand = false
            publish(appliedRegion, state: .idle)
        }
        if !servesFormalDemand && !hasEligiblePreview {
            cancel()
            validatePreview()
        }
    }

    private func cancel() {
        task?.cancel()
        task = nil
        request = nil
        servesFormalDemand = false
    }

    private func invalidateExpiry() {
        expiryTask?.cancel()
        expiryTask = nil
        expires = 0
        countryCode = nil
    }

    private func publish(_ region: AccessGeoSiteCache.Region?, state: State, change: Change = .state,
                         countryCode: String? = nil) {
        // A refused request can finish coordinator demand without a state change.
        guard change == .lookupFailed || self.state != state || appliedRegion != region || self.countryCode != countryCode
        else { return }
        self.countryCode = countryCode
        appliedRegion = region
        self.state = state
        onChange?(change)
    }
}

// Uses the app's language locale, independent of the device's physical location.
struct AccessNetworkCountryPresentation {
    let name: String
    let text: String

    static let globalSymbol = "🌐"

    init?(countryCode: String?, locale: Locale,
          canRenderFlag: (String) -> Bool = AccessNetworkCountryPresentation.canRenderFlag) {
        guard let code = try? AccessNetworkRegionLookup.validated(countryCode),
              let name = locale.localizedString(forRegionCode: code), !name.isEmpty, name != code else { return nil }
        self.name = name
        let flag = String(String.UnicodeScalarView(code.unicodeScalars.compactMap {
            UnicodeScalar(127397 + $0.value)
        }))
        text = (canRenderFlag(flag) ? flag : Self.globalSymbol) + " " + name
    }

    // Check normal system emoji shaping. Multiple or missing glyphs use a globe
    // while preserving the localized territory name.
    static func canRenderFlag(_ flag: String) -> Bool {
        let font = CTFontCreateWithName("AppleColorEmoji" as CFString, 20, nil)
        let attributes = [NSAttributedString.Key(kCTFontAttributeName as String): font]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: flag, attributes: attributes))
        let runs = CTLineGetGlyphRuns(line) as NSArray
        // Verify the Core Foundation element type before bridging the array.
        guard runs.count == 1, CFGetTypeID(runs[0] as CFTypeRef) == CTRunGetTypeID(),
              let run = (runs as? [CTRun])?.first, CTRunGetGlyphCount(run) == 1 else { return false }
        var glyph: CGGlyph = 0
        CTRunGetGlyphs(run, CFRange(location: 0, length: 1), &glyph)
        return glyph != 0
    }
}
