import AccessKit
import Combine
import CryptoKit
import Foundation
import Security

struct AccessReadyBetaNodeState: Codable {
    struct Imported: Codable {
        let id: Int
        let uri: String
    }

    var removedPresets: Set<Int> = []
    var imports: [Imported] = []
    var selectedID: Int? = 0
}

struct AccessReadyBetaNodeStorage {
    let load: () throws -> AccessReadyBetaNodeState?
    let save: (AccessReadyBetaNodeState) throws -> Void

    static var keychain: Self {
        let item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.gcsa.aegis.ios.internal-beta-test-nodes.v1",
            kSecAttrAccount as String: "catalogue",
            kSecAttrSynchronizable as String: false
        ]
        return Self(load: {
            var request = item
            request[kSecReturnData as String] = true
            request[kSecMatchLimit as String] = kSecMatchLimitOne
            var result: CFTypeRef?
            let status = SecItemCopyMatching(request as CFDictionary, &result)
            if status == errSecItemNotFound { return nil }
            guard status == errSecSuccess, let data = result as? Data, data.count <= 160_000
            else { throw AccessTestNodeError.storageUnavailable }
            return try JSONDecoder().decode(AccessReadyBetaNodeState.self, from: data)
        }, save: { state in
            let encoder = JSONEncoder()
            encoder.outputFormatting = .withoutEscapingSlashes
            let data = try encoder.encode(state)
            guard data.count <= 160_000 else { throw AccessTestNodeError.storageUnavailable }
            let attributes: [String: Any] = [
                kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            ]
            var status = SecItemUpdate(item as CFDictionary, attributes as CFDictionary)
            if status == errSecItemNotFound {
                status = SecItemAdd(item.merging(attributes) { _, value in value } as CFDictionary, nil)
            }
            guard status == errSecSuccess else { throw AccessTestNodeError.storageUnavailable }
        })
    }
}

/// Bounded catalogue of test routes packaged for internal distribution.
@MainActor
final class AccessAlphaNodeCatalogue: ObservableObject {
    enum Source: String, Decodable, Equatable {
        case panel = "3x-ui"
        case downloads
    }

    private struct PackagedRoute: Decodable {
        let source: Source?
        let uri: String
        var quotaBytes: Int64? = nil
    }

    private struct InternalBetaRecord: Decodable {
        let routes: [PackagedRoute]
        let quota: String?
    }

    struct Entry: Identifiable, Equatable {
        let id: Int
        let protocolName: String
        let source: Source?
        let usesSubscription: Bool
        var quotaBytes: Int64? = nil
        /// Routes may share a protocol; the nonsecret ordinal tells them apart without exposing the relay.
        var displayName: String { "\(id + 1) · \(protocolName)" }
    }

    private static let fingerprintKey = "access.alpha.nodes.fingerprint.v1"
    private static let selectionKey = "access.alpha.nodes.selection.v1"
    static let shared = product()

    let isConfigured: Bool
    let isPrivateBeta: Bool
    let isExternalBeta: Bool
    let privateBetaQuotaUnknown: Bool
    let isReadyAlpha: Bool
    var isBetaCatalogue: Bool { isPrivateBeta || isExternalBeta }
    @Published private(set) var entries: [Entry] = []
    @Published private(set) var selectedIndex: Int?
    @Published private(set) var readyNodeSaveFailed = false
    private let defaults: UserDefaults
    private var candidates: [AccessInternalTestNode] = []
    private var fingerprint = ""
    private var revision = UUID()
    private var activeRevision: UUID?
    private let readyStorage: AccessReadyBetaNodeStorage?
    private var readyPresets: [AccessInternalTestNode] = []
    private var readyState: AccessReadyBetaNodeState?
    private var readyImportIDs: Range<Int> { readyPresets.count..<(readyPresets.count + 16) }
    fileprivate var selectionDidChange: (() -> Void)?

    var enablesWebsiteAcceleration: Bool { isConfigured && !entries.isEmpty }
    var routes: [AccessInternalTestNode] { candidates }
    var selectedEntry: Entry? { entries.first { $0.id == selectedIndex } }
    var managesReadyNodes: Bool { readyState != nil }
    var canRestoreReadyPresets: Bool { readyState?.removedPresets.isEmpty == false }

    static func product(bundle: Bundle = .main, defaults: UserDefaults = .standard,
                        readyStorage: AccessReadyBetaNodeStorage = .keychain) -> AccessAlphaNodeCatalogue {
        let channel = bundle.object(forInfoDictionaryKey: "AegisAccessReleaseChannel") as? String
        let profile = bundle.object(forInfoDictionaryKey: "AegisReleaseProfile") as? String
        let bundleID = bundle.bundleIdentifier
        let internalTesting = bundle.object(forInfoDictionaryKey: "TFInternalTestingOnly") as? Bool == true
        let beta = allowsBetaNodes(channel: channel, profile: profile, bundleID: bundleID, internalTesting: internalTesting)
        let external = !internalTesting && channel == "beta" && profile == "beta" && bundleID == "com.gcsa.aegis"
        let url = (external || beta) ? bundle.url(forResource: beta ? "AegisInternalBetaNodes" : "AegisExternalBetaNodes",
                                                   withExtension: "sealed") : nil
        let sealed = url.map { (try? AccessExternalBetaEnvelope.resource($0)) ?? Data() }
        let ready = sealed?.starts(with: AccessExternalBetaEnvelope.readyHeader) == true
        let managed = defaults.dictionary(forKey: "com.apple.configuration.managed")
        let clear: Data? = sealed.flatMap {
            if ready { return try? AccessExternalBetaEnvelope.openReadyInternal($0) }
            return try? AccessExternalBetaEnvelope.read($0, internalBeta: beta, grant: managed?["AegisBetaDeviceGrant"] as? String)
        }
        let alpha = allowsPackagedNodes(channel: channel, profile: profile, bundleID: bundleID)
            ? bundle.url(forResource: "AegisAlphaTestNodes", withExtension: "json") : nil
        let alphaData = alpha.map { (try? Data(contentsOf: $0, options: .mappedIfSafe)) ?? Data() }
        let preset = allowsReadyAlpha(channel: channel, profile: profile, bundleID: bundleID, internalTesting: internalTesting)
            ? bundle.url(forResource: "AegisInternalAlphaNodes", withExtension: "sealed") : nil
        let presetData = preset.map { url in
            guard alpha == nil,
                  bundle.url(forResource: "AegisPrivateTestNode", withExtension: "vless") == nil,
                  bundle.url(forResource: "AegisPrivateTestSubscription", withExtension: "json") == nil,
                  let bytes = try? AccessExternalBetaEnvelope.resource(url) else { return Data() }
            return (try? AccessExternalBetaEnvelope.openReadyInternal(bytes)) ?? Data()
        }
        // A present but locked, damaged or unprovisioned catalogue keeps routing closed.
        let available = sealed.map { _ in clear ?? Data() }
        let result = AccessAlphaNodeCatalogue(channel: channel, profile: profile, bundleID: bundleID, data: alphaData,
                                              privateBetaData: beta ? available : nil, externalBetaData: external ? available : nil,
                                              internalTesting: internalTesting, defaults: defaults,
                                              privateBetaQuotaUnknown: ready || (beta && sealed?.starts(with: AccessExternalBetaEnvelope.unknownQuotaHeader) == true),
                                              readyStorage: (ready || preset != nil) ? readyStorage : nil, readyAlphaData: presetData)
        result.enrollmentResource = ready ? nil : sealed
        return result
    }

    private(set) var enrollmentResource: Data?

    func enrollmentRequest() throws -> String {
        guard let resource = enrollmentResource, !resource.isEmpty else { throw AccessExternalBetaEnvelope.Failure.invalid }
        return try AccessBetaDeviceGrant.request(for: resource, key: AccessExternalBetaEnvelope.pairingKey().publicKey)
    }

    func acceptDeviceGrant(_ grant: String) throws {
        guard let bytes = enrollmentResource else { throw AccessExternalBetaEnvelope.Failure.invalid }
        let key = try AccessBetaDeviceGrant.receive(grant, resource: bytes, key: AccessExternalBetaEnvelope.pairingKey())
        _ = try AccessExternalBetaEnvelope.open(bytes, internalBeta: isPrivateBeta, provisionedKey: { key }, read: { nil })
    }

    private static func allowsPackagedNodes(channel: String?, profile: String?, bundleID: String?) -> Bool {
        (channel == "dev" || channel == "alpha") && profile == channel
            && ["com.gcsa.aegis", "com.gcsa.aegis.alpha.internal"].contains(bundleID ?? "")
    }

    private static func allowsBetaNodes(channel: String?, profile: String?, bundleID: String?, internalTesting: Bool) -> Bool {
        channel == "beta" && profile == "beta" && bundleID == "com.gcsa.aegis" && internalTesting
    }

    private static func allowsReadyAlpha(channel: String?, profile: String?, bundleID: String?, internalTesting: Bool) -> Bool {
        channel == "alpha" && profile == "alpha" && bundleID == "com.gcsa.aegis" && internalTesting
    }

    init(channel: String?, profile: String?, bundleID: String?, data: Data?, privateBetaData: Data? = nil, externalBetaData: Data? = nil,
         internalTesting: Bool = false, defaults: UserDefaults, privateBetaQuotaUnknown: Bool = false,
         readyStorage: AccessReadyBetaNodeStorage? = nil, readyAlphaData: Data? = nil) {
        self.defaults = defaults
        isPrivateBeta = Self.allowsBetaNodes(channel: channel, profile: profile, bundleID: bundleID,
                                           internalTesting: internalTesting) && privateBetaData != nil
        isExternalBeta = !internalTesting && channel == "beta" && profile == "beta" && bundleID == "com.gcsa.aegis" && externalBetaData != nil
        self.privateBetaQuotaUnknown = isPrivateBeta && privateBetaQuotaUnknown
        isReadyAlpha = Self.allowsReadyAlpha(channel: channel, profile: profile, bundleID: bundleID,
                                            internalTesting: internalTesting) && readyAlphaData != nil
        self.readyStorage = (isReadyAlpha || (isPrivateBeta && privateBetaQuotaUnknown) || isExternalBeta) ? readyStorage : nil
        let alphaData = Self.allowsPackagedNodes(channel: channel, profile: profile, bundleID: bundleID) ? data : nil
        let resource = isReadyAlpha ? readyAlphaData : (isExternalBeta ? externalBetaData : (isPrivateBeta ? privateBetaData : alphaData))
        isConfigured = resource != nil
        let ready = isReadyAlpha || self.readyStorage != nil
        let limit = (isPrivateBeta || ready) ? AccessExternalBetaEnvelope.internalPlaintextLimit : AccessExternalBetaEnvelope.cataloguePlaintextLimit
        guard let resource, resource.count <= limit else { return }
        let decoder = JSONDecoder()
        let inputs: [PackagedRoute]
        if isBetaCatalogue || isReadyAlpha {
            guard !isReadyAlpha || data == nil else { return }
            let usesRecord = isPrivateBeta || ready
            let record = usesRecord ? try? decoder.decode(InternalBetaRecord.self, from: resource) : nil
            let decoded = usesRecord ? record?.routes : try? decoder.decode([PackagedRoute].self, from: resource)
            guard let routes = decoded else { return }
            if ready {
                guard record?.quota == "unknown", routes.allSatisfy({ $0.quotaBytes == nil }) else { return }
            }
            if isPrivateBeta && !self.privateBetaQuotaUnknown {
                guard routes.first?.source == .panel, routes.allSatisfy({ $0.source != nil }) else { return }
            } else {
                guard routes.allSatisfy({ $0.source == nil && ($0.quotaBytes ?? 1) > 0 }) else { return }
            }
            inputs = routes
        } else {
            guard let links = try? decoder.decode([String].self, from: resource) else { return }
            inputs = links.map { PackagedRoute(source: nil, uri: $0) }
        }
        guard (1...16).contains(inputs.count) else { return }
        var loaded: [AccessInternalTestNode] = []
        var subscriptionIdentity: UUID?
        var displayed: [Entry] = []
        for (index, input) in inputs.enumerated() {
            let link = input.uri
            guard link.utf8.count <= 8_192,
                  let node = try? AccessInternalTestNode.parseSingleShareURI(link),
                  let user = node.testSubscriptionIdentity,
                  !loaded.contains(where: { $0.isWireIdentical(to: node) }) else { return }
            if node.kind == .vless,
               Self.protocolName(URLComponents(string: link)?.queryItems ?? []) == nil { return }
            if index == 0 {
                guard !isPrivateBeta || node.profileKey == .vlessRawReality else { return }
                subscriptionIdentity = user
            }
            // Only a distinct signed test identity can run independently of the default subscription.
            let usesSubscription = !isReadyAlpha && !isExternalBeta && !self.privateBetaQuotaUnknown && user == subscriptionIdentity
            guard isReadyAlpha || isBetaCatalogue || usesSubscription else { return }
            loaded.append(node)
            displayed.append(Entry(id: index, protocolName: node.protocolDisplayName, source: input.source,
                                   usesSubscription: usesSubscription,
                                   quotaBytes: isExternalBeta || self.privateBetaQuotaUnknown ? input.quotaBytes : nil))
        }
        if ready {
            let profiles: [AccessOutboundProfileKey] = [.vlessRawReality, .vlessRawTls, .vlessWsTls, .vmessWsTls,
                                                       .trojanRawTLS, .hysteria2, .vlessGrpcReality]
            guard loaded.map(\.profileKey) == profiles,
                  loaded.allSatisfy({ $0.endpoint.address.lowercased() == "test.webbash.eu.org" }) else { return }
        }
        if let storage = self.readyStorage {
            readyPresets = loaded
            do {
                if let saved = try storage.load() {
                    try applyReadyState(saved, persist: false)
                } else if isReadyAlpha,
                          let selection = legacySelection(fingerprint: Self.catalogueFingerprint(resource), count: loaded.count) {
                    let migrated = AccessReadyBetaNodeState(selectedID: selection)
                    try applyReadyState(migrated, persist: false)
                    do { try storage.save(migrated) }
                    catch { readyNodeSaveFailed = true }
                } else {
                    try applyReadyState(.init(), persist: false)
                }
            } catch { readyNodeSaveFailed = true }
            return
        }
        let selectionData: Data
        if isPrivateBeta {
            // The saved ordinal identifies a route. Refreshed allowance metadata can accompany the same route list.
            let encoder = JSONEncoder()
            encoder.outputFormatting = .withoutEscapingSlashes
            guard let routes = try? encoder.encode(["internalBetaRoutes": inputs.map(\.uri)]) else { return }
            selectionData = routes
        } else {
            selectionData = resource
        }
        fingerprint = Self.catalogueFingerprint(selectionData)
        candidates = loaded
        entries = displayed
        selectedIndex = legacySelection(fingerprint: fingerprint, count: loaded.count) ?? 0
    }

    private static func catalogueFingerprint(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func legacySelection(fingerprint: String, count: Int) -> Int? {
        guard defaults.string(forKey: Self.fingerprintKey) == fingerprint,
              let stored = defaults.object(forKey: Self.selectionKey) as? Int, (0..<count).contains(stored) else { return nil }
        return stored
    }

    private static func protocolName(_ items: [URLQueryItem]) -> String? {
        let type = items.first { $0.name == "type" }?.value
        let security = items.first { $0.name == "security" }?.value
        let flow = items.first { $0.name == "flow" }?.value
        switch (type, security, flow) {
        case ("tcp", "tls", "xtls-rprx-vision"): return "VLESS / TCP / TLS / Vision"
        case ("tcp", "reality", "xtls-rprx-vision"): return "VLESS / TCP / REALITY / Vision"
        case ("ws", "tls", nil): return "VLESS / WS / TLS"
        case ("grpc", "reality", nil): return "VLESS / gRPC / REALITY"
        default: return nil
        }
    }

    func select(_ index: Int) {
        guard entries.contains(where: { $0.id == index }), index != selectedIndex else { return }
        if var next = readyState {
            next.selectedID = index
            updateReadyState(next)
        } else {
            updateSelection(index)
            defaults.set(fingerprint, forKey: Self.fingerprintKey)
            defaults.set(index, forKey: Self.selectionKey)
        }
    }

    private func updateSelection(_ id: Int?) {
        guard selectedIndex != id else { return }
        selectedIndex = id
        revision = UUID()
        activeRevision = nil
        selectionDidChange?()
    }

    func importReadyNode(_ uri: String) throws {
        guard var next = readyState else { throw AccessTestNodeError.unavailable }
        let node = try AccessInternalTestNode.parseSingleShareURI(uri)
        guard !candidates.contains(where: { $0.isWireIdentical(to: node) }) else { throw AccessTestNodeError.conflict }
        if let preset = readyPresets.firstIndex(where: { $0.isWireIdentical(to: node) }) {
            next.removedPresets.remove(preset)
            if next.selectedID == nil { next.selectedID = preset }
        } else {
            let id = readyImportIDs.first { id in !next.imports.contains { $0.id == id } }
            guard let id else { throw AccessTestNodeError.unavailable }
            next.imports.append(.init(id: id, uri: uri))
            if next.selectedID == nil { next.selectedID = id }
        }
        try applyReadyState(next, persist: true)
    }

    func removeReadyNode(_ id: Int) {
        guard var next = readyState, entries.contains(where: { $0.id == id }) else { return }
        if readyPresets.indices.contains(id) {
            next.removedPresets.insert(id)
        } else {
            next.imports.removeAll { $0.id == id }
        }
        if next.selectedID == id { next.selectedID = next.removedPresets.contains(0) ? nil : 0 }
        updateReadyState(next)
    }

    func restoreReadyPresets() {
        guard var next = readyState, !next.removedPresets.isEmpty else { return }
        next.removedPresets = []
        if next.selectedID == nil { next.selectedID = 0 }
        updateReadyState(next)
    }

    private func updateReadyState(_ next: AccessReadyBetaNodeState) {
        do { try applyReadyState(next, persist: true) }
        catch { readyNodeSaveFailed = true }
    }

    private func applyReadyState(_ next: AccessReadyBetaNodeState, persist: Bool) throws {
        guard let readyStorage, next.removedPresets.isSubset(of: Set(readyPresets.indices)),
              next.imports.count <= readyImportIDs.count
        else { throw AccessTestNodeError.storageUnavailable }
        var ids = readyPresets.indices.filter { !next.removedPresets.contains($0) }
        var nodes = ids.map { readyPresets[$0] }
        var reconciled = next
        reconciled.imports = []
        var seenImportIDs: Set<Int> = []
        for item in next.imports {
            guard readyImportIDs.contains(item.id), seenImportIDs.insert(item.id).inserted,
                  let node = try? AccessInternalTestNode.parseSingleShareURI(item.uri) else {
                throw AccessTestNodeError.storageUnavailable
            }
            // A later bundle can promote an import to a preset. An explicitly
            // removed preset stays hidden, so keep an existing import in that case.
            if let preset = readyPresets.firstIndex(where: { $0.isWireIdentical(to: node) }),
               !next.removedPresets.contains(preset) {
                if reconciled.selectedID == item.id { reconciled.selectedID = preset }
                continue
            }
            guard !nodes.contains(where: { $0.isWireIdentical(to: node) }) else {
                throw AccessTestNodeError.storageUnavailable
            }
            reconciled.imports.append(item)
            ids.append(item.id)
            nodes.append(node)
        }
        if let selectedID = reconciled.selectedID, !ids.contains(selectedID) {
            throw AccessTestNodeError.storageUnavailable
        }
        var saveFailed = false
        if persist {
            try readyStorage.save(reconciled)
        } else if reconciled.imports.count != next.imports.count {
            // The reconciled catalogue can still run if Keychain is temporarily read-only.
            do { try readyStorage.save(reconciled) }
            catch { saveFailed = true }
        }
        readyState = reconciled
        candidates = nodes
        entries = zip(ids, nodes).map { id, node in
            Entry(id: id, protocolName: node.protocolDisplayName, source: nil, usesSubscription: false)
        }
        updateSelection(reconciled.selectedID)
        readyNodeSaveFailed = saveFailed
    }

    func canSelect(_ entry: Entry, subscription: AccessSubscriptionUsageSession) -> Bool {
        !entry.usesSubscription || subscription.isAlphaRouteSelectable(entry.id)
    }

    fileprivate func selected() throws -> (node: AccessInternalTestNode, revision: UUID, usesSubscription: Bool) {
        guard let index = entries.firstIndex(where: { $0.id == selectedIndex }) else { throw AccessSubscriptionQueryError.unavailable }
        return (candidates[index], revision, entries[index].usesSubscription)
    }

    fileprivate func activate(_ expected: UUID) -> Bool {
        guard expected == revision else { return false }
        activeRevision = expected
        return true
    }

    fileprivate var isActiveSelection: Bool { activeRevision == revision }
}

/// The current product uses one signed 3X-UI subscription for both webpages and
/// usage. Alpha's selected test route still requires that same live allowance.
@MainActor
enum AccessThreeXUIWebEntry {
    static func makePublisher(
        for usage: AccessSubscriptionUsageSession,
        alphaNodes: AccessAlphaNodeCatalogue? = nil,
        lockData: Data? = nil,
        verifiedCore: (any AccessEmbeddedCoreControlling)? = nil,
        retireDocuments: @escaping @MainActor (String, @escaping @MainActor () -> Void) -> Void
    ) -> any AccessProxyEntryPublishing {
        guard alphaNodes?.isReadyAlpha == true || alphaNodes?.isExternalBeta == true || alphaNodes?.privateBetaQuotaUnknown == true
                || (usage.isSelected && usage.managesConnections) else { return AccessFailClosedProxyEntryPublisher() }
        if let alphaNodes, alphaNodes.isConfigured {
            guard alphaNodes.enablesWebsiteAcceleration || alphaNodes.managesReadyNodes,
                  let core = verifiedCore ?? (try? AccessGoEmbeddedCore()) else {
                return AccessFailClosedProxyEntryPublisher()
            }
            let publisher = AccessEmbeddedProxyEntryFactory.makeInternalTestPublisher(
                lockData: lockData, verifiedCore: core,
                node: {
                    let candidate = try alphaNodes.selected()
                    if candidate.usesSubscription { try await usage.authorizeAlphaNode(candidate.node) }
                    try Task.checkCancellation()
                    guard alphaNodes.activate(candidate.revision) else { throw AccessSubscriptionQueryError.unavailable }
                    return candidate.node
                },
                connectionAllowed: {
                    alphaNodes.isActiveSelection && (alphaNodes.selectedEntry?.usesSubscription == false || usage.permitsExistingConnection)
                },
                retireDocuments: retireDocuments, transport: .http
            )
            if let publisher = publisher as? AccessProxyEntryPublisher {
                alphaNodes.selectionDidChange = { [weak publisher] in publisher?.closeCurrentGeneration() }
            }
            return publisher
        }
        return AccessEmbeddedProxyEntryFactory.makeProductPublisher(
            lockData: lockData,
            configPath: nil,
            verifiedCore: verifiedCore,
            parameters: { try await usage.connectionParameters() },
            connectionAllowed: { usage.permitsExistingConnection },
            retireDocuments: retireDocuments
        )
    }
}
