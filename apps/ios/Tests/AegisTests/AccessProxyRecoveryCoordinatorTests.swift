import AccessKit
@testable import BrowserKit
import UIKit
import WebKit
import XCTest
@testable import Aegis

@MainActor
final class AccessProxyRecoveryCoordinatorTests: XCTestCase {
    func testLockedBetaPreservesSavedServiceRouteWithoutDirectRecovery() async throws {
        let suite = "locked-beta-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let host = "requires-service.invalid"
        defaults.set([host: "service"], forKey: "browser.websiteAcceleration.siteChoices.v1")
        for internalBeta in [true, false] {
            let catalogue = AccessAlphaNodeCatalogue(channel: "beta", profile: "beta", bundleID: "com.gcsa.aegis",
                data: nil, privateBetaData: internalBeta ? Data() : nil, externalBetaData: internalBeta ? nil : Data(),
                internalTesting: internalBeta, defaults: defaults)
            XCTAssertTrue(catalogue.isBetaCatalogue)
            XCTAssertFalse(catalogue.enablesWebsiteAcceleration)
            let publisher = AccessThreeXUIWebEntry.makePublisher(
                for: .init(isSelected: false, configuration: nil), alphaNodes: catalogue) { _, finish in finish() }
            let coordinator = AccessHostStoreCoordinator(publisher: publisher, channel: .beta,
                privateBetaWebsiteAcceleration: catalogue.isBetaCatalogue, locationPreferences: defaults)
            let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
            defer { browser.closeWindow() }
            let tab = try XCTUnwrap(browser.activeTab)
            let url = try XCTUnwrap(URL(string: "https://" + host + "/"))
            XCTAssertTrue(coordinator.requiresProxy(tab: tab, url: url))
            tab.loadFromAddressBar(url)
            await settle { tab.lastMainFrameFailure?.url == url }
            XCTAssertEqual(tab.lastMainFrameFailure?.url, url)
            XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .required)
            XCTAssertEqual(tab.recoveryLoadCount, 0)
        }
    }

    func testRejectedReplacementConsumerDoesNotOutliveItsWaiterOrReleaseOldStore() async throws {
        var shutdowns: [String] = []
        let publisher = AccessProxyEntryPublisher(provision: { generation, _ in
            .init(endpoint: .init(identity: "listener-\(generation)", generation: generation,
                                  loopbackHost: "127.0.0.1", port: UInt16(18_250 + generation), state: .ready),
                  listenerReady: true, runtimeHealthy: true, bridgeInstalled: true)
        }, shutdown: { shutdowns.append($0) })
        let coordinator = AccessHostStoreCoordinator(publisher: publisher)
        let key = AccessHostStoreKey(scopeID: "ordinary", host: try AccessSiteHost("retiring.invalid"), isPrivate: false)
        let oldRequest = AccessProxyEntryPrepareRequest(operationID: UUID(), deadline: .seconds(15))
        let old = try await publisher.prepare(oldRequest).endpoint
        XCTAssertTrue(coordinator.retainLandingEndpoint(old, for: key))
        publisher.cancel(operationID: oldRequest.operationID)
        let store = try XCTUnwrap(coordinator.registry.storeForTab(tabID: "retiring-tab", scopeID: key.scopeID,
            isPrivate: false, targetHost: key.host, boundHost: nil, intent: .on))
        publisher.closeCurrentGeneration()
        var releasedOldSocket = false
        coordinator.retireManagedDocuments(identity: old.identity) { releasedOldSocket = true }

        let newRequest = AccessProxyEntryPrepareRequest(operationID: UUID(), deadline: .seconds(15))
        let replacement = try await publisher.prepare(newRequest).endpoint
        XCTAssertFalse(coordinator.retainLandingEndpoint(replacement, for: key))
        publisher.cancel(operationID: newRequest.operationID)
        XCTAssertNil(publisher.currentEndpoint)
        XCTAssertEqual(shutdowns, [old.identity, replacement.identity])
        XCTAssertFalse(releasedOldSocket)
        XCTAssertFalse(store.proxyConfigurations.isEmpty)
        XCTAssertEqual(coordinator.registry.endpointSnapshot[key]?.identity, old.identity)

        coordinator.registry.acknowledgeRetiredTab("retiring-tab", key: key, identity: old.identity)
        XCTAssertTrue(releasedOldSocket)
        XCTAssertTrue(store.proxyConfigurations.isEmpty)
        XCTAssertEqual(shutdowns, [old.identity, replacement.identity])
    }

    func testLegacyPrivacyHonorsPersistedOrdinaryOptOuts() throws {
        let name = "test.locationPrivacy." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let web = URL(string: "https://location.example/first")!
        let other = URL(string: "https://other.example/")!
        let host = try AccessSiteHost("location.example")
        let coordinator = AccessHostStoreCoordinator(defaultLocationPrivacy: true, locationPreferences: defaults)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { browser.closeWindow() }
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        tab.loadFromAddressBar(web)
        XCTAssertTrue(coordinator.isPreparingAddressProxy(tab: tab))
        XCTAssertEqual(tab.heldProxyRequestForTests?.url, web)
        XCTAssertEqual(coordinator.snapshot(for: tab, forLocationControl: true).host, host)
        let sitePanel = AccessSiteProxySessionStore()
        sitePanel.hostRouting = coordinator
        XCTAssertEqual(sitePanel.snapshot(for: tab, forLocationControl: true).host, host)
        XCTAssertNil(sitePanel.paidDownloadHost(for: tab))
        XCTAssertFalse(coordinator.canManageRecovery(for: tab, displayedHost: host))
        XCTAssertFalse(coordinator.snapshot(for: tab, forLocationControl: true).toggleOn)
        XCTAssertEqual(coordinator.snapshot(for: tab, forLocationControl: true).connectionStatus, .connecting)
        coordinator.setSiteProxyEnabled(false, for: tab, displayedHost: try AccessSiteHost("old.example"), forLocationControl: true)
        XCTAssertTrue(coordinator.requiresProxyPreparation(tab: tab, url: web))
        sitePanel.setSiteProxyEnabled(false, for: tab, displayedHost: host)
        XCTAssertTrue(coordinator.requiresProxyPreparation(tab: tab, url: web))
        defaults.set([host.rawValue], forKey: "browser.locationPrivacy.directSites")
        let restored = AccessHostStoreCoordinator(defaultLocationPrivacy: true, locationPreferences: defaults)
        XCTAssertFalse(restored.requiresProxyPreparation(tab: tab, url: web))
        XCTAssertTrue(restored.requiresProxyPreparation(tab: tab, url: other))
        XCTAssertFalse(restored.requiresProxyPreparation(tab: tab, url: URL(string: "http://127.0.0.1/")!))
        browser.switchProfile(to: .privateMode)
        let privateTab = try XCTUnwrap(browser.activeTab)
        XCTAssertTrue(restored.requiresProxyPreparation(tab: privateTab, url: web))
    }

    func testRestoredLocationProtectionRequiresServiceAndIsolatesPrivateBrowsing() throws {
        let suite = "test.requiredLocation." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let url = try XCTUnwrap(URL(string: "https://location.example/"))
        defaults.set(["location.example": "privacy"], forKey: "browser.websiteAcceleration.siteChoices.v1")
        let coordinator = AccessHostStoreCoordinator(locationPreferences: defaults)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        let ordinary = try XCTUnwrap(browser.activeTab)
        XCTAssertTrue(coordinator.requiresLocationPrivacy(tab: ordinary, host: "location.example"))
        XCTAssertEqual(coordinator.isMainFrameRouteIndeterminate(tab: ordinary, url: url), !BrowserTab.supportsSiteLocationPrivacy)
        XCTAssertFalse(coordinator.canSendMainFrame(tab: ordinary, url: url))
        browser.switchProfile(to: .privateMode)
        let privateTab = try XCTUnwrap(browser.activeTab)
        XCTAssertFalse(coordinator.requiresLocationPrivacy(tab: privateTab, host: "location.example"))
        XCTAssertTrue(coordinator.canSendMainFrame(tab: privateTab, url: url))
    }

    func testRevokingRecoveryKeepsAnotherTabsDefaultPreparation() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(4))
            return ready(generation, port: 18_291)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock, defaultLocationPrivacy: true)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        let sibling = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { browser.closeWindow(); sibling.closeWindow() }
        browser.hostCoordinator = coordinator
        sibling.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab), held = try XCTUnwrap(sibling.activeTab)
        let url = URL(string: "https://pending.example/path")!
        tab.adoptPolicyMainFrameNavigationForTests(url: url)
        tab.commitPendingMainFrameForTests()
        _ = coordinator.setAutoRecoveryEnabled(true, for: tab)
        XCTAssertTrue(coordinator.snapshot(for: tab).autoRecoveryEnabled)
        held.loadFromAddressBar(url)
        await settle { publisher.provisionCount == 1 }
        let pending = try XCTUnwrap(held.pendingAddressNavigation)
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(false, for: tab), .revoked)
        XCTAssertTrue(coordinator.isPreparingAddressProxy(tab: held))
        XCTAssertTrue(held.matchesPendingAddressNavigation(pending))
        clock.advance(to: .seconds(5))
        await settle { held.recoveryLoadCount == 1 }
        XCTAssertEqual(held.boundHostName, "pending.example")
    }

    func testRemovingRecoveryGroupPreservesDefaultAdoptionOfAnExistingEndpoint() throws {
        let coordinator = AccessHostStoreCoordinator(defaultLocationPrivacy: true)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        let tab = try XCTUnwrap(browser.activeTab)
        let url = URL(string: "https://already-ready.example/path")!
        let host = try AccessSiteHost("already-ready.example")
        tab.adoptPolicyMainFrameNavigationForTests(url: url)
        tab.commitPendingMainFrameForTests()
        var endpoint = AccessManagedProxyEndpoint(identity: "existing", generation: 1,
            loopbackHost: "127.0.0.1", port: 18_291, state: .ready)
        coordinator.registry.setEndpoint(endpoint, scopeID: tab.browsingScopeID, host: host, isPrivate: false)
        let store = try XCTUnwrap(coordinator.dataStoreForMainFrame(tab: tab, url: url))
        tab.rebindWebsiteDataStore(store, host: host.rawValue)
        _ = coordinator.setAutoRecoveryEnabled(true, for: tab)
        XCTAssertTrue(coordinator.snapshot(for: tab).autoRecoveryEnabled)
        endpoint.state = .unavailable
        coordinator.registry.setEndpoint(endpoint, scopeID: tab.browsingScopeID, host: host, isPrivate: false)
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(false, for: tab), .revoked)
        XCTAssertTrue(tab.websiteDataStore === store)
        XCTAssertEqual(tab.boundHostName, host.rawValue)
    }

    func testPreparingProxyPreservesTheOriginalGetAndHeadHeaders() async throws {
        for method in ["GET", "HEAD"] {
            let clock = AccessManualPreparationClock()
            let publisher = AccessProxyEntryPublisher { generation, _ in
                try await clock.sleep(until: .seconds(5))
                return ready(generation, port: 18_291)
            }
            let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
            let tab = try committedTab(coordinator: coordinator, url: "https://192.0.2.1/old")
            let host = try AccessSiteHost("192.0.2.1")
            coordinator.setProxyEnabled(true, host: host, scopeID: tab.browsingScopeID, isPrivate: false)
            var request = URLRequest(url: URL(string: "https://192.0.2.1/range")!)
            request.httpMethod = method
            request.setValue("bytes=100-199", forHTTPHeaderField: "Range")
            request.setValue("application/octet-stream", forHTTPHeaderField: "Accept")
            tab.load(request)
            XCTAssertTrue(coordinator.isPreparingAddressProxy(tab: tab))
            XCTAssertEqual(coordinator.snapshot(for: tab).connectionStatus, .connecting)
            let held = try XCTUnwrap(tab.heldProxyRequestForTests)
            XCTAssertEqual(held.httpMethod, method)
            XCTAssertEqual(held.value(forHTTPHeaderField: "Range"), "bytes=100-199")
            XCTAssertEqual(held.value(forHTTPHeaderField: "Accept"), "application/octet-stream")
            coordinator.setProxyEnabled(false, host: host, scopeID: tab.browsingScopeID, isPrivate: false)
        }
    }

    func testSiteToggleDoesNotCancelANewerForeignHostNavigation() throws {
        for enabled in [false, true] {
            for held in [false, true] {
                let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_291) }
                let coordinator = AccessHostStoreCoordinator(publisher: publisher)
                let host = try AccessSiteHost("192.0.2.1")
                let primary = try committedTab(coordinator: coordinator, url: "https://192.0.2.1/primary")
                let sibling = try committedTab(coordinator: coordinator, url: "https://192.0.2.1/old")
                let target = URL(string: "https://192.0.2.2/new")!
                sibling.loadFromAddressBar(target)
                if held { XCTAssertNotNil(sibling.holdForProxy(try XCTUnwrap(sibling.safeRouteReloadRequest))) }
                let pending = try XCTUnwrap(sibling.pendingAddressNavigation)
                coordinator.setSiteProxyEnabled(enabled, for: primary, displayedHost: host)
                XCTAssertTrue(sibling.isLoading)
                XCTAssertNil(sibling.loadingError)
                XCTAssertEqual(sibling.addressBarURL, target)
                XCTAssertTrue(sibling.matchesPendingAddressNavigation(pending))
            }
        }
    }

    func testRevokingAutoRecoverySettlesAnEarlyManualAddressHold() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(10))
            return ready(generation, port: 18_291)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = try committedTab(coordinator: coordinator, url: "https://192.0.2.1/old")
        guard case .armed = coordinator.setAutoRecoveryEnabled(true, for: tab) else {
            return XCTFail("Expected an armed group")
        }
        let target = URL(string: "https://192.0.2.1/new")!
        tab.loadFromAddressBar(target)
        let pending = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertNotNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: pending))
        await settle { publisher.provisionCount == 1 }
        XCTAssertTrue(coordinator.isPreparingAddressProxy(tab: tab))
        _ = coordinator.setAutoRecoveryEnabled(false, for: tab)
        XCTAssertFalse(coordinator.isPreparingAddressProxy(tab: tab))
        XCTAssertFalse(tab.isLoading)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertEqual(tab.lastMainFrameFailure?.url, target)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
        clock.advance(to: .seconds(20))
        await settle(seconds: 0.1) { false }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertNil(publisher.currentEndpoint)
    }

    func testDisablingOldProxyBindingPreservesNewHostPreparation() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return ready(generation, port: 18_291)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let host = try AccessSiteHost("192.0.2.1")
        let primary = try committedTab(coordinator: coordinator, url: "https://192.0.2.1/primary")
        let sibling = try committedTab(coordinator: coordinator, url: "https://192.0.2.1/old")
        let scope = sibling.browsingScopeID
        coordinator.setProxyEnabled(true, host: host, scopeID: scope, isPrivate: false)
        coordinator.registry.setEndpoint(ready(1, port: 18_291).endpoint, scopeID: scope, host: host, isPrivate: false)
        let store = try XCTUnwrap(coordinator.dataStoreForMainFrame(tab: sibling, url: URL(string: "https://192.0.2.1/old")!))
        sibling.rebindWebsiteDataStore(store, host: host.rawValue)
        var oldViewStopped = false
        sibling.afterCurrentDocumentBecomesInert { oldViewStopped = true }
        await settle(seconds: 4) { oldViewStopped }
        XCTAssertTrue(oldViewStopped)
        _ = sibling.webView
        let target = URL(string: "https://192.0.2.2/new")!
        coordinator.setProxyEnabled(true, host: try AccessSiteHost("192.0.2.2"), scopeID: scope, isPrivate: false)
        sibling.load(URLRequest(url: target))
        let pending = try XCTUnwrap(sibling.pendingAddressNavigation)
        XCTAssertEqual(sibling.boundHostName, host.rawValue)
        XCTAssertTrue(coordinator.isPreparingAddressProxy(tab: sibling))
        coordinator.setSiteProxyEnabled(false, for: primary, displayedHost: host)
        XCTAssertNil(sibling.boundHostName)
        XCTAssertTrue(sibling.websiteDataStore === sibling.originalWebsiteDataStore)
        XCTAssertTrue(sibling.matchesPendingAddressNavigation(pending))
        XCTAssertFalse(store.proxyConfigurations.isEmpty, "The retiring document still needs its mandatory route")
        await settle(seconds: 4) { publisher.provisionCount == 1 }
        XCTAssertEqual(publisher.provisionCount, 1)
        clock.advance(to: .seconds(5))
        await settle(seconds: 4) { sibling.recoveryLoadCount == 1 }
        XCTAssertEqual(sibling.recoveryLoadCount, 1)
        XCTAssertEqual(sibling.addressBarURL, target)
        XCTAssertTrue(store.proxyConfigurations.isEmpty)
    }

    func testDisablingParentKeepsInheritedLandingProxyUntilItsDocumentIsInert() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_291) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher)
        let parent = try AccessSiteHost("example.invalid")
        let landing = try AccessSiteHost("www.example.invalid")
        let tab = try committedTab(coordinator: coordinator, url: "https://example.invalid/start")
        try await tab.prepareContentRulesForTests()
        let scope = tab.browsingScopeID
        let key = AccessHostStoreKey(scopeID: scope, host: parent, isPrivate: false)
        let operation = UUID()
        let prepared = try await publisher.prepare(.init(operationID: operation, deadline: .seconds(15)))
        XCTAssertTrue(publisher.retain(prepared.endpoint, for: key))
        publisher.cancel(operationID: operation)
        coordinator.setProxyEnabled(true, host: parent, scopeID: scope, isPrivate: false)
        coordinator.registry.setEndpoint(prepared.endpoint, scopeID: scope, host: parent, isPrivate: false)
        let parentStore = try XCTUnwrap(coordinator.dataStoreForMainFrame(tab: tab, url: URL(string: "https://example.invalid/start")!))
        tab.rebindWebsiteDataStore(parentStore, host: parent.rawValue)
        var initialViewInert = false
        tab.afterCurrentDocumentBecomesInert { initialViewInert = true }
        await settle(seconds: 5) { initialViewInert }
        XCTAssertTrue(initialViewInert)

        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
        window.windowScene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let parentView = tab.webView
        parentView.frame = window.bounds
        window.addSubview(parentView)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let target = URL(string: "https://www.example.invalid/landing")!
        var parentViewInert = false
        tab.afterCurrentDocumentBecomesInert { parentViewInert = true }
        XCTAssertNotNil(parentView.load(URLRequest(url: target)))
        await settle(seconds: 8) { tab.boundHostName == landing.rawValue && parentViewInert }
        XCTAssertTrue(parentViewInert)
        XCTAssertEqual(tab.proxyLandingParent, parent.rawValue)
        XCTAssertEqual(tab.boundHostName, landing.rawValue)
        let childStore = tab.websiteDataStore
        XCTAssertFalse(childStore === parentStore)
        let childView = tab.webView
        childView.frame = window.bounds
        window.addSubview(childView)

        var childViewInert = false
        tab.afterCurrentDocumentBecomesInert { childViewInert = true }
        coordinator.setProxyEnabled(false, host: parent, scopeID: scope, isPrivate: false)
        coordinator.releaseIdleResources()
        XCTAssertFalse(childViewInert)
        XCTAssertEqual(childStore.proxyConfigurations.count, 1)
        XCTAssertFalse(childStore.proxyConfigurations.first?.allowFailover ?? true)
        XCTAssertNil(tab.proxyLandingParent)
        XCTAssertNil(tab.boundHostName)
        XCTAssertTrue(tab.websiteDataStore === tab.originalWebsiteDataStore)
        XCTAssertNil(childView.load(URLRequest(url: target)))

        await settle(seconds: 8) { childViewInert }
        XCTAssertTrue(childViewInert)
        coordinator.releaseIdleResources()
        XCTAssertTrue(childStore.proxyConfigurations.isEmpty)
        XCTAssertNil(publisher.currentEndpoint)
    }

    func testLandingConsumerSurvivesParentEvictionAndReleasesAfterClose() async throws {
        var shutdowns = 0
        let publisher = AccessProxyEntryPublisher(provision: { generation, _ in
            ready(generation, port: 18_291)
        }, shutdown: { _ in shutdowns += 1 })
        let coordinator = AccessHostStoreCoordinator(publisher: publisher)
        let parent = try AccessSiteHost("example.com"), child = try AccessSiteHost("www.example.com")
        let parentKey = AccessHostStoreKey(scopeID: "ordinary", host: parent, isPrivate: false)
        let childKey = AccessHostStoreKey(scopeID: "ordinary", host: child, isPrivate: false)
        let operation = UUID()
        let prepared = try await publisher.prepare(.init(operationID: operation, deadline: .seconds(15)))
        XCTAssertTrue(publisher.retain(prepared.endpoint, for: parentKey))
        publisher.cancel(operationID: operation)
        coordinator.registry.setEndpoint(prepared.endpoint, scopeID: "ordinary", host: parent, isPrivate: false)
        let now = Date()
        XCTAssertNotNil(coordinator.registry.storeForTab(tabID: "landing", scopeID: "ordinary", isPrivate: false,
            targetHost: parent, boundHost: nil, intent: .on, now: now))
        XCTAssertTrue(coordinator.retainLandingEndpoint(prepared.endpoint, for: childKey))
        XCTAssertNotNil(coordinator.registry.storeForTab(tabID: "landing", scopeID: "ordinary", isPrivate: false,
            targetHost: child, boundHost: parent, intent: .on, now: now))
        coordinator.registry.sweep(now: now.addingTimeInterval(61))
        XCTAssertNil(coordinator.registry.store(scopeID: "ordinary", host: parent, isPrivate: false))
        XCTAssertNotNil(coordinator.registry.store(scopeID: "ordinary", host: child, isPrivate: false))
        XCTAssertEqual(publisher.currentEndpoint, prepared.endpoint)
        XCTAssertEqual(shutdowns, 0)
        coordinator.registry.unbind("landing", now: now.addingTimeInterval(61))
        coordinator.registry.releaseIdleStores()
        XCTAssertNil(publisher.currentEndpoint)
        XCTAssertEqual(shutdowns, 1)
    }

    func testLandingCannotRetainAnUnownedEndpoint() throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_291) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher)
        let key = AccessHostStoreKey(scopeID: "ordinary", host: try AccessSiteHost("www.example.com"), isPrivate: false)
        XCTAssertFalse(coordinator.retainLandingEndpoint(ready(1, port: 18_291).endpoint, for: key))
        XCTAssertNil(coordinator.registry.endpoint(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate))
    }

    func testOffResumesPendingSiblingAndLatePreparationCannotReattachIt() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(10))
            return ready(generation, port: 18_291)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let target = URL(string: "https://pending-sibling.invalid/page")!
        let host = try AccessSiteHost("pending-sibling.invalid")
        let primary = try failedTab(coordinator: coordinator, url: target.absoluteString)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        let sibling = try XCTUnwrap(browser.activeTab)
        sibling.hostCoordinator = coordinator
        coordinator.setProxyEnabled(true, host: host, scopeID: sibling.browsingScopeID, isPrivate: false)
        sibling.load(URLRequest(url: target))
        await settle { publisher.provisionCount == 1 }
        XCTAssertNotNil(sibling.pendingAddressNavigation)
        XCTAssertNil(sibling.committedMainFrameURL)
        coordinator.setSiteProxyEnabled(false, for: primary, displayedHost: host)
        await settle { sibling.currentNavigationForTests != nil || sibling.lastMainFrameFailure != nil }
        XCTAssertNil(sibling.pendingAddressNavigation)
        XCTAssertTrue(sibling.currentNavigationForTests != nil || sibling.lastMainFrameFailure != nil)
        XCTAssertFalse(coordinator.requiresProxy(tab: sibling, url: target))
        clock.advance(to: .seconds(10))
        await settle(seconds: 0.2) { false }
        XCTAssertEqual(sibling.recoveryLoadCount, 0)
        XCTAssertNil(sibling.boundHostName)
        XCTAssertNil(publisher.currentEndpoint)
    }

    func testImmediateOffBeforePreparationTaskStartsDoesNotRetainEntry() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_198) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let tab = try failedTab(coordinator: coordinator, url: "https://cancel-before-start.invalid/")
        let host = try AccessSiteHost("cancel-before-start.invalid")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        coordinator.setProxyEnabled(false, host: host, scopeID: tab.browsingScopeID, isPrivate: false)
        await settle(seconds: 0.1) { false }
        XCTAssertEqual(publisher.provisionCount, 0)
        XCTAssertNil(publisher.currentEndpoint)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testRepeatedFailedPreparationsDoNotRetainNavigationHistoryAfterClose() async throws {
        let publisher = AccessProxyEntryPublisher { _, _ in throw AccessSiteSessionError.nodeUnavailable }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        coordinator.setProxyEnabled(true, host: try AccessSiteHost("churn.invalid"),
                                    scopeID: tab.browsingScopeID, isPrivate: false)
        for index in 0..<60 {
            tab.load(URL(string: "https://churn.invalid/\(index)")!)
            await settle { tab.loadingError != nil }
            XCTAssertNotNil(tab.loadingError)
            XCTAssertLessThanOrEqual(coordinator.retainedOperationCount, 1)
        }
        browser.closeWindow()
        await settle { coordinator.retainedOperationCount == 0 }
        XCTAssertEqual(coordinator.retainedOperationCount, 0)
        XCTAssertNil(publisher.currentEndpoint)
    }

    private var retainedSessions: [BrowserSession] = []

    override func tearDown() async throws {
        for session in retainedSessions {
            session.standardTabs.forEach { $0.stop() }
            session.privateTabs.forEach { $0.stop() }
        }
        retainedSessions.removeAll()
        try await super.tearDown()
    }
    func testTimeoutDoesNotCreateAStoreOrSend() async throws {
        let publisher = AccessProxyEntryPublisher { _, _ in
            try await Task.sleep(for: .seconds(30))
            throw AccessSiteSessionError.nodeUnavailable
        }
        let clock = AccessManualPreparationClock()
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { browser.standardTabs.forEach { $0.stop() } }
        let tab = try XCTUnwrap(browser.activeTab)
        tab.hostCoordinator = coordinator
        var request = URLRequest(url: URL(string: "https://example.invalid/a")!)
        request.httpMethod = "GET"
        tab.load(request)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
        tab.webView(tab.webView, didFailProvisionalNavigation: tab.currentNavigationForTests, withError: error)
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        clock.advance(to: .seconds(15))
        let deadline = Date().addingTimeInterval(1)
        while tab.recoveryLoadCount == 0, Date() < deadline {
            await Task.yield()
        }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        let host = try AccessSiteHost("example.invalid")
        XCTAssertNil(coordinator.registry.storeForTab(
            tabID: tab.instanceID.uuidString,
            scopeID: "ordinary",
            isPrivate: false,
            targetHost: host,
            boundHost: nil,
            intent: .on
        ))
    }

    func testOwnEnableRewritesOnlyThatTicket() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            AccessProxyEntryPublisher.Provision(
                endpoint: AccessManagedProxyEndpoint(
                    identity: "entry-1",
                    generation: generation,
                    loopbackHost: "127.0.0.1",
                    port: 18_082,
                    state: .ready
                ),
                listenerReady: true,
                runtimeHealthy: true,
                bridgeInstalled: true
            )
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer {
            browser.standardTabs.forEach { $0.stop() }
            browser.privateTabs.forEach { $0.stop() }
        }
        let first = try XCTUnwrap(browser.activeTab)
        let second = browser.newTab()
        first.hostCoordinator = coordinator
        second.hostCoordinator = coordinator
        var firstRequest = URLRequest(url: URL(string: "https://example.invalid/one")!)
        firstRequest.httpMethod = "GET"
        first.load(firstRequest)
        var secondRequest = URLRequest(url: URL(string: "https://other.example/two")!)
        secondRequest.httpMethod = "GET"
        second.load(secondRequest)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        first.webView(first.webView, didFailProvisionalNavigation: first.currentNavigationForTests, withError: error)
        second.webView(second.webView, didFailProvisionalNavigation: second.currentNavigationForTests, withError: error)
        _ = coordinator.retryViaProxy(tab: first)
        let limit = Date().addingTimeInterval(2)
        while first.recoveryLoadCount == 0, Date() < limit {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(first.recoveryLoadCount, 1)
        XCTAssertEqual(second.recoveryLoadCount, 0)
        XCTAssertFalse(coordinator.snapshot(for: first).toggleOn)
        XCTAssertFalse(coordinator.snapshot(for: second).toggleOn)
    }

    func testPrepareSucceedsJustBeforeTheBudgetAndFailsAtFifteen() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .milliseconds(14_999))
            return AccessProxyEntryPublisher.Provision(
                endpoint: AccessManagedProxyEndpoint(
                    identity: "entry-budget",
                    generation: generation,
                    loopbackHost: "127.0.0.1",
                    port: 18_083,
                    state: .ready
                ),
                listenerReady: true,
                runtimeHealthy: true,
                bridgeInstalled: true
            )
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { browser.standardTabs.forEach { $0.stop() } }
        let tab = try XCTUnwrap(browser.activeTab)
        tab.hostCoordinator = coordinator
        tab.load(URLRequest(url: URL(string: "https://example.invalid/budget")!))
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: tab.currentNavigationForTests, withError: error)
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        clock.advance(to: .milliseconds(14_999))
        let limit = Date().addingTimeInterval(2)
        while tab.recoveryLoadCount == 0, Date() < limit {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(tab.recoveryLoadCount, 1)
    }

    func testExactFifteenAndAQueuedRemainderDoNotSend() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(10))
            try await clock.sleep(until: .seconds(15))
            return ready(generation, port: 18_084)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = try failedTab(coordinator: coordinator, url: "https://example.invalid/queued")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        clock.advance(to: .seconds(10))
        await settle()
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        clock.advance(to: .seconds(15))
        await settle { coordinator.lastRecoveryFailure == "代理在 15 秒内没有就绪" }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertEqual(coordinator.lastRecoveryFailure, "代理在 15 秒内没有就绪")
    }

    func testRepeatedClickDoesNotExtendTheBudget() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { _, _ in
            try await clock.sleep(until: .seconds(30))
            throw AccessSiteSessionError.nodeUnavailable
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = try failedTab(coordinator: coordinator, url: "https://example.invalid/reuse")
        let first = coordinator.retryViaProxy(tab: tab)
        clock.advance(to: .seconds(10))
        let second = coordinator.retryViaProxy(tab: tab)
        XCTAssertEqual(first, second)
        clock.advance(to: .seconds(15))
        await settle(seconds: 0.4) { false }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testLateSuccessAfterCloseDoesNotSend() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(20))
            return ready(generation, port: 18_085)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = try failedTab(coordinator: coordinator, url: "https://example.invalid/closed")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        coordinator.setProxyEnabled(false, for: tab)
        clock.advance(to: .seconds(20))
        await settle(seconds: 0.4) { false }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        let host = try AccessSiteHost("example.invalid")
        XCTAssertNil(coordinator.registry.store(
            scopeID: "ordinary",
            host: host,
            isPrivate: false
        ))
    }

    func testCancelledStalePrivateRetryReleasesEndpointWithoutAStore() async throws {
        let clock = AccessManualPreparationClock()
        var shutdowns = 0
        let publisher = AccessProxyEntryPublisher(provision: { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return ready(generation, port: 18_086)
        }, shutdown: { _ in shutdowns += 1 })
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        browser.switchProfile(to: .privateMode)
        let tab = try XCTUnwrap(browser.activeTab)
        fail(tab, url: "https://private-stale.invalid/old")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        coordinator.setProxyEnabled(true, host: try AccessSiteHost("other.invalid"), scopeID: "ordinary", isPrivate: false)
        clock.advance(to: .seconds(5))
        let host = try AccessSiteHost("private-stale.invalid")
        await settle { coordinator.registry.endpoint(scopeID: tab.browsingScopeID, host: host, isPrivate: true)?.state == .ready }
        XCTAssertNotNil(publisher.currentEndpoint)
        XCTAssertEqual(coordinator.registry.endpoint(scopeID: tab.browsingScopeID, host: host, isPrivate: true)?.state, .ready)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertNil(coordinator.registry.store(scopeID: tab.browsingScopeID, host: host, isPrivate: true))
        tab.stop()
        browser.discardPrivateSession()
        await settle { publisher.currentEndpoint == nil }
        XCTAssertNil(publisher.currentEndpoint)
        XCTAssertEqual(shutdowns, 1)
    }

    func testAnotherToggleRejectsThePreparingTicket() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return ready(generation, port: 18_086)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = try failedTab(coordinator: coordinator, url: "https://example.invalid/generation")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        coordinator.setProxyEnabled(
            true,
            host: try AccessSiteHost("other.example"),
            scopeID: "ordinary",
            isPrivate: false
        )
        clock.advance(to: .seconds(5))
        await settle(seconds: 0.4) { false }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        clock.advance(to: .seconds(16))
        await settle { coordinator.lastRecoveryFailure == "代理在 15 秒内没有就绪" }
        XCTAssertEqual(coordinator.lastRecoveryFailure, "代理在 15 秒内没有就绪")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
    }

    func testOldFailureDoesNotReplaceANewerReadyEntry() async throws {
        let publisher = GenerationScript()
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let tab = try failedTab(coordinator: coordinator, url: "https://example.invalid/generation-race")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        await settle { tab.recoveryLoadCount == 1 }
        XCTAssertEqual(tab.recoveryLoadCount, 1)
        let host = try AccessSiteHost("example.invalid")
        publisher.emit(AccessManagedProxyEndpoint(
            identity: "entry-script",
            generation: 1,
            loopbackHost: "127.0.0.1",
            port: 18_087,
            state: .failed
        ))
        await settle(seconds: 0.4) { false }
        XCTAssertEqual(
            coordinator.registry.endpoint(scopeID: "ordinary", host: host, isPrivate: false)?.state,
            .ready
        )
        XCTAssertEqual(
            coordinator.registry.endpoint(scopeID: "ordinary", host: host, isPrivate: false)?.generation,
            2
        )
    }

    func testOnlyTheClickedWindowReloadsAndPrivacyStaysOff() async throws {
        let coordinator = AccessHostStoreCoordinator(
            publisher: AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_088) },
            clock: AccessManualPreparationClock()
        )
        let left = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        let right = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer {
            left.standardTabs.forEach { $0.stop() }
            right.standardTabs.forEach { $0.stop() }
        }
        left.hostCoordinator = coordinator
        right.hostCoordinator = coordinator
        let origin = try XCTUnwrap(left.activeTab)
        let other = try XCTUnwrap(right.activeTab)
        fail(origin, url: "https://example.invalid/left")
        fail(other, url: "https://example.invalid/right")
        XCTAssertTrue(origin.loadingErrorAllowsProxyRetry)
        XCTAssertNotNil(coordinator.retryViaProxy(tab: origin))
        await settle { origin.recoveryLoadCount == 1 }
        XCTAssertEqual(origin.recoveryLoadCount, 1)
        XCTAssertEqual(other.recoveryLoadCount, 0)
        XCTAssertFalse(coordinator.snapshot(for: origin).toggleOn)
        XCTAssertEqual(coordinator.snapshot(for: origin).intent, coordinator.snapshot(for: other).intent)
        let replacement = left.newTab()
        left.activate(replacement.id)
        XCTAssertEqual(origin.recoveryLoadCount, 1)
        left.close(origin.id)
        XCTAssertEqual(origin.recoveryLoadCount, 1)
    }

    func testSameHostSecondTabDoesNotReloadWhenOriginRetries() async throws {
        let coordinator = AccessHostStoreCoordinator(
            publisher: AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_091) },
            clock: AccessManualPreparationClock()
        )
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let origin = try XCTUnwrap(browser.activeTab)
        let sibling = browser.newTab()
        let failedURL = try XCTUnwrap(URL(string: "https://example.invalid/origin"))
        var head = URLRequest(url: failedURL)
        head.httpMethod = "HEAD"
        origin.load(head)
        origin.webView(origin.webView, didFailProvisionalNavigation: origin.currentNavigationForTests,
                       withError: NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut))
        fail(sibling, url: "https://example.invalid/sibling")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: origin))
        await settle { origin.recoveryLoadCount == 1 }
        XCTAssertEqual(origin.recoveryLoadCount, 1)
        XCTAssertEqual(sibling.recoveryLoadCount, 0)
        XCTAssertFalse(coordinator.snapshot(for: origin).toggleOn)
        XCTAssertFalse(coordinator.snapshot(for: sibling).toggleOn)
        XCTAssertFalse(coordinator.requiresProxy(tab: sibling, url: failedURL))
        XCTAssertNotNil(origin.activeRecoveryOperationID)
        XCTAssertTrue(coordinator.requiresProxy(tab: origin, url: failedURL))
        origin.load(failedURL)
        XCTAssertNil(origin.activeRecoveryOperationID)
        XCTAssertFalse(coordinator.requiresProxy(tab: origin, url: failedURL))
        XCTAssertTrue(origin.websiteDataStore === origin.originalWebsiteDataStore)
    }

    func testClosingTheOriginTabCancelsItsPreparingRecovery() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(20))
            return ready(generation, port: 18_092)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let origin = try XCTUnwrap(browser.activeTab)
        fail(origin, url: "https://example.invalid/close-origin")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: origin))
        browser.close(origin.id)
        clock.advance(to: .seconds(20))
        await settle(seconds: 0.4) { false }
        XCTAssertEqual(origin.recoveryLoadCount, 0)
    }

    func testEnableWithoutFailureOnlyPreparesAndDisableReturnsOriginalStore() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_090) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        let original = tab.websiteDataStore
        // This case begins with a healthy committed page. A live .invalid load
        // could deliver a failure after the manual choice and start recovery.
        let page = try XCTUnwrap(URL(string: "https://example.invalid/prepare-only"))
        tab.adoptPolicyMainFrameNavigationForTests(url: page)
        tab.commitPendingMainFrameForTests()
        XCTAssertEqual(tab.committedMainFrameURL, page)
        // 此用例模拟已完成的页面，不能让未发出的真实请求在切换意图后继续导航。
        tab.stop()
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        coordinator.setProxyEnabled(true, for: tab)
        await settle {
            coordinator.registry.endpoint(
                scopeID: "ordinary",
                host: (try? AccessSiteHost("example.invalid"))!,
                isPrivate: false
            )?.state == .ready
        }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        let host = try AccessSiteHost("example.invalid")
        XCTAssertEqual(
            coordinator.registry.endpoint(scopeID: "ordinary", host: host, isPrivate: false)?.state,
            .ready
        )
        XCTAssertTrue(tab.websiteDataStore === original)
        let readySnap = coordinator.snapshot(for: tab)
        XCTAssertTrue(readySnap.toggleOn)
        XCTAssertEqual(readySnap.attachment, .notAttached)
        XCTAssertEqual(
            AccessSiteProxyToggleModel.attachmentLine(for: readySnap.attachment, intent: readySnap.intent),
            "当前页面仍使用原连接"
        )
        coordinator.setProxyEnabled(false, for: tab)
        XCTAssertTrue(tab.websiteDataStore === original)
        XCTAssertNil(coordinator.registry.store(scopeID: "ordinary", host: host, isPrivate: false))
        XCTAssertFalse(coordinator.snapshot(for: tab).toggleOn)
    }

    func testEndingThePrivateSessionDoesNotSendThatTab() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(20))
            return ready(generation, port: 18_089)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { browser.standardTabs.forEach { $0.stop() } }
        browser.hostCoordinator = coordinator
        browser.switchProfile(to: .privateMode)
        let tab = try XCTUnwrap(browser.activeTab)
        fail(tab, url: "https://example.invalid/private")
        XCTAssertNotNil(coordinator.retryViaProxy(tab: tab))
        browser.discardPrivateSession()
        clock.advance(to: .seconds(20))
        await settle(seconds: 0.4) { false }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testAutoRecoveryOnACommittedPageDoesNotPrepareOrCreateAStore() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_100) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let tab = try committedTab(coordinator: coordinator, url: "https://shop.example/home")
        let before = coordinator.registry.ordinaryStores().count
        let change = coordinator.setAutoRecoveryEnabled(
            true,
            for: tab,
            members: [try AccessSiteHost("login.example")]
        )
        guard case .armed(let group) = change else {
            return XCTFail("expected armed, got \(change)")
        }
        XCTAssertEqual(group.memberHosts.map(\.rawValue), ["shop.example", "login.example"])
        XCTAssertEqual(publisher.provisionCount, 0)
        XCTAssertEqual(coordinator.registry.ordinaryStores().count, before)
        XCTAssertNil(coordinator.registry.store(
            scopeID: "ordinary",
            host: try AccessSiteHost("shop.example"),
            isPrivate: false
        ))
        XCTAssertFalse(coordinator.snapshot(for: tab).toggleOn)
        XCTAssertEqual(coordinator.snapshot(for: tab).autoRecoveryLine, AccessAutoRecoveryCopy.armed)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testAuthorizedMemberFailureRecoversOnceAndSkipsAnOutsideHost() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_101) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let shop = try XCTUnwrap(browser.activeTab)
        shop.load(URLRequest(url: URL(string: "https://shop.example/home")!))
        shop.commitPendingMainFrameForTests()
        let loginHost = try AccessSiteHost("login.example")
        guard case .armed(let group) = coordinator.setAutoRecoveryEnabled(true, for: shop, members: [loginHost]) else {
            return XCTFail("shop should arm without preparing")
        }
        XCTAssertEqual(group.memberHosts.map(\.rawValue), ["shop.example", "login.example"])
        let probes = coordinator.probeInvocationCount
        let login = browser.newTab()
        fail(login, url: "https://login.example/session")
        await settle { login.recoveryLoadCount == 1 }
        XCTAssertEqual(login.recoveryLoadCount, 1)
        XCTAssertEqual(publisher.provisionCount, 1)
        let outside = browser.newTab()
        fail(outside, url: "https://other.example/page")
        await settle(seconds: 0.3) { false }
        XCTAssertEqual(outside.recoveryLoadCount, 0)
        XCTAssertEqual(publisher.provisionCount, 1)
        XCTAssertEqual(coordinator.probeInvocationCount, probes)
        login.noteRecoveryCommittedForTests()
        XCTAssertEqual(
            coordinator.snapshot(for: login).autoRecoveryLine,
            AccessAutoRecoveryCopy.openedMember
        )
    }

    func testTwoMembersDoNotInvalidateEachOthersTickets() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return ready(generation, port: 18_102)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock, channel: .dev)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let shop = try XCTUnwrap(browser.activeTab)
        shop.load(URLRequest(url: URL(string: "https://shop.example/")!))
        shop.commitPendingMainFrameForTests()
        let login = try AccessSiteHost("login.example")
        let api = try AccessSiteHost("api.example")
        _ = coordinator.setAutoRecoveryEnabled(true, for: shop, members: [login, api])
        let generation = coordinator.registry.switchGeneration
        let loginTab = browser.newTab()
        let apiTab = browser.newTab()
        fail(loginTab, url: "https://login.example/in")
        fail(apiTab, url: "https://api.example/in")
        let started = Date().addingTimeInterval(2)
        while publisher.provisionCount == 0, Date() < started {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(10))
        }
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(publisher.provisionCount, 1)
        XCTAssertEqual(coordinator.registry.switchGeneration, generation)
        clock.advance(to: .seconds(5))
        await settle { loginTab.recoveryLoadCount == 1 && apiTab.recoveryLoadCount == 1 }
        XCTAssertEqual(loginTab.recoveryLoadCount, 1)
        XCTAssertEqual(apiTab.recoveryLoadCount, 1)
        XCTAssertEqual(coordinator.registry.switchGeneration, generation)
    }

    func testCancellingOneAutoRecoveryWaiterStillSendsTheOther() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return ready(generation, port: 18_103)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let shop = try XCTUnwrap(browser.activeTab)
        shop.load(URLRequest(url: URL(string: "https://shop.example/")!))
        shop.commitPendingMainFrameForTests()
        _ = coordinator.setAutoRecoveryEnabled(true, for: shop, members: [])
        let first = browser.newTab()
        let second = browser.newTab()
        fail(first, url: "https://shop.example/one")
        fail(second, url: "https://shop.example/two")
        let started = Date().addingTimeInterval(2)
        while publisher.provisionCount == 0, Date() < started {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(10))
        }
        try? await Task.sleep(for: .milliseconds(50))
        browser.close(first.id)
        clock.advance(to: .seconds(5))
        await settle { second.recoveryLoadCount == 1 }
        XCTAssertEqual(first.recoveryLoadCount, 0)
        XCTAssertEqual(second.recoveryLoadCount, 1)
        XCTAssertEqual(publisher.provisionCount, 1)
    }

    func testOverlappingRevokeReleasesTheBindingOnlyAfterTheLastGrant() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_104) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let shop = try XCTUnwrap(browser.activeTab)
        shop.load(URLRequest(url: URL(string: "https://shop.example/")!))
        shop.commitPendingMainFrameForTests()
        let login = try AccessSiteHost("login.example")
        _ = coordinator.setAutoRecoveryEnabled(true, for: shop, members: [login])
        let account = browser.newTab()
        account.load(URLRequest(url: URL(string: "https://account.example/")!))
        account.commitPendingMainFrameForTests()
        _ = coordinator.setAutoRecoveryEnabled(true, for: account, members: [login])
        let loginTab = browser.newTab()
        fail(loginTab, url: "https://login.example/start")
        await settle { loginTab.recoveryLoadCount == 1 }
        XCTAssertNotNil(coordinator.registry.store(scopeID: "ordinary", host: login, isPrivate: false))
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(false, for: shop), .revoked)
        XCTAssertNotNil(coordinator.registry.store(scopeID: "ordinary", host: login, isPrivate: false))
        XCTAssertTrue(coordinator.snapshot(for: loginTab).autoRecoveryEnabled)
        let retired = expectation(description: "Last-grant document became inert")
        loginTab.afterCurrentDocumentBecomesInert { retired.fulfill() }
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(false, for: account), .revoked)
        await fulfillment(of: [retired], timeout: 2)
        XCTAssertNil(coordinator.registry.store(scopeID: "ordinary", host: login, isPrivate: false))
        XCTAssertFalse(coordinator.snapshot(for: loginTab).autoRecoveryEnabled)
    }

    func testDowngradedGroupDoesNotAutoExecute() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_105) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock(), channel: .release)
        let primary = try AccessSiteHost("shop.example")
        let wide = try AccessSiteRuleGroup(
            scopeID: "ordinary",
            isPrivate: false,
            primaryHost: primary,
            memberHosts: (0..<16).map { try AccessSiteHost("m\($0).example") },
            generation: 4,
            channel: .dev
        )
        coordinator.preserveAutoRecoveryGroup(wide)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        fail(tab, url: "https://m0.example/")
        await settle(seconds: 0.3) { false }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertEqual(publisher.provisionCount, 0)
        XCTAssertFalse(wide.isExecutable(on: .release))
        XCTAssertEqual(coordinator.autoRecoveryGroups(for: tab).first?.generation, 4)
    }

    func testPrivateAutoRecoveryEndsWithTheSession() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(20))
            return ready(generation, port: 18_106)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        browser.switchProfile(to: .privateMode)
        let tab = try XCTUnwrap(browser.activeTab)
        tab.load(URLRequest(url: URL(string: "https://shop.example/private")!))
        tab.commitPendingMainFrameForTests()
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(true, for: tab).isArmed, true)
        let login = browser.newTab()
        fail(login, url: "https://shop.example/login")
        browser.discardPrivateSession()
        clock.advance(to: .seconds(20))
        await settle(seconds: 0.4) { false }
        XCTAssertEqual(login.recoveryLoadCount, 0)
    }

    func testChannelBoundaryRejectsTheNextDistinctHost() throws {
        for (channel, limit) in [
            (AccessReleaseChannel.release, 16),
            (AccessReleaseChannel.beta, 32),
            (AccessReleaseChannel.alpha, 64),
            (AccessReleaseChannel.dev, 128)
        ] {
            let coordinator = AccessHostStoreCoordinator(channel: channel)
            let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
            retainedSessions.append(browser)
            browser.hostCoordinator = coordinator
            let tab = try XCTUnwrap(browser.activeTab)
            tab.load(URLRequest(url: URL(string: "https://shop.example/")!))
            tab.commitPendingMainFrameForTests()
            let members = try (0..<(limit - 1)).map { try AccessSiteHost("h\($0).\(channel.rawValue).example") }
            guard case .armed(let group) = coordinator.setAutoRecoveryEnabled(true, for: tab, members: members) else {
                return XCTFail(channel.rawValue)
            }
            XCTAssertEqual(group.memberHosts.count, limit)
            let rejected = coordinator.appendAutoRecoveryMember(
                try AccessSiteHost("overflow.\(channel.rawValue).example"),
                for: tab
            )
            XCTAssertEqual(rejected, .rejected(.tooManyMembers))
            XCTAssertEqual(coordinator.autoRecoveryGroups(for: tab).first?.memberHosts.count, limit)
        }
    }

    func testRepeatedPrimaryDoesNotConsumeAMemberSlot() throws {
        let coordinator = AccessHostStoreCoordinator(channel: .release)
        let tab = try committedTab(coordinator: coordinator, url: "https://shop.example/home")
        let primary = try AccessSiteHost("shop.example")
        let login = try AccessSiteHost("login.example")
        guard case .armed(let group) = coordinator.setAutoRecoveryEnabled(
            true,
            for: tab,
            members: [primary, login, login]
        ) else {
            return XCTFail("expected one shop group")
        }
        XCTAssertEqual(group.memberHosts, [primary, login])
    }

    func testPostOfflineAndPolicyDoNotAutoRecover() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_107) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let shop = try XCTUnwrap(browser.activeTab)
        shop.load(URLRequest(url: URL(string: "https://shop.example/")!))
        shop.commitPendingMainFrameForTests()
        _ = coordinator.setAutoRecoveryEnabled(true, for: shop, members: [])
        var post = URLRequest(url: URL(string: "https://shop.example/submit")!)
        post.httpMethod = "POST"
        let posted = browser.newTab()
        posted.load(post)
        posted.webView(posted.webView, didFailProvisionalNavigation: posted.currentNavigationForTests, withError: NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorCannotFindHost
        ))
        let offline = browser.newTab()
        offline.load(URLRequest(url: URL(string: "https://shop.example/offline")!))
        offline.webView(offline.webView, didFailProvisionalNavigation: offline.currentNavigationForTests, withError: NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorNotConnectedToInternet
        ))
        let ats = browser.newTab()
        ats.load(URLRequest(url: URL(string: "https://shop.example/ats")!))
        ats.webView(ats.webView, didFailProvisionalNavigation: ats.currentNavigationForTests, withError: NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorAppTransportSecurityRequiresSecureConnection
        ))
        await settle(seconds: 0.3) { false }
        XCTAssertEqual(posted.recoveryLoadCount, 0)
        XCTAssertEqual(offline.recoveryLoadCount, 0)
        XCTAssertEqual(ats.recoveryLoadCount, 0)
        XCTAssertEqual(publisher.provisionCount, 0)
    }

    func testStaleGroupAndEntryFailureDoNotSend() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return ready(generation, port: 18_108)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = try failedTab(coordinator: coordinator, url: "https://shop.example/down")
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(true, for: tab).isRecovering, true)
        let replaced = coordinator.setAutoRecoveryEnabled(
            true,
            for: tab,
            members: [try AccessSiteHost("login.example")]
        )
        XCTAssertTrue(replaced.isArmed || replaced.isRecovering)
        XCTAssertEqual(coordinator.autoRecoveryGroups(for: tab).first?.generation, 2)
        clock.advance(to: .seconds(5))
        await settle(seconds: 0.4) { coordinator.lastRecoveryFailure == "这次准备已经失效" }
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertNil(coordinator.registry.store(
            scopeID: "ordinary",
            host: try AccessSiteHost("shop.example"),
            isPrivate: false
        ))

        let failing = AccessProxyEntryPublisher { _, _ in throw AccessSiteSessionError.nodeUnavailable }
        let failedCoordinator = AccessHostStoreCoordinator(publisher: failing, clock: AccessManualPreparationClock())
        let broken = try failedTab(coordinator: failedCoordinator, url: "https://shop.example/broken")
        XCTAssertEqual(failedCoordinator.setAutoRecoveryEnabled(true, for: broken).isRecovering, true)
        await settle { failedCoordinator.snapshot(for: broken).autoRecoveryLine == AccessAutoRecoveryCopy.unavailable }
        XCTAssertEqual(broken.recoveryLoadCount, 0)
        XCTAssertNil(failedCoordinator.registry.store(
            scopeID: "ordinary",
            host: try AccessSiteHost("shop.example"),
            isPrivate: false
        ))
        XCTAssertEqual(coordinator.suggestProbe(candidates: [try AccessSiteHost("shop.example")]), nil)
        let dev = AccessHostStoreCoordinator(channel: .dev)
        let plan = dev.suggestProbe(candidates: [
            try AccessSiteHost("a.example"),
            try AccessSiteHost("b.example"),
            try AccessSiteHost("c.example"),
            try AccessSiteHost("d.example")
        ])
        XCTAssertEqual(plan?.hosts.count, 3)
        XCTAssertEqual(AccessProductChannel.resolve(infoValue: nil), .release)
        XCTAssertEqual(AccessProductChannel.resolve(infoValue: "disabled"), .release)
        XCTAssertEqual(AccessProductChannel.resolve(infoValue: "alpha"), .alpha)
    }

    func testUncommittedHostIsNotArmed() throws {
        let coordinator = AccessHostStoreCoordinator()
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        let tab = try XCTUnwrap(browser.activeTab)
        tab.hostCoordinator = coordinator
        tab.load(URLRequest(url: URL(string: "https://shop.example/draft")!))
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(true, for: tab), .rejected(.noTrustedHost))
    }

    func testLocationProtectedCandidateCannotBeProbedDirectlyEvenBeforeEndpointIsReady() async throws {
        let suite = "test.locationProbe." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(["private.example": "privacy"], forKey: "browser.websiteAcceleration.siteChoices.v1")
        let fixture = AccessSiteProbeRunner(sessionFactory: {
            XCTFail("启用了位置保护的地址不能被直连探测")
            return URLSession(configuration: .ephemeral)
        })
        let coordinator = AccessHostStoreCoordinator(channel: .dev, probeRunner: fixture, locationPreferences: defaults)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        retainedSessions.append(browser)
        let tab = try XCTUnwrap(browser.activeTab)
        tab.load(try XCTUnwrap(URL(string: "https://shop.example/home")))
        tab.commitPendingMainFrameForTests()
        let host = try AccessSiteHost("private.example")
        XCTAssertTrue(coordinator.requiresLocationPrivacy(tab: tab, host: host.rawValue))
        XCTAssertTrue(coordinator.runProbe(for: tab, candidates: [host]))
        await settle { !coordinator.snapshot(for: tab).probeBusy }
        XCTAssertTrue(coordinator.snapshot(for: tab).probeSuggestionLines.contains { $0.contains("已要求代理") })
        let other = AccessHostStoreCoordinator(channel: .dev, probeRunner: fixture)
        XCTAssertFalse(other.canManageRecovery(for: tab, displayedHost: try AccessSiteHost("shop.example")))
        XCTAssertFalse(other.runProbe(for: tab, candidates: [host]))
        XCTAssertEqual(other.setAutoRecoveryEnabled(true, for: tab), .rejected(.noTrustedHost))
        XCTAssertEqual(other.appendAutoRecoveryMember(host, for: tab), .rejected(.noTrustedHost))
        XCTAssertTrue(other.autoRecoveryGroups(for: tab).isEmpty)
    }

    func testProbeLosesAuthorityWhenTheTabChangesCoordinator() async throws {
        let fixture = AccessSiteProbeRunner(sessionFactory: {
            XCTFail("失去标签归属后不能发起直连探测")
            return URLSession(configuration: .ephemeral)
        })
        let first = AccessHostStoreCoordinator(channel: .dev, probeRunner: fixture)
        let next = AccessHostStoreCoordinator(channel: .dev, probeRunner: fixture)
        let tab = try committedTab(coordinator: first, url: "https://shop.example/")
        let target = try AccessSiteHost("probe.example")
        XCTAssertTrue(first.runProbe(for: tab, candidates: [target]))
        tab.hostCoordinator = next
        await settle { !first.snapshot(for: tab).probeBusy }
        XCTAssertTrue(first.snapshot(for: tab).probeSuggestionLines.isEmpty)
        XCTAssertTrue(next.snapshot(for: tab).probeSuggestionLines.isEmpty)
        XCTAssertFalse(first.runProbe(for: tab, candidates: [target]))
    }

    func testDevChannelExposesReadOnlyMembersAndProbeEntry() async throws {
        // Fixture session never dials; already-proxied hosts short-circuit before networking.
        let fixture = AccessSiteProbeRunner(sessionFactory: {
            XCTFail("probe must not dial when the candidate already requires proxy")
            return URLSession(configuration: .ephemeral)
        })
        let coordinator = AccessHostStoreCoordinator(channel: .dev, probeRunner: fixture)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        tab.load(URLRequest(url: URL(string: "https://shop.example/home")!))
        tab.commitPendingMainFrameForTests()
        let login = try AccessSiteHost("login.example")
        _ = coordinator.setAutoRecoveryEnabled(true, for: tab, members: [login])
        coordinator.setProxyEnabled(
            true,
            host: login,
            scopeID: tab.browsingScopeID,
            isPrivate: tab.profile.isPrivate
        )
        let snap = coordinator.snapshot(for: tab)
        XCTAssertEqual(snap.debugMemberHosts, ["shop.example", "login.example"])
        XCTAssertTrue(coordinator.showsDebugSiteGroupDetails)
        XCTAssertTrue(coordinator.runProbe(for: tab, candidates: [login]))
        await settle { !coordinator.snapshot(for: tab).probeBusy }
        let after = coordinator.snapshot(for: tab)
        XCTAssertFalse(after.probeSuggestionLines.isEmpty)
        XCTAssertTrue(after.probeSuggestionLines.contains { $0.contains("已要求代理") })

        let release = AccessHostStoreCoordinator(channel: .release)
        let releaseTab = try committedTab(coordinator: release, url: "https://shop.example/home")
        _ = release.setAutoRecoveryEnabled(true, for: releaseTab, members: [login])
        XCTAssertEqual(release.snapshot(for: releaseTab).debugMemberHosts, [])
        XCTAssertFalse(release.runProbe(for: releaseTab))
    }

    func testNewSiteProbeClearsThePreviousSitesSuggestionsImmediately() async throws {
        let fixture = AccessSiteProbeRunner(sessionFactory: {
            XCTFail("proxy-required probe candidates must not dial directly")
            return URLSession(configuration: .ephemeral)
        })
        let coordinator = AccessHostStoreCoordinator(channel: .dev, probeRunner: fixture)
        let tab = try committedTab(coordinator: coordinator, url: "https://a.example/home")
        let first = try AccessSiteHost("login-a.example")
        let second = try AccessSiteHost("login-b.example")
        _ = coordinator.setAutoRecoveryEnabled(true, for: tab, members: [first])
        coordinator.setProxyEnabled(true, host: first, scopeID: "ordinary", isPrivate: false)
        XCTAssertTrue(coordinator.runProbe(for: tab, candidates: [first]))
        await settle { !coordinator.snapshot(for: tab).probeBusy }
        XCTAssertFalse(coordinator.snapshot(for: tab).probeSuggestionLines.isEmpty)

        tab.stop()
        tab.load(URLRequest(url: URL(string: "https://b.example/home")!))
        tab.commitPendingMainFrameForTests()
        _ = coordinator.setAutoRecoveryEnabled(true, for: tab, members: [second])
        coordinator.setProxyEnabled(true, host: second, scopeID: "ordinary", isPrivate: false)
        XCTAssertTrue(coordinator.runProbe(for: tab, candidates: [second]))
        let starting = coordinator.snapshot(for: tab)
        XCTAssertEqual(starting.host?.rawValue, "b.example")
        XCTAssertTrue(starting.probeBusy)
        XCTAssertTrue(starting.probeSuggestionLines.isEmpty)
        await settle { !coordinator.snapshot(for: tab).probeBusy }
        XCTAssertFalse(coordinator.snapshot(for: tab).probeSuggestionLines.isEmpty)
    }

    func testSameHostInPageFailureAutoRecoversOnce() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_109) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        tab.load(URLRequest(url: URL(string: "https://shop.example/home")!))
        tab.commitPendingMainFrameForTests()
        tab.webView(tab.webView, didFinish: tab.currentNavigationForTests)
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(true, for: tab).isArmed, true)
        XCTAssertEqual(publisher.provisionCount, 0)

        let cart = URL(string: "https://shop.example/cart")!
        tab.adoptPolicyMainFrameNavigationForTests(url: cart, method: "GET")
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorCannotFindHost
        ))
        await settle { tab.recoveryLoadCount == 1 }
        XCTAssertEqual(tab.recoveryLoadCount, 1)
        XCTAssertEqual(tab.lastMainFrameFailure?.url, cart)
        XCTAssertEqual(publisher.provisionCount, 1)

        // 重试已经发出，随后仍然失败。不能让已消费的票据一直盖住最终错误。
        if tab.isLoading {
            tab.webView(tab.webView, didFailProvisionalNavigation: tab.currentNavigationForTests,
                        withError: URLError(.cannotConnectToHost))
        }
        XCTAssertNotNil(tab.lastMainFrameFailure?.recoveryOperationID)
        XCTAssertFalse(tab.isLoading)
        let banner = PageLoadFailureBanner(
            tab: tab, showsManualPrompt: false,
            preparingRecovery: coordinator.isPreparingPageRecovery(for: tab),
            proxyRetry: { _ in XCTFail() })
        XCTAssertNotNil(banner.terminalError)
        XCTAssertEqual(tab.recoveryLoadCount, 1)
    }

    func testHealthyNewTabDoesNotInheritExecutingHostStore() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_110) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let origin = try XCTUnwrap(browser.activeTab)
        fail(origin, url: "https://shop.example/broken")
        let change = coordinator.setAutoRecoveryEnabled(true, for: origin)
        XCTAssertTrue(change.isArmed || change.isRecovering)
        await settle {
            origin.recoveryLoadCount >= 1
        }
        XCTAssertGreaterThanOrEqual(origin.recoveryLoadCount, 1)
        let healthy = browser.newTab()
        let url = URL(string: "https://shop.example/fresh")!
        let routed = coordinator.dataStoreForMainFrame(tab: healthy, url: url)
        XCTAssertNil(routed, "healthy tab without manual intent must keep its original store")
    }

    func testTabRecoveredOnOneHostDoesNotInheritAnotherHostStore() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_113) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let left = try XCTUnwrap(browser.activeTab)
        fail(left, url: "https://shop.example/broken")
        _ = coordinator.setAutoRecoveryEnabled(true, for: left)
        await settle { left.recoveryLoadCount >= 1 }

        let right = browser.newTab()
        fail(right, url: "https://other.example/broken")
        _ = coordinator.setAutoRecoveryEnabled(true, for: right)
        await settle { right.recoveryLoadCount >= 1 }

        let cross = coordinator.dataStoreForMainFrame(
            tab: left,
            url: URL(string: "https://other.example/fresh")!
        )
        XCTAssertNil(cross, "tab recovered on shop.example must not inherit other.example store")
    }

    func testTurningOffAutoRecoveryKeepsIndependentManualProxyIntent() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_111) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        fail(tab, url: "https://shop.example/manual")
        coordinator.setProxyEnabled(true, for: tab)
        await settle { tab.recoveryLoadCount >= 1 && coordinator.snapshot(for: tab).toggleOn }
        XCTAssertTrue(coordinator.snapshot(for: tab).toggleOn)
        _ = coordinator.setAutoRecoveryEnabled(true, for: tab)
        XCTAssertTrue(coordinator.snapshot(for: tab).autoRecoveryEnabled || coordinator.snapshot(for: tab).toggleOn)
        _ = coordinator.setAutoRecoveryEnabled(false, for: tab)
        XCTAssertTrue(coordinator.snapshot(for: tab).toggleOn, "manual proxy must survive auto-recovery off")
        XCTAssertFalse(coordinator.snapshot(for: tab).autoRecoveryEnabled)
        let routed = coordinator.dataStoreForMainFrame(
            tab: tab,
            url: URL(string: "https://shop.example/manual")!
        )
        XCTAssertNotNil(routed, "manual proxy intent must keep the host store after auto-recovery off")
    }

    func testSafeFailureRetryFollowsTheWebsiteChoiceWithoutGrantingLocationPrivacy() throws {
        let publisher = AccessProxyEntryPublisher { _, _ in throw AccessSiteSessionError.nodeUnavailable }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, channel: .dev)
        let host = try AccessSiteHost("failure-route.invalid")
        let tab = try failedTab(coordinator: coordinator, url: "https://failure-route.invalid/path")
        let failure = try XCTUnwrap(tab.lastMainFrameFailure)

        XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .optional)
        coordinator.setWebsiteRouteChoice(.service, for: tab, displayedHost: host)
        XCTAssertFalse(coordinator.snapshot(for: tab, forLocationControl: true).toggleOn)
        XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .required)
        coordinator.setWebsiteRouteChoice(nil, for: tab, displayedHost: host)
        XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .optional)

        coordinator.setProxyEnabled(true, host: host, scopeID: tab.browsingScopeID, isPrivate: false)
        XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .required)
        coordinator.setWebsiteRouteChoice(.original, for: tab, displayedHost: host)
        XCTAssertFalse(coordinator.snapshot(for: tab, forLocationControl: true).toggleOn)
        XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .unavailable)
        XCTAssertNil(coordinator.retryViaProxy(tab: tab))
        XCTAssertEqual(tab.lastMainFrameFailure, failure)

        tab.reload()
        XCTAssertNotEqual(tab.currentAttemptIDForTests, failure.navigationID)
        XCTAssertEqual(tab.addressBarURL, failure.url)
        XCTAssertTrue(tab.websiteDataStore === tab.originalWebsiteDataStore)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .unavailable)
    }

    func testPendingAddressProxyRequiresServiceForAnOptionalChoice() async throws {
        let coordinator = AccessHostStoreCoordinator(channel: .dev)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        let tab = try XCTUnwrap(browser.activeTab)
        let target = try XCTUnwrap(URL(string: "https://unconfigured-address.invalid/path"))
        tab.loadFromAddressBar(target)
        let optional = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertEqual(coordinator.pendingAddressProxyState(tab: tab, pending: optional), .unavailable)
        XCTAssertNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: optional))
        XCTAssertTrue(tab.matchesPendingAddressNavigation(optional))
        XCTAssertNil(tab.heldProxyRequestForTests)
        XCTAssertEqual(coordinator.retainedOperationCount, 0)

        fail(tab, url: target.absoluteString)
        coordinator.setWebsiteRouteChoice(.service, for: tab, displayedHost: try AccessSiteHost("unconfigured-address.invalid"))
        tab.loadFromAddressBar(target)
        let required = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertEqual(coordinator.pendingAddressProxyState(tab: tab, pending: required), .preparing)
        await settle { tab.lastMainFrameFailure?.url == target }
        XCTAssertEqual(tab.lastMainFrameFailure?.url, target)
        XCTAssertTrue(coordinator.requiresProxy(tab: tab, url: target))
        XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .required)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testPendingAddressProxyRejectsStaleSnapshotsAndChangedOwner() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return ready(generation, port: 18_291)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock, channel: .dev)
        let replacement = AccessHostStoreCoordinator()
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        let tab = try XCTUnwrap(browser.activeTab)
        coordinator.setWebsiteAccelerationMode(.smart, for: tab)
        let target = try XCTUnwrap(URL(string: "https://optional-address.invalid/path"))
        tab.loadFromAddressBar(target)
        let stale = try XCTUnwrap(tab.pendingAddressNavigation)
        tab.loadFromAddressBar(target)
        let current = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertNotEqual(stale.navigationID, current.navigationID)
        XCTAssertEqual(coordinator.pendingAddressProxyState(tab: tab, pending: stale), .unavailable)
        XCTAssertNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: stale))
        XCTAssertEqual(coordinator.pendingAddressProxyState(tab: tab, pending: current), .available)

        let operation = try XCTUnwrap(coordinator.openPendingAddressViaProxy(tab: tab, pending: current))
        XCTAssertEqual(coordinator.pendingAddressProxyState(tab: tab, pending: current), .preparing)
        XCTAssertEqual(coordinator.openPendingAddressViaProxy(tab: tab, pending: current), operation)
        await settle { publisher.provisionCount == 1 }
        XCTAssertEqual(publisher.provisionCount, 1)

        browser.hostCoordinator = replacement
        XCTAssertEqual(coordinator.pendingAddressProxyState(tab: tab, pending: current), .unavailable)
        XCTAssertNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: current))
        clock.advance(to: .seconds(5))
        await settle { coordinator.lastRecoveryFailure != nil }
        XCTAssertNotNil(coordinator.lastRecoveryFailure)
        XCTAssertTrue(tab.hostCoordinator === replacement)
        XCTAssertTrue(tab.matchesPendingAddressNavigation(current))
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertTrue(coordinator.registry.endpointSnapshot.isEmpty)
    }

    func testFailureRetryRejectsUnsafeReplayAndRestrictedErrors() throws {
        let publisher = AccessProxyEntryPublisher { _, _ in throw AccessSiteSessionError.nodeUnavailable }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, channel: .dev)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        let tab = try XCTUnwrap(browser.activeTab)
        let variants: [(url: String, method: String, authorization: String?, error: Int)] = [
            ("https://example.invalid/form", "POST", nil, NSURLErrorTimedOut),
            ("https://example.invalid/authenticated", "HEAD", "Bearer fixture", NSURLErrorTimedOut),
            ("https://fixture@example.invalid/", "GET", nil, NSURLErrorTimedOut),
            ("https://example.invalid/tls", "GET", nil, NSURLErrorSecureConnectionFailed),
        ]
        for variant in variants {
            var request = URLRequest(url: try XCTUnwrap(URL(string: variant.url)))
            request.httpMethod = variant.method
            request.setValue(variant.authorization, forHTTPHeaderField: "Authorization")
            tab.load(request)
            tab.webView(tab.webView, didFailProvisionalNavigation: tab.currentNavigationForTests,
                        withError: NSError(domain: NSURLErrorDomain, code: variant.error))
            XCTAssertEqual(tab.lastMainFrameFailure?.url, request.url)
            XCTAssertEqual(coordinator.failureProxyRetry(for: tab), .unavailable, variant.url)
            XCTAssertNil(coordinator.retryViaProxy(tab: tab), variant.url)
            tab.stop()
        }
    }

    func testDuplicateFailureCallbackDoesNotPrepareTwice() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in ready(generation, port: 18_112) }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        tab.load(URLRequest(url: URL(string: "https://shop.example/home")!))
        tab.commitPendingMainFrameForTests()
        tab.webView(tab.webView, didFinish: tab.currentNavigationForTests)
        XCTAssertEqual(coordinator.setAutoRecoveryEnabled(true, for: tab).isArmed, true)
        let cart = URL(string: "https://shop.example/cart")!
        tab.adoptPolicyMainFrameNavigationForTests(url: cart, method: "GET")
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        let navigation = tab.currentNavigationForTests
        tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: error)
        let firstCount = publisher.provisionCount
        await settle { tab.recoveryLoadCount == 1 }
        // Replay the same failure identity; a second prepare/send must not occur.
        tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: error)
        await settle(seconds: 0.3) { false }
        XCTAssertEqual(publisher.provisionCount, max(firstCount, 1))
        XCTAssertEqual(tab.recoveryLoadCount, 1)
    }

    private func committedTab(coordinator: AccessHostStoreCoordinator, url: String) throws -> BrowserTab {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        tab.load(URLRequest(url: URL(string: url)!))
        tab.commitPendingMainFrameForTests()
        return tab
    }

    private func failedTab(coordinator: AccessHostStoreCoordinator, url: String) throws -> BrowserTab {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        retainedSessions.append(browser)
        browser.hostCoordinator = coordinator
        let tab = try XCTUnwrap(browser.activeTab)
        fail(tab, url: url)
        return tab
    }

    private func fail(_ tab: BrowserTab, url: String) {
        tab.load(URLRequest(url: URL(string: url)!))
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: tab.currentNavigationForTests, withError: error)
    }

    private func settle(seconds: TimeInterval = 1, until condition: @MainActor () -> Bool = { true }) async {
        let deadline = Date().addingTimeInterval(seconds)
        while !condition(), Date() < deadline {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(10))
        }
    }
}

private func ready(_ generation: UInt64, port: UInt16) -> AccessProxyEntryPublisher.Provision {
    AccessProxyEntryPublisher.Provision(
        endpoint: AccessManagedProxyEndpoint(
            identity: "entry-budget",
            generation: generation,
            loopbackHost: "127.0.0.1",
            port: port,
            state: .ready
        ),
        listenerReady: true,
        runtimeHealthy: true,
        bridgeInstalled: true
    )
}

@MainActor
private final class GenerationScript: AccessProxyEntryPublishing {
    private var continuation: AsyncStream<AccessManagedProxyEndpoint>.Continuation?
    private var retained = Set<UUID>()
    private(set) var currentEndpoint: AccessManagedProxyEndpoint?

    var stateChanges: AsyncStream<AccessManagedProxyEndpoint> {
        AsyncStream { continuation in
            self.continuation = continuation
        }
    }

    func prepare(_ request: AccessProxyEntryPrepareRequest) async throws -> AccessProxyEntryPrepareResult {
        retained.insert(request.operationID)
        let endpoint = AccessManagedProxyEndpoint(
            identity: "entry-script",
            generation: 2,
            loopbackHost: "127.0.0.1",
            port: 18_087,
            state: .ready
        )
        currentEndpoint = endpoint
        return AccessProxyEntryPrepareResult(operationID: request.operationID, endpoint: endpoint)
    }

    func cancel(operationID: UUID) {
        retained.remove(operationID)
    }

    func validateReady(_ result: AccessProxyEntryPrepareResult) -> Bool {
        retained.contains(result.operationID) && result.endpoint.generation == 2 && result.endpoint.state == .ready
    }

    func retain(_ endpoint: AccessManagedProxyEndpoint, for key: AccessHostStoreKey, admitting: () -> Bool) -> Bool {
        _ = key
        return endpoint.generation == 2 && endpoint.state == .ready && admitting()
    }

    func release(for key: AccessHostStoreKey) {
        _ = key
    }

    func emit(_ endpoint: AccessManagedProxyEndpoint) {
        continuation?.yield(endpoint)
    }
}
