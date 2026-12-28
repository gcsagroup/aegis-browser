import AccessKit
import AgentKit
import BrowserKit
import SwiftUI
import UserNotifications

#if DEBUG && targetEnvironment(simulator)
private actor UITestNetworkRegionSequence {
    private var remaining: [String]

    init(_ value: String?) {
        remaining = value.map { $0.components(separatedBy: ",") } ?? []
    }

    func next() async throws -> AccessNetworkRegionLookup.Detection {
        guard !remaining.isEmpty else { throw AccessNetworkRegionLookup.Failure.unavailable }
        let value = remaining.removeFirst().trimmingCharacters(in: .whitespacesAndNewlines)
        let detection: AccessNetworkRegionLookup.Detection
        if let region = AccessGeoSiteCache.Region(rawValue: value) {
            detection = .init(region: region)
        } else {
            // Country fixtures exercise the production parser; no network is involved.
            let body = Data("{\"code\":0,\"data\":{\"ok\":true,\"location\":{\"normalized_country_code\":\"\(value)\"}}}".utf8)
            detection = try AccessNetworkRegionLookup.detection(in: body)
        }
        // Give the UI test a deterministic opportunity to observe the checking state.
        try await Task.sleep(for: .milliseconds(3800))
        return detection
    }
}
#endif

final class AegisAppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        notification.request.identifier.hasPrefix("page-watch-") ? [.banner, .list] : []
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        _ = AccessDiagnosticArchive.hasPendingCleanup
        // 即使本次启动不打开代理，也异步清理旧版本日志中的目标地址。
        _ = AccessDiagnosticLog.shared
        AegisFirebase.shared.start()
        if UNUserNotificationCenter.current().delegate == nil {
            UNUserNotificationCenter.current().delegate = self
        }
        return true
    }

    override func buildMenu(with builder: any UIMenuBuilder) {
        super.buildMenu(with: builder)
        BrowserWindowCloseCommand.replaceCloseMenu(in: builder)
    }

    func application(_ application: UIApplication, didDiscardSceneSessions sceneSessions: Set<UISceneSession>) {
        AegisWindowLifetime.discardScenes(Set(sceneSessions.map(\.persistentIdentifier)))
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        guard identifier == "com.gcsa.aegis.ios.downloads.v1" else { completionHandler(); return }
        DownloadManager.backgroundCompletion = completionHandler
    }
}

@main
struct AegisApp: App {
    @UIApplicationDelegateAdaptor(AegisAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var windows: BrowserWindowStore
    private let dataStore: BrowserDataStore
    private let workspaceStore: WorkspaceStore
    @StateObject private var language: AppLanguageSettings
    @StateObject private var settings: BrowserSettings
    @StateObject private var downloads: DownloadManager
    @StateObject private var torrents: TorrentDownloads
    @StateObject private var assistantTasks: AssistantTaskStore
    // The account-backend adapter is retained for future integration, not enabled in this product.
    @StateObject private var accountSession = AccessAccountSession(client: nil)
    @StateObject private var subscriptionUsage: AccessSubscriptionUsageSession
    @StateObject private var readingLibrary: ReadingLibrary
    @StateObject private var accessSiteProxyRegistry: AccessSiteProxyStoreRegistry
    @StateObject private var hostStores: AccessHostStoreCoordinator

    init() {
#if DEBUG
        let isTest = ProcessInfo.processInfo.arguments.contains("--ui-testing")
#else
        let isTest = false
#endif
        // UI 验收数据与用户配置、下载目录分开。
        let defaults = isTest ? UserDefaults(suiteName: "com.gcsa.aegis.ios.ui-tests")! : .standard
        if isTest && !ProcessInfo.processInfo.arguments.contains("--ui-testing-preferences-keep") { defaults.removePersistentDomain(forName: "com.gcsa.aegis.ios.ui-tests") }
        if isTest && ProcessInfo.processInfo.arguments.contains("--ui-testing-dark") { defaults.set("dark", forKey: "browser.appearance") }
        _language = StateObject(wrappedValue: AppLanguageSettings())
        let store: BrowserDataStore
#if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if let persistenceStore = Self.persistentUITestStore(arguments: arguments) {
            store = persistenceStore
        } else if arguments.contains("--ui-testing") {
            store = BrowserDataStore(persistenceURL: nil, initialBookmarks: Self.uiTestBookmarks)
        } else {
            store = BrowserDataStore()
        }
#else
        store = BrowserDataStore()
#endif
        _settings = StateObject(wrappedValue: BrowserSettings(defaults: defaults))
        let downloadDirectory = isTest ? FileManager.default.temporaryDirectory.appendingPathComponent("ui-downloads-" + UUID().uuidString) : nil
#if DEBUG
        if isTest, arguments.contains("--ui-testing-damaged-records"), let downloadDirectory {
            try? FileManager.default.createDirectory(at: downloadDirectory, withIntermediateDirectories: true)
            try? Data("合成损坏记录".utf8).write(to: downloadDirectory.appendingPathComponent("downloads.json"))
        }
#endif
        _torrents = StateObject(wrappedValue: TorrentDownloads(
            directory: downloadDirectory?.appendingPathExtension("bt"), defaults: defaults))
        _downloads = StateObject(wrappedValue: DownloadManager(directory: downloadDirectory,
            background: !isTest || ProcessInfo.processInfo.arguments.contains("--ui-testing-background-download"), defaults: defaults))
        let historyURL = isTest ? FileManager.default.temporaryDirectory.appendingPathComponent("ui-assistant-tasks.aes") : AssistantTaskStore.defaultURL
        if isTest && !ProcessInfo.processInfo.arguments.contains("--ui-testing-assistant-history-keep") {
            try? FileManager.default.removeItem(at: historyURL)
        }
        _assistantTasks = StateObject(wrappedValue: AssistantTaskStore(url: historyURL,
            keyAccount: isTest ? "assistant-tasks-ui-v1" : "assistant-tasks-v1"))
        let readingURL = isTest ? FileManager.default.temporaryDirectory.appendingPathComponent("ui-reading-library-v1.aes") : ReadingLibrary.defaultURL
        if isTest && !ProcessInfo.processInfo.arguments.contains("--ui-testing-reading-keep") {
            try? FileManager.default.removeItem(at: readingURL)
            try? FileManager.default.removeItem(at: readingURL.appendingPathExtension("links"))
        }
        _readingLibrary = StateObject(wrappedValue: ReadingLibrary(url: readingURL,
            keyAccount: isTest ? "reading-library-ui-v1" : "reading-library-v1"))
        dataStore = store
        var workspaceURL: URL? = isTest ? nil : WorkspaceStore.defaultURL
#if DEBUG
        if isTest, arguments.contains("--ui-testing-damaged-records") {
            workspaceURL = FileManager.default.temporaryDirectory.appendingPathComponent("ui-workspaces-" + UUID().uuidString + ".json")
            try? Data("合成损坏记录".utf8).write(to: workspaceURL!)
        }
#endif
        let workspaceStore = WorkspaceStore(persistenceURL: workspaceURL)
        self.workspaceStore = workspaceStore
        let windowsURL = isTest ? FileManager.default.temporaryDirectory.appendingPathComponent("ui-browser-windows.json") : BrowserWindowStore.defaultURL
        if isTest && !ProcessInfo.processInfo.arguments.contains("--ui-testing-windows-keep") {
            try? FileManager.default.removeItem(at: windowsURL)
        }
        _windows = StateObject(wrappedValue: BrowserWindowStore(persistenceURL: windowsURL, legacyURLs: workspaceStore.sessionURLs))
        let registry = AccessSiteProxyStoreRegistry()
        let alphaNodes = AccessAlphaNodeCatalogue.shared
        let subscription = AccessSubscriptionUsageSession.product(usesAlphaNodes: alphaNodes.isConfigured,
                                                                  alphaRoutes: alphaNodes.routes)
        _subscriptionUsage = StateObject(wrappedValue: subscription)
        let hostRegistry = AccessHostDataStoreRegistry()
        weak var retirementOwner: AccessHostStoreCoordinator?
        let publisher = AccessThreeXUIWebEntry.makePublisher(for: subscription, alphaNodes: alphaNodes) { identity, finish in
            if let retirementOwner {
                retirementOwner.retireManagedDocuments(identity: identity, finish: finish)
            } else {
                _ = hostRegistry.retireListener(identity: identity, finish: finish)
            }
        }
        let channel = AccessProductChannel.resolve()
        let alphaAcceleration = alphaNodes.enablesWebsiteAcceleration || alphaNodes.isReadyAlpha
        // Enforce saved service routes even while a protected catalogue awaits its device grant.
        let betaAcceleration = alphaNodes.isBetaCatalogue
        let regionalAcceleration = channel == .dev || (channel == .alpha && alphaAcceleration) || betaAcceleration
        let geoSiteCache = regionalAcceleration ? Self.makeGeoSiteCache(isUITest: isTest) : nil
#if DEBUG && targetEnvironment(simulator)
        let isHostedTest = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
#else
        let isHostedTest = false
#endif
        let refreshGeoSite = regionalAcceleration && !isTest && !isHostedTest
        let hostStores = AccessHostStoreCoordinator(
            publisher: publisher,
            channel: channel,
            alphaWebsiteAcceleration: alphaAcceleration,
            privateBetaWebsiteAcceleration: betaAcceleration,
            locationPreferences: defaults,
            geoSiteCache: geoSiteCache,
            geoSiteTransport: refreshGeoSite ? AccessGeoSiteUpdateTransport() : nil,
            geoSiteRemoteSource: refreshGeoSite ? AccessGeoSiteRemoteSource.configured() : nil,
            networkRegion: geoSiteCache.map { _ in
#if DEBUG
                if isTest {
#if targetEnvironment(simulator)
                    let sequence = UITestNetworkRegionSequence(
                        ProcessInfo.processInfo.environment["AEGIS_UI_TEST_REGION_SEQUENCE"]
                    )
                    let resolver = AccessNetworkRegionResolver(lookup: {
                        try await sequence.next()
                    }, monitorNetwork: false)
#else
                    let resolver = AccessNetworkRegionResolver(lookup: {
                        throw AccessNetworkRegionLookup.Failure.unavailable
                    }, monitorNetwork: false)
#endif
                    resolver.networkChanged(connected: true)
                    return resolver
                }
#endif
                return AccessNetworkRegionResolver(lookup: { try await AccessNetworkRegionLookup.resolve(channel: channel) })
            },
            registry: hostRegistry
        )
        retirementOwner = hostStores
        registry.hostRouting = hostStores
        hostStores.startForegroundSweep()
        _accessSiteProxyRegistry = StateObject(wrappedValue: registry)
        _hostStores = StateObject(wrappedValue: hostStores)
    }

    private static func makeGeoSiteCache(isUITest: Bool) -> AccessGeoSiteCache? {
#if DEBUG
        if isUITest {
            let arguments = ProcessInfo.processInfo.arguments
            if arguments.contains("--ui-testing-overseas-fixture") {
                return (try? AccessGeoSiteStorage.overseasUITest(keep: true)).map { AccessGeoSiteCache(storage: $0) }
            }
#if targetEnvironment(simulator)
            if arguments.contains("--ui-testing-geosite-consent-fixture") {
                guard let storage = try? AccessGeoSiteStorage.consentUITest(keep: true) else { return nil }
                return AccessGeoSiteCache(storage: storage)
            }
#endif
            guard let storage = try? AccessGeoSiteStorage.uiTest(keep: arguments.contains("--ui-testing-geosite-cache-keep"))
            else { return nil }
            return AccessGeoSiteCache(storage: storage, useProductBaseline: true)
        }
#endif
        return AccessGeoSiteCache(storage: .product(), useProductBaseline: true)
    }

    var body: some Scene {
        WindowGroup(id: "browser", for: UUID.self) { $windowID in
#if DEBUG && targetEnvironment(simulator)
            if let configuration = MobileDevToolsView.Configuration.current {
                MobileDevToolsView(configuration: configuration)
            } else {
                browserWindow(id: windowID)
            }
#else
            browserWindow(id: windowID)
#endif
        } defaultValue: {
            windows.defaultWindowID()
        }
        .commands { BrowserKeyboardCommands(language: language) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { language.refresh(); AegisFirebase.shared.refreshOnForeground() }
            if phase == .background {
                hostStores.releaseIdleResources()
                Task { try? await AccessDiagnosticLog.shared.flush() }
            }
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            subscriptionUsage.setActive(phase == .active)
            // 应用级场景状态，避免一个 iPad 窗口退到后台就中断其他前台窗口。
            if phase != .inactive { torrents.setForeground(phase == .active) }
            if phase == .active { hostStores.checkpointGeoSiteClock() }
        }
    }

    private func browserWindow(id: UUID) -> some View {
        AegisWindowView(id: id, dataStore: dataStore, workspaces: workspaceStore, windows: windows,
                        preferences: settings.browserPreferences, hostStores: hostStores)
            .environmentObject(language)
            .environment(\.locale, language.snapshot.locale)
            .environment(\.calendar, Calendar.autoupdatingCurrent)
            .environment(\.timeZone, TimeZone.autoupdatingCurrent)
            .onReceive(NotificationCenter.default.publisher(for: NSLocale.currentLocaleDidChangeNotification)) { _ in language.refresh() }
            .environmentObject(windows)
            .environmentObject(settings)
            .environmentObject(downloads)
            .environmentObject(torrents)
            .environmentObject(assistantTasks)
            .environmentObject(readingLibrary)
            .environmentObject(accountSession)
            .environmentObject(subscriptionUsage)
            .environmentObject(accessSiteProxyRegistry)
            .environmentObject(hostStores)
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in
                hostStores.releaseIdleResources()
            }
            .preferredColorScheme(settings.colorScheme)
            .tint(Color.browserAccent)
    }

#if DEBUG
    private static let uiTestBookmarks: [BrowserBookmark] = [
        BrowserBookmark(
            id: UUID(uuidString: "00000000-0000-4000-8000-000000000003")!,
            title: "Z",
            url: "https://z.example?utm_source=feed",
            createdAt: Date(timeIntervalSince1970: 300)
        ),
        BrowserBookmark(
            id: UUID(uuidString: "00000000-0000-4000-8000-000000000002")!,
            title: "重复项",
            url: "https://EXAMPLE.com/item?utm_source=feed&keep=1",
            createdAt: Date(timeIntervalSince1970: 200)
        ),
        BrowserBookmark(
            id: UUID(uuidString: "00000000-0000-4000-8000-000000000001")!,
            title: "保留项",
            url: "https://example.com/item?keep=1",
            createdAt: Date(timeIntervalSince1970: 100)
        ),
        BrowserBookmark(
            id: UUID(uuidString: "00000000-0000-4000-8000-000000000004")!,
            title: "A",
            url: "https://a.example?fbclid=tracking",
            createdAt: Date(timeIntervalSince1970: 400)
        ),
    ]

    private static func persistentUITestStore(arguments: [String]) -> BrowserDataStore? {
        guard arguments.contains("--ui-testing-persistence") else { return nil }
        let persistenceURL = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        )[0].appendingPathComponent("ui-test-browser-data-v1.json")
        if arguments.contains("--ui-testing-persistence-reset") {
            try? FileManager.default.removeItem(at: persistenceURL)
            try? FileManager.default.removeItem(at: URL(
                fileURLWithPath: persistenceURL.path + ".bookmark-undo-journal-v1.json"
            ))
            BrowserDataStore.resetBookmarkSecurityStateForTesting(
                persistenceURL: persistenceURL
            )
        }
        return BrowserDataStore(
            persistenceURL: persistenceURL,
            initialBookmarks: uiTestBookmarks
        )
    }
#endif
}

/// 浏览会话的生命周期跟随窗口，公共资料与下载仍由 App 持有。
private struct AegisWindowView: View {
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var language: AppLanguageSettings
    @EnvironmentObject private var accessRegistry: AccessSiteProxyStoreRegistry
    @StateObject private var browser: BrowserSession
    @StateObject private var lifetime = AegisWindowLifetime()
    @ObservedObject var windows: BrowserWindowStore
    init(id: UUID, dataStore: BrowserDataStore, workspaces: WorkspaceStore, windows: BrowserWindowStore,
         preferences: BrowserPreferences, hostStores: AccessHostStoreCoordinator) {
        self.windows = windows
        _browser = StateObject(wrappedValue: BrowserSession(dataStore: dataStore, workspaceStore: workspaces,
            windowID: id, windowStore: windows, preferences: preferences, hostCoordinator: hostStores))
    }
    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        AegisRootView()
            .environmentObject(browser)
            .onChange(of: language.revision) { _, _ in browser.refreshLocalizedPresentation() }
            .background(WindowSceneAttachment(lifetime: lifetime))
            .onAppear {
                guard !browser.isWindowClosed else { return }
                lifetime.browser = browser
                lifetime.accessRegistry = accessRegistry
                windows.register(browser.windowID)
                browser.setWindowForeground(scenePhase == .active)
                browser.persistSession()
            }
            .onChange(of: browser.retiredPrivateWebsiteDataStoreRevision) { _, _ in
                accessRegistry.release(browser.consumeRetiredPrivateWebsiteDataStores())
            }
            .onChange(of: scenePhase) { _, phase in
                browser.setWindowForeground(phase == .active)
            }
            .onDisappear {
                browser.setWindowForeground(false)
                browser.persistSession()
            }
    }
}

/// A root WindowGroup state owner survives temporary view disappearance. Its
/// release closes live bindings even when no explicit in-app close was used.
@MainActor
final class AegisWindowLifetime: ObservableObject {
    var browser: BrowserSession?
    var accessRegistry: AccessSiteProxyStoreRegistry?

    private final class WeakOwner {
        weak var value: AegisWindowLifetime?
        init(_ value: AegisWindowLifetime) { self.value = value }
    }
    private static var sceneOwners: [String: WeakOwner] = [:]

    init(browser: BrowserSession? = nil) { self.browser = browser }

    func attach(sceneID: String) {
        Self.sceneOwners = Self.sceneOwners.filter { $0.value.value != nil }
        Self.sceneOwners[sceneID] = WeakOwner(self)
    }

    /// UIKit calls this only for discarded sessions, not backgrounding or a
    /// temporary scene disconnect. Root-state release is the fallback below.
    static func discardScenes(_ identifiers: Set<String>) {
        for id in identifiers {
            guard let owner = sceneOwners.removeValue(forKey: id)?.value,
                  let browser = owner.browser else { continue }
            browser.closeWindow()
            owner.accessRegistry?.release(browser.consumeRetiredPrivateWebsiteDataStores())
        }
    }

    deinit {
        let browser = browser
        let registry = accessRegistry
        Task { @MainActor in
            guard let browser else { return }
            browser.closeWindow()
            registry?.release(browser.consumeRetiredPrivateWebsiteDataStores())
        }
    }
}

/// Resolves only the owning scene's identity. A view moving offscreen does not
/// close anything; permanent session disposal comes from UIApplicationDelegate.
private struct WindowSceneAttachment: UIViewRepresentable {
    let lifetime: AegisWindowLifetime
    func makeUIView(context: Context) -> SceneView { SceneView(lifetime: lifetime) }
    func updateUIView(_ view: SceneView, context: Context) { view.attach() }

    final class SceneView: UIView {
        private weak var lifetime: AegisWindowLifetime?
        init(lifetime: AegisWindowLifetime) {
            self.lifetime = lifetime
            super.init(frame: .zero)
            isUserInteractionEnabled = false
        }
        required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
        override func didMoveToWindow() { super.didMoveToWindow(); attach() }
        func attach() {
            guard let scene = window?.windowScene else { return }
            lifetime?.attach(sceneID: scene.session.persistentIdentifier)
        }
    }
}
