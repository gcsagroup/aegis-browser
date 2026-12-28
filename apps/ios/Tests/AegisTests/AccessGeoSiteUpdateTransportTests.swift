import AccessKit
import BrowserKit
import Combine
import CryptoKit
import Foundation
import os
import Security
import SwiftUI
import XCTest
@testable import Aegis

#if DEBUG && targetEnvironment(simulator)
@MainActor
final class GeoSiteRuleUpdateHUDTests: XCTestCase {
    private struct Host: View {
        let status: GeoSiteRuleUpdateHUD.Status?
        let onCancel: () -> Void

        var body: some View {
            Color.clear.overlay {
                GeoSiteRuleUpdateHUD(status: status, cancel: onCancel)
            }
        }
    }

    func testHUDUpdatesProgressAndRoutesCancelToTheLatestAction() async throws {
        var cancelCount = 0
        let controller = UIHostingController(rootView: Host(status: .checking) { XCTFail("Stale cancel action") })
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = controller
        window.isHidden = false
        defer { window.isHidden = true }
        let title = try await waitForView("geosite-hud-status", in: controller)
        XCTAssertEqual((title as? UILabel)?.text, AegisLocalization.string("正在检查更新…"))

        controller.rootView = Host(status: .downloading(fraction: 0.4, size: "3.1 / 7.7 MB")) { cancelCount += 1 }
        let details = try await waitForView("geosite-hud-size", in: controller) {
            ($0 as? UILabel)?.text == "3.1 / 7.7 MB"
        }
        XCTAssertEqual((details as? UILabel)?.text, "3.1 / 7.7 MB")
        XCTAssertNotNil(title.accessibilityValue)
        let cancel = try await waitForView("geosite-cancel-update", in: controller)
        XCTAssertGreaterThanOrEqual(cancel.bounds.height, 44)
        try XCTUnwrap(cancel as? UIButton).sendActions(for: .touchUpInside)
        XCTAssertEqual(cancelCount, 1)

        controller.rootView = Host(status: .verifying) { cancelCount += 1 }
        _ = try await waitForView("geosite-hud-status", in: controller) {
            ($0 as? UILabel)?.text == AegisLocalization.string("正在校验规则…") && $0.accessibilityValue == nil
        }
        controller.rootView = Host(status: nil) {}
        for _ in 0..<60 {
            controller.view.layoutIfNeeded()
            if find("geosite-cancel-update", in: controller.view) == nil { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("HUD was not removed after the update ended")
    }

    private func waitForView(_ identifier: String, in controller: UIHostingController<Host>,
                             when ready: (UIView) -> Bool = { _ in true }) async throws -> UIView {
        for _ in 0..<60 {
            controller.view.layoutIfNeeded()
            if let view = find(identifier, in: controller.view), ready(view) { return view }
            try await Task.sleep(for: .milliseconds(20))
        }
        return try XCTUnwrap(nil, "HUD did not update \(identifier)")
    }

    private func find(_ identifier: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == identifier { return view }
        for child in view.subviews {
            if let match = find(identifier, in: child) { return match }
        }
        return nil
    }
}

/// Fixture URLs and trust live exclusively in XCTest. In particular, the CA
/// replaces the anchors for these sessions and does not replace hostname checks.
struct GeoSiteHTTPSFixture: Sendable {
    struct Contact: Codable, Equatable, Sendable {
        let role: String
        let path: String
        let ifNoneMatch: String?
        let range: String?
        let ifRange: String?
        let cookieSupplied: Bool
        let authSupplied: Bool
        let refererSupplied: Bool
    }

    let metadata: URL
    let asset: URL
    let cdn: URL
    let ca: Data
    private let control: URL

    init() throws {
        let env = ProcessInfo.processInfo.environment
        guard env["AEGIS_GEOSITE_METADATA"] != nil else {
            throw XCTSkip("Run with the geosite-https native fixture")
        }
        func value(_ name: String) throws -> String {
            try XCTUnwrap(env["AEGIS_GEOSITE_" + name], "Run with the geosite-https native fixture")
        }
        metadata = try XCTUnwrap(URL(string: value("METADATA")))
        asset = try XCTUnwrap(URL(string: value("ASSET")))
        cdn = try XCTUnwrap(URL(string: value("CDN")))
        ca = try XCTUnwrap(Data(base64Encoded: value("CA")))
        control = try metadata.appendingPathComponent("_fixture").appendingPathComponent(value("CONTROL"))
    }

    final class Trust: NSObject, URLSessionDelegate {
        let ca: Data

        init(ca: Data) { self.ca = ca }

        func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge) async
            -> (URLSession.AuthChallengeDisposition, URLCredential?) {
            Self.answer(challenge, ca: ca)
        }

        static func answer(_ challenge: URLAuthenticationChallenge, ca: Data)
            -> (URLSession.AuthChallengeDisposition, URLCredential?) {
            guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
                  let trust = challenge.protectionSpace.serverTrust,
                  let anchor = SecCertificateCreateWithData(nil, ca as CFData),
                  SecTrustSetAnchorCertificates(trust, [anchor] as CFArray) == errSecSuccess,
                  SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
                  SecTrustEvaluateWithError(trust, nil) else { return (.cancelAuthenticationChallenge, nil) }
            return (.useCredential, URLCredential(trust: trust))
        }
    }

    func select(_ name: String, version: Int = 0, reset: Bool = false) async throws {
        var request = URLRequest(url: control)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: ["case": name, "version": version, "reset": reset])
        let session = URLSession(configuration: .ephemeral, delegate: Trust(ca: ca), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (_, response) = try await session.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 204)
    }

    func contacts() async throws -> [Contact] {
        let session = URLSession(configuration: .ephemeral, delegate: Trust(ca: ca), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(from: control)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        return try JSONDecoder().decode([Contact].self, from: data)
    }
}

@MainActor
final class AccessGeoSiteUpdateTransportTests: XCTestCase {
    func testEligibleForegroundFetchesPairedOfficialAssetsAndPersistsReceipt() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("base", reset: true)
        let location = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let storage = AccessGeoSiteStorage(directory: location, service: "geosite-test." + UUID().uuidString)
        defer {
            try? FileManager.default.removeItem(at: location)
            SecItemDelete([kSecClass as String: kSecClassGenericPassword,
                           kSecAttrService as String: storage.service] as CFDictionary)
        }
        let cache = AccessGeoSiteCache(storage: storage)
        await cache.restore(migrating: .init(mode: .smart, categories: [.debian, .douban, .meituan]))
        XCTAssertEqual(cache.status, .ready)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let first = UUID()
        let second = UUID()
        coordinator.setGeoSiteForeground(window: first, eligible: true)
        coordinator.setGeoSiteForeground(window: second, eligible: true)
        coordinator.setGeoSiteForeground(window: first, eligible: false)
        for _ in 0..<50 where cache.highWater == nil {
            try await Task.sleep(for: .milliseconds(100))
        }
        let contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.filter { $0.role == "metadata" }.count, 1)
        XCTAssertEqual(contacts.filter { $0.role == "asset" }.count, 2)
        XCTAssertEqual(contacts.filter { $0.role == "cdn" }.count, 2)
        XCTAssertTrue(contacts.allSatisfy { !$0.cookieSupplied && !$0.authSupplied && !$0.refererSupplied })
        let receipt = try XCTUnwrap(cache.highWater)
        XCTAssertEqual(receipt.releaseID, 1000)
        XCTAssertGreaterThan(receipt.database.byteCount, 0)
        coordinator.setGeoSiteForeground(window: second, eligible: false)
        let reopened = AccessGeoSiteCache(storage: storage)
        await reopened.restore()
        XCTAssertEqual(reopened.highWater, receipt)
        XCTAssertEqual(reopened.selection, cache.selection)
        XCTAssertEqual(reopened.view.groups, cache.view.groups)
    }

    func testInterruptedFileResumesAndFallsBackForIncompatibleResponses() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let now = Date()
        for (mode, version, sameRelease, requestCount) in [
            ("resume", 0, true, 1), ("resume-ignore", 0, true, 1),
            ("resume-416", 0, true, 2), ("resume-mismatch", 0, true, 2), ("resume-short-length", 0, true, 2),
            ("resume", 1, false, 1)
        ] {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: directory) }
            let owner = UUID()
            let download = AccessGeoSiteDownload(directory: directory, owner: owner)
            let transport = fixture.transport()
            try await fixture.select("resume-cut", reset: true)
            do {
                _ = try await transport.load(etag: nil, highWater: nil, now: now, download: download)
                XCTFail("Interrupted transfer succeeded")
            } catch {
                XCTAssertNotNil(download.checkpoint(now: now), "\(error)")
            }
            let partial = try XCTUnwrap(download.checkpoint(now: now))
            XCTAssertEqual(partial.count, partial.receipt.database.byteCount * 2 / 5)
            let unrelated = AccessGeoSiteDownload(directory: directory, owner: UUID())
            XCTAssertNil(unrelated.checkpoint(now: now))
            let tail = try FileHandle(forWritingTo: directory.appendingPathComponent("geosite.part"))
            try tail.seekToEnd()
            try tail.write(contentsOf: Data([0x00, 0xFF]))
            try tail.close()

            try await fixture.select(mode, version: version, reset: true)
            let reopened = AccessGeoSiteDownload(directory: directory, owner: owner)
            let result = try await transport.load(etag: "W/\"cached\"", highWater: nil, now: now, download: reopened)
            guard case .candidate(let candidate, _) = result else { return XCTFail("Expected verified candidate") }
            XCTAssertEqual(candidate.receipt.releaseID, Int64(1000 + version))
            let contacts = try await fixture.contacts()
            let dat = contacts.filter { $0.role == "cdn" && $0.path == "/blobs/geosite.dat" }
            XCTAssertEqual(dat.count, requestCount)
            XCTAssertEqual(dat.first?.range, sameRelease ? "bytes=\(partial.count)-" : nil)
            XCTAssertEqual(dat.first?.ifRange, sameRelease ? partial.etag : nil)
            if requestCount == 2 { XCTAssertNil(dat.last?.range) }
            XCTAssertNil(contacts.first?.ifNoneMatch)
            XCTAssertEqual(reopened.checkpoint(now: now)?.count, candidate.receipt.database.byteCount)
        }
    }

    func testRejectsMalformedBodiesUntrustedTLSAndRedirects() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let badCases: [(String, AccessGeoSiteUpdateTransport.Failure)] = [
            ("partial", .status(206)), ("compressed", .encoding), ("wrong-length", .length),
            ("bad-body", .digest), ("over-limit", .length), ("metadata-redirect", .redirect),
            ("wrong-origin", .redirect), ("redirect-twice", .redirect), ("rate-limit", .status(429))
        ]
        let extended = ProcessInfo.processInfo.environment["AEGIS_GEOSITE_FIXTURE_EXTENDED"] == "1"
            ? [("compressed-valid", AccessGeoSiteUpdateTransport.Failure.encoding)] : []
        for (name, expected) in badCases + extended {
            try await fixture.select(name, reset: true)
            do {
                _ = try await fixture.transport().load(etag: nil, highWater: nil, now: Date())
                XCTFail("Unexpected admission: \(name)")
            } catch {
                let actual = error as? AccessGeoSiteUpdateTransport.Failure
                // CFNetwork can reject the truncated fixed-length stream before delivering the response.
                let truncatedBySystem = name == "wrong-length" && actual == .network(URLError.networkConnectionLost.rawValue)
                XCTAssertTrue(actual == expected || truncatedBySystem, "\(name): \(String(describing: actual))")
            }
            let contacts = try await fixture.contacts()
            XCTAssertFalse(contacts.isEmpty, name)
            XCTAssertTrue(contacts.allSatisfy { !$0.cookieSupplied && !$0.authSupplied && !$0.refererSupplied }, name)
            if name == "wrong-origin" || name == "redirect-twice" || name == "metadata-redirect" {
                XCTAssertFalse(contacts.contains { $0.path == "/meta" || $0.path == "/unexpected"
                    || ($0.role == "metadata" && $0.path.hasPrefix("/blobs/")) }, name)
            }
        }
        for name in ["bad-group", "bad-checksum"] {
            try await fixture.select(name, reset: true)
            do {
                _ = try await fixture.transport().load(etag: nil, highWater: nil, now: Date())
                XCTFail("Unexpected admission: \(name)")
            } catch {
                XCTAssertNotNil(error as? AccessGeoSiteAdmission.Failure, name)
            }
        }
        try await fixture.select("base", reset: true)
        do {
            _ = try await fixture.transport(trustFixture: false).load(etag: nil, highWater: nil, now: Date())
            XCTFail("System trust accepted a per-run untrusted certificate")
        } catch {
            let contacts = try await fixture.contacts()
            XCTAssertTrue(contacts.isEmpty)
        }
        do {
            _ = try await fixture.transport(mismatchedHostname: true).load(etag: nil, highWater: nil, now: Date())
            XCTFail("The test anchor must preserve hostname verification")
        } catch {
            let contacts = try await fixture.contacts()
            XCTAssertTrue(contacts.isEmpty)
        }
    }

    func testChunkedCompleteBodyAndWallTimeCeiling() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("chunked", reset: true)
        let chunked = try await fixture.transport().load(etag: nil, highWater: nil, now: Date())
        guard case .candidate(let admitted, _) = chunked else { return XCTFail("Valid complete chunked response was not admitted") }
        XCTAssertEqual(admitted.catalogue.groups, AccessGeoSiteCatalogue.originalConsentGroups)
        try await fixture.select("slow", reset: true)
        do {
            _ = try await fixture.transport(budget: .seconds(1)).load(etag: nil, highWater: nil, now: Date())
            XCTFail("Accepted a response outside the refresh deadline")
        } catch {
            XCTAssertEqual(error as? AccessGeoSiteUpdateTransport.Failure, .deadline)
            let contacts = try await fixture.contacts()
            XCTAssertEqual(contacts.last?.path, "/blobs/geosite.dat")
        }
    }

    func testPacedRuleDownloadContinuesPastOriginalDeadline() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let download = AccessGeoSiteDownload(directory: directory, owner: UUID())
        let now = Date()
        try await fixture.select("paced", reset: true)

        let start = ContinuousClock.now
        let results: (AccessGeoSiteUpdateTransport.Result, AccessGeoSiteUpdateTransport.Result)
        do {
            async let stored = fixture.transport().load(etag: nil, highWater: nil, now: now, download: download)
            async let memory = fixture.transport().load(etag: nil, highWater: nil, now: now)
            results = try await (stored, memory)
        } catch {
            return XCTFail("Paced transfer stopped at \(download.checkpoint(now: now)?.count ?? 0) bytes: \(error)")
        }

        guard case .candidate(let admitted, _) = results.0, case .candidate(let inMemory, _) = results.1 else {
            return XCTFail("Expected verified rules from both download paths")
        }
        XCTAssertGreaterThan(start.duration(to: .now), .seconds(30))
        XCTAssertEqual(download.checkpoint(now: now)?.count, admitted.receipt.database.byteCount)
        XCTAssertEqual(inMemory.receipt, admitted.receipt)
        XCTAssertEqual(admitted.catalogue.groups, AccessGeoSiteCatalogue.originalConsentGroups)
    }
}

extension GeoSiteHTTPSFixture {
    func transport(budget: Duration? = nil, trustFixture: Bool = true,
                   mismatchedHostname: Bool = false) -> AccessGeoSiteUpdateTransport {
        var origin = URLComponents(url: metadata, resolvingAgainstBaseURL: false)!
        if mismatchedHostname { origin.host = "127.0.0.1" }
        return AccessGeoSiteUpdateTransport(metadataURL: origin.url!.appendingPathComponent(AccessGeoSiteAdmission.metadataURL.path),
            assetURL: { URL(string: asset.absoluteString + $0.path)! }, cdnOrigin: cdn,
            canonicalMetadata: { data in
                var release = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
                func canonical(_ record: [String: Any]) -> [String: Any] {
                    var copy = record
                    for key in ["url", "assets_url", "html_url", "browser_download_url"] {
                        guard let value = copy[key] as? String else { continue }
                        for (fixture, official) in [(metadata, "https://api.github.com"), (asset, "https://github.com")] {
                            let prefix = fixture.absoluteString + "/"
                            if value.hasPrefix(prefix) { copy[key] = official + "/" + value.dropFirst(prefix.count) }
                        }
                    }
                    return copy
                }
                release["assets"] = (release["assets"] as? [[String: Any]])?.map(canonical)
                return try JSONSerialization.data(withJSONObject: canonical(release))
            }, authenticate: { challenge in
                if trustFixture { return Trust.answer(challenge, ca: ca) }
                return (.performDefaultHandling, nil)
            }, budget: budget)
    }
}

@MainActor
final class AccessGeoSiteEligibilityTests: XCTestCase {
    func testUpdateNowUsesFreshValidatorAndVerifiedSameReleaseButRepairsMissingData() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("base", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore()
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        let original = try XCTUnwrap(cache.highWater)
        let etag = try XCTUnwrap(cache.refreshState.etag)
        let active = try XCTUnwrap(cache.activeFileSHA256)

        try await fixture.select("base", reset: true)
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .current }
        var contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.map(\.role), ["metadata"])
        XCTAssertEqual(contacts.first?.ifNoneMatch, etag)
        XCTAssertEqual(cache.activeFileSHA256, active)

        try await fixture.select("etag-conflict", reset: true)
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .failed }
        XCTAssertEqual(cache.refreshState.failureCount, 1)
        XCTAssertNil(cache.refreshState.etag)

        // With no validator the fixture must return 200. Receipt identity and
        // intact cached scopes are sufficient to avoid both asset requests.
        try await fixture.select("base", reset: true)
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .current }
        contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.map(\.role), ["metadata"])
        XCTAssertNil(contacts.first?.ifNoneMatch)
        XCTAssertEqual(cache.refreshState.failureCount, 0)
        XCTAssertEqual(cache.highWater, original)
        XCTAssertEqual(cache.activeFileSHA256, active)

        try FileManager.default.removeItem(at: install.storage.blobURL(.active, active))
        try await fixture.select("base", reset: true)
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        contacts = try await fixture.contacts()
        XCTAssertNil(contacts.first?.ifNoneMatch)
        XCTAssertEqual(contacts.map(\.role), ["metadata", "asset", "cdn", "asset", "cdn"])
        XCTAssertEqual(cache.highWater, original)
        XCTAssertTrue(FileManager.default.fileExists(atPath: install.storage.blobURL(.active, active).path))

        try await fixture.select("expand", version: 1)
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        XCTAssertTrue(coordinator.ruleUpdateAwaitsConfirmation)
        XCTAssertFalse(coordinator.ruleUpdateExpansionTooLarge)
        XCTAssertNotNil(coordinator.websiteCategoryProposal(.douban, for: browser))
        XCTAssertEqual(cache.match(URL(string: "https://expanded.example.com/")!), .original)
    }

    func testRecheckFromCurrentNotificationStartsAnotherMetadataRequest() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("base", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }

        for useValidator in [true, false] {
            if !useValidator {
                try await fixture.select("etag-conflict", reset: true)
                try coordinator.requestRuleUpdateNow(for: browser)
                try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .failed }
                XCTAssertNil(cache.refreshState.etag)
            }
            try await fixture.select("base", reset: true)
            var retry: Result<Void, Error>?
            // Invoke from the terminal notification itself. A poll after the
            // refresh stops cannot observe a request swallowed by its cleanup.
            let observer = coordinator.$ruleUpdateState.sink { state in
                guard state == .current, retry == nil else { return }
                retry = Result { try coordinator.requestRuleUpdateNow(for: browser) }
            }
            defer { observer.cancel() }
            try coordinator.requestRuleUpdateNow(for: browser)
            try await install.wait { retry != nil && !coordinator.isRefreshingGeoSite }
            try XCTUnwrap(retry).get()
            let contacts = try await fixture.contacts()
            XCTAssertEqual(contacts.map(\.role), ["metadata", "metadata"])
            XCTAssertEqual(contacts.first?.ifNoneMatch != nil, useValidator)
            XCTAssertNotNil(contacts.last?.ifNoneMatch)
            XCTAssertEqual(coordinator.ruleUpdateState, .current)
        }
    }

    func testUpdateNowCoalescesWindowsAndKeepsManualAndEmptySelectionsSilent() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("slow", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let first = GeoSiteTestInstall.window(coordinator)
        let second = GeoSiteTestInstall.window(coordinator)
        defer { first.closeWindow(); second.closeWindow() }

        XCTAssertFalse(coordinator.canRequestRuleUpdateNow(for: first))
        XCTAssertThrowsError(try coordinator.requestRuleUpdateNow(for: first))
        first.setWindowForeground(true)
        second.setWindowForeground(true)
        XCTAssertNil(cache.updateContext())
        try coordinator.requestRuleUpdateNow(for: first)
        try await waitForDatabaseRequest(fixture)
        XCTAssertFalse(coordinator.canCancelRuleUpdateNow(for: second))
        try coordinator.requestRuleUpdateNow(for: second)
        coordinator.cancelRuleUpdateNow(for: first)
        first.setWindowForeground(false)
        XCTAssertTrue(coordinator.canCancelRuleUpdateNow(for: second))
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        let contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.map(\.role), ["metadata", "asset", "cdn", "asset", "cdn"])
        XCTAssertEqual(cache.highWater?.releaseID, 1000)
        XCTAssertNil(cache.updateContext())
        XCTAssertEqual(cache.selection?.mode, .manual)

        try cache.setSelection(.init(mode: .smart, categories: []))
        XCTAssertNil(cache.updateContext())
        XCTAssertTrue(coordinator.canRequestRuleUpdateNow(for: second))
        try await fixture.select("base", reset: true)
        try coordinator.requestRuleUpdateNow(for: second)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .current }
        let recheck = try await fixture.contacts()
        XCTAssertEqual(recheck.map(\.role), ["metadata"])
        XCTAssertNotNil(recheck.first?.ifNoneMatch)
        install.advance(4 * 86_400)
        coordinator.checkpointGeoSiteClock()
        XCTAssertFalse(coordinator.isRefreshingGeoSite)
        XCTAssertNil(cache.updateContext())
        let afterSweep = try await fixture.contacts()
        XCTAssertEqual(afterSweep, recheck)

        second.switchProfile(to: .privateMode)
        XCTAssertFalse(coordinator.canRequestRuleUpdateNow(for: second))
        XCTAssertThrowsError(try coordinator.requestRuleUpdateNow(for: second))
    }

    func testUpdateNowFailureAndRevocationDoNotLeaveOneShotDemand() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        let other = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow(); other.closeWindow() }
        browser.setWindowForeground(true)
        other.setWindowForeground(true)

        try await fixture.select("rate-limit", reset: true)
        for failures in 1...2 {
            try coordinator.requestRuleUpdateNow(for: browser)
            try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .failed }
            XCTAssertEqual(cache.refreshState.failureCount, failures)
        }
        let failures = try await fixture.contacts()
        XCTAssertEqual(failures.map(\.role), ["metadata", "metadata"])
        XCTAssertNil(cache.updateContext())
        let beforeCancellation = cache.refreshState

        let otherCoordinator = AccessHostStoreCoordinator(channel: .dev)
        let revocations: [@MainActor () -> Void] = [
            { coordinator.cancelRuleUpdateNow(for: browser) },
            { browser.setWindowForeground(false) },
            { _ = browser.newTab() },
            { browser.hostCoordinator = otherCoordinator }
        ]
        for revoke in revocations {
            browser.setWindowForeground(true)
            try await fixture.select("slow", reset: true)
            try coordinator.requestRuleUpdateNow(for: browser)
            try await waitForDatabaseRequest(fixture)
            revoke()
            try await install.wait { !coordinator.isRefreshingGeoSite }
            XCTAssertNil(cache.highWater)
            XCTAssertEqual(cache.refreshState, beforeCancellation)
            browser.hostCoordinator = coordinator
            browser.setWindowForeground(true)
            coordinator.checkpointGeoSiteClock()
            XCTAssertFalse(coordinator.isRefreshingGeoSite)
            let contacts = try await fixture.contacts()
            XCTAssertEqual(contacts.filter { $0.role == "metadata" }.count, 1)
        }
    }

    func testUpdateNowSkipsPausedOverseasWithoutBlockingDomestic() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("overseas", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try coordinator.requestOverseasPreview(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        let scope = AccessOverseasSelection(enabled: true, mode: .all)
        let approval = try await cache.overseasConfirmation(for: scope)
        try await cache.confirmOverseas(approval) { true }
        let overseasTag = try XCTUnwrap(cache.view.overseas.activeTag)

        let now = install.now
        let payload = try JSONSerialization.data(withJSONObject: [
            "schema": 1, "version": 1, "issuedAt": now.timeIntervalSince1970,
            "expiresAt": now.addingTimeInterval(86_400).timeIntervalSince1970,
            "overseasPaused": true, "blockedTags": []
        ])
        let key = Curve25519.Signing.PrivateKey()
        let envelope = try JSONSerialization.data(withJSONObject: [
            "payload": payload.base64EncodedString(), "signature": key.signature(for: payload).base64EncodedString()
        ])
        try cache.acceptRemotePolicy(AccessGeoSiteRemotePolicy.verify(envelope, key: key.publicKey, now: now))
        try await fixture.select("expand", version: 1, reset: true)
        XCTAssertFalse(coordinator.canRequestRuleUpdateNow(for: browser))
        XCTAssertThrowsError(try coordinator.requestRuleUpdateNow(for: browser))
        XCTAssertFalse(coordinator.isRefreshingGeoSite)
        let paused = try await fixture.contacts()
        XCTAssertTrue(paused.isEmpty)

        try cache.setSelection(.init(mode: .smart, categories: [.douban]))
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        XCTAssertEqual(cache.highWater?.releaseID, 1001)
        XCTAssertTrue(cache.view.overseas.remotelyPaused)
        XCTAssertEqual(cache.view.overseas.selection, scope)
        XCTAssertEqual(cache.view.overseas.activeTag, overseasTag)
        XCTAssertTrue(coordinator.ruleUpdateAwaitsConfirmation)
        let reopened = await install.restore()
        XCTAssertEqual(reopened.view.overseas.selection, scope)
        XCTAssertEqual(reopened.view.overseas.activeTag, overseasTag)
    }

    func testUpdateNowKeepsVerifiedWithdrawalWhenWindowLeavesBeforePublication() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("overseas", reset: true)
        let writeGate = OSAllocatedUnfairLock(initialState: (armed: false, reached: false))
        let releaseWrite = DispatchSemaphore(value: 0)
        let install = GeoSiteTestInstall { step in
            guard step == .afterFileSync else { return }
            let shouldPause = writeGate.withLock { gate in
                guard gate.armed, !gate.reached else { return false }
                gate.reached = true
                return true
            }
            if shouldPause { _ = releaseWrite.wait(timeout: .now() + 8) }
        }
        defer { releaseWrite.signal(); install.clean() }
        let cache = await install.restore(migrating: .init(mode: .smart, categories: [.douban]))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try coordinator.requestOverseasPreview(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        let approval = try await cache.overseasConfirmation(for: .init(enabled: true, mode: .all))
        try await cache.confirmOverseas(approval) { true }
        let overseas = try XCTUnwrap(URL(string: "https://youtube.com/"))
        let extraDomestic = try XCTUnwrap(URL(string: "https://expanded.example.com/"))
        XCTAssertEqual(cache.view.overseas.match(overseas), .managed)
        let original = try XCTUnwrap(cache.highWater)

        try await fixture.select("expand", version: 1, reset: true)
        writeGate.withLock { $0.armed = true }
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { writeGate.withLock { $0.reached } }
        XCTAssertEqual(cache.view.overseas.match(overseas), .indeterminate)
        browser.setWindowForeground(false)
        releaseWrite.signal()
        try await install.wait { !coordinator.isRefreshingGeoSite }
        XCTAssertEqual(cache.highWater, original)
        XCTAssertEqual(cache.match(extraDomestic), .original)
        XCTAssertNil(coordinator.websiteCategoryProposal(.douban, for: browser))
        let reopened = await install.restore()
        XCTAssertEqual(reopened.highWater, original)
        XCTAssertEqual(reopened.view.overseas.match(overseas), .indeterminate)
        XCTAssertEqual(reopened.match(extraDomestic), .original)
        browser.setWindowForeground(true)
        XCTAssertFalse(coordinator.isRefreshingGeoSite)
    }

    func testRegionalReviewLosesItsDownloadWhenOriginIsCancelledOrInvalidated() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let website = AccessGeoSiteCache.Selection(mode: .smart, categories: [.douban], region: .mainland,
                                                    automaticScope: .categories)
        let overseas = AccessOverseasSelection(enabled: true, mode: .categories, categories: [.video])

        for invalidation in ["cancel", "background", "tab", "close"] {
            try await fixture.select("slow", reset: true)
            let install = GeoSiteTestInstall()
            defer { install.clean() }
            let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
            let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                         geoSiteTransport: fixture.transport())
            let first = GeoSiteTestInstall.window(coordinator)
            let second = GeoSiteTestInstall.window(coordinator)
            defer { first.closeWindow(); second.closeWindow() }
            first.setWindowForeground(true)
            second.setWindowForeground(true)

            let review = Task { @MainActor in
                try await coordinator.regionalConfirmation(website, overseas: overseas, for: first)
            }
            defer { review.cancel() }
            try await waitForDatabaseRequest(fixture)
            XCTAssertFalse(coordinator.canCancelOverseasPreview(for: second))
            switch invalidation {
            case "cancel": review.cancel()
            case "background": first.setWindowForeground(false)
            case "tab": _ = first.newTab()
            default: first.closeWindow()
            }
            // The fixture holds the DAT response for three seconds.
            try await install.wait(attempts: 30) { !coordinator.isRefreshingGeoSite }
            do {
                _ = try await review.value
                XCTFail("Invalidated regional review produced a confirmation: \(invalidation)")
            } catch is CancellationError {
            } catch AccessGeoSiteCache.Failure.stale {
            }
            XCTAssertEqual(coordinator.ruleUpdateState, .idle)
            XCTAssertNil(cache.highWater)
            XCTAssertNil(cache.overseasPreview)
            let contacts = try await fixture.contacts()
            XCTAssertEqual(contacts.filter { $0.role == "metadata" }.count, 1)
        }
    }

    func testCancellingReviewKeepsAnotherWindowsPreviewOnTheSameFlight() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("overseas", reset: true)
        let writeGate = OSAllocatedUnfairLock(initialState: (armed: false, reached: false))
        let releaseWrite = DispatchSemaphore(value: 0)
        let install = GeoSiteTestInstall { step in
            guard step == .afterFileSync else { return }
            let firstWrite = writeGate.withLock { gate in
                guard gate.armed, !gate.reached else { return false }
                gate.reached = true
                return true
            }
            if firstWrite { _ = releaseWrite.wait(timeout: .now() + 8) }
        }
        defer { releaseWrite.signal(); install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let first = GeoSiteTestInstall.window(coordinator)
        let second = GeoSiteTestInstall.window(coordinator)
        defer { first.closeWindow(); second.closeWindow() }
        first.setWindowForeground(true)
        second.setWindowForeground(true)
        let website = AccessGeoSiteCache.Selection(mode: .smart, categories: [.douban], region: .mainland,
                                                    automaticScope: .categories)
        let overseas = AccessOverseasSelection(enabled: true, mode: .categories, categories: [.video])
        writeGate.withLock { $0.armed = true }
        let review = Task { @MainActor in
            try await coordinator.regionalConfirmation(website, overseas: overseas, for: first)
        }
        defer { review.cancel() }

        try await install.wait { writeGate.withLock { $0.reached } }
        XCTAssertFalse(coordinator.canCancelOverseasPreview(for: second))
        try coordinator.requestOverseasPreview(for: second)
        XCTAssertTrue(coordinator.canCancelOverseasPreview(for: second))
        first.setWindowForeground(false)
        do {
            _ = try await review.value
            XCTFail("Backgrounded review produced a confirmation while the second window was still downloading")
        } catch AccessGeoSiteCache.Failure.stale {
        }
        XCTAssertTrue(coordinator.isRefreshingGeoSite)
        releaseWrite.signal()
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        XCTAssertEqual(coordinator.overseasPreview?.release, cache.highWater?.tag)
        let contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.map(\.role), ["metadata", "asset", "cdn", "asset", "cdn"])
    }

    func testOrdinaryPreviewStopsWhenItsWindowLeavesEvenWithAnotherForegroundWindow() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("slow", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let first = GeoSiteTestInstall.window(coordinator)
        let second = GeoSiteTestInstall.window(coordinator)
        defer { first.closeWindow(); second.closeWindow() }
        first.setWindowForeground(true)
        second.setWindowForeground(true)
        try coordinator.requestOverseasPreview(for: first)
        try await waitForDatabaseRequest(fixture)
        XCTAssertTrue(coordinator.canCancelOverseasPreview(for: first))
        XCTAssertFalse(coordinator.canCancelOverseasPreview(for: second))
        first.setWindowForeground(false)
        try await install.wait(attempts: 30) { !coordinator.isRefreshingGeoSite }
        XCTAssertNil(cache.highWater)
        XCTAssertNil(cache.overseasPreview)
        XCTAssertEqual(coordinator.ruleUpdateState, .idle)
    }

    private func waitForDatabaseRequest(_ fixture: GeoSiteHTTPSFixture, file: StaticString = #filePath,
                                        line: UInt = #line) async throws {
        for _ in 0..<80 {
            if try await fixture.contacts().contains(where: { $0.role == "cdn" && $0.path == "/blobs/geosite.dat" }) { return }
            try await Task.sleep(for: .milliseconds(25))
        }
        XCTFail("GeoSite database request did not start", file: file, line: line)
        throw CocoaError(.featureUnsupported)
    }

    func testManualRuleDownloadRestoresAfterRestartAndResumesOnDemand() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init())
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        browser.setWindowForeground(true)
        try await fixture.select("resume-cut", reset: true)
        try coordinator.requestOverseasPreview(for: browser)
        XCTAssertEqual(coordinator.ruleUpdateState, .checking)
        try await install.wait { coordinator.ruleUpdateState.isInterrupted && !coordinator.isRefreshingGeoSite }
        let state = coordinator.ruleUpdateState
        guard case .interrupted(let saved) = state else { return XCTFail("Missing interrupted state") }
        XCTAssertGreaterThan(saved, 0)
        XCTAssertNil(cache.highWater)
        browser.closeWindow()

        try await fixture.select("resume", reset: true)
        let reopened = await install.restore()
        let next = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: reopened,
                                              geoSiteTransport: fixture.transport())
        let reopenedBrowser = GeoSiteTestInstall.window(next)
        defer { reopenedBrowser.closeWindow() }
        reopenedBrowser.setWindowForeground(true)
        await next.restoreRuleDownloadStatus()
        XCTAssertEqual(next.ruleUpdateState, state)
        let beforeContinue = try await fixture.contacts()
        XCTAssertTrue(beforeContinue.isEmpty)

        try next.requestOverseasPreview(for: reopenedBrowser)
        try await install.wait { !next.isRefreshingGeoSite && next.ruleUpdateState == .updated }
        XCTAssertNotNil(reopened.overseasPreview)
        let afterContinue = try await fixture.contacts()
        XCTAssertEqual(afterContinue.last?.range, "bytes=\(saved)-")
        XCTAssertNil(reopened.ruleDownload?.checkpoint(now: install.now))
    }

    func testImmediateRestartAfterCancelAndExpiredOfficialPreview() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init())
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try await fixture.select("overseas", version: 1, reset: true)
        try coordinator.requestOverseasPreview(for: browser)
        coordinator.cancelOverseasPreview(for: browser)
        try coordinator.requestOverseasPreview(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.displayedRuleUpdateState == .updated }
        XCTAssertNotNil(coordinator.overseasPreview)
        install.advance(90 * 86_400)
        XCTAssertNil(coordinator.overseasPreview)
        XCTAssertEqual(coordinator.displayedRuleUpdateState, .idle)
    }

    func testCancellingInterruptedManualUpdateDiscardsItsCheckpoint() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init())
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try await fixture.select("resume-cut", reset: true)
        try coordinator.requestOverseasPreview(for: browser)
        try await install.wait { coordinator.ruleUpdateState.isInterrupted && !coordinator.isRefreshingGeoSite }
        let contactsBeforeCancel = try await fixture.contacts()

        coordinator.cancelOverseasPreview(for: browser)
        XCTAssertEqual(coordinator.ruleUpdateState, .idle)
        XCTAssertFalse(coordinator.canCancelOverseasPreview(for: browser))
        try await install.wait { cache.ruleDownload?.checkpoint(now: install.now) == nil }
        await coordinator.restoreRuleDownloadStatus()
        XCTAssertEqual(coordinator.ruleUpdateState, .idle)
        let contactsAfterCancel = try await fixture.contacts()
        XCTAssertEqual(contactsBeforeCancel, contactsAfterCancel)
    }

    func testRegionalReviewRetriesFailedOfficialDownloadBeforeConfirming() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init())
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)

        try await fixture.select("rate-limit", reset: true)
        try coordinator.requestOverseasPreview(for: browser)
        try await install.wait { cache.refreshState.failureCount == 1 && !coordinator.isRefreshingGeoSite }
        XCTAssertGreaterThan(try XCTUnwrap(cache.refreshState.nextAttempt), install.now)
        XCTAssertNil(cache.overseasPreview)

        try await fixture.select("overseas", version: 1)
        let selection = AccessGeoSiteCache.Selection(mode: .smart, categories: [.douban], region: .outsideMainland,
                                                     automaticScope: .categories)
        let overseas = AccessOverseasSelection(enabled: true, mode: .categories, categories: [.video])
        let offer = try await coordinator.regionalConfirmation(selection, overseas: overseas, for: browser)
        XCTAssertEqual(cache.highWater?.releaseID, 1001)
        XCTAssertEqual(offer.overseasVersion, cache.highWater?.tag)
        XCTAssertNotNil(offer.overseasVersion)
        try await coordinator.confirmRegional(offer, for: browser) { true }
        XCTAssertEqual(cache.selection, selection)
        XCTAssertEqual(cache.view.overseas.selection, overseas)
        XCTAssertEqual(cache.refreshState.failureCount, 0)
    }

    func testWeak304KeepsOriginalExpiryAndSurvivesOfflineColdRestart() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("base", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore()
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try await install.wait { cache.highWater?.releaseID == 1000 }
        let first = try XCTUnwrap(cache.highWater)
        let deadline = try first.validityDeadline()
        let etag = try XCTUnwrap(cache.refreshState.etag)
        XCTAssertTrue(etag.hasPrefix("W/"))
        let activeFile = cache.activeFileSHA256
        let firstAttempt = try XCTUnwrap(cache.refreshState.lastRequest)

        XCTAssertEqual(cache.view.refreshDays, 3)
        coordinator.startForegroundSweep()
        install.advance(3 * 86_400 + 1)
        try await install.wait(attempts: 550) {
            cache.refreshState.lastRequest != firstAttempt && cache.refreshState.failureCount == 0
                && (cache.refreshState.nextAttempt?.timeIntervalSince(install.now) ?? 0) > 2 * 86_400
        }
        let contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.map(\.role), ["metadata", "asset", "cdn", "asset", "cdn", "metadata"])
        XCTAssertNil(contacts.first?.ifNoneMatch)
        XCTAssertEqual(contacts.last?.ifNoneMatch, etag)
        XCTAssertEqual(cache.highWater, first)
        XCTAssertEqual(cache.activeFileSHA256, activeFile)
        let context = try XCTUnwrap(cache.updateContext())
        let receipt = await cache.conditionalReceipt(using: context)
        XCTAssertEqual(receipt?.receipt, first)

        browser.closeWindow()
        let offline = await install.restore()
        XCTAssertEqual(offline.highWater, first)
        XCTAssertEqual(offline.activeFileSHA256, activeFile)
        XCTAssertEqual(offline.refreshState, cache.refreshState)
        guard case .available(_, let version) = offline.view.groups[.douban] else { return XCTFail("Cold restore lost verified active") }
        XCTAssertEqual(version?.expiry, deadline)
        XCTAssertEqual(offline.match(URL(string: "https://www.douban.com/")!), .managed)
        let after = try await fixture.contacts()
        XCTAssertEqual(after, contacts)
        attachWitness(after, name: "Weak 304 and offline restored receipt")
    }

    func testScheduledLedgerWriteFailureBacksOffAndStillAllowsExplicitRetry() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("base", reset: true)
        let failing = OSAllocatedUnfairLock(initialState: false)
        let writeFailures = OSAllocatedUnfairLock(initialState: 0)
        let install = GeoSiteTestInstall { step in
            guard step == .writeLedger, failing.withLock({ $0 }) else { return }
            writeFailures.withLock { $0 += 1 }
            throw CocoaError(.fileWriteNoPermission)
        }
        defer { install.clean() }
        let cache = await install.restore()
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        let observer = coordinator.$ruleUpdateState.sink { state in
            if state == .checking { failing.withLock { $0 = true } }
        }
        browser.setWindowForeground(true)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .failed }
        observer.cancel()

        XCTAssertEqual(writeFailures.withLock { $0 }, 2)
        XCTAssertNil(cache.refreshState.nextAttempt)
        let blocked = try await fixture.contacts()
        XCTAssertTrue(blocked.isEmpty)

        // An explicit request can retry before the deadline. Leave the
        // failpoint active so the verified download remains resumable and
        // the second failure extends the backoff.
        try coordinator.requestRuleUpdateNow(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState.isInterrupted }
        XCTAssertNil(cache.refreshState.nextAttempt)
        let retried = try await fixture.contacts()
        XCTAssertEqual(retried.filter { $0.role == "metadata" }.count, 1)

        failing.withLock { $0 = false }
        install.advance(61)
        coordinator.checkpointGeoSiteClock()
        XCTAssertFalse(coordinator.isRefreshingGeoSite)
        install.advance(240)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        let recovered = try await fixture.contacts()
        XCTAssertEqual(recovered.filter { $0.role == "metadata" }.count, 2)
        XCTAssertEqual(cache.refreshState.failureCount, 0)
    }

    func testTransientErrorsBackOffAndOnlyCompleteNewerRemovalPersists() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("base", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore()
        try cache.setRefreshInterval(days: 1)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try await install.wait { cache.highWater?.releaseID == 1000 }
        var elapsed = 86_401.0
        let target = URL(string: "https://www.douban.com/")!
        for (index, delay) in [60.0, 300, 1_800, 21_600, 21_600].enumerated() {
            // Set the response before advancing the clock. The previous flight
            // can reconcile a newly due refresh as soon as it finishes cleanup.
            try await fixture.select(index == 0 ? "missing-metadata" : "rate-limit", version: 1)
            let previousRequest = cache.refreshState.lastRequest
            install.advance(elapsed)
            coordinator.checkpointGeoSiteClock()
            try await install.wait {
                // At the backoff cap the reservation and recorded failure can
                // have the same count and delay. Wait for the actual response.
                !coordinator.isRefreshingGeoSite && cache.refreshState.lastRequest != previousRequest
                    && cache.refreshState.failureCount == min(index + 1, 4)
                    && abs((cache.refreshState.nextAttempt?.timeIntervalSince(install.now) ?? 0) - delay) < 3
            }
            XCTAssertEqual(cache.match(target), .managed)
            XCTAssertEqual(cache.highWater?.releaseID, 1000)
            let cold = await install.restore()
            XCTAssertEqual(cold.refreshState, cache.refreshState)
            // Brief foreground oscillation must not bypass the recorded retry.
            let last = cache.refreshState.lastRequest
            browser.setWindowForeground(false)
            browser.setWindowForeground(true)
            XCTAssertEqual(cache.refreshState.lastRequest, last)
            elapsed = delay + 1
        }
        try await fixture.select("removed", version: 2)
        install.advance(elapsed)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { cache.highWater?.releaseID == 1002 }
        XCTAssertEqual(cache.match(target), .original)
        XCTAssertTrue(cache.selection?.categories.contains(.douban) == true)
        XCTAssertEqual(cache.refreshState.failureCount, 0)
        browser.closeWindow()
        install.advance(8 * 86_400)
        let offline = await install.restore()
        XCTAssertEqual(offline.view.groups[.douban], .withdrawn(cache.highWater!.tag))
        XCTAssertTrue(offline.selection?.categories.contains(.douban) == true)
        let contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.filter { $0.role == "metadata" }.count, 7)
        XCTAssertEqual(contacts.filter { $0.role == "cdn" }.count, 4)
        attachWitness(contacts, name: "Transient errors, capped backoff and official removal")
    }

    func testScheduledPartialOverseasRejectionCommitsDomesticAndBacksOff() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("overseas", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: []))
        try cache.setRefreshInterval(days: 1)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try coordinator.requestOverseasPreview(for: browser)
        try await install.wait { !coordinator.isRefreshingGeoSite && coordinator.ruleUpdateState == .updated }
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        try cache.setSelection(.init(mode: .smart, categories: [.douban]))
        XCTAssertTrue(cache.wantsOverseasRules)
        let domestic = try XCTUnwrap(URL(string: "https://www.douban.com/"))
        let overseas = try XCTUnwrap(URL(string: "https://www.youtube.com/"))
        XCTAssertEqual(cache.match(domestic), .managed)
        XCTAssertEqual(cache.runtimeView().overseas.match(overseas), .managed)

        try await fixture.select("removed", version: 1, reset: true)
        install.advance(86_401)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { !coordinator.isRefreshingGeoSite && cache.highWater?.releaseID == 1001 }
        XCTAssertEqual(coordinator.ruleUpdateState, .failed)
        XCTAssertEqual(cache.match(domestic), .original)
        XCTAssertEqual(cache.view.groups[.douban], .withdrawn(try XCTUnwrap(cache.highWater).tag))
        XCTAssertNotEqual(cache.runtimeView().overseas.match(overseas), .managed)
        XCTAssertEqual(cache.refreshState.failureCount, 1)
        XCTAssertNil(cache.refreshState.checkedAt)
        let firstRetry = try XCTUnwrap(cache.refreshState.nextAttempt)
        XCTAssertEqual(firstRetry.timeIntervalSince(install.now), 60, accuracy: 3)
        let cold = await install.restore()
        XCTAssertEqual(cold.refreshState, cache.refreshState)
        XCTAssertEqual(cold.match(domestic), .original)

        browser.setWindowForeground(false)
        browser.setWindowForeground(true)
        XCTAssertFalse(coordinator.isRefreshingGeoSite)
        let firstContacts = try await fixture.contacts()
        XCTAssertEqual(firstContacts.filter { $0.role == "metadata" }.count, 1)

        install.advance(61)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { !coordinator.isRefreshingGeoSite && cache.refreshState.lastRequest != cold.refreshState.lastRequest }
        XCTAssertEqual(coordinator.ruleUpdateState, .failed)
        XCTAssertEqual(cache.refreshState.failureCount, 2)
        let secondRetry = try XCTUnwrap(cache.refreshState.nextAttempt)
        XCTAssertEqual(secondRetry.timeIntervalSince(install.now), 300, accuracy: 3)
        let retryMetadata = try await fixture.contacts().filter { $0.role == "metadata" }
        XCTAssertEqual(retryMetadata.count, 2)
        XCTAssertNil(retryMetadata.last?.ifNoneMatch)

        try await fixture.select("overseas", version: 2)
        install.advance(301)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { !coordinator.isRefreshingGeoSite && cache.highWater?.releaseID == 1002 }
        XCTAssertEqual(coordinator.ruleUpdateState, .updated)
        XCTAssertEqual(cache.refreshState.failureCount, 0)
        XCTAssertNotNil(cache.refreshState.checkedAt)
    }

    func testConflicting304AndMissingOrExpiredActiveRequireUnconditionalRecovery() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("base", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore()
        try cache.setRefreshInterval(days: 1)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try await install.wait { cache.highWater?.releaseID == 1000 }
        let initial = try XCTUnwrap(cache.highWater)
        let etag = try XCTUnwrap(cache.refreshState.etag)
        try await fixture.select("etag-conflict")
        install.advance(86_401)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { cache.refreshState.failureCount == 1 }
        var contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.last?.ifNoneMatch, etag)
        XCTAssertNil(cache.refreshState.etag)
        XCTAssertEqual(cache.highWater, initial)

        try await fixture.select("base")
        install.advance(61)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { cache.refreshState.etag == etag }
        contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.filter { $0.role == "metadata" }.last?.ifNoneMatch, nil)
        XCTAssertEqual(cache.highWater, initial)
        let active = try XCTUnwrap(cache.activeFileSHA256)
        try FileManager.default.removeItem(at: install.storage.blobURL(.active, active))
        try await fixture.select("stale-304")
        install.advance(86_401)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { cache.refreshState.failureCount == 1 }
        contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.last?.role, "metadata")
        XCTAssertNil(contacts.last?.ifNoneMatch)

        try await fixture.select("base")
        install.advance(61)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { cache.refreshState.etag == etag }
        try await fixture.select("stale-304")
        install.advance(7 * 86_400)
        coordinator.checkpointGeoSiteClock()
        try await install.wait { cache.refreshState.failureCount == 1 }
        contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.last?.role, "metadata")
        XCTAssertNil(contacts.last?.ifNoneMatch)
        XCTAssertEqual(cache.highWater, initial)
        XCTAssertEqual(cache.match(URL(string: "https://debian.org/")!), .managed)
        attachWitness(contacts, name: "304 conflict, missing file, repair and expiry")
    }

    func testLastNormalWindowCancelsAndManualEmptyPrivateAndNonDEVStaySilent() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("slow", reset: true)
        let install = GeoSiteTestInstall()
        defer { install.clean() }
        let cache = await install.restore(migrating: .init(mode: .manual, categories: [.debian]))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache,
                                                     geoSiteTransport: fixture.transport())
        let first = GeoSiteTestInstall.window(coordinator)
        let second = GeoSiteTestInstall.window(coordinator)
        defer { first.closeWindow(); second.closeWindow() }
        first.setWindowForeground(true)
        second.setWindowForeground(true)
        let tab = try XCTUnwrap(first.activeTab)
        try await Task.sleep(for: .milliseconds(180))
        XCTAssertNil(cache.refreshState.lastRequest)
        try cache.setSelection(.init(mode: .smart, categories: []))
        try await Task.sleep(for: .milliseconds(180))
        let initialContacts = try await fixture.contacts()
        XCTAssertTrue(initialContacts.isEmpty)

        let selection = try XCTUnwrap(coordinator.websiteCategories(for: tab))
        coordinator.setWebsiteCategory(.debian, selected: true, from: selection, for: tab)
        for _ in 0..<60 {
            if try await fixture.contacts().contains(where: { $0.role == "cdn" && $0.path == "/blobs/geosite.dat" }) { break }
            try await Task.sleep(for: .milliseconds(40))
        }
        let before = try await fixture.contacts()
        XCTAssertEqual(before.filter { $0.role == "metadata" }.count, 1)
        XCTAssertTrue(before.contains { $0.role == "cdn" && $0.path == "/blobs/geosite.dat" })
        first.closeWindow()
        second.switchProfile(to: .privateMode)
        try await Task.sleep(for: .milliseconds(3_250))
        XCTAssertNil(cache.highWater)
        XCTAssertNotNil(cache.refreshState.lastRequest)
        let last = cache.refreshState.lastRequest
        install.advance(2 * 86_400)
        coordinator.checkpointGeoSiteClock()
        let privateTab = try XCTUnwrap(second.activeTab)
        XCTAssertNil(coordinator.websiteCategories(for: privateTab))
        XCTAssertNil(coordinator.websiteCategoryProposal(.debian, for: second))

        for channel: AccessReleaseChannel in [.release, .unknown] {
            let ineligible = AccessHostStoreCoordinator(channel: channel, geoSiteCache: cache, geoSiteTransport: fixture.transport())
            let window = GeoSiteTestInstall.window(ineligible)
            window.setWindowForeground(true)
            ineligible.checkpointGeoSiteClock()
            let guest = try XCTUnwrap(window.activeTab)
            XCTAssertNil(ineligible.websiteCategories(for: guest))
            window.closeWindow()
        }
        try await Task.sleep(for: .milliseconds(300))
        let after = try await fixture.contacts()
        XCTAssertEqual(after, before)
        XCTAssertEqual(cache.refreshState.lastRequest, last)
        attachWitness(after, name: "Single in-flight request, cancelled before publication")
    }

    private func attachWitness(_ contacts: [GeoSiteHTTPSFixture.Contact], name: String) {
        attachGeoSiteWitness((try? String(decoding: JSONEncoder().encode(contacts), as: UTF8.self)) ?? "", name: name)
    }
}

@MainActor
final class AccessGeoSiteFrozenTransportTests: XCTestCase {
    func testFrozenOfficialPairedAssetsThroughNativeHTTPS() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        guard ProcessInfo.processInfo.environment["AEGIS_GEOSITE_FROZEN"] != "0" else {
            throw XCTSkip("Run with the fixture and complete frozen official assets")
        }
        try await fixture.select("frozen-official", reset: true)
        let result = try await fixture.transport().load(etag: nil, highWater: nil, now: AccessGeoSiteTestVector.now)
        guard case .candidate(let candidate, _) = result else { return XCTFail("Expected complete official 200 assets") }
        XCTAssertEqual(candidate.receipt.tag, AccessGeoSiteTestVector.frozenTag)
        XCTAssertEqual(candidate.receipt.database.byteCount, 7_750_066)
        XCTAssertEqual(candidate.receipt.database.sha256, AccessGeoSiteTestVector.frozenSHA256)
        XCTAssertEqual(candidate.catalogue.groups, AccessGeoSiteCatalogue.originalConsentGroups)
        XCTAssertEqual(candidate.categoryCount, 1_572)
        let contacts = try await fixture.contacts()
        XCTAssertEqual(contacts.map(\.role), ["metadata", "asset", "cdn", "asset", "cdn"])
        attachGeoSiteWitness(geoSiteReceipt(candidate), name: "Frozen official native HTTPS and admission")
    }
}

@MainActor
final class AccessGeoSiteLiveTransportTests: XCTestCase {
    func testCanonicalLatestAndPairedAssetsUsingSystemTrust() async throws {
        guard ProcessInfo.processInfo.environment["AEGIS_GEOSITE_LIVE"] == "1" else {
            throw XCTSkip("Opt in with the geosite-live native runner")
        }
        let transport = AccessGeoSiteUpdateTransport()
        let result = try await transport.load(etag: nil, highWater: nil, now: Date())
        guard case .candidate(let latest, let validator) = result else { return XCTFail("Expected latest metadata and both complete assets") }
        XCTAssertGreaterThan(latest.categoryCount, 0)
        let etag = try XCTUnwrap(validator, "GitHub latest supplied no usable validator")
        let next = try await transport.load(etag: etag, highWater: latest.receipt, now: Date())
        let second: String
        switch next {
        case .notModified(let responseTag):
            if let responseTag { XCTAssertEqual(responseTag, etag) }
            second = "next_metadata_status=304"
        case .candidate(let publishedDuringRun, _):
            XCTAssertGreaterThan(publishedDuringRun.receipt.tag, latest.receipt.tag)
            second = "next_metadata_status=200\n" + geoSiteReceipt(publishedDuringRun)
        case .verifiedRelease:
            return XCTFail("A metadata-only replay requires a supplied verified receipt")
        }
        attachGeoSiteWitness(geoSiteReceipt(latest) + "\n" + second, name: "Canonical GitHub native HTTPS and admission")
    }
}

private func geoSiteReceipt(_ candidate: AccessGeoSiteAdmission.Candidate) -> String {
    let receipt = candidate.receipt
    return """
    metadata_status=200 database_status=200 checksum_status=200
    tag=\(receipt.tag) release_id=\(receipt.releaseID) groups=\(candidate.categoryCount)
    database_id=\(receipt.database.id) bytes=\(receipt.database.byteCount) sha256=\(receipt.database.sha256)
    checksum_id=\(receipt.checksum.id) bytes=\(receipt.checksum.byteCount) sha256=\(receipt.checksum.sha256)
    """
}

private extension XCTestCase {
    func attachGeoSiteWitness(_ value: String, name: String) {
        let witness = XCTAttachment(string: value)
        witness.name = name
        witness.lifetime = .keepAlways
        add(witness)
    }
}

@MainActor
private struct GeoSiteTestInstall {
    let storage: AccessGeoSiteStorage
    private let offset = OSAllocatedUnfairLock(initialState: 0.0)

    init(failpoint: @escaping @Sendable (AccessGeoSiteStorage.Step) throws -> Void = { _ in }) {
        storage = AccessGeoSiteStorage(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString),
                                        service: "geosite-native." + UUID().uuidString, failpoint: failpoint)
    }

    var now: Date { Date().addingTimeInterval(offset.withLock { $0 }) }
    func advance(_ seconds: TimeInterval) { offset.withLock { $0 += seconds } }

    func restore(migrating: AccessGeoSiteCache.Selection = .init(mode: .smart, categories: [.debian, .douban, .meituan]))
        async -> AccessGeoSiteCache {
        let offset = self.offset
        let cache = AccessGeoSiteCache(storage: storage,
            time: .init(wall: { Date().addingTimeInterval(offset.withLock { $0 }) }))
        await cache.restore(migrating: migrating)
        return cache
    }

    func clean() {
        try? FileManager.default.removeItem(at: storage.directory)
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: storage.service] as CFDictionary)
    }

    static func window(_ coordinator: AccessHostStoreCoordinator) -> BrowserSession {
        BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
    }

    func wait(attempts: Int = 150, file: StaticString = #filePath, line: UInt = #line,
              _ condition: @MainActor () -> Bool) async throws {
        for _ in 0..<attempts {
            if condition() { return }
            try await Task.sleep(for: .milliseconds(40))
        }
        XCTFail("GeoSite state did not settle", file: file, line: line)
        throw CocoaError(.featureUnsupported)
    }
}

@MainActor
final class AccessGeoSiteSettingsFixtureTests: XCTestCase {
    func testPrepareVerifiedStagedScopeForSettings() async throws {
        let fixture = try GeoSiteHTTPSFixture()
        try await fixture.select("expand", version: 1, reset: true)
        let storage = try AccessGeoSiteStorage.consentUITest(keep: false)
        let cache = AccessGeoSiteCache(storage: storage)
        await cache.restore(migrating: .init(mode: .smart, categories: [.debian, .douban]))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, geoSiteTransport: fixture.transport())
        let browser = GeoSiteTestInstall.window(coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        try await GeoSiteTestInstall().wait { cache.highWater?.releaseID == 1001 }
        let proposal = try XCTUnwrap(coordinator.websiteCategoryProposal(.douban, for: browser))
        XCTAssertEqual(proposal.addedRules.map(\.host), ["expanded.example.com"])
        let receipt = try XCTUnwrap(cache.highWater)
        let reopened = AccessGeoSiteCache(storage: storage)
        await reopened.restore()
        XCTAssertEqual(reopened.highWater, receipt)
        XCTAssertEqual(reopened.view.staged[.douban]?.addedRules, proposal.addedRules)
    }
}

@MainActor
final class AccessGeoSiteSwitchingTests: XCTestCase {
    func testWindowForegroundEpochInvalidatesApprovalDuringDiskPublish() async throws {
        let blocked = OSAllocatedUnfairLock(initialState: false)
        let armed = OSAllocatedUnfairLock(initialState: false)
        let resume = DispatchSemaphore(value: 0)
        let storage = AccessGeoSiteStorage(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString),
                                           service: "geosite-approval." + UUID().uuidString) { step in
            if step == .afterFileSync, armed.withLock({ $0 }) {
                blocked.withLock { $0 = true }
                guard resume.wait(timeout: .now() + 6) == .success else { throw CocoaError(.fileWriteUnknown) }
            }
        }
        defer {
            resume.signal()
            try? FileManager.default.removeItem(at: storage.directory)
            SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: storage.service] as CFDictionary)
        }
        let cache = AccessGeoSiteCache(storage: storage, time: .init(wall: { AccessGeoSiteTestVector.now }))
        await cache.restore(migrating: .init(mode: .smart, categories: [.douban]))
        typealias Vector = AccessGeoSiteTestVector
        let raw = Vector.group("DOUBAN", rules: [
            Vector.rule(2, "douban.com"), Vector.rule(2, "douban.fm"), Vector.rule(2, "doubanio.com"),
            Vector.rule(2, "expanded.example.com")
        ])
        let candidate = try Vector.admit(raw, newer: true)
        try await cache.apply(candidate, using: XCTUnwrap(cache.updateContext()))
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache)
        let window = GeoSiteTestInstall.window(coordinator)
        let other = GeoSiteTestInstall.window(coordinator)
        defer { window.closeWindow(); other.closeWindow() }
        window.setWindowForeground(true)
        other.setWindowForeground(true)
        let proposal = try XCTUnwrap(coordinator.websiteCategoryProposal(.douban, for: window))
        armed.withLock { $0 = true }
        let click = Task { await coordinator.confirmWebsiteCategory(proposal, for: window) }
        try await GeoSiteTestInstall().wait { blocked.withLock { $0 } }
        window.switchProfile(to: .privateMode)
        XCTAssertNil(coordinator.websiteCategoryProposal(.douban, for: window))
        window.switchProfile(to: .standard)
        resume.signal()
        let accepted = await click.value
        XCTAssertFalse(accepted)
        XCTAssertEqual(cache.match(URL(string: "https://expanded.example.com/")!), .original)
        XCTAssertEqual(coordinator.websiteCategoryProposal(.douban, for: other), proposal)
    }
}
#endif
