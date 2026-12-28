import AccessKit
@testable import BrowserKit
import WebKit
import Network
import Synchronization
import UIKit
import XCTest
@testable import Aegis

@MainActor
final class AccessNavigationRecoveryTests: XCTestCase {
    func testManualReloadRefusesUnsafeFailureAndCompletedRequestWithoutInventingGet() throws {
        for failed in [false, true] {
            for variant in ["POST", "body", "stream", "Authorization", "history"] {
                let tab = makeTab()
                var request = URLRequest(url: URL(string: "https://manual-reload.invalid/" + variant)!)
                if variant == "POST" { request.httpMethod = "POST"; request.httpBody = Data("original=one".utf8) }
                if variant == "body" { request.httpBody = Data("body".utf8) }
                if variant == "stream" { request.httpBodyStream = InputStream(data: Data("stream".utf8)) }
                if variant == "Authorization" { request.setValue("Bearer fixture", forHTTPHeaderField: "Authorization") }
                tab.load(request)
                if variant == "history" {
                    tab.adoptPolicyMainFrameNavigationForTests(url: try XCTUnwrap(request.url),
                        method: "GET", hasReplayableBody: true)
                }
                if failed { deliver(tab) }
                else { tab.commitPendingMainFrameForTests(); tab.webView(tab.webView, didFinish: tab.currentNavigationForTests) }
                let identity = tab.currentAttemptIDForTests, view = tab.webView, store = tab.websiteDataStore
                let loadError = tab.loadingError
                XCTAssertNil(tab.safeRouteReloadRequest)
                tab.reload() // Actual toolbar, banner and Cmd-R implementation entry.
                XCTAssertNil(tab.safeRouteReloadRequest, "\(variant), failure=\(failed)")
                XCTAssertEqual(tab.currentAttemptIDForTests, identity, "Refusal must not create a forged GET attempt")
                XCTAssertTrue(tab.webView === view); XCTAssertTrue(tab.websiteDataStore === store)
                XCTAssertTrue(tab.reloadRequiresResubmission)
                XCTAssertEqual(tab.loadingError, loadError)
                XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
                tab.stop()
            }
        }
    }

    func testReloadOpensAStoredURLBeforeFirstActivation() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let url = try await origin.redirectURL().deletingLastPathComponent().appendingPathComponent("reload-restored")
        let tab = coldRequestTab(profile: .standard)
        tab.prepareForRestore(url: url)
        XCTAssertFalse(tab.isResident)
        tab.reload()
        let window = try requestWindow(for: tab)
        defer { window.isHidden = true; tab.stop() }
        await waitUntil({ tab.committedMainFrameURL == url && !tab.isLoading }, timeout: 10)
        XCTAssertEqual(origin.receivedRequests.map(\.method), ["GET"])
        XCTAssertEqual(origin.receivedRequests.map(\.target), [url.path])
        XCTAssertEqual(tab.committedMainFrameURL, url)
        XCTAssertFalse(tab.reloadRequiresResubmission)
    }

    func testCancelledProvisionalGetDoesNotReplaceCommittedPost() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let original = root.appendingPathComponent("reload-cold-POST")
        let tab = coldRequestTab(profile: .standard)
        let window = try requestWindow(for: tab)
        defer { window.isHidden = true; tab.stop() }
        var request = URLRequest(url: original)
        request.httpMethod = "POST"
        request.httpBody = Data("test=original".utf8)
        tab.load(request)
        await waitUntil({ tab.liveCommittedDocumentURL == original && !tab.isLoading }, timeout: 10)
        XCTAssertEqual(origin.receivedRequests.first?.method, "POST")
        tab.adoptPolicyMainFrameNavigationForTests(url: root.appendingPathComponent("next"))
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: URLError(.cancelled))
        XCTAssertEqual(tab.requestedURL, original)
        XCTAssertEqual(tab.liveCommittedDocumentURL, original)
        tab.reload()
        XCTAssertTrue(tab.reloadRequiresResubmission)
    }

    func testSelectedSiteRemovalPreservesLiveFormInAnotherWindow() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let url = try await origin.redirectURL().deletingLastPathComponent().appendingPathComponent("reload-form")
        let first = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        let second = BrowserSession(dataStore: first.dataStore)
        defer { first.closeWindow(); second.closeWindow() }
        let tab = try XCTUnwrap(second.activeTab)
        let window = try await attachPage(tab, at: url)
        defer { window.isHidden = true }
        let view = tab.webView
        _ = try await view.evaluateJavaScript("document.body.innerHTML = '<input id=draft>'; document.getElementById('draft').value = 'unsent'")
        let store = try XCTUnwrap(first.activeTab).websiteDataStore
        let cookie = try XCTUnwrap(HTTPCookie(properties: [
            .domain: "erase.example", .path: "/", .name: "sample", .value: "ok"
        ]))
        await store.httpCookieStore.setCookie(cookie)
        let records = await store.dataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes())
        let selected = try XCTUnwrap(records.first { $0.displayName == "erase.example" })
        await first.clearWebsiteData(records: [selected])
        let remaining = await store.httpCookieStore.allCookies()
        XCTAssertFalse(remaining.contains { $0.domain == "erase.example" })
        XCTAssertTrue(second.activeTab === tab && tab.webView === view)
        let text = try await view.evaluateJavaScript("document.getElementById('draft').value")
        XCTAssertEqual(text as? String, "unsent")
    }

    func testReloadTargetsCommittedPageAfterSameHostProvisionalCancellation() async throws {
        for provisionalMethod in ["HEAD", "POST"] {
            let origin = try PreservingRedirectOrigin(status: 307)
            defer { origin.stop() }
            let root = try await origin.redirectURL().deletingLastPathComponent()
            let displayed = root.appendingPathComponent("reload-displayed")
            let provisional = root.appendingPathComponent("reload-cancelled")
            let tab = coldRequestTab(profile: .standard)
            let window = try await attachPage(tab, at: displayed)
            defer { window.isHidden = true; tab.stop() }
            tab.adoptPolicyMainFrameNavigationForTests(url: provisional, method: provisionalMethod,
                                                      hasReplayableBody: provisionalMethod == "POST")
            tab.webView(tab.webView, didFailProvisionalNavigation: nil,
                        withError: NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled))
            XCTAssertNil(tab.lastMainFrameFailure)
            XCTAssertEqual(tab.requestedURL, displayed)
            let evicted = await tab.suspendIfSafe()
            XCTAssertTrue(evicted)
            tab.reload()
            tab.webView.frame = window.bounds
            window.rootViewController?.view.addSubview(tab.webView)
            await waitUntil({ origin.receivedRequests.count >= 2 && !tab.isLoading }, timeout: 10)
            XCTAssertEqual(origin.receivedRequests.map(\.target), [displayed.path, displayed.path])
            XCTAssertEqual(origin.receivedRequests.map(\.method), ["GET", "GET"])
            XCTAssertFalse(tab.reloadRequiresResubmission)
        }
    }

    func testReloadRemovesTheSuspendedStateAfterWebViewEviction() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let url = try await origin.redirectURL().deletingLastPathComponent().appendingPathComponent("reload-evicted")
        let tab = coldRequestTab(profile: .standard)
        let window = try await attachPage(tab, at: url)
        defer { window.isHidden = true; tab.stop() }
        let evicted = await tab.suspendIfSafe()
        XCTAssertTrue(evicted)
        XCTAssertTrue(tab.isSuspended)
        XCTAssertFalse(tab.isResident)
        tab.reload()
        tab.webView.frame = window.bounds
        window.rootViewController?.view.addSubview(tab.webView)
        await waitUntil({ origin.receivedRequests.count >= 2 && !tab.isLoading }, timeout: 10)
        XCTAssertEqual(origin.receivedRequests.map(\.target), [url.path, url.path])
        XCTAssertTrue(tab.isResident)
        XCTAssertFalse(tab.isSuspended)
    }

    func testSameDocumentRouteChangesKeepOnlySafeDocumentsRefreshable() async throws {
        for route in ["pushState", "replaceState"] {
            for variant in ["GET", "POST", "Authorization"] {
                let origin = try PreservingRedirectOrigin(status: 307)
                defer { origin.stop() }
                let root = try await origin.redirectURL().deletingLastPathComponent()
                let source = root.appendingPathComponent("reload-spa-" + route)
                let target = root.appendingPathComponent("reload-spa-normalized")
                let tab = coldRequestTab(profile: .standard)
                let window = try requestWindow(for: tab)
                defer { window.isHidden = true; tab.stop() }
                var request = URLRequest(url: source)
                if variant == "POST" { request.httpMethod = "POST"; request.httpBody = Data("form=original".utf8) }
                if variant == "Authorization" { request.setValue("Bearer fixture", forHTTPHeaderField: "Authorization") }
                tab.load(request)
                await waitUntil({ !tab.isLoading && tab.webView.url == target }, timeout: 10)
                XCTAssertEqual(tab.requestedURL, target)
                XCTAssertEqual(origin.receivedRequests.count, 1)
                if variant == "GET" {
                    XCTAssertEqual(tab.websiteRouteControlURL, target, "\(route) must preserve the displayed site's controls")
                } else {
                    XCTAssertNil(tab.websiteRouteControlURL, "\(variant) must stay ineligible after \(route)")
                }
                if route == "replaceState" {
                    let evicted = await tab.suspendIfSafe()
                    XCTAssertTrue(evicted)
                    XCTAssertNil(tab.websiteRouteControlURL, "An evicted view cannot authorize a site choice")
                }
                tab.reload()
                if variant == "GET" {
                    tab.webView.frame = window.bounds
                    window.rootViewController?.view.addSubview(tab.webView)
                    await waitUntil({ !tab.isLoading && origin.receivedRequests.count == 2 }, timeout: 10)
                    XCTAssertEqual(origin.receivedRequests.map(\.target), [source.path, target.path])
                    XCTAssertEqual(origin.receivedRequests.map(\.method), ["GET", "GET"])
                    XCTAssertFalse(tab.reloadRequiresResubmission)
                } else {
                    XCTAssertTrue(tab.reloadRequiresResubmission)
                    XCTAssertEqual(origin.receivedRequests.count, 1)
                }
                XCTAssertNil(tab.loadingError)

                if variant == "GET" {
                    let view = tab.webView
                    let lateTarget = root.appendingPathComponent("reload-spa-after-finish")
                    _ = try await view.evaluateJavaScript("history.\(route)({}, '', '\(lateTarget.path)'); true")
                    await waitUntil({ view.url == lateTarget && tab.addressBarURL == lateTarget }, timeout: 10)
                    XCTAssertEqual(view.url, lateTarget)
                    XCTAssertEqual(tab.addressBarURL, lateTarget)
                    XCTAssertEqual(tab.websiteRouteControlURL, lateTarget)
                    XCTAssertEqual(origin.receivedRequests.count, 2)

                    if route == "replaceState" {
                        tab.pauseAfterWebsiteRouteChange(detachStore: false)
                        XCTAssertEqual(tab.websiteRouteControlURL, lateTarget, "The verified paused address stays editable")
                    }
                    for pending in [lateTarget, target] {
                        tab.adoptPolicyMainFrameNavigationForTests(url: pending)
                        XCTAssertNil(tab.websiteRouteControlURL, "The previous document cannot authorize a new attempt to \(pending)")
                    }
                }
            }
        }
    }

    func testReloadRefusalLeavesTheAuthenticatedDocumentReadable() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let url = try await origin.redirectURL().deletingLastPathComponent().appendingPathComponent("reload-readable")
        let tab = coldRequestTab(profile: .standard)
        let window = try requestWindow(for: tab)
        defer { window.isHidden = true; tab.stop() }
        var request = URLRequest(url: url)
        request.setValue("Bearer fixture", forHTTPHeaderField: "Authorization")
        tab.load(request)
        await waitUntil({ tab.committedMainFrameURL == url && !tab.isLoading }, timeout: 10)
        let prior = try await tab.snapshot()
        tab.reload()
        XCTAssertTrue(tab.reloadRequiresResubmission)
        XCTAssertNil(tab.loadingError)
        let current = try await tab.snapshot()
        XCTAssertEqual(current.url, url)
        XCTAssertEqual(current.text, prior.text)
        XCTAssertEqual(origin.receivedRequests.map(\.authorization), ["Bearer fixture"])
    }

    func testColdExplicitHeadPostAndAuthorizationKeepTheFirstHTTPRequest() async throws {
        for profile in [BrowserProfile.standard, .privateMode] {
            for variant in ["HEAD", "POST", "Authorization"] {
                let origin = try PreservingRedirectOrigin(status: 307)
                defer { origin.stop() }
                let root = try await origin.redirectURL().deletingLastPathComponent()
                let url = root.appendingPathComponent("reload-cold-" + variant)
                let tab = coldRequestTab(profile: profile)
                let window = try requestWindow(for: tab)
                defer { window.isHidden = true; tab.stop() }
                let view = tab.webView, store = tab.websiteDataStore
                var request = URLRequest(url: url)
                request.httpMethod = variant == "Authorization" ? "GET" : variant
                if variant == "POST" { request.httpBody = Data("cold=original".utf8) }
                if variant == "Authorization" { request.setValue("Bearer fixture", forHTTPHeaderField: "Authorization") }
                tab.load(request) // A fresh, never-activated tab has no tab-local rules.
                await waitUntil({ !origin.receivedRequests.isEmpty || tab.loadingError != nil }, timeout: 10)
                let received = try XCTUnwrap(origin.receivedRequests.first)
                XCTAssertEqual(received.method, request.httpMethod, "\(profile) \(variant)")
                XCTAssertEqual(received.body, variant == "POST" ? "cold=original" : "")
                XCTAssertEqual(received.authorization, variant == "Authorization" ? "Bearer fixture" : nil)
                XCTAssertEqual(origin.receivedRequests.count, 1)
                XCTAssertEqual(received.target, url.path)
                XCTAssertTrue(tab.webView === view); XCTAssertTrue(tab.websiteDataStore === store)
                XCTAssertEqual(tab.profile, profile)
            }
        }
    }

    func testColdWebKitFormNeverBecomesGetWhenItsBodyIsUnavailable() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let url = try await origin.redirectURL().deletingLastPathComponent().appendingPathComponent("reload-cold-form")
        let tab = coldRequestTab(profile: .standard)
        let window = try requestWindow(for: tab)
        defer { window.isHidden = true; tab.stop() }
        let trace = PageNavigationTrace(tab)
        tab.webView.navigationDelegate = trace
        defer { tab.webView.navigationDelegate = tab }
        tab.webView.loadHTMLString("<form method='post' action='\(url.absoluteString)'><input name='form' value='original'></form>", baseURL: nil)
        await waitUntil({ trace.finished != nil && !tab.isLoading }, timeout: 10)
        _ = try await tab.webView.evaluateJavaScript("document.forms[0].submit(); true")
        await waitUntil({ !origin.receivedRequests.isEmpty || tab.loadingError != nil }, timeout: 10)
        let action = try XCTUnwrap(trace.requests.first(where: { $0.url == url }))
        XCTAssertEqual(action.httpMethod, "POST")
        if action.httpBody == nil {
            XCTAssertTrue(origin.receivedRequests.isEmpty, "An opaque WebKit form must fail closed before any replacement request")
            XCTAssertNotNil(tab.loadingError)
        } else {
            XCTAssertEqual(origin.receivedRequests.map(\.method), ["POST"])
            XCTAssertEqual(origin.receivedRequests.first?.body, "form=original")
        }
        XCTAssertFalse(origin.receivedRequests.contains { $0.method == "GET" })
    }

    func testManualFailureRetryReachesFailedURLAsOriginalGetOrHead() async throws {
        for method in ["GET", "HEAD"] {
            let origin = try PreservingRedirectOrigin(status: 307)
            defer { origin.stop() }
            let root = try await origin.redirectURL().deletingLastPathComponent()
            let tab = makeTab()
            let window = try await attachPage(tab, at: root.appendingPathComponent("page"))
            defer { window.isHidden = true; tab.stop() }
            let view = tab.webView, store = tab.websiteDataStore
            let failedURL = root.appendingPathComponent("reload-failure-" + method)
            var request = URLRequest(url: failedURL); request.httpMethod = method
            tab.load(request)
            await waitUntil({ tab.lastMainFrameFailure != nil }, timeout: 10)
            XCTAssertEqual(tab.lastMainFrameFailure?.method, method)
            XCTAssertEqual(tab.lastMainFrameFailure?.url, failedURL)
            let before = origin.receivedRequests.count
            origin.allowFailedReload()
            tab.reload()
            await waitUntil({ origin.receivedRequests.count > before }, timeout: 10)
            let retried = Array(origin.receivedRequests.dropFirst(before))
            XCTAssertEqual(retried.map(\.method), [method])
            XCTAssertEqual(retried.map(\.target), [failedURL.path])
            XCTAssertTrue(tab.webView === view); XCTAssertTrue(tab.websiteDataStore === store)
        }
    }

    func testManualGetRefreshKeepsCurrentItemAndBothHistoryDirections() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("reload-first"), second = root.appendingPathComponent("reload-second")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true; tab.stop() }
        let view = tab.webView, store = tab.websiteDataStore
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        tab.goBack()
        await waitUntil { tab.committedMainFrameURL == first && !tab.isLoading }
        let history = view.backForwardList
        let current = try XCTUnwrap(history.currentItem), back = history.backList, forward = history.forwardList
        let before = origin.receivedRequests.count
        tab.reload()
        await waitUntil({ origin.receivedRequests.count > before && !tab.isLoading }, timeout: 10)
        XCTAssertEqual(origin.receivedRequests.dropFirst(before).map(\.method), ["GET"])
        XCTAssertEqual(tab.url, first); XCTAssertTrue(tab.webView === view); XCTAssertTrue(tab.websiteDataStore === store)
        XCTAssertTrue(history.currentItem === current); XCTAssertEqual(history.backList, back); XCTAssertEqual(history.forwardList, forward)
        XCTAssertEqual(tab.canGoBack, !back.isEmpty); XCTAssertEqual(tab.canGoForward, !forward.isEmpty)
    }

    private func coldRequestTab(profile: BrowserProfile) -> BrowserTab {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        // Unlike BrowserSession.newTab(), this owned test seam never starts a
        // home-page load that could race and warm the tab's content rules.
        return BrowserTab(profile: profile, configuration: configuration)
    }

    private func requestWindow(for tab: BrowserTab) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        window.rootViewController = UIViewController(); window.makeKeyAndVisible()
        tab.webView.frame = window.bounds; window.rootViewController?.view.addSubview(tab.webView)
        return window
    }

    func testUnsafeReplaySurvivesCompletionAndOrdinaryStop() throws {
        for variant in 0..<3 {
            let tab = makeTab()
            var request = URLRequest(url: URL(string: "https://unsafe-completed.invalid/submission")!)
            request.httpMethod = variant == 1 ? "HEAD" : "GET"
            if variant == 0 { request.httpBody = Data("body".utf8) }
            if variant == 1 { request.httpBodyStream = InputStream(data: Data("stream".utf8)) }
            if variant == 2 { request.setValue("Bearer fixture", forHTTPHeaderField: "Authorization") }
            tab.load(request)
            tab.commitPendingMainFrameForTests()
            tab.webView(tab.webView, didFinish: tab.currentNavigationForTests)
            XCTAssertNil(tab.safeRouteReloadRequest)
            tab.stop()
            XCTAssertNil(tab.safeRouteReloadRequest)
            let fresh = URL(string: "https://unsafe-completed.invalid/fresh")!
            tab.loadFromAddressBar(fresh)
            XCTAssertEqual(tab.safeRouteReloadRequest?.url, fresh)
        }
    }

    func testDeferredAddressSubmissionKeepsItsIdentityAndEarlyChoice() async throws {
        let tab = makeTab()
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/old-document")!)
        let oldView = tab.webView
        XCTAssertNotNil(tab.holdForProxy(try XCTUnwrap(tab.safeRouteReloadRequest)))
        let next = URL(string: "https://192.0.2.1/new-address")!
        tab.loadFromAddressBar(next)
        let pending = try XCTUnwrap(tab.pendingAddressNavigation)
        var oldDocumentStopped = false
        tab.afterCurrentDocumentBecomesInert { oldDocumentStopped = true }
        await waitUntil({ oldDocumentStopped && tab.currentNavigationForTests != nil }, timeout: 10)
        XCTAssertTrue(oldDocumentStopped)
        XCTAssertNotNil(tab.currentNavigationForTests)
        XCTAssertEqual(tab.pendingAddressNavigation, pending)
        XCTAssertTrue(tab.matchesPendingAddressNavigation(pending))
        XCTAssertNil(oldView.load(URLRequest(url: next)))
    }

    func testMemoryTrimWaitsForRetiringProxyDocument() async throws {
        let tab = makeTab()
        let coordinator = AccessHostStoreCoordinator()
        tab.hostCoordinator = coordinator
        let host = try AccessSiteHost("retiring.invalid")
        coordinator.setProxyEnabled(true, host: host, scopeID: tab.browsingScopeID, isPrivate: false)
        coordinator.registry.setEndpoint(AccessManagedProxyEndpoint(identity: "fixture", generation: 1,
            loopbackHost: "127.0.0.1", port: 18081, state: .ready), scopeID: tab.browsingScopeID, host: host, isPrivate: false)
        tab.loadFromAddressBar(URL(string: "https://retiring.invalid/old")!)
        let oldView = tab.webView
        let oldStore = tab.websiteDataStore
        XCTAssertEqual(oldStore.proxyConfigurations.count, 1)
        // The initial ordinary-to-proxy switch has a different retirement receipt.
        // Settle it before observing the proxy document this test actually retires.
        let startupRetired = expectation(description: "Startup document became inert")
        tab.afterProxyHoldDocumentStops { startupRetired.fulfill() }
        await fulfillment(of: [startupRetired], timeout: 10)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        window.rootViewController = UIViewController(); window.makeKeyAndVisible()
        oldView.frame = window.bounds; window.rootViewController?.view.addSubview(oldView)
        defer { window.isHidden = true }
        let proxyDocumentRetired = expectation(description: "Proxy document became inert")
        tab.afterCurrentDocumentBecomesInert { proxyDocumentRetired.fulfill() }
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/new")!)
        coordinator.releaseIdleResources()
        XCTAssertEqual(oldStore.proxyConfigurations.count, 1, "Old realm still owns its mandatory route")
        // A replacement can be parked waiting for its UIWindow. Its navigation
        // is not evidence that the old realm has stopped; await the owned receipt.
        await fulfillment(of: [proxyDocumentRetired], timeout: 10)
        coordinator.releaseIdleResources()
        XCTAssertTrue(oldStore.proxyConfigurations.isEmpty)
        XCTAssertNil(oldView.load(URLRequest(url: URL(string: "https://192.0.2.1/late")!)))
    }

    func testDisposeWaitsForDocumentAlreadyHeldBeforeClose() async throws {
        let tab = makeTab()
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/held-close")!)
        let oldView = tab.webView
        XCTAssertNotNil(tab.holdForProxy(try XCTUnwrap(tab.safeRouteReloadRequest)))
        var completed = false
        tab.dispose { completed = true }
        XCTAssertFalse(completed, "held old view must become inert before releasing its store")
        XCTAssertNil(oldView.load(URLRequest(url: URL(string: "https://192.0.2.1/resurrect")!)))
        await waitUntil({ completed }, timeout: 10)
        XCTAssertTrue(completed)
    }

    func testSameStoreResumeRebuildsHooksWithoutReenablingRetiredController() throws {
        let tab = makeTab()
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/held-hooks")!)
        let oldView = tab.webView
        let oldController = oldView.configuration.userContentController
        let store = tab.websiteDataStore
        XCTAssertNotNil(tab.holdForProxy(try XCTUnwrap(tab.safeRouteReloadRequest)))
        XCTAssertTrue(oldController.userScripts.isEmpty)
        tab.rebindWebsiteDataStore(store, host: nil)
        let replacement = tab.webView
        XCTAssertFalse(replacement.configuration.userContentController === oldController)
        XCTAssertTrue(replacement.configuration.userContentController.userScripts.contains { $0.source.contains("__aegisHasEdits") })
        XCTAssertTrue(oldController.userScripts.isEmpty)
    }

    func testOptionalHoldIgnoresOldCallbacksAndExplicitChoiceStillRetiresDocument() throws {
        let tab = makeTab()
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/optional-hold")!)
        let view = tab.webView
        let pending = try XCTUnwrap(tab.holdForOptionalProxy(try XCTUnwrap(tab.safeRouteReloadRequest)))
        XCTAssertTrue(tab.webView === view)
        let epoch = tab.navigationEpoch
        tab.webView(view, didStartProvisionalNavigation: nil)
        tab.webView(view, didFailProvisionalNavigation: nil, withError: URLError(.cancelled))
        XCTAssertTrue(tab.matchesPendingAddressNavigation(pending))
        XCTAssertEqual(tab.navigationEpoch, epoch)
        XCTAssertNil(tab.loadingError)
        XCTAssertNotNil(tab.heldProxyRequestForTests)
        XCTAssertTrue(tab.ensureProxyHold(pending))
        XCTAssertTrue(tab.matchesPendingAddressNavigation(pending))
        XCTAssertNil(view.load(URLRequest(url: pending.url)), "Explicit protection must retire even an optional hold's live document")
        XCTAssertFalse(tab.webView === view)
    }

    func testExplicitAddressProxyHoldIgnoresOldDirectTimeout() async throws {
        let clock = AccessManualPreparationClock()
        let publisher = AccessProxyEntryPublisher { generation, _ in
            try await clock.sleep(until: .seconds(5))
            return AccessProxyEntryPublisher.Provision(
                endpoint: AccessManagedProxyEndpoint(identity: "held-address", generation: generation,
                    loopbackHost: "127.0.0.1", port: 18_081, state: .ready),
                listenerReady: true, runtimeHealthy: true, bridgeInstalled: true)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/held-deadline")!)
        await waitUntil { tab.currentNavigationForTests != nil }
        let oldNavigation = try XCTUnwrap(tab.currentNavigationForTests)
        let oldView = tab.webView
        let pending = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertNotNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: pending))
        tab.webView(oldView, didFailProvisionalNavigation: oldNavigation, withError: URLError(.timedOut))
        XCTAssertTrue(tab.matchesPendingAddressNavigation(pending))
        await waitUntil { publisher.provisionCount == 1 }
        clock.advance(to: .seconds(5))
        await waitUntil { tab.recoveryLoadCount == 1 }
        XCTAssertEqual(tab.recoveryLoadCount, 1)
    }

    func testRepeatedRoutePausePreservesUnsafeGetAndHeadUntilNewNavigation() throws {
        for variant in 0..<3 {
            let tab = makeTab()
            var request = URLRequest(url: URL(string: "https://unsafe-pause.invalid/submission")!)
            request.httpMethod = variant == 1 ? "HEAD" : "GET"
            if variant == 0 { request.httpBody = Data("submission".utf8) }
            if variant == 1 { request.httpBodyStream = InputStream(data: Data("stream".utf8)) }
            if variant == 2 { request.setValue("Bearer fixture", forHTTPHeaderField: "Authorization") }
            tab.load(request)
            XCTAssertNil(tab.safeRouteReloadRequest)
            tab.pauseAfterRouteChange()
            XCTAssertNil(tab.safeRouteReloadRequest)
            tab.pauseAfterRouteChange()
            XCTAssertNil(tab.safeRouteReloadRequest, "Repeated toggles must not erase replay restrictions")
            let fresh = URL(string: "https://unsafe-pause.invalid/fresh")!
            tab.load(fresh)
            XCTAssertEqual(tab.safeRouteReloadRequest?.url, fresh)
        }
    }

    func testAddressPresentationKeepsFailedTargetUntilANewNavigationSupersedesIt() async throws {
        let tab = makeTab()
        tab.stop()
        try await tab.prepareContentRulesForTests()
        let window = try requestWindow(for: tab)
        defer { window.isHidden = true }
        let start = URL(string: "aegis://start")!
        tab.load(start)
        await waitUntil({
            tab.liveCommittedDocumentURL == start && tab.webView.url == start && !tab.webView.isLoading && !tab.isLoading
        }, timeout: 20)
        XCTAssertEqual(tab.liveCommittedDocumentURL, start, "The mounted start page must commit before navigating away")
        XCTAssertEqual(tab.url, start)
        let previousNavigation = tab.currentNavigationForTests
        let target = URL(string: "https://192.0.2.1/failed-page")!
        tab.loadFromAddressBar(target)
        XCTAssertEqual(tab.addressBarURL, target)
        await waitUntil({
            guard let navigation = tab.currentNavigationForTests else { return false }
            return navigation !== previousNavigation
        }, timeout: 10)
        let navigation = try XCTUnwrap(tab.currentNavigationForTests)
        tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: URLError(.timedOut))
        XCTAssertFalse(tab.isLoading)
        XCTAssertEqual(tab.lastMainFrameFailure?.url, target)
        XCTAssertEqual(tab.addressBarURL, target, "An internal or older WebKit document must not replace the failed address")
        XCTAssertEqual(tab.requestedURL, target, "A manual retry must retain the failed destination")
        let next = URL(string: "https://192.0.2.2/next")!
        tab.loadFromAddressBar(next)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertEqual(tab.addressBarURL, next)
    }

    func testAlreadyArmedAddressUsesItsRouteWithoutOfferingAnotherProxyChoice() throws {
        let coordinator = AccessHostStoreCoordinator()
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        let host = try AccessSiteHost("192.0.2.1")
        coordinator.registry.setEndpoint(readyEndpoint(), scopeID: tab.browsingScopeID, host: host, isPrivate: false)
        coordinator.setProxyEnabled(true, host: host, scopeID: tab.browsingScopeID, isPrivate: false)
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/already-on")!)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertEqual(tab.boundHostName, host.rawValue)
        XCTAssertFalse(tab.websiteDataStore === tab.originalWebsiteDataStore)
    }

    func testProvisionalTimeoutRecordsFailureBeforeReentrantCancellation() async throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://192.0.2.1/timeout")!, timeoutInterval: 30))
        await waitUntil { tab.currentNavigationForTests != nil }
        let navigation = try XCTUnwrap(tab.currentNavigationForTests)
        var stopped = false
        tab.failProvisionalNavigationOnTimeout(navigation) {
            stopped = true
            XCTAssertNotNil(tab.lastMainFrameFailure)
            XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
            tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: URLError(.cancelled))
        }
        XCTAssertTrue(stopped)
        XCTAssertFalse(tab.isLoading)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
        let failureID = try XCTUnwrap(tab.lastMainFrameFailure?.failureID)
        tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: URLError(.cancelled))
        tab.failProvisionalNavigationOnTimeout(navigation) { XCTFail("An expired timeout must be retired") }
        XCTAssertEqual(tab.lastMainFrameFailure?.failureID, failureID)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
    }

    func testExpiredOldNavigationCannotStopOrFailItsReplacement() async throws {
        let tab = makeTab()
        // 先完成首次内容规则准备，避免把冷启动耗时计入等待旧导航的时间。
        tab.stop()
        try await tab.prepareContentRulesForTests()
        tab.load(URLRequest(url: URL(string: "https://192.0.2.1/old")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let old = try XCTUnwrap(tab.currentNavigationForTests)
        tab.load(URLRequest(url: URL(string: "https://192.0.2.2/new")!))
        tab.failProvisionalNavigationOnTimeout(old) { XCTFail("Old deadline stopped its replacement") }
        XCTAssertTrue(tab.isLoading)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertEqual(tab.requestedURL?.host, "192.0.2.2")
    }

    func testTimeoutDoesNotStopAutomaticallyStartedProxyRecovery() async throws {
        let coordinator = AccessHostStoreCoordinator()
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        let host = try AccessSiteHost("192.0.2.1")
        tab.load(URLRequest(url: URL(string: "https://192.0.2.1/timeout")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let navigation = try XCTUnwrap(tab.currentNavigationForTests)
        coordinator.registry.setEndpoint(readyEndpoint(), scopeID: "ordinary", host: host, isPrivate: false)
        coordinator.setProxyEnabled(true, host: host, scopeID: "ordinary", isPrivate: false)
        tab.failProvisionalNavigationOnTimeout(navigation) { XCTFail("Timeout stopped the newly started proxy recovery") }
        XCTAssertEqual(tab.recoveryLoadCount, 1)
        XCTAssertTrue(tab.isLoading)
        tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: URLError(.cancelled))
        XCTAssertEqual(tab.recoveryLoadCount, 1)
        XCTAssertTrue(tab.isLoading)
    }

    func testAddressSubmissionOffersChoiceBeforeWebKitStartsWithoutInventingFailure() throws {
        let coordinator = AccessHostStoreCoordinator()
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        let target = URL(string: "https://192.0.2.1/address")!
        tab.loadFromAddressBar(target)
        let pending = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertEqual(pending.url, target)
        XCTAssertEqual(pending.navigationID, tab.currentAttemptIDForTests)
        XCTAssertTrue(tab.matchesPendingAddressNavigation(pending))
        XCTAssertNil(tab.currentNavigationForTests)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertNil(tab.loadingError)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertNil(coordinator.snapshot(for: tab).host)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testOnlySafeExplicitAddressSubmissionOffersEarlyProxy() throws {
        let tab = makeTab()
        let target = URL(string: "https://192.0.2.1/address")!
        tab.load(target)
        XCTAssertNil(tab.pendingAddressNavigation)
        for raw in ["http://192.0.2.1/", "https://user:secret@192.0.2.1/", "https://192.0.2.1:8443/", "aegis://start"] {
            tab.loadFromAddressBar(URL(string: raw)!)
            XCTAssertNil(tab.pendingAddressNavigation, raw)
        }
        var post = URLRequest(url: target)
        post.httpMethod = "POST"
        post.httpBody = Data("private".utf8)
        tab.load(post)
        XCTAssertNil(tab.pendingAddressNavigation)
    }

    func testPendingAddressRedirectChangesVisibleTargetAndRequiresANewClick() throws {
        let coordinator = AccessHostStoreCoordinator()
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/old")!)
        let old = try XCTUnwrap(tab.pendingAddressNavigation)
        let redirected = URL(string: "https://192.0.2.2/actual")!
        tab.adoptPolicyMainFrameNavigationForTests(url: redirected, continuesExistingNavigation: true)
        let current = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertEqual(current.url, redirected)
        XCTAssertFalse(tab.matchesPendingAddressNavigation(old))
        XCTAssertTrue(tab.matchesPendingAddressNavigation(current))
        XCTAssertNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: old))
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertNil(coordinator.snapshot(for: tab).host)
        tab.adoptPolicyMainFrameNavigationForTests(url: redirected, continuesExistingNavigation: true, hasReplayableBody: true)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: current))
    }

    func testStopSupersedeCommitAndFailureRetireThePendingAddressChoice() throws {
        let tab = makeTab()
        let target = URL(string: "https://192.0.2.1/address")!
        tab.loadFromAddressBar(target)
        let first = try XCTUnwrap(tab.pendingAddressNavigation)
        tab.stop()
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertFalse(tab.matchesPendingAddressNavigation(first))
        tab.loadFromAddressBar(target)
        let second = try XCTUnwrap(tab.pendingAddressNavigation)
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/new")!)
        XCTAssertFalse(tab.matchesPendingAddressNavigation(second))
        tab.commitPendingMainFrameForTests()
        XCTAssertNil(tab.pendingAddressNavigation)
        tab.loadFromAddressBar(target)
        deliver(tab)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertNotNil(tab.lastMainFrameFailure)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
    }

    func testExplicitPendingAddressChoicePreparesManagedEntryAndSendsOnce() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in
            AccessProxyEntryPublisher.Provision(
                endpoint: AccessManagedProxyEndpoint(identity: "address-entry", generation: generation,
                    loopbackHost: "127.0.0.1", port: 18_081, state: .ready),
                listenerReady: true, runtimeHealthy: true, bridgeInstalled: true)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        let host = try AccessSiteHost("192.0.2.1")
        coordinator.setProxyEnabled(false, host: host, scopeID: tab.browsingScopeID, isPrivate: false)
        let originalStore = tab.websiteDataStore
        XCTAssertTrue(originalStore.proxyConfigurations.isEmpty)
        tab.loadFromAddressBar(URL(string: "https://192.0.2.1/address")!)
        let pending = try XCTUnwrap(tab.pendingAddressNavigation)
        XCTAssertEqual(publisher.provisionCount, 0)
        let first = coordinator.openPendingAddressViaProxy(tab: tab, pending: pending)
        XCTAssertNotNil(first)
        XCTAssertEqual(coordinator.openPendingAddressViaProxy(tab: tab, pending: pending), first)
        XCTAssertTrue(coordinator.isPreparingAddressProxy(tab: tab))
        await waitUntil { tab.recoveryLoadCount == 1 }
        XCTAssertEqual(tab.recoveryLoadCount, 1)
        XCTAssertEqual(publisher.provisionCount, 1)
        XCTAssertEqual(tab.boundHostName, "192.0.2.1")
        let managedStore = tab.websiteDataStore
        XCTAssertFalse(managedStore === originalStore)
        XCTAssertTrue(tab.webView.configuration.websiteDataStore === managedStore)
        XCTAssertFalse(managedStore.proxyConfigurations.isEmpty)
        XCTAssertFalse(try XCTUnwrap(managedStore.proxyConfigurations.first).allowFailover)
        XCTAssertTrue(coordinator.dataStoreForMainFrame(tab: tab, url: URL(string: "https://192.0.2.1/redirected")!) === managedStore)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: pending))
    }

    func testPendingPreparationCannotSendAfterStopSupersedeCommitOrClose() async throws {
        for action in ["stop", "supersede", "commit", "close", "redirect"] {
            var release: CheckedContinuation<AccessProxyEntryPublisher.Provision, Never>?
            let publisher = AccessProxyEntryPublisher { _, _ in
                await withCheckedContinuation { release = $0 }
            }
            let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
            let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
            let tab = try XCTUnwrap(browser.activeTab)
            tab.hostCoordinator = coordinator
            tab.loadFromAddressBar(URL(string: "https://192.0.2.1/old")!)
            let pending = try XCTUnwrap(tab.pendingAddressNavigation)
            XCTAssertNotNil(coordinator.openPendingAddressViaProxy(tab: tab, pending: pending))
            await waitUntil { release != nil }
            let continuation = try XCTUnwrap(release)
            switch action {
            case "stop": tab.stop()
            case "supersede": tab.loadFromAddressBar(URL(string: "https://192.0.2.1/new")!)
            case "commit": tab.commitPendingMainFrameForTests()
            case "close": browser.close(tab.id)
            default: tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://192.0.2.2/actual")!, continuesExistingNavigation: true)
            }
            XCTAssertFalse(coordinator.isPreparingAddressProxy(tab: tab), action)
            continuation.resume(returning: AccessProxyEntryPublisher.Provision(
                endpoint: AccessManagedProxyEndpoint(identity: "late-entry", generation: 1,
                    loopbackHost: "127.0.0.1", port: 18_081, state: .ready),
                listenerReady: true, runtimeHealthy: true, bridgeInstalled: true))
            for _ in 0..<10 { await Task.yield() }
            XCTAssertEqual(tab.recoveryLoadCount, 0, action)
            XCTAssertNil(coordinator.registry.endpoint(scopeID: "ordinary", host: try AccessSiteHost("192.0.2.1"), isPrivate: false), action)
            browser.standardTabs.forEach { $0.stop() }
        }
    }

    func testPrivatePendingChoiceDoesNotAuthorizeOrdinaryScopeOrSiblingTab() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in
            AccessProxyEntryPublisher.Provision(
                endpoint: AccessManagedProxyEndpoint(identity: "private-address-entry", generation: generation,
                    loopbackHost: "127.0.0.1", port: 18_081, state: .ready),
                listenerReady: true, runtimeHealthy: true, bridgeInstalled: true)
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer {
            browser.standardTabs.forEach { $0.stop() }
            browser.privateTabs.forEach { $0.stop() }
        }
        let ordinary = try XCTUnwrap(browser.activeTab)
        ordinary.hostCoordinator = coordinator
        browser.switchProfile(to: .privateMode)
        let privateTab = try XCTUnwrap(browser.activeTab)
        privateTab.hostCoordinator = coordinator
        privateTab.loadFromAddressBar(URL(string: "https://192.0.2.1/private")!)
        let pending = try XCTUnwrap(privateTab.pendingAddressNavigation)
        XCTAssertNil(coordinator.openPendingAddressViaProxy(tab: ordinary, pending: pending))
        XCTAssertNotNil(coordinator.openPendingAddressViaProxy(tab: privateTab, pending: pending))
        await waitUntil { privateTab.recoveryLoadCount == 1 }
        XCTAssertEqual(privateTab.recoveryLoadCount, 1)
        XCTAssertTrue(privateTab.profile.isPrivate)
        let host = try AccessSiteHost("192.0.2.1")
        XCTAssertNotNil(coordinator.registry.endpoint(scopeID: privateTab.browsingScopeID, host: host, isPrivate: true))
        XCTAssertNil(coordinator.registry.endpoint(scopeID: "ordinary", host: host, isPrivate: false))
        XCTAssertFalse(privateTab.websiteDataStore === privateTab.originalWebsiteDataStore)
        XCTAssertTrue(privateTab.webView.configuration.websiteDataStore === privateTab.websiteDataStore)
        XCTAssertFalse(privateTab.websiteDataStore.isPersistent)
        XCTAssertFalse(privateTab.websiteDataStore.proxyConfigurations.isEmpty)
        XCTAssertFalse(try XCTUnwrap(privateTab.websiteDataStore.proxyConfigurations.first).allowFailover)
        XCTAssertEqual(ordinary.recoveryLoadCount, 0)
        XCTAssertTrue(ordinary.websiteDataStore === ordinary.originalWebsiteDataStore)
    }

    private func makeTab() -> BrowserTab {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        let tab = browser.activeTab!
        addTeardownBlock { [browser] in
            // 停止加载不会释放已挂载的页面；每个用例结束时走真实窗口关闭路径。
            browser.closeWindow()
        }
        return tab
    }

    private func readyEndpoint(generation: UInt64 = 1) -> AccessManagedProxyEndpoint {
        AccessManagedProxyEndpoint(
            identity: "entry-1",
            generation: generation,
            loopbackHost: "127.0.0.1",
            port: 18_081,
            state: .ready
        )
    }

    private func deliver(_ tab: BrowserTab, code: Int = NSURLErrorCannotFindHost) {
        // Prefer the already-bound WKNavigation when present; otherwise the
        // production nil-navigation path owns the single unbound allow. Do not
        // pump the run loop here — that races real WebKit callbacks.
        let navigation = tab.currentNavigationForTests
        let error = NSError(domain: NSURLErrorDomain, code: code)
        tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: error)
    }

    private func waitUntil(
        _ condition: @MainActor () -> Bool,
        timeout: TimeInterval = 2
    ) async {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition(), Date() < deadline {
            await Task.yield()
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    func testAutomaticRecoveryIsOneAndExplicitClickAddsOne() async throws {
        let publisher = AccessProxyEntryPublisher { generation, _ in
            AccessProxyEntryPublisher.Provision(
                endpoint: AccessManagedProxyEndpoint(
                    identity: "entry-1",
                    generation: generation,
                    loopbackHost: "127.0.0.1",
                    port: 18_081,
                    state: .ready
                ),
                listenerReady: true,
                runtimeHealthy: true,
                bridgeInstalled: true
            )
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        let host = try AccessSiteHost("example.invalid")
        coordinator.registry.setEndpoint(readyEndpoint(), scopeID: "ordinary", host: host, isPrivate: false)
        coordinator.setProxyEnabled(true, host: host, scopeID: "ordinary", isPrivate: false)
        var request = URLRequest(url: URL(string: "https://example.invalid/a")!)
        request.httpMethod = "GET"
        tab.load(request)
        deliver(tab)
        XCTAssertEqual(tab.recoveryLoadCount, 1)

        // A store replacement now waits for the old document's terminal receipt.
        await waitUntil { tab.currentNavigationForTests != nil }
        deliver(tab)
        XCTAssertEqual(tab.recoveryLoadCount, 1)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)

        _ = coordinator.retryViaProxy(tab: tab)
        await waitUntil { tab.recoveryLoadCount == 2 }
        XCTAssertEqual(tab.recoveryLoadCount, 2)

        deliver(tab)
        XCTAssertEqual(tab.recoveryLoadCount, 2)
    }

    func testRepeatedClickWhilePreparingReusesTheOperation() async throws {
        let publisher = AccessProxyEntryPublisher { _, _ in
            try await Task.sleep(for: .seconds(30))
            throw AccessSiteSessionError.nodeUnavailable
        }
        let clock = AccessManualPreparationClock()
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: clock)
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        var request = URLRequest(url: URL(string: "https://example.invalid/a")!)
        request.httpMethod = "GET"
        tab.load(request)
        deliver(tab)
        let first = coordinator.retryViaProxy(tab: tab)
        let second = coordinator.retryViaProxy(tab: tab)
        XCTAssertEqual(first, second)
        XCTAssertNotNil(first)
        clock.advance(by: .seconds(15))
        await waitUntil { true }
    }

    func testHeadIsPreservedAndPostDoesNotRetry() throws {
        let coordinator = AccessHostStoreCoordinator()
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        var head = URLRequest(url: URL(string: "https://example.invalid/a")!)
        head.httpMethod = "HEAD"
        tab.load(head)
        deliver(tab)
        XCTAssertEqual(tab.lastMainFrameFailure?.method, "HEAD")
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
        XCTAssertEqual(tab.recoveryLoadCount, 0)

        var post = URLRequest(url: URL(string: "https://example.invalid/submit")!)
        post.httpMethod = "POST"
        tab.load(post)
        deliver(tab)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testCertificateCancelAndPolicyDoNotOfferProxyRetry() throws {
        let tab = makeTab()
        var request = URLRequest(url: URL(string: "https://example.invalid/a")!)
        request.httpMethod = "GET"
        tab.load(request)
        deliver(tab, code: NSURLErrorServerCertificateUntrusted)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertNotNil(tab.loadingError)

        tab.load(request)
        deliver(tab, code: NSURLErrorCancelled)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)

        tab.load(request)
        deliver(tab, code: NSURLErrorNotConnectedToInternet)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)

        tab.load(request)
        deliver(tab, code: NSURLErrorAppTransportSecurityRequiresSecureConnection)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)

        tab.load(request)
        deliver(tab, code: NSURLErrorHTTPTooManyRedirects)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)

        tab.load(request)
        deliver(tab, code: NSURLErrorTimedOut)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)

        let host = try XCTUnwrap(LocalThreatDatabase.snapshot?.phishing.first)
        tab.load(URL(string: "https://\(host)/")!)
        XCTAssertEqual(tab.protectionIncident?.reasons, ["known_phishing_host"])
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
    }

    func testSameHostNewPathAndStopDropThePendingRecovery() async throws {
        let publisher = AccessProxyEntryPublisher { _, _ in
            try await Task.sleep(for: .seconds(30))
            throw AccessSiteSessionError.nodeUnavailable
        }
        let coordinator = AccessHostStoreCoordinator(publisher: publisher, clock: AccessManualPreparationClock())
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        var request = URLRequest(url: URL(string: "https://example.invalid/old")!)
        request.httpMethod = "GET"
        tab.load(request)
        deliver(tab)
        let operation = coordinator.retryViaProxy(tab: tab)
        XCTAssertNotNil(operation)
        var next = URLRequest(url: URL(string: "https://example.invalid/new")!)
        next.httpMethod = "GET"
        tab.load(next)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        tab.stop()
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
    }

    func testStaleWebViewCallbackDoesNotCreateAFailure() throws {
        let tab = makeTab()
        var request = URLRequest(url: URL(string: "https://example.invalid/a")!)
        request.httpMethod = "GET"
        tab.load(request)
        let oldView = tab.webView
        tab.rebindWebsiteDataStore(.nonPersistent(), host: nil)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(oldView, didFailProvisionalNavigation: nil, withError: error)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testUncommittedRequestDoesNotAuthorizeTheToggleHost() throws {
        let coordinator = AccessHostStoreCoordinator()
        let tab = makeTab()
        tab.hostCoordinator = coordinator
        tab.load(URLRequest(url: URL(string: "https://example.invalid/draft")!))
        XCTAssertNil(coordinator.snapshot(for: tab).host)
        tab.commitPendingMainFrameForTests()
        XCTAssertEqual(coordinator.snapshot(for: tab).host, try AccessSiteHost("example.invalid"))
    }

    func testPostFailureDoesNotReuseThePreviousGetTicket() throws {
        let tab = makeTab()
        var get = URLRequest(url: URL(string: "https://example.invalid/page")!)
        get.httpMethod = "GET"
        tab.load(get)
        deliver(tab)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
        XCTAssertEqual(tab.lastMainFrameFailure?.method, "GET")

        var post = URLRequest(url: URL(string: "https://example.invalid/submit")!)
        post.httpMethod = "POST"
        tab.load(post)
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorCannotFindHost
        ))
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertNotEqual(tab.lastMainFrameFailure?.method, "GET")
    }

    func testDuplicateCallbackKeepsTheFailureIdentity() throws {
        let tab = makeTab()
        var request = URLRequest(url: URL(string: "https://example.invalid/a")!)
        request.httpMethod = "GET"
        tab.load(request)
        deliver(tab)
        let failureID = tab.lastMainFrameFailure?.failureID
        deliver(tab)
        XCTAssertEqual(tab.lastMainFrameFailure?.failureID, failureID)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testSameHostInPageFailureKeepsNavigationIdentity() throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://shop.example/home")!))
        tab.commitPendingMainFrameForTests()
        tab.webView(tab.webView, didFinish: tab.currentNavigationForTests)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)

        let cart = URL(string: "https://shop.example/cart")!
        tab.adoptPolicyMainFrameNavigationForTests(url: cart, method: "GET")
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: error)
        XCTAssertEqual(tab.lastMainFrameFailure?.url, cart)
        XCTAssertEqual(tab.lastMainFrameFailure?.method, "GET")
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
    }

    func testFinishedPageDoesNotReuseStaleAttemptForNilNavigationFailure() throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://shop.example/home")!))
        tab.commitPendingMainFrameForTests()
        tab.webView(tab.webView, didFinish: tab.currentNavigationForTests)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: error)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
    }

    func testInterleavedSameHostNavigationKeepsDistinctURLAndMethod() async throws {
        let tab = makeTab()
        var post = URLRequest(url: URL(string: "https://shop.example/checkout")!)
        post.httpMethod = "POST"
        tab.load(post)
        await waitUntil { tab.currentNavigationForTests != nil }
        let postNavigation = try XCTUnwrap(tab.currentNavigationForTests)

        let getURL = URL(string: "https://shop.example/cart")!
        tab.adoptPolicyMainFrameNavigationForTests(
            url: getURL,
            method: "GET",
            continuesExistingNavigation: false
        )
        // Competing GET must not rewrite the still-pending POST identity in the map.
        let postError = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
        tab.webView(tab.webView, didFailProvisionalNavigation: postNavigation, withError: postError)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertEqual(tab.requestedURL, getURL)
        XCTAssertTrue(tab.isLoading)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        // The new GET retains its own retry eligibility after the old POST fails.
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: postError)
        XCTAssertEqual(tab.lastMainFrameFailure?.url, getURL)
        XCTAssertEqual(tab.lastMainFrameFailure?.method, "GET")
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
    }

    func testStopBeforeDeferredLoadDoesNotSend() async throws {
        let tab = makeTab()
        var request = URLRequest(url: URL(string: "https://example.invalid/stop")!)
        request.httpMethod = "GET"
        tab.load(request)
        let loadsBeforeStop = tab.recoveryLoadCount
        tab.stop()
        await waitUntil { true }
        await Task.yield()
        await Task.yield()
        XCTAssertEqual(tab.recoveryLoadCount, loadsBeforeStop)
        XCTAssertNil(tab.currentNavigationForTests)
    }

    func testLateForeignFailureDoesNotClearNewerPendingNavigation() async throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://shop.example/a")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let first = try XCTUnwrap(tab.currentNavigationForTests)
        tab.load(URLRequest(url: URL(string: "https://shop.example/b")!))
        await waitUntil { tab.currentNavigationForTests != nil && tab.currentNavigationForTests !== first }
        let second = try XCTUnwrap(tab.currentNavigationForTests)
        XCTAssertTrue(second !== first)
        let late = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: first, withError: late)
        XCTAssertEqual(tab.currentNavigationForTests, second)
        XCTAssertTrue(tab.isLoading)
        XCTAssertNotEqual(tab.lastMainFrameFailure?.url.path, "/a")
    }

    func testStopRetiresNavigationIdentitySoLateFailureCannotRetry() async throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://shop.example/pending")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let navigation = try XCTUnwrap(tab.currentNavigationForTests)
        tab.stop()
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: error)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
    }

    func testGetWithBodyDoesNotAllowAutomaticProxyRetry() throws {
        let tab = makeTab()
        var request = URLRequest(url: URL(string: "https://shop.example/search")!)
        request.httpMethod = "GET"
        request.httpBody = Data("q=1".utf8)
        tab.load(request)
        deliver(tab)
        XCTAssertEqual(tab.lastMainFrameFailure?.hasReplayableBody, true)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
    }

    func testOtherNavigationWithoutPendingMintsFreshAttempt() throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://shop.example/home")!))
        tab.commitPendingMainFrameForTests()
        tab.webView(tab.webView, didFinish: tab.currentNavigationForTests)
        let next = URL(string: "https://shop.example/scripted")!
        // Script-driven `.other` with no pending navigation must not continue the finished page.
        tab.adoptPolicyMainFrameNavigationForTests(
            url: next,
            method: "GET",
            continuesExistingNavigation: false
        )
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: error)
        XCTAssertEqual(tab.lastMainFrameFailure?.url, next)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
    }

    func testOtherNavigationTypeDoesNotContinueExistingAttempt() {
        XCTAssertFalse(
            BrowserTab.continuesExistingMainFrameNavigationTypeForTests(.other),
            "`.other` includes script jumps; only server-redirect callbacks may rewrite identity"
        )
        XCTAssertFalse(BrowserTab.continuesExistingMainFrameNavigationTypeForTests(.linkActivated))
    }

    func testNilNavigationFailureWithMultipleUnboundAllowsShowsOrdinaryError() throws {
        let tab = makeTab()
        tab.adoptPolicyMainFrameNavigationForTests(
            url: URL(string: "https://shop.example/a")!,
            method: "GET"
        )
        tab.adoptPolicyMainFrameNavigationForTests(
            url: URL(string: "https://shop.example/b")!,
            method: "POST",
            continuesExistingNavigation: false
        )
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost)
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: error)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
    }

    func testNewerAllowBecomesCurrentWhenOlderProvisionalIsStillMapped() async throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://shop.example/a")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let first = try XCTUnwrap(tab.currentNavigationForTests)
        tab.adoptPolicyMainFrameNavigationForTests(
            url: URL(string: "https://shop.example/b")!,
            method: "GET",
            continuesExistingNavigation: false
        )
        tab.load(URLRequest(url: URL(string: "https://shop.example/b")!))
        await waitUntil { tab.currentNavigationForTests != nil && tab.currentNavigationForTests !== first }
        let second = try XCTUnwrap(tab.currentNavigationForTests)
        XCTAssertTrue(second !== first)
        tab.webView(tab.webView, didCommit: second)
        XCTAssertEqual(tab.url?.path, "/b")
    }

    func testRetryIssuesADocumentLoadForTheFailedNavigation() async throws {
        let tab = makeTab()
        var request = URLRequest(url: URL(string: "https://example.invalid/a")!)
        request.httpMethod = "GET"
        tab.load(request)
        deliver(tab)
        let failure = try XCTUnwrap(tab.lastMainFrameFailure)
        XCTAssertTrue(tab.retryFailedNavigation(
            request,
            expectedNavigationID: failure.navigationID,
            recoveryOperationID: UUID()
        ))
        await waitUntil { tab.currentNavigationForTests != nil }
        XCTAssertNotNil(tab.currentNavigationForTests)
        XCTAssertNil(tab.lastMainFrameFailure)
    }

    func testOlderProvisionalCancelDoesNotAbortANewerDeferredLoad() async throws {
        let tab = makeTab()
        tab.load(URLRequest(url: URL(string: "https://shop.example/a")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let first = try XCTUnwrap(tab.currentNavigationForTests)
        tab.load(URLRequest(url: URL(string: "https://shop.example/b")!))
        tab.webView(
            tab.webView,
            didFailProvisionalNavigation: first,
            withError: NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled)
        )
        await waitUntil { tab.currentNavigationForTests != nil && tab.currentNavigationForTests !== first }
        XCTAssertNotEqual(tab.currentNavigationForTests, first)
    }

    func testProductionCoordinatorPreservesApprovedActionsUntilTheirStarts() throws {
        let tab = makeTab()
        let coordinator = AccessHostStoreCoordinator()
        tab.hostCoordinator = coordinator
        // WKNavigation.init does not create WebKit's backing object. Use identities
        // returned by real loads, with callbacks driven explicitly in this test.
        tab.webView.navigationDelegate = nil
        let first = try XCTUnwrap(tab.webView.loadHTMLString("<html>A</html>", baseURL: nil))
        let second = try XCTUnwrap(tab.webView.loadHTMLString("<html>B</html>", baseURL: nil))
        tab.webView.navigationDelegate = tab
        tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://shop.example/a")!)
        tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://shop.example/b")!, method: "POST")
        tab.webView(tab.webView, didStartProvisionalNavigation: first)
        tab.webView(tab.webView, didStartProvisionalNavigation: second)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
        tab.webView(tab.webView, didFailProvisionalNavigation: first, withError: error)
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertTrue(tab.isLoading)
        tab.webView(tab.webView, didFailProvisionalNavigation: second, withError: error)
        XCTAssertEqual(tab.lastMainFrameFailure?.url.path, "/b")
        XCTAssertEqual(tab.lastMainFrameFailure?.method, "POST")
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testProductionCoordinatorDoesNotGiveAnAmbiguousNilFailureTheNewestURL() {
        let tab = makeTab()
        let coordinator = AccessHostStoreCoordinator()
        tab.hostCoordinator = coordinator
        tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://shop.example/a")!, method: "POST")
        tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://shop.example/b")!)
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: NSError(
            domain: NSURLErrorDomain, code: NSURLErrorCannotFindHost
        ))
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertNotNil(tab.loadingError)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testIdenticalPageActionsStillRequireDistinctCallbackOwners() {
        let tab = makeTab()
        let coordinator = AccessHostStoreCoordinator()
        tab.hostCoordinator = coordinator
        let url = URL(string: "https://shop.example/repeated")!
        tab.adoptPolicyMainFrameNavigationForTests(url: url)
        tab.adoptPolicyMainFrameNavigationForTests(url: url)
        tab.webView(tab.webView, didFailProvisionalNavigation: nil, withError: NSError(
            domain: NSURLErrorDomain, code: NSURLErrorTimedOut
        ))
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
    }

    func testOlderFinishDoesNotCancelNewerDeferredLoadWithProductionCoordinator() async throws {
        let tab = makeTab()
        let coordinator = AccessHostStoreCoordinator()
        tab.hostCoordinator = coordinator
        tab.load(URLRequest(url: URL(string: "https://shop.example/a")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let first = try XCTUnwrap(tab.currentNavigationForTests)
        tab.load(URLRequest(url: URL(string: "https://shop.example/b")!))
        tab.webView(tab.webView, didFinish: first)
        await waitUntil { tab.currentNavigationForTests != nil && tab.currentNavigationForTests !== first }
        XCTAssertNotNil(tab.currentNavigationForTests)
        XCTAssertNotEqual(tab.currentNavigationForTests, first)
        XCTAssertTrue(tab.isLoading)
    }

    func testOlderFailureCannotReplaceANewerFinishedPage() async throws {
        let tab = makeTab()
        let coordinator = AccessHostStoreCoordinator()
        tab.hostCoordinator = coordinator
        tab.load(URLRequest(url: URL(string: "https://shop.example/a")!))
        await waitUntil { tab.currentNavigationForTests != nil }
        let first = try XCTUnwrap(tab.currentNavigationForTests)
        tab.load(URLRequest(url: URL(string: "https://shop.example/b")!))
        await waitUntil { tab.currentNavigationForTests != nil && tab.currentNavigationForTests !== first }
        let second = try XCTUnwrap(tab.currentNavigationForTests)
        tab.webView(tab.webView, didCommit: second)
        tab.webView(tab.webView, didFinish: second)
        tab.webView(tab.webView, didFailProvisionalNavigation: first, withError: NSError(
            domain: NSURLErrorDomain, code: NSURLErrorTimedOut
        ))
        XCTAssertEqual(tab.committedMainFrameURL?.path, "/b")
        XCTAssertNil(tab.lastMainFrameFailure)
        XCTAssertNil(tab.loadingError)
        XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
        XCTAssertFalse(tab.isLoading)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
    }

    func testFirstURLLoadThroughDedicatedStoreSurvivesColdContentRules() async throws {
        let tab = makeTab()
        let coordinator = AccessHostStoreCoordinator()
        tab.hostCoordinator = coordinator
        let host = try AccessSiteHost("shop.example")
        coordinator.registry.setEndpoint(readyEndpoint(), scopeID: "ordinary", host: host, isPrivate: false)
        coordinator.setProxyEnabled(true, host: host, scopeID: "ordinary", isPrivate: false)
        let original = tab.websiteDataStore
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        tab.load(URL(string: "https://shop.example/first")!)
        XCTAssertFalse(tab.websiteDataStore === original)
        tab.webView.frame = window.bounds
        window.rootViewController?.view.addSubview(tab.webView)
        await waitUntil({ tab.currentNavigationForTests != nil || tab.loadingError != nil }, timeout: 10)
        XCTAssertNotNil(tab.currentNavigationForTests, tab.loadingError ?? "cold load never issued")
    }

    private func attachPage(_ tab: BrowserTab, at url: URL) async throws -> UIWindow {
        // Retire the session's startup load before warming rules or attaching its view.
        tab.stop()
        try await tab.prepareContentRulesForTests()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        tab.webView.frame = window.bounds
        window.rootViewController?.view.addSubview(tab.webView)
        tab.load(url)
        await waitUntil({
            let view = tab.webView
            if view.window == nil { view.frame = window.bounds; window.rootViewController?.view.addSubview(view) }
            return tab.committedMainFrameURL == url && view.url == url && !tab.isLoading
        }, timeout: 20)
        XCTAssertEqual(tab.committedMainFrameURL, url)
        let ready = tab.committedMainFrameURL == url && tab.webView.url == url && !tab.isLoading
        if !ready { window.isHidden = true }
        return try XCTUnwrap(ready ? window : nil, "Fixture must commit before evaluating scripts: \(url); error: \(tab.loadingError ?? "none")")
    }

    func testLinkAndFormServerRedirectsKeepTheStartedNavigation() async throws {
        for (status, submit, fails) in [(307, false, false), (308, true, false), (307, true, true), (308, true, true)] {
            let origin = try PreservingRedirectOrigin(status: status, finishRedirect: !fails)
            defer { origin.stop() }
            let page = try await origin.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
            let tab = makeTab()
            let window = try await attachPage(tab, at: page)
            defer { window.isHidden = true }
            let trace = PageNavigationTrace(tab)
            tab.webView.navigationDelegate = trace
            defer { tab.webView.navigationDelegate = tab }
            let script = submit ? "document.forms[0].requestSubmit()" : "document.querySelector('a').click()"
            _ = try await tab.webView.evaluateJavaScript(script)
            await waitUntil({ origin.redirectedMethod != nil && trace.redirect != nil }, timeout: 10)
            let started = try XCTUnwrap(trace.started)
            XCTAssertTrue(started === trace.redirect)
            XCTAssertEqual(trace.firstType, submit ? .formSubmitted : .linkActivated)
            XCTAssertEqual(origin.redirectedMethod, submit ? "POST" : "GET")
            if submit {
                XCTAssertEqual(origin.redirectedBody, "item=one")
            }
            if fails {
                tab.webView(tab.webView, didFailProvisionalNavigation: started, withError: NSError(
                    domain: NSURLErrorDomain, code: NSURLErrorTimedOut))
                XCTAssertEqual(tab.lastMainFrameFailure?.url.path, "/kept")
                XCTAssertEqual(tab.lastMainFrameFailure?.method, "POST")
                XCTAssertEqual(tab.lastMainFrameFailure?.navigationID, trace.startedAttemptID)
                XCTAssertFalse(tab.loadingErrorAllowsProxyRetry)
            } else {
                await waitUntil({ trace.finished != nil && !tab.isLoading }, timeout: 10)
                XCTAssertTrue(started === trace.finished)
                XCTAssertEqual(tab.committedMainFrameURL?.path, "/kept")
                XCTAssertEqual(tab.currentAttemptIDForTests, trace.startedAttemptID)
            }
            XCTAssertFalse(tab.isLoading)
        }
    }

    func testSameSiteHistoryReachesBothItemsAndRefreshesControls() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("page")
        let second = root.appendingPathComponent("next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true }
        let history = tab.webView.backForwardList
        let firstItem = try XCTUnwrap(history.currentItem)
        let originalPreviousItem = history.backItem
        let originalBackList = history.backList
        let originalCanGoBack = tab.canGoBack
        let originalCanGoForward = tab.canGoForward
        XCTAssertEqual(firstItem.url, first)
        XCTAssertEqual(originalCanGoBack, originalPreviousItem != nil)
        XCTAssertEqual(originalCanGoBack, tab.webView.canGoBack)
        XCTAssertFalse(originalCanGoForward)
        tab.load(second)
        await waitUntil({ tab.committedMainFrameURL == second && !tab.isLoading }, timeout: 10)
        let secondItem = try XCTUnwrap(history.currentItem)
        XCTAssertEqual(secondItem.url, second)
        XCTAssertTrue(history.backItem === firstItem)
        XCTAssertEqual(history.backList, originalBackList + [firstItem])
        XCTAssertTrue(history.forwardList.isEmpty)
        XCTAssertTrue(tab.canGoBack)
        let trace = PageNavigationTrace(tab)
        tab.webView.navigationDelegate = trace
        defer { tab.webView.navigationDelegate = tab }
        for destination in [first, second] {
            trace.finished = nil
            if destination == first { tab.goBack() } else { tab.goForward() }
            let issued = try XCTUnwrap(tab.currentNavigationForTests)
            let identity = tab.currentAttemptIDForTests
            await waitUntil({ trace.finished != nil && !tab.isLoading }, timeout: 10)
            XCTAssertTrue(issued === trace.finished)
            XCTAssertEqual(tab.currentAttemptIDForTests, identity)
            XCTAssertNil(tab.currentNavigationForTests)
            XCTAssertFalse(tab.isLoading)
            XCTAssertEqual(tab.committedMainFrameURL, destination)
            XCTAssertEqual(tab.url, destination)
            XCTAssertTrue(history.currentItem === (destination == first ? firstItem : secondItem))
            XCTAssertEqual(history.backList, destination == first ? originalBackList : originalBackList + [firstItem])
            XCTAssertEqual(history.forwardList, destination == first ? [secondItem] : [])
            if destination == first {
                XCTAssertTrue(history.backItem === originalPreviousItem)
                XCTAssertTrue(history.forwardItem === secondItem)
            } else {
                XCTAssertTrue(history.backItem === firstItem)
                XCTAssertNil(history.forwardItem)
            }
            XCTAssertEqual(tab.canGoBack, destination == first ? originalCanGoBack : true)
            XCTAssertEqual(tab.canGoForward, destination == first ? true : originalCanGoForward)
            XCTAssertEqual(tab.canGoBack, tab.webView.canGoBack)
            XCTAssertEqual(tab.canGoForward, tab.webView.canGoForward)
        }
    }

    func testUnavailableOptionalRouteResumesExactHistoryItemsWithoutAppending() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("page"), second = root.appendingPathComponent("next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true }
        let view = tab.webView, history = view.backForwardList
        let trace = PageNavigationTrace(tab)
        view.navigationDelegate = trace
        defer { view.navigationDelegate = tab }
        let firstItem = try XCTUnwrap(history.currentItem)
        let initialBack = history.backList
        tab.load(second)
        await waitUntil({ trace.finished != nil && history.currentItem !== firstItem && history.currentItem?.url == second && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "第二个历史文档必须完成加载")
        let secondItem = try XCTUnwrap(history.currentItem)
        trace.finished = nil
        tab.load(first) // A different item with the same URL must not be mistaken for firstItem.
        await waitUntil({ trace.finished != nil && history.currentItem !== secondItem && history.currentItem?.url == first && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "重复 URL 的历史文档必须完成加载")
        let duplicate = try XCTUnwrap(history.currentItem)
        XCTAssertFalse(duplicate === firstItem)
        let coordinator = OptionalHistoryPreparation()
        var heldItem: WKBackForwardListItem?
        coordinator.onHold = { pending in
            // An unavailable optional route can return before WebKit restores the cursor.
            heldItem = history.currentItem
            tab.continueWithoutDefaultRoute(pending)
        }
        tab.hostCoordinator = coordinator
        let steps: [(back: Bool, item: WKBackForwardListItem, previous: [WKBackForwardListItem], next: [WKBackForwardListItem])] = [
            (true, secondItem, initialBack + [firstItem], [duplicate]),
            (true, firstItem, initialBack, [secondItem, duplicate]),
            (false, secondItem, initialBack + [firstItem], [duplicate]),
            (false, duplicate, initialBack + [firstItem, secondItem], []),
        ]
        for (index, step) in steps.enumerated() {
            let source = history.currentItem
            trace.finished = nil
            let previousHoldCount = coordinator.held.count
            if step.back { tab.goBack() } else { tab.goForward() }
            let identity = tab.currentAttemptIDForTests
            await waitUntil({ coordinator.held.count == index + 1 }, timeout: 10)
            let pending = try XCTUnwrap(coordinator.held.dropFirst(previousHoldCount).first,
                "Step \(index) must hold the new history traversal before resuming it")
            XCTAssertEqual(pending.navigationID, identity, "Preparation must retain the history operation's identity")
            // URL 相同不能证明已经回到目标历史项；等待 WebKit 的真实游标。
            await waitUntil({ trace.finished != nil && history.currentItem === step.item && !view.isLoading && !tab.isLoading }, timeout: 10)
            XCTAssertNotNil(trace.finished, "Step \(index) must finish. Error: \(tab.loadingError ?? "none")")
            XCTAssertTrue(tab.webView === view)
            XCTAssertTrue(history.currentItem === step.item,
                "Fallback must traverse the original item rather than append its URL. Step \(index): "
                    + "current \(String(describing: history.currentItem.map(ObjectIdentifier.init))), "
                    + "source \(String(describing: source.map(ObjectIdentifier.init))), held \(String(describing: heldItem.map(ObjectIdentifier.init))), "
                    + "expected \(ObjectIdentifier(step.item))")
            XCTAssertEqual(history.backList, step.previous)
            XCTAssertEqual(history.forwardList, step.next)
            XCTAssertEqual(tab.currentAttemptIDForTests, pending.navigationID)
            XCTAssertEqual(view.url, step.item.url)
            XCTAssertEqual(tab.committedMainFrameURL, step.item.url)
            XCTAssertNil(tab.loadingError)
            XCTAssertEqual(tab.canGoBack, !step.previous.isEmpty)
            XCTAssertEqual(tab.canGoForward, !step.next.isEmpty)
            XCTAssertEqual(coordinator.held.count, index + 1, "Resuming the same attempt must not prepare in a loop")
            guard history.currentItem === step.item else { return }
        }
    }

    func testOptionalHistoryFallbackEndsWhenOriginalDocumentRetires() async throws {
        try await verifyOptionalHistoryFallbackRetirement(detachStore: false)
    }

    func testOptionalHistoryFallbackEndsWhenStoreDetaches() async throws {
        try await verifyOptionalHistoryFallbackRetirement(detachStore: true)
    }

    private func verifyOptionalHistoryFallbackRetirement(detachStore: Bool) async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("reload-history-page"), second = root.appendingPathComponent("reload-history-next")
        let tab = makeTab()
        let coordinator = OptionalHistoryPreparation()
        coordinator.enabled = false
        if detachStore {
            let store = WKWebsiteDataStore.nonPersistent()
            coordinator.store = store
            tab.rebindWebsiteDataStore(store, host: "127.0.0.1")
        }
        tab.hostCoordinator = coordinator
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true; tab.stop() }
        let view = tab.webView, store = tab.websiteDataStore
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        XCTAssertEqual(tab.committedMainFrameURL, second)
        let before = origin.receivedRequests.count
        XCTAssertEqual(origin.receivedRequests.map(\.method), ["GET", "GET"])
        XCTAssertEqual(origin.receivedRequests.map(\.target), [first.path, second.path])
        coordinator.onHold = { pending in
            tab.continueWithoutDefaultRoute(pending)
            if detachStore { XCTAssertTrue(tab.detachStoreDuringProxyHold(pending)) }
            else { XCTAssertTrue(tab.retireOriginalDocumentDuringProxyHold(pending)) }
        }
        coordinator.enabled = true
        tab.goBack()
        await waitUntil { coordinator.held.count == 1 }
        let pending = try XCTUnwrap(coordinator.held.last)
        // Let the cancelled rollback task resume; it must not leave a loading hold.
        await Task.yield()
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertNil(tab.heldProxyRequestForTests)
        XCTAssertFalse(tab.matchesPendingAddressNavigation(pending))
        XCTAssertFalse(tab.isLoading)
        XCTAssertNotNil(tab.loadingError)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
        XCTAssertFalse(tab.isResident)
        XCTAssertEqual(tab.committedMainFrameURL, second)
        XCTAssertEqual(origin.receivedRequests.count, before, "Retirement must not resend the history URL")
        XCTAssertNil(view.load(URLRequest(url: first)), "The retired document must remain terminal")
        if detachStore {
            XCTAssertFalse(tab.websiteDataStore === store)
            XCTAssertTrue(tab.websiteDataStore === tab.originalWebsiteDataStore)
        } else { XCTAssertTrue(tab.websiteDataStore === store) }
    }

    func testOptionalHistoryFallbackSurvivesSameStoreDetach() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("reload-history-page"), second = root.appendingPathComponent("reload-history-next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true; tab.stop() }
        let view = tab.webView, history = view.backForwardList, store = tab.websiteDataStore
        let firstItem = try XCTUnwrap(history.currentItem), initialBack = history.backList
        let nonce = UUID().uuidString
        // Seed only this document, once. A new document cannot inherit this nonce.
        let seededNonce: Any? = try await view.evaluateJavaScript("""
            Object.defineProperty(document, '__aegisHistoryNonce', { value: '\(nonce)' });
            document.__aegisHistoryNonce;
            """, in: nil, contentWorld: .page)
        XCTAssertEqual(try XCTUnwrap(seededNonce as? String), nonce)
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        let secondItem = try XCTUnwrap(history.currentItem)
        let baseline = origin.receivedRequests, before = baseline.count
        XCTAssertEqual(baseline.map(\.method), ["GET", "GET"])
        XCTAssertEqual(baseline.map(\.target), [first.path, second.path])
        let trace = PageNavigationTrace(tab)
        view.navigationDelegate = trace
        defer { view.navigationDelegate = tab }
        let coordinator = OptionalHistoryPreparation()
        coordinator.onHold = { pending in
            tab.continueWithoutDefaultRoute(pending)
            XCTAssertTrue(tab.detachStoreDuringProxyHold(pending))
            XCTAssertEqual(origin.receivedRequests.count, before)
        }
        tab.hostCoordinator = coordinator
        tab.goBack()
        await waitUntil({ trace.finished != nil && history.currentItem === firstItem && !view.isLoading && !tab.isLoading }, timeout: 10)
        let started = try XCTUnwrap(trace.started), finished = try XCTUnwrap(trace.finished)
        XCTAssertTrue(started === finished)
        XCTAssertEqual(coordinator.held.count, 1)
        let pending = try XCTUnwrap(coordinator.held.first)
        XCTAssertEqual(trace.startedAttemptID, pending.navigationID)
        XCTAssertEqual(tab.currentAttemptIDForTests, pending.navigationID)
        XCTAssertEqual(tab.recoveryLoadCount, 0)
        XCTAssertFalse(tab.isLoading)
        XCTAssertFalse(view.isLoading)
        XCTAssertEqual(tab.committedMainFrameURL, first)
        XCTAssertEqual(view.url, first)
        XCTAssertNil(tab.loadingError)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertTrue(history.currentItem === firstItem)
        XCTAssertEqual(history.backList, initialBack)
        XCTAssertEqual(history.forwardList, [secondItem])
        XCTAssertTrue(tab.webView === view)
        XCTAssertTrue(tab.websiteDataStore === store)
        let restoredState: Any? = try await view.evaluateJavaScript("""
            (() => {
                try {
                    if (location.href !== '\(first.absoluteString)') return 'invalid';
                    if (!Object.prototype.hasOwnProperty.call(document, '__aegisHistoryNonce')) return 'new-document';
                    return typeof document.__aegisHistoryNonce === 'string' && document.__aegisHistoryNonce === '\(nonce)'
                        ? 'preserved-document' : 'invalid';
                } catch { return 'invalid'; }
            })();
            """, in: nil, contentWorld: .page)
        let documentState = try XCTUnwrap(restoredState as? String)
        let requests = origin.receivedRequests
        switch documentState {
        case "preserved-document":
            XCTAssertEqual(requests.count, before, "The original DOM/JS must resume without another request")
            XCTAssertEqual(requests.map(\.method), ["GET", "GET"])
            XCTAssertEqual(requests.map(\.target), [first.path, second.path])
        case "new-document":
            XCTAssertEqual(requests.count, before + 1)
            XCTAssertEqual(requests.map(\.method), ["GET", "GET", "GET"])
            XCTAssertEqual(requests.map(\.target), [first.path, second.path, first.path])
        default:
            XCTFail("History restoration returned invalid document evidence: \(documentState)")
        }
    }

    func testNewExplicitProxyHoldOwnsPendingAfterOptionalHistoryFallback() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("reload-history-page"), second = root.appendingPathComponent("reload-history-next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true; tab.stop() }
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        let view = tab.webView, store = tab.websiteDataStore, before = origin.receivedRequests.count
        XCTAssertEqual(origin.receivedRequests.map(\.method), ["GET", "GET"])
        XCTAssertEqual(origin.receivedRequests.map(\.target), [first.path, second.path])
        let coordinator = OptionalHistoryPreparation()
        coordinator.onHold = { pending in
            tab.continueWithoutDefaultRoute(pending)
            XCTAssertTrue(tab.ensureProxyHold(pending))
        }
        tab.hostCoordinator = coordinator
        tab.goBack()
        await waitUntil { coordinator.held.count == 1 }
        let pending = try XCTUnwrap(coordinator.held.last)
        await Task.yield()
        XCTAssertTrue(tab.matchesPendingAddressNavigation(pending))
        XCTAssertNotNil(tab.heldProxyRequestForTests)
        XCTAssertTrue(tab.isLoading)
        XCTAssertNil(tab.loadingError)
        XCTAssertEqual(origin.receivedRequests.count, before)
        XCTAssertTrue(tab.websiteDataStore === store)
        coordinator.enabled = false
        XCTAssertTrue(tab.openPendingAddressViaProxy(pending, recoveryOperationID: UUID()))
        await waitUntil({
            let replacement = tab.webView
            if replacement.window == nil { replacement.frame = window.bounds; window.rootViewController?.view.addSubview(replacement) }
            return tab.committedMainFrameURL == first && !tab.isLoading
        }, timeout: 10)
        XCTAssertEqual(tab.committedMainFrameURL, first)
        XCTAssertFalse(tab.isLoading)
        XCTAssertNil(tab.loadingError)
        XCTAssertEqual(tab.currentAttemptIDForTests, pending.navigationID)
        XCTAssertTrue(tab.proxyRecoveryCommitted)
        XCTAssertEqual(tab.recoveryLoadCount, 1)
        XCTAssertEqual(origin.receivedRequests.dropFirst(before).map(\.method), ["GET"])
        XCTAssertEqual(origin.receivedRequests.dropFirst(before).map(\.target), [first.path])
        XCTAssertFalse(tab.webView === view)
        XCTAssertTrue(tab.websiteDataStore === store)
    }

    func testOptionalHistoryFallbackCannotResumeAfterStop() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("reload-history-page"), second = root.appendingPathComponent("reload-history-next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true; tab.stop() }
        let view = tab.webView, history = view.backForwardList, store = tab.websiteDataStore
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        let source = try XCTUnwrap(history.currentItem), back = history.backList, forward = history.forwardList
        let before = origin.receivedRequests.count
        XCTAssertEqual(origin.receivedRequests.map(\.method), ["GET", "GET"])
        XCTAssertEqual(origin.receivedRequests.map(\.target), [first.path, second.path])
        let coordinator = OptionalHistoryPreparation()
        coordinator.onHold = { pending in tab.continueWithoutDefaultRoute(pending); tab.stop() }
        tab.hostCoordinator = coordinator
        tab.goBack()
        await waitUntil { coordinator.held.count == 1 && history.currentItem === source && !view.isLoading }
        let identity = tab.currentAttemptIDForTests
        await Task.yield()
        XCTAssertNotEqual(identity, coordinator.held.last?.navigationID)
        XCTAssertEqual(tab.currentAttemptIDForTests, identity)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertFalse(tab.isLoading)
        XCTAssertNil(tab.loadingError)
        XCTAssertEqual(tab.committedMainFrameURL, second)
        XCTAssertTrue(history.currentItem === source)
        XCTAssertEqual(history.backList, back); XCTAssertEqual(history.forwardList, forward)
        XCTAssertTrue(tab.webView === view); XCTAssertTrue(tab.websiteDataStore === store)
        XCTAssertEqual(origin.receivedRequests.count, before)
    }

#if DEBUG && targetEnvironment(simulator)
    func testExpiredOptionalHistoryFallbackCannotTraverseRestoredSourceOrRestartDeadline() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("reload-history-page"), second = root.appendingPathComponent("reload-history-next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true; tab.stop() }
        let view = tab.webView, history = view.backForwardList, store = tab.websiteDataStore
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        let source = try XCTUnwrap(history.currentItem), back = history.backList, forward = history.forwardList
        let before = origin.receivedRequests.count
        XCTAssertEqual(origin.receivedRequests.map(\.method), ["GET", "GET"])
        XCTAssertEqual(origin.receivedRequests.map(\.target), [first.path, second.path])
        let trace = PageNavigationTrace(tab)
        view.navigationDelegate = trace
        defer { view.navigationDelegate = tab }
        let coordinator = OptionalHistoryPreparation()
        tab.hostCoordinator = coordinator
        tab.goBack()
        await waitUntil { coordinator.held.count == 1 && history.currentItem === source && !view.isLoading }
        XCTAssertTrue(history.currentItem === source, "WebKit must restore the source before the expired resume")
        let pending = try XCTUnwrap(coordinator.held.last)
        XCTAssertEqual(origin.receivedRequests.count, before)
        let policies = trace.requests.count
        tab.historyRollbackTimeoutForTesting = .zero
        tab.continueWithoutDefaultRoute(pending)
        // A duplicate callback must not replace the already-expired owner or deadline.
        tab.historyRollbackTimeoutForTesting = .seconds(2)
        tab.continueWithoutDefaultRoute(pending)
        await waitUntil { !tab.isLoading }
        XCTAssertFalse(tab.isLoading)
        XCTAssertNil(tab.pendingAddressNavigation)
        XCTAssertNotNil(tab.loadingError)
        XCTAssertEqual(tab.currentAttemptIDForTests, pending.navigationID)
        XCTAssertEqual(tab.committedMainFrameURL, second)
        XCTAssertTrue(history.currentItem === source)
        XCTAssertEqual(history.backList, back); XCTAssertEqual(history.forwardList, forward)
        XCTAssertTrue(tab.webView === view); XCTAssertTrue(tab.websiteDataStore === store)
        XCTAssertEqual(trace.requests.count, policies, "Expired resume must not issue go(to:)")
        XCTAssertNil(trace.finished)
        XCTAssertEqual(origin.receivedRequests.count, before)
    }
#endif

    func testOldOptionalHistoryFallbackCannotOverwriteNewNavigation() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("page"), second = root.appendingPathComponent("next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true }
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        let coordinator = OptionalHistoryPreparation()
        tab.hostCoordinator = coordinator
        tab.goBack()
        await waitUntil { coordinator.held.count == 1 }
        let pending = try XCTUnwrap(coordinator.held.last)
        coordinator.enabled = false
        let newer = root.appendingPathComponent("newer")
        tab.continueWithoutDefaultRoute(pending)
        tab.load(newer)
        await waitUntil { tab.committedMainFrameURL == newer && !tab.isLoading }
        let history = tab.webView.backForwardList, item = history.currentItem, back = history.backList
        let identity = tab.currentAttemptIDForTests
        tab.continueWithoutDefaultRoute(pending)
        await Task.yield()
        XCTAssertEqual(tab.currentAttemptIDForTests, identity)
        XCTAssertTrue(history.currentItem === item); XCTAssertEqual(history.backList, back)
        XCTAssertEqual(tab.committedMainFrameURL, newer); XCTAssertFalse(tab.isLoading)
    }

    func testWebKitOwnedHistoryKeepsExactItemsWithoutOptionalPreparation() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("page"), second = root.appendingPathComponent("next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true }
        let view = tab.webView, history = view.backForwardList
        let trace = PageNavigationTrace(tab)
        view.navigationDelegate = trace
        defer { view.navigationDelegate = tab }
        view.allowsBackForwardNavigationGestures = true
        let firstItem = try XCTUnwrap(history.currentItem)
        tab.load(second)
        await waitUntil({ trace.finished != nil && history.currentItem !== firstItem && history.currentItem?.url == second && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "第二个历史文档必须完成加载")
        let secondItem = try XCTUnwrap(history.currentItem)
        trace.finished = nil
        tab.load(first)
        await waitUntil({ trace.finished != nil && history.currentItem !== secondItem && history.currentItem?.url == first && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "重复 URL 的历史文档必须完成加载")
        let duplicate = try XCTUnwrap(history.currentItem)
        let coordinator = OptionalHistoryPreparation()
        tab.hostCoordinator = coordinator
        trace.finished = nil
        _ = view.goBack() // Like a gesture, this traversal belongs to WebKit rather than navigateHistory.
        await waitUntil({ trace.finished != nil && history.currentItem === secondItem && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "WebKit 历史遍历必须完成：\(tab.loadingError ?? "无加载错误")")
        XCTAssertTrue(history.currentItem === secondItem)
        XCTAssertTrue(history.forwardItem === duplicate)
        trace.finished = nil
        _ = try await view.evaluateJavaScript("history.back(); true")
        await waitUntil({ trace.finished != nil && history.currentItem === firstItem && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "WebKit 历史遍历必须完成：\(tab.loadingError ?? "无加载错误")")
        XCTAssertTrue(history.currentItem === firstItem)
        XCTAssertEqual(history.forwardList, [secondItem, duplicate])
        trace.finished = nil
        _ = try await view.evaluateJavaScript("history.forward(); true")
        await waitUntil({ trace.finished != nil && history.currentItem === secondItem && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "WebKit 历史遍历必须完成：\(tab.loadingError ?? "无加载错误")")
        XCTAssertTrue(history.currentItem === secondItem)
        trace.finished = nil
        _ = view.goForward()
        await waitUntil({ trace.finished != nil && history.currentItem === duplicate && !view.isLoading && !tab.isLoading }, timeout: 10)
        XCTAssertNotNil(trace.finished, "WebKit 历史遍历必须完成：\(tab.loadingError ?? "无加载错误")")
        XCTAssertTrue(history.currentItem === duplicate)
        XCTAssertTrue(history.backItem === secondItem)
        XCTAssertTrue(coordinator.held.isEmpty, "Optional preparation cannot cancel a traversal whose exact target is private to WebKit")
        XCTAssertTrue(tab.webView === view)
    }

    func testOptionalHistoryFallbackRejectsChangedHistoryContext() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("page"), second = root.appendingPathComponent("next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true }
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        let coordinator = OptionalHistoryPreparation()
        tab.hostCoordinator = coordinator
        tab.goBack()
        await waitUntil { coordinator.held.count == 1 }
        let pending = try XCTUnwrap(coordinator.held.last), view = tab.webView
        _ = try await view.evaluateJavaScript("history.pushState({}, '', '/changed-during-preparation'); true")
        let changed = try XCTUnwrap(view.backForwardList.currentItem), back = view.backForwardList.backList
        tab.continueWithoutDefaultRoute(pending)
        await waitUntil { !tab.isLoading }
        XCTAssertTrue(view.backForwardList.currentItem === changed)
        XCTAssertEqual(view.backForwardList.backList, back)
        XCTAssertEqual(view.url?.path, "/changed-during-preparation")
        XCTAssertNotNil(tab.loadingError)
    }

    func testWebKitOwnedHistoryStillHoldsForRequiredProtection() async throws {
        let origin = try PreservingRedirectOrigin(status: 307)
        defer { origin.stop() }
        let root = try await origin.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("page"), second = root.appendingPathComponent("next")
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true }
        tab.load(second)
        await waitUntil { tab.committedMainFrameURL == second && !tab.isLoading }
        let view = tab.webView, coordinator = OptionalHistoryPreparation()
        coordinator.required = true
        tab.hostCoordinator = coordinator
        _ = view.goBack()
        await waitUntil { coordinator.held.count == 1 }
        tab.failPendingProxyNavigation(try XCTUnwrap(coordinator.held.last))
        XCTAssertFalse(tab.isLoading); XCTAssertNotNil(tab.loadingError)
        XCTAssertTrue(tab.loadingErrorAllowsProxyRetry)
        XCTAssertNil(view.load(URLRequest(url: first)), "Required protection must keep the original realm terminal")
        XCTAssertEqual(tab.committedMainFrameURL, second)
    }

    func testReal307308And303RedirectsNeverInventSafePostReplay() async throws {
        for status in [307, 308, 303] {
            let origin = try PreservingRedirectOrigin(status: status)
            defer { origin.stop() }
            // Drive the redirect from the original POST without a session startup navigation.
            let tab = coldRequestTab(profile: .standard)
            let coordinator = AccessHostStoreCoordinator()
            tab.hostCoordinator = coordinator
            let redirect = try await origin.redirectURL()
            let window = try requestWindow(for: tab)
            defer { window.isHidden = true; tab.stop() }
            var request = URLRequest(url: redirect)
            request.httpMethod = "POST"
            tab.load(request)
            await waitUntil({ origin.redirectedMethod != nil }, timeout: 10)
            XCTAssertEqual(origin.redirectedMethod, status == 303 ? "GET" : "POST", "HTTP \(status)")
            let navigation = try XCTUnwrap(tab.currentNavigationForTests)
            tab.webView(tab.webView, didFailProvisionalNavigation: navigation, withError: NSError(
                domain: NSURLErrorDomain, code: NSURLErrorTimedOut
            ))
            XCTAssertEqual(tab.lastMainFrameFailure?.method, "POST", "HTTP \(status)")
            XCTAssertFalse(tab.loadingErrorAllowsProxyRetry, "HTTP \(status)")
            XCTAssertEqual(tab.recoveryLoadCount, 0)
        }
    }
}

// Interpose only the observed callbacks; the product delegate still handles each decision.
@MainActor
private final class PageNavigationTrace: NSObject, WKNavigationDelegate {
    let tab: BrowserTab
    var firstType: WKNavigationType?
    var requests: [URLRequest] = []
    var started: WKNavigation?
    var redirect: WKNavigation?
    var finished: WKNavigation?
    var startedAttemptID: String?
    init(_ tab: BrowserTab) { self.tab = tab }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 preferences: WKWebpagePreferences,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        firstType = firstType ?? action.navigationType
        requests.append(action.request)
        print("WK policy type=\(action.navigationType.rawValue) \(action.request.httpMethod ?? "?") \(action.request.url?.path ?? "?")")
        tab.webView(view, decidePolicyFor: action, preferences: preferences, decisionHandler: decisionHandler)
    }
    func webView(_ view: WKWebView, didStartProvisionalNavigation nav: WKNavigation!) {
        started = nav
        tab.webView(view, didStartProvisionalNavigation: nav)
        startedAttemptID = tab.currentAttemptIDForTests
        print("WK start \(ObjectIdentifier(nav))")
    }
    func webView(_ view: WKWebView, didReceiveServerRedirectForProvisionalNavigation nav: WKNavigation!) {
        redirect = nav
        print("WK redirect \(ObjectIdentifier(nav))")
        tab.webView(view, didReceiveServerRedirectForProvisionalNavigation: nav)
    }
    // 观察导航时仍转发失败和进程终止，不能让测试代理吞掉产品错误路径。
    func webView(_ view: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
        print("WK provisional failure \(error)")
        tab.webView(view, didFailProvisionalNavigation: nav, withError: error)
    }
    func webView(_ view: WKWebView, didFail nav: WKNavigation!, withError error: Error) {
        print("WK failure \(error)")
        tab.webView(view, didFail: nav, withError: error)
    }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
        tab.webViewWebContentProcessDidTerminate(view)
    }
    func webView(_ view: WKWebView, didCommit nav: WKNavigation!) {
        print("WK commit \(ObjectIdentifier(nav))")
        tab.webView(view, didCommit: nav)
    }
    func webView(_ view: WKWebView, didFinish nav: WKNavigation!) {
        finished = nav
        print("WK finish \(ObjectIdentifier(nav))")
        tab.webView(view, didFinish: nav)
    }
}

private final class PreservingRedirectOrigin: @unchecked Sendable {
    private let listener: NWListener
    private let status: Int
    private let finishRedirect: Bool
    private let request = Mutex<(String, String, String, Int)?>(nil)
    private let connections = Mutex<[NWConnection]>([])
    struct ReceivedRequest: Sendable {
        let method: String
        let target: String
        let body: String
        let authorization: String?
    }
    private let received = Mutex<[ReceivedRequest]>([])
    private let failedReloadAllowed = Mutex(false)
    var receivedRequests: [ReceivedRequest] { received.withLock { $0 } }
    func allowFailedReload() { failedReloadAllowed.withLock { $0 = true } }
    var redirectedMethod: String? { request.withLock { $0?.0 } }

    var redirectedBody: String? { request.withLock { $0?.1 } }
    var redirectedTarget: String? { request.withLock { $0?.2 } }
    var redirectedCount: Int { request.withLock { $0?.3 ?? 0 } }

    init(status: Int, finishRedirect: Bool = false) throws {
        self.finishRedirect = finishRedirect
        self.status = status
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
        listener.start(queue: DispatchQueue(label: "aegis.tests.preserving-redirect"))
    }

    func redirectURL() async throws -> URL {
        let deadline = Date().addingTimeInterval(3)
        while (listener.port?.rawValue ?? 0) == 0, Date() < deadline { try await Task.sleep(for: .milliseconds(10)) }
        let port = try XCTUnwrap(listener.port)
        XCTAssertGreaterThan(port.rawValue, 0)
        return try XCTUnwrap(URL(string: "http://127.0.0.1:\(port.rawValue)/redirect"))
    }

    private func accept(_ connection: NWConnection) {
        connections.withLock { $0.append(connection) }
        connection.start(queue: DispatchQueue(label: "aegis.tests.redirect-connection"))
        receive(connection, buffered: Data())
    }

    private func receive(_ connection: NWConnection, buffered: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, _, _ in
            guard let self, let data, !data.isEmpty else { return }
            let bytes = buffered + data
            guard bytes.count < 65_536 else { connection.cancel(); return }
            let text = String(decoding: bytes, as: UTF8.self)
            guard let split = text.range(of: "\r\n\r\n") else { self.receive(connection, buffered: bytes); return }
            let headers = text[..<split.lowerBound].components(separatedBy: "\r\n")
            let body = String(text[split.upperBound...])
            let length = headers.first { $0.lowercased().hasPrefix("content-length:") }
                .flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
            guard body.utf8.count >= length else { self.receive(connection, buffered: bytes); return }
            let first = headers[0].split(separator: " ")
            guard first.count >= 2 else { return }
            if first[1].hasPrefix("/reload-") {
                let authorization = headers.first { $0.lowercased().hasPrefix("authorization:") }
                    .map { String($0.dropFirst(14)).trimmingCharacters(in: .whitespaces) }
                self.received.withLock { $0.append(ReceivedRequest(method: String(first[0]), target: String(first[1]), body: body, authorization: authorization)) }
                if first[1].hasPrefix("/reload-failure-"), !self.failedReloadAllowed.withLock({ $0 }) {
                    connection.cancel()
                    return
                }
            }
            let response: String
            if first[1] == "/redirect", let port = self.listener.port {
                response = "HTTP/1.1 \(self.status) Redirect\r\nLocation: http://127.0.0.1:\(port.rawValue)/kept\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            } else {
                if first[1] == "/kept" || first[1].hasPrefix("/kept?") {
                    self.request.withLock { $0 = (String(first[0]), body, String(first[1]), ($0?.3 ?? 0) + 1) }
                    guard self.finishRedirect else { return }
                }
                let html: String
                if first[1] == "/reload-spa-pushState" || first[1] == "/reload-spa-replaceState" {
                    let route = first[1] == "/reload-spa-pushState" ? "pushState" : "replaceState"
                    html = "<main>SPA source</main><script>history.\(route)({},'', '/reload-spa-normalized')</script>"
                } else if first[1] == "/opaque-parent" {
                    html = "<iframe sandbox='allow-scripts' src='/opaque-frame'></iframe>"
                } else if first[1] == "/opaque-frame" {
                    html = "<script>window.webkit.messageHandlers.opaqueFrame.postMessage('ready')</script>"
                } else {
                    html = "<a href='/redirect'>link</a><form action='/redirect' method='post'><input name='item' value='one'></form>"
                }
                let cache = first[1].hasPrefix("/reload-") ? "Cache-Control: no-store\r\n" : ""
                response = "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\(cache)Content-Length: \(html.utf8.count)\r\nConnection: close\r\n\r\n" + (first[0] == "HEAD" ? "" : html)
            }
            connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
    }

    func stop() {
        listener.cancel()
        connections.withLock { active in
            active.forEach { $0.cancel() }
            active.removeAll()
        }
    }
}

extension AccessNavigationRecoveryTests {
    func testSecurityOriginValidationPreservesHostAndPortAndRejectsOpaqueOrMalformedValues() throws {
        for (scheme, host, port, expected) in [
            ("HTTP", "LOCALHOST", 0, "http://localhost"),
            ("https", "example.test", 443, "https://example.test"),
            ("http", "127.0.0.1", 8768, "http://127.0.0.1:8768"),
            ("https", "::1", 65535, "https://[::1]:65535"),
            ("http", "[::1]", 80, "http://[::1]"),
            ("https", "食狮.com.cn", 0, "https://xn--85x722f.com.cn"),
            ("https", "xn--85x722f.com.cn", 0, "https://xn--85x722f.com.cn")
        ] {
            let url = try XCTUnwrap(BrowserTab.securityOriginURL(scheme: scheme, host: host, port: port), "\(scheme) \(host) \(port)")
            XCTAssertEqual(BrowserPreferences.origin(url), expected)
            let roundTrip = try XCTUnwrap(BrowserTab.securityOriginURL(
                scheme: try XCTUnwrap(url.scheme), host: try XCTUnwrap(url.host), port: url.port ?? 0))
            XCTAssertEqual(BrowserPreferences.origin(roundTrip), expected)
        }
        for (scheme, host, port) in [
            ("", "", 0), ("null", "", 0), ("about", "", 0), ("data", "", 0),
            ("http:", "example.test", 0), ("ht\ntp", "example.test", 0),
            ("https", "", 443), ("https", "example.test", -1), ("https", "example.test", 65536),
            ("https", "good.test@evil.test", 0), ("https", "good.test/evil", 0),
            ("https", "good.test?evil", 0), ("https", "good.test#evil", 0),
            ("https", "good.test\\evil", 0), ("https", "good.test%2Fevil", 0),
            ("https", " good.test", 0), ("https", "good.test:443", 0),
            ("https", "[not-ipv6]", 0), ("https", "::1%lo0", 0), ("https", "a..test", 0)
        ] {
            XCTAssertNil(BrowserTab.securityOriginURL(scheme: scheme, host: host, port: port), "\(scheme) \(host) \(port)")
        }
    }

    func testOpaqueSandboxedFrameDialogsAndMediaDenyExactlyOnceWithoutTopLevelAttribution() async throws {
        let service = try PreservingRedirectOrigin(status: 307)
        defer { service.stop() }
        let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("opaque-parent")
        let tab = makeTab()
        let view = tab.webView
        let probe = OpaqueFrameProbe()
        // Register before either HTTP document loads; no about:srcdoc policy bypass.
        view.configuration.userContentController.add(probe, name: "opaqueFrame")
        defer { view.configuration.userContentController.removeScriptMessageHandler(forName: "opaqueFrame") }
        let window = try await attachPage(tab, at: page)
        defer { window.isHidden = true }
        XCTAssertTrue(tab.webView === view)
        await waitUntil({ probe.frame != nil }, timeout: 20)
        let frame = try XCTUnwrap(probe.frame, "Must capture a real sandboxed WebKit frame")
        let origin = frame.securityOrigin
        XCTAssertFalse(frame.isMainFrame)
        XCTAssertEqual(frame.request.url, page.deletingLastPathComponent().appendingPathComponent("opaque-frame"))
        XCTAssertNil(BrowserTab.securityOriginURL(scheme: origin.protocol, host: origin.host, port: origin.port))
        XCTAssertNotNil(BrowserPreferences.origin(page), "Top-level page has a concrete origin that must not be borrowed")
        // WebKit itself may suppress sandboxed modal APIs. Exercise every native
        // callback with its real opaque WKFrameInfo so that cannot mask this crash.
        var callbacks: [String] = []
        tab.webView(view, runJavaScriptAlertPanelWithMessage: "Opaque alert", initiatedByFrame: frame) { callbacks.append("alert") }
        tab.webView(view, runJavaScriptConfirmPanelWithMessage: "Opaque confirm", initiatedByFrame: frame) {
            XCTAssertFalse($0); callbacks.append("confirm")
        }
        tab.webView(view, runJavaScriptTextInputPanelWithPrompt: "Opaque prompt", defaultText: "unsafe", initiatedByFrame: frame) {
            XCTAssertNil($0); callbacks.append("prompt")
        }
        for type in [WKMediaCaptureType.camera, .microphone, .cameraAndMicrophone] {
            tab.webView(view, requestMediaCapturePermissionFor: origin, initiatedByFrame: frame, type: type) {
                XCTAssertEqual($0, .deny); callbacks.append("media")
            }
        }
        await Task.yield()
        XCTAssertEqual(callbacks, ["alert", "confirm", "prompt", "media", "media", "media"])
        XCTAssertNil(tab.javaScriptDialog)
        XCTAssertNil(window.rootViewController?.presentedViewController)
    }

    func testWebKitAlertConfirmAndPromptPresentOriginAndReturnUserChoices() async throws {
        let service = try PreservingRedirectOrigin(status: 307)
        defer { service.stop() }
        let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
        let tab = makeTab()
        let window = try await attachPage(tab, at: page)
        defer { window.isHidden = true }
        let result = Task { @MainActor in
            try await tab.webView.evaluateJavaScript("alert('Synthetic alert'); JSON.stringify([confirm('Synthetic confirm'), prompt('Synthetic prompt', 'initial')])") as? String
        }
        defer { result.cancel() }
        for (message, text) in [("Synthetic alert", ""), ("Synthetic confirm", ""), ("Synthetic prompt", "synthetic answer")] {
            await waitUntil { tab.javaScriptDialog?.controller.message == message }
            let dialog = try XCTUnwrap(tab.javaScriptDialog)
            XCTAssertEqual(dialog.controller.title, BrowserPreferences.origin(page))
            XCTAssertTrue(window.rootViewController?.presentedViewController === dialog.controller)
            if message == "Synthetic prompt" { XCTAssertEqual(dialog.controller.textFields?.first?.text, "initial") }
            dialog.finish(accept: true, text: text)
            dialog.finish(accept: false) // Late dismissal cannot change a delivered choice.
        }
        let answer = try await result.value
        XCTAssertEqual(answer, "[true,\"synthetic answer\"]")
        XCTAssertNil(tab.javaScriptDialog)
    }

    func testWebKitDialogCancellationOnProfileDocumentBackgroundAndCloseDoesNotStall() async throws {
        for trigger in 0..<10 {
            let service = try PreservingRedirectOrigin(status: 307)
            defer { service.stop() }
            let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
            let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
            defer { browser.closeWindow() }
            let tab = try XCTUnwrap(browser.activeTab)
            let window = try await attachPage(tab, at: page)
            defer { window.isHidden = true }
            var returned = false
            let evaluation = Task { @MainActor in
                defer { returned = true }
                return try? await tab.webView.evaluateJavaScript("confirm('Synthetic pending confirmation')") as? Bool
            }
            defer { evaluation.cancel() }
            await waitUntil { tab.javaScriptDialog != nil }
            let dialog = try XCTUnwrap(tab.javaScriptDialog)
            switch trigger {
            case 0: browser.switchProfile(to: .privateMode)
            case 1: tab.load(page.appendingPathComponent("replacement"))
            case 2:
                NotificationCenter.default.post(name: UIApplication.willResignActiveNotification, object: nil)
                NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
            case 3: browser.close(tab.id)
            case 4: window.rootViewController?.dismiss(animated: false)
            case 5: tab.webView.removeFromSuperview()
            case 6: window.isHidden = true
            case 7:
                NotificationCenter.default.post(name: UIScene.didDisconnectNotification, object: window.windowScene)
            case 8:
                NotificationCenter.default.post(name: UIScene.willDeactivateNotification, object: window.windowScene)
            default: browser.closeWindow()
            }
            await waitUntil { returned && tab.javaScriptDialog == nil }
            XCTAssertTrue(returned, "WebKit must be unblocked by safe cancellation")
            if [0, 2, 4, 5, 6, 7, 8].contains(trigger) {
                let answer = await evaluation.value
                XCTAssertEqual(answer, false)
            }
            dialog.finish(accept: true) // Cannot approve after cancellation/replacement.
            XCTAssertNil(tab.javaScriptDialog)
        }
    }

    func testWebKitExternalDismissalOfAlertConfirmAndPromptReturnsSafeDefaults() async throws {
        let service = try PreservingRedirectOrigin(status: 307)
        defer { service.stop() }
        let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
        let tab = makeTab()
        let window = try await attachPage(tab, at: page)
        defer { window.isHidden = true }
        let evaluation = Task { @MainActor in
            try await tab.webView.evaluateJavaScript("alert('Dismiss alert'); JSON.stringify([confirm('Dismiss confirm'), prompt('Dismiss prompt', 'initial')])") as? String
        }
        defer { evaluation.cancel() }
        for message in ["Dismiss alert", "Dismiss confirm", "Dismiss prompt"] {
            await waitUntil { tab.javaScriptDialog?.controller.message == message }
            let dialog = try XCTUnwrap(tab.javaScriptDialog)
            XCTAssertTrue(window.rootViewController?.presentedViewController === dialog.controller)
            window.rootViewController?.dismiss(animated: false)
            await waitUntil { tab.javaScriptDialog?.id != dialog.id }
            dialog.finish(accept: true, text: "late reply")
        }
        let answer = try await evaluation.value
        XCTAssertEqual(answer, "[false,null]")
        XCTAssertNil(tab.javaScriptDialog)
        XCTAssertNil(window.rootViewController?.presentedViewController)
    }

    func testNewWindowPostDeclinesStoreSwitchWithoutSendingGetOrBody() async throws {
        try await assertNewWindowPostDeclinesProtectedRoute(ready: true)
    }

    func testNewWindowPostDeclinesRequiredUnpreparedRouteWithoutSendingGetOrBody() async throws {
        try await assertNewWindowPostDeclinesProtectedRoute(ready: false)
    }

    private func assertNewWindowPostDeclinesProtectedRoute(ready: Bool) async throws {
        let service = try PreservingRedirectOrigin(status: 307, finishRedirect: true)
        defer { service.stop() }
        let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
        let suite = "aegis-popup-boundary-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = BrowserPreferences(defaults: defaults)
        var values = preferences.values; values.allowPopups = true
        try preferences.save(values)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), preferences: preferences)
        defer { browser.closeWindow() }
        let parent = try XCTUnwrap(browser.activeTab)
        let window = try await attachPage(parent, at: page)
        defer { window.isHidden = true }
        let coordinator = AccessHostStoreCoordinator()
        browser.hostCoordinator = coordinator
        let destination = try AccessSiteHost("localhost")
        if ready {
            coordinator.registry.setEndpoint(readyEndpoint(), scopeID: "ordinary", host: destination, isPrivate: false)
        }
        coordinator.setProxyEnabled(true, host: destination, scopeID: "ordinary", isPrivate: false)
        var target = try XCTUnwrap(URLComponents(url: page, resolvingAgainstBaseURL: false))
        target.host = "localhost"; target.path = "/kept"
        let encoded = try JSONSerialization.data(withJSONObject: [try XCTUnwrap(target.url).absoluteString])
        let argument = try XCTUnwrap(String(data: encoded, encoding: .utf8))
        _ = try await parent.webView.evaluateJavaScript("const f=document.forms[0]; f.action=(\(argument))[0]; f.target='_blank'; f.requestSubmit(); true")
        await waitUntil { parent.loadingError != nil }
        XCTAssertEqual(browser.standardTabs.count, 1)
        XCTAssertNil(service.redirectedMethod)
        XCTAssertNil(service.redirectedBody)
        XCTAssertTrue(parent.websiteDataStore === parent.originalWebsiteDataStore)
    }

    func testAutomaticWindowOpenRemainsBlockedByDefault() async throws {
        let service = try PreservingRedirectOrigin(status: 307, finishRedirect: true)
        defer { service.stop() }
        let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
        let suite = "aegis-popup-default-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), preferences: BrowserPreferences(defaults: defaults))
        defer { browser.closeWindow() }
        let parent = try XCTUnwrap(browser.activeTab)
        let window = try await attachPage(parent, at: page)
        defer { window.isHidden = true }
        let declined = try await parent.webView.evaluateJavaScript("window.open('/kept', '_blank') === null") as? Bool
        XCTAssertEqual(declined, true)
        XCTAssertEqual(browser.standardTabs.count, 1)
        XCTAssertNil(service.redirectedMethod)
    }

    func testAllowedPrivateNewWindowPostRetainsPrivateStoreAndInheritedSecurity() async throws {
        let service = try PreservingRedirectOrigin(status: 307, finishRedirect: true)
        defer { service.stop() }
        let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
        let suite = "aegis-private-popup-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = BrowserPreferences(defaults: defaults)
        var values = preferences.values; values.allowPopups = true
        try preferences.save(values)
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), preferences: preferences)
        defer { browser.closeWindow() }
        let ordinaryStore = try XCTUnwrap(browser.activeTab).websiteDataStore
        browser.switchProfile(to: .privateMode)
        let parent = try XCTUnwrap(browser.activeTab)
        parent.inheritedHardenedSecurity = true
        let window = try await attachPage(parent, at: page)
        defer { window.isHidden = true }
        _ = try await parent.webView.evaluateJavaScript("const f=document.forms[0]; f.action='/kept'; f.target='_blank'; f.requestSubmit(); true")
        await waitUntil { browser.privateTabs.count == 2 }
        let child = try XCTUnwrap(browser.activeTab)
        child.webView.frame = window.bounds; window.rootViewController?.view.addSubview(child.webView)
        await waitUntil { service.redirectedMethod != nil }
        XCTAssertEqual(service.redirectedMethod, "POST")
        XCTAssertEqual(service.redirectedBody, "item=one")
        XCTAssertTrue(child.profile.isPrivate)
        XCTAssertFalse(child.websiteDataStore.isPersistent)
        XCTAssertTrue(child.websiteDataStore === parent.websiteDataStore)
        XCTAssertFalse(child.websiteDataStore === ordinaryStore)
        XCTAssertTrue(child.inheritedHardenedSecurity)
        XCTAssertEqual(child.browsingScopeID, parent.browsingScopeID)
        XCTAssertTrue(browser.dataStore.history.isEmpty)
    }

    func testDirectCrossHostHistoryPreservesBothDirectionsAndStore() async throws {
        let service = try PreservingRedirectOrigin(status: 307)
        defer { service.stop() }
        let root = try await service.redirectURL().deletingLastPathComponent()
        let first = root.appendingPathComponent("page")
        var alternative = try XCTUnwrap(URLComponents(url: root.appendingPathComponent("next"), resolvingAgainstBaseURL: false))
        alternative.host = "localhost"
        let second = try XCTUnwrap(alternative.url)
        XCTAssertNotEqual(first.host, second.host)
        let tab = makeTab()
        let window = try await attachPage(tab, at: first)
        defer { window.isHidden = true }
        tab.load(second)
        await waitUntil({ tab.committedMainFrameURL == second && !tab.isLoading }, timeout: 15)
        XCTAssertEqual(tab.committedMainFrameURL, second)
        XCTAssertTrue(tab.canGoBack)
        let store = tab.websiteDataStore
        tab.goBack()
        await waitUntil({ tab.committedMainFrameURL == first && !tab.isLoading }, timeout: 15)
        XCTAssertEqual(tab.committedMainFrameURL, first)
        XCTAssertTrue(tab.websiteDataStore === store)
        XCTAssertTrue(tab.canGoForward)
        XCTAssertEqual(tab.webView.backForwardList.forwardItem?.url, second)
        tab.goForward()
        await waitUntil({ tab.committedMainFrameURL == second && !tab.isLoading }, timeout: 15)
        XCTAssertEqual(tab.committedMainFrameURL, second)
        XCTAssertTrue(tab.canGoBack)
        XCTAssertEqual(tab.webView.backForwardList.backItem?.url, first)
        XCTAssertTrue(tab.websiteDataStore === store)
    }

    func testAllowedNewWindowFormReachesFixtureAsOriginalPost() async throws {
        try await assertAllowedNewWindowPost(coordinator: nil)
    }

    func testOptionalPreparationPreservesOriginalNewWindowPostWithoutReplay() async throws {
        try await assertAllowedNewWindowPost(coordinator: OptionalWindowPreparation())
    }

    private func assertAllowedNewWindowPost(coordinator: (any BrowserHostStoreCoordinating)?) async throws {
        let service = try PreservingRedirectOrigin(status: 307, finishRedirect: true)
        defer { service.stop() }
        let page = try await service.redirectURL().deletingLastPathComponent().appendingPathComponent("page")
        let suite = "aegis-review-popups-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = BrowserPreferences(defaults: defaults)
        var values = preferences.values
        values.allowPopups = true
        try preferences.save(values)
        let session = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), preferences: preferences)
        defer { session.closeWindow() }
        let parent = try XCTUnwrap(session.activeTab)
        let window = try await attachPage(parent, at: page)
        defer { window.isHidden = true }
        if coordinator != nil {
            // A fresh public destination under default privacy has optional
            // preparation, while the existing original route is still allowed.
            let policy = AccessHostStoreCoordinator(defaultLocationPrivacy: true)
            let publicURL = URL(string: "https://optional-popup.example.invalid/kept")!
            XCTAssertTrue(policy.requiresProxyPreparation(tab: parent, url: publicURL))
            XCTAssertFalse(policy.requiresProxy(tab: parent, url: publicURL))
            session.hostCoordinator = coordinator
        }
        _ = try await parent.webView.evaluateJavaScript("const f=document.forms[0]; f.action='/kept'; f.target='_blank'; f.requestSubmit(); true")
        await waitUntil({ session.activeTab?.id != parent.id }, timeout: 10)
        let child = try XCTUnwrap(session.activeTab)
        XCTAssertNotEqual(child.id, parent.id)
        child.webView.frame = window.bounds
        window.rootViewController?.view.addSubview(child.webView)
        await waitUntil({ service.redirectedMethod != nil }, timeout: 15)
        XCTAssertEqual(service.redirectedMethod, "POST")
        XCTAssertEqual(service.redirectedBody, "item=one")
        XCTAssertTrue(child.webView.configuration.processPool === parent.webView.configuration.processPool)
        XCTAssertTrue(child.websiteDataStore === parent.websiteDataStore)
        XCTAssertFalse(child.webView.configuration.userContentController === parent.webView.configuration.userContentController)
    }

    func testSafeNewWindowGetSanitizesLinksAndSelectsTheDestinationStore() async throws {
        for switchesStore in [false, true] {
            let service = try PreservingRedirectOrigin(status: 307, finishRedirect: true)
            defer { service.stop() }
            let root = try await service.redirectURL().deletingLastPathComponent()
            let page = root.appendingPathComponent("page")
            let suite = "aegis-safe-new-window-" + UUID().uuidString
            let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
            defer { defaults.removePersistentDomain(forName: suite) }
            let preferences = BrowserPreferences(defaults: defaults)
            var values = preferences.values; values.allowPopups = true
            try preferences.save(values)
            let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil), preferences: preferences)
            defer { browser.closeWindow() }
            let routing = NewWindowStoreCoordinator()
            if switchesStore { browser.hostCoordinator = routing }
            let parent = try XCTUnwrap(browser.activeTab)
            let window = try await attachPage(parent, at: page)
            defer { window.isHidden = true }
            let parentStore = parent.websiteDataStore
            var target = try XCTUnwrap(URLComponents(url: root.appendingPathComponent("kept"), resolvingAgainstBaseURL: false))
            target.host = switchesStore ? "localhost" : "127.0.0.1"
            target.query = switchesStore ? "keep=1" : "utm_source=fixture&keep=1"
            let destination = try XCTUnwrap(target.url)
            if switchesStore { XCTAssertTrue(routing.wouldSwitchStore(tab: parent, url: destination)) }
            _ = try await parent.webView.callAsyncJavaScript("""
                const link = document.querySelector('a');
                link.href = destination;
                link.target = '_blank';
                link.click();
                return true;
                """, arguments: ["destination": destination.absoluteString], in: nil, contentWorld: .page)
            await waitUntil({ browser.activeTab?.id != parent.id }, timeout: 10)
            let child = try XCTUnwrap(browser.activeTab)
            XCTAssertNotEqual(child.id, parent.id)
            await waitUntil({
                // Follow actual view replacement during destination store selection.
                let view = child.webView
                if view.window == nil { view.frame = window.bounds; window.rootViewController?.view.addSubview(view) }
                return service.redirectedMethod != nil && !child.isLoading
            }, timeout: 20)
            XCTAssertEqual(service.redirectedMethod, "GET")
            XCTAssertEqual(service.redirectedBody, "")
            XCTAssertEqual(service.redirectedTarget, "/kept?keep=1")
            XCTAssertEqual(service.redirectedCount, 1)
            XCTAssertNil(parent.loadingError)
            XCTAssertNil(child.loadingError)
            XCTAssertEqual(child.profile, parent.profile)
            XCTAssertEqual(child.groupID, parent.groupID)
            XCTAssertTrue(parent.websiteDataStore === parentStore)
            if switchesStore {
                XCTAssertTrue(parentStore === routing.sourceStore)
                XCTAssertTrue(child.websiteDataStore === routing.destinationStore)
            }
        }
    }

    func testClearingDataDisposesRetainedTabAndUnbindsOrdinaryHostStore() async throws {
        let session = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { session.closeWindow() }
        let tab = try XCTUnwrap(session.activeTab)
        let coordinator = AccessHostStoreCoordinator()
        session.hostCoordinator = coordinator
        let host = try AccessSiteHost("audit.example")
        coordinator.registry.setEndpoint(readyEndpoint(), scopeID: "ordinary", host: host, isPrivate: false)
        let store = coordinator.registry.storeForTab(tabID: tab.instanceID.uuidString, scopeID: "ordinary", isPrivate: false, targetHost: host, boundHost: nil, intent: .on)
        XCTAssertNotNil(store)
        await session.clearWebsiteData()
        XCTAssertFalse(session.standardTabs.contains { $0.id == tab.id })
        coordinator.releaseIdleResources()
        XCTAssertTrue(tab.isDisposed)
        XCTAssertTrue(coordinator.ordinaryHostStores().isEmpty)
        XCTAssertNil(tab.webView.load(URLRequest(url: URL(string: "http://127.0.0.1/late")!)))
    }
}

@MainActor
private final class OpaqueFrameProbe: NSObject, WKScriptMessageHandler {
    var frame: WKFrameInfo?
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.body as? String == "ready" { frame = message.frameInfo }
    }
}

@MainActor
private final class OptionalHistoryPreparation: BrowserHostStoreCoordinating {
    var enabled = true
    var required = false
    var store: WKWebsiteDataStore?
    var held: [BrowserPendingAddressNavigation] = []
    var onHold: (@MainActor (BrowserPendingAddressNavigation) -> Void)?
    // Local HTTP is exempt in production; this adapter controls only the optional
    // service outcome while history, policy callbacks and recovery use real WebKit.
    func requiresProxyPreparation(tab: BrowserTab, url: URL) -> Bool { enabled && tab.canTryDefaultRoute(for: url) }
    func requiresProxy(tab: BrowserTab, url: URL) -> Bool { required }
    func prepareProxyNavigation(tab: BrowserTab, request: URLRequest) -> Bool {
        guard let url = request.url, requiresProxyPreparation(tab: tab, url: url) else { return false }
        guard let pending = required ? tab.holdForProxy(request) : tab.holdForOptionalProxy(request) else { return false }
        held.append(pending)
        onHold?(pending)
        return true
    }
    func wouldSwitchStore(tab: BrowserTab, url: URL) -> Bool { false }
    func dataStoreForMainFrame(tab: BrowserTab, url: URL) -> WKWebsiteDataStore? { store }
    func mainFrameFailed(tab: BrowserTab, failure: BrowserMainFrameFailure, error: NSError) {}
    func pendingRecoveryInvalidated(tab: BrowserTab) {}
    func tabClosed(_ tab: BrowserTab) {}
    func ordinaryHostStores() -> [WKWebsiteDataStore] { [] }
    func endPrivateSession(scopeID: String) {}
}

@MainActor
private final class OptionalWindowPreparation: BrowserHostStoreCoordinating {
    func requiresProxyPreparation(tab: BrowserTab, url: URL) -> Bool { true }
    func wouldSwitchStore(tab: BrowserTab, url: URL) -> Bool { false }
    func dataStoreForMainFrame(tab: BrowserTab, url: URL) -> WKWebsiteDataStore? { nil }
    func mainFrameFailed(tab: BrowserTab, failure: BrowserMainFrameFailure, error: NSError) {}
    func pendingRecoveryInvalidated(tab: BrowserTab) {}
    func tabClosed(_ tab: BrowserTab) {}
    func ordinaryHostStores() -> [WKWebsiteDataStore] { [] }
    func endPrivateSession(scopeID: String) {}
}

@MainActor
private final class NewWindowStoreCoordinator: BrowserHostStoreCoordinating {
    let sourceStore = WKWebsiteDataStore.nonPersistent()
    let destinationStore = WKWebsiteDataStore.nonPersistent()
    func dataStoreForMainFrame(tab: BrowserTab, url: URL) -> WKWebsiteDataStore? {
        switch url.host {
        case "127.0.0.1": sourceStore
        case "localhost": destinationStore
        default: nil
        }
    }
    func wouldSwitchStore(tab: BrowserTab, url: URL) -> Bool {
        (dataStoreForMainFrame(tab: tab, url: url) ?? tab.originalWebsiteDataStore) !== tab.websiteDataStore
    }
    func mainFrameFailed(tab: BrowserTab, failure: BrowserMainFrameFailure, error: NSError) {}
    func pendingRecoveryInvalidated(tab: BrowserTab) {}
    func tabClosed(_ tab: BrowserTab) {}
    func ordinaryHostStores() -> [WKWebsiteDataStore] { [sourceStore, destinationStore] }
    func endPrivateSession(scopeID: String) {}
}
