import XCTest
import UIKit
import WebKit
@testable import BrowserKit

@MainActor
final class WorkspaceAndDownloadTests: XCTestCase {
    private func showTab(_ tab: BrowserTab) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let controller = UIViewController()
        window.rootViewController = controller
        window.makeKeyAndVisible()
        let view = tab.webView
        view.frame = controller.view.bounds
        controller.view.addSubview(view)
        return window
    }

    func testWebsiteDataClearRemovesCookiesAndPreservesBookmarks() async throws {
        let store = BrowserDataStore(persistenceURL: nil)
        _ = store.toggleBookmark(title: "保留收藏", url: URL(string: "https://example.com")!, isPrivate: false)
        let browser = BrowserSession(dataStore: store)
        let cookie = try XCTUnwrap(HTTPCookie(properties: [.domain: "aegis-test.example", .path: "/", .name: "session-test", .value: "synthetic"]))
        await WKWebsiteDataStore.default().httpCookieStore.setCookie(cookie)
        await browser.clearWebsiteData()
        let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        XCTAssertFalse(cookies.contains { $0.name == "session-test" })
        XCTAssertEqual(store.bookmarks.count, 1)
        XCTAssertTrue(browser.workspaceStore.sessionURLs.isEmpty)
    }

    func testLivePageSnapshotOmitsHiddenAndFormText() async throws {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        let tab = try XCTUnwrap(browser.activeTab)
        let window = try showTab(tab)
        defer { window.isHidden = true }
        tab.load(URL(string: "http://127.0.0.1:8768/article")!)
        try await waitUntil { tab.url?.path == "/article" && !tab.isLoading }
        _ = try await tab.webView.evaluateJavaScript("""
            document.querySelector('main').insertAdjacentHTML('beforeend',
                '<p style=display:none>HIDDEN_SENTINEL</p><input value=FORM_SENTINEL>' +
                '<form>CONTROL_MARK</form><div role=button>CONTROL_MARK</div><button>CONTROL_MARK</button>' +
                '<header translate=no>CONTROL_MARK</header><small class=notranslate>CONTROL_MARK</small>' +
                '<div role=toolbar>CONTROL_MARK</div><p>Children under 12 enter free.</p>')
        """)
        let snapshot = try await tab.snapshot()
        XCTAssertTrue(snapshot.text.contains("12 公顷"))
        XCTAssertFalse(snapshot.text.contains("HIDDEN_SENTINEL"))
        XCTAssertFalse(snapshot.text.contains("FORM_SENTINEL"))
        XCTAssertFalse(snapshot.text.contains("CONTROL_MARK"))
        XCTAssertTrue(snapshot.text.contains("Children under 12 enter free."))
        tab.stop()
    }

    func testPageTranslationOnlyMutatesUnchangedVisibleText() async throws {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        let tab = try XCTUnwrap(browser.activeTab)
        let window = try showTab(tab)
        defer { window.isHidden = true; browser.closeWindow() }
        tab.load(URL(string: "http://127.0.0.1:8768/article")!)
        try await waitUntil { tab.url?.path == "/article" && !tab.isLoading }
        let view = tab.webView
        _ = try await view.evaluateJavaScript("""
            document.body.insertAdjacentHTML("beforeend",
                '<div hidden>SECRET</div><div contenteditable>SECRET</div><div translate=NO>SECRET</div><form>SECRET</form>' +
                '<div class="notranslate"><span>SECRET</span></div><div role=searchbox>SECRET</div><div role=combobox>SECRET</div>' +
                '<math><mi>SECRET</mi></math><datalist><option>SECRET</option></datalist>');
            window.originalLink = document.querySelector('a'); true;
        """)
        let draft = try await tab.pageTranslation()
        XCTAssertFalse(draft.segments.joined().contains("SECRET"))
        XCTAssertFalse(draft.segments.joined().contains("private form text"))
        _ = try await view.evaluateJavaScript("document.querySelector('p').textContent = '内容变化'")
        do { try await tab.checkPageTranslation(draft, applying: draft.segments.map { _ in "错位" }); XCTFail("已变更") }
        catch { XCTAssertTrue(error is PageSnapshotError) }
        let changed = try await tab.pageTranslation()
        _ = try await view.evaluateJavaScript("document.querySelector('h1').className = 'notranslate'")
        do { try await tab.checkPageTranslation(changed); XCTFail("新增的禁译标记应阻止发送") }
        catch { XCTAssertTrue(error is PageSnapshotError) }
        _ = try await view.evaluateJavaScript("document.querySelector('h1').className = ''")
        let page = try await tab.pageTranslation()
        try await tab.checkPageTranslation(page)
        let output = page.segments.map { "<b>" + $0 + "</b>" }
        try await tab.checkPageTranslation(page, applying: output, language: "English")
        XCTAssertTrue(tab.hasPageTranslation)
        let record = try await tab.translatedReading()
        XCTAssertEqual(record.text, page.segments.joined(separator: "\n"))
        XCTAssertEqual(record.translation, output.joined(separator: "\n"))
        XCTAssertEqual(record.translationLanguage, "English")
        let inert = try await view.evaluateJavaScript("""
            document.querySelector('h1').textContent === '<b>城市绿地观察</b>' && !document.querySelector('b') &&
            window.originalLink === document.querySelector('a') && !window.restorePage && !window.pageDraft
        """)
        XCTAssertTrue(inert as? Bool == true)
        _ = try await view.evaluateJavaScript("document.querySelector('p').firstChild.data = '新鲜内容'")
        do { _ = try await tab.translatedReading(); XCTFail("正文已变化，不应返回过期译文") }
        catch { XCTAssertTrue(error is PageSnapshotError) }
        try await tab.restorePageTranslation()
        let restored = try await view.evaluateJavaScript("""
            document.querySelector('h1').textContent === '城市绿地观察' &&
            document.querySelector('p').textContent === '新鲜内容' && window.originalLink === document.querySelector('a')
        """)
        XCTAssertTrue(restored as? Bool == true)
        XCTAssertFalse(tab.hasPageTranslation)
        let old = try await tab.pageTranslation()
        tab.reload()
        try await waitUntil { tab.url?.path == "/article" && !tab.isLoading }
        do { try await tab.checkPageTranslation(old, applying: output); XCTFail("同地址新页面不能沿用旧快照") }
        catch { XCTAssertTrue(error is PageSnapshotError) }
    }

    func testLongPageTranslationIsCompleteOrRejectedBeforeSending() async throws {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        let tab = try XCTUnwrap(browser.activeTab)
        let window = try showTab(tab)
        defer { window.isHidden = true; browser.closeWindow() }
        tab.load(URL(string: "http://127.0.0.1:8768/long-article")!)
        try await waitUntil { tab.url?.path == "/long-article" && !tab.isLoading }
        let view = tab.webView
        let page = try await tab.pageTranslation()
        XCTAssertEqual(page.segments.filter { $0 == "合成长页面滚动验收。" }.count, 150)
        try await tab.checkPageTranslation(page, applying: page.segments.indices.map { "Segment " + String($0) })
        let translated = try await view.evaluateJavaScript("document.querySelector('main').lastElementChild.textContent")
        XCTAssertEqual(translated as? String, "Segment 152")
        try await tab.restorePageTranslation()
        let original = try await view.evaluateJavaScript("document.querySelector('main').lastElementChild.textContent")
        XCTAssertEqual(original as? String, "合成长页面滚动验收。")
        for text in ["'文'.repeat(24001)", "'<span>文</span>'.repeat(1201)"] {
            _ = try await view.evaluateJavaScript("document.body.innerHTML = " + text + "; true")
            do { _ = try await tab.pageTranslation(); XCTFail("不应发送被截断的正文") }
            catch PageSnapshotError.tooLarge { }
        }
    }

    func testPrivateReadAndBookmarkRequireConsentWithoutHistoryOrSessionLeak() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let dataFile = folder.appendingPathComponent("data.json")
        let windowFile = folder.appendingPathComponent("windows.json")
        let store = BrowserDataStore(persistenceURL: dataFile)
        let windows = BrowserWindowStore(persistenceURL: windowFile)
        let browser = BrowserSession(dataStore: store, windowStore: windows)
        browser.switchProfile(to: .privateMode)
        let tab = try XCTUnwrap(browser.activeTab)
        let window = try showTab(tab)
        defer { window.isHidden = true }
        let url = URL(string: "http://127.0.0.1:8768/article?case=private-consent-test")!
        tab.load(url)
        try await waitUntil { tab.url == url && !tab.isLoading }
        do { _ = try await tab.snapshot(); XCTFail("未经明确读取不应访问私密正文") }
        catch { XCTAssertTrue(error is PageSnapshotError) }
        let snapshot = try await tab.snapshot(privateReadConfirmed: true)
        XCTAssertTrue(snapshot.text.contains("12 公顷"))
        XCTAssertFalse(snapshot.text.contains("private form text"))
        browser.toggleBookmark()
        XCTAssertTrue(store.bookmarks.isEmpty)
        browser.persistSession()
        XCTAssertTrue(store.history.isEmpty)
        let before = try Data(contentsOf: windowFile)
        XCTAssertNil(before.range(of: Data("private-consent-test".utf8)))
        browser.toggleBookmark(privateSaveConfirmed: true)
        XCTAssertEqual(BrowserDataStore(persistenceURL: dataFile).bookmarks.first?.url, url.absoluteString)
        XCTAssertTrue(BrowserDataStore(persistenceURL: dataFile).history.isEmpty)
        browser.persistSession()
        XCTAssertNil(try Data(contentsOf: windowFile).range(of: Data("private-consent-test".utf8)))
        let restored = BrowserSession(dataStore: store, windowID: browser.windowID,
                                      windowStore: BrowserWindowStore(persistenceURL: windowFile))
        XCTAssertTrue(restored.privateTabs.isEmpty)
        XCTAssertEqual(restored.profile, .standard)
        tab.load(URL(string: "http://127.0.0.1:8768/sensitive")!)
        try await waitUntil { tab.url?.path == "/sensitive" && !tab.isLoading }
        do { _ = try await tab.snapshot(privateReadConfirmed: true); XCTFail("私密授权不能跳过敏感表单保护") }
        catch { XCTAssertEqual(error.localizedDescription, PageSnapshotError.sensitive.localizedDescription) }
        tab.stop()
    }

    func testBookmarkLinkCheckUsesActualHTTPStatus() async throws {
        let good = await BookmarkLinkChecker.check(id: UUID(), title: "有效", url: URL(string: "http://127.0.0.1:8768/article")!)
        let missing = await BookmarkLinkChecker.check(id: UUID(), title: "失效", url: URL(string: "http://127.0.0.1:8768/missing")!)
        XCTAssertEqual(good.status, .reachable)
        XCTAssertEqual(missing.status, .missing)
    }

    func testHTTPDownloadPauseResumeHashMismatchAndCancel() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let manager = DownloadManager(directory: directory, background: false)
        await manager.retryStorage()
        try await waitUntil { manager.isReady }
        let id = try manager.start("http://127.0.0.1:8768/slow.bin")
        try await waitUntil { manager.items.first { $0.id == id }!.received > 0 }
        manager.pause(id)
        try await waitUntil { manager.items.first { $0.id == id }!.state == .paused }
        try manager.resume(id)
        try await waitUntil { manager.items.first { $0.id == id }!.state == .completed }
        let file = try XCTUnwrap(manager.items.first { $0.id == id })
        XCTAssertEqual(try DownloadManager.hashFile(manager.fileURL(file)), file.sha256)
        let bad = try manager.start("http://127.0.0.1:8768/download.bin", expectedSHA256: String(repeating: "0", count: 64))
        try await waitUntil { manager.items.first { $0.id == bad }!.state == .failed }
        XCTAssertFalse(FileManager.default.fileExists(atPath: manager.fileURL(manager.items.first { $0.id == bad }!).path))
        let cancelled = try manager.start("http://127.0.0.1:8768/slow.bin")
        manager.cancel(cancelled)
        XCTAssertEqual(manager.items.first { $0.id == cancelled }?.state, .cancelled)
    }

    private func waitUntil(_ predicate: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(20)
        while !predicate() && Date() < deadline { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertTrue(predicate(), "真实 HTTP 操作未在 20 秒内达到预期状态")
    }

    func testSharedTrackingRulesCompileInWebKit() async throws {
        let rules = try await TrackingProtection.shared.ruleList()
        XCTAssertTrue(rules.identifier.hasPrefix("aegis-trackers-"))
    }
    func testWorkspaceRoundTripStripsSensitiveParametersAndPreservesSearch() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let url = directory.appendingPathComponent("workspaces.json")
        let store = WorkspaceStore(persistenceURL: url)
        let saved = try store.save(name: "研究", urls: [URL(string: "https://example.com/search?q=swift&utm_source=feed&token=secret#details")!])
        XCTAssertEqual(saved.urls[0].absoluteString, "https://example.com/search?q=swift")
        try store.saveSession(urls: saved.urls)
        let restarted = WorkspaceStore(persistenceURL: url)
        XCTAssertEqual(restarted.workspaces, [saved])
        XCTAssertEqual(restarted.sessionURLs, saved.urls)
        XCTAssertThrowsError(try store.save(name: "无效", urls: [URL(string: "file:///private/data")!]))
    }

    func testWorkspaceRenameExportPreviewImportAndRemove() throws {
        let original = WorkspaceStore()
        let saved = try original.save(name: "原名", urls: [URL(string: "https://example.com/article?token=secret")!])
        try original.rename(saved.id, to: "新名称")
        let preview = try WorkspaceStore.previewImport(original.exportData())
        XCTAssertEqual(preview.first?.name, "新名称")
        XCTAssertEqual(preview.first?.urls.first?.absoluteString, "https://example.com/article")
        let destination = WorkspaceStore()
        try destination.importWorkspaces(preview)
        XCTAssertNotEqual(destination.workspaces.first?.id, saved.id)
        try destination.remove(destination.workspaces[0].id)
        XCTAssertTrue(destination.workspaces.isEmpty)
        XCTAssertThrowsError(try WorkspaceStore.previewImport(Data("[]".utf8)))
    }

    func testPrivateWorkspaceRequiresSaveConfirmationAndRestoresIntoPrivateTabs() throws {
        let workspaces = WorkspaceStore()
        let saved = try workspaces.save(name: "测试", urls: [URL(string: "https://example.com")!])
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), workspaceStore: workspaces)
        let first = browser.standardTabs[0].id
        let opened = browser.restoreWorkspace(saved)
        XCTAssertEqual(opened.count, 1)
        XCTAssertTrue(browser.standardTabs.contains { $0.id == first })
        browser.switchProfile(to: .privateMode)
        XCTAssertThrowsError(try browser.saveWorkspace(name: "私密"))
        let regularCount = browser.standardTabs.count
        let restored = browser.restoreWorkspace(saved)
        XCTAssertEqual(restored.count, 1)
        XCTAssertEqual(browser.standardTabs.count, regularCount)
        XCTAssertEqual(browser.activeTab?.profile, .privateMode)
        let privateSaved = try browser.saveWorkspace(name: "主动保存私密标签", privateSaveConfirmed: true)
        XCTAssertEqual(privateSaved.urls, saved.urls)
    }

    func testDownloadValidationRejectsDangerousTargetsAndNormalizesFilename() throws {
        for input in ["file:///etc/passwd", "javascript:alert(1)", "https://user:pass@example.com/a", "http://paypal.example.top/login/paypal"] {
            XCTAssertThrowsError(try DownloadManager.validatedURL(input))
        }
        XCTAssertEqual(try DownloadManager.validatedURL("https://example.com/a?utm_source=x").absoluteString, "https://example.com/a")
        XCTAssertEqual(DownloadManager.safeFilename("../../report.txt"), "report.txt")
        XCTAssertEqual(DownloadManager.safeFilename(".."), "download.bin")
        let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: temporary) }
        try Data("abc".utf8).write(to: temporary)
        XCTAssertEqual(try DownloadManager.hashFile(temporary), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
    }
}
