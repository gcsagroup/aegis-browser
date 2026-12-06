import AccessKit
import CryptoKit
import Foundation
import Synchronization
import SwiftUI
import UIKit
import XCTest
@testable import Aegis

@MainActor
final class AccessThreeXUIWebEntryTests: XCTestCase {
    private let userID = "550e8400-e29b-41d4-a716-446655440000"

    private func readyPresetLinks(host: String = "test.webbash.eu.org", port: Int = 443) throws -> [String] {
        let vless = "vless://\(userID)@\(host):\(port)?sni=\(host)&"
        let reality = "pbk=" + String(repeating: "A", count: 43) + "&sid=abcd"
        let vmess = try JSONEncoder().encode(["add": host, "port": String(port), "net": "ws", "tls": "tls", "id": userID])
        return [
            vless + "type=tcp&security=reality&flow=xtls-rprx-vision&" + reality,
            vless + "type=tcp&security=tls&flow=xtls-rprx-vision",
            vless + "type=ws&security=tls",
            "vmess://" + vmess.base64EncodedString(),
            "trojan://\(userID)@\(host):\(port)?sni=\(host)",
            "hysteria2://\(userID)@\(host):\(port)?sni=\(host)",
            vless + "type=grpc&security=reality&serviceName=relay&" + reality
        ]
    }

    private func readyCatalogueData(_ links: [String]) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["quota": "unknown", "routes": links.map { ["uri": $0] }])
    }

    private func sealedPresets(_ clear: Data) throws -> Data {
        let key = SymmetricKey(size: .bits256)
        let prefix = AccessExternalBetaEnvelope.readyHeader + key.withUnsafeBytes { Data($0) }
        let box = try XCTUnwrap(AES.GCM.seal(clear, using: key, authenticating: prefix).combined)
        return prefix + box
    }

    private func packagedCatalogue(_ bytes: Data, filename: String, profile: String, internalOnly: Bool,
                                   defaults: UserDefaults, storage: AccessReadyBetaNodeStorage,
                                   mixed: Bool = false) throws -> (nodes: AccessAlphaNodeCatalogue, usage: AccessSubscriptionUsageSession) {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".bundle")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let plist: [String: Any] = ["CFBundleIdentifier": "com.gcsa.aegis", "AegisReleaseProfile": profile,
                                   "AegisAccessReleaseChannel": profile, "TFInternalTestingOnly": internalOnly]
        try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
            .write(to: directory.appendingPathComponent("Info.plist"))
        try bytes.write(to: directory.appendingPathComponent(filename))
        if mixed { try Data().write(to: directory.appendingPathComponent("AegisPrivateTestSubscription.json")) }
        let bundle = try XCTUnwrap(Bundle(url: directory))
        let nodes = AccessAlphaNodeCatalogue.product(bundle: bundle, defaults: defaults, readyStorage: storage)
        let usage = AccessSubscriptionUsageSession.product(bundle: bundle, usesAlphaNodes: nodes.isConfigured,
                                                           alphaRoutes: nodes.routes)
        return (nodes, usage)
    }

    func testSharedPresetsStartTCPRealityWithoutSubscriptionOrGrant() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let links = try readyPresetLinks()
        let clear = try readyCatalogueData(links)
        let bytes = try sealedPresets(clear)
        XCTAssertEqual(try AccessExternalBetaEnvelope.openReadyInternal(bytes), clear)
        var damaged = bytes
        damaged[damaged.count - 1] ^= 1
        XCTAssertThrowsError(try AccessExternalBetaEnvelope.openReadyInternal(damaged))

        let storage = AccessReadyBetaNodeStorage(load: { nil }, save: { _ in XCTFail("Opening should require no write") })
        let alphaFile = "AegisInternalAlphaNodes.sealed"
        let internalFile = "AegisInternalBetaNodes.sealed"
        let externalFile = "AegisExternalBetaNodes.sealed"
        let fixtures = [
            (true, "alpha", alphaFile, bytes, false, 7),
            (true, "beta", internalFile, bytes, false, 7),
            (false, "beta", externalFile, bytes, false, 7),
            (false, "alpha", alphaFile, bytes, false, 0),
            (true, "beta", alphaFile, bytes, false, 0),
            (true, "alpha", alphaFile, bytes, true, 0),
            (true, "alpha", alphaFile, try sealedPresets(readyCatalogueData(Array(links.dropFirst()))), false, 0),
            (false, "beta", internalFile, bytes, false, 0),
            (true, "beta", externalFile, bytes, false, 0),
            (false, "release", externalFile, bytes, false, 0),
            (false, "beta", externalFile, damaged, false, 0)
        ]
        for (internalOnly, profile, filename, contents, mixed, expectedCount) in fixtures {
            let (nodes, usage) = try packagedCatalogue(contents, filename: filename, profile: profile,
                                                       internalOnly: internalOnly, defaults: defaults,
                                                       storage: storage, mixed: mixed)
            XCTAssertEqual(nodes.entries.count, expectedCount)
            XCTAssertEqual(nodes.managesReadyNodes, expectedCount > 0)
            XCTAssertNil(nodes.enrollmentResource)
            XCTAssertThrowsError(try nodes.enrollmentRequest())
            guard expectedCount > 0 else { continue }
            XCTAssertEqual(nodes.routes.first?.profileKey, .vlessRawReality)
            XCTAssertEqual(nodes.selectedIndex, 0)
            XCTAssertTrue(nodes.entries.allSatisfy { !$0.usesSubscription })

            XCTAssertFalse(usage.isSelected)
            XCTAssertFalse(usage.managesConnections)
            let core = EntryRecordingCore()
            let relay = publisher(for: usage, core: core, alphaNodes: nodes)
            let request = UUID()
            defer { relay.cancel(operationID: request) }
            let ready = try await relay.prepare(.init(operationID: request, deadline: .seconds(5)))
            XCTAssertTrue(relay.validateReady(ready))
            let config = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(core.startedConfiguration)) as? [String: Any])
            let outbound = try XCTUnwrap((config["outbounds"] as? [[String: Any]])?.first)
            let stream = try XCTUnwrap(outbound["streamSettings"] as? [String: Any])
            XCTAssertEqual(outbound["protocol"] as? String, "vless")
            XCTAssertTrue(["tcp", "raw"].contains(stream["network"] as? String ?? ""))
            XCTAssertEqual(stream["security"] as? String, "reality")
        }
    }

    func testReadyInternalBetaImportsSupportedNodesAndPersistsBuiltInDeletion() throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let presets = try readyPresetLinks()
        let clear = try readyCatalogueData(presets)
        var saved = AccessReadyBetaNodeState()
        var allowWrites = true
        let storage = AccessReadyBetaNodeStorage(load: { saved }, save: {
            guard allowWrites else { throw AccessTestNodeError.storageUnavailable }
            saved = $0
        })
        func catalogue(_ bytes: Data = clear) -> AccessAlphaNodeCatalogue {
            .init(channel: "beta", profile: "beta", bundleID: "com.gcsa.aegis", data: nil, privateBetaData: bytes,
                  internalTesting: true, defaults: defaults, privateBetaQuotaUnknown: true, readyStorage: storage)
        }
        let nodes = catalogue()
        let imports = try readyPresetLinks(host: "manual.example", port: 8443)
        for link in imports { try nodes.importReadyNode(link) }
        let upgrade = try JSONEncoder().encode(["add": "manual.example", "port": "8443", "net": "httpupgrade",
                                                "path": "/upgrade", "tls": "tls", "id": userID])
        try nodes.importReadyNode("vmess://" + upgrade.base64EncodedString())
        XCTAssertEqual(nodes.routes.last?.profileKey, .vmessHTTPUpgradeTLS)
        XCTAssertThrowsError(try nodes.importReadyNode(imports[0]))
        XCTAssertThrowsError(try nodes.importReadyNode("unsupported://example"))
        XCTAssertEqual(nodes.entries.count, 15)

        nodes.select(7)
        allowWrites = false
        nodes.removeReadyNode(7)
        XCTAssertTrue(nodes.readyNodeSaveFailed)
        XCTAssertEqual(nodes.selectedIndex, 7)
        XCTAssertTrue(nodes.entries.contains { $0.id == 7 })
        allowWrites = true
        nodes.removeReadyNode(7)
        XCTAssertEqual(nodes.selectedIndex, 0)
        nodes.removeReadyNode(0)
        let relaunched = catalogue()
        XCTAssertNil(relaunched.selectedIndex)
        XCTAssertFalse(relaunched.entries.contains { $0.id == 0 || $0.id == 7 })
        XCTAssertTrue(relaunched.canRestoreReadyPresets)
        XCTAssertNil(defaults.object(forKey: "access.alpha.nodes.selection.v1"))
        relaunched.restoreReadyPresets()
        XCTAssertEqual(catalogue().selectedIndex, 0)
        XCTAssertEqual(catalogue().entries.count, 14)

        let wrongHost = try readyCatalogueData(readyPresetLinks(host: "other.example"))
        XCTAssertTrue(catalogue(wrongHost).entries.isEmpty)
        let missing = try readyCatalogueData(Array(presets.dropLast()))
        XCTAssertTrue(catalogue(missing).entries.isEmpty)
    }

    func testReadyAlphaMigratesSelectionAndSharesManagedChangesWithBeta() throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let links = try readyPresetLinks()
        let clear = try readyCatalogueData(links)
        let sealed = try sealedPresets(clear)
        var saved: AccessReadyBetaNodeState?
        var allowWrites = false
        let storage = AccessReadyBetaNodeStorage(load: { saved }, save: {
            guard allowWrites else { throw AccessTestNodeError.storageUnavailable }
            saved = $0
        })

        func alpha() throws -> AccessAlphaNodeCatalogue {
            try packagedCatalogue(sealed, filename: "AegisInternalAlphaNodes.sealed", profile: "alpha",
                                  internalOnly: true, defaults: defaults, storage: storage).nodes
        }
        let legacy = AccessAlphaNodeCatalogue(channel: "alpha", profile: "alpha", bundleID: "com.gcsa.aegis",
                                              data: nil, internalTesting: true, defaults: defaults, readyAlphaData: clear)
        legacy.select(3)
        XCTAssertEqual(try alpha().selectedIndex, 3)
        XCTAssertTrue(try alpha().readyNodeSaveFailed)
        XCTAssertNil(saved)

        allowWrites = true
        let managed = try alpha()
        XCTAssertTrue(managed.managesReadyNodes)
        XCTAssertEqual(managed.selectedIndex, 3)
        XCTAssertEqual(saved?.selectedID, 3)
        try managed.importReadyNode(readyPresetLinks(host: "manual.example")[0])
        managed.removeReadyNode(0)
        managed.select(7)

        let external = try packagedCatalogue(sealed, filename: "AegisExternalBetaNodes.sealed", profile: "beta",
                                             internalOnly: false, defaults: defaults, storage: storage).nodes
        XCTAssertTrue(external.managesReadyNodes)
        XCTAssertFalse(external.entries.contains { $0.id == 0 })
        XCTAssertEqual(external.selectedIndex, 7)
        external.restoreReadyPresets()
        let updatedAlpha = try alpha()
        XCTAssertEqual(updatedAlpha.selectedIndex, 7)
        XCTAssertTrue(updatedAlpha.entries.contains { $0.id == 0 })
    }

    func testReadyBetaUpgradeCoalescesImportsAndPreservesSelectionAndRemovedPresets() throws {
        try checkReadyBetaUpgrade(internalOnly: true)
        try checkReadyBetaUpgrade(internalOnly: false)
    }

    private func checkReadyBetaUpgrade(internalOnly: Bool) throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        var saved = AccessReadyBetaNodeState()
        var writes = 0
        var allowWrites = true
        let storage = AccessReadyBetaNodeStorage(load: { saved }, save: {
            guard allowWrites else { throw AccessTestNodeError.storageUnavailable }
            saved = $0
            writes += 1
        })
        func catalogue(_ links: [String]) throws -> AccessAlphaNodeCatalogue {
            let filename = internalOnly ? "AegisInternalBetaNodes.sealed" : "AegisExternalBetaNodes.sealed"
            return try packagedCatalogue(sealedPresets(readyCatalogueData(links)), filename: filename,
                                         profile: "beta", internalOnly: internalOnly, defaults: defaults,
                                         storage: storage).nodes
        }

        let original = try readyPresetLinks()
        let replacements = try readyPresetLinks(port: 8443)
        var upgraded = original
        upgraded[1] = replacements[1]
        upgraded[2] = replacements[2]
        let previous = try catalogue(original)
        previous.removeReadyNode(2)
        previous.removeReadyNode(4)
        try previous.importReadyNode(replacements[1])
        try previous.importReadyNode(replacements[2])
        try previous.importReadyNode(readyPresetLinks(host: "manual.example")[0])
        previous.select(7)

        allowWrites = false
        let temporary = try catalogue(upgraded)
        XCTAssertTrue(temporary.managesReadyNodes)
        XCTAssertTrue(temporary.readyNodeSaveFailed)
        XCTAssertEqual(temporary.selectedIndex, 1)
        XCTAssertEqual(saved.selectedID, 7)

        allowWrites = true
        let beforeUpgrade = writes
        let migrated = try catalogue(upgraded)
        XCTAssertTrue(migrated.managesReadyNodes)
        XCTAssertEqual(migrated.selectedIndex, 1)
        XCTAssertEqual(migrated.entries.map(\.id), [0, 1, 3, 5, 6, 8, 9])
        XCTAssertEqual(saved.removedPresets, [2, 4])
        XCTAssertEqual(saved.imports.map(\.id), [8, 9])
        XCTAssertEqual(writes, beforeUpgrade + 1)

        let relaunched = try catalogue(upgraded)
        XCTAssertEqual(relaunched.selectedIndex, 1)
        XCTAssertEqual(relaunched.entries, migrated.entries)
        XCTAssertEqual(writes, beforeUpgrade + 1)

        relaunched.select(8)
        relaunched.restoreReadyPresets()
        XCTAssertEqual(relaunched.selectedIndex, 2)
        XCTAssertEqual(saved.imports.map(\.id), [9])
        XCTAssertTrue(saved.removedPresets.isEmpty)
    }

    func testRemovingTheActivePresetRevokesWebEntryAndRestoreCanStartAfterDeletingAll() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let clear = try readyCatalogueData(readyPresetLinks())
        var saved = AccessReadyBetaNodeState()
        let storage = AccessReadyBetaNodeStorage(load: { saved }, save: { saved = $0 })
        func catalogue() -> AccessAlphaNodeCatalogue {
            .init(channel: "beta", profile: "beta", bundleID: "com.gcsa.aegis", data: nil, privateBetaData: clear,
                  internalTesting: true, defaults: defaults, privateBetaQuotaUnknown: true, readyStorage: storage)
        }
        let nodes = catalogue()
        let usage = AccessSubscriptionUsageSession(isSelected: false, configuration: nil)
        let core = EntryRecordingCore()
        let initialPublisher = publisher(for: usage, core: core, alphaNodes: nodes)
        let initialID = UUID()
        defer { initialPublisher.cancel(operationID: initialID) }
        let initial = try await initialPublisher.prepare(.init(operationID: initialID, deadline: .seconds(5)))
        XCTAssertTrue(initialPublisher.validateReady(initial))
        nodes.removeReadyNode(0)
        XCTAssertFalse(initialPublisher.validateReady(initial))
        for id in nodes.entries.map(\.id) { nodes.removeReadyNode(id) }
        initialPublisher.cancel(operationID: initialID)

        let relaunched = catalogue()
        XCTAssertTrue(relaunched.entries.isEmpty)
        let nextPublisher = publisher(for: usage, core: EntryRecordingCore(), alphaNodes: relaunched)
        relaunched.restoreReadyPresets()
        let retryID = UUID()
        defer { nextPublisher.cancel(operationID: retryID) }
        let restored = try await nextPublisher.prepare(.init(operationID: retryID, deadline: .seconds(5)))
        XCTAssertTrue(nextPublisher.validateReady(restored))
    }

    func testBetaDeviceGrantBindsTheInstallationAudienceAndAuthenticatedCatalogue() throws {
        let recipient = P256.KeyAgreement.PrivateKey()
        let other = P256.KeyAgreement.PrivateKey()
        let key = SymmetricKey(size: .bits256)
        let keyData = key.withUnsafeBytes { Data($0) }
        let clear = Data("[{\"uri\":\"fixture\"}]".utf8)
        for internalBeta in [false, true] {
            let header = internalBeta ? AccessExternalBetaEnvelope.internalHeader : AccessExternalBetaEnvelope.header
            let prefix = header + Data(repeating: 3, count: 32)
            let bytes = prefix + (try XCTUnwrap(AES.GCM.seal(clear, using: key, authenticating: prefix).combined))
            let request = AccessBetaDeviceGrant.request(for: bytes, key: recipient.publicKey)
            let grant = try AccessBetaDeviceGrant.issue(request: request, resource: bytes, packageKey: keyData)
            XCTAssertThrowsError(try AccessBetaDeviceGrant.receive(grant, resource: bytes, key: other))
            let provided = try AccessBetaDeviceGrant.receive(grant, resource: bytes, key: recipient)
            var stored: Data?
            XCTAssertEqual(try AccessExternalBetaEnvelope.open(bytes, internalBeta: internalBeta, provisionedKey: { provided },
                                                                read: { nil }, store: { stored = $0 }), clear)
            XCTAssertEqual(try AccessExternalBetaEnvelope.open(bytes, internalBeta: internalBeta, provisionedKey: { nil },
                                                                read: { stored }, store: { _ in XCTFail() }), clear)
            var damaged = bytes
            damaged[damaged.count - 1] ^= 1
            XCTAssertThrowsError(try AccessBetaDeviceGrant.receive(grant, resource: damaged, key: recipient))
            XCTAssertThrowsError(try AccessExternalBetaEnvelope.open(damaged, internalBeta: internalBeta,
                                provisionedKey: { provided }, read: { stored }, store: { _ in XCTFail() }))
            XCTAssertThrowsError(try AccessExternalBetaEnvelope.open(bytes, internalBeta: !internalBeta,
                                provisionedKey: { provided }, read: { stored }, store: { _ in XCTFail() }))
        }
    }

    func testInternalBetaUnknownQuotaLeavesApprovedConnectionsSelectable() throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let route = "vless://\(userID)@test.example:443?type=tcp&security=reality&flow=xtls-rprx-vision"
            + "&sni=test.example&sid=abcd&pbk=" + String(repeating: "A", count: 43)
        let data = try JSONEncoder().encode(["routes": [["uri": route]]])
        let catalogue = AccessAlphaNodeCatalogue(channel: "beta", profile: "beta", bundleID: "com.gcsa.aegis",
                data: nil, privateBetaData: data, internalTesting: true, defaults: defaults, privateBetaQuotaUnknown: true)
        let entry = try XCTUnwrap(catalogue.selectedEntry)
        XCTAssertTrue(catalogue.enablesWebsiteAcceleration)
        XCTAssertFalse(entry.usesSubscription)
        XCTAssertNil(entry.quotaBytes)
        XCTAssertTrue(catalogue.canSelect(entry, subscription: .init(isSelected: false, configuration: nil)))
    }

    func testInternalBetaReadsLargeAuthenticatedRecordsAndRestoresTheChosenRoute() throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let spiderPath = String(repeating: "/a", count: 3_950)
        let links = (0..<16).map { index in
            let host = index == 0 ? "test.example" : "route-\(index).example"
            return "vless://\(userID)@\(host):443?type=tcp&security=reality&flow=xtls-rprx-vision"
                + "&sni=test.example&sid=abcd&pbk=" + String(repeating: "A", count: 43) + "&spx=" + spiderPath
        }
        for unknown in [true, false] {
            let routes = links.map { unknown ? ["uri": $0] : ["uri": $0, "source": "3x-ui"] }
            let record: [String: Any] = unknown ? ["routes": routes, "quota": "unknown"]
                : ["routes": routes, "anchor": links[0], "subscription": ["trafficReset": "daily"]]
            let clear = try JSONSerialization.data(withJSONObject: record, options: [.sortedKeys, .withoutEscapingSlashes])
            XCTAssertLessThanOrEqual(clear.count, AccessExternalBetaEnvelope.internalPlaintextLimit)
            XCTAssertGreaterThan(try JSONSerialization.data(withJSONObject: routes).count, AccessExternalBetaEnvelope.cataloguePlaintextLimit)
            func catalogue(_ bytes: Data) -> AccessAlphaNodeCatalogue {
                .init(channel: "beta", profile: "beta", bundleID: "com.gcsa.aegis", data: nil,
                      privateBetaData: bytes, internalTesting: true, defaults: defaults, privateBetaQuotaUnknown: unknown)
            }
            let nodes = catalogue(clear)
            XCTAssertEqual(nodes.entries.count, 16)
            nodes.select(12)
            XCTAssertEqual(catalogue(clear).selectedIndex, 12)
            if !unknown {
                var refreshed = record
                refreshed["subscription"] = ["trafficReset": "never"]
                let updated = try JSONSerialization.data(withJSONObject: refreshed, options: [.sortedKeys, .withoutEscapingSlashes])
                XCTAssertNotEqual(updated, clear)
                XCTAssertEqual(catalogue(updated).selectedIndex, 12)
            }
            var reordered = record
            var moved = routes
            moved.swapAt(11, 12)
            reordered["routes"] = moved
            let changed = try JSONSerialization.data(withJSONObject: reordered, options: [.sortedKeys, .withoutEscapingSlashes])
            XCTAssertEqual(catalogue(changed).selectedIndex, 0)
            XCTAssertTrue(catalogue(Data(repeating: 32, count: AccessExternalBetaEnvelope.internalPlaintextLimit + 1)).entries.isEmpty)
        }
    }

    func testAlphaListIsChannelBoundAndSelectionDoesNotExposeCredentials() throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let data = try JSONEncoder().encode([alphaWSNode(address: "first.example"), alphaWSNode(address: "second.example")])
        let nodes = alphaCatalogue(data: data, defaults: defaults)
        XCTAssertTrue(nodes.isConfigured)
        XCTAssertEqual(nodes.entries.map(\.protocolName), ["VLESS / WS / TLS", "VLESS / WS / TLS"])
        XCTAssertEqual(nodes.entries.map(\.displayName), ["1 · VLESS / WS / TLS", "2 · VLESS / WS / TLS"])
        XCTAssertFalse(nodes.entries.contains { $0.displayName.contains("example") || $0.displayName.contains(userID) })
        XCTAssertEqual(nodes.selectedIndex, 0)
        nodes.select(1)
        XCTAssertEqual(nodes.selectedIndex, 1)
        XCTAssertEqual(alphaCatalogue(data: data, defaults: defaults).selectedIndex, 1)
        let changed = try JSONEncoder().encode([alphaWSNode(address: "different.example")])
        XCTAssertEqual(alphaCatalogue(data: changed, defaults: defaults).selectedIndex, 0)
        let dev = AccessAlphaNodeCatalogue(channel: "dev", profile: "dev", bundleID: "com.gcsa.aegis",
                                           data: data, defaults: defaults)
        XCTAssertTrue(dev.isConfigured)
        XCTAssertEqual(dev.entries, nodes.entries)
        for channel in ["beta", "release"] {
            let other = AccessAlphaNodeCatalogue(channel: channel, profile: channel, bundleID: "com.gcsa.aegis",
                                                 data: data, defaults: defaults)
            XCTAssertFalse(other.isConfigured)
            XCTAssertTrue(other.entries.isEmpty)
        }
        let wrongProfile = AccessAlphaNodeCatalogue(channel: "alpha", profile: "beta", bundleID: "com.gcsa.aegis",
                                                   data: data, defaults: defaults)
        XCTAssertFalse(wrongProfile.isConfigured)
        XCTAssertTrue(wrongProfile.entries.isEmpty)
        let crossProfile = AccessAlphaNodeCatalogue(channel: "dev", profile: "alpha", bundleID: "com.gcsa.aegis",
                                                    data: data, defaults: defaults)
        XCTAssertFalse(crossProfile.isConfigured)
        let wrongApp = AccessAlphaNodeCatalogue(channel: "alpha", profile: "alpha", bundleID: "com.gcsa.aegis.safari",
                                               data: data, defaults: defaults)
        XCTAssertFalse(wrongApp.isConfigured)
        XCTAssertTrue(wrongApp.routes.isEmpty)
        let invalid = alphaCatalogue(data: Data("not json".utf8), defaults: defaults)
        XCTAssertTrue(invalid.isConfigured)
        XCTAssertTrue(invalid.entries.isEmpty)
        XCTAssertNil(invalid.selectedIndex)
    }

    func testMixedAlphaCatalogueAuthorizesOnlyTheSubscriptionPublishedRoute() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let trojan = "trojan://\(userID)@first.example:443?sni=first.example"
        let vmessJSON = try JSONEncoder().encode(["id": userID, "add": "second.example", "port": "443",
                                                   "net": "ws", "tls": "tls", "scy": "auto"])
        let vmess = "vmess://" + vmessJSON.base64EncodedString()
        let hysteria = "hysteria2://\(userID)@third.example:443?sni=third.example&alpn=h3"
        let data = try JSONEncoder().encode([trojan, vmess, hysteria])
        let catalogue = alphaCatalogue(data: data, defaults: defaults)
        XCTAssertEqual(catalogue.entries.map(\.protocolName), [
            "Trojan / TCP / TLS", "VMess / WS / TLS", "Hysteria2 / QUIC / TLS",
        ])
        let changedPassword = trojan.replacingOccurrences(of: userID, with: userID.uppercased())
        let foreign = hysteria.replacingOccurrences(of: userID, with: "550e8400-e29b-41d4-a716-446655440001")
        let published = Data([changedPassword, vmess, foreign].joined(separator: "\n").utf8)
        let fixture = ThreeXUIEntryFixture(userID: userID)
        let usage = AccessSubscriptionUsageSession(
            isSelected: true, configuration: configuration(), managesConnections: true,
            nodeUserID: userID, fetchAlphaNodes: { _, id in
                try AccessSubscriptionClient.parseAlphaNodes(published, userID: id)
            }, alphaRoutes: catalogue.routes, fetch: { config in try await fixture.usage(config) }
        )
        usage.setActive(true)
        defer { usage.setActive(false) }
        await usage.refresh()?.value
        XCTAssertEqual(usage.availableAlphaRouteIDs, [1])
        XCTAssertFalse(usage.isAlphaRouteSelectable(0))
        XCTAssertTrue(usage.isAlphaRouteSelectable(1))
        XCTAssertFalse(usage.isAlphaRouteSelectable(2))
        try await usage.authorizeAlphaNode(catalogue.routes[1])
        XCTAssertTrue(usage.permitsExistingConnection)
    }

    func testAlphaCatalogueRejectsDuplicateParsedRoutes() throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let original = alphaWSNode(address: "first.example")
        let equivalent = original.replacingOccurrences(of: "path=%2Finside", with: "path=/inside")
        let data = try JSONEncoder().encode([original + "#one", equivalent + "#two"])
        let nodes = alphaCatalogue(data: data, defaults: defaults)
        XCTAssertTrue(nodes.isConfigured)
        XCTAssertTrue(nodes.entries.isEmpty)
        XCTAssertNil(nodes.selectedIndex)
    }

    func testExternalBetaShowsQuotaOnEveryKnownRouteWithoutSubscription() throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let rows: [[String: Any]] = [
            ["uri": alphaWSNode(address: "one.example"), "quotaBytes": 1000],
            ["uri": alphaWSNode(address: "two.example")],
            ["uri": alphaWSNode(address: "three.example"), "quotaBytes": 2000],
        ]
        let data = try JSONSerialization.data(withJSONObject: rows)
        func catalogue(_ channel: String, internalTesting: Bool = false) -> AccessAlphaNodeCatalogue {
            .init(channel: channel, profile: channel, bundleID: "com.gcsa.aegis", data: nil,
                  externalBetaData: data, internalTesting: internalTesting, defaults: defaults)
        }
        let nodes = catalogue("beta")
        XCTAssertTrue(nodes.isExternalBeta)
        XCTAssertEqual(nodes.entries.map(\.quotaBytes), [1000, nil, 2000])
        XCTAssertFalse(nodes.entries.contains(where: \.usesSubscription))
        nodes.select(2)
        XCTAssertEqual(nodes.selectedEntry?.quotaBytes, 2000)
        XCTAssertFalse(catalogue("release").isConfigured)
        XCTAssertFalse(catalogue("beta", internalTesting: true).isConfigured)
    }

    func testPrivateBetaCatalogueRequiresInternalAudienceAndKeepsDefaultQuotaBound() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let defaultURI = "vless://\(userID)@first.example:443?security=reality&type=tcp&flow=xtls-rprx-vision"
            + "&sni=first.example&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=abcd"
        let alternateURI = alphaWSNode(address: "alternate.example").replacingOccurrences(of: userID,
            with: "550e8400-e29b-41d4-a716-446655440001")
        let data = try JSONEncoder().encode(["routes": [
            ["source": "3x-ui", "uri": defaultURI],
            ["source": "downloads", "uri": alternateURI],
            ["source": "downloads", "uri": alphaWSNode(address: "not-published.example")],
        ]])
        func catalogue(channel: String = "beta", internalTesting: Bool = true) -> AccessAlphaNodeCatalogue {
            .init(channel: channel, profile: channel, bundleID: "com.gcsa.aegis", data: nil,
                  privateBetaData: data, internalTesting: internalTesting, defaults: defaults)
        }
        for channel in ["release", "dev", "alpha"] {
            XCTAssertFalse(catalogue(channel: channel).isConfigured)
        }
        XCTAssertFalse(catalogue(internalTesting: false).isConfigured)

        let nodes = catalogue()
        XCTAssertTrue(nodes.isPrivateBeta)
        XCTAssertEqual(nodes.selectedIndex, 0)
        XCTAssertEqual(nodes.entries.map(\.usesSubscription), [true, false, true])
        XCTAssertEqual(nodes.entries.map(\.source), [.panel, .downloads, .downloads])
        let fixture = ThreeXUIEntryFixture(userID: userID, mode: .unavailable)
        let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
            nodeUserID: userID, fetchAlphaNodes: { config, id in try await fixture.alphaNodes(config, id: id) },
            alphaRoutes: nodes.routes, fetch: { config in try await fixture.usage(config) })
        usage.setActive(true)
        defer { usage.setActive(false) }
        let core = EntryRecordingCore()
        let publisher = publisher(for: usage, core: core, alphaNodes: nodes)
        let expectedSelection = [false, true, false]
        XCTAssertEqual(nodes.entries.map { nodes.canSelect($0, subscription: usage) }, expectedSelection)
        do {
            _ = try await publisher.prepare(.init(operationID: UUID(), deadline: .seconds(5)))
            XCTFail("The internal Beta default requires its live quota")
        } catch { }
        XCTAssertNil(core.startedConfiguration)
        nodes.select(1)
        let operation = UUID()
        defer { publisher.cancel(operationID: operation) }
        let ready = try await publisher.prepare(.init(operationID: operation, deadline: .seconds(5)))
        XCTAssertTrue(publisher.validateReady(ready))
        XCTAssertFalse(usage.permitsExistingConnection)
        XCTAssertNotNil(core.startedConfiguration)
        nodes.select(0)
        XCTAssertFalse(publisher.validateReady(ready))
    }

    func testPrivateBetaDefaultKeepsSignedRealityOptionsWhenSubscriptionRotatesThem() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let signedURI = "vless://\(userID)@first.example:443?type=tcp&security=reality&flow=xtls-rprx-vision"
            + "&sni=first.example&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=abcd&fp=chrome&spx=%2Fsigned"
        let alternateURI = signedURI.replacingOccurrences(of: "first.example", with: "alternate.example")
        let data = try JSONEncoder().encode(["routes": [
            ["source": "3x-ui", "uri": signedURI],
            ["source": "3x-ui", "uri": alternateURI],
        ]])
        let catalogue = AccessAlphaNodeCatalogue(channel: "beta", profile: "beta", bundleID: "com.gcsa.aegis",
            data: nil, privateBetaData: data, internalTesting: true, defaults: defaults)
        guard case .realityVision(let anchor) = try XCTUnwrap(catalogue.routes.first) else { return XCTFail("Missing anchor") }
        let rotated = signedURI.replacingOccurrences(of: "fp=chrome&spx=%2Fsigned", with: "fp=firefox&spx=%2Flive")
            .replacingOccurrences(of: "sni=first.example", with: "sni=cover.example")
            .replacingOccurrences(of: "sid=abcd", with: "sid=abce")
        let rotatedAlternate = rotated.replacingOccurrences(of: "first.example", with: "alternate.example")
        let published = Mutex(try [rotated, rotatedAlternate].map(AccessInternalTestNode.parseSingleShareURI))
        let fixture = ThreeXUIEntryFixture(userID: userID)
        func session(anchor: AccessRealityVisionParameters?) -> AccessSubscriptionUsageSession {
            AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
                nodeUserID: userID, fetchAlphaNodes: { _, _ in published.withLock { $0 } }, alphaRoutes: catalogue.routes,
                privateBetaAnchor: anchor, fetch: { config in try await fixture.usage(config) })
        }

        let strict = session(anchor: nil)
        strict.setActive(true)
        await strict.refresh()?.value
        XCTAssertTrue(strict.availableAlphaRouteIDs.isEmpty)
        strict.setActive(false)

        let usage = session(anchor: anchor)
        usage.setActive(true)
        defer { usage.setActive(false) }
        await usage.refresh()?.value
        XCTAssertEqual(usage.availableAlphaRouteIDs, [0])
        let core = EntryRecordingCore()
        let publisher = publisher(for: usage, core: core, alphaNodes: catalogue)
        let operationID = UUID()
        defer { publisher.cancel(operationID: operationID) }
        let ready = try await publisher.prepare(.init(operationID: operationID, deadline: .seconds(5)))
        let config = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(core.startedConfiguration)) as? [String: Any])
        let outbound = try XCTUnwrap((config["outbounds"] as? [[String: Any]])?.first)
        let stream = try XCTUnwrap(outbound["streamSettings"] as? [String: Any])
        let reality = try XCTUnwrap(stream["realitySettings"] as? [String: Any])
        XCTAssertEqual(reality["serverName"] as? String, "first.example")
        XCTAssertEqual(reality["shortId"] as? String, "abcd")
        XCTAssertEqual(reality["fingerprint"] as? String, "chrome")
        XCTAssertEqual(reality["spiderX"] as? String, "/signed")
        XCTAssertTrue(publisher.validateReady(ready))

        for (original, replacement) in [("first.example:443", "first.example:444"), ("@first.example", "@other.example"),
             ("pbk=A", "pbk=B"), (userID, "550e8400-e29b-41d4-a716-446655440001")] {
            let changed = try AccessInternalTestNode.parseSingleShareURI(rotated.replacingOccurrences(of: original, with: replacement))
            published.withLock { $0 = [changed] }
            await usage.refresh()?.value
            XCTAssertTrue(usage.availableAlphaRouteIDs.isEmpty, original)
            XCTAssertFalse(usage.permitsExistingConnection)
        }
        XCTAssertFalse(publisher.validateReady(ready))
    }

    func testAlphaSelectionRoutesProductOnlyAfterQuotaAndRevokesOnChange() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let data = try JSONEncoder().encode([alphaWSNode(address: "first.example"), alphaWSNode(address: "second.example")])
        let nodes = alphaCatalogue(data: data, defaults: defaults)
        let fixture = ThreeXUIEntryFixture(userID: userID)
        let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
            nodeUserID: userID, fetchAlphaNodes: { config, id in try await fixture.alphaNodes(config, id: id) },
            alphaRoutes: nodes.routes, fetch: { config in try await fixture.usage(config) })
        usage.setActive(true)
        defer { usage.setActive(false) }
        let core = EntryRecordingCore()
        var retired: [String] = []
        let publisher = publisher(for: usage, core: core, alphaNodes: nodes,
                                  retireDocuments: { identity, finish in retired.append(identity); finish() })
        let operation = UUID()
        defer { publisher.cancel(operationID: operation) }
        let ready = try await publisher.prepare(.init(operationID: operation, deadline: .seconds(5)))
        XCTAssertTrue(publisher.validateReady(ready))
        let document = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(core.startedConfiguration)) as? [String: Any])
        let outbound = try XCTUnwrap((document["outbounds"] as? [[String: Any]])?.first)
        let settings = try XCTUnwrap(outbound["settings"] as? [String: Any])
        let server = try XCTUnwrap((settings["vnext"] as? [[String: Any]])?.first)
        XCTAssertEqual(server["address"] as? String, "first.example")
        XCTAssertEqual(usage.snapshot?.usedBytes, 30)
        XCTAssertEqual(usage.availableConnectionCount, 2)
        XCTAssertFalse(usage.connectionsUnavailable)
        nodes.select(1)
        XCTAssertEqual(retired, [ready.endpoint.identity])
        XCTAssertFalse(publisher.validateReady(ready), "Switching nodes must revoke the old listener")
    }

    func testAlphaNodeCannotBypassMissingQuotaOrDifferentSubscriptionIdentity() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let data = try JSONEncoder().encode([alphaWSNode(address: "first.example")])
        let nodes = alphaCatalogue(data: data, defaults: defaults)
        for mode in [ThreeXUIEntryFixture.Mode.unavailable, .exhausted, .foreignNode, .unlistedRoute] {
            let fixture = ThreeXUIEntryFixture(userID: userID, mode: mode)
            let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
                nodeUserID: userID, fetchAlphaNodes: { config, id in try await fixture.alphaNodes(config, id: id) },
                alphaRoutes: nodes.routes, fetch: { config in try await fixture.usage(config) })
            usage.setActive(true)
            let core = EntryRecordingCore()
            let publisher = publisher(for: usage, core: core, alphaNodes: nodes)
            do { _ = try await publisher.prepare(.init(operationID: UUID(), deadline: .seconds(5))); XCTFail("Quota rejection must not start Alpha nodes") }
            catch { }
            XCTAssertNil(core.startedConfiguration)
            usage.setActive(false)
        }
        let otherIdentity = try JSONEncoder().encode([alphaWSNode(address: "first.example")
            .replacingOccurrences(of: userID, with: "550e8400-e29b-41d4-a716-446655440001")])
        let differentNodes = alphaCatalogue(data: otherIdentity, defaults: defaults)
        let fixture = ThreeXUIEntryFixture(userID: userID)
        let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
            nodeUserID: userID, fetchAlphaNodes: { config, id in try await fixture.alphaNodes(config, id: id) },
            alphaRoutes: differentNodes.routes, fetch: { config in try await fixture.usage(config) })
        usage.setActive(true)
        defer { usage.setActive(false) }
        let core = EntryRecordingCore()
        let publisher = publisher(for: usage, core: core, alphaNodes: differentNodes)
        do { _ = try await publisher.prepare(.init(operationID: UUID(), deadline: .seconds(5))); XCTFail("Foreign Alpha node authorized") }
        catch { }
        XCTAssertNil(core.startedConfiguration)
    }

    func testAlphaConnectionCountOnlyIncludesBundledRoutesTheSubscriptionPublishes() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let data = try JSONEncoder().encode([alphaWSNode(address: "first.example"), alphaWSNode(address: "absent.example")])
        let nodes = alphaCatalogue(data: data, defaults: defaults)
        for (mode, expected) in [(ThreeXUIEntryFixture.Mode.allowed, 1), (.unlistedRoute, 0)] {
            let fixture = ThreeXUIEntryFixture(userID: userID, mode: mode)
            let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
                nodeUserID: userID, fetchAlphaNodes: { config, id in try await fixture.alphaNodes(config, id: id) },
                alphaRoutes: nodes.routes, fetch: { config in try await fixture.usage(config) })
            usage.setActive(true)
            await usage.refresh()?.value
            XCTAssertEqual(usage.availableConnectionCount, expected, "\(mode)")
            XCTAssertEqual(usage.connectionsUnavailable, expected == 0, "\(mode)")
            XCTAssertEqual(usage.availableAlphaRouteIDs, expected == 0 ? [] : [0], "\(mode)")
            usage.setActive(false)
        }
    }

    func testExpiredAllowanceCannotShowOrSaveAnEnabledAlphaRoute() async throws {
        let (defaults, suite) = try isolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let data = try JSONEncoder().encode([alphaWSNode(address: "first.example"), alphaWSNode(address: "second.example")])
        let nodes = alphaCatalogue(data: data, defaults: defaults)
        let fixture = ThreeXUIEntryFixture(userID: userID)
        await fixture.setExpire(UInt64(Date.now.timeIntervalSince1970) + 2)
        let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
            nodeUserID: userID, fetchAlphaNodes: { config, id in try await fixture.alphaNodes(config, id: id) },
            alphaRoutes: nodes.routes, fetch: { config in try await fixture.usage(config) })
        usage.setActive(true)
        defer { usage.setActive(false) }
        await usage.refresh()?.value
        XCTAssertTrue(usage.isAlphaRouteSelectable(1))
        let deadline = Date.now.addingTimeInterval(6)
        while usage.isAlphaRouteSelectable(1), Date.now < deadline {
            try await Task.sleep(for: .milliseconds(100))
        }
        XCTAssertFalse(usage.snapshot?.permitsConnection ?? true)
        XCTAssertFalse(usage.isAlphaRouteSelectable(0))
        XCTAssertFalse(usage.isAlphaRouteSelectable(1))
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(usage.availableAlphaRouteIDs, [], "Known expiry must refresh the published route list")
        XCTAssertEqual(usage.availableConnectionCount, 0)
        XCTAssertFalse(usage.permitsExistingConnection)
        let core = EntryRecordingCore()
        let publisher = publisher(for: usage, core: core, alphaNodes: nodes)
        do { _ = try await publisher.prepare(.init(operationID: UUID(), deadline: .seconds(5))); XCTFail("Expired allowance started an Alpha route") }
        catch { }
        XCTAssertNil(core.startedConfiguration)
    }

    private func alphaWSNode(address: String) -> String {
        "vless://\(userID)@\(address):443?security=tls&type=ws&host=ws.example.com&sni=cert.example.com&path=%2Finside&encryption=none"
    }

    private func alphaCatalogue(data: Data, defaults: UserDefaults) -> AccessAlphaNodeCatalogue {
        AccessAlphaNodeCatalogue(channel: "alpha", profile: "alpha", bundleID: "com.gcsa.aegis", data: data, defaults: defaults)
    }

    private func isolatedDefaults() throws -> (UserDefaults, String) {
        let suite = "test.alpha.nodes." + UUID().uuidString
        return (try XCTUnwrap(UserDefaults(suiteName: suite)), suite)
    }

    func testUnselectedOrReadOnlyUsageCannotBuildAnUnmeteredWebEntry() async throws {
        for (selected, manages) in [(false, false), (false, true), (true, false)] {
            let usage = AccessSubscriptionUsageSession(isSelected: selected, configuration: configuration(), managesConnections: manages)
            let core = EntryRecordingCore()
            let publisher = publisher(for: usage, core: core)
            XCTAssertTrue(publisher is AccessFailClosedProxyEntryPublisher)
            do { _ = try await publisher.prepare(.init(operationID: UUID(), deadline: .seconds(5))); XCTFail("Unconfigured entry became ready") }
            catch { }
            XCTAssertFalse(core.isRunning)
            XCTAssertNil(core.startedConfiguration)
        }
    }

    func testProductEntryLoadsNodeAndVisibleCountersFromTheSameSubscription() async throws {
        let client = ThreeXUIEntryFixture(userID: userID)
        let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
            nodeUserID: userID, fetchNodes: { config, id in try await client.nodes(config, id: id) },
            fetch: { config in try await client.usage(config) })
        usage.setActive(true)
        defer { usage.setActive(false) }
        let core = EntryRecordingCore()
        let publisher = publisher(for: usage, core: core)
        let operation = UUID()
        defer { publisher.cancel(operationID: operation) }
        let ready = try await publisher.prepare(.init(operationID: operation, deadline: .seconds(5)))
        XCTAssertTrue(publisher.validateReady(ready))
        XCTAssertTrue(usage.permitsExistingConnection)
        XCTAssertEqual(usage.snapshot?.usedBytes, 30)
        XCTAssertEqual(usage.snapshot?.remainingBytes, 9_999_970)
        let config = try XCTUnwrap(core.startedConfiguration)
        let document = try XCTUnwrap(JSONSerialization.jsonObject(with: config) as? [String: Any])
        let outbound = try XCTUnwrap((document["outbounds"] as? [[String: Any]])?.first)
        let settings = try XCTUnwrap(outbound["settings"] as? [String: Any])
        let server = try XCTUnwrap((settings["vnext"] as? [[String: Any]])?.first)
        let user = try XCTUnwrap((server["users"] as? [[String: Any]])?.first)
        XCTAssertEqual(user["id"] as? String, userID)
        XCTAssertEqual(server["address"] as? String, "fixture-node.invalid")
        let sources = await client.observedSources
        XCTAssertFalse(sources.isEmpty)
        XCTAssertEqual(Set(sources), [configuration().subscriptionInfoURL.absoluteString])
    }

    func testQuotaFailureExhaustionAndForeignNodesCannotStartAStaticFallback() async throws {
        for mode in [ThreeXUIEntryFixture.Mode.unavailable, .exhausted, .foreignNode] {
            let fixture = ThreeXUIEntryFixture(userID: userID, mode: mode)
            let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
                nodeUserID: userID, fetchNodes: { config, id in try await fixture.nodes(config, id: id) },
                fetch: { config in try await fixture.usage(config) })
            usage.setActive(true)
            let core = EntryRecordingCore()
            let publisher = publisher(for: usage, core: core)
            let operation = UUID()
            do { _ = try await publisher.prepare(.init(operationID: operation, deadline: .seconds(5))); XCTFail("Rejected 3X-UI state authorized a webpage") }
            catch { }
            XCTAssertFalse(core.isRunning)
            XCTAssertNil(core.startedConfiguration)
            XCTAssertNil(publisher.currentEndpoint)
            publisher.cancel(operationID: operation)
            usage.setActive(false)
        }
    }

    func testReadyProductEntryIsRejectedAfterSubscriptionExhaustion() async throws {
        let fixture = ThreeXUIEntryFixture(userID: userID)
        let usage = AccessSubscriptionUsageSession(isSelected: true, configuration: configuration(), managesConnections: true,
            nodeUserID: userID, fetchNodes: { config, id in try await fixture.nodes(config, id: id) },
            fetch: { config in try await fixture.usage(config) })
        usage.setActive(true)
        defer { usage.setActive(false) }
        let core = EntryRecordingCore()
        let publisher = publisher(for: usage, core: core)
        let operation = UUID()
        defer { publisher.cancel(operationID: operation) }
        let ready = try await publisher.prepare(.init(operationID: operation, deadline: .seconds(5)))
        XCTAssertTrue(publisher.validateReady(ready))
        XCTAssertTrue(core.isRunning)

        await fixture.setMode(.exhausted)
        await usage.refresh()?.value
        XCTAssertEqual(usage.snapshot?.remainingBytes, 0)
        XCTAssertFalse(usage.permitsExistingConnection)
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(5))
        while publisher.validateReady(ready), clock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertFalse(publisher.validateReady(ready), "An exhausted subscription must revoke the existing ready entry")
    }

    func testUnconfiguredUsagePageRendersWithoutAnAccountBackendEnvironment() async throws {
        let usage = AccessSubscriptionUsageSession(isSelected: false, configuration: nil)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let previous = scene.windows.first { $0.isKeyWindow }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        defer { window.isHidden = true; previous?.makeKeyAndVisible() }
        // Deliberately do not supply AccessAccountSession: a fallback to the
        // future account UI would require that environment and fail rendering.
        let host = UIHostingController(rootView: NavigationStack { AccessUsagePage(isPrivate: false) }
            .environmentObject(usage).environment(\.locale, Locale(identifier: "zh-Hans")))
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertNil(usage.snapshot)
        XCTAssertFalse(usage.isRefreshing)
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = "3X-UI未配置-无账户后端回退"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func publisher(for usage: AccessSubscriptionUsageSession, core: EntryRecordingCore,
                           alphaNodes: AccessAlphaNodeCatalogue? = nil,
                           retireDocuments: @escaping @MainActor (String, @escaping @MainActor () -> Void) -> Void = { _, finish in finish() }
    ) -> any AccessProxyEntryPublishing {
        let lock = Data(#"{"status":"verified_build","xrayCore":{"commit":"676eaf66f8f05d4d558ee7a74b4736623d3feeb9","tag":"v26.11.9"},"artifacts":{"iosArm64Sha256":"aa","iosArm64SimulatorSha256":"bb"}}"#.utf8)
        return AccessThreeXUIWebEntry.makePublisher(for: usage, alphaNodes: alphaNodes, lockData: lock, verifiedCore: core,
                                               retireDocuments: retireDocuments)
    }

    private func configuration() -> AccessSubscriptionConfiguration {
        .init(subscriptionInfoURL: URL(string: "https://subscription.example.invalid/sub/fixture?format=info")!,
              allowedTestClient: "fixture", expectedQuotaBytes: 10_000_000, trafficReset: "never", nodeSHA256: String(repeating: "0", count: 64))
    }
}

private actor ThreeXUIEntryFixture {
    enum Mode { case allowed, unavailable, exhausted, foreignNode, unlistedRoute }
    let userID: String
    private var mode: Mode
    private var expire: UInt64 = 0
    private(set) var observedSources: [String] = []
    init(userID: String, mode: Mode = .allowed) { self.userID = userID; self.mode = mode }
    func setMode(_ mode: Mode) { self.mode = mode }
    func setExpire(_ value: UInt64) { expire = value }
    func usage(_ configuration: AccessSubscriptionConfiguration) throws -> AccessSubscriptionUsage {
        observedSources.append(configuration.subscriptionInfoURL.absoluteString)
        if mode == .unavailable { throw AccessSubscriptionQueryError.unavailable }
        return .init(sId: "fixture", emails: ["fixture"], uploadByte: mode == .exhausted ? 10_000_000 : 10,
                     downloadByte: mode == .exhausted ? 0 : 20, totalByte: 10_000_000, expire: expire, enabled: true)
    }
    func nodes(_ configuration: AccessSubscriptionConfiguration, id: String) throws -> [AccessRealityVisionParameters] {
        observedSources.append(configuration.subscriptionInfoURL.absoluteString)
        guard id == userID else { throw AccessSubscriptionQueryError.invalid }
        return [try .init(address: "fixture-node.invalid", port: 443,
            userID: mode == .foreignNode ? "550e8400-e29b-41d4-a716-446655440001" : userID,
            serverName: "www.example.com", publicKey: "fixture-key", shortID: "")]
    }
    func alphaNodes(_ configuration: AccessSubscriptionConfiguration, id: String) throws -> [AccessInternalTestNode] {
        observedSources.append(configuration.subscriptionInfoURL.absoluteString)
        let identity = mode == .foreignNode ? "550e8400-e29b-41d4-a716-446655440001" : userID
        let addresses = mode == .unlistedRoute ? ["unlisted.example"] : ["first.example", "second.example"]
        let shares = addresses.map {
            "vless://\(identity)@\($0):443?security=tls&type=ws&host=ws.example.com&sni=cert.example.com&path=%2Finside&encryption=none"
        }.joined(separator: "\n")
        return try AccessSubscriptionClient.parseAlphaNodes(Data(shares.utf8).base64EncodedData(), userID: id)
    }
}

private final class EntryRecordingCore: AccessEmbeddedCoreControlling, Sendable {
    private struct State { var running = false; var configuration: Data? }
    private let state = Mutex(State())
    var isRunning: Bool { state.withLock { $0.running } }
    var startedConfiguration: Data? { state.withLock { $0.configuration } }
    func start(configData: Data) async throws { state.withLock { $0.configuration = configData; $0.running = true } }
    func dial(host: String, port: UInt16) async throws -> any AccessRealityPathStream { AccessMemoryRealityStream() }
    func stop() async { state.withLock { $0.running = false } }
}
