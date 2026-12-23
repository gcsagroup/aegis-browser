import AegisPolicyKit
import Combine
import Foundation
import Network
import UIKit
import WebKit

/// Captured when WebKit hands a native download to the browser. Each event
/// keeps its own identity even when a tab requests the same URL again.
public struct BrowserAccessDownload: Equatable {
    fileprivate let requestID = UUID()
    fileprivate let selectionID: UUID
    fileprivate let windowID: UUID
    fileprivate let privateSessionID: UUID
    fileprivate let tabInstanceID: UUID
    fileprivate let navigationEpoch: UInt64
    public let tab: UUID
    public let privateMode: Bool
    public let target: URL
    public let host: String

    public static func canonicalHost(of url: URL?) -> String? {
        guard let url, ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
              let host = url.host, !host.isEmpty else { return nil }
        return RegisteredDomain.normalizedHost(host)
    }
}

/// A distinct download presentation event; URL equality does not identify a request.
public struct BrowserDownloadEvent: Identifiable {
    public let id = UUID()
    public let url: URL
    public let access: BrowserAccessDownload?
}

/// App-owned exact-host stores. Nil keeps every tab on the store it was created with.
public enum BrowserNavigationFailure {
    /// Main-frame failures that may receive one Access retry.
    /// Allow-list only: DNS, connect, connection lost, timeout.
    /// Offline, cancel, TLS/ATS, HTTP status, redirect loops, and auth challenges do not qualify.
    public static func isRecoverableNetworkFailure(_ error: NSError) -> Bool {
        guard error.domain == NSURLErrorDomain else { return false }
        switch error.code {
        case NSURLErrorCannotFindHost,
             NSURLErrorDNSLookupFailed,
             NSURLErrorCannotConnectToHost,
             NSURLErrorNetworkConnectionLost,
             NSURLErrorTimedOut:
            return true
        default:
            return false
        }
    }
}

public struct BrowserMainFrameFailure: Equatable, Sendable {
    public var failureID: UUID
    public var navigationID: String
    public var url: URL
    public var method: String
    /// True when a body, stream, auth context, or uncertain redirected method
    /// cannot safely be replayed. Blocks automatic proxy retry.
    public var hasReplayableBody: Bool
    public var recoveryOperationID: UUID?

    public init(
        failureID: UUID,
        navigationID: String,
        url: URL,
        method: String,
        hasReplayableBody: Bool = false,
        recoveryOperationID: UUID? = nil
    ) {
        self.failureID = failureID
        self.navigationID = navigationID
        self.url = url
        self.method = method
        self.hasReplayableBody = hasReplayableBody
        self.recoveryOperationID = recoveryOperationID
    }

    /// Body, upload stream, or Authorization header cannot be reconstructed for retry.
    public static func requestHasUnsafeReplaySurface(_ request: URLRequest) -> Bool {
        if request.httpBody != nil { return true }
        if request.httpBodyStream != nil { return true }
        if request.value(forHTTPHeaderField: "Authorization") != nil { return true }
        return false
    }
}

/// An explicit address submission, independent of WebKit's commit/failure callbacks.
/// This is a choice to change connection, never evidence of a network failure.
public struct BrowserPendingAddressNavigation: Equatable, Sendable {
    public let navigationID: String
    public let url: URL
}

@MainActor
public protocol BrowserHostStoreCoordinating: AnyObject {
    func requiresLocationPrivacy(tab: BrowserTab, host: String) -> Bool
    func requiresProxy(tab: BrowserTab, url: URL) -> Bool
    func requiresProxyPreparation(tab: BrowserTab, url: URL) -> Bool
    func isMainFrameRouteIndeterminate(tab: BrowserTab, url: URL) -> Bool
    func pendingRoutePolicyLoad(tab: BrowserTab, url: URL) -> Task<Void, Never>?
    func canSendMainFrame(tab: BrowserTab, url: URL) -> Bool
    func prepareProxyNavigation(tab: BrowserTab, request: URLRequest) -> Bool
    func wouldSwitchStore(tab: BrowserTab, url: URL) -> Bool
    func dataStoreForMainFrame(tab: BrowserTab, url: URL) -> WKWebsiteDataStore?
    func willRestoreOriginalStore(tab: BrowserTab)
    func mainFrameRouteApproved(tab: BrowserTab, url: URL, sequence: UInt64)
    func mainFrameRouteCommitted(tab: BrowserTab, url: URL, sequence: UInt64)
    func mainFrameFailed(tab: BrowserTab, failure: BrowserMainFrameFailure, error: NSError)
    func pendingRecoveryInvalidated(tab: BrowserTab)
    func tabClosed(_ tab: BrowserTab)
    func ordinaryHostStores() -> [WKWebsiteDataStore]
    func endPrivateSession(scopeID: String)
    func setGeoSiteForeground(window: UUID, eligible: Bool)
    func foregroundNavigationChanged(tab: BrowserTab?)
}

public extension BrowserHostStoreCoordinating {
    func requiresLocationPrivacy(tab: BrowserTab, host: String) -> Bool { false }
    func setGeoSiteForeground(window: UUID, eligible: Bool) {}
    func foregroundNavigationChanged(tab: BrowserTab?) {}
    func requiresProxy(tab: BrowserTab, url: URL) -> Bool { false }
    func requiresProxyPreparation(tab: BrowserTab, url: URL) -> Bool { false }
    func isMainFrameRouteIndeterminate(tab: BrowserTab, url: URL) -> Bool { false }
    func pendingRoutePolicyLoad(tab: BrowserTab, url: URL) -> Task<Void, Never>? { nil }
    func canSendMainFrame(tab: BrowserTab, url: URL) -> Bool { true }
    func prepareProxyNavigation(tab: BrowserTab, request: URLRequest) -> Bool { false }
    func willRestoreOriginalStore(tab: BrowserTab) {}
    func mainFrameRouteApproved(tab: BrowserTab, url: URL, sequence: UInt64) {}
    func mainFrameRouteCommitted(tab: BrowserTab, url: URL, sequence: UInt64) {}
}

public enum BrowserProfile: String, CaseIterable, Identifiable, Sendable {
    case standard
    case privateMode

    public var id: String { rawValue }
    public var title: String { self == .standard ? AegisLocalization.string("普通") : AegisLocalization.string("私密") }
    public var isPrivate: Bool { self == .privateMode }
}

enum BrowserNewWindowResult {
    case opened(WKWebView?)
    case declined
}

@MainActor
public final class BrowserTab: NSObject, ObservableObject, Identifiable, WKNavigationDelegate, WKUIDelegate {
    public let id: UUID
    public var onAccessContextClosed: (() -> Void)?
    fileprivate var accessSelectionID = UUID()
    public var selectedAccessHost: String? { didSet { accessSelectionID = UUID() } }
    /// Live ownership is never reused when a saved tab UUID is restored.
    public let instanceID = UUID()
    private var configuration: WKWebViewConfiguration
    /// Store captured when the tab was created. Returning to the original connection uses this object.
    public let originalWebsiteDataStore: WKWebsiteDataStore
    public var websiteDataStore: WKWebsiteDataStore { configuration.websiteDataStore }
    /// Tab-local parent of a canonical HTTPS landing page. The landing host has its own store.
    public private(set) var proxyLandingParent: String?
    private var proxyLandingTarget: String?
    public func clearProxyLanding() {
        proxyLandingParent = nil
        proxyLandingTarget = nil
    }

    public func parentForProxyLanding(_ url: URL) -> String? {
        guard url.scheme == "https", url.port == nil || url.port == 443,
              url.user == nil, url.password == nil,
              Self.routingHost(of: url) == proxyLandingTarget else { return nil }
        return proxyLandingParent
    }
    public var boundHostName: String?
    public var browsingScopeID = "ordinary"
    var configurationFactory: ((WKWebsiteDataStore) -> WKWebViewConfiguration)?
#if DEBUG && targetEnvironment(simulator)
    var keepsExplicitHTTPForTesting = false
#endif
    public weak var hostCoordinator: BrowserHostStoreCoordinating?
    private typealias MainFrameAttempt = MainFrameNavigationState.Attempt
    private var committedRequest: MainFrameAttempt?
    private weak var committedDocumentView: WKWebView?
    /// Only the unit-test commit seam records a document without a WebKit view identity.
    private var committedDocument: (epoch: UInt64, viewID: ObjectIdentifier?)?
    private var websiteRoutePause: (navigationID: String, documentEpoch: UInt64, editableAddress: URL?)?
    private var restoreURL: URL?
    private let navigationState = MainFrameNavigationState()
    private var attempt: MainFrameAttempt {
        get { navigationState.current }
        set { navigationState.replaceCurrent(newValue) }
    }
    /// Only app-issued loads waiting for content rules / a window / the next turn.
    /// Policy-approved page actions already belong to WebKit and must survive cancellation here.
    private weak var provisionalNavigation: WKNavigation?
    private var provisionalDeadlineExpired = false
    private var provisionalDeadline: Task<Void, Never>?
    private var retiringStoreReleases: [@MainActor () -> Void] = []
    private var deferredDocumentNavigationID: String?
    private var restoreNavigationAwaitingRoute: String?
    private var routePolicyWait: Task<Void, Never>?
    public var isWaitingForRoutePolicy: Bool { routePolicyWait != nil }
    @Published public private(set) var lastMainFrameFailure: BrowserMainFrameFailure?
    @Published public private(set) var loadingErrorAllowsProxyRetry = false
    @Published public private(set) var pendingAddressNavigation: BrowserPendingAddressNavigation?
    /// App-issued document loads already handed to WebKit, newest last.
    private var deliveredDocumentLoads: [(navigationID: String, url: URL)] = []
    /// WebKit 会将手动指定的语言头带到重定向目标。仅在本次主文档导航中记录来源。
    private var documentLanguageOrigin: String?
    private var languageRedirects = 0
    /// A sent or policy-approved main-frame load. A staged address hold is
    /// not active merely because the pending address is visible.
    public var activeMainFrameNavigationURL: URL? {
        guard isLoading, pendingProxyRequest == nil else { return nil }
        if pendingNavigation != nil { return requestedURL }
        guard approvedMainFrameNavigationID == attempt.navigationID else { return nil }
        return attempt.url
    }
    private var approvedMainFrameNavigationID: String?
    /// The latest main-frame route target, including requests held before WebKit can send them.
    public private(set) var mainFrameRouteTargetURL: URL?
    @Published public private(set) var pausedRegionLookupURL: URL?
    public var showsStopControl: Bool { isLoading || pausedRegionLookupURL != nil }
    /// The address the user is navigating or recovering, even when WebKit still
    /// displays an older document or its internal HTTPS warning page.
    public var addressBarURL: URL? {
        if let pendingAddressNavigation, matchesPendingAddressNavigation(pendingAddressNavigation) {
            return pendingAddressNavigation.url
        }
        if isLoading { return requestedURL ?? url }
        return lastMainFrameFailure?.url ?? url
    }

    /// The address eligible for a manual website route choice in this tab.
    public var websiteRouteControlURL: URL? {
        guard !isDisposed, protectionIncident == nil, pendingAddressNavigation == nil,
              let address = addressBarURL, Self.safeProxyURL(address) else { return nil }
        if let pause = websiteRoutePause {
            guard !isLoading, pause.navigationID == attempt.navigationID, attempt.url == address,
                  pause.documentEpoch == navigationEpoch, pause.editableAddress == address else { return nil }
            return address
        }
        if let failure = lastMainFrameFailure {
            guard !isLoading, loadingErrorPresentation != nil, loadingErrorAllowsProxyRetry,
                  failure.navigationID == attempt.navigationID, failure.url == address,
                  !failure.hasReplayableBody, let request = safeRouteReloadRequest,
                  request.url == address, request.httpMethod == failure.method else { return nil }
            return address
        }
        guard loadingErrorPresentation == nil, let committedRequest, isLatestAttempt(committedRequest),
              let committedDocument, committedDocument.epoch == navigationEpoch,
              let committedURL = committedMainFrameURL, attempt.url == committedURL,
              ["GET", "HEAD"].contains(committedRequest.method), attempt.method == committedRequest.method,
              !committedRequest.hasReplayableBody, !attempt.hasReplayableBody else { return nil }
        guard let viewID = committedDocument.viewID else {
            return committedURL == address && committedRequest.url == address ? address : nil
        }
        // History API updates can change the live URL without starting a navigation.
        guard restoreURL == nil, let view = loadedWebView, ObjectIdentifier(view) == viewID,
              let liveURL = view.url, let origin = BrowserPreferences.origin(committedURL),
              BrowserPreferences.origin(liveURL) == origin, BrowserPreferences.origin(address) == origin else { return nil }
        if isLoading {
            return liveURL == committedURL && liveURL == address ? liveURL : nil
        }
        return view.isLoading ? nil : liveURL
    }

    private var pendingProxyRequest: URLRequest?
    private var unavailableDefaultRoute: BrowserPendingAddressNavigation?
    private struct HistoryNavigation {
        weak var view: WKWebView?
        let source: WKBackForwardListItem?
        let target: WKBackForwardListItem
        let navigationID: String
        var rollbackGeneration: UUID?
    }
    private var historyNavigation: HistoryNavigation?
#if DEBUG && targetEnvironment(simulator)
    // Tests may shorten this wait, never extend the production cancellation bound.
    var historyRollbackTimeoutForTesting: Duration = .seconds(2)
#endif

    public func canTryDefaultRoute(for url: URL) -> Bool {
        unavailableDefaultRoute != BrowserPendingAddressNavigation(navigationID: attempt.navigationID, url: url)
    }

    /// Resume only the unsent, safe request belonging to this exact automatic check.
    public func continueWithoutDefaultRoute(_ pending: BrowserPendingAddressNavigation) {
        guard matchesPendingAddressNavigation(pending), let request = pendingProxyRequest else { return }
        unavailableDefaultRoute = pending
        if let history = historyNavigation, history.navigationID == pending.navigationID {
            resumeHeldHistory(history, pending: pending)
            return
        }
        pendingAddressNavigation = nil
        pendingProxyRequest = nil
        if contentRuleList == nil || securityLists.count < 2 {
            resumeAfterContentRules(request)
        } else {
            commitPreservingMethod(request, continuesAttempt: true)
        }
    }

    private func resumeHeldHistory(_ history: HistoryNavigation, pending: BrowserPendingAddressNavigation) {
        let generation = loadGeneration
        guard historyNavigation?.rollbackGeneration != generation else { return }
        loadTask?.cancel()
        historyNavigation?.rollbackGeneration = generation
        var timeout: Duration = .seconds(2)
#if DEBUG && targetEnvironment(simulator)
        timeout = min(timeout, max(.zero, historyRollbackTimeoutForTesting))
#endif
        let rollbackDeadline = ContinuousClock.now + timeout
        // Leave the cancelled policy callback before asking WebKit to traverse.
        // The owned task is revoked by Stop, a newer navigation or view teardown.
        loadTask = Task { @MainActor [weak self] in
            await Task.yield()
            guard let self else { return }
            defer {
                if self.historyNavigation?.navigationID == pending.navigationID,
                   self.historyNavigation?.rollbackGeneration == generation {
                    self.historyNavigation?.rollbackGeneration = nil
                }
            }
            while !Task.isCancelled, generation == self.loadGeneration,
                  self.historyNavigation?.rollbackGeneration == generation,
                  self.matchesPendingAddressNavigation(pending), self.pendingProxyRequest != nil {
                guard ContinuousClock.now < rollbackDeadline else {
                    self.failPendingProxyNavigation(pending)
                    return
                }
                guard let view = history.view, view === self.loadedWebView else {
                    self.failPendingProxyNavigation(pending)
                    return
                }
                let list = view.backForwardList
                let current = list.currentItem
                let otherItems = list.backList + list.forwardList
                if current === history.source, otherItems.contains(where: { $0 === history.target }) {
                    self.historyNavigation?.rollbackGeneration = nil
                    self.pendingAddressNavigation = nil
                    self.pendingProxyRequest = nil
                    self.navigationState.continueLoad(url: history.target.url, method: self.attempt.method,
                                                      unsafeReplay: self.attempt.hasReplayableBody)
                    self.issueHistoryNavigation(to: history.target, in: view)
                    return
                }
                // WebKit can move the cursor to the target before policy, then
                // restore the source asynchronously after receiving our cancel.
                guard current === history.target, otherItems.contains(where: { $0 === history.source }) else {
                    self.failPendingProxyNavigation(pending)
                    return
                }
                do { try await Task.sleep(for: .milliseconds(20)) } catch { return }
            }
        }
    }
    private var terminatingProxyDocuments = 0
    private var afterProxyDocumentStops: (@MainActor () -> Void)?
    private var documentDisposalCompletion: (@MainActor () -> Void)?
    private var contentHooksNeedReinstall = false
    private var documentStopDeadline: Task<Void, Never>?
    /// Set only after the recovery navigation commits while this attempt is a proxy retry.
    @Published public private(set) var proxyRecoveryCommitted = false
    internal private(set) var recoveryLoadCount = 0
    public var activeRecoveryOperationID: UUID? { attempt.recoveryOperationID }
    private var oneShotPolicyURL: URL?
    private var evaluatingMainFramePolicy = false
    public func authorizesOneShotRequest(to url: URL) -> Bool {
        guard attempt.isOneShotRecovery, attempt.recoveryOperationID != nil else { return false }
        return evaluatingMainFramePolicy ? oneShotPolicyURL == url : attempt.url == url
    }
    var currentAttemptIDForTests: String { attempt.navigationID }
    var currentNavigationForTests: WKNavigation? { pendingNavigation }
    var heldProxyRequestForTests: URLRequest? { pendingProxyRequest }
    var pendingAttachedLoadForTests: URLRequest? { pendingAttachedLoad }

    /// Records the pending main-frame URL as committed. Unit tests have no WebKit commit callback.
    public func commitPendingMainFrameForTests() {
        let recorded = pendingNavigation.flatMap(navigationState.recorded(for:)) ?? attempt
        let scheme = recorded.url.scheme?.lowercased() ?? ""
        guard ["http", "https"].contains(scheme) else { return }
        committedRequest = recorded
        committedDocumentView = loadedWebView
        committedDocument = (navigationEpoch, nil)
        committedMainFrameURL = recorded.url
        url = recorded.url
        clearPendingAddressNavigation()
    }

    /// Unit tests have no WebKit commit. Production sets the flag in `didCommit`.
    public func noteRecoveryCommittedForTests() {
        proxyRecoveryCommitted = true
    }

    /// The routing receipt should not wait on a cold content-rule compile.
    public func prepareContentRulesForTests() async throws {
        let list = try await TrackingProtection.shared.ruleList()
        contentRuleList = list
        for category in ["mining", "fingerprinting"] {
            securityLists[category] = try await securityRuleStore.list(category: category)
        }
    }
    public static var supportsSiteLocationPrivacy: Bool {
#if compiler(>=6.4)
        if #available(iOS 27, *) { return true }
#endif
        return false
    }

    private weak var protectedRealm: WKWebView?
    private var consultedLocationOrigins = [String: Bool]()
    private var pausedLocationDocument: (epoch: UInt64, url: URL)?
    public var siteLocationControlURL: URL? {
        guard !isDisposed, !profile.isPrivate else { return nil }
        if let paused = pausedLocationDocument, paused.epoch == navigationEpoch { return paused.url }
        return liveCommittedDocumentURL
    }
    public func setSiteLocationBlocked(_ blocked: Bool, for url: URL) throws {
        guard let current = siteLocationControlURL, let origin = BrowserPreferences.origin(current),
              origin == BrowserPreferences.origin(url), Self.supportsSiteLocationPrivacy,
              !hasCommittedLocationProtection else { throw BrowserPreferenceError.invalidSite }
        try preferences.setGeolocationBlocked(blocked, for: current)
    }
    public var hasCommittedLocationProtection: Bool {
        liveCommittedDocumentURL != nil && loadedWebView != nil && loadedWebView === protectedRealm
    }

#if compiler(>=6.4)
    @available(iOS 27, *)
    public func webView(_ webView: WKWebView, requestGeolocationPermissionFor origin: WKSecurityOrigin,
                        initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        guard !isDisposed, webView === loadedWebView, webView !== protectedRealm else { decisionHandler(.deny); return }
        let frameOrigin = frame.securityOrigin
        decisionHandler(siteLocationDecision(
            top: liveCommittedDocumentURL,
            requester: Self.securityOriginURL(scheme: origin.protocol, host: origin.host, port: origin.port),
            frame: Self.securityOriginURL(scheme: frameOrigin.protocol, host: frameOrigin.host, port: frameOrigin.port)))
    }
#endif

    func siteLocationDecision(top: URL?, requester: URL?, frame: URL?) -> WKPermissionDecision {
        guard let top = top.flatMap(BrowserPreferences.origin),
              let requester = requester.flatMap(BrowserPreferences.origin),
              requester == frame.flatMap(BrowserPreferences.origin) else { return .deny }
        for origin in [top, requester] {
            consultedLocationOrigins[origin] = preferences.values.sites[origin]?.blocksGeolocation == true
        }
        return consultedLocationOrigins[top] == true || consultedLocationOrigins[requester] == true ? .deny : .prompt
    }

    func applySiteLocationChanges(_ values: BrowserPreferenceValues) {
        guard !isDisposed, loadedWebView != nil,
              consultedLocationOrigins.contains(where: { (values.sites[$0.key]?.blocksGeolocation == true) != $0.value })
        else { return }
        // 结束用过定位的旧文档及其持续订阅；留给用户重新打开，避免重放表单。
        let previous = liveCommittedDocumentURL
        stop()
        terminateCurrentDocument()
        if let previous { pausedLocationDocument = (navigationEpoch, previous) }
        loadingErrorPresentation = .resource("网页定位权限已更改，请重新打开此页面。")
    }
    private var loadedWebView: WKWebView?
    public private(set) var isDisposed = false
    private var closedPlaceholder: BrowserContentWebView?
    private var titleObservation: NSKeyValueObservation?
    private var addressObservation: NSKeyValueObservation?
    /// 只有显式加载或访问当前页面时才创建 WebView；标签列表不得通过此属性读取状态。
    public var webView: WKWebView {
        if isDisposed {
            if let closedPlaceholder { return closedPlaceholder }
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.defaultWebpagePreferences.allowsContentJavaScript = false
            let placeholder = BrowserContentWebView(frame: .zero, configuration: config)
            placeholder.terminateDocument {}
            closedPlaceholder = placeholder
            return placeholder
        }
        if let loadedWebView { return loadedWebView }
        if contentHooksNeedReinstall {
            // Terminal views retain their old controller. Never re-enable its hooks.
            configuration.userContentController = WKUserContentController()
            installContentHooks()
        }
        let protectLocation = boundHostName.map { hostCoordinator?.requiresLocationPrivacy(tab: self, host: $0) == true } == true
        if protectLocation {
            configuration.defaultWebpagePreferences.isLockdownModeEnabled = true
        }
        let view = BrowserContentWebView(frame: .zero, configuration: configuration)
        protectedRealm = protectLocation ? view : nil
        view.navigationDelegate = self; view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.isInspectable = inspectionEnabled
        view.scrollView.keyboardDismissMode = .onDrag
        view.onDidMoveToWindow = { [weak self] in
            guard let self else { return }
            if self.loadedWebView?.window == nil { self.cancelJavaScriptDialog() }
            else { self.flushPendingAttachedLoad() }
        }
        loadedWebView = view
        // 页面标题也可能在导航完成之后更新，标签和操作预览必须跟随真实标题。
        titleObservation = view.observe(\.title, options: [.new]) { [weak self, weak view] _, _ in
            Task { @MainActor [weak self, weak view] in
                guard let self, let view, view === self.loadedWebView else { return }
                self.updateTitle(view.title, url: view.url)
            }
        }
        addressObservation = view.observe(\.url, options: [.new]) { [weak self, weak view] _, _ in
            Task { @MainActor [weak self, weak view] in
                guard let self, let view else { return }
                self.updateSameDocumentAddress(in: view)
            }
        }
        return view
    }
    public var isResident: Bool { loadedWebView != nil }
    public internal(set) var pageTranslationLanguage = ""
    @Published public internal(set) var hasPageTranslation = false {
        didSet { if !hasPageTranslation { pageTranslationLanguage = "" } }
    }
    @Published public private(set) var webViewGeneration: UInt64 = 0
    private var pendingAttachedLoad: URLRequest?
    /// Set when a store swap destroys the visible web view. The replacement loads only after it is in a window.
    private var needsWindowBeforeLoad = false
    private var windowFlushScheduled = false
    @Published public private(set) var isSuspended = false
    public private(set) var lastActivatedAt = Date.distantPast
    private var isActive = false
    private var savedScrollOffset = CGPoint.zero
    private var restoresScrollOffset = false
    private var recentTerminations: [Date] = []
    var snapshotReaders = 0
    var assistantPinned = false
    public var scrollOffset: Double { Double(isActive && !restoresScrollOffset ? (loadedWebView?.scrollView.contentOffset.y ?? savedScrollOffset.y) : savedScrollOffset.y) }
    public let profile: BrowserProfile
    public let preferences: BrowserPreferences
    public let enhancementStore: WebsiteEnhancementStore
    public private(set) var userScripts: UserScriptController!
    @Published public private(set) var inspectionEnabled = false
    @Published private var titlePresentation: AegisLocalizedMessage = .resource("新标签页")
    public var title: String { titlePresentation.text }
    @Published public private(set) var url: URL?
    @Published public private(set) var isLoading = false
    @Published public private(set) var canGoBack = false
    @Published public private(set) var canGoForward = false
    @Published public private(set) var navigationEpoch: UInt64 = 0
    @Published public private(set) var lastPolicyIntervention: BrowserNavigationPolicyDecision?
    @Published private var loadingErrorPresentation: AegisLocalizedMessage?
    public var loadingError: String? { loadingErrorPresentation?.text }
    private(set) var documentStatus: (url: URL, code: Int)?
    @Published public private(set) var reloadRequiresResubmission = false
    @Published public private(set) var trackingProtectionReady = false
    @Published public internal(set) var groupID: UUID?
    public private(set) var requestedURL: URL?
    /// HTTP(S) main document that reached `didCommit`. In-flight `requestedURL` is not authorization.
    public private(set) var committedMainFrameURL: URL?
    /// The actual committed document in the resident view, including built-in
    /// pages. A provisional navigation does not replace this document.
    public var liveCommittedDocumentURL: URL? { liveCommittedRequest?.url }
    /// Stable across same-document history and URL changes.
    public var liveCommittedDocumentSequence: UInt64? { liveCommittedRequest?.allowSequence }
    private var liveCommittedRequest: MainFrameAttempt? {
        guard let view = loadedWebView, view === committedDocumentView else { return nil }
        return committedRequest
    }
    @Published public private(set) var protectionIncident: PageProtectionIncident?
    @Published private var protectionNoticePresentation: AegisLocalizedMessage?
    public var protectionNotice: String? { protectionNoticePresentation?.text }
    @Published public private(set) var securityRulesReady = false
    @Published public private(set) var fingerprintSignals: [String] = []
    private var securityLists: [String: WKContentRuleList] = [:]
    private let securityRuleStore: SecurityRuleStore
    private var structureTask: Task<Void, Never>?
    private var temporaryPermission: (url: URL, expires: Date)?
    private var lastExternalAppOpen: (url: String, at: Date)?
    private var protectionUserScript: WKUserScript?
    private var environmentUserScript: WKUserScript?
    private var resourceException: (origin: String, expires: Date)?
    private var exceptionExpiryTask: Task<Void, Never>?
    private var contentRuleList: WKContentRuleList?
    private var loadTask: Task<Void, Never>?
    private var loadGeneration = UUID()

    var onNavigation: ((BrowserTab) -> Void)?
    var onSameDocumentAddressChange: ((BrowserTab) -> Void)?
    var onNewWindow: ((WKWebViewConfiguration, URLRequest, Bool) -> BrowserNewWindowResult)?
    private(set) var javaScriptDialog: BrowserJavaScriptDialog?
    var inheritedHardenedSecurity = false
    private var activeHardenedSecurity = false
    var onDownload: ((URL) -> Void)?
    var onMarkdown: ((MarkdownDocument) -> Void)?
    private var pendingNavigation: WKNavigation? {
        get { navigationState.pendingNavigation }
        set { navigationState.pendingNavigation = newValue }
    }
    /// A document is realigned or paused for content rules at most once.
    /// Repeating that cancel/reload pair never reaches the network.
    private var realignedNavigationURL: URL?
    private var contentRulesNavigationURL: URL?

    /// WebKit owns the initial new-window request. Prepare policy without issuing a replacement GET.
    fileprivate func prepareNewWindow(_ request: URLRequest, from parent: BrowserTab) -> Bool {
        guard let url = request.url, contentRuleList == nil else { return false }
        if ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
           parent.contentRuleList == nil || parent.securityLists.count != 2 { return false }
        contentRuleList = parent.contentRuleList
        securityLists = parent.securityLists
        inheritedHardenedSecurity = parent.activeHardenedSecurity
        activeHardenedSecurity = inheritedHardenedSecurity ||
            (preferences.site(for: url).hardenedSecurity ?? preferences.values.hardenedSecurity ?? false)
        PageProtection.applySystem(configuration, hardened: activeHardenedSecurity)
        requestedURL = url
        preserveExplicitHTTP(url)
        configureTrackingProtection(for: url)
        return true
    }

    init(id: UUID = UUID(), profile: BrowserProfile, configuration: WKWebViewConfiguration,
         preferences: BrowserPreferences = BrowserPreferences(), securityRuleStore: SecurityRuleStore = .shared,
         enhancementStore: WebsiteEnhancementStore = WebsiteEnhancementStore(),
         originalWebsiteDataStore: WKWebsiteDataStore? = nil) {
        self.id = id
        self.profile = profile
        self.configuration = configuration
        self.originalWebsiteDataStore = originalWebsiteDataStore ?? configuration.websiteDataStore
        self.preferences = preferences
        self.securityRuleStore = securityRuleStore
        self.enhancementStore = enhancementStore
        super.init()
        installContentHooks()
    }

    private func installContentHooks() {
        contentHooksNeedReinstall = false
        preferences.cookieCleaner.track(configuration.websiteDataStore)
        PageProtection.applySystem(configuration, hardened: preferences.values.hardenedSecurity ?? false)
        configuration.userContentController.addUserScript(WKUserScript(source: """
        globalThis.__aegisHasEdits = false;
        document.addEventListener('input', () => { globalThis.__aegisHasEdits = true; }, true);
        document.addEventListener('change', () => { globalThis.__aegisHasEdits = true; }, true);
        """, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .defaultClient))
        // WebKit 也将脚本调用 a.click() 归为 linkActivated。只在主文档的隔离环境中
        // 记录真实点按时的链接，页面脚本不能替换地址或重复使用这次操作。
        configuration.userContentController.addUserScript(WKUserScript(source: """
        (() => {
          let pending;
          window.addEventListener('click', event => {
            pending = null;
            if (!event.isTrusted) return;
            const link = event.composedPath().find(n => n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement);
            if (link?.protocol !== 'magnet:') return;
            const click = pending = { href: link.href, event, time: performance.now() };
            setTimeout(() => { if (pending === click) pending = null; }, 1500);
          }, true);
          globalThis.__aegisTakeMagnet = href => {
            const click = pending;
            pending = null;
            return !!click && !click.event.defaultPrevented && click.href === href && performance.now() - click.time <= 1500;
          };
          // 表单的 submit 事件也可能由脚本触发。将它与真实点按时的提交按钮和目标绑定。
          let submission;
          window.addEventListener('click', event => {
            submission = null;
            if (!event.isTrusted) return;
            const button = event.composedPath().find(n => (n instanceof HTMLButtonElement ||
              n instanceof HTMLInputElement) && n.type === 'submit');
            const form = button?.form;
            if (!form) return;
            const value = key => button.getAttribute('form' + key) ?? form.getAttribute(key);
            if (value('target')?.toLowerCase() !== '_blank' || (value('method') || 'get').toLowerCase() !== 'get') return;
            const action = new URL(value('action') || location.href, document.baseURI);
            if (action.origin !== location.origin) return;
            action.search = '';
            const click = submission = { event, button, form, action, time: performance.now() };
            setTimeout(() => { if (submission === click) submission = null; }, 1500);
          }, true);
          window.addEventListener('submit', event => {
            if (event.isTrusted && event.target === submission?.form && event.submitter === submission.button)
              submission.submit = event;
          }, true);
          globalThis.__aegisTakeForm = href => {
            const click = submission;
            submission = null;
            if (!click?.submit || click.event.defaultPrevented || click.submit.defaultPrevented ||
                performance.now() - click.time > 1500) return false;
            // GET 的查询参数由浏览器按表单字段生成，协议、主机、端口、路径和片段必须保持一致。
            const target = new URL(href);
            target.search = '';
            return target.href === click.action.href;
          };
        })();
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
        userScripts = UserScriptController(store: enhancementStore, controller: configuration.userContentController)
        userScripts?.tab = self
    }

    private func beginUserNavigation(
        url: URL,
        method: String,
        hasReplayableBody: Bool = false,
        policyType: WKNavigationType? = nil
    ) {
        websiteRoutePause = nil
        cancelJavaScriptDialog()
        afterProxyDocumentStops = nil
        documentStopDeadline?.cancel()
        documentStopDeadline = nil
        invalidateDeferredDocumentLoad()
        hostCoordinator?.pendingRecoveryInvalidated(tab: self)
        pendingAddressNavigation = nil
        pendingProxyRequest = nil
        historyNavigation = nil
        if realignedNavigationURL != url { realignedNavigationURL = nil }
        if contentRulesNavigationURL != url { contentRulesNavigationURL = nil }
        pendingAttachedLoad = nil
        restoreURL = nil
        reloadRequiresResubmission = false
        loadingErrorPresentation = nil
        loadingErrorAllowsProxyRetry = false
        proxyRecoveryCommitted = false
        lastMainFrameFailure = nil
        mainFrameRouteTargetURL = nil
        if pausedRegionLookupURL != nil { pausedRegionLookupURL = nil }
        navigationState.begin(url: url, method: method, unsafeReplay: hasReplayableBody, policyType: policyType)
    }

    private func retireUnboundAttempt(navigationID: String) { navigationState.retireUnbound(navigationID) }
    private func bindNavigation(_ navigation: WKNavigation, to recorded: MainFrameAttempt) { navigationState.bind(navigation, to: recorded) }
    private func retireNavigationIdentity(_ navigation: WKNavigation?) { navigationState.retire(navigation) }
    private func retireAllNavigationIdentities() {
        approvedMainFrameNavigationID = nil
        provisionalNavigation = nil
        provisionalDeadline?.cancel()
        navigationState.retireAll()
    }

    /// Records the actual main-frame URL/method for policy-allowed navigations,
    /// redirects, and sanitized replacements.
    ///
    /// Same-navigation redirects may update the in-flight identity in place.
    /// A competing page navigation (link, form, history) mints a fresh attempt and
    /// must not rewrite the still-pending navigation's recorded URL/method.
    private func adoptMainFrameNavigation(
        url: URL,
        method: String,
        continuesExistingNavigation: Bool,
        hasReplayableBody: Bool = false,
        policyType: WKNavigationType? = nil
    ) {
        defer { refreshPendingAddressNavigation() }
        let normalizedMethod = method.uppercased()
        if navigationState.adoptPolicy(url: url, method: normalizedMethod, continues: continuesExistingNavigation,
                                       unsafeReplay: hasReplayableBody, policyType: policyType) {
            requestedURL = url
            return
        }
        beginUserNavigation(url: url, method: normalizedMethod, hasReplayableBody: hasReplayableBody,
                            policyType: policyType)
        requestedURL = url
        isLoading = true
    }

    /// Unit tests drive same-host in-page identity without synthesizing `WKNavigationAction`.
    public func adoptPolicyMainFrameNavigationForTests(
        url: URL,
        method: String = "GET",
        continuesExistingNavigation: Bool = false,
        hasReplayableBody: Bool = false
    ) {
        adoptMainFrameNavigation(
            url: url,
            method: method,
            continuesExistingNavigation: continuesExistingNavigation,
            hasReplayableBody: hasReplayableBody
        )
        approvedMainFrameNavigationID = attempt.navigationID
    }

    /// Cancels a deferred `WKWebView.load` that has not been issued yet (Stop, revoke, tab close).
    public func invalidateDeferredDocumentLoad() {
        routePolicyWait?.cancel()
        routePolicyWait = nil
        loadGeneration = UUID()
        pendingAttachedLoad = nil
        needsWindowBeforeLoad = false
        restoreNavigationAwaitingRoute = nil
        if let abandonedID = deferredDocumentNavigationID {
            retireUnboundAttempt(navigationID: abandonedID)
        }
        if deferredDocumentNavigationID == attempt.navigationID {
            attempt.recoveryOperationID = nil
        }
        deferredDocumentNavigationID = nil
    }

    private func rejectUnavailableLanding(_ url: URL, store: WKWebsiteDataStore?) -> Bool {
        guard store == nil,
              parentForProxyLanding(url) != nil || hostCoordinator?.requiresProxy(tab: self, url: url) == true
        else { return false }
        loadingErrorPresentation = .resource(LocalizedStringResource("代理入口还不能使用", table: "UIExtras"))
        loadingErrorAllowsProxyRetry = false
        isLoading = false
        return true
    }

    private static func routingHost(of url: URL) -> String? {
        guard var host = url.host?.lowercased() else { return nil }
        if host.hasSuffix(".") { host.removeLast() }
        if !host.utf8.allSatisfy({ $0 < 128 }) { return RegisteredDomain.normalizedHost(host) }
        return host
    }

    private static func canReplayForRoute(_ request: URLRequest) -> Bool {
        ["GET", "HEAD"].contains((request.httpMethod ?? "GET").uppercased())
            && !BrowserMainFrameFailure.requestHasUnsafeReplaySurface(request)
    }

    private func alignStore(for url: URL, previous: URL?, safeToReplay: Bool) -> Bool {
        guard !isDisposed else { return false }
        guard !rejectIndeterminateRoute(url) else { return endUnsentLoad(keepingRouteHold: true) }
        let host = Self.routingHost(of: url)
        let previousHost = previous.flatMap(Self.routingHost)
        let hostChanged = previousHost != nil && host != nil && previousHost != host
        if !safeToReplay, hostCoordinator?.wouldSwitchStore(tab: self, url: url) == true {
            explainUnreplayableRequest()
            return endUnsentLoad()
        }
        if parentForProxyLanding(url) == nil {
            clearProxyLanding()
        }
        let routed = hostCoordinator?.dataStoreForMainFrame(tab: self, url: url)
        guard !rejectUnavailableLanding(url, store: routed) else { return endUnsentLoad() }
        let desired = routed ?? originalWebsiteDataStore
        guard hostChanged || desired !== configuration.websiteDataStore else { return true }
        if !safeToReplay, desired !== configuration.websiteDataStore {
            explainUnreplayableRequest()
            return endUnsentLoad()
        }
        rebindWebsiteDataStore(desired, host: routed == nil ? nil : host)
        return true
    }

    private func endUnsentLoad(keepingRouteHold: Bool = false) -> Bool {
        invalidateDeferredDocumentLoad()
        isLoading = false
        if !keepingRouteHold { updateMainFrameRouteTarget(nil) }
        return false
    }

    private func rejectIndeterminateRoute(_ url: URL) -> Bool {
        guard hostCoordinator?.isMainFrameRouteIndeterminate(tab: self, url: url) == true else { return false }
        updateMainFrameRouteTarget(url)
        loadingErrorAllowsProxyRetry = false
        loadingErrorPresentation = .resource("连接暂不可用")
        return true
    }

    private func updateMainFrameRouteTarget(_ url: URL?) {
        // A terminal event can end an already-approved navigation with no held target.
        guard url == nil || mainFrameRouteTargetURL != url else { return }
        mainFrameRouteTargetURL = url
        hostCoordinator?.foregroundNavigationChanged(tab: self)
    }

    func commitPreservingMethod(_ request: URLRequest, continuesAttempt: Bool = false) {
        guard !isDisposed else { return }
        let method = request.httpMethod ?? "GET"
        let url = request.url ?? URL(string: "about:blank")!
        let unsafeReplay = BrowserMainFrameFailure.requestHasUnsafeReplaySurface(request)
        if terminatingProxyDocuments > 0 {
            deferUntilProxyDocumentStops(url: url, method: method, unsafeReplay: unsafeReplay,
                                         preservesAttempt: continuesAttempt) { [weak self] in
                self?.commitPreservingMethod(request, continuesAttempt: true)
            }
            return
        }
        if !continuesAttempt {
            // Supersede deferred allows from an earlier load (commonly `aegis://start`
            // from `setActive`). Policy-adopted competing allows still stack via
            // `adoptMainFrameNavigation` → `beginUserNavigation` without this clear.
            loadGeneration = UUID()
            beginUserNavigation(url: url, method: method, hasReplayableBody: unsafeReplay)
        } else {
            navigationState.continueLoad(url: url, method: method, unsafeReplay: unsafeReplay)
        }
        updateMainFrameRouteTarget(url)
        deferredDocumentNavigationID = attempt.navigationID
        if deferUntilRoutePolicyLoads(request) { return }
        if hostCoordinator?.prepareProxyNavigation(tab: self, request: request) == true { return }
        guard alignStore(for: url, previous: requestedURL,
                         safeToReplay: Self.canReplayForRoute(request) && !attempt.hasReplayableBody) else { return }
        isSuspended = false
        requestedURL = url
        isLoading = true
        if ["http", "https"].contains(url.scheme?.lowercased() ?? ""), contentRuleList == nil || securityLists.count < 2 {
            // This is the original app-owned, unsent request. Warm rules before
            // WebKit can hide its body in a later policy callback.
            guard request.httpBodyStream == nil else {
                retireUnboundAttempt(navigationID: attempt.navigationID)
                isLoading = false
                explainUnreplayableRequest()
                updateMainFrameRouteTarget(nil)
                return
            }
            resumeAfterContentRules(request)
            return
        }
        var outgoing = request
        outgoing.httpMethod = method
        preserveExplicitHTTP(outgoing.url)
        // A loopback page loaded before its web view is on screen never opens a
        // socket. Hold it until the view moves into a window.
        if loadedWebView?.window == nil, isLoopbackHTTP(outgoing.url) || needsWindowBeforeLoad {
            parkUntilWindow(outgoing)
            return
        }
        needsWindowBeforeLoad = false
        performLoad(outgoing)
    }

    /// Loopback HTTP has no public TLS name. `WKWebView` copies its configuration
    /// at creation, so this has to land on the tab configuration before that copy.
    private func preserveExplicitHTTP(_ url: URL?) {
        guard isLoopbackHTTP(url) else { return }
        configuration.defaultWebpagePreferences.preferredHTTPSNavigationPolicy = .keepAsRequested
    }

    private func isLoopbackHTTP(_ url: URL?) -> Bool {
        guard url?.scheme?.lowercased() == "http" else { return false }
        return ["127.0.0.1", "localhost", "[::1]", "::1"].contains(url?.host ?? "")
    }

    /// WebKit can still ask about an app load that a newer app load replaced.
    /// Only that exact earlier URL qualifies, and only before the newer load's
    /// own first policy acknowledgment. That acknowledgment clears the pending
    /// flag, and a server redirect of the newer load can only arrive after it,
    /// so links, scripts and redirects are unaffected.
    private func isSupersededAppLoad(_ action: WKNavigationAction, url: URL) -> Bool {
        Self.isSupersededAppLoad(
            navigationType: action.navigationType,
            awaitingOwnPolicy: navigationState.programmaticPolicyNavigationID == attempt.navigationID,
            currentNavigationID: attempt.navigationID,
            currentURL: attempt.url,
            url: url,
            delivered: deliveredDocumentLoads
        )
    }

    static func isSupersededAppLoad(
        navigationType: WKNavigationType,
        awaitingOwnPolicy: Bool,
        currentNavigationID: String,
        currentURL: URL,
        url: URL,
        delivered: [(navigationID: String, url: URL)]
    ) -> Bool {
        guard navigationType == .other, awaitingOwnPolicy, url != currentURL else { return false }
        return delivered.contains { $0.navigationID != currentNavigationID && $0.url == url }
    }

    private func performLoad(_ request: URLRequest) {
        guard !isDisposed else { return }
        issueDocumentLoad(request)
    }

    /// Content-rule reloads call `WKWebView.load` directly. Hold loopback the same way
    /// as the first load, so that request is not issued before the view has a window.
    /// The actual load is deferred one turn: `decidePolicy` and `didMoveToWindow`
    /// both drop a re-entrant `WKWebView.load`.
    private func issueDocumentLoad(_ request: URLRequest) {
        guard !isDisposed else { return }
        deferredDocumentNavigationID = attempt.navigationID
        let httpsPolicy = PageProtection.httpsNavigationPolicy(for: request.url)
        let preservesHTTP = isLoopbackHTTP(request.url) || (attempt.recoveryOperationID != nil
            && request.url?.scheme?.lowercased() == "http" && httpsPolicy != .errorOnFailure)
        let policy: WKWebpagePreferences.UpgradeToHTTPSPolicy = preservesHTTP ? .keepAsRequested : httpsPolicy
        configuration.defaultWebpagePreferences.preferredHTTPSNavigationPolicy = policy
        loadedWebView?.configuration.defaultWebpagePreferences.preferredHTTPSNavigationPolicy = policy
        if loadedWebView?.window == nil, isLoopbackHTTP(request.url) || needsWindowBeforeLoad {
            parkUntilWindow(request)
            return
        }
        needsWindowBeforeLoad = false
        let generation = loadGeneration
        let expectedNavigationID = attempt.navigationID
        let expectedRecoveryID = attempt.recoveryOperationID
        Task { @MainActor [weak self] in
            await Task.yield()
            guard let self else { return }
            guard generation == self.loadGeneration else {
                self.retireUnboundAttempt(navigationID: expectedNavigationID)
                return
            }
            guard self.attempt.navigationID == expectedNavigationID else {
                // Superseded by a newer allow — drop the abandoned identity from the queue.
                self.retireUnboundAttempt(navigationID: expectedNavigationID)
                return
            }
            if let expectedRecoveryID {
                guard self.attempt.recoveryOperationID == expectedRecoveryID else {
                    self.retireUnboundAttempt(navigationID: expectedNavigationID)
                    return
                }
            }
            if self.loadedWebView?.window == nil, self.isLoopbackHTTP(request.url) || self.needsWindowBeforeLoad {
                self.parkUntilWindow(request)
                return
            }
            self.deliverDocumentLoad(request)
        }
    }

    /// `didMoveToWindow` can run before the pending request is stored. One later
    /// turn covers that without retrying forever while the view stays off screen.
    private func parkUntilWindow(_ request: URLRequest) {
        pendingAttachedLoad = request
        needsWindowBeforeLoad = true
        guard !windowFlushScheduled else { return }
        windowFlushScheduled = true
        Task { @MainActor [weak self] in
            await Task.yield()
            guard let self else { return }
            self.windowFlushScheduled = false
            self.flushPendingAttachedLoad()
        }
    }

    private func deliverDocumentLoad(_ request: URLRequest) {
        // A nil-failure must not be replayed by a late deferred load of the same allow.
        // Recovery intentionally reuses that navigation ID; let that replay through.
        let replayingFailure = attempt.recoveryOperationID != nil
            && lastMainFrameFailure?.navigationID == attempt.navigationID
        guard isLoading, replayingFailure || lastMainFrameFailure?.navigationID != attempt.navigationID else {
            retireUnboundAttempt(navigationID: attempt.navigationID)
            return
        }
        let needsRestoreRoute = restoreNavigationAwaitingRoute == attempt.navigationID
        restoreNavigationAwaitingRoute = nil
        if let url = request.url, let hostCoordinator {
            // A session can attach its coordinator after starting the restore.
            // Select the route for the same unsent request before handing it to WebKit.
            if needsRestoreRoute, url == attempt.url, Self.safeProxyURL(url),
               Self.canReplayForRoute(request), !attempt.hasReplayableBody {
                commitPreservingMethod(request, continuesAttempt: true)
                return
            }
            let requiresProxy = hostCoordinator.requiresProxy(tab: self, url: url)
            if rejectIndeterminateRoute(url) {
                retireUnboundAttempt(navigationID: attempt.navigationID)
                isLoading = false
                return
            }
            if !hostCoordinator.canSendMainFrame(tab: self, url: url)
                || hostCoordinator.wouldSwitchStore(tab: self, url: url)
                || (requiresProxy && (boundHostName == nil || hostCoordinator.requiresProxyPreparation(tab: self, url: url))) {
                retireUnboundAttempt(navigationID: attempt.navigationID)
                isLoading = false
                loadingErrorAllowsProxyRetry = false
                loadingErrorPresentation = .resource("网站连接方式已更改，请重新打开此页面。")
                updateMainFrameRouteTarget(nil)
                return
            }
        }
        if replayingFailure {
            lastMainFrameFailure = nil
        }
        // A held history attempt can hand off to a new app-issued document load.
        // Its policy acknowledgment is `.other`, unlike `go(to:)` history traversal.
        if attempt.policyType == .backForward { attempt.policyType = nil }
        let recorded = attempt
        deferredDocumentNavigationID = nil
        if let url = request.url {
            deliveredDocumentLoads.removeAll { $0.navigationID == recorded.navigationID }
            deliveredDocumentLoads.append((recorded.navigationID, url))
            if deliveredDocumentLoads.count > 4 { deliveredDocumentLoads.removeFirst() }
        }
        navigationState.programmaticPolicyNavigationID = recorded.navigationID
        var document = request
        documentLanguageOrigin = nil
        if !profile.isPrivate, Self.canReplayForRoute(request), let url = request.url,
           let language = try? preferences.site(for: url).resolvedEnvironment?.validated().language,
           !language.isEmpty {
            documentLanguageOrigin = BrowserPreferences.origin(url)
            document.setValue(language, forHTTPHeaderField: "Accept-Language")
        }
        // 先设置 WebKit 标识，首个请求和页面脚本使用相同值。无痕与站外导航恢复系统默认。
        webView.customUserAgent = profile.isPrivate ? nil : preferences.site(for: request.url).userAgent
        let navigation = webView.load(document)
        pendingNavigation = navigation
        if let navigation {
            // A synchronous policy acknowledgment can add request details before load returns.
            bindNavigation(navigation, to: attempt.navigationID == recorded.navigationID ? attempt : recorded)
            if ["http", "https"].contains(request.url?.scheme ?? ""), request.timeoutInterval > 0 {
                armProvisionalDeadline(for: navigation, seconds: request.timeoutInterval)
            }
        } else {
            retireUnboundAttempt(navigationID: recorded.navigationID)
        }
    }

    /// Some WebKit failures end the network load without delivering a terminal
    /// delegate callback. Bound the provisional phase of this exact request.
    private func armProvisionalDeadline(for navigation: WKNavigation, seconds: TimeInterval) {
        provisionalDeadline?.cancel()
        provisionalNavigation = navigation
        provisionalDeadlineExpired = false
        provisionalDeadline = Task { @MainActor [weak self, weak navigation] in
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            guard !Task.isCancelled, let self, let navigation, navigation === provisionalNavigation else { return }
            provisionalDeadlineExpired = true
            failExpiredProvisionalNavigation(navigation)
        }
    }

    private func failExpiredProvisionalNavigation(_ navigation: WKNavigation) {
        guard provisionalDeadlineExpired, navigation === provisionalNavigation, navigation === pendingNavigation,
              isCurrent(navigation), isLoading, let view = loadedWebView else { return }
        provisionalDeadlineExpired = false
        failProvisionalNavigationOnTimeout(navigation) { view.stopLoading() }
    }

    /// Commit the timeout before stopping WebKit: stopLoading can synchronously
    /// deliver -999, which must not consume the identity ahead of the timeout.
    /// Kept internal so regression tests can inject that exact reentrant callback.
    func failProvisionalNavigationOnTimeout(_ navigation: WKNavigation, stopLoading: () -> Void) {
        guard navigation === pendingNavigation, isCurrent(navigation), isLoading,
              let view = loadedWebView else { return }
        let navigationID = attempt.navigationID
        webView(view, didFailProvisionalNavigation: navigation, withError: URLError(.timedOut))
        // The failure callback can synchronously start an authorized recovery or
        // replace the web view. Never stop that replacement navigation.
        if view === loadedWebView, !isLoading,
           lastMainFrameFailure?.navigationID == navigationID {
            stopLoading()
        }
    }

    private func flushPendingAttachedLoad() {
        guard loadedWebView?.window != nil, let request = pendingAttachedLoad else { return }
        let generation = loadGeneration
        pendingAttachedLoad = nil
        needsWindowBeforeLoad = false
        guard generation == loadGeneration else { return }
        performLoad(request)
    }

    public func load(_ request: URLRequest) {
        commitPreservingMethod(request)
    }

    /// Only the address field creates this early choice; page links, forms,
    /// restored tabs and arbitrary programmatic loads cannot acquire it.
    public func loadFromAddressBar(_ url: URL) {
        if url.scheme?.lowercased() == "magnet" {
            if permitsTorrentDownload { onDownload?(url) }
            return
        }
        load(url)
        // An authorized route either sends directly to its entry or has already
        // installed a preparation hold. Do not offer a second proxy choice.
        guard hostCoordinator?.requiresProxy(tab: self, url: url) != true,
              parentForProxyLanding(url) == nil else { return }
        guard isLoading, loadingError == nil, Self.safeAddressProxyURL(attempt.url),
              attempt.method == "GET", !attempt.hasReplayableBody else { return }
        pendingAddressNavigation = BrowserPendingAddressNavigation(navigationID: attempt.navigationID, url: attempt.url)
    }

    public func matchesPendingAddressNavigation(_ pending: BrowserPendingAddressNavigation) -> Bool {
        !isDisposed && isLoading && loadingError == nil && pendingAddressNavigation == pending
            && attempt.navigationID == pending.navigationID && attempt.url == pending.url
            && ["GET", "HEAD"].contains(attempt.method) && !attempt.hasReplayableBody && Self.safeProxyURL(pending.url)
    }

    /// Holds an already authorized site's request before WebKit can send it.
    /// The coordinator validates the exact navigation again when its entry is ready.
    public func holdForProxy(_ request: URLRequest) -> BrowserPendingAddressNavigation? {
        holdForProxy(request, preservingDocument: false)
    }

    /// An optional route has not changed the document's connection policy yet.
    /// Preserve its history until alignStore actually selects a different store.
    public func holdForOptionalProxy(_ request: URLRequest) -> BrowserPendingAddressNavigation? {
        holdForProxy(request, preservingDocument: true)
    }

    private func holdForProxy(_ request: URLRequest, preservingDocument: Bool) -> BrowserPendingAddressNavigation? {
        guard !isDisposed, request.url == attempt.url, Self.safeProxyURL(attempt.url),
              ["GET", "HEAD"].contains(attempt.method), !attempt.hasReplayableBody,
              !BrowserMainFrameFailure.requestHasUnsafeReplaySurface(request) else { return nil }
        // A new preparation may reuse this pending identity. Revoke the old
        // fallback before cancellation so it cannot finish the new hold.
        historyNavigation?.rollbackGeneration = nil
        loadTask?.cancel()
        invalidateDeferredDocumentLoad()
        retireAllNavigationIdentities()
        if !preservingDocument { terminateDocumentForProxyHold() }
        requestedURL = attempt.url
        isLoading = true
        isSuspended = false
        loadingErrorPresentation = nil
        pendingProxyRequest = request
        let pending = BrowserPendingAddressNavigation(navigationID: attempt.navigationID, url: attempt.url)
        pendingAddressNavigation = pending
        if preservingDocument { loadedWebView?.stopLoading() }
        return pending
    }

    public func failPendingProxyNavigation(_ pending: BrowserPendingAddressNavigation) {
        guard matchesPendingAddressNavigation(pending) else { return }
        pendingAddressNavigation = nil
        pendingProxyRequest = nil
        historyNavigation = nil
        isLoading = false
        loadingErrorPresentation = .resource(LocalizedStringResource("代理入口还不能使用", table: "UIExtras"))
        lastMainFrameFailure = BrowserMainFrameFailure(failureID: UUID(), navigationID: attempt.navigationID,
            url: attempt.url, method: attempt.method)
        loadingErrorAllowsProxyRetry = true
        updateMainFrameRouteTarget(nil)
    }

    /// Reuse the held request, including its headers, for the same navigation.
    public func ensureProxyHold(_ pending: BrowserPendingAddressNavigation) -> Bool {
        guard matchesPendingAddressNavigation(pending) else { return false }
        if let request = pendingProxyRequest { return holdForProxy(request) == pending }
        guard let request = safeRouteReloadRequest else { return false }
        return holdForProxy(request) == pending
    }

    public var safeRouteReloadRequest: URLRequest? {
        guard !isDisposed, Self.safeProxyURL(attempt.url),
              ["GET", "HEAD"].contains(attempt.method), !attempt.hasReplayableBody else { return nil }
        var request = URLRequest(url: attempt.url, timeoutInterval: 30)
        request.httpMethod = attempt.method
        return request
    }

    public func pauseAfterRouteChange() {
        let method = attempt.method
        let unsafeReplay = attempt.hasReplayableBody
        stop()
        attempt.method = method
        attempt.hasReplayableBody = unsafeReplay
        terminateCurrentDocument()
        loadingErrorPresentation = .resource(LocalizedStringResource("无法在切换连接时保留这次提交，请返回后重新提交。", table: "UIExtras"))
    }

    /// Cancel the load and keep the verified address available for editing the next route.
    public func pauseAfterWebsiteRouteChange(detachStore: Bool, retireOriginalDocument: Bool = false,
                                             keepRegionLookupTarget: Bool = false) {
        // Stop retains the address bar's snapshot of the verified site.
        let editableAddress = websiteRouteControlURL == nil ? nil : addressBarURL
        let lookupTarget = keepRegionLookupTarget && !hasCommittedLocationProtection
            ? mainFrameRouteTargetURL ?? activeMainFrameNavigationURL ?? liveCommittedDocumentURL : nil
        let keepsTerminalFailure = lastMainFrameFailure != nil && editableAddress != nil
        if !keepsTerminalFailure { stop() }
        if detachStore {
            if keepsTerminalFailure { hostCoordinator?.pendingRecoveryInvalidated(tab: self) }
            rebindWebsiteDataStore(originalWebsiteDataStore, host: nil)
            loadingErrorAllowsProxyRetry = false
        } else if retireOriginalDocument {
            terminateCurrentDocument()
        }
        guard detachStore || retireOriginalDocument || !keepsTerminalFailure else { return }
        // Bind the control to the paused tab state after Stop and any store teardown.
        // The old request and document identities stay retired.
        websiteRoutePause = (attempt.navigationID, navigationEpoch, editableAddress)
        if let lookupTarget, Self.safeProxyURL(lookupTarget) {
            // A network change can retire the document before its replacement lookup starts.
            pausedRegionLookupURL = lookupTarget
        }
        if !keepsTerminalFailure {
            loadingErrorPresentation = .resource("网站连接方式已更改，请重新打开此页面。")
        }
    }

    private func terminateCurrentDocument() {
        terminateDocumentForProxyHold()
    }

    /// Keep the existing host binding until the previous realm is inert.
    public func afterProxyHoldDocumentStops(_ action: @escaping @MainActor () -> Void) {
        if terminatingProxyDocuments == 0 { action() }
        else { afterProxyDocumentStops = action }
    }

    public func afterCurrentDocumentBecomesInert(_ release: @escaping @MainActor () -> Void) {
        if loadedWebView == nil && terminatingProxyDocuments == 0 { release() }
        else { retiringStoreReleases.append(release) }
    }

    /// Keep the failed route selected while its document is fenced. An
    /// explicit navigation can acquire a replacement on its normal route.
    public func retireFailedProxyDocument(_ acknowledge: @escaping @MainActor () -> Void) {
        // Stop also cancels navigation waiting behind an older document's
        // terminal receipt and invalidates any in-flight proxy recovery.
        stop()
        loadingErrorPresentation = .resource(LocalizedStringResource("代理入口还不能使用", table: "UIExtras"))
        let hasDocument = loadedWebView != nil
        afterCurrentDocumentBecomesInert(acknowledge)
        if hasDocument { terminateCurrentDocument() }
    }

    private func releaseRetiringStoresIfReady() {
        guard terminatingProxyDocuments == 0 else { return }
        let releases = retiringStoreReleases
        retiringStoreReleases = []
        releases.forEach { $0() }
    }

    private func terminateDocumentForProxyHold() {
        guard let view = loadedWebView as? BrowserContentWebView else {
            detachWebView()
            releaseRetiringStoresIfReady()
            return
        }
        terminatingProxyDocuments += 1
        contentHooksNeedReinstall = true
        // The detached view may outlive the tab's session membership. Keep
        // the retirement callbacks alive until this view supplies its receipt.
        view.terminateDocument { [self] in
            self.terminatingProxyDocuments -= 1
            guard self.terminatingProxyDocuments == 0 else { return }
            self.releaseRetiringStoresIfReady()
            self.documentStopDeadline?.cancel()
            self.documentStopDeadline = nil
            if self.isDisposed {
                self.finishDocumentDisposalIfReady()
                return
            }
            let action = self.afterProxyDocumentStops
            self.afterProxyDocumentStops = nil
            action?()
        }
        detachWebView(keepTerminalDelegate: true)
    }

    private func finishDocumentDisposalIfReady() {
        guard terminatingProxyDocuments == 0 else { return }
        let completion = documentDisposalCompletion
        documentDisposalCompletion = nil
        completion?()
    }

    private func deferUntilProxyDocumentStops(
        url: URL, method: String, unsafeReplay: Bool, preservesAttempt: Bool = false,
        action: @escaping @MainActor () -> Void
    ) {
        if !preservesAttempt {
            beginUserNavigation(url: url, method: method, hasReplayableBody: unsafeReplay)
        } else {
            documentStopDeadline?.cancel()
        }
        requestedURL = url
        isLoading = true
        updateMainFrameRouteTarget(url)
        let navigationID = attempt.navigationID
        afterProxyHoldDocumentStops { [weak self] in
            guard let self, !self.isDisposed, self.attempt.navigationID == navigationID else { return }
            action()
        }
        documentStopDeadline = Task { @MainActor [weak self] in
            do { try await Task.sleep(for: .seconds(15)) } catch { return }
            guard let self, self.terminatingProxyDocuments > 0,
                  self.attempt.navigationID == navigationID else { return }
            self.pauseAfterRouteChange()
        }
    }

    private static func safeProxyURL(_ url: URL) -> Bool {
        ["http", "https"].contains(url.scheme?.lowercased() ?? "") && url.host?.isEmpty == false
            && url.user == nil && url.password == nil
    }

    private static func safeAddressProxyURL(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && url.host?.isEmpty == false
            && url.user == nil && url.password == nil && (url.port == nil || url.port == 443)
    }

    private func clearPendingAddressNavigation() {
        guard pendingAddressNavigation != nil else { return }
        pendingAddressNavigation = nil
        pendingProxyRequest = nil
        hostCoordinator?.pendingRecoveryInvalidated(tab: self)
    }

    private func refreshPendingAddressNavigation() {
        guard let pending = pendingAddressNavigation else { return }
        guard attempt.navigationID == pending.navigationID, ["GET", "HEAD"].contains(attempt.method),
              !attempt.hasReplayableBody, Self.safeProxyURL(attempt.url) else {
            clearPendingAddressNavigation()
            return
        }
        let current = BrowserPendingAddressNavigation(navigationID: attempt.navigationID, url: attempt.url)
        if current != pending {
            // A redirect changes the visible choice and cancels preparation for
            // the old URL. It never transfers that click to a foreign host.
            hostCoordinator?.pendingRecoveryInvalidated(tab: self)
            pendingAddressNavigation = current
        }
    }

    @discardableResult
    public func openPendingAddressViaProxy(
        _ pending: BrowserPendingAddressNavigation,
        recoveryOperationID: UUID
    ) -> Bool {
        guard matchesPendingAddressNavigation(pending) else { return false }
        let request = pendingProxyRequest ?? URLRequest(url: pending.url, timeoutInterval: 30)
        pendingAddressNavigation = nil
        pendingProxyRequest = nil
        historyNavigation = nil
        loadTask?.cancel()
        invalidateDeferredDocumentLoad()
        retireAllNavigationIdentities()
        loadedWebView?.stopLoading()
        attempt.recoveryOperationID = recoveryOperationID
        attempt.failureID = nil
        recoveryLoadCount += 1
        commitPreservingMethod(request, continuesAttempt: true)
        return isLoading
    }

    /// Reloads the failed main-frame request without minting a new navigation identity.
    /// Returns false when this tab is no longer showing that failure.
    @discardableResult
    public func retryFailedNavigation(
        _ request: URLRequest,
        expectedNavigationID: String,
        recoveryOperationID: UUID,
        oneShot: Bool = false
    ) -> Bool {
        guard !isDisposed, lastMainFrameFailure?.navigationID == expectedNavigationID else { return false }
        guard request.url != nil else { return false }
        let method = (request.httpMethod ?? "GET").uppercased()
        guard method == "GET" || method == "HEAD" else { return false }
        attempt.navigationID = expectedNavigationID
        attempt.method = method
        attempt.url = request.url ?? attempt.url
        attempt.failureID = lastMainFrameFailure?.failureID
        attempt.recoveryOperationID = recoveryOperationID
        attempt.isOneShotRecovery = oneShot
        loadingErrorPresentation = nil
        loadingErrorAllowsProxyRetry = false
        recoveryLoadCount += 1
        commitPreservingMethod(request, continuesAttempt: true)
        // The document load is deferred one turn, so pendingNavigation is still nil here.
        return isLoading
    }

    public func rebindWebsiteDataStore(_ store: WKWebsiteDataStore, host: String?) {
        guard !isDisposed else { return }
        if host == nil {
            clearProxyLanding()
        }
        guard store !== configuration.websiteDataStore else {
            boundHostName = host
            return
        }
        if store === originalWebsiteDataStore, boundHostName != nil {
            // Internal destinations do not pass through host routing. Transfer
            // any remaining binding while the tab still owns the old document.
            hostCoordinator?.willRestoreOriginalStore(tab: self)
        }
        terminateCurrentDocument()
        needsWindowBeforeLoad = true
        if let configurationFactory {
            configuration = configurationFactory(store)
            installContentHooks()
        }
        boundHostName = host
    }

    /// Normal preparation retains its pending request when resetting the store.
    /// A history fallback ends if that reset removes its original history context.
    public func detachStoreDuringProxyHold(_ pending: BrowserPendingAddressNavigation) -> Bool {
        guard matchesPendingAddressNavigation(pending), pendingProxyRequest != nil else { return false }
        let rollback = heldHistoryRollback(for: pending)
        rebindWebsiteDataStore(originalWebsiteDataStore, host: nil)
        isLoading = true
        isSuspended = false
        failRetiredHistoryRollback(rollback, pending: pending)
        return true
    }

    /// A newly protected displayed page must stop even when another request is held.
    public func retireOriginalDocumentDuringProxyHold(_ pending: BrowserPendingAddressNavigation) -> Bool {
        guard matchesPendingAddressNavigation(pending), pendingProxyRequest != nil else { return false }
        let rollback = heldHistoryRollback(for: pending)
        terminateCurrentDocument()
        // WebView teardown marks the tab suspended. Restore a normal unsent
        // preparation's loading state, then finish any revoked history fallback.
        isLoading = true
        isSuspended = false
        failRetiredHistoryRollback(rollback, pending: pending)
        return true
    }

    private func heldHistoryRollback(for pending: BrowserPendingAddressNavigation) -> (generation: UUID, view: WKWebView)? {
        guard let history = historyNavigation, history.navigationID == pending.navigationID,
              history.rollbackGeneration == loadGeneration,
              let view = history.view, view === loadedWebView else { return nil }
        return (loadGeneration, view)
    }

    private func failRetiredHistoryRollback(_ rollback: (generation: UUID, view: WKWebView)?,
                                           pending: BrowserPendingAddressNavigation) {
        guard let rollback, rollback.view !== loadedWebView,
              historyNavigation?.navigationID == pending.navigationID,
              historyNavigation?.rollbackGeneration == rollback.generation else { return }
        failPendingProxyNavigation(pending)
    }

    func prepareForRestore(url: URL?, title: String? = nil, scrollOffset: Double? = nil) {
        restoreURL = url
        self.url = url; requestedURL = url
        updateTitle(title, url: url)
        savedScrollOffset = CGPoint(x: 0, y: max(0, scrollOffset ?? 0))
        isSuspended = true
    }

    func setActive(_ value: Bool) {
        guard !isDisposed else { return }
        // 切换时先记录位置；WebView 离开窗口后，系统可能重设其滚动偏移。
        if isActive, !value, !restoresScrollOffset, let view = loadedWebView { savedScrollOffset = view.scrollView.contentOffset }
        isActive = value
        if !value { cancelJavaScriptDialog() }
        guard value else { return }
        lastActivatedAt = Date()
        if loadedWebView == nil, !isWaitingForRoutePolicy, protectionIncident == nil, loadingError == nil {
            load(requestedURL ?? url ?? URL(string: "aegis://start")!, preservingScroll: true)
        }
    }

    /// 不读取或保存表单值；只判断是否编辑过表单、是否正在播放媒体。
    // 自动刷新不能替用户提交表单，也不能覆盖输入或打断媒体播放。
    func safeForScheduledReload() async -> Bool {
        guard !isDisposed, !isLoading, !assistantPinned, let view = loadedWebView else { return false }
        let script = """
        return globalThis.__aegisHasEdits === false &&
            !document.querySelector('input[type=password], input[autocomplete=one-time-code], input[autocomplete^=cc-]') &&
            ![...document.querySelectorAll('video,audio')].some(m => !m.paused && !m.ended);
        """
        let result = try? await view.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .defaultClient)
        return view === loadedWebView && !isLoading && (result as? Bool) == true
    }

    @discardableResult
    func suspendIfSafe() async -> Bool {
        guard !profile.isPrivate, !isActive, !isLoading, snapshotReaders == 0, !assistantPinned, let view = loadedWebView,
              view.backForwardList.backList.allSatisfy({ $0.url.scheme == "aegis" }),
              view.backForwardList.forwardList.isEmpty else { return false }
        let epoch = navigationEpoch
        let script = """
        return Boolean(globalThis.__aegisHasEdits)
            || [...document.querySelectorAll('video,audio')].some(media => !media.paused && !media.ended)
            || document.querySelector('iframe,frame') !== null;
        """
        guard let protected = try? await view.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .defaultClient),
              let protected = protected as? Bool, !protected,
              !isActive, !isLoading, snapshotReaders == 0, !assistantPinned, epoch == navigationEpoch, !Task.isCancelled else { return false }
        releaseWebView()
        return true
    }

    public func setInspectionEnabled(_ enabled: Bool) throws {
        guard let current = webView.url, ScriptMatch.origin(current) != nil else { throw EnhancementError.invalid(AegisLocalization.additional("只能检查当前 HTTP/HTTPS 网页。")) }
        inspectionEnabled = enabled; webView.isInspectable = enabled
    }

    /// 原生恢复入口不等待页面脚本回应，避免卡死脚本阻塞停用操作。
    public func recoverAfterDisablingScripts() {
        let current = requestedURL ?? url
        releaseWebView()
        if let current { load(current) }
    }

    /// Terminal teardown is distinct from suspension. Keep the host binding
    /// until the old document has been replaced or the WebView is destroyed.
    /// A retained BrowserTab can only expose an inert, non-navigable placeholder.
    func dispose(completion: @escaping @MainActor () -> Void) {
        guard !isDisposed else { return }
        if isActive, !restoresScrollOffset, let view = loadedWebView {
            savedScrollOffset = view.scrollView.contentOffset
        }
        isDisposed = true
        onAccessContextClosed?()
        onAccessContextClosed = nil
        selectedAccessHost = nil
        stop()
        documentDisposalCompletion = completion
        terminateCurrentDocument()
        finishDocumentDisposalIfReady()
        hostCoordinator = nil
        onNavigation = nil
        onSameDocumentAddressChange = nil
    }

    private var hasProxyBoundWebView: Bool {
        guard let view = loadedWebView else { return false }
        return view.configuration.websiteDataStore !== originalWebsiteDataStore
    }

    private func releaseWebView() {
        if hasProxyBoundWebView {
            terminateCurrentDocument()
        } else {
            detachWebView()
        }
    }

    private func detachWebView(keepTerminalDelegate: Bool = false) {
        hasPageTranslation = false
        consultedLocationOrigins.removeAll()
        cancelJavaScriptDialog()
        provisionalDeadline?.cancel()
        userScripts?.navigated()
        inspectionEnabled = false
        navigationEpoch &+= 1
        structureTask?.cancel()
        loadGeneration = UUID(); loadTask?.cancel()
        if !keepTerminalDelegate { loadedWebView?.stopLoading() }
        if !keepTerminalDelegate { loadedWebView?.navigationDelegate = nil }
        if !keepTerminalDelegate { loadedWebView?.uiDelegate = nil }
        loadedWebView?.removeFromSuperview()
        titleObservation = nil
        addressObservation = nil
        loadedWebView = nil; pendingNavigation = nil
        isLoading = false; isSuspended = true
        canGoBack = false; canGoForward = false
    }

    public func load(_ url: URL) {
        load(url, preservingScroll: false)
    }

    private func load(_ url: URL, preservingScroll: Bool, continuesAttempt: Bool = false) {
        guard !isDisposed else { return }
        // 地址栏里的电话、邮件和其它 App 协议交给系统，当前网页保持不动。
        if openExternalApp(url) { return }
        if terminatingProxyDocuments > 0 {
            deferUntilProxyDocumentStops(url: url, method: "GET", unsafeReplay: false,
                                         preservesAttempt: continuesAttempt) { [weak self] in
                self?.load(url, preservingScroll: preservingScroll, continuesAttempt: true)
            }
            return
        }
        if !preservingScroll { savedScrollOffset = .zero }
        restoresScrollOffset = preservingScroll
        isSuspended = false
        if url != requestedURL { recentTerminations = [] }
        lastPolicyIntervention = nil
        protectionIncident = nil; protectionNoticePresentation = nil; fingerprintSignals = []
        structureTask?.cancel()
        if temporaryPermission?.url != url { temporaryPermission = nil }
        // 立即让旧页面授权失效，不等网络回调到来。
        navigationEpoch &+= 1
        loadTask?.cancel()
        loadGeneration = UUID()
        if !continuesAttempt { beginUserNavigation(url: url, method: "GET") }
        deferredDocumentNavigationID = attempt.navigationID
        let decision = navigationDecision(url)
        if decision.kind == .blocked {
            blockNavigation(decision)
            lastPolicyIntervention = decision
            isLoading = false
            updateMainFrameRouteTarget(nil)
            return
        }
        if preferences.values.phishingProtection, decision.phishingScore >= 55, !hasTemporaryPermission(url) {
            protectionNoticePresentation = .resource("此页面有登录风险信号，请核对网址和提交目的地。")
        }
        if decision.kind == .sanitized { lastPolicyIntervention = decision }
        let url = URL(string: decision.effectiveURL) ?? url
        let previous = requestedURL
        requestedURL = url
        attempt.url = url
        attempt.method = "GET"
        updateMainFrameRouteTarget(url)
        let request = URLRequest(url: url, timeoutInterval: 30)
        if deferUntilRoutePolicyLoads(request) { return }
        if hostCoordinator?.prepareProxyNavigation(tab: self, request: request) == true { return }
        guard alignStore(for: url, previous: previous, safeToReplay: true) else { return }
        if preservingScroll, hostCoordinator == nil, Self.safeProxyURL(url) {
            restoreNavigationAwaitingRoute = attempt.navigationID
        }
        // Store replacement releases the old WebView and changes loadGeneration.
        let generation = loadGeneration
        isLoading = true
        if ["http", "https"].contains(url.scheme ?? ""), contentRuleList == nil || securityLists.count < 2 {
            isLoading = true
            loadTask = Task { [weak self] in
                guard let self else { return }
                do {
                    let list = try await TrackingProtection.shared.ruleList()
                    try Task.checkCancellation()
                    guard generation == loadGeneration else { return }
                    contentRuleList = list
                    for category in ["mining", "fingerprinting"] { securityLists[category] = try await securityRuleStore.list(category: category) }
                    try Task.checkCancellation()
                    guard generation == loadGeneration else { return }
                    configureTrackingProtection(for: url)
                    issueDocumentLoad(URLRequest(url: url, timeoutInterval: 30))
                } catch {
                    guard generation == loadGeneration else { return }
                    isLoading = false
                    loadingErrorAllowsProxyRetry = false
                    loadingErrorPresentation = .resource("跟踪保护初始化失败，请重试。")
                    updateMainFrameRouteTarget(nil)
                }
            }
        } else {
            configureTrackingProtection(for: url)
            issueDocumentLoad(URLRequest(url: url, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 30))
        }
    }

    /// A still-unsent request can wait for the persisted route policy to be read.
    private func deferUntilRoutePolicyLoads(_ request: URLRequest) -> Bool {
        guard let url = request.url, Self.safeProxyURL(url), Self.canReplayForRoute(request),
              !attempt.hasReplayableBody, let coordinator = hostCoordinator,
              let preparation = coordinator.pendingRoutePolicyLoad(tab: self, url: url) else { return false }
        requestedURL = url
        isLoading = true
        routePolicyWait = Task { @MainActor [weak self, weak coordinator] in
            await preparation.value
            guard !Task.isCancelled, let self else { return }
            self.routePolicyWait = nil
            guard let coordinator, self.hostCoordinator === coordinator else {
                self.stop()
                return
            }
            self.commitPreservingMethod(request, continuesAttempt: true)
        }
        return true
    }

    /// Keep the original request and navigation identity while WebKit's initial rules load.
    private func resumeAfterContentRules(_ request: URLRequest) {
        loadTask?.cancel()
        let generation = loadGeneration
        let navigationID = attempt.navigationID
        loadTask = Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let list = try await TrackingProtection.shared.ruleList()
                try Task.checkCancellation()
                guard generation == self.loadGeneration, self.attempt.navigationID == navigationID else { return }
                self.contentRuleList = list
                for category in ["mining", "fingerprinting"] {
                    self.securityLists[category] = try await self.securityRuleStore.list(category: category)
                }
                try Task.checkCancellation()
                guard generation == self.loadGeneration, self.attempt.navigationID == navigationID else { return }
                self.commitPreservingMethod(request, continuesAttempt: true)
            } catch {
                guard generation == self.loadGeneration, self.attempt.navigationID == navigationID else { return }
                self.isLoading = false
                self.loadingErrorAllowsProxyRetry = false
                self.loadingErrorPresentation = .resource("跟踪保护初始化失败，请重试。")
                self.updateMainFrameRouteTarget(nil)
            }
        }
    }

    public func goBack() {
        navigateHistory(to: webView.backForwardList.backItem)
    }

    /// 空白起始页是新标签的占位页，不作为首个网站之前的浏览记录。
    public var hasPreviousPage: Bool {
        guard canGoBack, let list = loadedWebView?.backForwardList else { return false }
        return list.backList.count > 1 || list.backItem?.url.absoluteString != "aegis://start"
    }

    public func goForward() {
        navigateHistory(to: webView.backForwardList.forwardItem)
    }

    private func navigateHistory(to item: WKBackForwardListItem?) {
        guard let item else { return }
        let view = webView
        beginUserNavigation(url: item.url, method: "GET", hasReplayableBody: true, policyType: .backForward)
        updateMainFrameRouteTarget(item.url)
        historyNavigation = HistoryNavigation(view: view, source: view.backForwardList.currentItem,
                                              target: item, navigationID: attempt.navigationID)
        loadTask?.cancel()
        navigationEpoch &+= 1
        lastPolicyIntervention = nil
        issueHistoryNavigation(to: item, in: view)
    }

    private func issueHistoryNavigation(to item: WKBackForwardListItem, in view: WKWebView) {
        let navigationID = attempt.navigationID
        navigationState.programmaticPolicyNavigationID = navigationID
        guard let navigation = view.go(to: item) else {
            retireUnboundAttempt(navigationID: navigationID)
            if navigationState.programmaticPolicyNavigationID == navigationID { navigationState.programmaticPolicyNavigationID = nil }
            updateMainFrameRouteTarget(nil)
            return
        }
        guard attempt.navigationID == navigationID else { return }
        pendingNavigation = navigation
        bindNavigation(navigation, to: attempt)
        isLoading = true
    }

    public func reload() {
        guard !isDisposed, let target = requestedURL ?? url else { return }
        if restoreURL == target {
            load(target, preservingScroll: true)
            return
        }
        // A cancelled provisional navigation may leave a different document on
        // screen, even when the two requests used the same URL.
        let displaysCommittedDocument = !isLoading && loadingErrorPresentation == nil
            && committedRequest != nil
            && (committedRequest?.url == target || loadedWebView?.url == target)
        let provenance = if displaysCommittedDocument, let committedRequest {
            committedRequest
        } else {
            attempt
        }
        guard displaysCommittedDocument || provenance.url == target,
              ["GET", "HEAD"].contains(provenance.method),
              !provenance.hasReplayableBody else {
            reloadRequiresResubmission = true
            return
        }
        recentTerminations = []
        if !["http", "https"].contains(target.scheme?.lowercased() ?? "") {
            load(target)
            return
        }
        guard Self.safeProxyURL(target) else { reloadRequiresResubmission = true; return }
        var request = URLRequest(url: target, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 30)
        request.httpMethod = provenance.method
        // Revoke document consent at the user's action, before a cold rule load
        // or optional route preparation can suspend the actual HTTP request.
        navigationEpoch &+= 1
        loadTask?.cancel()
        lastPolicyIntervention = nil
        protectionIncident = nil; protectionNoticePresentation = nil; fingerprintSignals = []
        structureTask?.cancel()
        load(request)
    }

    private func explainUnreplayableRequest() {
        loadingErrorPresentation = .resource(LocalizedStringResource("无法在切换连接时保留这次提交，请返回后重新提交。", table: "UIExtras"))
        loadingErrorAllowsProxyRetry = false
    }

    func prepareForReading() async throws {
        guard !isDisposed, protectionIncident == nil, loadingError == nil else { throw PageSnapshotError.unavailable }
        if loadedWebView == nil {
            load(requestedURL ?? url ?? URL(string: "aegis://start")!, preservingScroll: true)
        }
        let deadline = Date().addingTimeInterval(30)
        while isLoading, Date() < deadline {
            try await Task.sleep(for: .milliseconds(100))
        }
        try Task.checkCancellation()
        guard !isLoading, loadingError == nil else { throw PageSnapshotError.unavailable }
    }

    public func stop() {
        beginUserNavigation(url: requestedURL ?? url ?? URL(string: "about:blank")!,
                            method: attempt.method, hasReplayableBody: attempt.hasReplayableBody)
        // Stop retires every in-flight WKNavigation identity so a late failure
        // cannot reopen automatic proxy recovery for the cancelled load.
        retireAllNavigationIdentities()
        structureTask?.cancel()
        navigationEpoch &+= 1
        invalidateDeferredDocumentLoad()
        loadTask?.cancel()
        loadedWebView?.stopLoading()
        // 主动停止已注销导航，取消回调不会再恢复页面正在显示的地址。
        if isLoading, liveCommittedRequest != nil { refreshState(afterCancellation: true) }
        isLoading = false
        loadingErrorAllowsProxyRetry = false
        lastMainFrameFailure = nil
        updateMainFrameRouteTarget(nil)
    }

    public func stopOrReload() {
        if isLoading { stop() }
        else if pausedRegionLookupURL != nil { clearPausedRegionLookup() }
        else { reload() }
    }

    public func clearPausedRegionLookup() {
        guard pausedRegionLookupURL != nil else { return }
        pausedRegionLookupURL = nil
        hostCoordinator?.foregroundNavigationChanged(tab: nil)
    }

    private func configureTrackingProtection(for url: URL) {
        configurePageProtection(for: url)
        webView.pageZoom = preferences.site(for: url).zoom ?? preferences.values.zoom
        if let contentRuleList { webView.configuration.userContentController.remove(contentRuleList) }
        if let latest = TrackingProtection.shared.currentList { contentRuleList = latest }
        guard let contentRuleList else { return }
        let enabled = TrackingProtection.enabled && !TrackingProtection.isExcepted(url)
        if enabled { webView.configuration.userContentController.add(contentRuleList) }
        trackingProtectionReady = enabled
    }

    public func dismissPolicyIntervention() {
        lastPolicyIntervention = nil
    }

    public func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        preferences webPreferences: WKWebpagePreferences,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy, WKWebpagePreferences) -> Void
    ) {
        let finish: (WKNavigationActionPolicy) -> Void = { decisionHandler($0, webPreferences) }
        guard webView === loadedWebView, !isDisposed else {
            finish(.cancel)
            return
        }
        guard let requestURL = navigationAction.request.url else {
            finish(.allow)
            return
        }
        if requestURL.scheme?.lowercased() == "magnet" {
            // 先取消协议导航，不交给外部 App。异步核对结束时还要保持同一前台文档和下载权限。
            finish(.cancel)
            guard isActive, permitsTorrentDownload, navigationAction.navigationType == .linkActivated,
                  navigationAction.sourceFrame.isMainFrame, navigationAction.targetFrame?.isMainFrame != false,
                  requestURL.absoluteString.utf8.count <= 16 * 1024 else { return }
            let epoch = navigationEpoch
            Task { @MainActor [weak self, weak webView] in
                guard let webView, let confirmed = try? await webView.callAsyncJavaScript(
                    "return globalThis.__aegisTakeMagnet?.(href) === true;",
                    arguments: ["href": requestURL.absoluteString], in: nil, contentWorld: .defaultClient
                ) as? Bool, confirmed, let self, self.loadedWebView === webView,
                self.navigationEpoch == epoch, self.isActive, self.permitsTorrentDownload else { return }
                self.onDownload?(requestURL)
            }
            return
        }
        if navigationAction.navigationType != .backForward, openExternalApp(requestURL) {
            finish(.cancel)
            return
        }
        let localOrInternal = ["aegis", "about"].contains(requestURL.scheme ?? "") ||
            (requestURL.scheme == "http" && ["127.0.0.1", "localhost", "[::1]", "::1"].contains(requestURL.host ?? ""))
        if navigationAction.targetFrame?.isMainFrame != false, !allowsNavigationFromLocationProtectedView(webView, to: requestURL) {
            if navigationAction.targetFrame != nil, isLoading {
                loadingErrorAllowsProxyRetry = false
                loadingErrorPresentation = .resource("位置保护已阻止跨网站跳转。")
                isLoading = false
            }
            finish(.cancel)
            return
        }
        if localOrInternal { webPreferences.preferredHTTPSNavigationPolicy = .keepAsRequested }
        // `targetFrame == nil` is a new window / `_blank`, not this tab's main frame.
        if navigationAction.targetFrame == nil {
            if TrackingProtection.shared.blocksPopup(requestURL, from: webView.url) { finish(.cancel); return }
            let decision = navigationDecision(requestURL, method: navigationAction.request.httpMethod ?? "GET")
            finish(decision.kind == .blocked ? .cancel : .allow)
            return
        }
        if navigationAction.targetFrame?.isMainFrame == false {
            if requestURL.scheme == "http", attempt.recoveryOperationID != nil || requestedURL?.scheme == "http" {
                webPreferences.preferredHTTPSNavigationPolicy = .keepAsRequested
            }
            let decision = navigationDecision(requestURL, method: navigationAction.request.httpMethod ?? "GET")
            finish(decision.kind == .blocked ? .cancel : .allow)
            return
        }
        if isSupersededAppLoad(navigationAction, url: requestURL) {
            // A newer app load already owns this tab. Re-issuing the stale
            // request would replace it and drop its pending address choice.
            finish(.cancel)
            return
        }
        if temporaryPermission?.url != requestURL { temporaryPermission = nil }
        let site = preferences.site(for: requestURL)
        activeHardenedSecurity = inheritedHardenedSecurity || (site.hardenedSecurity ?? preferences.values.hardenedSecurity ?? false)
        if webView === protectedRealm {
            // Lockdown disables WebRTC and WebTransport, including in subframes.
            webPreferences.isLockdownModeEnabled = true
        }
        PageProtection.applySystem(webPreferences, hardened: activeHardenedSecurity, url: requestURL)
        // 本机服务没有公网 HTTPS 身份；明确保留用户输入的本机 HTTP。
        // 失败页重放保持原来的 http，避免升级成 TLS 后隧道里不再是那次请求。
        if localOrInternal || (attempt.recoveryOperationID != nil && requestURL.scheme == "http"
            && webPreferences.preferredHTTPSNavigationPolicy != .errorOnFailure) {
            webPreferences.preferredHTTPSNavigationPolicy = .keepAsRequested
        }
#if DEBUG && targetEnvironment(simulator)
        if keepsExplicitHTTPForTesting, requestURL.scheme == "http" {
            webPreferences.preferredHTTPSNavigationPolicy = .keepAsRequested
        }
#endif
        let targetAgent = profile.isPrivate ? nil : site.userAgent
        // WebKit 可能把系统默认标识读回为空串。不能反复取消并重发同一请求。
        let changeAgent = (webView.customUserAgent ?? "") != (targetAgent ?? "")
        webPreferences.preferredContentMode = (site.desktop ?? preferences.values.desktop) ? .desktop : .recommended
        webPreferences.allowsContentJavaScript = site.javaScript ?? preferences.values.javaScript
        let decision = navigationDecision(requestURL, method: navigationAction.request.httpMethod ?? "GET")
        // A blocked action never commits a navigation or changes registry membership.
        if decision.kind == .blocked {
            blockNavigation(decision)
            lastPolicyIntervention = decision
            pendingNavigation = nil
            isLoading = false
            finish(.cancel)
            return
        }
        let method = navigationAction.request.httpMethod ?? "GET"
        // WebKit can present a redirect from a write as a GET.
        let redirectFromUnsafe = navigationAction.navigationType == .other && pendingNavigation != nil
            && committedRequest.map(isLatestAttempt) != true
            && (!["GET", "HEAD"].contains(attempt.method) || attempt.hasReplayableBody)
        let safeToReplay = Self.canReplayForRoute(navigationAction.request) && !redirectFromUnsafe
        let oneShotAction = attempt.isOneShotRecovery && attempt.recoveryOperationID != nil && safeToReplay
            && Self.safeProxyURL(requestURL) && boundHostName.map { $0 == Self.routingHost(of: requestURL) } == true
        // WebKit can ask for policy before delivering the redirect callback. With
        // no committed page in this view, a started provisional load is the source.
        let confirmsOneShotRedirect = oneShotAction && (
            navigationState.hasConfirmedRedirectPolicy(to: requestURL, type: navigationAction.navigationType)
                || (navigationAction.navigationType == .other && committedDocumentView !== webView
                    && navigationState.programmaticPolicyNavigationID == nil
                    && pendingNavigation.flatMap(navigationState.recorded(for:)).map(isLatestAttempt) == true)
        )
        let acknowledgesOneShot = oneShotAction && navigationAction.navigationType == .other
            && navigationState.programmaticPolicyNavigationID == attempt.navigationID && attempt.url == requestURL
        let previousRecoveryPolicy = (evaluatingMainFramePolicy, oneShotPolicyURL)
        evaluatingMainFramePolicy = true
        oneShotPolicyURL = confirmsOneShotRedirect || acknowledgesOneShot ? requestURL : nil
        defer { (evaluatingMainFramePolicy, oneShotPolicyURL) = previousRecoveryPolicy }
        let continuesRecovery = attempt.recoveryOperationID != nil && (!attempt.isOneShotRecovery || oneShotPolicyURL != nil)
        if !profile.isPrivate, safeToReplay, !navigationAction.shouldPerformDownload {
            let inherited = navigationAction.navigationType == .other && documentLanguageOrigin != nil
                && BrowserPreferences.origin(requestURL) != documentLanguageOrigin
                && navigationAction.request.value(forHTTPHeaderField: "Accept-Language") != nil
            let localizedLink = navigationAction.navigationType == .linkActivated
                && site.resolvedEnvironment?.language.isEmpty == false
                && !isPageFragmentNavigation(navigationAction, in: webView, to: requestURL)
            if inherited || localizedLink || changeAgent {
                // 新的 load 会重置 WebKit 的跳转上限，跨来源改写同样需要限制次数。
                if inherited || changeAgent { languageRedirects += 1 }
                guard languageRedirects <= 20 else {
                    languageRedirects = 0
                    documentLanguageOrigin = nil
                    isLoading = false
                    loadingErrorPresentation = .error(URLError(.httpTooManyRedirects))
                    finish(.cancel)
                    return
                }
                // 请求尚未发出，先去掉旧站语言，再走原本的主文档策略。
                var next = navigationAction.request
                next.setValue(nil, forHTTPHeaderField: "Accept-Language")
                if changeAgent { next.setValue(nil, forHTTPHeaderField: "User-Agent") }
                finish(.cancel)
                commitPreservingMethod(next, continuesAttempt: continuesRecovery)
                return
            }
        }
        if changeAgent && !navigationAction.shouldPerformDownload {
            webView.customUserAgent = targetAgent
        }
        let previousLanding = (proxyLandingParent, proxyLandingTarget)
        if decision.kind != .blocked, navigationAction.navigationType == .other,
           boundHostName != nil, let parent = proxyLandingParent ?? boundHostName, let target = Self.routingHost(of: requestURL),
           requestedURL?.scheme == "https", requestURL.scheme == "https",
           requestURL.port == nil || requestURL.port == 443,
           requestURL.user == nil, requestURL.password == nil,
           (navigationAction.request.httpMethod ?? "GET") == "GET",
           !BrowserMainFrameFailure.requestHasUnsafeReplaySurface(navigationAction.request),
           RegisteredDomain.isCanonicalLandingHost(target, for: parent) {
            proxyLandingParent = parent
            proxyLandingTarget = target
        }
        if rejectIndeterminateRoute(requestURL) {
            (proxyLandingParent, proxyLandingTarget) = previousLanding
            isLoading = false
            finish(.cancel)
            return
        }
        let hostMismatch = requestedURL.map { Self.routingHost(of: $0) != Self.routingHost(of: requestURL) } ?? false
        if !safeToReplay,
           hostCoordinator?.wouldSwitchStore(tab: self, url: requestURL) == true {
            (proxyLandingParent, proxyLandingTarget) = previousLanding
            explainUnreplayableRequest()
            finish(.cancel)
            return
        }
        let history = navigationAction.navigationType == .backForward ? historyNavigation : nil
        let ownedHistory = history?.view === webView && history?.target.url == requestURL
            && history?.navigationID == attempt.navigationID
            && navigationState.programmaticPolicyNavigationID == attempt.navigationID
        // Gestures and page history.back/forward own an exact item that WKAction
        // does not expose. Keep their traversal instead of guessing by URL or
        // cancelling an optional check into a fresh GET. Required routes still hold.
        let keepsWebKitHistory = navigationAction.navigationType == .backForward && !ownedHistory
            && hostCoordinator?.requiresProxy(tab: self, url: requestURL) != true
        if hostCoordinator?.requiresProxyPreparation(tab: self, url: requestURL) == true,
           !keepsWebKitHistory,
           safeToReplay {
            if ownedHistory {
                adoptMainFrameNavigation(url: requestURL, method: method, continuesExistingNavigation: false,
                    hasReplayableBody: false, policyType: .backForward)
            }
            finish(.cancel)
            commitPreservingMethod(navigationAction.request, continuesAttempt: ownedHistory)
            return
        }
        let routedStore = hostCoordinator?.dataStoreForMainFrame(tab: self, url: requestURL)
        if rejectUnavailableLanding(requestURL, store: routedStore) {
            (proxyLandingParent, proxyLandingTarget) = previousLanding
            finish(.cancel)
            return
        }
        let storeMismatch = (routedStore ?? originalWebsiteDataStore) !== websiteDataStore
        if storeMismatch {
            guard safeToReplay, realignedNavigationURL != requestURL else {
                (proxyLandingParent, proxyLandingTarget) = previousLanding
                explainUnreplayableRequest()
                finish(.cancel)
                return
            }
        }
        if realignedNavigationURL != requestURL,
           storeMismatch || (safeToReplay && hostMismatch && navigationAction.navigationType != .backForward) {
            realignedNavigationURL = requestURL
            finish(.cancel)
            var request = navigationAction.request
            request.url = URL(string: decision.effectiveURL) ?? requestURL
            request.httpMethod = method
            commitPreservingMethod(request, continuesAttempt: continuesRecovery)
            return
        }
        if let host = Self.routingHost(of: requestURL),
           hostCoordinator?.requiresLocationPrivacy(tab: self, host: host) == true, webView !== protectedRealm {
            loadingErrorAllowsProxyRetry = false
            loadingErrorPresentation = .resource("位置保护不可用")
            isLoading = false
            finish(.cancel)
            return
        }
        if decision.kind != .blocked, ["http", "https"].contains(requestURL.scheme ?? ""), (contentRuleList == nil || securityLists.count < 2) {
            finish(.cancel)
            guard contentRulesNavigationURL != requestURL else { return }
            let request = navigationAction.request
            let unknownBody = !["GET", "HEAD"].contains(method.uppercased()) && request.httpBody == nil
            let unknownHistory = navigationAction.navigationType == .backForward || navigationAction.navigationType == .reload
            guard request.httpBodyStream == nil, !unknownBody, !unknownHistory else {
                adoptMainFrameNavigation(url: requestURL, method: method, continuesExistingNavigation: false,
                                         hasReplayableBody: true, policyType: navigationAction.navigationType)
                retireUnboundAttempt(navigationID: attempt.navigationID)
                isLoading = false
                explainUnreplayableRequest()
                return
            }
            contentRulesNavigationURL = requestURL
            // This action has not reached the network. Keep every exposed
            // request field; a URL-only load would invent a different GET.
            commitPreservingMethod(request, continuesAttempt: continuesRecovery)
            return
        }
        realignedNavigationURL = nil
        contentRulesNavigationURL = nil
        configureTrackingProtection(for: requestURL)
        switch decision.kind {
        case .allow:
            if navigationAction.shouldPerformDownload {
                if webView !== protectedRealm { onDownload?(requestURL) }
                finish(.cancel)
                return
            }
            if lastPolicyIntervention?.kind != .sanitized
                || lastPolicyIntervention?.effectiveURL != requestURL.absoluteString {
                lastPolicyIntervention = nil
            }
            if isPageFragmentNavigation(navigationAction, in: webView, to: requestURL) {
                // WebKit applies this fragment to the live document without a
                // provisional load. Keep its request and route authorization.
                finish(.allow)
                return
            }
            let method = navigationAction.request.httpMethod ?? "GET"
            // Server redirects update identity in `didReceiveServerRedirect`.
            // `.other` also covers script-driven jumps, which must mint a fresh attempt.
            let continuesExisting = confirmsOneShotRedirect || Self.continuesExistingMainFrameNavigation(navigationAction)
            adoptMainFrameNavigation(
                url: requestURL,
                method: method,
                continuesExistingNavigation: continuesExisting,
                hasReplayableBody: BrowserMainFrameFailure.requestHasUnsafeReplaySurface(
                    navigationAction.request
                ),
                policyType: navigationAction.navigationType
            )
            approvedMainFrameNavigationID = attempt.navigationID
            mainFrameRouteTargetURL = nil
            hostCoordinator?.mainFrameRouteApproved(tab: self, url: requestURL, sequence: attempt.allowSequence)
            finish(.allow)
        case .blocked:
            blockNavigation(decision)
            lastPolicyIntervention = decision
            pendingNavigation = nil
            isLoading = false
            finish(.cancel)
        case .sanitized:
            guard let cleanedURL = URL(string: decision.effectiveURL),
                  cleanedURL != requestURL
            else {
                lastPolicyIntervention = BrowserNavigationPolicyDecision(
                    kind: .blocked,
                    originalURL: decision.originalURL,
                    effectiveURL: decision.effectiveURL,
                    removedQueryParameters: decision.removedQueryParameters,
                    phishingScore: decision.phishingScore,
                    reasonCodes: decision.reasonCodes + ["invalid_sanitized_target"]
                )
                pendingNavigation = nil
                isLoading = false
                finish(.cancel)
                return
            }
            lastPolicyIntervention = decision
            var cleanedRequest = navigationAction.request
            cleanedRequest.url = cleanedURL
            let method = cleanedRequest.httpMethod ?? "GET"
            adoptMainFrameNavigation(
                url: cleanedURL,
                method: method,
                continuesExistingNavigation: false,
                hasReplayableBody: BrowserMainFrameFailure.requestHasUnsafeReplaySurface(
                    cleanedRequest
                )
            )
            finish(.cancel)
            issueDocumentLoad(cleanedRequest)
        }
    }

    private func isPageFragmentNavigation(_ action: WKNavigationAction, in view: WKWebView, to target: URL) -> Bool {
        guard action.navigationType == .other || action.navigationType == .linkActivated,
              action.sourceFrame.isMainFrame, (action.request.httpMethod ?? "GET") == "GET",
              Self.canReplayForRoute(action.request), Self.safeProxyURL(target),
              navigationState.programmaticPolicyNavigationID == nil, pendingAddressNavigation == nil,
              let committed = liveCommittedRequest, isLatestAttempt(committed),
              committedDocument?.epoch == navigationEpoch, let liveAddress = view.url,
              let origin = BrowserPreferences.origin(committed.url), BrowserPreferences.origin(liveAddress) == origin,
              var source = URLComponents(url: liveAddress, resolvingAgainstBaseURL: false),
              var destination = URLComponents(url: target, resolvingAgainstBaseURL: false),
              let fragment = destination.percentEncodedFragment, fragment != source.percentEncodedFragment else { return false }
        source.fragment = nil
        destination.fragment = nil
        return source == destination
    }

    /// Link / form / history / script / `.other` activations mint a distinct attempt.
    /// Confirmed HTTP redirects update the mapped identity in
    /// `didReceiveServerRedirectForProvisionalNavigation` instead.
    private static func continuesExistingMainFrameNavigation(
        _ action: WKNavigationAction
    ) -> Bool {
        switch action.navigationType {
        case .linkActivated, .formSubmitted, .backForward, .reload, .formResubmitted, .other:
            return false
        @unknown default:
            return false
        }
    }

    /// Unit tests cover the production classifier without synthesizing WKAction objects.
    public static func continuesExistingMainFrameNavigationTypeForTests(
        _ navigationType: WKNavigationType
    ) -> Bool {
        switch navigationType {
        case .linkActivated, .formSubmitted, .backForward, .reload, .formResubmitted, .other:
            return false
        @unknown default:
            return false
        }
    }

    public func webView(
        _ webView: WKWebView,
        didReceiveServerRedirectForProvisionalNavigation navigation: WKNavigation!
    ) {
        guard webView === loadedWebView, let navigation else { return }
        guard let redirected = webView.url else { return }
        if navigationState.confirmRedirect(navigation, url: redirected) {
            requestedURL = redirected
            refreshPendingAddressNavigation()
            failExpiredProvisionalNavigation(navigation)
        }
    }

    public func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard webView === loadedWebView, pendingProxyRequest == nil else { return }
        cancelJavaScriptDialog()
        if let navigation {
            guard let recorded = navigationState.bindNext(navigation) else { return }
            guard isLatestAttempt(recorded) else { return }
            attempt = recorded
            pendingNavigation = navigation
        }
        documentStatus = nil
        isLoading = true
        userScripts?.navigated()
        inspectionEnabled = false; webView.isInspectable = false
        navigationEpoch &+= 1
        structureTask?.cancel()
        refreshState()
    }

    public func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === loadedWebView, isCurrent(navigation) else { return }
        hasPageTranslation = false
        deliveredDocumentLoads.removeAll()
        documentLanguageOrigin = nil
        languageRedirects = 0
        clearPendingAddressNavigation()
        historyNavigation = nil
        provisionalNavigation = nil
        provisionalDeadline?.cancel()
        navigationState.clearRedirectConfirmation()
        if let navigation, let recorded = navigationState.recorded(for: navigation) {
            let scheme = recorded.url.scheme?.lowercased() ?? ""
            committedRequest = recorded
            committedDocumentView = webView
            committedDocument = (navigationEpoch, ObjectIdentifier(webView))
            if ["http", "https"].contains(scheme) {
                committedMainFrameURL = recorded.url
                url = recorded.url
                if attempt.recoveryOperationID != nil {
                    proxyRecoveryCommitted = true
                }
            }
            hostCoordinator?.mainFrameRouteCommitted(tab: self, url: recorded.url, sequence: recorded.allowSequence)
        }
        // 新文档不继承前页的结构或接口提示；当前页面的检查会重新生成提示。
        protectionNoticePresentation = nil
        fingerprintSignals = []
        startStructureChecks(webView)
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === loadedWebView else { return }
        guard isCurrent(navigation) else {
            retireNavigationIdentity(navigation)
            return
        }
        if preferences.cookieCleaner.enabled {
            preferences.cookieCleaner.cookiesDidChange(in: websiteDataStore.httpCookieStore)
        }
        clearPendingAddressNavigation()
        retireNavigationIdentity(navigation)
        retireUnboundAttempt(navigationID: attempt.navigationID)
        if deferredDocumentNavigationID == attempt.navigationID {
            invalidateDeferredDocumentLoad()
        }
        pendingNavigation = nil
        isLoading = false
        loadingErrorPresentation = nil
        loadingErrorAllowsProxyRetry = false
        lastMainFrameFailure = nil
        attempt.recoveryOperationID = nil
        attempt.failureID = nil
        // Finishing does not make a body/header-bearing request replay-safe.
        refreshState()
        // History can restore a start document whose DOM predates the current
        // language; a newly loaded document may also finish after a selection.
        // Reuse the owned-document guards with the latest runtime snapshot.
        refreshLocalizedPresentation()
        if restoresScrollOffset {
            let offset = savedScrollOffset
            let epoch = navigationEpoch
            // didFinish 时 UIKit 的 contentSize 可能尚未更新；在网页布局中恢复位置。
            Task { @MainActor [weak self, weak webView] in
                guard let self, let webView, webView === loadedWebView, epoch == navigationEpoch,
                      let expectedURL = url else { return }
                defer { if epoch == navigationEpoch { restoresScrollOffset = false } }
                let y = max(0, offset.y + webView.scrollView.adjustedContentInset.top)
                _ = try? await webView.callAsyncJavaScript(
                    "if (location.href === expectedURL) { window.scrollTo(0, y); }",
                    arguments: ["expectedURL": expectedURL.absoluteString, "y": y], in: nil, contentWorld: .defaultClient)
            }
        }
        onNavigation?(self)
        if let current = url, MarkdownDocument.accepts(current), preferences.site(for: current).markdownPreview == true {
            Task { @MainActor [weak self] in
                guard let self, let document = try? await MarkdownDocument.capture(self) else { return }
                self.onMarkdown?(document)
            }
        }
    }

    public func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        guard webView === loadedWebView, pendingProxyRequest == nil else { return }
        let nsError = error as NSError
        let recorded: MainFrameAttempt
        if let navigation {
            guard let match = navigationState.retire(navigation) else {
                // Unknown / retired callbacks cannot replace the current page or failure.
                return
            }
            guard isLatestAttempt(match) else {
                if navigation === pendingNavigation { pendingNavigation = nil }
                return
            }
            recorded = match
        } else if pendingNavigation == nil, isLoading {
            // A nil callback is only attributable when exactly one approved request
            // is outstanding. Suite order or the newest URL is not evidence of ownership.
            guard !navigationState.hasBoundAttempts, let unique = navigationState.uniqueCurrentUnbound else {
                noteUnidentifiedMainFrameFailure(nsError, for: nil)
                return
            }
            recorded = unique
        } else {
            guard isLoading else { return }
            noteUnidentifiedMainFrameFailure(nsError, for: nil)
            return
        }
        pendingNavigation = nil
        isLoading = false
        clearPendingAddressNavigation()
        invalidateDeferredDocumentLoad()
        retireUnboundAttempt(navigationID: recorded.navigationID)
        if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCancelled {
            loadingErrorAllowsProxyRetry = false
            // 取消时 WebKit 的地址可能仍是临时目标，不能把它拼到已提交请求上。
            refreshState(afterCancellation: true)
            updateMainFrameRouteTarget(nil)
            return
        }
        let method = recorded.method.uppercased()
        let failedURL = recorded.url
        let failureID = recorded.failureID
            ?? (lastMainFrameFailure?.navigationID == recorded.navigationID ? lastMainFrameFailure?.failureID : nil)
            ?? UUID()
        attempt.navigationID = recorded.navigationID
        attempt.url = failedURL
        attempt.method = method
        attempt.hasReplayableBody = recorded.hasReplayableBody
        attempt.failureID = failureID
        attempt.recoveryOperationID = recorded.recoveryOperationID
        let failure = BrowserMainFrameFailure(
            failureID: failureID,
            navigationID: recorded.navigationID,
            url: failedURL,
            method: method,
            hasReplayableBody: recorded.hasReplayableBody,
            recoveryOperationID: recorded.recoveryOperationID
        )
        lastMainFrameFailure = failure
        loadingErrorPresentation = .error(error)
        let scheme = failedURL.scheme?.lowercased() ?? ""
        loadingErrorAllowsProxyRetry = BrowserNavigationFailure.isRecoverableNetworkFailure(nsError)
            && ["http", "https"].contains(scheme)
            && (method == "GET" || method == "HEAD")
            && !recorded.hasReplayableBody
        updateMainFrameRouteTarget(nil)
        hostCoordinator?.mainFrameFailed(tab: self, failure: failure, error: nsError)
        refreshState()
    }

    /// A callback for a different in-flight navigation is not a proxy-retry ticket.
    private func noteUnidentifiedMainFrameFailure(_ error: NSError, for navigation: WKNavigation?) {
        // Late A must not clear B's pending identity, loading bit, or recovery eligibility.
        if let pendingNavigation, navigation == nil || navigation !== pendingNavigation, isLoading {
            return
        }
        defer { updateMainFrameRouteTarget(nil) }
        pendingNavigation = nil
        isLoading = false
        loadingErrorPresentation = .error(error)
        if lastMainFrameFailure?.navigationID == attempt.navigationID {
            refreshState()
            return
        }
        loadingErrorAllowsProxyRetry = false
        refreshState()
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
    }

    public func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                        decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        guard webView === loadedWebView, !isDisposed else { decisionHandler(.cancel); return }
        if navigationResponse.isForMainFrame, let response = navigationResponse.response as? HTTPURLResponse,
           let url = response.url {
            documentStatus = (url, response.statusCode)
        }
        if navigationResponse.isForMainFrame, !navigationResponse.canShowMIMEType,
           let url = navigationResponse.response.url {
            if webView !== protectedRealm { onDownload?(url) }
            decisionHandler(.cancel)
        } else { decisionHandler(.allow) }
    }

    public func webView(_ webView: WKWebView, contextMenuWillPresentForElement elementInfo: WKContextMenuElementInfo) {
        guard webView === loadedWebView, !isDisposed, isActive else { return }
        (webView as? BrowserContentWebView)?.addImageRecognitionToMenu()
    }

    public func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard webView === loadedWebView, !isDisposed, isActive,
              navigationAction.targetFrame == nil, let url = navigationAction.request.url else { return nil }
        guard !TrackingProtection.shared.blocksPopup(url, from: webView.url) else { return nil }
        if openExternalApp(url) { return nil }
        guard allowsNavigationFromLocationProtectedView(webView, to: url) else { return nil }
        var request = navigationAction.request
        let needsFormGesture = navigationAction.navigationType == .formSubmitted && !preferences.values.allowPopups
        guard navigationAction.navigationType == .linkActivated || preferences.values.allowPopups || needsFormGesture else { return nil }
        if needsFormGesture {
            guard navigationAction.sourceFrame.isMainFrame, request.httpMethod == "GET", Self.safeProxyURL(url),
                  !BrowserMainFrameFailure.requestHasUnsafeReplaySurface(request) else { return nil }
        }
        let decision = navigationDecision(url, method: request.httpMethod ?? "GET")
        guard decision.kind != .blocked else { lastPolicyIntervention = decision; return nil }
        if decision.kind == .sanitized {
            lastPolicyIntervention = decision
            guard ["GET", "HEAD"].contains((request.httpMethod ?? "GET").uppercased()),
                  !BrowserMainFrameFailure.requestHasUnsafeReplaySurface(request),
                  let cleaned = URL(string: decision.effectiveURL) else { return nil }
            request.url = cleaned
        }
        if needsFormGesture {
            // 只让原生标签接管安全的 GET。先拒绝 WebKit 的新窗口，核对期间页面变化则丢弃。
            let epoch = navigationEpoch
            Task { @MainActor [weak self, weak webView, request] in
                guard let webView, let confirmed = try? await webView.callAsyncJavaScript(
                    "return globalThis.__aegisTakeForm?.(href) === true;",
                    arguments: ["href": url.absoluteString], in: nil, contentWorld: .defaultClient
                ) as? Bool, confirmed, let self, self.loadedWebView === webView, !self.isDisposed,
                self.navigationEpoch == epoch, self.isActive else { return }
                _ = self.openNewWindow(configuration, request: request)
            }
            return nil
        }
        return openNewWindow(configuration, request: request)
    }

    private func openNewWindow(_ configuration: WKWebViewConfiguration, request: URLRequest) -> WKWebView? {
        switch onNewWindow?(configuration, request, activeHardenedSecurity) ?? .declined {
        case .opened(let child): return child
        case .declined:
            loadingErrorPresentation = .resource(LocalizedStringResource("无法在切换连接时保留这次提交，请返回后重新提交。", table: "UIExtras"))
            return nil
        }
    }

    private func allowsNavigationFromLocationProtectedView(_ webView: WKWebView, to url: URL) -> Bool {
        guard webView === protectedRealm else { return true }
        guard let host = Self.routingHost(of: url) else { return false }
        return host == boundHostName || hostCoordinator?.requiresLocationPrivacy(tab: self, host: host) == true
    }

    private func cancelJavaScriptDialog() {
        let pending = javaScriptDialog
        javaScriptDialog = nil
        pending?.cancel()
    }

    /// WebKit can report an empty/opaque origin. Never feed it to trapping
    /// URLComponents setters or infer its identity from the top-level document.
    static func securityOriginURL(scheme: String, host: String, port: Int) -> URL? {
        let scheme = scheme.lowercased(), host = host.lowercased()
        guard ["http", "https"].contains(scheme), !host.isEmpty, (0...65535).contains(port) else { return nil }
        let authorityHost: String
        if host.contains(":") {
            let literal = host.hasPrefix("[") && host.hasSuffix("]") ? String(host.dropFirst().dropLast()) : host
            let allowed = CharacterSet(charactersIn: "0123456789abcdef:.")
            guard literal.unicodeScalars.allSatisfy({ allowed.contains($0) }), IPv6Address(literal) != nil else { return nil }
            authorityHost = "[\(literal)]"
        } else {
            let allowed = CharacterSet.alphanumerics.union(.nonBaseCharacters).union(CharacterSet(charactersIn: "-._"))
            guard host.unicodeScalars.allSatisfy({ allowed.contains($0) }) else { return nil }
            let labels = (host.hasSuffix(".") ? String(host.dropLast()) : host).split(separator: ".", omittingEmptySubsequences: false)
            guard labels.allSatisfy({ !$0.isEmpty }) else { return nil }
            authorityHost = host
        }
        // A zero WKSecurityOrigin port denotes the scheme's default port.
        let suffix = port == 0 ? "" : ":\(port)"
        guard let parts = URLComponents(string: "\(scheme)://\(authorityHost)\(suffix)"),
              parts.user == nil, parts.password == nil, parts.path.isEmpty,
              parts.query == nil, parts.fragment == nil, let url = parts.url,
              BrowserPreferences.origin(url) != nil else { return nil }
        return url
    }

    private func presentJavaScriptDialog(_ view: WKWebView, frame: WKFrameInfo, message: String,
                                         kind: BrowserJavaScriptDialog.Kind,
                                         completion: @escaping (Bool, String?) -> Void) {
        guard view === loadedWebView, !isDisposed, isActive, javaScriptDialog == nil,
              UIApplication.shared.applicationState == .active, let window = view.window,
              window.windowScene?.activationState == .foregroundActive,
              var presenter = window.rootViewController else { completion(false, nil); return }
        let origin = frame.securityOrigin
        guard let url = Self.securityOriginURL(scheme: origin.protocol, host: origin.host, port: origin.port),
              let identity = BrowserPreferences.origin(url) else { completion(false, nil); return }
        while let presented = presenter.presentedViewController { presenter = presented }
        guard !(presenter is UIAlertController), !presenter.isBeingDismissed,
              presenter.viewIfLoaded?.window === window else { completion(false, nil); return }
        let dialogID = UUID()
        let dialog = BrowserJavaScriptDialog(id: dialogID, origin: identity, message: message, kind: kind,
                                             scene: window.windowScene) { [weak self] accepted, text in
            if self?.javaScriptDialog?.id == dialogID { self?.javaScriptDialog = nil }
            completion(accepted, text)
        }
        javaScriptDialog = dialog
        dialog.present(from: presenter)
    }

    public func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        presentJavaScriptDialog(webView, frame: frame, message: message, kind: .alert) { _, _ in completionHandler() }
    }

    public func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        presentJavaScriptDialog(webView, frame: frame, message: message, kind: .confirm) { accepted, _ in completionHandler(accepted) }
    }

    public func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                        defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                        completionHandler: @escaping @MainActor (String?) -> Void) {
        presentJavaScriptDialog(webView, frame: frame, message: prompt, kind: .prompt(defaultText)) { accepted, text in
            completionHandler(accepted ? (text ?? "") : nil)
        }
    }

    public func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                        initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                        decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        let frameOrigin = frame.securityOrigin
        guard webView === loadedWebView, !isDisposed, isActive, frame.isMainFrame,
              let originURL = Self.securityOriginURL(scheme: origin.protocol, host: origin.host, port: origin.port),
              let frameOriginURL = Self.securityOriginURL(scheme: frameOrigin.protocol, host: frameOrigin.host, port: frameOrigin.port),
              let identity = BrowserPreferences.origin(originURL),
              let url = frame.request.url, let requestIdentity = BrowserPreferences.origin(url),
              let current = self.url, let currentIdentity = BrowserPreferences.origin(current),
              requestIdentity == currentIdentity, identity == currentIdentity,
              BrowserPreferences.origin(frameOriginURL) == identity else { decisionHandler(.deny); return }
        let site = preferences.site(for: url)
        let blocked = (type != .microphone && site.camera == .deny) || (type != .camera && site.microphone == .deny)
        // “询问”交给系统与 WebKit，不授予静默或跨来源权限。
        decisionHandler(blocked ? .deny : .prompt)
    }

    public func applyDisplayPreferences() {
        loadedWebView?.pageZoom = preferences.site(for: requestedURL ?? url).zoom ?? preferences.values.zoom
    }

    /// BT 使用独立的直连传输，代理页、定位保护页和私密标签不能发起请求。
    public var permitsTorrentDownload: Bool {
        guard !isDisposed, !profile.isPrivate, selectedAccessHost == nil, proxyLandingParent == nil,
              protectedRealm == nil, pendingProxyRequest == nil, websiteDataStore.proxyConfigurations.isEmpty else { return false }
        for target in [url, requestedURL].compactMap({ $0 }) where ["https", "http"].contains(target.scheme ?? "") {
            guard hostCoordinator?.requiresProxy(tab: self, url: target) != true,
                  hostCoordinator?.isMainFrameRouteIndeterminate(tab: self, url: target) != true else { return false }
        }
        return true
    }

    /// 同一链接在策略回调和新窗口回调里会各到一次，一秒内只唤起一次。
    private func openExternalApp(_ url: URL) -> Bool {
        guard ExternalAppURL.isHandOff(url) else { return false }
        let key = url.absoluteString
        if lastExternalAppOpen?.url != key || Date().timeIntervalSince(lastExternalAppOpen?.at ?? .distantPast) >= 1 {
            lastExternalAppOpen = (key, Date())
            UIApplication.shared.open(url)
        }
        return true
    }

    private func navigationDecision(_ url: URL, method: String = "GET") -> BrowserNavigationPolicyDecision {
        BrowserNavigationPolicy.evaluate(url, httpMethod: method,
            sanitizeLinks: preferences.values.linkSanitization, checkPhishing: preferences.values.phishingProtection && !hasTemporaryPermission(url))
    }

    private func hasTemporaryPermission(_ url: URL) -> Bool {
        temporaryPermission.map { $0.url == url && $0.expires > Date() } ?? false
    }

    public func temporarilyRestoreSecurityResources() {
        guard let target = requestedURL ?? url, let origin = BrowserPreferences.origin(target) else { return }
        resourceException = (origin, Date().addingTimeInterval(600))
        scheduleExceptionExpiry()
        reload()
    }
    public func restoreSecurityResourceProtection() { resourceException = nil; reload() }
    public var securityResourcesTemporarilyAllowed: Bool {
        resourceException.map { $0.origin == (requestedURL ?? url).flatMap(BrowserPreferences.origin) && $0.expires > Date() } ?? false
    }

    public func continueProtectedPageOnce() {
        guard let incident = protectionIncident, ["http", "https"].contains(incident.url.scheme ?? ""),
              incident.url.user == nil, incident.url.password == nil else { return }
        temporaryPermission = (incident.url, Date().addingTimeInterval(600))
        scheduleExceptionExpiry()
        load(incident.url)
    }

    private func scheduleExceptionExpiry() {
        exceptionExpiryTask?.cancel()
        let next = [temporaryPermission?.expires, resourceException?.expires].compactMap { $0 }.min()
        guard let next else { return }
        exceptionExpiryTask = Task { @MainActor [weak self] in
            do { try await Task.sleep(for: .seconds(max(0, next.timeIntervalSinceNow))) } catch { return }
            self?.expireTemporaryPermissions()
        }
    }

    func expireTemporaryPermissions(now: Date = Date()) {
        if let exception = resourceException, exception.expires <= now {
            resourceException = nil
            if loadedWebView != nil, let current = requestedURL ?? url { configurePageProtection(for: current) }
        }
        if let permission = temporaryPermission, permission.expires <= now {
            temporaryPermission = nil
            if let view = loadedWebView, let current = view.url {
                let decision = navigationDecision(current)
                if decision.kind == .blocked { blockNavigation(decision) }
                else { startStructureChecks(view) }
            }
        }
        scheduleExceptionExpiry()
    }

    private func blockNavigation(_ decision: BrowserNavigationPolicyDecision) {
        guard let target = URL(string: decision.originalURL),
              ["http", "https"].contains(target.scheme ?? ""), target.user == nil, target.password == nil,
              !decision.reasonCodes.contains("unsafe_sanitization_method") else { return }
        showProtectionIncident(PageProtectionIncident(url: target, reasons: decision.reasonCodes,
            score: decision.phishingScore, fromPage: false))
    }

    private func showProtectionIncident(_ incident: PageProtectionIncident) {
        // SwiftUI 可能暂时持有旧视图；先替换其文档，再解除浏览器持有，避免只盖住仍在运行的页面。
        if !hasProxyBoundWebView { loadedWebView?.loadHTMLString("", baseURL: nil) }
        releaseWebView()
        requestedURL = incident.url; url = incident.url
        protectionIncident = incident
        titlePresentation = .resource("已阻止风险页面")
        loadingErrorAllowsProxyRetry = false
        lastMainFrameFailure = nil
        hostCoordinator?.pendingRecoveryInvalidated(tab: self)
    }

    private func configurePageProtection(for url: URL) {
        let controller = webView.configuration.userContentController
        for (category, list) in securityLists {
            controller.remove(list)
            let enabled = category == "mining" ? (preferences.values.miningProtection ?? true)
                : (preferences.values.fingerprintProtection ?? true)
            let excepted = resourceException.map { $0.origin == BrowserPreferences.origin(url) && $0.expires > Date() } ?? false
            if enabled && !excepted { controller.add(list) }
        }
        securityRulesReady = securityLists.count == 2
        // 只替换本模块自己的脚本；保留扩展及页面编辑状态观察器。
        let otherScripts = controller.userScripts.filter { $0 !== protectionUserScript && $0 !== environmentUserScript }
        controller.removeAllUserScripts()
        otherScripts.forEach(controller.addUserScript)
        let site = preferences.site(for: url)
        let city = profile.isPrivate ? nil : site.resolvedEnvironment
        let source = PageProtection.fingerprintScript(site: site, origin: BrowserPreferences.origin(url) ?? "",
            privateMode: profile.isPrivate, globalStrict: preferences.values.strictFingerprinting ?? false)
        let script = WKUserScript(source: source,
            injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page)
        protectionUserScript = script; controller.addUserScript(script)
        if let city, let origin = BrowserPreferences.origin(url) {
            let environment = WKUserScript(source: city.pageScript(origin: origin), injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page)
            environmentUserScript = environment
            controller.addUserScript(environment)
        } else {
            environmentUserScript = nil
        }
    }

    private func startStructureChecks(_ view: WKWebView) {
        structureTask?.cancel()
        guard let expected = view.url, ["http", "https"].contains(expected.scheme ?? "") else { return }
        let epoch = navigationEpoch
        structureTask = Task { @MainActor [weak self, weak view] in
            // 首次提交后立即检查，再观察一分钟；页面退出、导航或释放即取消。
            for _ in 0..<31 {
                guard await self?.inspectProtection(view, expected: expected, epoch: epoch) == true else { return }
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
            }
        }
    }

    private func inspectProtection(_ view: WKWebView?, expected: URL, epoch: UInt64) async -> Bool {
        guard let view, view === loadedWebView, epoch == navigationEpoch, !Task.isCancelled,
              let current = view.url, let origin = BrowserPreferences.origin(expected),
              BrowserPreferences.origin(current) == origin else { return false }
        if temporaryPermission?.url != current { temporaryPermission = nil }
        var notice: AegisLocalizedMessage?
        if preferences.values.phishingProtection,
           let raw = try? await view.callAsyncJavaScript(PageProtection.structureScript, arguments: [:], in: nil, contentWorld: .defaultClient) as? [String: Any],
           view === loadedWebView, epoch == navigationEpoch, !Task.isCancelled,
           let current = view.url, BrowserPreferences.origin(current) == origin,
           !hasTemporaryPermission(current),
           let assessment = PageProtection.assessment(raw, url: current) {
            // 同一文档的 pushState 可以改变路径；仍绑定当前来源和导航版本，并核对实际快照网址。
            if PageProtection.shouldUnload(assessment) {
                showProtectionIncident(PageProtectionIncident(url: current, reasons: assessment.reasons.map(\.code), score: assessment.score, fromPage: true))
                return false
            }
            if assessment.score >= 55 {
                notice = .resource("此页面有登录风险信号，请核对网址和提交目的地。")
            }
        }
        if let counts = try? await view.callAsyncJavaScript("return globalThis.__aegisProtectionCounts || {};", arguments: [:], in: nil, contentWorld: .page) as? [String: Int],
           view === loadedWebView, epoch == navigationEpoch, !Task.isCancelled {
            // 页面世界数据可伪造，只用于提示，不据此授权、封禁或调用原生操作。
            let observed = ["canvas", "webgl", "audio"].filter { (counts[$0] ?? 0) > 0 }
            if fingerprintSignals != observed { fingerprintSignals = observed }
            if (counts["worker"] ?? 0) > 0, (counts["wasm"] ?? 0) > 0 {
                notice = .resource("页面使用了 Worker 和 WASM；这些也是正常计算能力，尚不能据此判断挖矿。")
            }
        }
        guard view === loadedWebView, epoch == navigationEpoch, !Task.isCancelled else { return false }
        if protectionNotice != notice?.text { protectionNoticePresentation = notice }
        return true
    }

    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === loadedWebView else { return }
        hasPageTranslation = false
        navigationEpoch &+= 1
        let now = Date()
        recentTerminations = recentTerminations.filter { now.timeIntervalSince($0) < 60 } + [now]
        guard isActive else { releaseWebView(); return }
        guard websiteRoutePause == nil else { return }
        guard recentTerminations.count <= 1 else {
            loadTask?.cancel(); loadGeneration = UUID(); pendingNavigation = nil; isLoading = false
            loadingErrorPresentation = .resource("页面连续停止运行，已暂停自动重载。请手动重试或关闭此标签。")
            return
        }
        isLoading = true
        pendingNavigation = webView.reload()
    }

    private func isCurrent(_ navigation: WKNavigation?) -> Bool {
        navigationState.isCurrent(navigation, isLoading: isLoading)
    }

    private func isLatestAttempt(_ recorded: MainFrameAttempt) -> Bool { navigationState.isLatest(recorded) }

    private func updateTitle(_ title: String?, url: URL?) {
        if let title, !title.isEmpty { titlePresentation = .verbatim(title) }
        else if let host = url?.host { titlePresentation = .verbatim(host) }
        else { titlePresentation = .resource("新标签页") }
    }

    private var languageRevision = 0

    /// Presentation refresh never creates a resident WebView or navigates a page.
    func refreshLocalizedPresentation(snapshot: AegisLocalizationSnapshot = AegisLocalization.current) {
        objectWillChange.send()
        guard let view = loadedWebView else { return }
        guard view.url?.absoluteString == "aegis://start" else { return }
        languageRevision &+= 1
        let revision = languageRevision
        let epoch = navigationEpoch
        Task { @MainActor [weak self, weak view] in
            guard let self, let view,
                  let documentID = try? await view.callAsyncJavaScript(
                    FixtureSchemeHandler.documentIdentityScript,
                    arguments: ["expectedURL": "aegis://start"], in: nil, contentWorld: .defaultClient) as? String,
                  view === self.loadedWebView, view.url?.absoluteString == "aegis://start",
                  self.navigationEpoch == epoch, self.languageRevision == revision else { return }
            _ = try? await view.callAsyncJavaScript(FixtureSchemeHandler.refreshScript, arguments: [
                "expectedURL": "aegis://start", "documentID": documentID, "revision": revision,
                "labels": FixtureSchemeHandler.startPageText(snapshot: snapshot),
                "language": snapshot.family.rawValue,
            ], in: nil, contentWorld: .defaultClient)
        }
    }

    private func updateSameDocumentAddress(in view: WKWebView) {
        // WebKit can change the visible URL with the History API without a navigation
        // callback. Keep the original document and route authorization intact.
        guard view === loadedWebView, !isLoading, !view.isLoading, pendingAddressNavigation == nil,
              loadingErrorPresentation == nil, lastMainFrameFailure == nil, protectionIncident == nil,
              let committed = liveCommittedRequest, isLatestAttempt(committed),
              let address = view.url, address != url, Self.safeProxyURL(address),
              let origin = BrowserPreferences.origin(committed.url),
              BrowserPreferences.origin(address) == origin else { return }
        requestedURL = address
        committedRequest?.url = address
        url = address
        canGoBack = view.canGoBack
        canGoForward = view.canGoForward
        onSameDocumentAddressChange?(self)
    }

    private func refreshState(afterCancellation: Bool = false) {
        url = afterCancellation ? liveCommittedRequest?.url : webView.url
        updateTitle(webView.title, url: url)
        if !afterCancellation, !isLoading, loadingErrorPresentation == nil, let url {
            committedRequest?.url = url
        }
        if let failure = lastMainFrameFailure { requestedURL = failure.url }
        else if afterCancellation || url != nil { requestedURL = url }
        canGoBack = webView.canGoBack
        canGoForward = webView.canGoForward
    }
}

@MainActor
public final class BrowserSession: ObservableObject {
    private final class WeakSession { weak var value: BrowserSession?; init(_ value: BrowserSession) { self.value = value } }
    private static var sessions: [WeakSession] = []

    public static func openTabs() -> [BrowserTab] {
        // SwiftUI may retain a discarded window's session and ordinary snapshot.
        // Those tabs must no longer participate in live recovery or registry work.
        sessions.compactMap(\.value).filter { !$0.isWindowClosed }
            .flatMap { $0.standardTabs + $0.privateTabs }
    }

    public static func foregroundStandardTab(in window: UUID) -> BrowserTab? {
        sessions.compactMap(\.value).first {
            $0.standardProfileID == window && !$0.isWindowClosed && $0.windowInForeground && $0.profile == .standard
        }?.activeTab
    }
    @Published public private(set) var standardTabs: [BrowserTab] = []
    @Published public private(set) var privateTabs: [BrowserTab] = []
    /// Bumps when a private `WKWebsiteDataStore` is retired and waiting to be released.
    @Published public private(set) var retiredPrivateWebsiteDataStoreRevision: UInt64 = 0
    private var retiredPrivateWebsiteDataStores: [WKWebsiteDataStore] = []
    private var pendingPrivateTabClosures: [String: Int] = [:]
    private var endingPrivateSessions: [String: () -> Void] = [:]
    private var pendingTabDisposals: Set<UUID> = []
    private var ordinaryDisposalStores: [UUID: WKWebsiteDataStore] = [:]
    private var disposalWaiters: [(ids: Set<UUID>, finish: @MainActor () -> Void)] = []
    public private(set) var tabSelectionRevision: UInt64 = 0
    @Published public var activeTabID: UUID? {
        didSet {
            guard oldValue != activeTabID else { return }
            tabSelectionRevision &+= 1
            hostCoordinator?.foregroundNavigationChanged(tab: activeTab)
        }
    }
    @Published public var profile: BrowserProfile = .standard {
        didSet {
            if oldValue != profile {
                publishGeoSiteForeground()
                pageWatches.setForeground(windowInForeground && profile == .standard && !isWindowClosed, tabs: standardTabs)
            }
        }
    }
    @Published public private(set) var extensionStatus = "WebExtension 正在初始化"
    @Published public private(set) var bookmarkIsActive = false
    @Published private var sessionErrorPresentation: AegisLocalizedMessage?
    public private(set) var sessionError: String? {
        get { sessionErrorPresentation?.text }
        set { sessionErrorPresentation = newValue.map(AegisLocalizedMessage.verbatim) }
    }
    public private(set) var pendingAccessDownload: BrowserAccessDownload?
    private var presentedAccessDownloads: [UUID: BrowserAccessDownload] = [:]
    private var presentedAccessDownloadOrder: [UUID] = []
    public let downloadRequests = PassthroughSubject<BrowserDownloadEvent, Never>()
    public let markdownRequests = PassthroughSubject<MarkdownDocument, Never>()
    private var pendingDownloadEvents: [BrowserDownloadEvent] = []
    private var pendingMarkdownEvents: [MarkdownDocument] = []
    private var consumingDownloadEvent = false
    private var consumingMarkdownEvent = false

    public func consumePendingDownload(eventID: UUID? = nil) -> (url: URL, access: BrowserAccessDownload?)? {
        let index: Int
        if let eventID {
            guard let found = pendingDownloadEvents.firstIndex(where: { $0.id == eventID }) else { return nil }
            index = found
        } else { guard !pendingDownloadEvents.isEmpty else { return nil }; index = 0 }
        let latest = pendingDownloadEvents.last?.id
        let event = pendingDownloadEvents.remove(at: index)
        if latest == event.id {
            consumingDownloadEvent = true; pendingDownloadURL = nil; consumingDownloadEvent = false
        }
        if let access = event.access {
            presentedAccessDownloads[access.requestID] = access
            presentedAccessDownloadOrder.append(access.requestID)
            // Presentation receipts retain provenance, never authority. Execution
            // still verifies the live document and connection below.
            while presentedAccessDownloadOrder.count > 32 {
                presentedAccessDownloads.removeValue(forKey: presentedAccessDownloadOrder.removeFirst())
            }
        }
        return (event.url, event.access)
    }

    public func consumePendingMarkdown(documentID: UUID? = nil) -> MarkdownDocument? {
        let index: Int
        if let documentID {
            guard let found = pendingMarkdownEvents.firstIndex(where: { $0.id == documentID }) else { return nil }
            index = found
        } else { guard !pendingMarkdownEvents.isEmpty else { return nil }; index = 0 }
        let document = pendingMarkdownEvents.remove(at: index)
        if pendingMarkdown?.id == document.id {
            consumingMarkdownEvent = true; pendingMarkdown = nil; consumingMarkdownEvent = false
        }
        return document
    }

    public func releasePresentedAccessDownload(_ request: BrowserAccessDownload?) {
        if let request {
            presentedAccessDownloads.removeValue(forKey: request.requestID)
            presentedAccessDownloadOrder.removeAll { $0 == request.requestID }
        }
    }
    public func ownsAccessDownload(_ request: BrowserAccessDownload) -> Bool {
        guard !isWindowClosed, request.windowID == windowID, request.privateSessionID == privateSessionID,
              profile.isPrivate == request.privateMode,
              (pendingAccessDownload == request || presentedAccessDownloads[request.requestID] == request),
              let tab = activeTab, tab.id == request.tab, tab.instanceID == request.tabInstanceID,
              tab.navigationEpoch == request.navigationEpoch, !tab.isDisposed,
              tab.profile.isPrivate == request.privateMode, tab.accessSelectionID == request.selectionID,
              tab.selectedAccessHost == request.host else { return false }
        return BrowserAccessDownload.canonicalHost(of: tab.url) == request.host
    }
    @Published public var pendingDownloadURL: URL? {
        didSet {
            guard let url = pendingDownloadURL else {
                pendingAccessDownload = nil
                if !consumingDownloadEvent { pendingDownloadEvents.removeAll() }
                return
            }
            let event = BrowserDownloadEvent(url: url, access: pendingAccessDownload)
            pendingDownloadEvents.append(event)
            downloadRequests.send(event)
        }
    }
    @Published public var pendingMarkdown: MarkdownDocument? {
        didSet {
            guard let document = pendingMarkdown else {
                if !consumingMarkdownEvent { pendingMarkdownEvents.removeAll() }
                return
            }
            pendingMarkdownEvents.append(document)
            markdownRequests.send(document)
        }
    }
    @Published public private(set) var standardGroups: [BrowserTabGroup] = []
    @Published public private(set) var privateGroups: [BrowserTabGroup] = []
    @Published private var standardGroupID: UUID?
    @Published private var privateGroupID: UUID?
    private var standardActiveID: UUID?
    private var bookmarkChanges: AnyCancellable?
    private var memoryWarnings: AnyCancellable?
    private var evictionTask: Task<Void, Never>?
    public var residentTabCount: Int { (standardTabs + privateTabs).filter(\.isResident).count }
    public let windowID: UUID
    public let pageWatches: SavedPageWatches
    @Published public private(set) var isWindowClosed = false
    private let windowStore: BrowserWindowStore?

    public let standardProfileID = UUID()
    public let privateProfileID = UUID()
    public private(set) var privateSessionID = UUID()
    private var windowInForeground = false
    public weak var hostCoordinator: BrowserHostStoreCoordinating? {
        didSet {
            if oldValue !== hostCoordinator {
                oldValue?.setGeoSiteForeground(window: standardProfileID, eligible: false)
                publishGeoSiteForeground()
            }
            (standardTabs + privateTabs).forEach { $0.hostCoordinator = hostCoordinator }
        }
    }

    public func setWindowForeground(_ active: Bool) {
        guard windowInForeground != active else { return }
        windowInForeground = active
        pageWatches.setForeground(active && profile == .standard && !isWindowClosed, tabs: standardTabs)
        preferences.cookieCleaner.setForeground(active, window: windowID)
        publishGeoSiteForeground()
    }

    private func publishGeoSiteForeground() {
        hostCoordinator?.setGeoSiteForeground(window: standardProfileID,
            eligible: windowInForeground && !isWindowClosed && profile == .standard)
    }
    public let dataStore: BrowserDataStore
    public let workspaceStore: WorkspaceStore
    public let preferences: BrowserPreferences
    private var preferenceChanges: AnyCancellable?

    private let standardEnhancements: WebsiteEnhancementStore
    private var privateEnhancements = WebsiteEnhancementStore()
    public var enhancements: WebsiteEnhancementStore { profile.isPrivate ? privateEnhancements : standardEnhancements }

    private let standardRuntime: WebExtensionRuntime
    private let privateRuntime: WebExtensionRuntime

    public init(dataStore: BrowserDataStore = BrowserDataStore(), workspaceStore: WorkspaceStore = WorkspaceStore(),
                windowID: UUID = UUID(), windowStore: BrowserWindowStore? = nil,
                preferences: BrowserPreferences = BrowserPreferences(),
                enhancementStore: WebsiteEnhancementStore = .shared,
                hostCoordinator: BrowserHostStoreCoordinating? = nil) {
        self.dataStore = dataStore
        self.workspaceStore = workspaceStore
        self.windowID = windowID
        self.windowStore = windowStore
        self.pageWatches = preferences.makePageWatches(window: windowID)
        self.preferences = preferences
        self.hostCoordinator = hostCoordinator
        self.standardEnhancements = enhancementStore
        standardRuntime = WebExtensionRuntime(isPrivate: false)
        privateRuntime = WebExtensionRuntime(isPrivate: true)
        let snapshot = windowStore?.snapshot(windowID)
        let explicitLaunch = windowStore?.consumeApplicationLaunch(windowID) == true
        let restored = explicitLaunch || preferences.values.startup == .restore ? (snapshot?.tabs ?? (windowStore == nil ? workspaceStore.sessionURLs.map {
            SavedBrowserTab(id: UUID(), url: $0, groupID: nil)
        } : [])) : []
        standardGroups = preferences.values.startup == .restore ? snapshot?.groups ?? [] : []
        standardGroupID = preferences.values.startup == .restore ? snapshot?.selectedGroupID : nil
        if !standardGroups.contains(where: { $0.id == standardGroupID }) { standardGroupID = nil }
        if restored.isEmpty {
            let first = makeTab(profile: .standard)
            if preferences.values.startup == .homePage { first.prepareForRestore(url: preferences.homeURL) }
            standardTabs = [first]
            activeTabID = first.id
        } else {
            standardTabs = restored.map { value in
                let tab = makeTab(profile: .standard, id: value.id)
                tab.groupID = value.groupID
                tab.prepareForRestore(url: value.url, title: value.title, scrollOffset: value.scrollOffset)
                return tab
            }
            activeTabID = snapshot?.activeTabID ?? standardTabs.first?.id
        }
        if !displayedTabs.contains(where: { $0.id == activeTabID }) { activeTabID = displayedTabs.first?.id }
        standardActiveID = activeTabID
        updateActiveTab()
        bookmarkChanges = dataStore.$bookmarks.sink { [weak self] bookmarks in
            guard let self else { return }
            bookmarkIsActive = bookmarks.contains { $0.url == activeTab?.url?.absoluteString }
        }
        preferenceChanges = preferences.$values.dropFirst().sink { [weak self] next in
            if let self { (standardTabs + privateTabs).forEach { $0.applySiteLocationChanges(next) } }
            Task { @MainActor [weak self] in
                guard let self else { return }
                (standardTabs + privateTabs).forEach { $0.applyDisplayPreferences() }
            }
        }
        // 窗口会话由视图出现后首次保存，避免构造视图时发布共享存储变更。
        if windowStore == nil { persistSession() }
        memoryWarnings = NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)
            .sink { [weak self] _ in
                Task { @MainActor [weak self] in _ = await self?.releaseInactiveTabs(keeping: 1) }
            }
        Task { [weak self] in
            guard let self, !self.isWindowClosed else { return }
            await self.loadWebExtensions()
        }
        Self.sessions.removeAll { $0.value == nil }
        Self.sessions.append(WeakSession(self))
    }

    public var visibleTabs: [BrowserTab] {
        profile == .standard ? standardTabs : privateTabs
    }

    public var activeTab: BrowserTab? {
        displayedTabs.first { $0.id == activeTabID } ?? displayedTabs.first
    }

    public var groups: [BrowserTabGroup] { profile.isPrivate ? privateGroups : standardGroups }
    public var selectedGroupID: UUID? { profile.isPrivate ? privateGroupID : standardGroupID }
    public func refreshLocalizedPresentation() {
        refreshLocalizedPresentation(snapshot: AegisLocalization.current)
    }

    func refreshLocalizedPresentation(snapshot: AegisLocalizationSnapshot) {
        objectWillChange.send()
        // Rebuild command menus without disturbing the current first responder.
        UIMenuSystem.main.setNeedsRebuild()
        for tab in standardTabs + privateTabs { tab.refreshLocalizedPresentation(snapshot: snapshot) }
    }

    public var selectedGroupName: String { groups.first { $0.id == selectedGroupID }?.name ?? AegisLocalization.string("所有标签") }
    public var displayedTabs: [BrowserTab] {
        guard let selectedGroupID else { return visibleTabs }
        return visibleTabs.filter { $0.groupID == selectedGroupID }
    }

    public func selectGroup(_ id: UUID?) {
        guard id == nil || groups.contains(where: { $0.id == id }) else { return }
        if profile.isPrivate { privateGroupID = id } else { standardGroupID = id }
        if !displayedTabs.contains(where: { $0.id == activeTabID }) { activeTabID = displayedTabs.first?.id }
        refreshBookmarkState(); persistSession()
    }

    @discardableResult public func createGroup(name: String) throws -> UUID {
        let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw BrowserWindowError.invalidName }
        guard groups.count < 20 else { throw BrowserWindowError.capacity }
        let group = BrowserTabGroup(name: String(title.prefix(80)))
        if profile.isPrivate { privateGroups.append(group) } else { standardGroups.append(group) }
        selectGroup(group.id)
        _ = newTab()
        return group.id
    }

    public func renameGroup(_ id: UUID, to name: String) throws {
        let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw BrowserWindowError.invalidName }
        if profile.isPrivate {
            if let index = privateGroups.firstIndex(where: { $0.id == id }) { privateGroups[index].name = String(title.prefix(80)) }
        } else if let index = standardGroups.firstIndex(where: { $0.id == id }) { standardGroups[index].name = String(title.prefix(80)) }
        persistSession()
    }

    /// 取消分组保留全部标签，不连带关闭网页。
    public func removeGroup(_ id: UUID) {
        for tab in visibleTabs where tab.groupID == id { tab.groupID = nil }
        if profile.isPrivate { privateGroups.removeAll { $0.id == id } }
        else { standardGroups.removeAll { $0.id == id } }
        if selectedGroupID == id { selectGroup(nil) }
        persistSession()
    }

    public func moveTab(_ id: UUID, to groupID: UUID?) {
        guard groupID == nil || groups.contains(where: { $0.id == groupID }),
              let tab = visibleTabs.first(where: { $0.id == id }) else { return }
        tab.groupID = groupID
        if !displayedTabs.contains(where: { $0.id == activeTabID }) { activeTabID = displayedTabs.first?.id }
        objectWillChange.send(); refreshBookmarkState(); persistSession()
    }

    /// Ends this window's live bindings while retaining its ordinary snapshot.
    /// Call only for explicit closure or release of the root window owner.
    public func closeWindow() {
        guard !isWindowClosed else { return }
        persistSession()
        isWindowClosed = true
        pageWatches.setForeground(false, tabs: [])
        preferences.cookieCleaner.setForeground(false, window: windowID)
        publishGeoSiteForeground()
        presentedAccessDownloads.removeAll(); presentedAccessDownloadOrder.removeAll()
        pendingDownloadURL = nil; pendingMarkdown = nil
        disposeTabs(standardTabs + privateTabs, endingPrivateScopeID: privateSessionID.uuidString)
        // Do not switch profile: that would activate and reload a suspended
        // ordinary tab. A closed session is a restoration snapshot only.
        privateTabs = []; privateGroups = []; privateGroupID = nil
        privateSessionID = UUID()

        windowStore?.unregister(windowID)
    }

    public func discardPrivateSession() {
        let endingScope = privateSessionID.uuidString
        disposeTabs(privateTabs, endingPrivateScopeID: endingScope)
        privateTabs = []; privateGroups = []; privateGroupID = nil
        privateSessionID = UUID()
        if profile.isPrivate { switchProfile(to: .standard) }
    }

    /// Every terminal entry point shares the document-confirmed cleanup. A
    /// private scope also waits for tabs removed by earlier close calls.
    private func disposeTabs(_ requestedTabs: [BrowserTab], endingPrivateScopeID: String? = nil) {
        let tabs = requestedTabs.filter { !$0.isDisposed }
        let coordinator = hostCoordinator
        for tab in tabs where tab.profile.isPrivate {
            pendingPrivateTabClosures[tab.browsingScopeID, default: 0] += 1
        }
        if let scope = endingPrivateScopeID {
            endingPrivateSessions[scope] = { coordinator?.endPrivateSession(scopeID: scope) }
        }
        for tab in tabs {
            if !isWindowClosed && !tab.profile.isPrivate { pageWatches.remove(tab.id) }
            let store = tab.websiteDataStore
            pendingTabDisposals.insert(tab.instanceID)
            if !tab.profile.isPrivate { ordinaryDisposalStores[tab.instanceID] = store }
            tab.dispose { [self] in
                coordinator?.tabClosed(tab)
                if tab.profile.isPrivate {
                    retirePrivateWebsiteDataStore(store)
                    let scope = tab.browsingScopeID
                    pendingPrivateTabClosures[scope, default: 0] -= 1
                    finishPrivateSessionIfReady(scope)
                }
                pendingTabDisposals.remove(tab.instanceID)
                ordinaryDisposalStores[tab.instanceID] = nil
                finishDisposalWaiters()
            }
        }
        if let scope = endingPrivateScopeID { finishPrivateSessionIfReady(scope) }
    }

    private func finishDisposalWaiters() {
        let ready = disposalWaiters.filter { $0.ids.isDisjoint(with: pendingTabDisposals) }
        disposalWaiters.removeAll { $0.ids.isDisjoint(with: pendingTabDisposals) }
        ready.forEach { $0.finish() }
    }

    private func finishPrivateSessionIfReady(_ scope: String) {
        guard pendingPrivateTabClosures[scope, default: 0] == 0 else { return }
        pendingPrivateTabClosures[scope] = nil
        let finish = endingPrivateSessions.removeValue(forKey: scope)
        finish?()
    }

    /// Hands retired private data stores to the Access registry. Ordinary
    /// `WKWebsiteDataStore.default()` is never included.
    public func consumeRetiredPrivateWebsiteDataStores() -> [WKWebsiteDataStore] {
        let stores = retiredPrivateWebsiteDataStores
        retiredPrivateWebsiteDataStores = []
        return stores
    }

    private func retirePrivateWebsiteDataStore(_ dataStore: WKWebsiteDataStore) {
        retiredPrivateWebsiteDataStores.append(dataStore)
        retiredPrivateWebsiteDataStoreRevision &+= 1
    }

    public var activeProfileID: UUID {
        profile == .standard ? standardProfileID : privateProfileID
    }

    public var agentIsAvailable: Bool { activeTab != nil }

    public func switchProfile(to newProfile: BrowserProfile) {
        guard profile != newProfile else { return }
        if profile == .standard { standardActiveID = activeTabID }
        profile = newProfile
        if newProfile == .privateMode, privateTabs.isEmpty {
            privateTabs = [makeTab(profile: .privateMode)]
        }
        activeTabID = newProfile == .standard ? standardActiveID : displayedTabs.first?.id
        refreshBookmarkState()
        persistSession()
    }

    @discardableResult
    public func newTab() -> BrowserTab {
        let tab = makeTab(profile: profile)
        if preferences.values.newTabsUseHomepage { tab.prepareForRestore(url: preferences.homeURL) }
        tab.groupID = selectedGroupID
        if profile == .standard {
            standardTabs.append(tab)
        } else {
            privateTabs.append(tab)
        }
        activeTabID = tab.id
        refreshBookmarkState()
        persistSession()
        return tab
    }

    public func activate(_ tabID: UUID) {
        guard displayedTabs.contains(where: { $0.id == tabID }) else { return }
        activeTabID = tabID
        refreshBookmarkState()
        persistSession()
    }

    /// 撤销时只重新打开普通网页，不保留 WebView、私密记录、请求头或表单。
    public struct ClosedTab: Identifiable {
        public let id = UUID()
        fileprivate let saved: SavedBrowserTab
        fileprivate let index: Int
        fileprivate let replacement: UUID?
        fileprivate let group: UUID?
        public let next: UUID
    }

    public func closeFromToolbar(_ tab: BrowserTab) -> ClosedTab? {
        guard activeTab === tab, !isWindowClosed, !tab.isDisposed, !tab.hasPreviousPage,
              let index = visibleTabs.firstIndex(where: { $0 === tab }) else { return nil }
        let wasOnlyTab = visibleTabs.count == 1
        let group = selectedGroupID
        let request = tab.safeRouteReloadRequest
        let address = tab.addressBarURL
        let saved = SavedBrowserTab(id: tab.id, url: address, groupID: tab.groupID,
                                    title: tab.title, scrollOffset: tab.scrollOffset)
        close(tab.id)
        if displayedTabs.isEmpty { selectGroup(nil) }
        guard !profile.isPrivate, let next = activeTab?.id,
              address?.absoluteString == "aegis://start" ||
                (request?.httpMethod == "GET" && address != nil && request?.url == address) else { return nil }
        return ClosedTab(saved: saved, index: index, replacement: wasOnlyTab ? next : nil, group: group, next: next)
    }

    public func undoClose(_ closed: ClosedTab) {
        let saved = closed.saved
        guard !isWindowClosed, !profile.isPrivate, activeTab?.id == closed.next,
              saved.groupID == nil || groups.contains(where: { $0.id == saved.groupID }) else { return }
        let restored = makeTab(profile: .standard)
        restored.groupID = saved.groupID
        restored.prepareForRestore(url: saved.url, title: saved.title, scrollOffset: saved.scrollOffset)
        standardTabs.insert(restored, at: min(closed.index, standardTabs.count))
        if let replacement = closed.replacement, activeTab?.addressBarURL == nil || activeTab?.addressBarURL?.absoluteString == "aegis://start" {
            close(replacement)
        }
        if selectedGroupID != closed.group { selectGroup(closed.group) }
        activate(restored.id)
    }

    public func close(_ tabID: UUID) {
        let closingPrivate = profile == .privateMode
        let endingScope = privateSessionID.uuidString
        guard let tab = visibleTabs.first(where: { $0.id == tabID }) else { return }
        let index = displayedTabs.firstIndex { $0.id == tabID } ?? 0
        disposeTabs([tab], endingPrivateScopeID: closingPrivate && privateTabs.count == 1 ? endingScope : nil)
        if profile == .standard {
            standardTabs.removeAll { $0.id == tabID }
            if standardTabs.isEmpty { standardTabs = [makeTab(profile: .standard)] }
        } else {
            privateTabs.removeAll { $0.id == tabID }
            if privateTabs.isEmpty {
                privateEnhancements = WebsiteEnhancementStore()
                privateSessionID = UUID()
                privateTabs = [makeTab(profile: .privateMode)]
            }
        }
        if activeTabID == tabID {
            let remaining = displayedTabs
            activeTabID = remaining.isEmpty ? nil : remaining[min(index, remaining.count - 1)].id
        }
        refreshBookmarkState()
        persistSession()
    }

    /// 恢复时追加新标签，保留用户当前打开的页面。
    @discardableResult
    public func restoreWorkspace(_ workspace: SavedWorkspace) -> [UUID] {
        var created: [UUID] = []
        for url in workspace.urls.prefix(max(0, 50 - visibleTabs.count)) {
            let tab = makeTab(profile: profile)
            tab.groupID = selectedGroupID
            tab.prepareForRestore(url: url)
            if profile.isPrivate { privateTabs.append(tab) } else { standardTabs.append(tab) }
            created.append(tab.id)
        }
        if let id = created.last { activeTabID = id }
        refreshBookmarkState(); persistSession()
        return created
    }

    public func saveWorkspace(name: String, privateSaveConfirmed: Bool = false) throws -> SavedWorkspace {
        guard !profile.isPrivate || privateSaveConfirmed else { throw WorkspaceError.noPages }
        return try workspaceStore.save(name: name, urls: visibleTabs.compactMap { $0.requestedURL ?? $0.url })
    }

    public func clearWebsiteData(records: [WKWebsiteDataRecord]? = nil) async {
        guard !profile.isPrivate else { return }
        let sessions = Self.sessions.compactMap(\.value)
        // Capture before teardown/unbind and before the first await. Registry pruning,
        // profile changes and window closure cannot change this operation's store set.
        var stores = [WKWebsiteDataStore.default()]
        var closures: [(BrowserSession, Set<UUID>)] = []
        for session in sessions {
            stores += session.hostCoordinator?.ordinaryHostStores() ?? []
            stores += session.standardTabs.flatMap { [$0.originalWebsiteDataStore, $0.websiteDataStore] }
            stores += Array(session.ordinaryDisposalStores.values)
            // 单站清理只删除匹配的数据，保留各窗口的页面、表单和分组。
            guard records == nil else { continue }
            let ids = Set(session.standardTabs.map(\.instanceID)).union(session.ordinaryDisposalStores.keys)
            closures.append((session, ids))
            guard !session.isWindowClosed else { continue }
            session.disposeTabs(session.standardTabs)
            session.standardGroups = []; session.standardGroupID = nil
            session.standardTabs = [session.makeTab(profile: .standard)]
            session.standardActiveID = session.standardTabs.first?.id
            if !session.profile.isPrivate { session.activeTabID = session.standardActiveID }
            session.persistSession(); session.refreshBookmarkState()
        }
        var seen: Set<ObjectIdentifier> = []
        stores = stores.filter { seen.insert(ObjectIdentifier($0)).inserted }
        for (session, ids) in closures {
            await withCheckedContinuation { continuation in
                let waiting = ids.intersection(session.pendingTabDisposals)
                if waiting.isEmpty { continuation.resume() }
                else { session.disposalWaiters.append((waiting, { continuation.resume() })) }
            }
        }
        if let records {
            for store in stores {
                let hosted = await store.dataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes())
                let names = Set(records.map(\.displayName))
                let matching = hosted.filter { names.contains($0.displayName) }
                if !matching.isEmpty {
                    await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), for: matching)
                }
            }
        } else {
            for store in stores {
                await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
            }
        }
    }

    public func persistSession() {
        // The final close snapshot is immutable. A retained old window must not
        // overwrite a new session restoring the same window ID.
        guard !isWindowClosed else { return }
        do {
            if let windowStore {
                if profile == .standard { standardActiveID = activeTabID }
                let tabs = standardTabs.map { SavedBrowserTab(id: $0.id, url: $0.requestedURL ?? $0.url, groupID: $0.groupID,
                                                              title: $0.title, scrollOffset: $0.scrollOffset) }
                try windowStore.save(BrowserWindowSnapshot(id: windowID, name: windowStore.snapshot(windowID)?.name ?? "",
                    tabs: tabs, groups: standardGroups, selectedGroupID: standardGroupID, activeTabID: standardActiveID))
            } else { try workspaceStore.saveSession(urls: standardTabs.compactMap { $0.requestedURL ?? $0.url }) }
            sessionError = nil
        }
        catch { sessionError = AegisLocalization.additional("普通标签保存失败：\(error.localizedDescription)") }
    }

    public func navigate(address: String) {
        guard let tab = activeTab else { return }
        let input = address.trimmingCharacters(in: .whitespacesAndNewlines)
        if input.prefix(7).lowercased() == "magnet:" {
            guard input.utf8.count <= 16 * 1024, let url = URL(string: input) else { return }
            tab.loadFromAddressBar(url)
            return
        }
        guard let url = Self.normalizedURL(from: address, preferences: preferences.values) else {
            if preferences.values.availableSearchEngines.isEmpty {
                sessionErrorPresentation = .resource("尚未启用搜索引擎，请输入网址，或在浏览设置中恢复搜索引擎。")
            }
            return
        }
        tab.loadFromAddressBar(url)
    }

    public func toggleBookmark(privateSaveConfirmed: Bool = false) {
        guard !profile.isPrivate || privateSaveConfirmed,
              let tab = activeTab, let url = tab.url else { return }
        bookmarkIsActive = dataStore.toggleBookmark(
            title: tab.title,
            url: url,
            isPrivate: false // 私密页面只允许在上方明确确认后写入收藏。
        )
    }

    public static func normalizedURL(from input: String, preferences: BrowserPreferenceValues = BrowserPreferenceValues()) -> URL? {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return URL(string: "aegis://start") }
        if let url = URL(string: trimmed), let scheme = url.scheme {
            // Foundation 会把 example.com:8443 中的域名当成协议名。
            if scheme.contains("."), let web = URL(string: "https://\(trimmed)"),
               web.host?.lowercased() == scheme.lowercased(), web.user == nil, web.password == nil,
               let port = web.port, (1...65535).contains(port) {
                return web
            }
            return url
        }
        if trimmed.contains(".") && !trimmed.contains(" ") {
            return URL(string: "https://\(trimmed)")
        }
        return BrowserPreferences.searchURL(trimmed, values: preferences)
    }

    private func makeTab(profile: BrowserProfile, id: UUID = UUID(),
                         suppliedConfiguration: WKWebViewConfiguration? = nil,
                         originalStore: WKWebsiteDataStore? = nil) -> BrowserTab {
        let runtime = profile.isPrivate ? privateRuntime : standardRuntime
        let initialStore: WKWebsiteDataStore = profile.isPrivate ? .nonPersistent() : .default()
        let factory: (WKWebsiteDataStore) -> WKWebViewConfiguration = { [preferences] store in
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = store
            configuration.userContentController = WKUserContentController()
            configuration.preferences.javaScriptCanOpenWindowsAutomatically = preferences.values.allowPopups
            configuration.mediaTypesRequiringUserActionForPlayback = preferences.values.requireMediaGesture ? .all : []
            configuration.setURLSchemeHandler(FixtureSchemeHandler(), forURLScheme: "aegis")
            runtime.apply(to: configuration)
            return configuration
        }
        let configuration = suppliedConfiguration ?? factory(initialStore)
        if suppliedConfiguration != nil {
            // Preserve WebKit's process pool/opener configuration; isolate our tab-local hooks.
            configuration.userContentController = WKUserContentController()
        }

        #if DEBUG
        let rules = ProcessInfo.processInfo.arguments.contains("--ui-testing-security") ? SecurityRuleStore(fixtureRules: true) : .shared
        #else
        let rules = SecurityRuleStore.shared
        #endif
        let tab = BrowserTab(id: id, profile: profile, configuration: configuration, preferences: preferences, securityRuleStore: rules,
                             enhancementStore: profile.isPrivate ? privateEnhancements : standardEnhancements,
                             originalWebsiteDataStore: originalStore)
        tab.configurationFactory = factory
        tab.hostCoordinator = hostCoordinator
        tab.browsingScopeID = profile.isPrivate ? privateSessionID.uuidString : "ordinary"
        tab.onNavigation = { [weak self] tab in
            guard let self, let url = tab.url else { return }
            if url.absoluteString != "aegis://start", preferences.values.saveHistory {
                self.dataStore.record(title: tab.title, url: url, isPrivate: tab.profile.isPrivate)
            }
            if self.activeTabID == tab.id { self.refreshBookmarkState() }
            if !tab.profile.isPrivate { self.persistSession() }
        }
        tab.onSameDocumentAddressChange = { [weak self] tab in
            guard let self, self.activeTab === tab else { return }
            self.refreshBookmarkState(for: tab.url)
        }
        tab.onMarkdown = { [weak self, weak tab] document in
            guard let self, let tab, self.activeTabID == tab.id else { return }
            self.pendingMarkdown = document
        }
        tab.onNewWindow = { [weak self, weak tab] configuration, request, hardened in
            guard let self, let tab, !self.isWindowClosed, self.profile == profile, self.activeTab === tab,
                  let url = request.url, configuration.websiteDataStore === tab.websiteDataStore else { return .declined }
            if ["GET", "HEAD"].contains((request.httpMethod ?? "GET").uppercased()),
               !BrowserMainFrameFailure.requestHasUnsafeReplaySurface(request) {
                // Safe requests use normal destination policy, store selection and
                // proxy preparation. Returning nil prevents WebKit's original load.
                let child = self.makeTab(profile: profile)
                child.inheritedHardenedSecurity = hardened
                child.groupID = self.selectedGroupID
                if profile.isPrivate { self.privateTabs.append(child) } else { self.standardTabs.append(child) }
                self.activeTabID = child.id
                self.refreshBookmarkState(); self.persistSession()
                child.load(request)
                return .opened(nil)
            }
            // WebKit must deliver an unsafe request itself, in the existing store.
            // Optional first-visit preparation is not a requirement to change route.
            let needsProtectedPreparation = self.hostCoordinator?.requiresProxy(tab: tab, url: url) == true
                && self.hostCoordinator?.requiresProxyPreparation(tab: tab, url: url) == true
            guard !needsProtectedPreparation,
                  self.hostCoordinator?.isMainFrameRouteIndeterminate(tab: tab, url: url) != true,
                  !(self.hostCoordinator?.wouldSwitchStore(tab: tab, url: url) ?? false) else { return .declined }
            let child = self.makeTab(profile: profile, suppliedConfiguration: configuration,
                                     originalStore: tab.originalWebsiteDataStore)
            child.inheritedHardenedSecurity = hardened
            child.boundHostName = tab.boundHostName
            guard self.hostCoordinator?.isMainFrameRouteIndeterminate(tab: child, url: url) != true else {
                self.disposeTabs([child])
                return .declined
            }
            let routed = self.hostCoordinator?.dataStoreForMainFrame(tab: child, url: url)
            guard (routed ?? child.originalWebsiteDataStore) === configuration.websiteDataStore,
                  self.hostCoordinator?.requiresProxy(tab: child, url: url) != true || routed != nil,
                  child.prepareNewWindow(request, from: tab) else {
                self.disposeTabs([child])
                return .declined
            }
            let view = child.webView
            child.groupID = self.selectedGroupID
            if profile.isPrivate { self.privateTabs.append(child) } else { self.standardTabs.append(child) }
            self.activeTabID = child.id
            self.refreshBookmarkState(); self.persistSession()
            return .opened(view)
        }
        tab.onDownload = { [weak self, weak tab] url in
            guard let self, let tab, self.profile == profile else { return }
            let pageHost = BrowserAccessDownload.canonicalHost(of: tab.url)
            let targetHost = BrowserAccessDownload.canonicalHost(of: url)
            self.pendingAccessDownload = nil
            if let host = tab.selectedAccessHost,
               (pageHost == nil || pageHost == host), (targetHost == nil || targetHost == host) {
                self.pendingAccessDownload = BrowserAccessDownload(selectionID: tab.accessSelectionID, windowID: self.windowID,
                    privateSessionID: self.privateSessionID, tabInstanceID: tab.instanceID, navigationEpoch: tab.navigationEpoch, tab: tab.id,
                    privateMode: profile.isPrivate, target: url, host: host)
            }
            self.pendingDownloadURL = url
        }
        return tab
    }

    private func refreshBookmarkState() {
        updateActiveTab()
        refreshBookmarkState(for: activeTab?.url)
    }

    private func refreshBookmarkState(for url: URL?) {
        guard let url else {
            bookmarkIsActive = false
            return
        }
        bookmarkIsActive = dataStore.bookmarks.contains { $0.url == url.absoluteString }
    }

    private func updateActiveTab() {
        guard !isWindowClosed else { return }
        let activeID = activeTab?.id
        for tab in standardTabs + privateTabs { tab.setActive(tab.id == activeID) }
        evictionTask?.cancel()
        evictionTask = Task { @MainActor [weak self] in _ = await self?.releaseInactiveTabs(keeping: 4) }
    }

    /// 只卸载可安全重新加载的普通页面；表单、媒体及含框架的页面保留。
    @discardableResult
    public func releaseInactiveTabs(keeping limit: Int = 1) async -> Int {
        var released = 0
        for tab in standardTabs.sorted(by: { $0.lastActivatedAt < $1.lastActivatedAt }) {
            guard !Task.isCancelled, residentTabCount > max(1, limit) else { break }
            if await tab.suspendIfSafe() { released += 1 }
        }
        return released
    }

    public func protectAssistantTabs(_ ids: Set<UUID>) {
        for tab in standardTabs + privateTabs { tab.assistantPinned = ids.contains(tab.id) }
    }

    private func loadWebExtensions() async {
        // SharedWebExtension 的 manifest 与脚本作为 App 资源复制到 bundle 根目录；
        // Safari companion 同样从这一源码目录构建，避免复制后漂移。
        let resources = Bundle.main.bundleURL
        do {
            try await standardRuntime.loadSharedResources(from: resources)
            guard !isWindowClosed else { return }
            try await privateRuntime.loadSharedResources(from: resources)
            guard !isWindowClosed else { return }
            extensionStatus = standardRuntime.status
        } catch {
            guard !isWindowClosed else { return }
            extensionStatus = "WebExtension 不可用：\(error.localizedDescription)"
        }
    }
}
