import AccessKit
import Combine
import CryptoKit
import Foundation

/// Internal node quota metadata, independent of paid-account authorization.
struct AccessSubscriptionConfiguration: Decodable, Sendable {
    let subscriptionInfoURL: URL
    let allowedTestClient: String
    let expectedQuotaBytes: UInt64
    let trafficReset: String
    let nodeSHA256: String

    func validateEndpoint() throws {
        guard let parts = URLComponents(url: subscriptionInfoURL, resolvingAgainstBaseURL: false),
              parts.scheme == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.fragment == nil,
              parts.queryItems == [URLQueryItem(name: "format", value: "info")],
              !subscriptionInfoURL.lastPathComponent.isEmpty, parts.path != "/",
              !allowedTestClient.isEmpty, allowedTestClient.utf8.count <= 256,
              expectedQuotaBytes > 0, expectedQuotaBytes <= UInt64(Int64.max),
              ["daily", "never"].contains(trafficReset)
        else { throw AccessSubscriptionQueryError.invalid }
    }

    func validate(node: Data) throws {
        try validateEndpoint()
        guard nodeSHA256 == SHA256.hash(data: node).map({ String(format: "%02x", $0) }).joined()
        else { throw AccessSubscriptionQueryError.invalid }
    }
}

struct AccessSubscriptionUsage: Decodable, Equatable, Sendable {
    let sId: String
    let emails: [String]
    let uploadByte, downloadByte, totalByte: UInt64
    let expire: UInt64
    let enabled: Bool

    func validate(for configuration: AccessSubscriptionConfiguration) throws {
        let (_, overflow) = uploadByte.addingReportingOverflow(downloadByte)
        guard sId == configuration.subscriptionInfoURL.lastPathComponent,
              emails == [configuration.allowedTestClient], totalByte == configuration.expectedQuotaBytes,
              !overflow, expire <= 253_402_300_799 else { throw AccessSubscriptionQueryError.invalid }
    }

    var usedBytes: UInt64 { uploadByte + downloadByte }
    var remainingBytes: UInt64 { totalByte > usedBytes ? totalByte - usedBytes : 0 }
    var permitsConnection: Bool {
        enabled && remainingBytes > 0 && (expire == 0 || TimeInterval(expire) > Date.now.timeIntervalSince1970)
    }
}

enum AccessSubscriptionQueryError: Error { case invalid, unavailable }

private final class SubscriptionRedirectGuard: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum AccessSubscriptionClient {
    /// Only the signed private descriptor chooses the origin. Ignore URLs in the info reply.
    static func nodes(_ configuration: AccessSubscriptionConfiguration, userID: String,
                      sessionConfiguration settings: URLSessionConfiguration = .ephemeral) async throws -> [AccessRealityVisionParameters] {
        try parseNodes(await nodeData(configuration, settings: settings), userID: userID)
    }

    static func alphaNodes(_ configuration: AccessSubscriptionConfiguration, userID: String) async throws -> [AccessInternalTestNode] {
        try parseAlphaNodes(await nodeData(configuration, settings: .ephemeral), userID: userID)
    }

    private static func nodeData(_ configuration: AccessSubscriptionConfiguration,
                                 settings: URLSessionConfiguration) async throws -> Data {
        try configuration.validateEndpoint()
        guard var parts = URLComponents(url: configuration.subscriptionInfoURL, resolvingAgainstBaseURL: false) else {
            throw AccessSubscriptionQueryError.invalid
        }
        parts.query = nil
        guard let url = parts.url else { throw AccessSubscriptionQueryError.invalid }
        return try await request(url, accept: "text/plain", settings: settings)
    }

    private static func nodeLines(_ data: Data) throws -> [Substring] {
        guard data.count <= 65_536 else { throw AccessSubscriptionQueryError.invalid }
        let compact = data.filter { ![9, 10, 13, 32].contains($0) }
        let decoded = Data(base64Encoded: compact) ?? data
        guard let text = String(data: decoded, encoding: .utf8) else { throw AccessSubscriptionQueryError.invalid }
        let lines = text.split(whereSeparator: \.isNewline)
        guard lines.count <= 128 else { throw AccessSubscriptionQueryError.invalid }
        return lines
    }

    static func parseAlphaNodes(_ data: Data, userID: String) throws -> [AccessInternalTestNode] {
        guard let identity = UUID(uuidString: userID) else { throw AccessSubscriptionQueryError.invalid }
        return try nodeLines(data).compactMap { line in
            let uri = String(line)
            guard let node = try? AccessInternalTestNode.parseSingleShareURI(uri),
                  node.testSubscriptionIdentity == identity else { return nil }
            return node
        }
    }

    static func parseNodes(_ data: Data, userID: String) throws -> [AccessRealityVisionParameters] {
        guard UUID(uuidString: userID) != nil else { throw AccessSubscriptionQueryError.invalid }
        var nodes: [AccessRealityVisionParameters] = []
        for line in try nodeLines(data) {
            // The existing iOS core admits Reality/Vision only. Other protocols are not candidates.
            guard line.lowercased().hasPrefix("vless://"),
                  let node = try? AccessLocalV2RayConfigLoader.parseShareURI(String(line)),
                  node.userID == userID.lowercased() else { continue }
            if !nodes.contains(node) { nodes.append(node) }
        }
        guard !nodes.isEmpty else { throw AccessSubscriptionQueryError.unavailable }
        return nodes
    }

    static func read(_ configuration: AccessSubscriptionConfiguration,
                     sessionConfiguration settings: URLSessionConfiguration = .ephemeral) async throws -> AccessSubscriptionUsage {
        try configuration.validateEndpoint()
        let data = try await request(configuration.subscriptionInfoURL, accept: "application/json", settings: settings)
        let usage = try JSONDecoder().decode(AccessSubscriptionUsage.self, from: data)
        try usage.validate(for: configuration)
        return usage
    }

    private static func request(_ url: URL, accept: String, settings: URLSessionConfiguration) async throws -> Data {
        settings.urlCache = nil
        settings.httpCookieStorage = nil
        settings.urlCredentialStorage = nil
        settings.timeoutIntervalForRequest = 10
        settings.timeoutIntervalForResource = 15
        let redirectGuard = SubscriptionRedirectGuard()
        let session = URLSession(configuration: settings, delegate: redirectGuard, delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)
        request.setValue(accept, forHTTPHeaderField: "Accept")
        request.setValue("Aegis-Alpha/1.0", forHTTPHeaderField: "User-Agent")
        let (bytes, response) = try await session.bytes(for: request, delegate: redirectGuard)
        guard let response = response as? HTTPURLResponse, response.statusCode == 200,
              response.url == url,
              accept != "application/json" || response.mimeType == "application/json" else { throw AccessSubscriptionQueryError.unavailable }
        // The info response also contains subscription URLs. Never log or persist it.
        var data = Data()
        for try await byte in bytes {
            guard data.count < 65_536 else { throw AccessSubscriptionQueryError.invalid }
            data.append(byte)
        }
        return data
    }
}

@MainActor
final class AccessSubscriptionUsageSession: ObservableObject {
    let isSelected: Bool
    let managesConnections: Bool
    private let configuration: AccessSubscriptionConfiguration?
    private let nodeUserID: String?
    private let fetchNodes: @Sendable (AccessSubscriptionConfiguration, String) async throws -> [AccessRealityVisionParameters]
    private var nodes: [AccessRealityVisionParameters] = []
    private var selectedNode: AccessRealityVisionParameters?
    private let fetchAlphaNodes: (@Sendable (AccessSubscriptionConfiguration, String) async throws -> [AccessInternalTestNode])?
    private let alphaRoutes: [AccessInternalTestNode]
    private let privateBetaAnchor: AccessRealityVisionParameters?
    private var selectedAlphaNode: AccessInternalTestNode?
    @Published private(set) var availableAlphaRouteIDs: Set<Int> = []
    @Published private(set) var availableConnectionCount = 0
    @Published private(set) var connectionsUnavailable = false
    private let fetch: @Sendable (AccessSubscriptionConfiguration) async throws -> AccessSubscriptionUsage
    @Published private(set) var snapshot: AccessSubscriptionUsage?
    @Published private(set) var receivedAt: Date?
    @Published private(set) var isRefreshing = false
    @Published private(set) var unavailable = false
    private var active = false
    private var generation = UUID()
    private var successfulGeneration: UUID?
    private var receivedUptime: TimeInterval?
    private var task: Task<Void, Never>?
    private var expiryTask: Task<Void, Never>?
    lazy var usageRefresh = AccessAccountUsageRefreshCoordinator(refresh: { [weak self] in self?.refresh() })
    var isStale: Bool {
        guard let receivedUptime else { return true }
        let age = ProcessInfo.processInfo.systemUptime - receivedUptime
        return unavailable || age < 0 || age > 15
    }

    convenience init(isSelected: Bool, configuration: AccessSubscriptionConfiguration?,
                     fetch: @escaping @Sendable (AccessSubscriptionConfiguration) async throws -> AccessSubscriptionUsage = { try await AccessSubscriptionClient.read($0) }) {
        self.init(isSelected: isSelected, configuration: configuration, managesConnections: false, fetch: fetch)
    }

    init(isSelected: Bool, configuration: AccessSubscriptionConfiguration?, managesConnections: Bool,
         nodeUserID: String? = nil,
         fetchNodes: @escaping @Sendable (AccessSubscriptionConfiguration, String) async throws -> [AccessRealityVisionParameters] = { try await AccessSubscriptionClient.nodes($0, userID: $1) },
         fetchAlphaNodes: (@Sendable (AccessSubscriptionConfiguration, String) async throws -> [AccessInternalTestNode])? = nil,
         alphaRoutes: [AccessInternalTestNode] = [],
         privateBetaAnchor: AccessRealityVisionParameters? = nil,
         fetch: @escaping @Sendable (AccessSubscriptionConfiguration) async throws -> AccessSubscriptionUsage = { try await AccessSubscriptionClient.read($0) }) {
        self.isSelected = isSelected
        self.configuration = configuration
        self.managesConnections = managesConnections
        self.nodeUserID = nodeUserID
        self.fetchNodes = fetchNodes
        self.fetchAlphaNodes = fetchAlphaNodes
        self.alphaRoutes = alphaRoutes
        self.privateBetaAnchor = privateBetaAnchor
        self.fetch = fetch
    }

    static func product(bundle: Bundle = .main, usesAlphaNodes: Bool = false,
                        alphaRoutes: [AccessInternalTestNode] = []) -> AccessSubscriptionUsageSession {
        let channel = bundle.object(forInfoDictionaryKey: "AegisAccessReleaseChannel") as? String
        guard ["dev", "alpha", "beta"].contains(channel ?? "") else {
            return .init(isSelected: false, configuration: nil)
        }
        if channel == "beta" {
            guard usesAlphaNodes, bundle.bundleIdentifier == "com.gcsa.aegis",
                  bundle.object(forInfoDictionaryKey: "AegisReleaseProfile") as? String == "beta",
                  bundle.object(forInfoDictionaryKey: "TFInternalTestingOnly") as? Bool == true,
                  let url = bundle.url(forResource: "AegisInternalBetaNodes", withExtension: "sealed")
            else { return .init(isSelected: false, configuration: nil) }
            struct PrivateRecord: Decodable {
                let anchor: String
                let subscription: AccessSubscriptionConfiguration
            }
            do {
                let bytes = try AccessExternalBetaEnvelope.resource(url)
                if bytes.starts(with: AccessExternalBetaEnvelope.unknownQuotaHeader)
                    || bytes.starts(with: AccessExternalBetaEnvelope.readyHeader) {
                    return .init(isSelected: false, configuration: nil)
                }
                let managed = UserDefaults.standard.dictionary(forKey: "com.apple.configuration.managed")
                let clear = try AccessExternalBetaEnvelope.read(bytes, internalBeta: true, grant: managed?["AegisBetaDeviceGrant"] as? String)
                let record = try JSONDecoder().decode(PrivateRecord.self, from: clear)
                try record.subscription.validate(node: Data(record.anchor.utf8))
                let anchor = try AccessLocalV2RayConfigLoader.parseSingleShareURI(record.anchor)
                guard let first = alphaRoutes.first, first.isWireIdentical(to: .realityVision(anchor))
                else { throw AccessSubscriptionQueryError.invalid }
                return .init(isSelected: true, configuration: record.subscription, managesConnections: true,
                             nodeUserID: anchor.userID, fetchAlphaNodes: AccessSubscriptionClient.alphaNodes,
                             alphaRoutes: alphaRoutes, privateBetaAnchor: anchor)
            } catch { return .init(isSelected: true, configuration: nil, managesConnections: true) }
        }
        // A bundled list and its quota must use the same signed anchor, including on Dev.
        let anchor = usesAlphaNodes
            ? bundle.url(forResource: "AegisPrivateTestNode", withExtension: "vless")?.path
            : AccessLocalV2RayConfigLoader.productPath(bundle: bundle)
        guard let path = anchor else {
            return .init(isSelected: false, configuration: nil)
        }
        let config: AccessSubscriptionConfiguration?
        var userID: String?
        do {
            guard let resource = bundle.url(forResource: "AegisPrivateTestSubscription", withExtension: "json") else {
                throw AccessSubscriptionQueryError.invalid
            }
            let data = try Data(contentsOf: resource)
            guard data.count <= 8192 else { throw AccessSubscriptionQueryError.invalid }
            let decoded = try JSONDecoder().decode(AccessSubscriptionConfiguration.self, from: data)
            try decoded.validate(node: Data(contentsOf: URL(fileURLWithPath: path)))
            let parameters = try AccessLocalV2RayConfigLoader.load(path: path).parameters
            userID = parameters.userID
            config = decoded
        } catch { config = nil }
        return .init(isSelected: true, configuration: config, managesConnections: true, nodeUserID: userID,
                     fetchAlphaNodes: usesAlphaNodes ? AccessSubscriptionClient.alphaNodes : nil,
                     alphaRoutes: alphaRoutes)
    }

    /// No static-node fallback: the account's current allowance and subscription must both succeed.
    func connectionParameters() async throws -> AccessRealityVisionParameters {
        try await refreshConnectionAllowance()
        guard let node = nodes.first else { throw AccessSubscriptionQueryError.unavailable }
        selectedNode = node
        return node
    }

    func authorizeAlphaNode(_ node: AccessInternalTestNode) async throws {
        try await refreshConnectionAllowance()
        guard isAvailableAlphaRoute(node) else { throw AccessSubscriptionQueryError.unavailable }
        selectedAlphaNode = node
    }

    private func isAvailableAlphaRoute(_ route: AccessInternalTestNode) -> Bool {
        availableAlphaRouteIDs.contains { alphaRoutes[$0].isWireIdentical(to: route) }
    }

    private static func matchesPublishedRoute(_ node: AccessInternalTestNode, signed: AccessInternalTestNode,
                                              privateBetaAnchor: AccessRealityVisionParameters?) -> Bool {
        if node.isWireIdentical(to: signed) { return true }
        guard let anchor = privateBetaAnchor, signed.isWireIdentical(to: .realityVision(anchor)),
              case .realityVision(let live) = node else { return false }
        // 3X-UI can select a different SNI, short ID, fingerprint and spider path on each export.
        // This binds the current entitlement to the signed client and relay key at the signed
        // endpoint. The publisher still dials with the entire signed route.
        return live.port == anchor.port && live.userID == anchor.userID
            && live.address.utf8.elementsEqual(anchor.address.utf8)
            && live.publicKey.utf8.elementsEqual(anchor.publicKey.utf8)
    }

    /// A bundled route may be shown as enabled or saved only while the current allowance still permits it.
    func isAlphaRouteSelectable(_ id: Int) -> Bool {
        !unavailable && snapshot?.permitsConnection == true && availableAlphaRouteIDs.contains(id)
    }

    private func scheduleAllowanceExpiry(for value: AccessSubscriptionUsage) {
        expiryTask?.cancel(); expiryTask = nil
        guard value.expire > 0 else { return }
        let expiry = TimeInterval(value.expire)
        expiryTask = Task { [weak self] in
            while true {
                let remaining = expiry - Date.now.timeIntervalSince1970
                if remaining <= 0 { break }
                do { try await Task.sleep(for: .seconds(min(remaining, 3600))) } catch { return }
            }
            guard let self, !Task.isCancelled else { return }
            self.expiryTask = nil
            self.revokeExpiredAllowance()
        }
    }

    private func revokeExpiredAllowance() {
        guard snapshot?.permitsConnection == false else { return }
        nodes = []
        availableAlphaRouteIDs = []
        availableConnectionCount = 0
        connectionsUnavailable = false
        objectWillChange.send()
    }

    private func refreshConnectionAllowance() async throws {
        guard active, managesConnections else { throw AccessSubscriptionQueryError.unavailable }
        guard let request = refresh() else { throw AccessSubscriptionQueryError.unavailable }
        let requestedGeneration = generation
        await request.value
        try Task.checkCancellation()
        guard generation == requestedGeneration, successfulGeneration == requestedGeneration,
              active, !unavailable, snapshot?.permitsConnection == true else { throw AccessSubscriptionQueryError.unavailable }
    }

    var permitsExistingConnection: Bool {
        let hasSelectedRoute = fetchAlphaNodes == nil
            ? selectedNode.map(nodes.contains) == true
            : selectedAlphaNode.map(isAvailableAlphaRoute) == true
        return !unavailable && hasSelectedRoute && snapshot?.permitsConnection == true
    }

    func setActive(_ value: Bool) {
        active = value && isSelected
        if !active {
            generation = UUID()
            task?.cancel(); task = nil
            isRefreshing = false
            // Suspending polling (including transient scene inactivity) is not revocation.
            // Keep the last validated connection; expiry and the next active read still apply.
        }
        usageRefresh.setActive(active)
    }

    @discardableResult
    func refresh() -> Task<Void, Never>? {
        guard active else { return nil }
        if let task { return task }
        guard let configuration else { unavailable = true; return nil }
        let token = UUID(); generation = token
        let fetch = fetch
        let alphaRoutes = alphaRoutes
        let privateBetaAnchor = privateBetaAnchor
        isRefreshing = true
        task = Task { [weak self] in
            do {
                let value = try await fetch(configuration)
                try value.validate(for: configuration)
                var candidates: [AccessRealityVisionParameters] = []
                var alphaRouteIDs: Set<Int> = []
                if self?.managesConnections == true, value.permitsConnection, let userID = self?.nodeUserID {
                    // Node failure leaves valid counters visible but never reuses an old connection list.
                    if let fetchAlphaNodes = self?.fetchAlphaNodes {
                        let published = (try? await fetchAlphaNodes(configuration, userID)) ?? []
                        alphaRouteIDs = Set(alphaRoutes.indices.filter { index in
                            published.contains {
                                Self.matchesPublishedRoute($0, signed: alphaRoutes[index],
                                                           privateBetaAnchor: index == 0 ? privateBetaAnchor : nil)
                            }
                        })
                    } else {
                        candidates = (try? await self?.fetchNodes(configuration, userID)) ?? []
                        candidates = candidates.filter { $0.userID == userID.lowercased() }
                    }
                }
                guard let self, self.active, self.generation == token, !Task.isCancelled else { return }
                self.nodes = candidates
                self.availableAlphaRouteIDs = alphaRouteIDs
                self.availableConnectionCount = candidates.count + alphaRouteIDs.count
                self.connectionsUnavailable = self.managesConnections && value.permitsConnection && self.availableConnectionCount == 0
                self.snapshot = value
                self.receivedAt = Date()
                self.receivedUptime = ProcessInfo.processInfo.systemUptime
                self.unavailable = false
                self.successfulGeneration = token
                self.scheduleAllowanceExpiry(for: value)
                self.task = nil; self.isRefreshing = false
                self.usageRefresh.didComplete(succeeded: true)
            } catch {
                guard let self, self.active, self.generation == token, !Task.isCancelled else { return }
                self.unavailable = true
                self.expiryTask?.cancel(); self.expiryTask = nil
                self.nodes = []
                self.availableAlphaRouteIDs = []
                self.availableConnectionCount = 0
                self.connectionsUnavailable = true
                self.task = nil; self.isRefreshing = false
                self.usageRefresh.didComplete(succeeded: false)
            }
        }
        return task
    }
}
