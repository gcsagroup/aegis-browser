import XCTest
import CryptoKit
import NaturalLanguage
import PDFKit
import UIKit
import WebKit
@testable import BrowserKit
@testable import AgentKit
@testable import Aegis

@MainActor
final class PortableFeatureTests: XCTestCase {
    private var folder: URL!
    private var defaults: UserDefaults!
    private var suite: String!
    private var browsers: [BrowserSession] = []
    private let windows = WebKitTestWindows()

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "portable-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)!
    }
    override func tearDown() async throws {
        browsers.forEach { $0.closeWindow() }; browsers.removeAll()
        windows.close()
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: folder)
    }
    func testAllSitePanelScenesAreBundled() throws {
        for id in ["device"] + SiteEnvironmentCity.all.map(\.id) {
            for style in ["light", "dark"] {
                let path = "site-panel/\(id)-\(style)"
                XCTAssertNotNil(UIImage(named: path), path)
            }
        }
    }

    func testRegionalLanguagesFollowBuiltInCitiesAndPreserveCustomValues() throws {
        let expected = ["shanghai": "zh-CN", "taipei": "zh-TW", "tokyo": "ja-JP", "seoul": "ko-KR",
                        "singapore": "en-SG", "london": "en-GB", "paris": "fr-FR", "berlin": "de-DE",
                        "cairo": "en-EG", "johannesburg": "en-ZA", "new_york": "en-US",
                        "los_angeles": "en-US", "mexico_city": "es-MX", "sydney": "en-AU"]
        XCTAssertEqual(Dictionary(uniqueKeysWithValues: SiteEnvironmentCity.all.map { ($0.id, $0.language) }), expected)
        let prefs = BrowserPreferences(defaults: defaults)
        let site = try XCTUnwrap(URL(string: "https://example.org/a"))
        let other = try XCTUnwrap(URL(string: "https://example.org:8443/b"))
        // 旧版内置城市只保存标识。用户手动保存的短码，即使地点相同也不应被改写。
        try prefs.setPrivacyCity("los_angeles", for: site)
        var manual = try XCTUnwrap(SiteEnvironmentCity.find("los_angeles")).environment
        manual.language = "en"
        try prefs.applyEnvironment(manual, to: other)
        let preset = SiteEnvironmentPreset(name: "旧预设", region: "北美洲", environment: manual)
        try prefs.storePreset(preset, replacing: false)
        let restored = BrowserPreferences(defaults: defaults)
        XCTAssertEqual(restored.site(for: site).resolvedEnvironment?.language, "en-US")
        XCTAssertEqual(restored.site(for: other).resolvedEnvironment, manual)
        XCTAssertEqual(restored.environmentPresets, [preset])
        try restored.setPrivacyCity("london", for: site)
        XCTAssertEqual(restored.site(for: site).resolvedEnvironment?.language, "en-GB")
    }

    func testSiteEnvironmentPresetSnapshotsSurviveEditingDeletionAndRestart() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        let site = try XCTUnwrap(URL(string: "https://example.org/a"))
        let other = try XCTUnwrap(URL(string: "https://example.org:8443/a"))
        try prefs.setPrivacyCity("paris", for: site)
        let paris = try XCTUnwrap(SiteEnvironmentCity.find("paris")).environment
        XCTAssertEqual(prefs.site(for: site).resolvedEnvironment, paris)
        XCTAssertNil(prefs.site(for: other).resolvedEnvironment)
        var template = SiteEnvironmentPreset(name: "巴黎办公", region: "欧洲", environment: paris)
        try prefs.storePreset(template, replacing: false)
        try prefs.applyEnvironment(template.environment, presetID: template.id, to: site)
        template.environment.language = "fr-CA"
        template.environment.latitude = nil
        template.environment.longitude = nil
        try prefs.storePreset(template, replacing: true)
        let restarted = BrowserPreferences(defaults: defaults)
        XCTAssertEqual(restarted.site(for: site).resolvedEnvironment, paris)
        XCTAssertEqual(restarted.environmentPresets, [template])
        XCTAssertNil(restarted.site(for: site).environmentPresetID)
        XCTAssertThrowsError(try restarted.storePreset(.init(name: template.name, region: "欧洲", environment: paris), replacing: false))
        try restarted.deletePreset(template.id)
        XCTAssertThrowsError(try restarted.storePreset(template, replacing: true))
        let deleted = BrowserPreferences(defaults: defaults)
        XCTAssertTrue(deleted.environmentPresets.isEmpty)
        XCTAssertEqual(deleted.site(for: site).resolvedEnvironment, paris)
        XCTAssertNil(deleted.site(for: site).environmentPresetID)
        var invalid = paris
        invalid.latitude = 91
        XCTAssertThrowsError(try deleted.applyEnvironment(invalid, to: site))
        invalid = paris
        invalid.timeZone = "invalid/timezone"
        XCTAssertThrowsError(try deleted.applyEnvironment(invalid, to: site))
        invalid = paris
        invalid.language = "not a tag"
        XCTAssertThrowsError(try deleted.applyEnvironment(invalid, to: site))
        XCTAssertEqual(deleted.site(for: site).resolvedEnvironment, paris)
        try deleted.applyEnvironment(nil, to: site)
        XCTAssertNil(deleted.site(for: site).resolvedEnvironment)
        let device = SiteEnvironmentPreset(name: "默认办公", region: "亚洲", environment: .init())
        try deleted.storePreset(device, replacing: false)
        try deleted.applyEnvironment(device.environment, presetID: device.id, to: site)
        XCTAssertEqual(deleted.site(for: site).environmentPresetID, device.id)
        XCTAssertEqual(deleted.site(for: site).resolvedEnvironment, SiteEnvironment())
    }

    func testSiteAgentAndQuickCityPersistIndependently() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        let url = try XCTUnwrap(URL(string: "https://example.org"))
        var site = SitePreferences()
        site.strictFingerprinting = true
        site.userAgent = "  AegisQA/1  "
        try prefs.setSite(site, for: url)
        try prefs.setPrivacyCity("los_angeles", for: url)
        let saved = BrowserPreferences(defaults: defaults).site(for: url)
        XCTAssertEqual(saved.userAgent, "AegisQA/1")
        XCTAssertEqual(saved.strictFingerprinting, false)
        XCTAssertEqual(saved.resolvedEnvironment?.language, "en-US")
        for bad in ["Bad\r\nAgent", "无效", String(repeating: "X", count: 257)] {
            site.userAgent = bad
            XCTAssertThrowsError(try prefs.setSite(site, for: url))
        }
        XCTAssertEqual(prefs.site(for: url), saved)
        var edit = saved
        edit.userAgent = nil
        try prefs.setPrivacyCity("london", for: url)
        try prefs.saveSiteChanges(edit, since: saved, for: url)
        XCTAssertNil(prefs.site(for: url).userAgent)
        XCTAssertEqual(prefs.site(for: url).resolvedEnvironment?.language, "en-GB")
    }

    func testSiteAgentRequestAndWebKitResetAfterRedirect() async throws {
        let prefs = BrowserPreferences(defaults: defaults)
        let url = try XCTUnwrap(URL(string: "http://127.0.0.1:8768/site-agent"))
        var site = SitePreferences()
        site.userAgent = "AegisQA/1"
        try prefs.setSite(site, for: url)
        let tab = try await loaded(session(prefs), path: url.path)
        func observed() async throws -> [String] {
            let value = try await tab.webView.evaluateJavaScript("[navigator.userAgent, document.querySelector('#agent').textContent]")
            return try XCTUnwrap(value as? [String])
        }
        let actual = try await observed()
        XCTAssertEqual(actual, ["AegisQA/1", "AegisQA/1"])
        tab.load(url.deletingLastPathComponent().appendingPathComponent("site-agent-redirect"))
        try await waitUntil { tab.url?.host == "localhost" && !tab.isLoading }
        let other = try await observed()
        XCTAssertFalse(other.contains("AegisQA/1"))
        XCTAssertEqual(other.first, other.last)
    }

    func testCustomRegionalValuesRespectStrictProtectionInWebKit() async throws {
        let prefs = BrowserPreferences(defaults: defaults)
        let site = try XCTUnwrap(URL(string: "http://127.0.0.1:8768/article"))
        var values = prefs.values
        values.strictFingerprinting = true
        try prefs.save(values)
        try prefs.applyEnvironment(.init(city: "办公室", language: "fr-CA", timeZone: "Europe/Paris"), to: site)
        let tab = try await loaded(session(prefs))
        let result = try await tab.webView.callAsyncJavaScript("""
            let canvas;
            try { document.createElement('canvas').toDataURL(); canvas = 'allowed'; }
            catch (e) { canvas = e.name; }
            return [navigator.language, new Intl.DateTimeFormat().resolvedOptions().timeZone, canvas];
            """, arguments: [:], in: nil, contentWorld: .page)
        XCTAssertEqual(result as? [String], ["fr-CA", "Europe/Paris", "SecurityError"])
    }

    private func session(_ preferences: BrowserPreferences? = nil) -> BrowserSession {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil),
            workspaceStore: WorkspaceStore(persistenceURL: folder.appendingPathComponent("workspaces.json")),
            preferences: preferences ?? BrowserPreferences(defaults: defaults))
        browsers.append(browser)
        return browser
    }
    private func loaded(_ browser: BrowserSession, path: String = "/article") async throws -> BrowserTab {
        let tab = try XCTUnwrap(browser.activeTab)
        tab.load(URL(string: "http://127.0.0.1:8768\(path)")!)
        try await waitUntil { tab.url?.path == path && !tab.isLoading }
        return tab
    }
    private func waitUntil(_ predicate: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(20)
        repeat {
            for browser in browsers {
                for tab in browser.visibleTabs where !tab.isDisposed && tab.protectionIncident == nil { windows.attach(tab.webView) }
            }
            if predicate() { break }
            try await Task.sleep(for: .milliseconds(50))
        } while Date() < deadline
        XCTAssertTrue(predicate(), "真实浏览器操作未在限定时间内完成")
    }

    func testSearchEncodingAndTemplateValidation() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        var values = prefs.values
        values.searchEngine = .custom
        values.customSearch = "https://example.com/find?lang=zh&q=prefix{searchTerms}"
        try prefs.save(values)
        let query = "中文 & x=1+#/?"
        let url = try XCTUnwrap(BrowserPreferences.searchURL(query, values: prefs.values))
        XCTAssertEqual(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "q" }?.value, "prefix" + query)
        XCTAssertEqual(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.count, 2)
        for invalid in ["http://example.com/?q={searchTerms}", "https://{searchTerms}.com/", "https://example.com/{searchTerms}", "https://user:pass@example.com/?q={searchTerms}", "https://example.com/?q={searchTerms}&x={searchTerms}", "https://example.com/?{searchTerms}=q"] {
            values.customSearch = invalid
            XCTAssertThrowsError(try prefs.save(values), invalid)
        }
        XCTAssertEqual(BrowserPreferences(defaults: defaults).values, prefs.values)
    }

    func testSearchEngineRemovalPersistsAndRestoresWithoutLosingCustomTemplate() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        var values = prefs.values
        values.customSearch = "https://example.com/?q={searchTerms}"
        values.removeSearchEngine(.bing)
        XCTAssertEqual(values.searchEngine, .duckDuckGo)
        values.removeSearchEngine(.duckDuckGo)
        XCTAssertEqual(values.searchEngine, .google)
        try prefs.save(values)
        let reopened = BrowserPreferences(defaults: defaults)
        XCTAssertEqual(reopened.values.availableSearchEngines, [.google, .baidu, .custom])
        XCTAssertEqual(BrowserPreferences.searchURL("test", values: reopened.values)?.absoluteString,
                       "https://www.google.com.hk/search?q=test")
        for engine in values.availableSearchEngines { values.removeSearchEngine(engine) }
        try prefs.save(values)
        let empty = BrowserPreferences(defaults: defaults)
        XCTAssertNil(empty.error)
        XCTAssertNil(empty.values.searchEngine)
        XCTAssertTrue(empty.values.availableSearchEngines.isEmpty)
        XCTAssertNil(BrowserPreferences.searchURL("private search", values: empty.values))
        XCTAssertNil(BrowserSession.normalizedURL(from: "private search", preferences: empty.values))
        XCTAssertEqual(BrowserSession.normalizedURL(from: "example.com", preferences: empty.values)?.absoluteString, "https://example.com")
        XCTAssertEqual(BrowserSession.normalizedURL(from: "http://127.0.0.1:8768/article", preferences: empty.values)?.path, "/article")
        values.restoreSearchEngines(); try prefs.save(values)
        XCTAssertEqual(BrowserPreferences(defaults: defaults).values.availableSearchEngines, SearchEngine.allCases)
        XCTAssertEqual(prefs.values.searchEngine, .duckDuckGo)
        XCTAssertEqual(prefs.values.customSearch, "https://example.com/?q={searchTerms}")
    }

    func testLegacySearchSettingsMigrateAndRemovedSelectionCannotBeUsed() throws {
        var values = BrowserPreferenceValues(); values.searchEngine = .bing
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(values)) as? [String: Any])
        legacy.removeValue(forKey: "removedSearchEngines")
        let data = try JSONSerialization.data(withJSONObject: legacy)
        defaults.set(data, forKey: "browser.preferences.v1")
        let prefs = BrowserPreferences(defaults: defaults)
        XCTAssertNil(prefs.error)
        XCTAssertEqual(prefs.values.searchEngine, .bing)
        XCTAssertEqual(prefs.values.availableSearchEngines, SearchEngine.allCases)
        XCTAssertEqual(defaults.data(forKey: "browser.preferences.v1"), data)
        values.removedSearchEngines = [.bing]
        XCTAssertNil(BrowserPreferences.searchURL("test", values: values))
        try prefs.save(values)
        XCTAssertEqual(prefs.values.searchEngine, .duckDuckGo)
    }

    func testNoSearchEngineShowsExplanationWithoutNavigating() {
        let prefs = BrowserPreferences(defaults: defaults)
        var values = prefs.values
        for engine in SearchEngine.allCases { values.removeSearchEngine(engine) }
        XCTAssertNoThrow(try prefs.save(values))
        let browser = session(prefs)
        let before = browser.activeTab?.requestedURL
        browser.navigate(address: "do not send this search")
        XCTAssertEqual(browser.activeTab?.requestedURL, before)
        XCTAssertEqual(browser.sessionError, String(localized: "尚未启用搜索引擎，请输入网址，或在浏览设置中恢复搜索引擎。"))
    }

    func testSiteOriginsAndPreferenceClamping() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        var rule = SitePreferences(); rule.camera = .deny; rule.javaScript = false; rule.zoom = 9
        try prefs.setSite(rule, for: URL(string: "https://EXAMPLE.com:443/a")!)
        XCTAssertEqual(prefs.site(for: URL(string: "https://example.com/b")!).zoom, 2)
        XCTAssertEqual(prefs.site(for: URL(string: "https://example.com/b")!).camera, .deny)
        XCTAssertEqual(prefs.site(for: URL(string: "http://example.com")!).camera, .ask)
        XCTAssertEqual(prefs.site(for: URL(string: "https://example.com:8443")!).camera, .ask)
        XCTAssertThrowsError(try prefs.setSite(rule, for: URL(string: "file:///tmp/local")!))
        try prefs.setSite(nil, for: URL(string: "https://example.com")!)
        XCTAssertTrue(prefs.values.sites.isEmpty)
    }

    func testSiteGeolocationPolicyRespectsBothOriginsAndRestoresOnlyLocation() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        let tab = try XCTUnwrap(session(prefs).activeTab)
        let top = URL(string: "https://a.example.test")!, child = URL(string: "https://b.example.test:8443")!
        let otherPort = URL(string: "https://b.example.test")!
        var preserved = SitePreferences(); preserved.camera = .deny
        try prefs.setSite(preserved, for: child)
        XCTAssertEqual(tab.siteLocationDecision(top: top, requester: child, frame: child), .prompt)
        try prefs.setGeolocationBlocked(true, for: child)
        XCTAssertEqual(tab.siteLocationDecision(top: top, requester: child, frame: child), .deny)
        XCTAssertEqual(tab.siteLocationDecision(top: top, requester: otherPort, frame: otherPort), .prompt)
        XCTAssertEqual(tab.siteLocationDecision(top: top, requester: child, frame: top), .deny)
        XCTAssertEqual(tab.siteLocationDecision(top: nil, requester: child, frame: child), .deny)
        try prefs.setGeolocationBlocked(false, for: child)
        XCTAssertEqual(BrowserPreferences(defaults: defaults).site(for: child), preserved)
        try prefs.setGeolocationBlocked(true, for: top)
        XCTAssertEqual(tab.siteLocationDecision(top: top, requester: child, frame: child), .deny)
        try prefs.setGeolocationBlocked(false, for: top)
        XCTAssertNil(prefs.values.sites[BrowserPreferences.origin(top)!])
        XCTAssertEqual(tab.siteLocationDecision(top: top, requester: child, frame: child), .prompt)
    }

    func testLocationPermissionChangeEndsAnExistingWebViewWithoutReplayingItsRequest() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        let tab = try XCTUnwrap(session(prefs).activeTab)
        let oldView = tab.webView
        let url = URL(string: "https://a.example.test")!
        XCTAssertEqual(tab.siteLocationDecision(top: url, requester: url, frame: url), .prompt)
        try prefs.setGeolocationBlocked(true, for: URL(string: "https://b.example.test")!)
        XCTAssertTrue(tab.webView === oldView)
        try prefs.setGeolocationBlocked(true, for: url)
        XCTAssertFalse(tab.isResident)
        XCTAssertNotNil(tab.loadingError)
    }

    func testPrivateTabHonorsAnExistingLocationBlockWithoutWritingSiteHistory() throws {
        let prefs = BrowserPreferences(defaults: defaults), browser = session(prefs)
        let normal = URL(string: "https://normal.example.test")!
        let privateOnly = URL(string: "https://private.example.test")!
        try prefs.setGeolocationBlocked(true, for: normal)
        let bytes = defaults.data(forKey: "browser.preferences.v1")
        browser.switchProfile(to: .privateMode)
        let tab = try XCTUnwrap(browser.activeTab)
        XCTAssertTrue(tab.profile.isPrivate)
        XCTAssertNil(tab.siteLocationControlURL)
        XCTAssertEqual(tab.siteLocationDecision(top: privateOnly, requester: normal, frame: normal), .deny)
        XCTAssertEqual(tab.siteLocationDecision(top: privateOnly, requester: privateOnly, frame: privateOnly), .prompt)
        XCTAssertThrowsError(try tab.setSiteLocationBlocked(true, for: privateOnly))
        XCTAssertThrowsError(try tab.setSiteLocationBlocked(false, for: normal))
        XCTAssertNil(prefs.values.sites[BrowserPreferences.origin(privateOnly)!])
        XCTAssertEqual(bytes, defaults.data(forKey: "browser.preferences.v1"))
    }

    func testCorruptPreferencesRemainUntouchedUntilExplicitSave() throws {
        let damaged = Data("unreadable".utf8)
        defaults.set(damaged, forKey: "browser.preferences.v1")
        let prefs = BrowserPreferences(defaults: defaults)
        XCTAssertNotNil(prefs.error)
        XCTAssertEqual(defaults.data(forKey: "browser.preferences.v1"), damaged)
        try prefs.save(prefs.values)
        XCTAssertNil(BrowserPreferences(defaults: defaults).error)
    }

    func testFilterUpdatesThrottleFailuresAndRecentSuccess() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        let now = Date(timeIntervalSince1970: 2_000_000_000)
        XCTAssertFalse(prefs.claimFilterUpdate(lastSuccess: nil, now: now))
        var values = prefs.values; values.automaticFilterUpdates = true; try prefs.save(values)
        XCTAssertTrue(prefs.claimFilterUpdate(lastSuccess: nil, now: now))
        XCTAssertFalse(prefs.claimFilterUpdate(lastSuccess: nil, now: now.addingTimeInterval(3599)))
        XCTAssertFalse(prefs.claimFilterUpdate(lastSuccess: now, now: now.addingTimeInterval(3601)))
        XCTAssertTrue(prefs.claimFilterUpdate(lastSuccess: now, now: now.addingTimeInterval(86_400)))
    }

    func testProtectionOptionsKeepCredentialAndSchemeBlocks() {
        for input in ["https://user:pass@example.com/", "javascript:alert(1)", "file:///tmp/private"] {
            XCTAssertEqual(BrowserNavigationPolicy.evaluate(URL(string: input)!, sanitizeLinks: false, checkPhishing: false).kind, .blocked)
        }
        let url = URL(string: "https://example.com/?utm_source=test&q=a")!
        XCTAssertEqual(BrowserNavigationPolicy.evaluate(url).kind, .sanitized)
        XCTAssertEqual(BrowserNavigationPolicy.evaluate(url, sanitizeLinks: false).effectiveURL, url.absoluteString)
    }

    func testHomeStartupZoomAndHistorySettingInRealWebKit() async throws {
        let prefs = BrowserPreferences(defaults: defaults)
        var values = prefs.values; values.startup = .homePage
        values.homepage = "http://127.0.0.1:8768/article"; values.zoom = 1.5; values.saveHistory = false
        values.newTabsUseHomepage = true; try prefs.save(values)
        let browser = session(prefs)
        let tab = try XCTUnwrap(browser.activeTab)
        try await waitUntil { tab.url?.path == "/article" && !tab.isLoading }
        XCTAssertEqual(tab.webView.pageZoom, 1.5)
        XCTAssertTrue(browser.dataStore.history.isEmpty)
        var site = SitePreferences(); site.zoom = 0.75
        try prefs.setSite(site, for: tab.url!)
        try await waitUntil { tab.webView.pageZoom == 0.75 }
        let next = browser.newTab()
        try await waitUntil { next.url?.path == "/article" && !next.isLoading }
        XCTAssertEqual(next.webView.pageZoom, 0.75)
        browser.visibleTabs.forEach { $0.stop() }
    }

    func testConfiguredGoogleHomepageUsesHongKongWithoutRewritingAddresses() throws {
        let prefs = BrowserPreferences(defaults: defaults)
        var values = prefs.values
        for homepage in ["https://google.com", "https://www.google.com/", "http://www.google.com/"] {
            values.homepage = homepage
            try prefs.save(values)
            let reopened = BrowserPreferences(defaults: defaults)
            XCTAssertEqual(reopened.values.homepage, homepage)
            XCTAssertEqual(reopened.homeURL.absoluteString, "https://www.google.com.hk/")
            XCTAssertEqual(BrowserSession.normalizedURL(from: homepage, preferences: reopened.values), URL(string: homepage))
        }
        for homepage in ["https://www.apple.com/", "https://www.google.com/search?q=Aegis",
                         "https://www.google.com/?num=10", "https://www.google.com/#search",
                         "https://www.google.com:8443/", "https://www.google.com.example.org/"] {
            values.homepage = homepage
            try prefs.save(values)
            XCTAssertEqual(prefs.homeURL.absoluteString, homepage)
        }
    }

    func testJavaScriptGlobalAndSiteRulesInRealWebKit() async throws {
        let prefs = BrowserPreferences(defaults: defaults)
        var values = prefs.values; values.javaScript = false; try prefs.save(values)
        let browser = session(prefs)
        let tab = try await loaded(browser, path: "/preferences")
        try await waitUntil { tab.title == "JavaScript disabled" }
        XCTAssertEqual(tab.webView.title, "JavaScript disabled")
        var site = SitePreferences(); site.javaScript = true
        try prefs.setSite(site, for: tab.url!)
        tab.reload(); try await waitUntil { !tab.isLoading && tab.title == "JavaScript enabled" }
        site.javaScript = false; try prefs.setSite(site, for: tab.url!)
        tab.reload(); try await waitUntil { !tab.isLoading && tab.title == "JavaScript disabled" }
        _ = try await tab.webView.callAsyncJavaScript("document.title = 'Updated title'", arguments: [:], in: nil, contentWorld: .defaultClient)
        try await waitUntil { tab.title == "Updated title" }
        tab.stop()
    }

    func testForegroundWatchDetectsRealReload() async throws {
        let browser = session(), watch = ForegroundPageWatch()
        let tab = try await loaded(browser, path: "/watch")
        watch.start(tab: tab, interval: 60)
        let deadline = Date().addingTimeInterval(70)
        while watch.checks < 2 && watch.error == nil && Date() < deadline {
            try await Task.sleep(for: .milliseconds(100))
        }
        XCTAssertEqual(watch.checks, 2)
        XCTAssertTrue(watch.changed)
        XCTAssertNil(watch.error)
        watch.stop(); tab.stop()
    }

    func testWebsiteDataClearAcrossWindowsPreservesPrivateTabs() async throws {
        let one = session(), two = session()
        _ = try await loaded(one)
        let normal = try await loaded(two)
        two.switchProfile(to: .privateMode)
        let privateTab = try await loaded(two)
        let cookie = try XCTUnwrap(HTTPCookie(properties: [.domain: "portable.example", .path: "/", .name: "portable", .value: "test"]))
        await WKWebsiteDataStore.default().httpCookieStore.setCookie(cookie)
        await one.clearWebsiteData()
        XCTAssertFalse(one.standardTabs.contains { $0.url?.path == "/article" })
        XCTAssertFalse(two.standardTabs.contains { $0.id == normal.id })
        XCTAssertEqual(two.privateTabs.first?.id, privateTab.id)
        let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        XCTAssertFalse(cookies.contains { $0.name == "portable" })
        privateTab.stop()
    }

    func testReadingLibraryEncryptionSearchArchiveAndRestart() throws {
        let file = folder.appendingPathComponent("library.aes"), key = SymmetricKey(size: .bits256)
        let library = ReadingLibrary(url: file, key: key)
        var record = ReadingRecord(title: "城市研究", sourceURL: URL(string: "https://example.com/article"), text: "这里是需要保存的原文 SENTINEL。")
        record.quote = "原文"; record.note = "本地批注"; record.translation = "Translated text"
        try library.save(record)
        XCTAssertNil(try Data(contentsOf: file).range(of: Data("SENTINEL".utf8)))
        let restored = ReadingLibrary(url: file, key: key)
        XCTAssertNil(restored.storageError)
        XCTAssertEqual(restored.search("本地批注").first?.id, record.id)
        XCTAssertEqual(restored.search("Translated").count, 1)
        try restored.setArchived(true, id: record.id)
        XCTAssertTrue(restored.search("").isEmpty)
        XCTAssertEqual(restored.search("", archived: true).count, 1)
        try restored.setArchived(false, id: record.id)
        XCTAssertEqual(ReadingLibrary(url: file, key: key).search("").count, 1)
        let beforeRemove = restored.records.first!
        XCTAssertThrowsError(try restored.remove(id: beforeRemove.id, replacing: .distantPast))
        try restored.remove(id: beforeRemove.id, replacing: beforeRemove.updatedAt)
        XCTAssertTrue(ReadingLibrary(url: file, key: key).records.isEmpty)
    }

    func testReadingRejectsWrongKeyCorruptionAndConcurrentOverwrite() throws {
        let file = folder.appendingPathComponent("library.aes"), key = SymmetricKey(size: .bits256)
        let library = ReadingLibrary(url: file, key: key)
        let stale = ReadingLibrary(url: file, key: key)
        let record = ReadingRecord(title: "记录", sourceURL: URL(string: "https://example.com"), text: "原文")
        try library.save(record)
        let original = try Data(contentsOf: file)
        XCTAssertThrowsError(try stale.save(record))
        let wrong = ReadingLibrary(url: file, key: SymmetricKey(size: .bits256))
        XCTAssertNotNil(wrong.storageError)
        XCTAssertThrowsError(try wrong.save(record))
        XCTAssertEqual(try Data(contentsOf: file), original)
        try Data("damaged".utf8).write(to: file)
        library.reload()
        XCTAssertNotNil(library.storageError)
        XCTAssertThrowsError(try library.save(record))
        XCTAssertEqual(try Data(contentsOf: file), Data("damaged".utf8))
    }

    func testReadingProtectsSourceQuotesAndStaleEditors() throws {
        let library = ReadingLibrary(url: folder.appendingPathComponent("library.aes"), key: SymmetricKey(size: .bits256))
        var record = ReadingRecord(title: "记录", sourceURL: URL(string: "https://example.com"), text: "原文")
        record.quote = "不是原文的一部分"
        XCTAssertThrowsError(try library.save(record))
        record.quote = "原文"; try library.save(record)
        let saved = try XCTUnwrap(library.records.first)
        var edited = saved; edited.note = "新批注"
        try library.save(edited, replacing: saved.updatedAt)
        XCTAssertThrowsError(try library.save(saved, replacing: saved.updatedAt))
        let changedSource = ReadingRecord(id: saved.id, title: saved.title, sourceURL: URL(string: "https://other.example"), text: saved.text)
        XCTAssertThrowsError(try library.save(changedSource, replacing: library.records.first!.updatedAt))
    }

    func testPDFTextPageAndUnavailablePage() throws {
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 300, height: 400))
        let data = renderer.pdfData { context in
            context.beginPage(); ("Page one evidence" as NSString).draw(at: CGPoint(x: 20, y: 20), withAttributes: [.font: UIFont.systemFont(ofSize: 18)])
            context.beginPage()
        }
        let record = try ReadingLibrary.pdfRecord(data: data, name: "证据.pdf", page: 1)
        XCTAssertEqual(record.pdfPage, 1)
        XCTAssertTrue(record.text.contains("Page one evidence"))
        XCTAssertThrowsError(try ReadingLibrary.pdfRecord(data: data, name: "证据.pdf", page: 2))
        XCTAssertThrowsError(try ReadingLibrary.pdfRecord(data: data, name: "证据.pdf", page: 3))
        XCTAssertThrowsError(try ReadingLibrary.pdfRecord(data: Data("bad".utf8), name: "坏文件.pdf", page: 1))
    }

    func testTranslationRejectsToolsBlankAndOversizedInput() throws {
        XCTAssertEqual(try ReadingTranslation.decode("{\"translation\":\"译文\"}"), "译文")
        for text in ["{\"translation\":\"\"}", "{\"translation\":\"ok\",\"tool\":\"run\"}", "```json\n{\"translation\":\"ok\"}\n```", "{\"translation\":12}"] {
            XCTAssertThrowsError(try ReadingTranslation.decode(text))
        }
        XCTAssertThrowsError(try ReadingTranslation.preparedText(String(repeating: "a", count: 24_001)))
        XCTAssertThrowsError(try ReadingTranslation.preparedText("password=my-secret-password"))
    }

    func testOnDeviceTranslationPreservesNodeOrderAndTargetLanguage() {
        let segments = ["The river flows through the city.", "城市公园位于美丽的河畔。", "2026", "The sky is blue today."]
        XCTAssertEqual(DevicePageTranslation.batches(segments, target: .english), [[1]])
        XCTAssertEqual(DevicePageTranslation.batches(segments, target: .simplifiedChinese), [[0, 3]])
        XCTAssertEqual(DevicePageTranslation.batches(segments, target: .traditionalChinese), [[0, 3], [1]])
    }

    func testPageTranslationDefaultMigration() {
        XCTAssertEqual(PageTranslationMethod.allCases, [.local, .ai, .google])
        for saved in [nil, "ask", "local", "unknown"] {
            defaults.set(saved, forKey: "browser.pageTranslationMethod")
            XCTAssertEqual(BrowserSettings(defaults: defaults).pageTranslationMethod, .local)
        }
        for saved in ["inline", "reader", "assistant", "ai"] {
            defaults.set(saved, forKey: "browser.pageTranslationMethod")
            XCTAssertEqual(BrowserSettings(defaults: defaults).pageTranslationMethod, .ai)
        }
        BrowserSettings(defaults: defaults).pageTranslationMethod = .google
        XCTAssertEqual(BrowserSettings(defaults: defaults).pageTranslationMethod, .google)
    }

    func testGooglePageTranslationRequestAndCompleteResponse() throws {
        let input = ["First", "Second"]
        let request = try GooglePageTranslation.request(input, target: "zh-CN", key: "fixture-key")
        XCTAssertEqual(request.url?.absoluteString, "https://translation.googleapis.com/language/translate/v2")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Goog-Api-Key"), "fixture-key")
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["target", "q", "format"])
        XCTAssertEqual(json["target"] as? String, "zh-CN")
        XCTAssertEqual(json["format"] as? String, "text")
        XCTAssertEqual(json["q"] as? [String], input)
        for key in ["", "bad\nkey"] {
            XCTAssertThrowsError(try GooglePageTranslation.request(input, target: "en", key: key))
        }
        XCTAssertThrowsError(try GooglePageTranslation.request(Array(repeating: "a", count: 129), target: "en", key: "test"))
        let data = Data(#"{"data":{"translations":[{"translatedText":"甲"},{"translatedText":"乙"}]}}"#.utf8)
        XCTAssertEqual(try GooglePageTranslation.decode(data, count: 2), ["甲", "乙"])
        XCTAssertThrowsError(try GooglePageTranslation.decode(data, count: 3))
        XCTAssertThrowsError(try GooglePageTranslation.decode(Data(#"{"error":{"code":403}}"#.utf8), count: 1))
    }

    func testWebTranslationAcceptsOnlyCompleteJSONBlocks() throws {
        let wrapped = """
        ```json
        {
          "translations": [
            "港口博物馆",
            "新展厅于周六上午 9:30 开放，最后入场时间为下午 4:15。",
            "成人门票每张 18.50 美元，12 岁以下儿童免费入场。",
            "博物馆周一开放，但咖啡厅不营业。",
            "您无需打印门票，在 B 口出示二维码即可。",
            "交通指引与无障碍设施"
          ]
        }
        ```
        """
        let result = try ReadingTranslation.decodeSegments(wrapped, count: 6)
        XCTAssertEqual(result, ["港口博物馆", "新展厅于周六上午 9:30 开放，最后入场时间为下午 4:15。", "成人门票每张 18.50 美元，12 岁以下儿童免费入场。", "博物馆周一开放，但咖啡厅不营业。", "您无需打印门票，在 B 口出示二维码即可。", "交通指引与无障碍设施"])
        let plain = #"{"translations":["甲","乙"]}"#
        XCTAssertEqual(try ReadingTranslation.decodeSegments("```\r\n\(plain)\r\n```", count: 2), ["甲", "乙"])
        for invalid in ["说明\n" + wrapped, wrapped + "\n说明", wrapped + "\n" + wrapped,
                        "```json\n\(plain)", "```xml\n\(plain)\n```", "```json\n{}\n```"] {
            XCTAssertThrowsError(try ReadingTranslation.decodeSegments(invalid, count: 6))
        }
        XCTAssertThrowsError(try ReadingTranslation.decodeSegments(wrapped, count: 5))
    }

    func testPageTranslationRequiresCompleteOrderedText() throws {
        XCTAssertEqual(try ReadingTranslation.decodeSegments(#"{"translations":["甲","乙"]}"#, count: 2), ["甲", "乙"])
        for value in [#"{"translations":["甲"]}"#, #"{"translations":["甲","乙"],"html":"x"}"#,
                      #"{"translations":["甲"," "]}"#, #"{"translations":[1,2]}"#] {
            XCTAssertThrowsError(try ReadingTranslation.decodeSegments(value, count: 2))
        }
    }

    func testStrictModelPlanRejectsScriptAndNewURLs() throws {
        XCTAssertEqual(try BrowserPlanDecoder.decode("{\"steps\":[{\"kind\":\"groupTabs\",\"name\":\"研究\"}]}").first?.kind, .groupTabs)
        for text in ["{\"steps\":[{\"kind\":\"eval\"}]}", "{\"steps\":[{\"kind\":\"openURLs\",\"urls\":[\"https://evil.example\"]}]}", "{\"steps\":[],\"script\":\"x\"}", "{\"steps\":[{\"kind\":\"closeTabs\",\"name\":1}]}"] {
            XCTAssertThrowsError(try BrowserPlanDecoder.decode(text))
        }
    }

    func testConfirmedGroupAndWorkspaceExecuteOnceWithReadback() async throws {
        let browser = session(), executor = BrowserOperationExecutor()
        let tab = try await loaded(browser)
        let plan = try BrowserOperationPlan(browser: browser, selected: [tab.id], urls: [], steps: [
            BrowserOperationStep(kind: .groupTabs, name: "研究分组"), BrowserOperationStep(kind: .saveWorkspace, name: "研究工作区")])
        do { try await executor.execute(plan, in: browser, confirmed: false); XCTFail("必须先确认") } catch { }
        XCTAssertTrue(browser.groups.isEmpty)
        try await executor.execute(plan, in: browser, confirmed: true)
        XCTAssertEqual(executor.completedSteps, 2)
        XCTAssertEqual(browser.groups.first?.name, "研究分组")
        XCTAssertEqual(browser.visibleTabs.count, 1)
        XCTAssertEqual(browser.visibleTabs.first?.groupID, browser.groups.first?.id)
        let restored = WorkspaceStore(persistenceURL: folder.appendingPathComponent("workspaces.json"))
        XCTAssertEqual(restored.workspaces.first?.urls, [tab.url!])
        do { try await executor.execute(plan, in: browser, confirmed: true); XCTFail("同一计划不能重放") } catch { }
        XCTAssertEqual(executor.completedSteps, 0, "被拒绝的新请求不能沿用上次的完成步数")
        tab.stop()
    }

    func testOperationRejectsCrossWindowModeNavigationAndExpiration() async throws {
        let browser = session(), executor = BrowserOperationExecutor()
        let tab = try await loaded(browser)
        let now = Date()
        let plan = try BrowserOperationPlan(browser: browser, selected: [tab.id], urls: [], steps: [BrowserOperationStep(kind: .closeTabs)], now: now)
        do { try await executor.execute(plan, in: session(), confirmed: true); XCTFail("不允许跨窗口") } catch { }
        do { try await executor.execute(plan, in: browser, confirmed: true, now: now.addingTimeInterval(301)); XCTFail("不允许过期") } catch { }
        browser.switchProfile(to: .privateMode)
        do { try await executor.execute(plan, in: browser, confirmed: true); XCTFail("不允许跨模式") } catch { }
        browser.switchProfile(to: .standard)
        tab.reload(); try await waitUntil { !tab.isLoading }
        do { try await executor.execute(plan, in: browser, confirmed: true); XCTFail("导航后需要重新确认") } catch { }
        XCTAssertEqual(browser.standardTabs.first?.id, tab.id)
        tab.stop()
    }

    func testPlanRejectsUnknownTabsAndInvalidStepOrder() throws {
        let browser = session(), id = browser.activeTabID!
        XCTAssertThrowsError(try BrowserOperationPlan(browser: browser, selected: [UUID()], urls: [], steps: [BrowserOperationStep(kind: .closeTabs)]))
        XCTAssertThrowsError(try BrowserOperationPlan(browser: browser, selected: [id], urls: [], steps: [.init(kind: .reloadTabs), .init(kind: .closeTabs)]))
        XCTAssertThrowsError(try BrowserOperationPlan(browser: browser, selected: [], urls: [URL(string: "javascript:alert(1)")!], steps: [.init(kind: .openURLs)]))
    }

    func testWatchSignalsRequireUnambiguousValues() {
        XCTAssertEqual(WatchObservation.price("现价 1,299.50 元"), .price("CNY", 129950))
        XCTAssertEqual(WatchObservation.price("EUR 1.299,50"), .price("EUR", 129950))
        XCTAssertEqual(WatchObservation.price("US$20.00 USD 20.00"), .price("USD", 2000))
        XCTAssertNil(WatchObservation.price("USD 50 EUR 50"))
        XCTAssertNil(WatchObservation.price("原价 ¥200 现价 ¥160"))
        XCTAssertNil(WatchObservation.price("USD 2.1.10"))
        XCTAssertNil(WatchObservation.price("USD 0"))
        XCTAssertNil(WatchObservation.stock("缺货 / 有货"))
        XCTAssertNil(WatchObservation.stock("预计明天有货"))
        XCTAssertEqual(WatchObservation.stock("Not in stock"), .inventory(false))
        XCTAssertTrue(WatchObservation.inventory(true).shouldNotify(after: .inventory(false)))
        XCTAssertFalse(WatchObservation.inventory(false).shouldNotify(after: .inventory(true)))
        XCTAssertFalse(WatchObservation.price("USD", 100).shouldNotify(after: .price("EUR", 200)))
        XCTAssertFalse(WatchObservation.price("USD", 300).shouldNotify(after: .price("USD", 200)))
        XCTAssertTrue(WatchObservation.status(404).shouldNotify(after: .status(200)))
        XCTAssertTrue(WatchObservation.status(503).shouldNotify(after: .status(404)))
        XCTAssertTrue(WatchObservation.status(200).shouldNotify(after: .status(503)))
        XCTAssertTrue(WatchObservation.status(404).shouldNotify(after: nil))
        XCTAssertFalse(WatchObservation.status(503).shouldNotify(after: .status(503)))
    }

    func testStatusWatchNotifiesOnFailureAndRecoveryOnlyOnce() async throws {
        let browser = session(), watch = ForegroundPageWatch()
        let tab = try await loaded(browser, path: "/watch-status/" + UUID().uuidString)
        defer { watch.stop() }
        watch.start(tab: tab, interval: 300, kind: .status)
        for (index, code) in [200, 404, 404, 503, 200, 200].enumerated() {
            if index > 0 { watch.checkNow() }
            try await waitUntil { watch.checks == index + 1 || watch.error != nil }
            XCTAssertNil(watch.error)
            if watch.error != nil { return }
            XCTAssertEqual(watch.changed, [1, 3, 4].contains(index))
            XCTAssertEqual(watch.linkUnavailable, code >= 400)
            XCTAssertEqual(watch.summary, "HTTP \(code)")
        }
    }

    func testSavedWatchKeepsAlertThroughRepeatedSampleUntilAcknowledged() async throws {
        let browser = session()
        browser.setWindowForeground(true)
        let tab = try await loaded(browser, path: "/watch-status/" + UUID().uuidString)
        let tasks = browser.pageWatches
        tasks.add(tab, interval: 300, kind: .status)
        try await waitUntil { tasks.items.first?.checks == 1 }
        XCTAssertEqual(tasks.items.first?.summary, "HTTP 200")
        for count in 2...3 {
            tasks.checkNow(tab.id)
            try await waitUntil { tasks.items.first?.checks == count }
            XCTAssertEqual(tasks.items.first?.summary, "HTTP 404")
            XCTAssertEqual(tasks.items.first?.changed, true)
        }
        tasks.acknowledge(tab.id)
        XCTAssertEqual(tasks.items.first?.changed, false)
        let reloaded = SavedPageWatches(window: browser.windowID, defaults: defaults)
        XCTAssertEqual(reloaded.items.first?.changed, false)
        XCTAssertEqual(reloaded.items.first?.summary, "HTTP 404")
    }

    func testSavedWatchesPauseRecoverAndKeepPrivatePagesOut() async throws {
        let browser = session()
        browser.setWindowForeground(true)
        let first = try await loaded(browser, path: "/watch-product")
        let tasks = browser.pageWatches
        tasks.add(first, interval: 300, kind: .price)
        try await waitUntil { tasks.items.first?.checks == 1 }
        XCTAssertFalse(tasks.canAdd(first))
        _ = browser.newTab()
        let second = try await loaded(browser)
        tasks.add(second, interval: 60, kind: .page)
        try await waitUntil { tasks.items.last?.checks == 1 && tasks.items.count == 2 }
        tasks.setPaused(true, id: first.id, tabs: browser.standardTabs)
        let recovered = SavedPageWatches(window: browser.windowID, defaults: defaults)
        XCTAssertEqual(recovered.items.count, 2)
        XCTAssertTrue(recovered.items.allSatisfy(\.paused))
        let data = try XCTUnwrap(defaults.data(forKey: "browser.page-watches.v1." + browser.windowID.uuidString))
        XCTAssertFalse(String(decoding: data, as: UTF8.self).contains("watch-product"))
        browser.setWindowForeground(false)
        tasks.checkNow(second.id)
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertEqual(tasks.items.last?.checks, 1)
        browser.setWindowForeground(true)
        try await waitUntil { tasks.items.last?.checks == 2 }
        XCTAssertEqual(tasks.items.first?.checks, 1)
        tasks.setPaused(false, id: first.id, tabs: browser.standardTabs)
        try await waitUntil { tasks.items.first?.checks == 2 }
        browser.switchProfile(to: .privateMode)
        let privateTab = try await loaded(browser)
        tasks.add(privateTab, interval: 300, kind: .status)
        XCTAssertEqual(tasks.items.count, 2)
        browser.switchProfile(to: .standard)
        browser.close(first.id)
        XCTAssertEqual(tasks.items.map(\.id), [second.id])
        tasks.remove(second.id)
        XCTAssertTrue(tasks.items.isEmpty)
        XCTAssertTrue(SavedPageWatches(window: browser.windowID, defaults: defaults).items.isEmpty)
    }

    func testWatchRefusesToOverwriteEdits() async throws {
        let browser = session(), watch = ForegroundPageWatch()
        let tab = try await loaded(browser)
        watch.start(tab: tab, interval: 300)
        defer { watch.stop() }
        try await waitUntil { watch.waiting }
        _ = try await tab.webView.evaluateJavaScript("document.body.dispatchEvent(new Event('input',{bubbles:true}));true")
        watch.checkNow()
        try await waitUntil { !watch.running }
        XCTAssertNotNil(watch.error)
        XCTAssertEqual(watch.checks, 1)
    }

    func testWatchImmediatePriceInventoryAndStatus() async throws {
        let browser = session(), watch = ForegroundPageWatch()
        let tab = try await loaded(browser, path: "/watch-product")
        defer { watch.stop(); tab.stop() }
        for kind in [ForegroundPageWatch.Kind.price, .inventory, .status] {
            _ = try await tab.webView.evaluateJavaScript("document.querySelector('main').innerText='USD 25.50 · Not in stock'")
            watch.start(tab: tab, interval: 3600, kind: kind)
            try await waitUntil { watch.waiting || watch.error != nil }
            XCTAssertNil(watch.error)
            XCTAssertFalse(watch.changed)
            if kind == .price { XCTAssertEqual(watch.summary, "USD 25.50") }
            if kind == .status { XCTAssertEqual(watch.summary, "HTTP 200") }
            watch.checkNow()
            try await waitUntil { watch.checks == 2 || watch.error != nil }
            XCTAssertNil(watch.error)
            XCTAssertEqual(watch.changed, kind != .status)
            if kind == .price { XCTAssertEqual(watch.summary, "USD 19.99") }
            watch.stop()
        }
        watch.reset()
        XCTAssertNil(watch.summary)
        XCTAssertEqual(watch.checks, 0)
    }

    func testForegroundWatchReadsStopsAndRejectsSensitivePage() async throws {
        let browser = session(), watch = ForegroundPageWatch()
        let tab = try await loaded(browser)
        watch.start(tab: tab, interval: 60)
        try await waitUntil { watch.checks == 1 }
        XCTAssertTrue(watch.running)
        watch.stop()
        XCTAssertFalse(watch.running)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(watch.checks, 1)
        _ = try await loaded(browser, path: "/sensitive")
        watch.start(tab: tab, interval: 60)
        try await waitUntil { watch.error != nil }
        XCTAssertFalse(watch.running)
        watch.start(tab: tab, interval: 0.1)
        XCTAssertFalse(watch.running)
        tab.stop()
    }

    func testOversizedHTTPDownloadKeepsCapacityFailureReason() async throws {
        let manager = DownloadManager(directory: folder.appendingPathComponent("downloads"), background: false, defaults: defaults)
        await manager.retryStorage(); try await waitUntil { manager.isReady }
        var rules = DownloadTransferPreferences(); rules.maximumBytes = 100_000_000
        try manager.setTransferPreferences(rules)
        let id = try manager.start("http://127.0.0.1:8768/oversize.bin")
        try await waitUntil { manager.items.first { $0.id == id }?.state == .failed }
        let item = try XCTUnwrap(manager.items.first { $0.id == id })
        XCTAssertEqual(item.message, DownloadError.tooLarge.localizedDescription)
        XCTAssertFalse(FileManager.default.fileExists(atPath: manager.fileURL(item).path))
    }

    func testResumedDownloadKeepsOriginalNetworkAndSizePolicy() async throws {
        let manager = DownloadManager(directory: folder.appendingPathComponent("downloads"), background: false, defaults: defaults)
        await manager.retryStorage(); try await waitUntil { manager.isReady }
        var rules = DownloadTransferPreferences(); rules.maximumBytes = 500_000_000; rules.allowsCellular = false
        try manager.setTransferPreferences(rules)
        let id = try manager.start("http://127.0.0.1:8768/slow.bin")
        try await waitUntil { manager.items.first { $0.id == id }!.received > 0 }
        manager.pause(id); try await waitUntil { manager.items.first { $0.id == id }?.state == .paused }
        rules.maximumBytes = 100_000_000; rules.allowsCellular = true; try manager.setTransferPreferences(rules)
        try manager.resume(id)
        try await waitUntil { manager.items.first { $0.id == id }?.state == .completed }
        XCTAssertEqual(manager.items.first { $0.id == id }?.maximumBytes, 500_000_000)
        XCTAssertEqual(manager.items.first { $0.id == id }?.transferPreferences?.allowsCellular, false)
    }

    func testDownloadRulesCapturedPerTaskAndPersisted() async throws {
        let manager = DownloadManager(directory: folder.appendingPathComponent("downloads"), background: false, defaults: defaults)
        await manager.retryStorage(); try await waitUntil { manager.isReady }
        var rules = DownloadTransferPreferences(); rules.maximumBytes = 500_000_000
        rules.allowsCellular = false; rules.allowsExpensive = false; rules.allowsConstrained = false
        try manager.setTransferPreferences(rules)
        let request = rules.request(for: URL(string: "https://example.com/file")!)
        XCTAssertFalse(request.allowsCellularAccess); XCTAssertFalse(request.allowsExpensiveNetworkAccess); XCTAssertFalse(request.allowsConstrainedNetworkAccess)
        let id = try manager.start("http://127.0.0.1:8768/download.bin")
        rules.maximumBytes = 100_000_000; try manager.setTransferPreferences(rules)
        XCTAssertEqual(manager.items.first { $0.id == id }?.maximumBytes, 500_000_000)
        try await waitUntil { manager.items.first { $0.id == id }?.state == .completed }
        let item = try XCTUnwrap(manager.items.first { $0.id == id })
        XCTAssertEqual(try DownloadManager.hashFile(manager.fileURL(item)), item.sha256)
        let restored = DownloadManager(directory: folder.appendingPathComponent("downloads"), background: false, defaults: defaults)
        await restored.retryStorage(); try await waitUntil { restored.isReady }
        XCTAssertEqual(restored.transferPreferences.maximumBytes, 100_000_000)
        XCTAssertEqual(restored.items.first { $0.id == id }?.maximumBytes, 500_000_000)
        let tooLarge = DownloadPlan(urls: [URL(string: "http://127.0.0.1:8768/download.bin")!], size: 100_000_001)
        XCTAssertThrowsError(try manager.start(tooLarge))
    }
}
