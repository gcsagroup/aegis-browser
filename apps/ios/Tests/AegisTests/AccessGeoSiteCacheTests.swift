import AccessKit
import BrowserKit
import Combine
import CryptoKit
import Foundation
import os
import Security
import XCTest
@testable import Aegis

@MainActor
final class AccessGeoSiteCacheTests: XCTestCase {
    typealias Cache = AccessGeoSiteCache
    typealias Vector = AccessGeoSiteTestVector
    private let debian = URL(string: "https://security.debian.org/")!
    private let douban = URL(string: "https://www.douban.com/")!
    private let added = URL(string: "https://sub.new-coverage.example.com/")!
    private let outside = URL(string: "https://example.net/")!
    private let smartAll = Cache.Selection(mode: .smart, categories: [.debian, .douban, .meituan])

    func testRegionBetaEntryUsesExistingChannelAndOrdinaryScopeGates() throws {
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        func check(_ channel: AccessReleaseChannel, alpha: Bool = false, beta: Bool = false,
                   offered: Bool, showsBeta: Bool = false, context: String) throws {
            let coordinator = AccessHostStoreCoordinator(channel: channel, alphaWebsiteAcceleration: alpha,
                                                         privateBetaWebsiteAcceleration: beta)
            let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
            defer { browser.closeWindow() }
            XCTAssertEqual(coordinator.showsNetworkRegionBeta, showsBeta, context)
            XCTAssertEqual(coordinator.offersWebsiteAcceleration(for: try XCTUnwrap(browser.activeTab)), offered, context)
            browser.switchProfile(to: .privateMode)
            XCTAssertFalse(coordinator.offersWebsiteAcceleration(for: try XCTUnwrap(browser.activeTab)), context)
        }

        for internalBeta in [true, false] {
            for hasCatalogue in [true, false] {
                let catalogue = AccessAlphaNodeCatalogue(channel: "beta", profile: "beta", bundleID: "com.gcsa.aegis",
                    data: nil, privateBetaData: internalBeta && hasCatalogue ? Data() : nil,
                    externalBetaData: !internalBeta && hasCatalogue ? Data() : nil,
                    internalTesting: internalBeta, defaults: defaults)
                let context = "Beta internal=\(internalBeta) catalogue=\(hasCatalogue)"
                // A present but locked catalogue still qualifies for the settings entry.
                XCTAssertEqual(catalogue.isBetaCatalogue, hasCatalogue, context)
                XCTAssertFalse(catalogue.enablesWebsiteAcceleration, context)
                try check(.beta, beta: catalogue.isBetaCatalogue, offered: hasCatalogue, showsBeta: hasCatalogue,
                          context: context)
            }
        }
        try check(.dev, offered: true, context: "Dev")
        try check(.alpha, alpha: true, offered: true, context: "Qualified Alpha")
        try check(.alpha, offered: false, context: "Unqualified Alpha")
        for channel in [AccessReleaseChannel.release, .unknown] {
            try check(channel, alpha: true, beta: true, offered: false, context: channel.rawValue)
        }
    }

    func testFreshCoordinatorDefaultsToAutomaticRegionAndManualWebsites() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache)
        for _ in 0..<100 where cache.status == .loading { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(coordinator.websiteSelection?.regionSource, .automatic)
        XCTAssertEqual(coordinator.websiteSelection?.mode, .manual)
        XCTAssertEqual(coordinator.websiteSelection?.automaticScope, .all)
        XCTAssertEqual(coordinator.websiteSelection?.categories, [])
        XCTAssertEqual(coordinator.websiteSelection?.mainlandEnabled, false)
        XCTAssertEqual(coordinator.websiteSelection?.selectedMainlandCategories, [])
        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.selection?.regionSource, .automatic)
        XCTAssertEqual(reopened.selection?.mode, .manual)
        XCTAssertEqual(reopened.selection?.automaticScope, .all)
        XCTAssertEqual(reopened.selection?.categories, [])
        XCTAssertEqual(reopened.selection?.mainlandEnabled, false)
        XCTAssertEqual(reopened.selection?.selectedMainlandCategories, [])
        var enabled = try XCTUnwrap(reopened.selection)
        enabled.mainlandEnabled = true
        XCTAssertEqual(enabled.selectedMainlandCategories, Cache.Selection.mainlandCategories)
    }

    func testLegacyOverseasPreferenceDoesNotUseFreshRegionDefault() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(true, forKey: "browser.websiteAcceleration.overseasEnabled.v1")
        let cache = fixture.cache()
        let coordinator = AccessHostStoreCoordinator(channel: .dev, locationPreferences: defaults, geoSiteCache: cache)
        for _ in 0..<100 where cache.status == .loading { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNil(coordinator.websiteSelection?.regionSource)
        XCTAssertEqual(coordinator.websiteSelection?.mode, .manual)
        XCTAssertFalse(cache.view.overseas.hasSavedSelection)
    }

    func testRegionPreviewIsIsolatedAndInvalidatedByNetworkChange() async throws {
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        var preview: AccessNetworkRegionResolver.State = .idle
        resolver.networkChanged(connected: true)
        resolver.preview(eligible: { true }, changed: { preview = $0 })
        for _ in 0..<100 where await calls.count < 1 { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(preview, .checking)
        await calls.finish(0, with: .success(.mainland))
        for _ in 0..<100 where preview != .resolved(.mainland) { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(preview, .resolved(.mainland))
        XCTAssertNil(resolver.currentRegion)
        XCTAssertEqual(resolver.state, .idle)
        resolver.networkChanged(connected: true)
        XCTAssertEqual(preview, .idle)
        XCTAssertNil(resolver.currentRegion)
    }

    func testPreviewCoalescesAndEachWindowCanCancelIndependently() async throws {
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let first = UUID()
        let second = UUID()
        var firstState: AccessNetworkRegionResolver.State = .idle
        var secondState: AccessNetworkRegionResolver.State = .idle
        resolver.preview(id: first, eligible: { true }, changed: { firstState = $0 })
        resolver.cancelPreview(id: first)
        try await Task.sleep(for: .milliseconds(20))
        let cancelledCount = await calls.count
        XCTAssertEqual(cancelledCount, 0)

        resolver.preview(id: first, eligible: { true }, changed: { firstState = $0 })
        resolver.preview(id: first, eligible: { true }, changed: { firstState = $0 })
        resolver.preview(id: second, eligible: { true }, changed: { secondState = $0 })
        for _ in 0..<100 where await calls.count < 1 { try await Task.sleep(for: .milliseconds(10)) }
        let sharedCount = await calls.count
        XCTAssertEqual(sharedCount, 1)
        resolver.cancelPreview(id: first)
        XCTAssertEqual(firstState, .idle)
        await calls.finish(0, with: .success(.mainland))
        for _ in 0..<100 where secondState != .resolved(.mainland) { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(secondState, .resolved(.mainland))
        XCTAssertEqual(firstState, .idle)
        XCTAssertNil(resolver.currentRegion)
    }

    func testExplicitRegionRequestStopsWhenItsEditingWindowLeaves() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .manual, automaticScope: .all, regionSource: .automatic))
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let first = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        let second = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { first.closeWindow(); second.closeWindow() }
        first.setWindowForeground(true)
        second.setWindowForeground(true)
        coordinator.setRegionSettingsVisible(true, window: first.standardProfileID)
        coordinator.setRegionSettingsVisible(true, window: second.standardProfileID)
        let edit = try coordinator.beginRegionEdit(for: first)
        coordinator.retryNetworkRegion(for: edit, browser: first)
        for _ in 0..<100 where await calls.count < 1 { try await Task.sleep(for: .milliseconds(10)) }
        coordinator.cancelRegionEdit(edit, for: first)
        coordinator.setRegionSettingsVisible(false, window: first.standardProfileID)
        await calls.finish(0, with: .success(.mainland))
        try await Task.sleep(for: .milliseconds(20))
        XCTAssertNil(resolver.currentRegion)
        XCTAssertEqual(resolver.state, .idle)
        let requestCount = await calls.count
        XCTAssertEqual(requestCount, 1)
    }

    func testManualRegionCancelsOtherWindowsExplicitDemandBeforeAutomaticIsRestored() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .manual, automaticScope: .all, regionSource: .automatic))
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let protectedURL = try XCTUnwrap(URL(string: "https://protected.example.invalid/"))
        let protectedHost = try XCTUnwrap(protectedURL.host)
        defaults.set([protectedHost: "privacy"], forKey: "browser.websiteAcceleration.siteChoices.v1")
        let coordinator = AccessHostStoreCoordinator(channel: .dev, locationPreferences: defaults,
                                                     geoSiteCache: cache, networkRegion: resolver)
        let first = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        let second = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { first.closeWindow(); second.closeWindow() }
        first.setWindowForeground(true)
        second.setWindowForeground(true)
        let protectedTab = try XCTUnwrap(second.activeTab)
        protectedTab.loadFromAddressBar(protectedURL)
        XCTAssertTrue(coordinator.isRegionDetectionBlockedByLocationProtection(for: protectedTab))

        let firstEdit = try coordinator.beginRegionEdit(for: first)
        coordinator.retryNetworkRegion(for: firstEdit, browser: first)
        try await waitForRegion { await calls.count == 1 }
        let manualEdit = try coordinator.beginRegionEdit(for: second)
        try coordinator.commitRegionEdit(manualEdit, source: .manual, region: .outsideMainland, for: second)
        XCTAssertEqual(resolver.currentState, .idle)

        // Saving from this protected tab cannot create a new explicit demand.
        XCTAssertTrue(coordinator.isRegionDetectionBlockedByLocationProtection(for: protectedTab))
        let automaticEdit = try coordinator.beginRegionEdit(for: second)
        try coordinator.commitRegionEdit(automaticEdit, source: .automatic, region: nil, for: second)
        XCTAssertEqual(cache.selection?.regionSource, .automatic)
        XCTAssertEqual(resolver.currentState, .idle, "Restoring automatic mode must not revive the other window's retry")
        await calls.finish(0, with: .success(.outsideMainland))
        let countAfterRestoringAutomatic = await calls.count
        XCTAssertEqual(countAfterRestoringAutomatic, 1)
        XCTAssertNil(resolver.currentRegion)

        let newEdit = try coordinator.beginRegionEdit(for: first)
        coordinator.retryNetworkRegion(for: newEdit, browser: first)
        try await waitForRegion { await calls.count == 2 }
        await calls.finish(1, with: .success(.mainland))
        try await waitForRegion { resolver.currentRegion == .mainland }
    }

    func testRegionalConfirmationStartsDetectionOnlyAfterAutomaticSourceIsCommitted() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let original = Cache.Selection(mode: .manual, categories: [], region: .mainland,
                                       automaticScope: .categories, mainlandEnabled: false, regionSource: .manual)
        await cache.restore(migrating: original)
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        var website = original
        website.mode = .smart
        website.regionSource = .automatic
        let overseas = AccessOverseasSelection(enabled: false, mode: .categories)
        let confirmation = try await coordinator.regionalConfirmation(website, overseas: overseas, for: browser)
        let beforeConfirmation = await calls.count
        XCTAssertEqual(beforeConfirmation, 0)
        do {
            try await coordinator.confirmRegional(confirmation, for: browser) { false }
            XCTFail("A cancelled confirmation must not save")
        } catch AccessGeoSiteCache.Failure.stale {
        }
        let afterCancellation = await calls.count
        XCTAssertEqual(afterCancellation, 0)
        XCTAssertEqual(cache.selection, original)
        try await coordinator.confirmRegional(confirmation, for: browser) { true }
        for _ in 0..<100 where await calls.count < 1 { try await Task.sleep(for: .milliseconds(10)) }
        let afterCommit = await calls.count
        XCTAssertEqual(afterCommit, 1)
        XCTAssertEqual(cache.selection, website)
        await calls.finish(0, with: .success(.outsideMainland))
        for _ in 0..<100 where resolver.currentRegion != .outsideMainland {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(resolver.currentRegion, .outsideMainland)
        let finalCount = await calls.count
        XCTAssertEqual(finalCount, 1)
    }

    func testRegionEditIsAtomicRetryableAndRejectsAnotherWindow() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let saved = Cache.Selection(mode: .manual, region: .mainland, automaticScope: .all, regionSource: .automatic)
        await cache.restore(migrating: saved)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache)
        let first = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        let second = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { first.closeWindow(); second.closeWindow() }
        first.setWindowForeground(true)
        second.setWindowForeground(true)
        let firstEdit = try coordinator.beginRegionEdit(for: first)
        let staleEdit = try coordinator.beginRegionEdit(for: second)
        fixture.fault.withLock { $0 = .writeLedger }
        XCTAssertThrowsError(try coordinator.commitRegionEdit(firstEdit, source: .manual,
                                                               region: .outsideMainland, for: first))
        XCTAssertEqual(cache.selection, saved)
        XCTAssertEqual(cache.status, .unsaved)
        fixture.fault.withLock { $0 = nil }
        try coordinator.commitRegionEdit(firstEdit, source: .manual, region: .outsideMainland, for: first)
        XCTAssertEqual(cache.selection?.regionSource, .manual)
        XCTAssertEqual(cache.selection?.region, .outsideMainland)
        XCTAssertThrowsError(try coordinator.commitRegionEdit(staleEdit, source: .manual,
                                                               region: .mainland, for: second))
        XCTAssertEqual(cache.selection?.region, .outsideMainland)
        second.switchProfile(to: .privateMode)
        XCTAssertThrowsError(try coordinator.beginRegionEdit(for: second))
    }

    func testRegionEditRenewsOnActionAfterForegroundWithoutRestartingPreview() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let saved = Cache.Selection(mode: .manual, region: .mainland, automaticScope: .all, regionSource: .manual)
        await cache.restore(migrating: saved)
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        let edit = try coordinator.beginRegionEdit(for: browser)
        let draft = AccessRegionDraft(source: .manual, region: .outsideMainland)
        coordinator.previewRegion(for: edit, browser: browser)
        try await waitForRegion { await calls.count == 1 }

        browser.setWindowForeground(false)
        XCTAssertEqual(coordinator.regionPreviewState(for: edit), .idle)
        XCTAssertThrowsError(try coordinator.revalidateRegionEdit(edit, for: browser)) {
            XCTAssertEqual($0 as? Cache.Failure, .ineligible)
        }
        browser.setWindowForeground(true)
        let renewed = try coordinator.revalidateRegionEdit(edit, for: browser)
        XCTAssertEqual(renewed.id, edit.id)
        XCTAssertEqual(renewed.selection, saved)
        coordinator.previewRegion(for: edit, browser: browser)
        await calls.finish(0, with: .success(.mainland))
        let countAfterResume = await calls.count
        XCTAssertEqual(countAfterResume, 1)
        XCTAssertEqual(coordinator.regionPreviewState(for: renewed), .idle)
        XCTAssertThrowsError(try coordinator.commitRegionEdit(edit, source: draft.source, region: draft.region, for: browser))

        coordinator.previewRegion(for: renewed, browser: browser)
        try await waitForRegion { await calls.count == 2 }
        await calls.finish(1, with: .success(.mainland))
        try await waitForRegion { coordinator.regionPreviewState(for: renewed) == .resolved(.mainland) }
        XCTAssertNil(resolver.currentRegion)
        XCTAssertEqual(cache.selection, saved)
        try coordinator.commitRegionEdit(renewed, source: draft.source, region: draft.region, for: browser)
        XCTAssertEqual(cache.selection?.region, draft.region)
    }

    func testRegionEditRenewalRejectsSelectionConflictAndTabRoundTripAndRespectsPrivacy() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        var saved = Cache.Selection(mode: .manual, region: .mainland, automaticScope: .all, regionSource: .automatic)
        await cache.restore(migrating: saved)
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(["protected.example.invalid": "privacy"], forKey: "browser.websiteAcceleration.siteChoices.v1")
        let coordinator = AccessHostStoreCoordinator(channel: .dev, locationPreferences: defaults,
                                                     geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)

        let edit = try coordinator.beginRegionEdit(for: browser)
        browser.setWindowForeground(false)
        let originalTab = try XCTUnwrap(browser.activeTab)
        browser.newTab()
        browser.activeTabID = originalTab.id
        browser.setWindowForeground(true)
        XCTAssertThrowsError(try coordinator.revalidateRegionEdit(edit, for: browser)) {
            XCTAssertEqual($0 as? Cache.Failure, .stale)
        }

        let conflictingEdit = try coordinator.beginRegionEdit(for: browser)
        browser.setWindowForeground(false)
        saved.region = .outsideMainland
        try cache.setSelection(saved)
        browser.setWindowForeground(true)
        XCTAssertThrowsError(try coordinator.revalidateRegionEdit(conflictingEdit, for: browser)) {
            XCTAssertEqual($0 as? Cache.Failure, .stale)
        }

        let resumableEdit = try coordinator.beginRegionEdit(for: browser)
        browser.setWindowForeground(false)
        originalTab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://protected.example.invalid/")!)
        browser.setWindowForeground(true)
        let renewed = try coordinator.revalidateRegionEdit(resumableEdit, for: browser)
        XCTAssertTrue(coordinator.isRegionDetectionBlockedByLocationProtection(for: originalTab))
        coordinator.retryNetworkRegion(for: renewed, browser: browser)
        coordinator.previewRegion(for: renewed, browser: browser)
        XCTAssertEqual(resolver.currentState, .idle)
        XCTAssertEqual(coordinator.regionPreviewState(for: renewed), .idle)
        let count = await calls.count
        XCTAssertEqual(count, 0)
    }

    func testRegionChangeNoticeRequiresApprovedDestinationAndSkipsFirstAndSameResult() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        var selection = Cache.Selection(mode: .smart, categories: [.douban], automaticScope: .categories,
                                        mainlandEnabled: true, regionSource: .automatic)
        await cache.restore(migrating: selection)
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        coordinator.setRegionSettingsVisible(true, window: browser.standardProfileID)

        func detect(_ region: Cache.Region, call: Int) async throws {
            coordinator.retryNetworkRegion()
            for _ in 0..<100 where await calls.count <= call { try await Task.sleep(for: .milliseconds(10)) }
            await calls.finish(call, with: .success(region))
            for _ in 0..<100 where resolver.currentRegion != region { try await Task.sleep(for: .milliseconds(10)) }
            XCTAssertEqual(resolver.currentRegion, region)
        }

        try await detect(.mainland, call: 0)
        XCTAssertNil(coordinator.regionChangeNotice)
        resolver.networkChanged(connected: true)
        XCTAssertNil(resolver.currentRegion)
        try await detect(.outsideMainland, call: 1)
        let notice = try XCTUnwrap(coordinator.regionChangeNotice)
        XCTAssertEqual(notice.window, browser.standardProfileID)
        XCTAssertEqual(notice.region, .outsideMainland)
        try await detect(.outsideMainland, call: 2)
        XCTAssertEqual(coordinator.regionChangeNotice?.id, notice.id)

        selection.regionSource = .manual
        selection.region = .mainland
        try cache.setSelection(selection)
        selection.regionSource = .automatic
        selection.mainlandEnabled = false
        try cache.setSelection(selection)
        try await detect(.mainland, call: 3)
        resolver.networkChanged(connected: true)
        try await detect(.outsideMainland, call: 4)
        XCTAssertEqual(coordinator.regionChangeNotice?.id, notice.id)
    }

    func testLegacySmartMainlandExpansionIsIncludedInConfirmation() {
        let previous = Cache.Selection(mode: .smart, categories: [.douban], region: .mainland,
                                       regionSource: .manual)
        let approvedOverseas = AccessOverseasSelection(enabled: true, mode: .all)
        let proposed = Cache.Selection(mode: .smart, categories: [.douban], region: .mainland,
                                       automaticScope: approvedOverseas.mode, mainlandEnabled: true,
                                       regionSource: .manual)

        XCTAssertEqual(previous.categories, proposed.categories)
        XCTAssertEqual(previous.selectedMainlandCategories, [.douban])
        XCTAssertEqual(proposed.selectedMainlandCategories, [.douban, .meituan])
        XCTAssertTrue(RegionalAccelerationSettingsView.mainlandChanged(from: previous, to: proposed))

        var unchangedScope = proposed
        unchangedScope.automaticScope = .categories
        XCTAssertFalse(RegionalAccelerationSettingsView.mainlandChanged(from: previous, to: unchangedScope))
    }

    func testRegionSourceMigrationAndUnknownRegionKeepTheApprovalLedger() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let legacy = Cache.Selection(mode: .smart, categories: [.douban], region: .outsideMainland,
                                     automaticScope: .categories)
        await cache.restore(migrating: legacy)
        XCTAssertEqual(cache.selection, legacy)
        XCTAssertEqual(cache.match(douban), .managed)

        var automatic = legacy
        automatic.regionSource = .automatic
        try cache.setSelection(automatic)
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.selection, automatic)
        XCTAssertEqual(cold.match(douban), .original)
        let refresh = try XCTUnwrap(cold.updateContext())
        cold.automaticRegion = .outsideMainland
        XCTAssertEqual(cold.match(douban), .managed)
        XCTAssertEqual(cold.updateContext(), refresh)
        cold.automaticRegion = .mainland
        XCTAssertEqual(cold.match(douban), .original)
        XCTAssertEqual(cold.updateContext(), refresh)

        var manual = automatic
        manual.regionSource = .manual
        try cold.setSelection(manual)
        XCTAssertEqual(cold.match(douban), .managed)
    }

    func testPassiveRegionLookupRequiresLiveDomesticApprovalAndAllowsExplicitRetryWithoutIt() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let selection = Cache.Selection(mode: .smart, categories: [.douban], automaticScope: .categories,
                                        mainlandEnabled: true, regionSource: .automatic)
        await cache.restore(migrating: selection)
        let withdrawn = try Self.candidate(1, database: combined(debian: bundled(.debian),
            douban: [], meituan: bundled(.meituan)))
        try await cache.apply(withdrawn, using: XCTUnwrap(cache.updateContext()))
        guard case .withdrawn? = cache.runtimeView().groups[.douban] else {
            return XCTFail("The only selected category must be withdrawn")
        }
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        let tab = try XCTUnwrap(browser.activeTab)
        tab.adoptPolicyMainFrameNavigationForTests(url: outside)
        coordinator.mainFrameRouteApproved(tab: tab, url: outside, sequence: 0)
        XCTAssertEqual(resolver.currentState, .idle)

        let offered = try Self.candidate(2, database: combined(debian: bundled(.debian),
            douban: [Vector.rule(2, "new-coverage.example.com")], meituan: bundled(.meituan)))
        try await cache.apply(offered, using: XCTUnwrap(cache.updateContext()))
        let proposal = try XCTUnwrap(cache.proposal(for: .douban))
        resolver.networkChanged(connected: true)
        XCTAssertEqual(resolver.currentState, .idle, "A proposed scope cannot trigger detection")
        let countBeforeApproval = await calls.count
        XCTAssertEqual(countBeforeApproval, 0)

        try await cache.confirm(proposal)
        try await waitForRegion { await calls.count == 1 }
        await calls.finish(0, with: .success(.outsideMainland))
        try await waitForRegion { resolver.currentRegion == .outsideMainland }
        tab.adoptPolicyMainFrameNavigationForTests(url: outside)
        coordinator.mainFrameRouteApproved(tab: tab, url: outside, sequence: 0)
        fixture.clock.advance(by: offered.expiresAt.timeIntervalSince(fixture.clock.wall) + 1)
        guard case .available? = cache.view.groups[.douban], case .withdrawn? = cache.runtimeView().groups[.douban] else {
            return XCTFail("Runtime expiry must take effect before the published cache checkpoint")
        }
        resolver.networkChanged(connected: true)
        XCTAssertEqual(resolver.currentState, .idle)
        let countAfterExpiry = await calls.count
        XCTAssertEqual(countAfterExpiry, 1)

        let edit = try coordinator.beginRegionEdit(for: browser)
        coordinator.retryNetworkRegion(for: edit, browser: browser)
        try await waitForRegion { await calls.count == 2 }
        await calls.finish(1, with: .success(.mainland))
        try await waitForRegion { resolver.currentRegion == .mainland }
    }

    func testPassiveRegionLookupRequiresLiveApprovedOverseasPolicy() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let selection = Cache.Selection(mode: .smart, categories: [], automaticScope: .all,
                                        mainlandEnabled: false, regionSource: .automatic)
        await cache.restore(migrating: selection)
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        let tab = try XCTUnwrap(browser.activeTab)
        tab.adoptPolicyMainFrameNavigationForTests(url: outside)
        coordinator.mainFrameRouteApproved(tab: tab, url: outside, sequence: 0)

        try cache.requestOverseasPreview()
        let offered = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(offered, using: XCTUnwrap(cache.updateContext()))
        XCTAssertNotNil(cache.overseasPreview)
        XCTAssertEqual(resolver.currentState, .idle)
        let countBeforeApproval = await calls.count
        XCTAssertEqual(countBeforeApproval, 0)

        let choice = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: choice)) { true }
        XCTAssertEqual(cache.runtimeView().overseas.match(URL(string: "https://google.com/")!), .managed)
        try await waitForRegion { await calls.count == 1 }
        await calls.finish(0, with: .success(.mainland))
        try await waitForRegion { resolver.currentRegion == .mainland }
        tab.adoptPolicyMainFrameNavigationForTests(url: outside)
        coordinator.mainFrameRouteApproved(tab: tab, url: outside, sequence: 0)
        fixture.clock.advance(by: offered.expiresAt.timeIntervalSince(fixture.clock.wall) + 1)
        XCTAssertTrue(cache.view.overseas.ready)
        XCTAssertTrue(cache.runtimeView().overseas.selection.hasEnabledScope)
        XCTAssertFalse(cache.runtimeView().overseas.ready)
        resolver.networkChanged(connected: true)
        XCTAssertEqual(resolver.currentState, .idle)
        let countAfterExpiry = await calls.count
        XCTAssertEqual(countAfterExpiry, 1)
    }

    func testPassiveRegionLookupRechecksCoverageWhenApprovedOverseasPolicyChanges() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let selection = Cache.Selection(mode: .smart, categories: [], automaticScope: .all,
                                        mainlandEnabled: false, regionSource: .automatic)
        await cache.restore(migrating: selection)
        try cache.requestOverseasPreview()
        let empty = try Self.overseas(1, positive: ["google.com"], excluding: ["google.com"])
        try await cache.apply(empty, using: XCTUnwrap(cache.updateContext()))
        let choice = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: choice)) { true }
        XCTAssertTrue(cache.runtimeView().overseas.ready)
        XCTAssertEqual(cache.runtimeView().overseas.match(URL(string: "https://google.com/")!), .original)

        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        let tab = try XCTUnwrap(browser.activeTab)
        tab.adoptPolicyMainFrameNavigationForTests(url: outside)
        coordinator.mainFrameRouteApproved(tab: tab, url: outside, sequence: 0)
        XCTAssertEqual(resolver.currentState, .idle)

        let expanded = try Self.overseas(2, positive: ["google.com"], excluding: [])
        try await cache.apply(expanded, using: XCTUnwrap(cache.updateContext()))
        XCTAssertTrue(cache.view.overseas.awaitingExpansion)
        XCTAssertEqual(resolver.currentState, .idle)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: choice)) { true }
        try await waitForRegion { await calls.count == 1 }
        await calls.finish(0, with: .success(.mainland))
        try await waitForRegion { resolver.currentRegion == .mainland }

        let narrowed = try Self.overseas(3, positive: ["google.com"], excluding: ["google.com"])
        try await cache.apply(narrowed, using: XCTUnwrap(cache.updateContext()))
        tab.adoptPolicyMainFrameNavigationForTests(url: outside)
        coordinator.mainFrameRouteApproved(tab: tab, url: outside, sequence: 0)
        resolver.networkChanged(connected: true)
        XCTAssertTrue(cache.runtimeView().overseas.ready)
        XCTAssertEqual(resolver.currentState, .idle)
        let count = await calls.count
        XCTAssertEqual(count, 1)
    }

    func testUnknownAutomaticRegionPreservesRuleLedgerHolds() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let selection = Cache.Selection(mode: .smart, categories: [.douban], automaticScope: .all, regionSource: .automatic)
        await cache.restore(migrating: selection)
        XCTAssertFalse(selection.needsManualRegion)
        var manual = selection
        manual.regionSource = .manual
        XCTAssertTrue(manual.needsManualRegion)
        XCTAssertEqual(cache.match(douban), .original)

        fixture.clock.setWall(Vector.now.addingTimeInterval(-301))
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.status, .clockRollback)
        XCTAssertEqual(cold.match(douban), .indeterminate)
        cold.automaticRegion = .mainland
        XCTAssertEqual(cold.match(douban), .indeterminate)

        var view = cold.runtimeView()
        view.overseas.selection = .init(enabled: true, mode: .all)
        XCTAssertEqual(view.overseasRoute(outside, automaticRegion: nil).match, .indeterminate)
        XCTAssertEqual(view.overseasRoute(outside, automaticRegion: .outsideMainland).match, .indeterminate)
        let manualView = Cache.View(status: view.status, selection: manual, groups: view.groups, overseas: view.overseas)
        XCTAssertEqual(manualView.match(douban), .indeterminate)
        XCTAssertEqual(manualView.overseasRoute(outside, automaticRegion: nil).match, .indeterminate)
        view.overseas.selection.enabled = false
        XCTAssertEqual(view.overseasRoute(outside, automaticRegion: nil).match, .original)
    }

    func testNetworkRegionCodesRejectAmbiguousMainlandAndConflicts() throws {
        func parse(_ location: String, consistency: String? = nil, status: Int = 0, ok: Bool = true) throws -> AccessNetworkRegionLookup.Detection {
            let extra = consistency.map { ",\"geo_consistency\":{\"location_country\":\"\($0)\"}" } ?? ""
            return try AccessNetworkRegionLookup.detection(in: Data(
                "{\"code\":\(status),\"data\":{\"ok\":\(ok),\"country\":\"CN\",\"location\":\(location)\(extra)}}".utf8
            ))
        }
        for code in ["CN", "HK", "MO", "TW", "SG", "JP", "AX"] {
            let expected: Cache.Region = code == "CN" ? .mainland : .outsideMainland
            let normalized = try parse("{\"country_code\":\"CN\",\"normalized_country_code\":\" \(code.lowercased()) \"}")
            XCTAssertEqual(normalized.countryCode, code)
            XCTAssertEqual(normalized.region, expected)
            XCTAssertEqual(try parse("{\"country_code\":\"CN\"}", consistency: code), normalized)
        }
        let raw = try parse("{\"country_code\":\" sg \"}")
        XCTAssertEqual(raw.region, .outsideMainland)
        XCTAssertEqual(raw.countryCode, "SG")
        XCTAssertThrowsError(try parse("{\"country_code\":\"CN\"}"))
        XCTAssertThrowsError(try parse("{\"country_code\":\"XX\"}"))
        XCTAssertThrowsError(try parse("{\"country_code\":\"ß\"}"))
        for code in ["EU", "UN", "EZ", "QO", "001"] {
            XCTAssertThrowsError(try parse("{\"normalized_country_code\":\"\(code)\"}"))
            XCTAssertThrowsError(try parse("{\"country_code\":\"\(code)\"}"))
        }
        XCTAssertThrowsError(try parse("null"))
        XCTAssertThrowsError(try parse("{\"normalized_country_code\":\"CN\"}", consistency: "HK"))
        XCTAssertThrowsError(try parse("{\"normalized_country_code\":\"SG\"}", status: 1))
        XCTAssertThrowsError(try parse("{\"normalized_country_code\":\"SG\"}", ok: false))
    }

    private static func countryDetection(_ code: String) throws -> AccessNetworkRegionLookup.Detection {
        try AccessNetworkRegionLookup.detection(in: Data(
            "{\"code\":0,\"data\":{\"ok\":true,\"location\":{\"normalized_country_code\":\"\(code)\"}}}".utf8
        ))
    }

    func testCountryPresentationUsesAppLocaleAndDoesNotInferUnknown() throws {
        for code in ["CN", "HK", "MO", "TW", "SG", "JP", "AX"] {
            let en = try XCTUnwrap(AccessNetworkCountryPresentation(countryCode: code, locale: Locale(identifier: "en")))
            let zh = try XCTUnwrap(AccessNetworkCountryPresentation(countryCode: code, locale: Locale(identifier: "zh-Hans")))
            XCTAssertEqual(en.name, Locale(identifier: "en").localizedString(forRegionCode: code))
            XCTAssertEqual(zh.name, Locale(identifier: "zh-Hans").localizedString(forRegionCode: code))
            XCTAssertNotEqual(en.name, zh.name)
            XCTAssertTrue(en.text.hasSuffix(" " + en.name))
            XCTAssertFalse(en.name.unicodeScalars.contains { (0x1F1E6...0x1F1FF).contains($0.value) })
        }
        XCTAssertEqual(AccessNetworkCountryPresentation(countryCode: "SG", locale: Locale(identifier: "en"))?.text, "🇸🇬 Singapore")
        let fallback = try XCTUnwrap(AccessNetworkCountryPresentation(countryCode: "AX", locale: Locale(identifier: "en"),
                                                                    canRenderFlag: { _ in false }))
        XCTAssertEqual(fallback.name, Locale(identifier: "en").localizedString(forRegionCode: "AX"))
        XCTAssertEqual(fallback.text, "🌐 " + fallback.name)
        for code in [nil, "", "XX", "EU", "UN", "EZ", "QO", "001", "ß", "USA"] {
            XCTAssertNil(AccessNetworkCountryPresentation(countryCode: code, locale: Locale(identifier: "en")))
        }
    }

    func testAppleGeographicalTerritoriesAndAllSupportedCountryLocales() throws {
        // Deliberately use Apple's full alpha-2 inventory minus known nonterritories,
        // independently of the production geographical-parent/leaf filter.
        let organizations = Set(["EU", "UN", "EZ", "QO"])
        let territories = Locale.Region.isoRegions.map(\.identifier).filter { code in
            code.utf8.count == 2 && code.utf8.allSatisfy { (65...90).contains($0) }
                && !organizations.contains(code)
        }
        let languages = AegisLanguageFamily.allCases.map(\.rawValue)
        var rendered: [String: [String: String]] = [:]
        for code in territories {
            let detection = try Self.countryDetection(code)
            XCTAssertEqual(detection.countryCode, code)
            XCTAssertEqual(detection.region, code == "CN" ? .mainland : .outsideMainland)
            if code != "CN" {
                let raw = try AccessNetworkRegionLookup.detection(in: JSONSerialization.data(withJSONObject: [
                    "code": 0, "data": ["ok": true, "country": "CN", "location": ["country_code": code.lowercased()]]
                ]))
                XCTAssertEqual(raw, detection)
            }
            let expectedScalars = code.unicodeScalars.map { $0.value - 65 + 0x1F1E6 }
            var localizedValues: [String: String] = [:]
            for language in languages {
                let locale = Locale(identifier: language)
                let expectedName = try XCTUnwrap(locale.localizedString(forRegionCode: code))
                XCTAssertFalse(expectedName.isEmpty)
                XCTAssertNotEqual(expectedName, code)
                let value = try XCTUnwrap(AccessNetworkCountryPresentation(countryCode: code, locale: locale))
                XCTAssertEqual(value.name, expectedName)
                XCTAssertTrue(value.text.hasSuffix(" " + expectedName))
                let symbol = String(value.text.split(separator: " ", maxSplits: 1)[0])
                if symbol != "🌐" { XCTAssertEqual(symbol.unicodeScalars.map(\.value), expectedScalars) }
                localizedValues[language] = value.text
            }
            rendered[code] = localizedValues
        }
        let attachment = XCTAttachment(data: try JSONSerialization.data(withJSONObject: rendered, options: [.prettyPrinted, .sortedKeys]),
                                       uniformTypeIdentifier: "public.json")
        attachment.name = "Apple geographical territories in all app languages"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testCommittedCountryTTLFailurePreviewAndReset() async throws {
        let calls = RegionLookupCalls()
        var now: TimeInterval = 1
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, uptime: { now }, monitorNetwork: false)
        func waitFor(_ condition: () async -> Bool) async throws {
            for _ in 0..<100 {
                if await condition() { return }
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTFail("Country lookup did not reach expected state")
        }
        resolver.networkChanged(connected: true)
        resolver.setDemand { true }
        try await waitFor { await calls.count == 1 }
        await calls.finishDetection(0, with: .success(try Self.countryDetection("SG")))
        try await waitFor { resolver.currentCountryCode == "SG" }
        resolver.setDemand { false }
        let previewID = UUID()
        var preview: AccessNetworkRegionResolver.State = .idle
        resolver.preview(id: previewID, eligible: { true }, changed: { preview = $0 })
        try await waitFor { await calls.count == 2 }
        await calls.finishDetection(1, with: .success(try Self.countryDetection("JP")))
        try await waitFor { preview == .resolved(.outsideMainland) }
        XCTAssertEqual(resolver.currentCountryCode, "SG", "Preview must not replace committed country")
        resolver.cancelPreview(id: previewID)
        now += 179
        resolver.setDemand { true }
        XCTAssertEqual(resolver.currentCountryCode, "SG")
        XCTAssertEqual(resolver.currentState, .resolved(.outsideMainland))
        let countBeforeExpiry = await calls.count
        XCTAssertEqual(countBeforeExpiry, 2)
        now += 1
        XCTAssertNil(resolver.currentCountryCode)
        XCTAssertEqual(resolver.appliedRegion, .outsideMainland)
        XCTAssertEqual(resolver.currentState, .idle)
        let countAtExpiry = await calls.count
        XCTAssertEqual(countAtExpiry, 2, "Expiry cannot start a request")
        resolver.setDemand { true }
        try await waitFor { await calls.count == 3 }
        XCTAssertNil(resolver.currentCountryCode)
        await calls.finishDetection(2, with: .failure(AccessNetworkRegionLookup.Failure.unavailable))
        try await waitFor { resolver.state == .unavailable }
        XCTAssertNil(resolver.currentCountryCode)
        XCTAssertEqual(resolver.appliedRegion, .outsideMainland)
        resolver.retry()
        try await waitFor { await calls.count == 4 }
        await calls.finishDetection(3, with: .success(try Self.countryDetection("JP")))
        try await waitFor { resolver.currentCountryCode == "JP" }
        resolver.reset()
        XCTAssertNil(resolver.currentCountryCode)
        XCTAssertNil(resolver.appliedRegion)
        resolver.preview(eligible: { true }, changed: { preview = $0 })
        try await waitFor { await calls.count == 5 }
        await calls.finishDetection(4, with: .success(try Self.countryDetection("CN")))
        try await waitFor { preview == .resolved(.mainland) }
        XCTAssertNil(resolver.currentCountryCode, "A preview without a formal result cannot supply a country")
        resolver.networkChanged(connected: false)
        XCTAssertNil(resolver.appliedRegion)
    }

    func testCountryVisibilityRefreshesWithoutDemandAndSameRegionKeepsConfirmation() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .manual, automaticScope: .all, regionSource: .automatic))
        let calls = RegionLookupCalls()
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(["protected.example.invalid": "privacy"], forKey: "browser.websiteAcceleration.siteChoices.v1")
        let coordinator = AccessHostStoreCoordinator(channel: .dev, locationPreferences: defaults, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        let tab = try XCTUnwrap(browser.activeTab)
        coordinator.setRegionSettingsVisible(true, window: browser.standardProfileID)
        func detect(_ code: String, index: Int) async throws {
            coordinator.retryNetworkRegion()
            for _ in 0..<100 where await calls.count <= index { try await Task.sleep(for: .milliseconds(10)) }
            await calls.finishDetection(index, with: .success(try Self.countryDetection(code)))
            for _ in 0..<100 where resolver.currentCountryCode != code { try await Task.sleep(for: .milliseconds(10)) }
            XCTAssertEqual(coordinator.networkCountryCode(for: tab), code)
        }
        try await detect("SG", index: 0)
        var changes = 0
        let observation = coordinator.objectWillChange.sink { changes += 1 }
        defer { observation.cancel() }
        let revision = coordinator.revision
        browser.setWindowForeground(false)
        XCTAssertNil(coordinator.networkCountryCode(for: tab))
        XCTAssertGreaterThan(changes, 0)
        let beforeForeground = changes
        browser.setWindowForeground(true)
        XCTAssertEqual(coordinator.networkCountryCode(for: tab), "SG")
        XCTAssertGreaterThan(changes, beforeForeground)
        XCTAssertEqual(coordinator.revision, revision)
        let count = await calls.count
        XCTAssertEqual(count, 1, "Displaying a cached result cannot add lookup demand")
        var website = try XCTUnwrap(cache.selection)
        website.mode = .smart
        let confirmation = try await coordinator.regionalConfirmation(website, overseas: .init(enabled: false, mode: .all), for: browser)
        let reviewedRevision = cache.revision
        try await detect("JP", index: 1)
        XCTAssertEqual(cache.revision, reviewedRevision)
        try await coordinator.confirmRegional(confirmation, for: browser) { true }
        browser.switchProfile(to: .privateMode)
        XCTAssertNil(coordinator.networkCountryCode(for: tab), "Inactive ordinary tabs cannot expose the cached country")
        XCTAssertNil(coordinator.networkCountryCode(for: try XCTUnwrap(browser.activeTab)))
        browser.switchProfile(to: .standard)
        let ordinary = try XCTUnwrap(browser.activeTab)
        ordinary.loadFromAddressBar(URL(string: "https://protected.example.invalid/")!)
        XCTAssertNil(coordinator.networkCountryCode(for: ordinary))
    }

    func testRegionLookupDiscardsPreviousPathAndStopsInManualMode() async throws {
        let calls = RegionLookupCalls()
        var now: TimeInterval = 1
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() },
                                                   uptime: { now }, monitorNetwork: false)
        func waitFor(_ condition: () async -> Bool) async throws {
            for _ in 0..<100 {
                if await condition() { return }
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTFail("Region lookup did not reach its expected state")
        }

        resolver.networkChanged(connected: true)
        resolver.setDemand { true }
        try await waitFor { await calls.count == 1 }
        resolver.networkChanged(connected: true)
        try await waitFor { await calls.count == 2 }
        await calls.finish(1, with: .success(.mainland))
        try await waitFor { resolver.currentRegion == .mainland }
        await calls.finish(0, with: .success(.outsideMainland))
        resolver.setDemand { true }
        let cachedCount = await calls.count
        XCTAssertEqual(cachedCount, 2)
        XCTAssertEqual(resolver.currentRegion, .mainland)

        now += 181
        XCTAssertNil(resolver.currentRegion)
        resolver.setDemand { true }
        try await waitFor { await calls.count == 3 }
        await calls.finish(2, with: .failure(AccessNetworkRegionLookup.Failure.injectedRateLimit(retryAfter: 120)))
        try await waitFor { resolver.state == .unavailable }
        resolver.retry()
        let limitedCount = await calls.count
        XCTAssertEqual(limitedCount, 3)

        now += 120
        resolver.setDemand { true }
        try await waitFor { await calls.count == 4 }
        resolver.reset()
        await calls.finish(3, with: .success(.mainland))
        resolver.networkChanged(connected: true)
        let manualCount = await calls.count
        XCTAssertEqual(manualCount, 4)
        XCTAssertNil(resolver.currentRegion)
        XCTAssertEqual(resolver.state, .idle)
    }

    func testAutomaticCooldownEndsAtThirtySecondsAndExplicitDemandCanJoinPreview() async throws {
        let calls = RegionLookupCalls()
        var now: TimeInterval = 0
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() },
                                                   uptime: { now }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        resolver.setDemand { true }
        try await waitForRegion { await calls.count == 1 }
        await calls.finish(0, with: .failure(URLError(.timedOut)))
        try await waitForRegion { resolver.currentState == .unavailable }
        now = 29
        resolver.setDemand { true }
        XCTAssertEqual(resolver.currentState, .unavailable)
        now = 30
        resolver.setDemand { true }
        XCTAssertEqual(resolver.currentState, .checking)
        try await waitForRegion { await calls.count == 2 }
        await calls.finish(1, with: .failure(AccessNetworkRegionLookup.Failure.unavailable))
        try await waitForRegion { resolver.currentState == .unavailable }

        var preview: AccessNetworkRegionResolver.State = .idle
        resolver.preview(eligible: { true }, changed: { preview = $0 })
        XCTAssertEqual(preview, .checking)
        resolver.retry()
        resolver.retry()
        XCTAssertEqual(resolver.currentState, .checking)
        try await waitForRegion { await calls.count == 3 }
        await calls.finish(2, with: .success(.mainland))
        try await waitForRegion { resolver.currentRegion == .mainland && preview == .resolved(.mainland) }
        let count = await calls.count
        XCTAssertEqual(count, 3)
    }

    func testRetryAfterAcceptsSecondsAndHTTPDates() {
        let now = Date(timeIntervalSince1970: 784_111_717) // 1994-11-06 08:48:37 UTC
        let delay = AccessNetworkRegionLookup.retryDelay
        XCTAssertEqual(delay(" 120 ", now), 120)
        XCTAssertEqual(delay("0", now), 0)
        XCTAssertEqual(delay("Sun, 06 Nov 1994 08:49:37 GMT", now), 60)
        XCTAssertEqual(delay("Sunday, 06-Nov-94 08:49:37 GMT", now), 60)
        XCTAssertEqual(delay("Sun Nov  6 08:49:37 1994", now), 60)
        XCTAssertEqual(delay("Sun, 06 Nov 1994 08:48:00 GMT", now), 0)
        for value in [nil, "", "-1", "+60", "1.5", "NaN", "Sun, 06 Nov 1994 08:49:37 GMT junk"] {
            XCTAssertNil(delay(value, now), String(describing: value))
        }
        XCTAssertNil(delay(String(repeating: "9", count: 400), now))
    }

    func testFormalRateLimitSurvivesGoingOfflineChangingNetworkAndLosingDemand() async throws {
        let calls = RegionLookupCalls()
        var now: TimeInterval = 0
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() },
                                                   uptime: { now }, monitorNetwork: false)
        var preview: AccessNetworkRegionResolver.State = .idle
        let previewID = UUID()
        var lastChange: AccessNetworkRegionResolver.Change?
        resolver.onChange = { lastChange = $0 }
        func tryPreview() {
            resolver.preview(id: previewID, eligible: { true }, changed: { preview = $0 })
        }
        resolver.networkChanged(connected: true)
        resolver.setDemand { true }
        try await waitForRegion { await calls.count == 1 }
        await calls.finish(0, with: .failure(AccessNetworkRegionLookup.Failure.injectedRateLimit(retryAfter: 120)))
        try await waitForRegion { resolver.currentState == .unavailable }
        resolver.setDemand { false }
        resolver.networkChanged(connected: false)
        XCTAssertEqual(resolver.currentState, .idle)
        tryPreview()
        XCTAssertEqual(preview, .unavailable)
        resolver.networkChanged(connected: true)
        XCTAssertEqual(preview, .idle)
        XCTAssertEqual(resolver.currentState, .idle)
        now = 119
        resolver.setDemand { true }
        XCTAssertEqual(lastChange, .lookupFailed, "A rate-limited path cannot keep navigation waiting for a lookup")
        resolver.retry()
        tryPreview()
        XCTAssertEqual(resolver.currentState, .unavailable)
        XCTAssertEqual(preview, .unavailable)
        let blockedCount = await calls.count
        XCTAssertEqual(blockedCount, 1)
        now = 120
        resolver.setDemand { false }
        resolver.networkChanged(connected: true)
        XCTAssertEqual(resolver.currentState, .idle)
        let noDemandCount = await calls.count
        XCTAssertEqual(noDemandCount, 1)
        resolver.setDemand { true }
        tryPreview()
        try await waitForRegion { await calls.count == 2 }
        await calls.finish(1, with: .success(.outsideMainland))
        try await waitForRegion { resolver.currentRegion == .outsideMainland && preview == .resolved(.outsideMainland) }
    }

    func testLateRateLimitAfterClosingOnlyWindowBlocksTheNextWindow() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .manual, automaticScope: .all, regionSource: .automatic))
        let calls = RegionLookupCalls()
        var now: TimeInterval = 0
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() },
                                                   uptime: { now }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let first = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        first.setWindowForeground(true)
        let firstEdit = try coordinator.beginRegionEdit(for: first)
        coordinator.retryNetworkRegion(for: firstEdit, browser: first)
        try await waitForRegion { await calls.count == 1 }
        first.closeWindow()
        XCTAssertEqual(resolver.currentState, .idle)
        await calls.finish(0, with: .failure(AccessNetworkRegionLookup.Failure.injectedRateLimit(retryAfter: 120)))
        try await waitForRegion { resolver.isRateLimited }
        XCTAssertEqual(resolver.currentState, .idle, "A reply to a cancelled edit cannot publish its state")
        XCTAssertNil(resolver.currentRegion)

        let next = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { next.closeWindow() }
        next.setWindowForeground(true)
        let nextEdit = try coordinator.beginRegionEdit(for: next)
        now = 119
        coordinator.retryNetworkRegion(for: nextEdit, browser: next)
        XCTAssertEqual(resolver.currentState, .unavailable)
        let blockedCount = await calls.count
        XCTAssertEqual(blockedCount, 1)
        now = 120
        coordinator.retryNetworkRegion(for: nextEdit, browser: next)
        try await waitForRegion { await calls.count == 2 }
        await calls.finish(1, with: .success(.mainland))
        try await waitForRegion { resolver.currentRegion == .mainland }
    }

    func testLateRateLimitBlocksQueuedReplacementAndKeepsLongestDeadline() async throws {
        let calls = RegionLookupCalls()
        var now: TimeInterval = 0
        var onClockRead: (() -> Void)?
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() }, uptime: {
            let action = onClockRead
            onClockRead = nil
            action?()
            return now
        }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        resolver.setDemand { true }
        try await waitForRegion { await calls.count == 1 }
        resolver.networkChanged(connected: true)
        try await waitForRegion { await calls.count == 2 }
        resolver.setDemand { false }
        resolver.networkChanged(connected: true)

        // Queue the replacement just before the old reply's deadline is recorded.
        onClockRead = { resolver.setDemand { true } }
        await calls.finish(1, with: .failure(AccessNetworkRegionLookup.Failure.injectedRateLimit(retryAfter: 120)))
        try await waitForRegion { resolver.currentState == .unavailable }
        XCTAssertNil(resolver.currentRegion)
        let queuedCount = await calls.count
        XCTAssertEqual(queuedCount, 2)

        now = 1
        var shorterReplyObserved = false
        onClockRead = { shorterReplyObserved = true }
        await calls.finish(0, with: .failure(AccessNetworkRegionLookup.Failure.injectedRateLimit(retryAfter: 30)))
        try await waitForRegion { shorterReplyObserved }
        now = 119
        resolver.retry()
        XCTAssertEqual(resolver.currentState, .unavailable)
        let blockedCount = await calls.count
        XCTAssertEqual(blockedCount, 2)
        now = 120
        resolver.setDemand { true }
        try await waitForRegion { await calls.count == 3 }
        await calls.finish(2, with: .success(.outsideMainland))
        try await waitForRegion { resolver.currentRegion == .outsideMainland }
    }

    func testEndpointRateLimitUsesObservedDeadlineEvenWhenResolverReceivesReplyLate() async throws {
        for replyAt: TimeInterval in [1_119, 1_130] {
            let calls = RegionLookupCalls()
            let resolverUptime: TimeInterval = 50_000
            var endpointUptime: TimeInterval = 1_000
            let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() },
                                                       uptime: { resolverUptime },
                                                       endpointUptime: { endpointUptime }, monitorNetwork: false)
            resolver.networkChanged(connected: true)
            resolver.setDemand { true }
            try await waitForRegion { await calls.count == 1 }

            // The transport observed 429 at 1000 with Retry-After: 120.
            // Its result can reach the resolver before or after the absolute deadline.
            endpointUptime = replyAt
            await calls.finish(0, with: .failure(AccessNetworkRegionLookup.Failure.rateLimited(untilEndpointUptime: 1_120)))
            try await waitForRegion { resolver.currentState == .unavailable }
            XCTAssertNil(resolver.currentRegion)
            XCTAssertEqual(resolver.isRateLimited, replyAt == 1_119)
            if replyAt == 1_119 {
                resolver.setDemand { true }
                XCTAssertEqual(resolver.currentState, .unavailable)
                endpointUptime = 1_120
            }

            resolver.setDemand { true }
            XCTAssertEqual(resolver.currentState, .checking, "The endpoint deadline must add no ordinary failure cooldown")
            try await waitForRegion { await calls.count == 2 }
            await calls.finish(1, with: .success(.mainland))
            try await waitForRegion { resolver.currentRegion == .mainland }
        }
    }

    func testPreviewRateLimitAppliesToFormalRequestsWithDateAndFallbackBoundaries() async throws {
        let wallTime = Date(timeIntervalSince1970: 784_111_717)
        for (header, delay): (String?, TimeInterval) in [
            ("Sun, 06 Nov 1994 08:49:37 GMT", 60), ("1", 30), ("garbage", 30), (nil, 30),
            (String(repeating: "9", count: 400), 30)
        ] {
            let calls = RegionLookupCalls()
            var now: TimeInterval = 0
            let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() },
                                                       uptime: { now }, monitorNetwork: false)
            var preview: AccessNetworkRegionResolver.State = .idle
            let previewID = UUID()
            func tryPreview() {
                resolver.preview(id: previewID, eligible: { true }, changed: { preview = $0 })
            }
            resolver.networkChanged(connected: true)
            tryPreview()
            try await waitForRegion { await calls.count == 1 }
            let retryAfter = AccessNetworkRegionLookup.retryDelay(header, now: wallTime)
            await calls.finish(0, with: .failure(AccessNetworkRegionLookup.Failure.injectedRateLimit(retryAfter: retryAfter)))
            try await waitForRegion { preview == .unavailable }
            XCTAssertEqual(resolver.currentState, .idle)
            resolver.reset()
            now = delay - 1
            resolver.setDemand { true }
            resolver.retry()
            tryPreview()
            XCTAssertEqual(resolver.currentState, .unavailable)
            XCTAssertEqual(preview, .unavailable)
            let blockedCount = await calls.count
            XCTAssertEqual(blockedCount, 1)
            now = delay
            resolver.setDemand { true }
            try await waitForRegion { await calls.count == 2 }
            await calls.finish(1, with: .success(.mainland))
            try await waitForRegion { resolver.currentRegion == .mainland }
        }
    }

    func testRateLimitedExplicitRetryDoesNotQueueDetectionForTheNextNetwork() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .manual, automaticScope: .all, regionSource: .automatic))
        let calls = RegionLookupCalls()
        var now: TimeInterval = 0
        let resolver = AccessNetworkRegionResolver(lookup: { try await calls.next() },
                                                   uptime: { now }, monitorNetwork: false)
        resolver.networkChanged(connected: true)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache, networkRegion: resolver)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        coordinator.setRegionSettingsVisible(true, window: browser.standardProfileID)
        coordinator.retryNetworkRegion()
        try await waitForRegion { await calls.count == 1 }
        await calls.finish(0, with: .failure(AccessNetworkRegionLookup.Failure.injectedRateLimit(retryAfter: nil)))
        try await waitForRegion { coordinator.networkRegionState == .unavailable }

        browser.setWindowForeground(false)
        resolver.networkChanged(connected: true)
        browser.setWindowForeground(true)
        now = 29
        coordinator.retryNetworkRegion()
        XCTAssertEqual(coordinator.networkRegionState, .unavailable)
        now = 30
        resolver.networkChanged(connected: true)
        XCTAssertEqual(coordinator.networkRegionState, .idle)
        let blockedCount = await calls.count
        XCTAssertEqual(blockedCount, 1)
        coordinator.retryNetworkRegion()
        try await waitForRegion { await calls.count == 2 }
        await calls.finish(1, with: .success(.mainland))
        try await waitForRegion { coordinator.networkRegionState == .resolved(.mainland) }
    }

    private func waitForRegion(_ condition: () async -> Bool, file: StaticString = #filePath,
                               line: UInt = #line) async throws {
        for _ in 0..<100 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Region lookup did not reach its expected state", file: file, line: line)
    }

    private actor RegionLookupCalls {
        private var continuations: [CheckedContinuation<AccessNetworkRegionLookup.Detection, Error>] = []
        var count: Int { continuations.count }

        func next() async throws -> AccessNetworkRegionLookup.Detection {
            try await withCheckedThrowingContinuation { continuations.append($0) }
        }

        func finish(_ index: Int, with result: Result<Cache.Region, Error>) {
            guard continuations.indices.contains(index) else {
                XCTFail("Region lookup request \(index) was not issued; received \(continuations.count) request(s)")
                return
            }
            finishDetection(index, with: result.map { .init(region: $0) })
        }

        func finishDetection(_ index: Int, with result: Result<AccessNetworkRegionLookup.Detection, Error>) {
            guard continuations.indices.contains(index) else {
                XCTFail("Country lookup request was not issued")
                return
            }
            continuations[index].resume(with: result)
        }

    }

    func testLegacyDefaultsWithoutLedgerDoNotAuthorizeNewDebianHost() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let suite = "aegis.geosite.migration." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set("smart", forKey: "browser.websiteAcceleration.mode")
        defaults.set(["DEBIAN"], forKey: "browser.websiteAcceleration.categories")

        let cache = fixture.cache()
        let coordinator = AccessHostStoreCoordinator(channel: .dev, locationPreferences: defaults, geoSiteCache: cache)
        for _ in 0..<100 where cache.status == .loading { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(coordinator.websiteAccelerationMode, .smart)
        XCTAssertEqual(cache.match(debian), .managed)
        XCTAssertEqual(cache.match(URL(string: "https://debian.map.fastlydns.net")!), .original)

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.match(URL(string: "https://debian.map.fastlydns.net")!), .original)
    }

    func testBundledPreviewCannotValidateDomesticOnlyETagForFirstOverseasFetch() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: AccessGeoSiteCatalogue.bundled.publishedAt))
        let checked = published.addingTimeInterval(86_400)
        fixture.clock.setWall(checked)
        let cache = fixture.cache(useProductBaseline: true)
        await cache.restore(migrating: smartAll)
        let database = combined(debian: bundled(.debian), douban: bundled(.douban), meituan: bundled(.meituan))
        let candidate = try Self.candidate(1, database: database, now: checked)
        try await cache.apply(candidate, using: XCTUnwrap(cache.updateContext()),
                              refreshed: .init(etag: "\"domestic\"", checkedAt: checked))
        let domestic = await cache.conditionalReceipt(using: try XCTUnwrap(cache.updateContext()))
        XCTAssertEqual(domestic?.etag, "\"domestic\"")
        XCTAssertEqual(cache.overseasPreview?.bundled, true)
        try cache.requestOverseasPreview()
        XCTAssertNil(cache.refreshState.nextAttempt)
        let overseas = await cache.conditionalReceipt(using: try XCTUnwrap(cache.updateContext()))
        XCTAssertNil(overseas)
    }

    func testRegionalConfirmationCommitsBothScopesAndRetainsEmptyCategories() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache(useProductBaseline: true)
        let manual = Cache.Selection(categories: Cache.Selection.mainlandCategories, automaticScope: .all)
        await cache.restore(migrating: manual)
        let domestic = try XCTUnwrap(URL(string: "https://www.douban.com/"))
        let overseas = try XCTUnwrap(URL(string: "https://www.youtube.com/"))
        XCTAssertEqual(cache.match(domestic), .original)
        XCTAssertEqual(cache.view.selection, manual)
        XCTAssertFalse(cache.view.overseas.hasSavedSelection)

        let all = try await cache.overseasConfirmation(for: .init(enabled: true, mode: .all))
        let mainland = Cache.Selection(mode: .smart, categories: [], region: .mainland, automaticScope: .all)
        await expectFailure { try await cache.confirmOverseas(all, website: mainland) { false } }
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cache.confirmOverseas(all, website: mainland) { true } }
        fixture.fault.withLock { $0 = nil }
        let uncommitted = fixture.cache(useProductBaseline: true)
        await uncommitted.restore()
        XCTAssertEqual(uncommitted.selection, manual)
        XCTAssertFalse(uncommitted.view.overseas.selection.enabled)

        try await cache.confirmOverseas(all, website: mainland) { true }
        XCTAssertTrue(try XCTUnwrap(cache.selection).usesOverseasRules)
        XCTAssertEqual(cache.match(domestic), .original)
        XCTAssertEqual(cache.view.overseas.route(for: overseas).match, .managed)

        var outside = mainland
        outside.region = .outsideMainland
        try cache.saveRegionalSelection(outside, overseas: all.selection, expectedRevision: cache.revision)
        XCTAssertEqual(cache.match(domestic), .managed)
        XCTAssertFalse(try XCTUnwrap(cache.selection).usesOverseasRules)
        XCTAssertEqual(cache.match(try XCTUnwrap(URL(string: "https://www.debian.org/"))), .original)

        outside.automaticScope = .categories
        let empty = try await cache.overseasConfirmation(for: .init(enabled: true, mode: .categories))
        try await cache.confirmOverseas(empty, website: outside) { true }
        let recovered = fixture.cache(useProductBaseline: true)
        await recovered.restore()
        XCTAssertEqual(recovered.selection, outside)
        XCTAssertTrue(recovered.view.overseas.hasSavedSelection)
        XCTAssertTrue(recovered.view.overseas.selection.enabled)
        XCTAssertTrue(recovered.view.overseas.selection.categories.isEmpty)
        XCTAssertEqual(recovered.match(domestic), .original)
    }

    func testExplicitRuleRetryClearsBackoffAndKeepsFailureCount() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore()
        try cache.requestOverseasPreview()
        let context = try XCTUnwrap(cache.updateContext())
        let now = cache.effectiveTime
        try cache.setRefreshState(.init(failureCount: 4, nextAttempt: now.addingTimeInterval(21_600),
                                       lastRequest: now), using: context)
        XCTAssertTrue(cache.view.overseas.refreshFailed)
        XCTAssertGreaterThan(try XCTUnwrap(cache.refreshState.nextAttempt), now)

        let flight = try XCTUnwrap(cache.beginOverseasRefresh(using: context))
        try cache.requestOverseasPreview()
        XCTAssertNotNil(cache.refreshState.nextAttempt)
        cache.endOverseasRefresh(flight)

        try cache.requestOverseasPreview()
        XCTAssertNil(cache.refreshState.nextAttempt)
        XCTAssertEqual(cache.refreshState.failureCount, 4)
        XCTAssertTrue(cache.view.overseas.previewRequested)
        XCTAssertEqual(cache.updateContext()?.owner, context.owner)
    }

    func testOldBundledConsentDoesNotIncludeNewDebianHost() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        let route = URL(string: "https://debian.map.fastlydns.net")!
        XCTAssertEqual(cache.match(route), .managed)
        let record = try XCTUnwrap(fixture.storage.readLedger())
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: record) as? [String: Any])
        legacy.removeValue(forKey: "bundledConsent")
        try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: legacy))
        let recovered = fixture.cache()
        await recovered.restore()
        XCTAssertEqual(recovered.selection, smartAll)
        XCTAssertEqual(recovered.match(route), .original)
        XCTAssertEqual(recovered.match(debian), .managed)
    }

    func testChangingSuccessfulRefreshIntervalRecalculatesDeadlineWithoutResettingBackoff() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        let now = fixture.clock.wall
        let candidate = try Self.candidate(1, database: Vector.selectedProjection)
        try await cache.apply(candidate, using: XCTUnwrap(cache.updateContext()),
                              refreshed: .init(lastRequest: now, checkedAt: now))
        XCTAssertEqual(cache.refreshState.nextAttempt, now.addingTimeInterval(3 * 86_400))
        try cache.setRefreshInterval(days: 7)
        XCTAssertEqual(cache.refreshState.nextAttempt, candidate.expiresAt.addingTimeInterval(-86_400))
        try cache.setRefreshInterval(days: 1)
        XCTAssertEqual(cache.refreshState.nextAttempt, now.addingTimeInterval(86_400))
        let retry = now.addingTimeInterval(300)
        try cache.setRefreshState(.init(failureCount: 2, nextAttempt: retry), using: XCTUnwrap(cache.updateContext()))
        try cache.setRefreshInterval(days: 7)
        XCTAssertEqual(cache.refreshState.nextAttempt, retry)
    }

    func testOldOverseasWithdrawalRecoversWithNewApplicationBaseline() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        let initial = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(initial, using: XCTUnwrap(cache.updateContext()))
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: selection)) { true }
        let withdrawal = try Self.overseas(2, positive: ["google.com"], excluding: ["gemini.google.com"])
        try await cache.apply(withdrawal, using: XCTUnwrap(cache.updateContext()))
        fixture.clock.advance(by: 8 * 86_400)
        let cold = fixture.cache(useProductBaseline: true)
        await cold.restore()
        let state = cold.runtimeView().overseas
        XCTAssertEqual(cold.status, .ready)
        XCTAssertEqual(cold.highWater, withdrawal.receipt)
        XCTAssertEqual(state.selection, selection)
        XCTAssertTrue(state.usingBundledRules)
        XCTAssertEqual(state.match(URL(string: "https://gemini.google.com")!), .original)
        XCTAssertEqual(state.match(URL(string: "https://www.google.com")!), .managed)
    }

    func testBundledOverseasApprovalPersistsOfflineAndRemotePauseNeedsSignedRelease() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        fixture.clock.advance(by: 30 * 86_400)
        let cache = fixture.cache(useProductBaseline: true)
        await cache.restore()
        let target = URL(string: "https://www.google.com")!
        XCTAssertEqual(cache.runtimeView().overseas.match(target), .original)
        XCTAssertEqual(cache.overseasPreview?.bundled, true)
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        let confirmation = try await cache.overseasConfirmation(for: selection)
        XCTAssertTrue(confirmation.bundled)
        try await cache.confirmOverseas(confirmation) { true }
        let record = try XCTUnwrap(fixture.storage.readLedger())
        let ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: record) as? [String: Any])
        XCTAssertEqual(ledger["overseasApprovedFromBundle"] as? Bool, true)
        XCTAssertEqual(cache.runtimeView().overseas.match(target), .managed)
        XCTAssertNotNil(cache.updateContext(), "Overseas refresh applies in domestic manual mode")
        XCTAssertEqual(cache.view.refreshDays, 3)
        try cache.setRefreshInterval(days: 7)

        let key = Curve25519.Signing.PrivateKey()
        func signedPolicy(version: Int, paused: Bool, corrupt: Bool = false) throws -> AccessGeoSiteRemotePolicy {
            let issuedAt = fixture.clock.wall.timeIntervalSince1970
            let payload = try JSONSerialization.data(withJSONObject: [
                "schema": 1, "version": version, "issuedAt": issuedAt, "expiresAt": issuedAt + 3600,
                "defaultRefreshDays": 1, "overseasPaused": paused, "blockedTags": []
            ], options: .sortedKeys)
            let signature = try key.signature(for: payload)
            let envelope = try JSONSerialization.data(withJSONObject: [
                "payload": payload.base64EncodedString(),
                "signature": (corrupt ? Data(repeating: 0, count: 64) : signature).base64EncodedString()
            ])
            return try AccessGeoSiteRemotePolicy.verify(envelope, key: key.publicKey, now: fixture.clock.wall)
        }
        try cache.acceptRemotePolicy(signedPolicy(version: 2, paused: true))
        XCTAssertThrowsError(try signedPolicy(version: 3, paused: false, corrupt: true))
        fixture.clock.advance(by: 7_200)
        let reopened = fixture.cache(useProductBaseline: true)
        await reopened.restore()
        XCTAssertEqual(reopened.view.refreshDays, 7)
        XCTAssertEqual(reopened.view.overseas.selection, selection)
        XCTAssertTrue(reopened.view.overseas.remotelyPaused)
        XCTAssertEqual(reopened.runtimeView().overseas.match(target), .original)
        XCTAssertThrowsError(try reopened.acceptRemotePolicy(signedPolicy(version: 1, paused: false)))
        try reopened.acceptRemotePolicy(signedPolicy(version: 3, paused: false))
        XCTAssertEqual(reopened.runtimeView().overseas.match(target), .managed)
    }

    func testDomesticRefreshWhilePausedHoldsOverseasUntilCompleteRevalidation() async throws {
        for legacyLedger in [false, true] {
            let fixture = Fixture()
            defer { fixture.clean() }
            let cache = fixture.cache()
            await cache.restore(migrating: smartAll)
            try cache.requestOverseasPreview()
            let retained = try XCTUnwrap(URL(string: "https://google.com/"))
            let retired = try XCTUnwrap(URL(string: "https://retired.example.net/"))
            let added = try XCTUnwrap(URL(string: "https://added.example.net/"))
            let base = combined(debian: bundled(.debian), douban: bundled(.douban), meituan: bundled(.meituan))
            let first = try Self.overseas(1, positive: ["google.com", "retired.example.net"], excluding: [], domestic: base)
            try await cache.apply(first, using: XCTUnwrap(cache.updateContext()))
            let all = AccessOverseasSelection(enabled: true, mode: .all)
            try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
            XCTAssertEqual(cache.runtimeView().overseas.match(retired), .managed)

            let key = Curve25519.Signing.PrivateKey()
            let now = fixture.clock.wall
            try cache.acceptRemotePolicy(signedOverseasPause(version: 1, paused: true, now: now, key: key))
            let newDatabase = base + Vector.group("GFWLIST-CN", rules: [
                Vector.rule(2, "google.com"), Vector.rule(2, "added.example.net")
            ]) + Vector.group("GFWLIST-CN-EXCLUDE", rules: [])
            let domestic = try Self.candidate(2, database: newDatabase)
            let full = try Self.candidate(2, database: newDatabase, includeOverseas: true)
            XCTAssertEqual(domestic.receipt, full.receipt)
            try await cache.apply(domestic, using: XCTUnwrap(cache.updateContext()),
                                  refreshed: .init(etag: "\"domestic\"", checkedAt: fixture.clock.wall))
            XCTAssertEqual(cache.view.overseas.activeTag, first.receipt.tag)
            XCTAssertEqual(cache.runtimeView().overseas.match(retired), .original)
            let domesticProof = await cache.conditionalReceipt(using: try XCTUnwrap(cache.updateContext()))
            XCTAssertEqual(domesticProof?.receipt, domestic.receipt)

            func removeNewLedgerFields() throws {
                let bytes = try XCTUnwrap(fixture.storage.readLedger())
                var ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
                ledger["overseasNeedsRevalidation"] = nil
                ledger["domesticApplication"] = nil
                try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: ledger))
            }

            if legacyLedger { try removeNewLedgerFields() }
            let paused = fixture.cache()
            await paused.restore()
            XCTAssertTrue(paused.view.overseas.remotelyPaused)
            try paused.acceptRemotePolicy(signedOverseasPause(version: 2, paused: false, now: now, key: key))
            XCTAssertFalse(paused.view.overseas.remotelyPaused)
            XCTAssertEqual(paused.runtimeView().overseas.match(retired), .indeterminate)
            XCTAssertNil(paused.overseasPreview)
            XCTAssertNil(paused.refreshState.nextAttempt)
            let unpausedProof = await paused.conditionalReceipt(using: try XCTUnwrap(paused.updateContext()))
            XCTAssertNil(unpausedProof, "A domestic ETag cannot validate overseas after a pause")

            if legacyLedger { try removeNewLedgerFields() }
            let reopened = fixture.cache()
            await reopened.restore()
            XCTAssertEqual(reopened.runtimeView().overseas.match(retired), .indeterminate)
            let replayProof = await reopened.verifiedRefreshReceipt(using: try XCTUnwrap(reopened.ruleUpdateNowContext()),
                                                                   includeOverseas: true, explicit: true)
            XCTAssertNil(replayProof, "The same metadata receipt must still download and admit overseas rules")
            try await reopened.apply(full, using: XCTUnwrap(reopened.updateContext()),
                                     refreshed: .init(etag: "\"full\""))
            XCTAssertEqual(reopened.runtimeView().overseas.match(retired), .original)
            XCTAssertEqual(reopened.runtimeView().overseas.match(retained), .managed)
            XCTAssertEqual(reopened.runtimeView().overseas.match(added), .original)
            XCTAssertTrue(reopened.ruleUpdateAwaitsConfirmation)
            let verified = await reopened.conditionalReceipt(using: try XCTUnwrap(reopened.updateContext()))
            XCTAssertEqual(verified?.receipt, full.receipt)
            let coldVerified = fixture.cache()
            await coldVerified.restore()
            XCTAssertEqual(coldVerified.runtimeView().overseas.match(retired), .original)
            XCTAssertEqual(coldVerified.runtimeView().overseas.match(retained), .managed)
            XCTAssertEqual(coldVerified.runtimeView().overseas.match(added), .original)
        }
    }

    func testFailedDomesticUpdateWhilePausedKeepsLatestReceiptForFullRevalidation() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        let retained = try XCTUnwrap(URL(string: "https://google.com/"))
        let retired = try XCTUnwrap(URL(string: "https://retired.example.net/"))
        let added = try XCTUnwrap(URL(string: "https://added.example.net/"))
        let base = combined(debian: bundled(.debian), douban: bundled(.douban), meituan: bundled(.meituan))
        let v1 = try Self.overseas(1, positive: ["google.com", "retired.example.net"], excluding: [], domestic: base)
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        XCTAssertEqual(cache.runtimeView().overseas.match(retired), .managed)

        let key = Curve25519.Signing.PrivateKey()
        let now = fixture.clock.wall
        try cache.acceptRemotePolicy(signedOverseasPause(version: 1, paused: true, now: now, key: key))
        let v2 = try Self.overseas(2, positive: ["google.com", "retired.example.net"], excluding: [], domestic: base)
        let v3 = try Self.overseas(3, positive: ["google.com", "added.example.net"], excluding: [], domestic: base)
        let assets2 = try XCTUnwrap(v2.overseasSource)
        let assets3 = try XCTUnwrap(v3.overseasSource)
        let domestic2 = try AccessGeoSiteAdmission.admit(receipt: v2.receipt, database: assets2.database,
                                                         checksum: assets2.checksum, now: now)
        let domestic3 = try AccessGeoSiteAdmission.admit(receipt: v3.receipt, database: assets3.database,
                                                         checksum: assets3.checksum, now: now)
        try await cache.apply(domestic2, using: XCTUnwrap(cache.updateContext()))
        do {
            fixture.fault.withLock { $0 = .writeLedger }
            defer { fixture.fault.withLock { $0 = nil } }
            try await cache.apply(domestic3, using: XCTUnwrap(cache.updateContext()))
            XCTFail("Expected the domestic v3 ledger write to fail")
        } catch let error as CocoaError {
            XCTAssertEqual(error.code, .fileWriteUnknown)
        }

        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.highWater, v2.receipt)
        XCTAssertTrue(cold.view.overseas.remotelyPaused)
        XCTAssertFalse(cold.downloadAdmission()(v2.receipt))
        XCTAssertTrue(cold.downloadAdmission()(v3.receipt))
        try cold.acceptRemotePolicy(signedOverseasPause(version: 2, paused: false, now: now, key: key))
        XCTAssertEqual(cold.runtimeView().overseas.match(retained), .indeterminate)
        XCTAssertNil(cold.overseasPreview)
        do {
            try await cold.apply(v2, using: XCTUnwrap(cold.updateContext()))
            XCTFail("Expected the journal to reject a complete v2 replay")
        } catch AccessGeoSiteAdmission.Failure.rollback {}
        try await cold.apply(v3, using: XCTUnwrap(cold.updateContext()))

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.highWater, v3.receipt)
        XCTAssertEqual(reopened.runtimeView().overseas.match(retained), .managed)
        XCTAssertEqual(reopened.runtimeView().overseas.match(retired), .original)
        XCTAssertEqual(reopened.runtimeView().overseas.match(added), .original)
        let expansion = try await reopened.overseasConfirmation(for: all)
        XCTAssertEqual(expansion.newRules.map(\.value), ["added.example.net"])
    }

    private func signedOverseasPause(version: Int, paused: Bool, now: Date, key: Curve25519.Signing.PrivateKey) throws
        -> AccessGeoSiteRemotePolicy {
        let payload = try JSONSerialization.data(withJSONObject: [
            "schema": 1, "version": version, "issuedAt": now.timeIntervalSince1970,
            "expiresAt": now.addingTimeInterval(3_600).timeIntervalSince1970,
            "overseasPaused": paused, "blockedTags": []
        ])
        let envelope = try JSONSerialization.data(withJSONObject: [
            "payload": payload.base64EncodedString(), "signature": key.signature(for: payload).base64EncodedString()
        ])
        return try AccessGeoSiteRemotePolicy.verify(envelope, key: key.publicKey, now: now)
    }

    func testManualDomesticUpdateHoldsSavedOverseasRulesUntilFullAdmission() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let automatic = Cache.Selection(mode: .smart, categories: [], region: .mainland, automaticScope: .all)
        await cache.restore(migrating: automatic)
        try cache.requestOverseasPreview()
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        let retired = try XCTUnwrap(URL(string: "https://retired.example.net/"))
        let retained = try XCTUnwrap(URL(string: "https://google.com/"))
        let added = try XCTUnwrap(URL(string: "https://added.example.net/"))
        let first = try Self.overseas(1, positive: ["google.com", "retired.example.net"], excluding: [])
        try await cache.apply(first, using: XCTUnwrap(cache.updateContext()))
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        XCTAssertEqual(cache.runtimeView().overseasRoute(retired, automaticRegion: nil).match, .managed)

        var manual = automatic
        manual.mode = .manual
        try cache.setSelection(manual)
        XCTAssertNil(cache.updateContext())
        XCTAssertFalse(cache.wantsOverseasRules)
        XCTAssertFalse(cache.view.overseas.remotelyPaused)

        let full = try Self.overseas(2, positive: ["google.com", "added.example.net"], excluding: [])
        let source = try XCTUnwrap(full.overseasSource)
        let domestic = try AccessGeoSiteAdmission.admit(receipt: full.receipt, database: source.database,
                                                        checksum: source.checksum, now: fixture.clock.wall)
        try await cache.apply(domestic, using: XCTUnwrap(cache.ruleUpdateNowContext()),
                              refreshed: .init(etag: "\"domestic\"", checkedAt: fixture.clock.wall))
        XCTAssertEqual(cache.highWater, full.receipt)
        XCTAssertEqual(cache.view.overseas.activeTag, first.receipt.tag)
        XCTAssertEqual(cache.view.overseas.selection, all)
        try cache.setSelection(automatic)
        XCTAssertEqual(cache.runtimeView().overseasRoute(retired, automaticRegion: nil).match, .indeterminate)
        XCTAssertEqual(cache.runtimeView().overseasRoute(retained, automaticRegion: nil).match, .indeterminate)
        XCTAssertNil(cache.refreshState.nextAttempt)

        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.runtimeView().overseasRoute(retired, automaticRegion: nil).match, .indeterminate)
        XCTAssertNil(cold.overseasPreview)
        let validator = await cold.conditionalReceipt(using: try XCTUnwrap(cold.updateContext()))
        XCTAssertNil(validator)

        try await cold.apply(full, using: XCTUnwrap(cold.updateContext()))
        XCTAssertEqual(cold.runtimeView().overseasRoute(retired, automaticRegion: nil).match, .original)
        XCTAssertEqual(cold.runtimeView().overseasRoute(retained, automaticRegion: nil).match, .managed)
        XCTAssertEqual(cold.runtimeView().overseasRoute(added, automaticRegion: nil).match, .original)
        XCTAssertTrue(cold.ruleUpdateAwaitsConfirmation)
    }

    func testSameReleaseCategoryExpansionRequiresNewConsentAfterRestore() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: AccessGeoSiteCatalogue.bundled.publishedAt))
        fixture.clock.setWall(published.addingTimeInterval(3600))
        let cache = fixture.cache(useProductBaseline: true)
        await cache.restore()
        let selection = AccessOverseasSelection(enabled: true, categories: [.development])
        try await cache.confirmOverseas(cache.overseasConfirmation(for: selection)) { true }

        // Reproduce the previous app's sealed development policy against the same DAT receipt.
        let additions: Set<String> = ["avatars.githubusercontent.com", "github.githubassets.com"]
        let ledgerBytes = try XCTUnwrap(fixture.storage.readLedger())
        var ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: ledgerBytes) as? [String: Any])
        var reference = try XCTUnwrap(ledger["overseasActive"] as? [String: Any])
        let digest = try XCTUnwrap(reference["digest"] as? String)
        let length = try XCTUnwrap(reference["length"] as? Int)
        let bytes = try fixture.storage.readOverseas(digest: digest, length: length, raw: false)
        var blob = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        let rules = try XCTUnwrap(blob["rules"] as? [[String: Any]])
        let prior = rules.filter { !additions.contains($0["value"] as? String ?? "") }
        XCTAssertEqual(rules.count - prior.count, additions.count)
        blob["rules"] = prior
        let previous = try JSONSerialization.data(withJSONObject: blob, options: .sortedKeys)
        let previousDigest = AccessGeoSiteAdmission.sha256(previous)
        try fixture.storage.storeOverseas(previous, digest: previousDigest, raw: false)
        reference["length"] = previous.count
        reference["digest"] = previousDigest
        ledger["overseasActive"] = reference
        try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: ledger))

        let restored = fixture.cache(useProductBaseline: true)
        await restored.restore()
        XCTAssertEqual(restored.runtimeView().overseas.match(URL(string: "https://github.com")!), .managed)
        let urls = try additions.map { try XCTUnwrap(URL(string: "https://\($0)")) }
        for url in urls { XCTAssertEqual(restored.runtimeView().overseas.match(url), .original) }
        let confirmation = try await restored.overseasConfirmation(for: selection)
        XCTAssertEqual(Set(confirmation.newRules.map(\.value)), additions)
        try await restored.confirmOverseas(confirmation) { true }
        for url in urls { XCTAssertEqual(restored.runtimeView().overseas.match(url), .managed) }
    }

    func testUpgradeImmediatelyNarrowsApprovalFromAnOlderBundle() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: AccessGeoSiteCatalogue.bundled.publishedAt))
        let previousInstall = published.addingTimeInterval(-2 * 86_400)
        fixture.clock.setWall(previousInstall)
        let old = fixture.cache()
        await old.restore(migrating: smartAll)
        try old.requestOverseasPreview()
        let retired = URL(string: "https://www.aegis-retired-test-domain.com")!
        let retained = URL(string: "https://www.google.com")!
        let previous = try Self.overseas(1, positive: ["google.com", "aegis-retired-test-domain.com"],
                                         excluding: [], now: previousInstall, domestic: Vector.selectedProjection)
        try await old.apply(previous, using: XCTUnwrap(old.updateContext()))
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        try await old.confirmOverseas(old.overseasConfirmation(for: selection)) { true }
        XCTAssertEqual(old.runtimeView().overseas.match(retired), .managed)
        let record = try XCTUnwrap(fixture.storage.readLedger())
        var ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: record) as? [String: Any])
        ledger["overseasApprovedFromBundle"] = true
        try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: ledger))

        fixture.clock.setWall(published)
        XCTAssertLessThan(fixture.clock.wall, previous.expiresAt)
        fixture.fault.withLock { $0 = .afterFileSync }
        let duringFailure = fixture.cache(useProductBaseline: true)
        await duringFailure.restore()
        XCTAssertEqual(duringFailure.status, .ready)
        XCTAssertEqual(duringFailure.match(debian), .managed)
        XCTAssertNotEqual(duringFailure.runtimeView().overseas.match(retired), .managed)
        fixture.fault.withLock { $0 = nil }

        let resources = try XCTUnwrap(Bundle.main.resourceURL)
        let downloaded = try AccessGeoSiteAdmission.admitBundled(resources: resources)
        try duringFailure.setSelection(.init(mode: .manual, categories: [], automaticScope: .all))
        let domesticContext = try XCTUnwrap(duringFailure.ruleUpdateNowContext())
        XCTAssertNil(try duringFailure.beginOverseasRefresh(using: domesticContext))
        let assets = try XCTUnwrap(downloaded.overseasSource)
        let domestic = try AccessGeoSiteAdmission.admit(receipt: downloaded.receipt, database: assets.database,
                                                        checksum: assets.checksum, now: fixture.clock.wall)
        try await duringFailure.apply(domestic, using: domesticContext)
        XCTAssertEqual(duringFailure.highWater, downloaded.receipt)
        XCTAssertEqual(duringFailure.runtimeView().overseas.match(retained), .indeterminate)

        try duringFailure.setSelection(smartAll)
        let context = try XCTUnwrap(duringFailure.updateContext())
        let flight = try duringFailure.beginOverseasRefresh(using: context)
        do {
            defer { duringFailure.endOverseasRefresh(flight) }
            try await duringFailure.apply(downloaded, using: context)
        }
        XCTAssertEqual(duringFailure.runtimeView().overseas.match(retained), .managed)
        XCTAssertEqual(duringFailure.runtimeView().overseas.match(retired), .original)

        for _ in 0..<2 {
            let reopened = fixture.cache(useProductBaseline: true)
            await reopened.restore()
            XCTAssertEqual(reopened.runtimeView().overseas.match(retired), .original)
            XCTAssertEqual(reopened.runtimeView().overseas.match(retained), .managed)
            XCTAssertTrue(reopened.runtimeView().overseas.usingBundledRules)
            XCTAssertEqual(reopened.highWater?.tag, AccessGeoSiteCatalogue.bundled.tag)
        }
    }

    func testNewerBundleCanBeApprovedOfflineAfterOlderUnapprovedPreviewExpires() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let old = fixture.cache()
        await old.restore()
        try old.requestOverseasPreview()
        let previous = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await old.apply(previous, using: XCTUnwrap(old.updateContext()))
        XCTAssertEqual(old.overseasPreview?.release, previous.receipt.tag)
        fixture.clock.advance(by: 8 * 86_400)

        let upgraded = fixture.cache(useProductBaseline: true)
        await upgraded.restore()
        XCTAssertEqual(upgraded.overseasPreview?.release, AccessGeoSiteCatalogue.bundled.tag)
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        let confirmation = try await upgraded.overseasConfirmation(for: selection)
        XCTAssertTrue(confirmation.bundled)
        try await upgraded.confirmOverseas(confirmation) { true }
        XCTAssertEqual(upgraded.runtimeView().overseas.match(URL(string: "https://www.google.com")!), .managed)
    }

    func testConfirmingNewOverseasBundleDiscardsOlderDomesticProposal() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: AccessGeoSiteCatalogue.bundled.publishedAt))
        fixture.clock.setWall(published.addingTimeInterval(-2 * 86_400))
        let old = fixture.cache()
        await old.restore(migrating: smartAll)
        let database = combined(debian: bundled(.debian),
            douban: bundled(.douban) + [Vector.rule(2, "new-coverage.example.com")], meituan: bundled(.meituan))
        let domestic = try Self.candidate(1, database: database, now: fixture.clock.wall)
        try await old.apply(domestic, using: XCTUnwrap(old.updateContext()))
        XCTAssertEqual(old.proposal(for: .douban)?.version, domestic.receipt.tag)

        fixture.clock.setWall(published)
        let upgraded = fixture.cache(useProductBaseline: true)
        await upgraded.restore()
        XCTAssertEqual(upgraded.proposal(for: .douban)?.version, domestic.receipt.tag)
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        let confirmation = try await upgraded.overseasConfirmation(for: selection)
        XCTAssertTrue(confirmation.bundled)
        try await upgraded.confirmOverseas(confirmation) { true }
        XCTAssertEqual(upgraded.highWater?.tag, AccessGeoSiteCatalogue.bundled.tag)
        XCTAssertNil(upgraded.proposal(for: .douban))
        XCTAssertNil(upgraded.stagedFileSHA256)
        XCTAssertEqual(upgraded.match(douban), .managed)
        XCTAssertEqual(upgraded.match(added), .original)

        let reopened = fixture.cache(useProductBaseline: true)
        await reopened.restore()
        XCTAssertNil(reopened.proposal(for: .douban))
        XCTAssertNil(reopened.stagedFileSHA256)
        XCTAssertEqual(reopened.match(douban), .managed)
        XCTAssertEqual(reopened.match(added), .original)
    }

    func testAdoptingNewOverseasBundleDiscardsOlderDomesticProposal() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: AccessGeoSiteCatalogue.bundled.publishedAt))
        fixture.clock.setWall(published.addingTimeInterval(-2 * 86_400))
        let old = fixture.cache()
        await old.restore(migrating: smartAll)
        try old.requestOverseasPreview()
        let baseline = combined(debian: bundled(.debian), douban: bundled(.douban), meituan: bundled(.meituan))
        let overseas = try Self.overseas(1, positive: ["google.com"], excluding: [],
                                         now: fixture.clock.wall, domestic: baseline)
        try await old.apply(overseas, using: XCTUnwrap(old.updateContext()))
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        try await old.confirmOverseas(old.overseasConfirmation(for: selection)) { true }
        try old.disableOverseas()

        fixture.clock.advance(by: 3_600)
        let database = combined(debian: bundled(.debian),
            douban: bundled(.douban) + [Vector.rule(2, "new-coverage.example.com")], meituan: bundled(.meituan))
        let domestic = try Self.candidate(2, database: database, now: fixture.clock.wall)
        try await old.apply(domestic, using: XCTUnwrap(old.updateContext()))
        XCTAssertEqual(old.proposal(for: .douban)?.version, domestic.receipt.tag)
        // The previous app supplied its own bundled receipt.
        let record = try XCTUnwrap(fixture.storage.readLedger())
        var ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: record) as? [String: Any])
        ledger["overseasApprovedFromBundle"] = true
        try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: ledger))

        fixture.clock.setWall(published)
        for _ in 0..<2 {
            let upgraded = fixture.cache(useProductBaseline: true)
            await upgraded.restore()
            XCTAssertEqual(upgraded.highWater?.tag, AccessGeoSiteCatalogue.bundled.tag)
            XCTAssertNil(upgraded.proposal(for: .douban))
            XCTAssertNil(upgraded.stagedFileSHA256)
            XCTAssertEqual(upgraded.match(douban), .managed)
            XCTAssertEqual(upgraded.match(added), .original)
        }
    }

    func testBundledOverseasApprovalAndUpgradeCannotAttestDomesticApplication() async throws {
        let downloaded = try AccessGeoSiteAdmission.admitBundled(resources: XCTUnwrap(Bundle.main.resourceURL))
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: downloaded.receipt.publishedAt))
        let choice = AccessOverseasSelection(enabled: true, mode: .all)

        for adoptExistingApproval in [false, true] {
            let fixture = Fixture()
            defer { fixture.clean() }
            fixture.clock.setWall(published.addingTimeInterval(-2 * 86_400))
            let previous = fixture.cache()
            await previous.restore(migrating: smartAll)
            let database = combined(debian: bundled(.debian), douban: bundled(.douban), meituan: [])
            let domestic = try Self.candidate(1, database: database, now: fixture.clock.wall)
            if adoptExistingApproval {
                try previous.requestOverseasPreview()
                let old = try Self.overseas(1, positive: ["google.com"], excluding: [],
                                            now: fixture.clock.wall, domestic: database)
                try await previous.apply(old, using: XCTUnwrap(previous.updateContext()))
                try await previous.confirmOverseas(previous.overseasConfirmation(for: choice)) { true }
                let bytes = try XCTUnwrap(fixture.storage.readLedger())
                var ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
                ledger["overseasApprovedFromBundle"] = true
                try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: ledger))
            } else {
                try await previous.apply(domestic, using: XCTUnwrap(previous.updateContext()))
            }

            fixture.clock.setWall(published)
            let cache = fixture.cache(useProductBaseline: true)
            await cache.restore()
            if !adoptExistingApproval {
                try await cache.confirmOverseas(cache.overseasConfirmation(for: choice)) { true }
            }
            XCTAssertEqual(cache.highWater, downloaded.receipt)
            guard case .available(_, let active) = cache.view.groups[.douban] else {
                return XCTFail("The overseas bundle should not replace the prior domestic application")
            }
            XCTAssertLessThan(try XCTUnwrap(active?.release.tag), downloaded.receipt.tag)

            let context = try XCTUnwrap(cache.ruleUpdateNowContext())
            let withoutETag = await cache.verifiedRefreshReceipt(using: context, includeOverseas: false, explicit: true)
            XCTAssertNil(withoutETag)
            try cache.setRefreshState(.init(etag: "\"bundle\""), using: context)
            let withETag = await cache.conditionalReceipt(using: try XCTUnwrap(cache.updateContext()))
            let domesticOnly = await cache.verifiedRefreshReceipt(using: context, includeOverseas: false, explicit: true)
            XCTAssertNil(withETag)
            XCTAssertNil(domesticOnly)
            try cache.setSelection(.init(mode: .manual, categories: []))
            let emptyContext = try XCTUnwrap(cache.ruleUpdateNowContext())
            let empty = await cache.verifiedRefreshReceipt(using: emptyContext, includeOverseas: false, explicit: true)
            XCTAssertNil(empty)

            try await cache.apply(downloaded, using: emptyContext, refreshed: .init(etag: "\"bundle\""))
            let reopened = fixture.cache(useProductBaseline: true)
            await reopened.restore()
            let proof = await reopened.verifiedRefreshReceipt(using: try XCTUnwrap(reopened.ruleUpdateNowContext()),
                                                             includeOverseas: false, explicit: true)
            XCTAssertEqual(proof?.receipt, downloaded.receipt)
            XCTAssertEqual(proof?.etag, "\"bundle\"")
            guard case .available(_, let updated) = reopened.view.groups[.douban] else {
                return XCTFail("Full admission should update the domestic snapshot")
            }
            XCTAssertEqual(updated?.release, downloaded.receipt)
        }
    }

    func testDomesticReceiptRequiresCompletePersistentApplicationWithStagedOffers() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .manual, categories: []))
        let data = combined(debian: bundled(.debian),
                            douban: bundled(.douban) + [Vector.rule(2, "added.example.net")], meituan: [])
        let release = try Self.candidate(1, database: data)
        let refreshed = Cache.RefreshState(etag: "\"domestic\"")
        try await cache.apply(release, using: XCTUnwrap(cache.ruleUpdateNowContext()), refreshed: refreshed)
        let emptyProof = await cache.verifiedRefreshReceipt(using: try XCTUnwrap(cache.ruleUpdateNowContext()),
                                                            includeOverseas: false, explicit: true)
        XCTAssertEqual(emptyProof?.receipt, release.receipt)

        try cache.setSelection(.init(mode: .smart, categories: [.douban]))
        XCTAssertNotNil(cache.proposal(for: .douban))
        let selectedProof = await cache.conditionalReceipt(using: try XCTUnwrap(cache.updateContext()))
        XCTAssertEqual(selectedProof?.receipt, release.receipt)

        let bytes = try XCTUnwrap(fixture.storage.readLedger())
        var ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        ledger["domesticApplication"] = nil
        try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: ledger))
        let legacy = fixture.cache()
        await legacy.restore()
        XCTAssertNotNil(legacy.proposal(for: .douban))
        let unproven = await legacy.conditionalReceipt(using: try XCTUnwrap(legacy.updateContext()))
        XCTAssertNil(unproven)
        try await legacy.apply(release, using: XCTUnwrap(legacy.updateContext()), refreshed: refreshed)
        let proven = await legacy.conditionalReceipt(using: try XCTUnwrap(legacy.updateContext()))
        XCTAssertEqual(proven?.receipt, release.receipt)

        for (kind, digest) in [(AccessGeoSiteStorage.BlobKind.staged, legacy.stagedFileSHA256),
                               (.active, legacy.activeFileSHA256)] {
            try FileManager.default.removeItem(at: fixture.storage.blobURL(kind, try XCTUnwrap(digest)))
            let damaged = fixture.cache()
            await damaged.restore()
            let proof = await damaged.verifiedRefreshReceipt(using: try XCTUnwrap(damaged.ruleUpdateNowContext()),
                                                             includeOverseas: false, explicit: true)
            XCTAssertNil(proof)
            try await damaged.apply(release, using: XCTUnwrap(damaged.ruleUpdateNowContext()), refreshed: refreshed)
            let repaired = await damaged.conditionalReceipt(using: try XCTUnwrap(damaged.updateContext()))
            XCTAssertEqual(repaired?.receipt, release.receipt)
        }
    }

    func testAgedBundledOverseasApprovalStaysRoutedWhileApplyingUnchangedRules() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: AccessGeoSiteCatalogue.bundled.publishedAt))
        fixture.clock.setWall(published.addingTimeInterval(30 * 86_400))
        let cache = fixture.cache(useProductBaseline: true)
        await cache.restore()
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: selection)) { true }
        let retained = URL(string: "https://www.google.com")!
        XCTAssertEqual(cache.runtimeView().overseas.match(retained), .managed)
        var emittedViews = 0
        cache.onChange = { view in
            emittedViews += 1
            XCTAssertEqual(view.overseas.match(retained), .managed)
        }

        let successor = try Self.overseas(1, positive: ["google.com"], excluding: [], now: fixture.clock.wall)
        try await cache.apply(successor, using: XCTUnwrap(cache.updateContext()))
        XCTAssertGreaterThan(emittedViews, 0)
        XCTAssertEqual(cache.runtimeView().overseas.match(retained), .managed)
    }

    func testDownloadedRulesMatchingBundleKeepTheirOnlineDeadline() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let resourceURL = try XCTUnwrap(Bundle.main.resourceURL)
        let downloaded = try AccessGeoSiteAdmission.admitBundled(resources: resourceURL)
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: downloaded.receipt.publishedAt))
        let checked = published.addingTimeInterval(2 * 86_400)
        fixture.clock.setWall(checked)
        let cache = fixture.cache(useProductBaseline: true)
        await cache.restore()
        try cache.setRefreshInterval(days: 7)
        try cache.requestOverseasPreview()
        try await cache.apply(downloaded, using: XCTUnwrap(cache.updateContext()),
                              refreshed: .init(checkedAt: checked))
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        let confirmation = try await cache.overseasConfirmation(for: selection)
        XCTAssertFalse(confirmation.bundled)
        try await cache.confirmOverseas(confirmation) { true }
        XCTAssertFalse(cache.runtimeView().overseas.usingBundledRules)
        XCTAssertEqual(cache.refreshState.nextAttempt, downloaded.expiresAt.addingTimeInterval(-86_400))
    }

    func testExactBundleDownloadDoesNotReplaceItsApprovalSource() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let resources = try XCTUnwrap(Bundle.main.resourceURL)
        let downloaded = try AccessGeoSiteAdmission.admitBundled(resources: resources)
        let published = try XCTUnwrap(ISO8601DateFormatter().date(from: downloaded.receipt.publishedAt))
        fixture.clock.setWall(published.addingTimeInterval(86_400))
        let cache = fixture.cache(useProductBaseline: true)
        await cache.restore()
        let selection = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: selection)) { true }
        XCTAssertTrue(cache.runtimeView().overseas.usingBundledRules)
        try await cache.apply(downloaded, using: XCTUnwrap(cache.updateContext()))
        XCTAssertTrue(cache.runtimeView().overseas.usingBundledRules)
        let cold = fixture.cache(useProductBaseline: true)
        await cold.restore()
        XCTAssertTrue(cold.runtimeView().overseas.usingBundledRules)
    }

    func testExpiryRetainsOnlyApprovedIntersectionWithOfflineRules() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        let candidate = try Self.candidate(1, database: combined(
            debian: [Vector.rule(3, "debian.org")], douban: bundled(.douban), meituan: []))
        try await cache.apply(candidate, using: XCTUnwrap(cache.updateContext()))
        fixture.clock.advance(by: 8 * 86_400)
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.match(URL(string: "https://debian.org")!), .managed)
        XCTAssertEqual(cold.match(debian), .original)
        XCTAssertEqual(cold.match(URL(string: "https://dotdeb.org")!), .original)
        XCTAssertEqual(cold.match(URL(string: "https://meituan.com")!), .original)
    }

    func testRejectedOverseasRulesPublishDomesticUpdateAndSuppressConditionalRefresh() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        cache.cancelOverseasPreview()
        XCTAssertFalse(cache.wantsOverseasRules)
        XCTAssertNotNil(cache.updateContext())
        try cache.requestOverseasPreview()
        let initial = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(initial, using: XCTUnwrap(cache.updateContext()))
        let selection = AccessOverseasSelection(enabled: true, categories: [.ai])
        try await cache.confirmOverseas(cache.overseasConfirmation(for: selection)) { true }
        let gemini = URL(string: "https://gemini.google.com")!
        XCTAssertEqual(cache.runtimeView().overseas.match(gemini), .managed)

        fixture.fault.withLock { $0 = .writeLedger }
        XCTAssertThrowsError(try cache.disableOverseas())
        fixture.fault.withLock { $0 = nil }
        let held = fixture.cache()
        await held.restore()
        XCTAssertEqual(held.runtimeView().overseas.match(gemini), .indeterminate)
        XCTAssertEqual(held.view.overseas.activeTag, initial.receipt.tag)

        let database = Vector.group("DEBIAN", rules: [Vector.rule(3, "debian.org")])
        let receipt = try Self.candidate(2, database: database).receipt
        let checksum = try Vector.release(database).checksum
        let candidate = try AccessGeoSiteAdmission.admit(receipt: receipt, database: database, checksum: checksum,
            now: Vector.now, includeOverseas: true, allowDomesticFallback: true)
        XCTAssertTrue(candidate.overseasRejected)
        try await held.apply(candidate, using: XCTUnwrap(held.updateContext()), refreshed: .init(etag: "\"domestic\""))
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.highWater, receipt)
        let domestic = try XCTUnwrap(cold.proposal(for: .debian))
        try await cold.confirm(domestic)
        XCTAssertEqual(cold.match(URL(string: "https://debian.org")!), .managed)
        XCTAssertTrue(cold.view.overseas.refreshFailed)
        XCTAssertNil(cold.view.overseas.activeTag)
        XCTAssertNil(cold.overseasPreview)
        XCTAssertNotEqual(cold.runtimeView().overseas.match(gemini), .managed)
        let conditional = try await cold.conditionalReceipt(using: XCTUnwrap(cold.updateContext()))
        XCTAssertNil(conditional)
    }

    func testFreshOfflineBaselineHasNoCalendarExpiryAndEmptySelectionSurvives() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        fixture.clock.advance(by: 40 * 365 * 86_400)
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        XCTAssertEqual(cache.status, .ready)
        XCTAssertEqual(cache.match(debian), .managed)
        XCTAssertEqual(cache.match(douban), .managed)
        XCTAssertEqual(cache.match(outside), .original)
        let empty = Cache.Selection(mode: .smart, categories: [])
        try cache.setSelection(empty)
        let reopened = fixture.cache()
        await reopened.restore(migrating: smartAll)
        XCTAssertEqual(reopened.selection, empty)
        XCTAssertEqual(reopened.match(debian), .original)
        XCTAssertNil(reopened.updateContext())
        XCTAssertNil(reopened.highWater)
    }

    func testNarrowingAndWithdrawalCommitWhileWideningWaitsForCurrentConsent() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let first = fixture.cache()
        await first.restore(migrating: smartAll)
        let v1 = try Self.candidate(1, database: Vector.selectedProjection)
        try await first.apply(v1, using: XCTUnwrap(first.updateContext()))
        XCTAssertEqual(first.match(URL(string: "https://dotdeb.org/")!), .managed)
        let v2 = try Self.candidate(2, database: combined(
            debian: [Vector.rule(3, "debian.org")],
            douban: bundled(.douban) + [Vector.rule(2, "new-coverage.example.com")],
            meituan: []))
        try await first.apply(v2, using: XCTUnwrap(first.updateContext()))
        XCTAssertEqual(first.highWater, v2.receipt)
        XCTAssertNotNil(first.activeFileSHA256)
        XCTAssertNotNil(first.stagedFileSHA256)
        XCTAssertEqual(first.match(debian), .original)
        XCTAssertEqual(first.match(URL(string: "https://debian.org/")!), .managed)
        XCTAssertEqual(first.match(douban), .managed)
        XCTAssertEqual(first.match(added), .original)
        XCTAssertEqual(first.match(URL(string: "https://www.meituan.com/")!), .original)
        let oldProposal = try XCTUnwrap(first.proposal(for: .douban))
        XCTAssertEqual(oldProposal.addedRules.map(\.host), ["new-coverage.example.com"])

        let restored = fixture.cache()
        await restored.restore(migrating: Cache.Selection())
        XCTAssertEqual(restored.selection, smartAll)
        XCTAssertEqual(restored.highWater, v2.receipt)
        XCTAssertEqual(restored.match(douban), .managed)
        XCTAssertEqual(restored.match(added), .original)
        XCTAssertEqual(restored.match(URL(string: "https://www.meituan.com/")!), .original)
        await expectFailure { try await restored.confirm(oldProposal) }
        let proposal = try XCTUnwrap(restored.proposal(for: .douban))
        try await restored.confirm(proposal)
        XCTAssertEqual(restored.match(added), .managed)
        XCTAssertNil(restored.stagedFileSHA256)
        await expectFailure { try await restored.apply(v1, using: XCTUnwrap(restored.updateContext())) }

        let v3 = try Self.candidate(3, database: Vector.selectedProjection)
        try await restored.apply(v3, using: XCTUnwrap(restored.updateContext()))
        XCTAssertNotNil(restored.proposal(for: .meituan), "A withdrawn group needs new approval")
        XCTAssertEqual(restored.match(URL(string: "https://www.meituan.com/")!), .original)
        XCTAssertNotNil(restored.proposal(for: .debian), "Full to domain expands coverage")
    }

    func testNewSelectionAndCandidateInvalidateConsentAndInFlightPublication() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        let more = try Self.candidate(1, database: combined(debian: bundled(.debian),
            douban: bundled(.douban) + [Vector.rule(2, "new-coverage.example.com")], meituan: bundled(.meituan)))
        try await cache.apply(more, using: XCTUnwrap(cache.updateContext()))
        let oldContext = try XCTUnwrap(cache.updateContext())
        let proposal = try XCTUnwrap(cache.proposal(for: .douban))
        try cache.setSelection(Cache.Selection(mode: .manual, categories: smartAll.categories))
        XCTAssertEqual(cache.match(douban), .original)
        XCTAssertNil(cache.updateContext())
        await expectFailure { try await cache.confirm(proposal) }
        try cache.setSelection(smartAll)
        let next = try Self.candidate(2, database: Vector.selectedProjection)
        await expectFailure { try await cache.apply(next, using: oldContext) }
        try await cache.apply(next, using: XCTUnwrap(cache.updateContext()))
        await expectFailure { try await cache.confirm(proposal) }
        XCTAssertEqual(cache.match(added), .original)
    }

    func testColdRestoreNeverWalksOldFilesAndVerifiedSameTagCanRepairItsBytes() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try await cache.apply(Self.candidate(1, database: Vector.selectedProjection), using: XCTUnwrap(cache.updateContext()))
        let oldHash = try XCTUnwrap(cache.activeFileSHA256)
        let old = try Data(contentsOf: fixture.storage.blobURL(.active, oldHash))
        let approved = try Self.candidate(2, database: combined(debian: [Vector.rule(3, "debian.org")],
            douban: bundled(.douban), meituan: bundled(.meituan)))
        try await cache.apply(approved, using: XCTUnwrap(cache.updateContext()))
        let authoritative = fixture.storage.blobURL(.active, try XCTUnwrap(cache.activeFileSHA256))
        try old.write(to: fixture.storage.blobURL(.active, oldHash))
        try old.write(to: authoritative)
        let wrong = fixture.cache()
        await wrong.restore()
        XCTAssertEqual(wrong.highWater, approved.receipt)
        XCTAssertEqual(wrong.match(debian), .indeterminate)
        XCTAssertEqual(wrong.match(outside), .indeterminate)
        try FileManager.default.removeItem(at: authoritative)
        let missing = fixture.cache()
        await missing.restore()
        XCTAssertEqual(missing.match(debian), .indeterminate)
        try await missing.apply(approved, using: XCTUnwrap(missing.updateContext()))
        XCTAssertEqual(missing.match(debian), .original)
        XCTAssertEqual(missing.match(URL(string: "https://debian.org/")!), .managed)
    }

    func testKeychainReadFailureAndInstallationMarkerNeverReinitialize() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let first = fixture.cache()
        await first.restore(migrating: smartAll)
        try first.setSelection(Cache.Selection(mode: .smart, categories: []))
        fixture.fault.withLock { $0 = .readLedger }
        let locked = fixture.cache()
        await locked.restore(migrating: smartAll)
        XCTAssertEqual(locked.status, .unavailable)
        XCTAssertEqual(locked.match(debian), .indeterminate)
        fixture.fault.withLock { $0 = nil }
        let restored = fixture.cache()
        await restored.restore(migrating: smartAll)
        XCTAssertEqual(restored.selection?.categories, [])
        XCTAssertEqual(SecItemDelete(fixture.keychainQuery as CFDictionary), errSecSuccess)
        let missing = fixture.cache()
        await missing.restore(migrating: smartAll)
        XCTAssertEqual(missing.status, .unavailable)
        XCTAssertNil(missing.selection)
        XCTAssertEqual(missing.match(debian), .indeterminate)
    }

    func testAtomicWriteFailpointsKeepAuthoritativeOldCommitAndBlockUnsavedSelection() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let first = fixture.cache()
        await first.restore(migrating: smartAll)
        let v1 = try Self.candidate(1, database: Vector.selectedProjection)
        try await first.apply(v1, using: XCTUnwrap(first.updateContext()))
        let v2 = try Self.candidate(2, database: combined(debian: [], douban: bundled(.douban), meituan: bundled(.meituan)))
        for failure in [AccessGeoSiteStorage.Step.afterFileSync, .afterRename, .afterDirectorySync, .writeLedger] {
            let context = try XCTUnwrap(first.updateContext())
            fixture.fault.withLock { $0 = failure }
            await expectFailure { try await first.apply(v2, using: context) }
            fixture.fault.withLock { $0 = nil }
            let recovered = fixture.cache()
            await recovered.restore()
            XCTAssertEqual(recovered.highWater, v1.receipt)
            XCTAssertEqual(recovered.match(debian), .managed)
        }
        fixture.fault.withLock { $0 = .writeLedger }
        XCTAssertThrowsError(try first.setSelection(.init(mode: .manual, categories: [])))
        XCTAssertEqual(first.status, .unsaved)
        XCTAssertEqual(first.match(debian), .indeterminate)
        XCTAssertNil(first.updateContext())
    }

    func testExpiryAndClockRollbackPersistWithApprovedOfflineBaseline() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let first = fixture.cache()
        await first.restore(migrating: smartAll)
        let official = try Self.candidate(1, database: Vector.selectedProjection)
        try await first.apply(official, using: XCTUnwrap(first.updateContext()))
        let state = Cache.RefreshState(failureCount: 2, nextAttempt: Vector.now.addingTimeInterval(300))
        try first.setRefreshState(state, using: XCTUnwrap(first.updateContext()))
        fixture.clock.setWall(Vector.now.addingTimeInterval(-301))
        XCTAssertEqual(first.match(debian), .indeterminate)
        XCTAssertNil(first.updateContext())
        fixture.clock.setWall(Vector.now)
        fixture.clock.advance(by: 7 * 86_400 + 1)
        XCTAssertEqual(first.match(debian), .managed)
        try first.checkpointClock()
        fixture.clock.setWall(Vector.now)
        let reboot = fixture.cache()
        await reboot.restore()
        XCTAssertEqual(reboot.refreshState, state)
        XCTAssertEqual(reboot.highWater, official.receipt)
        XCTAssertEqual(reboot.status, .clockRollback)
        XCTAssertEqual(reboot.match(debian), .indeterminate)
        fixture.clock.setWall(Vector.now.addingTimeInterval(7 * 86_400 + 2))
        try reboot.checkpointClock()
        XCTAssertEqual(reboot.match(debian), .managed)
        XCTAssertEqual(reboot.match(outside), .original)
    }

    func testUnavailableClockCheckpointCanRecoverWithoutReinitializingLedger() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        let receipt = try Self.candidate(1, database: Vector.selectedProjection)
        try await cache.apply(receipt, using: XCTUnwrap(cache.updateContext()))
        fixture.clock.advance(by: 60)
        fixture.fault.withLock { $0 = .writeLedger }
        XCTAssertThrowsError(try cache.checkpointClock())
        XCTAssertEqual(cache.status, .unavailable)
        XCTAssertEqual(cache.match(debian), .indeterminate)
        fixture.fault.withLock { $0 = nil }
        try cache.checkpointClock()
        XCTAssertEqual(cache.status, .ready)
        XCTAssertEqual(cache.highWater, receipt.receipt)
        XCTAssertEqual(cache.selection, smartAll)
        XCTAssertEqual(cache.match(debian), .managed)
    }

    func testDeltaOver32RemainsStagedWithoutAnApprovalToken() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        let extensionRules = (1...33).map { Vector.rule(2, "site\($0).example.net") }
        let newer = try Self.candidate(1, database: combined(debian: bundled(.debian),
            douban: bundled(.douban) + extensionRules, meituan: bundled(.meituan)))
        try await cache.apply(newer, using: XCTUnwrap(cache.updateContext()))
        XCTAssertEqual(cache.highWater, newer.receipt)
        XCTAssertNotNil(cache.stagedFileSHA256)
        XCTAssertNil(cache.proposal(for: .douban))
        XCTAssertEqual(cache.match(douban), .managed)
        XCTAssertEqual(cache.match(URL(string: "https://site1.example.net/")!), .original)
    }

    func testCancelledFileWorkAndInterveningModeChangeCannotPublish() async throws {
        let gate = WriteGate()
        let fixture = Fixture(onStep: gate.wait)
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        let initial = try Self.candidate(1, database: Vector.selectedProjection)
        try await cache.apply(initial, using: XCTUnwrap(cache.updateContext()))
        let next = try Self.candidate(2, database: combined(debian: [], douban: bundled(.douban), meituan: bundled(.meituan)))
        let context = try XCTUnwrap(cache.updateContext())
        gate.arm()
        let publication = Task { try await cache.apply(next, using: context) }
        defer { gate.release.signal() }
        for _ in 0..<100 where !gate.entered { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(gate.entered)
        try cache.setSelection(.init(mode: .manual, categories: smartAll.categories))
        publication.cancel()
        gate.release.signal()
        await expectFailure { try await publication.value }
        let restored = fixture.cache()
        await restored.restore()
        XCTAssertEqual(restored.highWater, initial.receipt)
        XCTAssertEqual(restored.selection?.mode, .manual)
        XCTAssertEqual(restored.match(debian), .original)
    }

    func testCoordinatorUsesColdAuthorityAndKeepsExplicitRoutesWhenCacheIsMissing() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let first = fixture.cache()
        await first.restore(migrating: smartAll)
        try await first.apply(Self.candidate(1, database: Vector.selectedProjection), using: XCTUnwrap(first.updateContext()))
        let active = fixture.storage.blobURL(.active, try XCTUnwrap(first.activeFileSHA256))
        try FileManager.default.removeItem(at: active)
        let suite = "aegis.geosite.route-test." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set("manual", forKey: "browser.websiteAcceleration.mode")
        defaults.set(["www.douban.com": "original", "example.net": "service"],
                     forKey: "browser.websiteAcceleration.siteChoices.v1")
        let cold = fixture.cache()
        let coordinator = AccessHostStoreCoordinator(channel: .dev, locationPreferences: defaults, geoSiteCache: cold)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        let tab = try XCTUnwrap(browser.activeTab)
        for _ in 0..<100 where cold.status == .loading { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(cold.status, .ready)
        XCTAssertEqual(coordinator.websiteAccelerationMode, .smart)
        XCTAssertTrue(coordinator.isMainFrameRouteIndeterminate(tab: tab, url: debian))
        XCTAssertFalse(coordinator.canSendMainFrame(tab: tab, url: debian))
        tab.loadFromAddressBar(debian)
        XCTAssertNotNil(tab.loadingError)
        XCTAssertFalse(tab.isLoading)
        XCTAssertFalse(coordinator.isMainFrameRouteIndeterminate(tab: tab, url: douban))
        XCTAssertTrue(coordinator.canSendMainFrame(tab: tab, url: douban))
        XCTAssertTrue(coordinator.requiresProxy(tab: tab, url: outside))
        try cold.setSelection(.init(mode: .smart, categories: []))
        XCTAssertFalse(coordinator.isMainFrameRouteIndeterminate(tab: tab, url: debian))
        XCTAssertTrue(coordinator.canSendMainFrame(tab: tab, url: debian))
        XCTAssertTrue(coordinator.requiresProxy(tab: tab, url: outside))
    }

    func testOverseasOnlyRefreshRequiresConsentAndSurvivesColdStart() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        XCTAssertNil(cache.updateContext())
        try cache.requestOverseasPreview()
        let source = try Self.overseas(1, positive: ["google.com", "fast.com"], excluding: ["dl.google.com"])
        try await cache.apply(source, using: XCTUnwrap(cache.updateContext()), refreshed: .init(etag: "\"overseas\""))
        let gemini = URL(string: "https://gemini.google.com")!
        let speed = URL(string: "https://fast.com")!
        XCTAssertEqual(cache.runtimeView().overseas.match(gemini), .original)
        XCTAssertNil(cache.updateContext())
        let choice = AccessOverseasSelection(enabled: true, categories: [.ai])
        let consent = try await cache.overseasConfirmation(for: choice)

        try cache.setSelection(.init(mode: .manual, categories: []))
        try cache.setSelection(.init(mode: .smart, categories: []))
        await expectFailure { try await cache.confirmOverseas(consent) { true } }
        let current = try await cache.overseasConfirmation(for: choice)
        await expectFailure { try await cache.confirmOverseas(current) { false } }
        try await cache.confirmOverseas(current) { true }
        XCTAssertEqual(cache.runtimeView().overseas.match(gemini), .managed)
        XCTAssertEqual(cache.runtimeView().overseas.route(for: gemini).grant, .categories([.ai], release: source.receipt.tag))
        XCTAssertEqual(cache.runtimeView().overseas.match(speed), .original)
        let conditional = try await cache.conditionalReceipt(using: XCTUnwrap(cache.updateContext()))
        XCTAssertEqual(conditional?.etag, "\"overseas\"")
        // A domestic choice without an accepted release must not discard the
        // overseas proof of the stored release (no full redownload).
        try cache.setSelection(.init(mode: .smart, categories: [.debian]))
        let withDomestic = try await cache.conditionalReceipt(using: XCTUnwrap(cache.updateContext()))
        XCTAssertEqual(withDomestic?.etag, "\"overseas\"")
        try cache.setSelection(.init(mode: .smart, categories: []))

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.view.overseas.selection, choice)
        XCTAssertEqual(reopened.runtimeView().overseas.match(gemini), .managed)
        XCTAssertEqual(reopened.runtimeView().overseas.match(speed), .original)
        try reopened.disableOverseas()
        let disabled = fixture.cache()
        await disabled.restore()
        XCTAssertFalse(disabled.view.overseas.selection.enabled)
        XCTAssertEqual(disabled.view.overseas.selection.categories, [.ai])
        XCTAssertEqual(disabled.runtimeView().overseas.match(gemini), .original)
        let emptyChoice = AccessOverseasSelection(enabled: true, mode: .categories)
        try await disabled.confirmOverseas(disabled.overseasConfirmation(for: emptyChoice)) { true }
        let coldEmpty = fixture.cache()
        await coldEmpty.restore()
        XCTAssertEqual(coldEmpty.view.overseas.selection, emptyChoice)
        XCTAssertFalse(coldEmpty.wantsOverseasRules)
        XCTAssertNil(coldEmpty.updateContext())
    }

    func testMixedOverseasUpdateAppliesWithdrawalsAndNewExceptionsBeforeConsent() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com", "fast.com"], excluding: ["dl.google.com"])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all, categories: [.ai])
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        let v2 = try Self.overseas(2, positive: ["google.com", "netflix.com"], excluding: ["fonts.google.com"])
        try await cache.apply(v2, using: XCTUnwrap(cache.updateContext()))
        let view = cache.runtimeView().overseas
        func url(_ host: String) -> URL { URL(string: "https://\(host)")! }
        XCTAssertEqual(view.match(url("fast.com")), .original)
        XCTAssertEqual(view.match(url("dl.google.com")), .original)
        XCTAssertEqual(view.match(url("fonts.google.com")), .original)
        XCTAssertEqual(view.match(url("netflix.com")), .original)
        XCTAssertEqual(view.match(url("www.google.com")), .managed)
        XCTAssertTrue(cache.view.overseas.awaitingExpansion)

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.runtimeView().overseas, view)
        let proposal = try await reopened.overseasConfirmation(for: all)
        XCTAssertEqual(proposal.newRules.map(\.value), ["netflix.com"])
        XCTAssertEqual(proposal.removedExclusions.map(\.value), ["dl.google.com"])
        try await reopened.confirmOverseas(proposal) { true }
        XCTAssertFalse(reopened.view.overseas.awaitingExpansion)
        XCTAssertEqual(reopened.runtimeView().overseas.match(url("dl.google.com")), .managed)
        XCTAssertEqual(reopened.runtimeView().overseas.match(url("fonts.google.com")), .original)
        XCTAssertEqual(reopened.runtimeView().overseas.match(url("netflix.com")), .managed)
    }

    func testRegionalConfirmationReviewsOverseasExpansionOnlyWhenRequested() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let first = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(first, using: XCTUnwrap(cache.updateContext()))
        let choice = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: choice)) { true }
        let expanded = try Self.overseas(2, positive: ["google.com", "netflix.com"], excluding: [])
        try await cache.apply(expanded, using: XCTUnwrap(cache.updateContext()))
        XCTAssertTrue(cache.view.overseas.awaitingExpansion)
        let coordinator = AccessHostStoreCoordinator(channel: .dev, geoSiteCache: cache)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), hostCoordinator: coordinator)
        defer { browser.closeWindow() }
        browser.setWindowForeground(true)
        let website = Cache.Selection(mode: .smart, categories: [], region: .outsideMainland,
                                      automaticScope: .all, mainlandEnabled: false, regionSource: .manual)
        let hidden = try await coordinator.regionalConfirmation(website, overseas: choice, for: browser)
        XCTAssertNil(hidden.offer)
        try await coordinator.confirmRegional(hidden, for: browser) { true }
        XCTAssertTrue(cache.view.overseas.awaitingExpansion)
        XCTAssertEqual(cache.runtimeView().overseas.match(URL(string: "https://netflix.com")!), .original)
        let visible = try await coordinator.regionalConfirmation(website, overseas: choice, for: browser,
                                                                 reviewOverseasExpansion: true)
        XCTAssertNotNil(visible.offer)
        try await coordinator.confirmRegional(visible, for: browser) { true }
        XCTAssertFalse(cache.view.overseas.awaitingExpansion)
        XCTAssertEqual(cache.runtimeView().overseas.match(URL(string: "https://netflix.com")!), .managed)
    }

    func testOverseasAccelerationIsIndependentOfTheDomesticMode() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .manual, categories: []))
        XCTAssertNil(cache.updateContext())
        try cache.requestOverseasPreview()
        let source = try Self.overseas(1, positive: ["google.com", "fast.com"], excluding: ["dl.google.com"])
        try await cache.apply(source, using: XCTUnwrap(cache.updateContext()))
        let gemini = URL(string: "https://gemini.google.com")!
        let choice = AccessOverseasSelection(enabled: true, categories: [.ai])
        try await cache.confirmOverseas(cache.overseasConfirmation(for: choice)) { true }
        XCTAssertEqual(cache.runtimeView().overseas.match(gemini), .managed)
        XCTAssertNotNil(cache.updateContext())
        try cache.setSelection(.init(mode: .smart, categories: []))
        XCTAssertEqual(cache.runtimeView().overseas.match(gemini), .managed)
        try cache.setSelection(.init(mode: .manual, categories: []))
        XCTAssertEqual(cache.runtimeView().overseas.match(gemini), .managed)
        XCTAssertEqual(cache.runtimeView().match(gemini), .original)

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.runtimeView().overseas.match(gemini), .managed)
        XCTAssertNotNil(reopened.updateContext())
    }

    func testOverseasExactScopeRetainsSharedHostsWhenExclusionUnionExceedsSourceLimit() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let positive = Vector.group("GFWLIST-CN", rules: [Vector.rule(3, "chatgpt.com"), Vector.rule(3, "claude.ai")])
        let openAI = Vector.group("OPENAI", rules: [Vector.rule(3, "chatgpt.com")])
        let anthropic = Vector.group("ANTHROPIC", rules: [Vector.rule(3, "claude.ai")])
        let shared = (1...511).map { Vector.rule(2, "x-\($0).example.net") }
        let oldExceptions = Vector.group("GFWLIST-CN-EXCLUDE", rules: shared + [Vector.rule(2, "old.example.net")])
        let newExceptions = Vector.group("GFWLIST-CN-EXCLUDE", rules: shared + [Vector.rule(2, "new.example.net")])
        let v1 = try Self.candidate(1, database: positive + oldExceptions + openAI, includeOverseas: true)
        let v2 = try Self.candidate(2, database: positive + newExceptions + openAI + anthropic, includeOverseas: true)
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let ai = AccessOverseasSelection(enabled: true, categories: [.ai])
        try await cache.confirmOverseas(cache.overseasConfirmation(for: ai)) { true }
        try await cache.apply(v2, using: XCTUnwrap(cache.updateContext()))
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://chatgpt.com")!), .managed)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://claude.ai")!), .original)
        let candidate = try await cold.overseasConfirmation(for: ai)
        XCTAssertEqual(candidate.newRules.map(\.value), ["claude.ai"])
    }

    func testOverseasAllScopeRetainsDomainAcrossTwoFullExceptionSets() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let oldExceptions = (1...512).map { "old-\($0).example.com" }
        let newExceptions = (1...512).map { "new-\($0).example.com" }
        let old = try Self.overseas(1, positive: ["example.com"], excluding: oldExceptions)
        let newer = try Self.overseas(2, positive: ["example.com", "example.net"], excluding: newExceptions)
        try await cache.apply(old, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        try await cache.apply(newer, using: XCTUnwrap(cache.updateContext()))
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertTrue(cold.view.overseas.awaitingExpansion)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://unchanged.example.com")!), .managed)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://old-1.example.com")!), .original)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://new-1.example.com")!), .original)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://example.org")!), .original)
        XCTAssertFalse(cold.ruleUpdateAwaitsConfirmation)
        XCTAssertTrue(cold.ruleUpdateExpansionTooLarge)
        await expectExpansionTooLarge { try await cold.overseasConfirmation(for: all) }
        let flight = try cold.beginOverseasRefresh(using: XCTUnwrap(cold.updateContext()))
        defer { cold.endOverseasRefresh(flight) }
        let interrupted = fixture.cache()
        await interrupted.restore()
        XCTAssertEqual(interrupted.runtimeView().overseas.match(URL(string: "https://example.org")!), .original)
        XCTAssertEqual(interrupted.runtimeView().overseas.match(URL(string: "https://example.net")!), .original)
        XCTAssertEqual(interrupted.runtimeView().overseas.match(URL(string: "https://unchanged.example.com")!), .indeterminate)
        fixture.clock.advance(by: 8 * 86_400)
        XCTAssertEqual(interrupted.runtimeView().overseas.match(URL(string: "https://example.org")!), .original)
        XCTAssertEqual(interrupted.runtimeView().overseas.match(URL(string: "https://example.net")!), .original)
        fixture.clock.setWall(fixture.clock.wall.addingTimeInterval(-600))
        XCTAssertEqual(interrupted.runtimeView().status, .clockRollback)
        XCTAssertEqual(interrupted.runtimeView().overseas.match(URL(string: "https://example.org")!), .original)
    }

    func testRuleUpdateReviewSeparatesApprovableAndOverLimitDomesticAndOverseasChanges() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        let exceptions = (1...33).map { "blocked-\($0).example.com" }
        let base = combined(debian: bundled(.debian), douban: bundled(.douban), meituan: bundled(.meituan))
        let first = try Self.overseas(1, positive: ["example.com"], excluding: exceptions, domestic: base)
        try await cache.apply(first, using: XCTUnwrap(cache.updateContext()))
        let choice = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: choice)) { true }
        let domesticAdditions = (1...32).map { Vector.rule(2, "douban-\($0).example.net") }
        let oversized = (1...33).map { Vector.rule(2, "meituan-\($0).example.net") }
        let expanded = combined(debian: bundled(.debian), douban: bundled(.douban) + domesticAdditions,
                                meituan: bundled(.meituan) + oversized)
        let second = try Self.overseas(2, positive: ["example.com"], excluding: [], domestic: expanded)
        try await cache.apply(second, using: XCTUnwrap(cache.updateContext()))
        XCTAssertTrue(cache.ruleUpdateAwaitsConfirmation)
        XCTAssertTrue(cache.ruleUpdateExpansionTooLarge)
        XCTAssertNil(cache.proposal(for: .meituan))
        await expectExpansionTooLarge { try await cache.overseasConfirmation(for: choice) }
        let proposal = try XCTUnwrap(cache.proposal(for: .douban))
        XCTAssertEqual(proposal.addedRules.count, 32)
        try await cache.confirm(proposal)
        XCTAssertFalse(cache.ruleUpdateAwaitsConfirmation)
        XCTAssertTrue(cache.ruleUpdateExpansionTooLarge)

        let cold = fixture.cache()
        await cold.restore()
        XCTAssertFalse(cold.ruleUpdateAwaitsConfirmation)
        XCTAssertTrue(cold.ruleUpdateExpansionTooLarge)
        let retainedDomestic = combined(debian: bundled(.debian), douban: bundled(.douban) + domesticAdditions,
                                        meituan: bundled(.meituan))
        let third = try Self.overseas(3, positive: ["example.com"], excluding: [try XCTUnwrap(exceptions.last)],
                                     domestic: retainedDomestic)
        try await cold.apply(third, using: XCTUnwrap(cold.updateContext()))
        XCTAssertTrue(cold.ruleUpdateAwaitsConfirmation)
        XCTAssertFalse(cold.ruleUpdateExpansionTooLarge)
        let confirmation = try await cold.overseasConfirmation(for: choice)
        XCTAssertEqual(confirmation.removedExclusions.count, 32)
        try await cold.confirmOverseas(confirmation) { true }
        XCTAssertFalse(cold.ruleUpdateAwaitsConfirmation)
        XCTAssertFalse(cold.ruleUpdateExpansionTooLarge)
    }

    func testOverseasExpansionLimitSurvivesExpiryOfThePreviouslyNarrowedSnapshot() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let exceptions = (1...33).map { "blocked-\($0).example.com" }
        let v1 = try Self.overseas(1, positive: ["example.com"], excluding: exceptions)
        let v2 = try Self.overseas(2, positive: ["example.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        try await cache.apply(v2, using: XCTUnwrap(cache.updateContext()))
        await expectFailure { _ = try await cache.overseasConfirmation(for: all) }
        fixture.clock.advance(by: 8 * 86_400)
        let v3 = try Self.overseas(3, positive: ["example.com"], excluding: [], now: fixture.clock.wall)
        try await cache.apply(v3, using: XCTUnwrap(cache.updateContext()))
        XCTAssertEqual(cache.runtimeView().overseas.match(URL(string: "https://kept.example.com")!), .managed)
        XCTAssertEqual(cache.runtimeView().overseas.match(URL(string: "https://blocked-1.example.com")!), .original)
        await expectExpansionTooLarge { try await cache.overseasConfirmation(for: all) }
    }

    func testOverseasSnapshotCrashesAndCorruptionCannotPromoteUncommittedRules() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        let target = URL(string: "https://gemini.google.com")!
        let consent = try await cache.overseasConfirmation(for: all)
        for fault in [AccessGeoSiteStorage.Step.afterFileSync, .afterRename, .afterDirectorySync, .writeLedger] {
            fixture.fault.withLock { $0 = fault }
            await expectFailure { try await cache.confirmOverseas(consent) { true } }
            fixture.fault.withLock { $0 = nil }
            let reopened = fixture.cache()
            await reopened.restore()
            XCTAssertEqual(reopened.runtimeView().overseas.match(target), .original)
        }
        try await cache.confirmOverseas(consent) { true }
        func blob(approved: Bool) throws -> URL {
            let files = try FileManager.default.contentsOfDirectory(at: fixture.storage.directory, includingPropertiesForKeys: nil)
            return try XCTUnwrap(files.first { file in
                guard file.lastPathComponent.hasPrefix("overseas-"), file.pathExtension == "json",
                      let data = try? Data(contentsOf: file),
                      let content = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
                return (content["approved"] != nil) == approved
            })
        }
        try Data("damaged stage".utf8).write(to: blob(approved: false))
        let intact = fixture.cache()
        await intact.restore()
        XCTAssertEqual(intact.runtimeView().overseas.match(target), .managed)
        XCTAssertNil(intact.overseasPreview)
        await expectFailure { _ = try await intact.overseasConfirmation(for: all) }
        try Data("damaged active".utf8).write(to: blob(approved: true))
        let broken = fixture.cache()
        await broken.restore()
        XCTAssertTrue(broken.view.overseas.selection.enabled)
        XCTAssertEqual(broken.runtimeView().overseas.match(target), .indeterminate)
        XCTAssertTrue(broken.view.overseas.awaitingExpansion)
    }

    func testVerifiedOverseasWithdrawalSurvivesFailedPublicationRestartAndRelisting() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        let approved = try await cache.overseasConfirmation(for: all)
        try await cache.confirmOverseas(approved) { true }

        let target = URL(string: "https://gemini.google.com")!
        let v2 = try Self.overseas(2, positive: ["google.com"], excluding: ["gemini.google.com"])
        let relisted = try Self.overseas(3, positive: ["google.com"], excluding: [])
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cache.apply(v2, using: XCTUnwrap(cache.updateContext())) }
        await expectFailure { try await cache.apply(relisted, using: XCTUnwrap(cache.updateContext())) }
        fixture.fault.withLock { $0 = nil }
        XCTAssertEqual(cache.runtimeView().overseas.match(target), .indeterminate)
        XCTAssertNil(cache.overseasPreview)
        await expectFailure { _ = try await cache.overseasConfirmation(for: all) }

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.runtimeView().overseas.match(target), .indeterminate)
        XCTAssertNil(reopened.overseasPreview)
        await expectFailure { try await reopened.apply(v2, using: XCTUnwrap(reopened.updateContext())) }
        try await reopened.apply(relisted, using: XCTUnwrap(reopened.updateContext()))
        XCTAssertEqual(reopened.runtimeView().overseas.match(target), .indeterminate)
        await expectExpansionTooLarge { try await reopened.overseasConfirmation(for: all) }
        try reopened.disableOverseas()
        let newApproval = try await reopened.overseasConfirmation(for: all)
        try await reopened.confirmOverseas(newApproval) { true }
        XCTAssertEqual(reopened.runtimeView().overseas.match(target), .managed)
    }

    func testManualDomesticUpdatePreservesPendingOverseasWithdrawal() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let automatic = Cache.Selection(mode: .smart, categories: [], region: .mainland, automaticScope: .all)
        await cache.restore(migrating: automatic)
        try cache.requestOverseasPreview()
        let first = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(first, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }

        let target = try XCTUnwrap(URL(string: "https://gemini.google.com/"))
        XCTAssertEqual(cache.runtimeView().overseasRoute(target, automaticRegion: nil).match, .managed)
        let withdrawal = try Self.overseas(2, positive: ["google.com"], excluding: ["gemini.google.com"])
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cache.apply(withdrawal, using: XCTUnwrap(cache.updateContext())) }
        fixture.fault.withLock { $0 = nil }

        var manual = automatic
        manual.mode = .manual
        try cache.setSelection(manual)
        let relisted = try Self.overseas(3, positive: ["google.com"], excluding: [])
        let source = try XCTUnwrap(relisted.overseasSource)
        let domestic = try AccessGeoSiteAdmission.admit(receipt: relisted.receipt, database: source.database,
                                                        checksum: source.checksum, now: fixture.clock.wall)
        try await cache.apply(domestic, using: XCTUnwrap(cache.ruleUpdateNowContext()))
        XCTAssertEqual(cache.highWater, relisted.receipt)
        let journalBytes = try XCTUnwrap(fixture.storage.readOverseasFlight())
        let journal = try XCTUnwrap(JSONSerialization.jsonObject(with: journalBytes) as? [String: Any])
        let hold = try XCTUnwrap(journal["admitted"] as? [String: Any])
        XCTAssertEqual((hold["firstReceipt"] as? [String: Any])?["tag"] as? String, withdrawal.receipt.tag)
        XCTAssertEqual((hold["receipt"] as? [String: Any])?["tag"] as? String, relisted.receipt.tag)
        XCTAssertEqual(hold["requiresFreshApproval"] as? Bool, false)
        try cache.setSelection(automatic)

        let cold = fixture.cache()
        await cold.restore()
        try await cold.apply(relisted, using: XCTUnwrap(cold.updateContext()))
        XCTAssertEqual(cold.runtimeView().overseasRoute(target, automaticRegion: nil).match, .indeterminate)
        await expectExpansionTooLarge { try await cold.overseasConfirmation(for: all) }
    }

    func testVerifiedOverseasWithdrawalSurvivesCancellationDuringDiskPublish() async throws {
        let gate = WriteGate()
        let fixture = Fixture(onStep: gate.wait)
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        let target = URL(string: "https://gemini.google.com")!
        let v2 = try Self.overseas(2, positive: ["google.com"], excluding: ["gemini.google.com"])
        let context = try XCTUnwrap(cache.updateContext())
        gate.arm()
        let update = Task { try await cache.apply(v2, using: context) }
        for _ in 0..<200 where !gate.entered { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(gate.entered)
        XCTAssertEqual(cache.runtimeView().overseas.match(target), .indeterminate)
        update.cancel()
        gate.release.signal()
        await expectFailure { try await update.value }
        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.runtimeView().overseas.match(target), .indeterminate)
    }

    func testOverseasWithdrawalSurvivesMarkerFailureAndForegroundLoss() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        let target = URL(string: "https://gemini.google.com")!
        let context = try XCTUnwrap(cache.updateContext())
        let flight = try cache.beginOverseasRefresh(using: context)
        let v2 = try Self.overseas(2, positive: ["google.com"], excluding: ["gemini.google.com"])
        fixture.fault.withLock { $0 = .writeOverseasWithdrawal }
        await expectFailure { try await cache.apply(v2, using: context) { false } }
        cache.endOverseasRefresh(flight)
        fixture.fault.withLock { $0 = nil }
        let offlineRetry = try cache.beginOverseasRefresh(using: context)
        cache.endOverseasRefresh(offlineRetry)
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.runtimeView().overseas.match(target), .indeterminate)
        XCTAssertNil(cold.overseasPreview)
        await expectFailure { try await cold.apply(v1, using: XCTUnwrap(cold.updateContext())) }
    }

    func testNewlyVerifiedOverseasReleaseInvalidatesConsentSealingAnOlderOffer() async throws {
        let gate = WriteGate()
        let fixture = Fixture(onStep: gate.wait)
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        let pending = try await cache.overseasConfirmation(for: all)
        let context = try XCTUnwrap(cache.updateContext())
        gate.arm()
        let consent = Task { try await cache.confirmOverseas(pending) { true } }
        for _ in 0..<200 where !gate.entered { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(gate.entered)
        let v2 = try Self.candidate(2, database: Vector.selectedProjection)
        XCTAssertFalse(cache.wantsOverseasRules)
        await expectFailure { try await cache.apply(v2, using: context) }
        gate.release.signal()
        await expectFailure { try await consent.value }
        XCTAssertFalse(cache.view.overseas.selection.enabled)
        XCTAssertNil(cache.overseasPreview)
    }

    func testCorruptWithdrawalRecordPreservesLegacyRulesWhileHoldingOverseas() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        let data = Vector.selectedProjection
            + Vector.group("GFWLIST-CN", rules: [Vector.rule(2, "google.com")])
            + Vector.group("GFWLIST-CN-EXCLUDE", rules: [])
        let v1 = try Self.candidate(1, database: data, includeOverseas: true)
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        try fixture.storage.writeOverseasWithdrawal(Data("malformed".utf8))
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.match(debian), .managed)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://www.google.com")!), .indeterminate)
        XCTAssertNil(cold.overseasPreview)
    }

    func testFirstFailedOverseasPublicationPreservesReceiptWithoutSnapshotPointers() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        let newer = try Self.overseas(2, positive: [], excluding: [])
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cache.apply(newer, using: XCTUnwrap(cache.updateContext())) }
        fixture.fault.withLock { $0 = nil }
        let cold = fixture.cache()
        await cold.restore()
        let newerLegacy = try Self.candidate(3, database: Vector.selectedProjection)
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cold.apply(newerLegacy, using: XCTUnwrap(cold.updateContext())) }
        fixture.fault.withLock { $0 = nil }
        let retried = fixture.cache()
        await retried.restore()
        XCTAssertNil(retried.highWater, "Neither failed ledger write committed the verified receipt")
        let admission = retried.downloadAdmission()
        XCTAssertFalse(admission(newer.receipt), "The journal must reject the earlier complete overseas receipt")
        XCTAssertTrue(admission(newerLegacy.receipt), "The higher receipt remains eligible for retry")
        try retried.requestOverseasPreview()
        await expectFailure { try await retried.apply(newer, using: XCTUnwrap(retried.updateContext())) }
        XCTAssertNil(retried.overseasPreview)
    }

    func testFailedOverseasDisableHoldsAfterRestart() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        let automatic = Cache.Selection(mode: .smart, categories: [], region: .mainland, automaticScope: .all)
        await cache.restore(migrating: automatic)
        try cache.requestOverseasPreview()
        let source = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(source, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        let target = try XCTUnwrap(URL(string: "https://gemini.google.com"))
        XCTAssertEqual(cache.runtimeView().overseasRoute(target, automaticRegion: nil).match, .managed)
        fixture.fault.withLock { $0 = .writeLedger }
        XCTAssertThrowsError(try cache.disableOverseas())
        fixture.fault.withLock { $0 = nil }

        let bytes = try XCTUnwrap(fixture.storage.readLedger())
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        legacy["domesticApplication"] = nil
        try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: legacy))

        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.runtimeView().overseasRoute(target, automaticRegion: nil).match, .indeterminate)
        var manual = automatic
        manual.mode = .manual
        try cold.setSelection(manual)
        XCTAssertFalse(cold.wantsOverseasRules)
        let context = try XCTUnwrap(cold.ruleUpdateNowContext())
        let legacyProof = await cold.verifiedRefreshReceipt(using: context, includeOverseas: false, explicit: true)
        XCTAssertNil(legacyProof)

        let assets = try XCTUnwrap(source.overseasSource)
        let domestic = try AccessGeoSiteAdmission.admit(receipt: source.receipt, database: assets.database,
                                                        checksum: assets.checksum, now: fixture.clock.wall)
        let flight = try XCTUnwrap(cold.beginOverseasRefresh(using: context))
        do {
            defer { cold.endOverseasRefresh(flight) }
            try await cold.apply(domestic, using: context)
        }
        let repairedProof = await cold.verifiedRefreshReceipt(using: try XCTUnwrap(cold.ruleUpdateNowContext()),
                                                            includeOverseas: false, explicit: true)
        XCTAssertEqual(repairedProof?.receipt, source.receipt)
        try cold.setSelection(automatic)
        XCTAssertEqual(cold.runtimeView().overseasRoute(target, automaticRegion: nil).match, .indeterminate)

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.runtimeView().overseasRoute(target, automaticRegion: nil).match, .indeterminate)
        XCTAssertNil(reopened.overseasPreview)
        try await reopened.apply(source, using: XCTUnwrap(reopened.updateContext()))
        XCTAssertEqual(reopened.runtimeView().overseasRoute(target, automaticRegion: nil).match, .indeterminate)
        await expectExpansionTooLarge { try await reopened.overseasConfirmation(for: all) }
        try reopened.disableOverseas()
        XCTAssertEqual(reopened.runtimeView().overseasRoute(target, automaticRegion: nil).match, .original)
    }

    func testInterruptedOverseasRefreshRestoresPriorIntersectionAfterExactReplay() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        let v2 = try Self.overseas(2, positive: ["google.com", "fast.com"], excluding: [])
        try await cache.apply(v2, using: XCTUnwrap(cache.updateContext()))

        let approved = URL(string: "https://www.google.com")!
        let added = URL(string: "https://fast.com")!
        XCTAssertEqual(cache.runtimeView().overseas.match(approved), .managed)
        _ = try XCTUnwrap(cache.beginOverseasRefresh(using: XCTUnwrap(cache.updateContext())))

        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.runtimeView().overseas.match(approved), .indeterminate)
        XCTAssertNil(cold.overseasPreview)
        let retry = try XCTUnwrap(cold.beginOverseasRefresh(using: XCTUnwrap(cold.updateContext())))
        cold.endOverseasRefresh(retry)
        let resumed = fixture.cache()
        await resumed.restore()
        XCTAssertEqual(resumed.runtimeView().overseas.match(approved), .indeterminate)
        let context = try XCTUnwrap(resumed.updateContext())
        let replayFlight = try XCTUnwrap(resumed.beginOverseasRefresh(using: context))
        do {
            defer { resumed.endOverseasRefresh(replayFlight) }
            fixture.fault.withLock { $0 = .writeLedger }
            defer { fixture.fault.withLock { $0 = nil } }
            try await resumed.apply(v2, using: context)
            XCTFail("Expected the first exact replay ledger write to fail")
        } catch let error as CocoaError {
            XCTAssertEqual(error.code, .fileWriteUnknown)
        }

        let afterFailure = fixture.cache()
        await afterFailure.restore()
        XCTAssertEqual(afterFailure.runtimeView().overseas.match(approved), .indeterminate)
        XCTAssertNil(afterFailure.overseasPreview)
        XCTAssertFalse(afterFailure.downloadAdmission()(v1.receipt))
        try await afterFailure.apply(v2, using: XCTUnwrap(afterFailure.updateContext()))

        let reopened = fixture.cache()
        await reopened.restore()
        XCTAssertEqual(reopened.runtimeView().overseas.match(approved), .managed)
        XCTAssertEqual(reopened.runtimeView().overseas.match(added), .original)
        XCTAssertTrue(reopened.view.overseas.awaitingExpansion)
        let expansion = try await reopened.overseasConfirmation(for: all)
        XCTAssertEqual(expansion.newRules.map(\.value), ["fast.com"])
        XCTAssertTrue(expansion.removedExclusions.isEmpty)
    }

    func testUnreadableOverseasRefreshJournalCannotRestorePriorApprovalOnExactReplay() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        _ = try XCTUnwrap(cache.beginOverseasRefresh(using: XCTUnwrap(cache.updateContext())))
        try fixture.storage.writeOverseasFlight(Data("damaged".utf8))

        let cold = fixture.cache()
        await cold.restore()
        let target = URL(string: "https://www.google.com")!
        XCTAssertEqual(cold.runtimeView().overseas.match(target), .indeterminate)
        XCTAssertNil(cold.overseasPreview)
        try await cold.apply(v1, using: XCTUnwrap(cold.updateContext()))
        XCTAssertEqual(cold.runtimeView().overseas.match(target), .indeterminate)
        await expectExpansionTooLarge { try await cold.overseasConfirmation(for: all) }
    }

    func testUnknownOverseasRecoveryHoldSurvivesFailedRetryAndCorruptJournal() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }

        let v2 = try Self.overseas(2, positive: ["google.com"], excluding: [])
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cache.apply(v2, using: XCTUnwrap(cache.updateContext())) }
        fixture.fault.withLock { $0 = nil }
        _ = try cache.beginOverseasRefresh(using: XCTUnwrap(cache.updateContext()))
        let cold = fixture.cache()
        await cold.restore()
        let target = URL(string: "https://gemini.google.com")!
        XCTAssertEqual(cold.runtimeView().overseas.match(target), .indeterminate)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://example.org")!), .original)
        let newer = try Self.overseas(3, positive: ["google.com"], excluding: [])
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cold.apply(newer, using: XCTUnwrap(cold.updateContext())) }
        fixture.fault.withLock { $0 = nil }
        let afterFailure = fixture.cache()
        await afterFailure.restore()
        let journal = fixture.storage.directory.appendingPathComponent("overseas-refresh.json")
        try Data("damaged".utf8).write(to: journal)
        let afterCorruption = fixture.cache()
        await afterCorruption.restore()
        await expectFailure { try await afterCorruption.apply(v1, using: XCTUnwrap(afterCorruption.updateContext())) }
        try await afterFailure.apply(newer, using: XCTUnwrap(afterFailure.updateContext()))
        XCTAssertEqual(afterFailure.runtimeView().overseas.match(target), .indeterminate)
    }

    func testOverseasDisableWithUnavailableJournalKeepsTheVerifiedReceiptFloor() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        let v2 = try Self.overseas(2, positive: ["google.com"], excluding: ["gemini.google.com"])
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cache.apply(v2, using: XCTUnwrap(cache.updateContext())) }
        fixture.fault.withLock { $0 = .writeOverseasJournal }
        try cache.disableOverseas()
        fixture.fault.withLock { $0 = nil }
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertFalse(cold.view.overseas.selection.enabled)
        XCTAssertNil(cold.overseasPreview)
        try cold.requestOverseasPreview()
        await expectFailure { try await cold.apply(v1, using: XCTUnwrap(cold.updateContext())) }
    }

    func testLegacyRefreshAdvancesOverseasFloorAfterSuccessfulRemovalOfStagedPointer() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["google.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let v2 = try Self.candidate(2, database: Vector.selectedProjection)
        try await cache.apply(v2, using: XCTUnwrap(cache.updateContext()))
        XCTAssertNil(cache.overseasPreview)
        let v3 = try Self.candidate(3, database: Vector.selectedProjection)
        fixture.fault.withLock { $0 = .writeLedger }
        await expectFailure { try await cache.apply(v3, using: XCTUnwrap(cache.updateContext())) }
        fixture.fault.withLock { $0 = nil }
        let cold = fixture.cache()
        await cold.restore()
        try cold.requestOverseasPreview()
        await expectFailure { try await cold.apply(v2, using: XCTUnwrap(cold.updateContext())) }
    }

    func testMissingOverseasApprovalCannotReviveOrBypassTheExpansionLimit() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let v1 = try Self.overseas(1, positive: ["fast.com"], excluding: [])
        try await cache.apply(v1, using: XCTUnwrap(cache.updateContext()))
        let all = AccessOverseasSelection(enabled: true, mode: .all)
        try await cache.confirmOverseas(cache.overseasConfirmation(for: all)) { true }
        let files = try FileManager.default.contentsOfDirectory(at: fixture.storage.directory, includingPropertiesForKeys: nil)
        let active = try XCTUnwrap(files.first { file in
            guard file.lastPathComponent.hasPrefix("overseas-"), file.pathExtension == "json",
                  let data = try? Data(contentsOf: file),
                  let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
            return object["approved"] != nil
        })
        let original = try Data(contentsOf: active)
        try FileManager.default.removeItem(at: active)
        let reopened = fixture.cache()
        await reopened.restore()
        let v2 = try Self.overseas(2, positive: ["host-1.example.com"], excluding: [])
        try await reopened.apply(v2, using: XCTUnwrap(reopened.updateContext()))
        try original.write(to: active)
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.highWater, v2.receipt)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://fast.com")!), .original)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://host-1.example.com")!), .indeterminate)
        await expectExpansionTooLarge { try await cold.overseasConfirmation(for: all) }
    }

    func testOverseasBlobIndependentSizeLimit() throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let exact = Data(repeating: 0x41, count: AccessGeoSiteStorage.overseasBlobLimit)
        let digest = AccessGeoSiteAdmission.sha256(exact)
        try fixture.storage.storeOverseas(exact, digest: digest, raw: false)
        XCTAssertEqual(try fixture.storage.readOverseas(digest: digest, length: exact.count, raw: false), exact)
        fixture.fault.withLock { $0 = .afterDirectorySync }
        XCTAssertThrowsError(try fixture.storage.storeOverseas(exact, digest: digest, raw: false))
        fixture.fault.withLock { $0 = nil }
        let tooLarge = exact + Data([0x42])
        XCTAssertThrowsError(try fixture.storage.storeOverseas(tooLarge, digest: AccessGeoSiteAdmission.sha256(tooLarge), raw: false))
        XCTAssertThrowsError(try fixture.storage.readOverseas(digest: digest, length: tooLarge.count, raw: false))
        XCTAssertThrowsError(try fixture.storage.writeFile(exact, to: fixture.storage.marker))
    }

    func testOverseasColdRestoreWithExcludedApexAndDescendants() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: .init(mode: .smart, categories: []))
        try cache.requestOverseasPreview()
        let data = Vector.group("GFWLIST-CN", rules: [Vector.rule(2, "example.com"), Vector.rule(3, "example.net")])
            + Vector.group("GFWLIST-CN-EXCLUDE", rules: [Vector.rule(0, ".example.com"), Vector.rule(3, "example.com")])
        let candidate = try Self.candidate(1, database: data, includeOverseas: true)
        try await cache.apply(candidate, using: XCTUnwrap(cache.updateContext()))
        try await cache.confirmOverseas(cache.overseasConfirmation(for: .init(enabled: true, mode: .all))) { true }
        let cold = fixture.cache()
        await cold.restore()
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://example.com")!), .original)
        XCTAssertEqual(cold.runtimeView().overseas.match(URL(string: "https://example.net")!), .managed)
    }

#if DEBUG
    func testPrepareOverseasSettingsFixture() async throws {
        guard ProcessInfo.processInfo.environment["AEGIS_OVERSEAS_UI_SEED"] == "1" else {
            throw XCTSkip("Run this test explicitly to prepare the Settings fixture")
        }
        let storage = try AccessGeoSiteStorage.overseasUITest(keep: false)
        let cache = AccessGeoSiteCache(storage: storage)
        await cache.restore(migrating: .init(mode: .manual, categories: [.debian]))
        try cache.requestOverseasPreview()
        let preview = try Self.overseas(1, positive: ["google.com", "fast.com"], excluding: ["dl.google.com"], now: Date())
        try await cache.apply(preview, using: XCTUnwrap(cache.updateContext()))
        XCTAssertNotNil(cache.overseasPreview)
        XCTAssertFalse(cache.view.overseas.selection.enabled)
    }
#endif

    private func expectExpansionTooLarge(_ operation: () async throws -> Cache.OverseasConfirmation,
                                         file: StaticString = #filePath, line: UInt = #line) async {
        do {
            _ = try await operation()
            XCTFail("Expected an over-limit expansion", file: file, line: line)
        } catch Cache.Failure.expansionTooLarge {
        } catch {
            XCTFail("Unexpected error: \(error)", file: file, line: line)
        }
    }

    func testRecoveredVideoApprovalOffersGoogleSignInWithoutAutomaticallyGrantingIt() async throws {
        let fixture = Fixture()
        defer { fixture.clean() }
        let cache = fixture.cache()
        await cache.restore(migrating: smartAll)
        try cache.requestOverseasPreview()

        let videoHost = "www.youtube.com"
        let accountHost = "accounts.google.com"
        let videoURL = try XCTUnwrap(URL(string: "https://\(videoHost)/"))
        let accountURL = try XCTUnwrap(URL(string: "https://\(accountHost)/ServiceLogin?service=youtube"))
        let videoRule = Vector.rule(3, videoHost)
        let accountRule = Vector.rule(3, accountHost)
        let videoProof = Vector.group("YOUTUBE", rules: [videoRule])
        let exclusions = Vector.group("GFWLIST-CN-EXCLUDE", rules: [])
        let originalBytes = Vector.group("GFWLIST-CN", rules: [videoRule]) + exclusions + videoProof
        let currentBytes = Vector.group("GFWLIST-CN", rules: [videoRule, accountRule]) + exclusions
            + videoProof + Vector.group("GOOGLE", rules: [accountRule])
        let original = try Self.candidate(1, database: originalBytes, includeOverseas: true)
        let current = try Self.candidate(2, database: currentBytes, includeOverseas: true)
        let video = AccessOverseasSelection(enabled: true, categories: [.video])

        try await cache.apply(current, using: XCTUnwrap(cache.updateContext()))
        try await cache.confirmOverseas(cache.overseasConfirmation(for: video)) { true }
        let previousApproval = try AccessOverseasCacheSnapshot(original).approving(video)
        let preUpgradeApproval = try XCTUnwrap(
            AccessOverseasCacheSnapshot(current).narrowed(to: video, retaining: previousApproval)
        )
        let legacyReference = try preUpgradeApproval.seal(owner: XCTUnwrap(cache.selectionOwner), storage: fixture.storage)
        let ledgerBytes = try XCTUnwrap(fixture.storage.readLedger())
        var ledger = try XCTUnwrap(JSONSerialization.jsonObject(with: ledgerBytes) as? [String: Any])
        ledger["overseasActive"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(legacyReference))
        ledger["overseasExpansionPending"] = false
        try fixture.storage.writeLedger(JSONSerialization.data(withJSONObject: ledger))

        let recovered = fixture.cache()
        await recovered.restore()
        XCTAssertEqual(recovered.view.overseas.match(videoURL), .managed)
        XCTAssertEqual(recovered.view.overseas.match(accountURL), .original)
        XCTAssertTrue(recovered.view.overseas.awaitingExpansion)
        let offer = try await recovered.overseasConfirmation(for: video)
        XCTAssertEqual(offer.newRules.map(\.value), [accountHost])
        try await recovered.confirmOverseas(offer) { true }
        XCTAssertEqual(recovered.view.overseas.match(accountURL), .managed)

        let restarted = fixture.cache()
        await restarted.restore()
        XCTAssertEqual(restarted.view.overseas.match(accountURL), .managed)
        XCTAssertFalse(restarted.view.overseas.awaitingExpansion)
    }

    private func expectFailure(_ operation: () async throws -> Void, file: StaticString = #filePath, line: UInt = #line) async {
        do {
            try await operation()
            XCTFail("Expected operation to fail", file: file, line: line)
        } catch {}
    }

    static func overseas(_ sequence: Int, positive: [String], excluding: [String],
                          now: Date? = nil, domestic: Data = Data()) throws -> AccessGeoSiteAdmission.Candidate {
        let data = domestic + Vector.group("GFWLIST-CN", rules: positive.map { Vector.rule(2, $0) })
            + Vector.group("GFWLIST-CN-EXCLUDE", rules: excluding.map { Vector.rule(2, $0) })
            + Vector.group("GOOGLE-GEMINI", rules: [Vector.rule(3, "gemini.google.com")])
        return try Self.candidate(sequence, database: data, includeOverseas: true, now: now)
    }

    private static func candidate(_ sequence: Int, database: Data, includeOverseas: Bool = false,
                           now: Date? = nil) throws -> AccessGeoSiteAdmission.Candidate {
        let publishedAt = now.map { ISO8601DateFormatter().string(from: $0.addingTimeInterval(-60)) }
        let input = try Vector.release(database) { release in
            let tag = publishedAt.map { $0.filter(\.isNumber) } ?? "2026112023522\(sequence)"
            let id = 453302649 + sequence
            release["id"] = id
            release["tag_name"] = tag
            release["published_at"] = publishedAt ?? "2026-11-20T23:53:0\(sequence)Z"
            release["url"] = "https://api.github.com/repos/XTLS/Xray-rules-dat/releases/\(id)"
            release["html_url"] = "https://github.com/XTLS/Xray-rules-dat/releases/tag/\(tag)"
            var assets = try XCTUnwrap(release["assets"] as? [[String: Any]], "Expected release asset dictionaries")
            for index in assets.indices {
                let name = try XCTUnwrap(assets[index]["name"] as? String, "Expected a name for release asset \(index)")
                assets[index]["browser_download_url"] = "https://github.com/XTLS/Xray-rules-dat/releases/download/\(tag)/\(name)"
            }
            release["assets"] = assets
        }
        return try AccessGeoSiteAdmission.admit(metadata: input.metadata, database: database, checksum: input.checksum,
                                                now: now ?? Vector.now, includeOverseas: includeOverseas)
    }

    private func bundled(_ category: AccessGeoSiteCategory) -> [Data] {
        AccessGeoSiteCatalogue.bundled.groups[category]!.rules.map {
            Vector.rule($0.kind == .domain ? 2 : 3, $0.host)
        }
    }

    private func combined(debian: [Data], douban: [Data], meituan: [Data]) -> Data {
        Vector.group("DEBIAN", rules: debian) + Vector.group("DOUBAN", rules: douban) + Vector.group("MEITUAN", rules: meituan)
    }

    final class Fixture: Sendable {
        let storage: AccessGeoSiteStorage
        let fault: OSAllocatedUnfairLock<AccessGeoSiteStorage.Step?>
        let clock = Clock()

        init(onStep: @escaping @Sendable (AccessGeoSiteStorage.Step) -> Void = { _ in }) {
            let identifier = UUID().uuidString
            let fault = OSAllocatedUnfairLock<AccessGeoSiteStorage.Step?>(initialState: nil)
            self.fault = fault
            storage = AccessGeoSiteStorage(directory: FileManager.default.temporaryDirectory.appendingPathComponent(identifier),
                                          service: "aegis.geosite.test." + identifier) { step in
                onStep(step)
                if fault.withLock({ $0 == step }) { throw CocoaError(.fileWriteUnknown) }
            }
        }

        var keychainQuery: [String: Any] {
            [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: storage.service,
             kSecAttrAccount as String: "ledger", kSecAttrSynchronizable as String: false]
        }

        @MainActor
        func cache(useProductBaseline: Bool = false) -> Cache {
            Cache(storage: storage, time: .init(wall: { self.clock.wall }, uptime: { self.clock.uptime }),
                  useProductBaseline: useProductBaseline)
        }

        func clean() {
            var query = keychainQuery
            query[kSecAttrAccount as String] = nil
            SecItemDelete(query as CFDictionary)
            try? FileManager.default.removeItem(at: storage.directory)
        }
    }

    final class Clock: Sendable {
        private let values = OSAllocatedUnfairLock(initialState: (Vector.now, TimeInterval(1_000_000)))
        var wall: Date { values.withLock { $0.0 } }
        var uptime: TimeInterval { values.withLock { $0.1 } }
        func setWall(_ date: Date) { values.withLock { $0.0 = date } }
        func advance(by seconds: TimeInterval) {
            values.withLock { $0 = ($0.0.addingTimeInterval(seconds), $0.1 + seconds) }
        }
    }

    final class WriteGate: Sendable {
        private let state = OSAllocatedUnfairLock(initialState: (armed: false, entered: false))
        let release = DispatchSemaphore(value: 0)
        var entered: Bool { state.withLock { $0.entered } }

        func arm() { state.withLock { $0.armed = true } }

        func wait(_ step: AccessGeoSiteStorage.Step) {
            guard step == .afterDirectorySync else { return }
            let pause = state.withLock {
                guard $0.armed else { return false }
                $0.armed = false
                $0.entered = true
                return true
            }
            if pause { _ = release.wait(timeout: .now() + 5) }
        }
    }
}
