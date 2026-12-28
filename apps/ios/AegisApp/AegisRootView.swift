import AgentKit
import BrowserKit
import Combine
import SwiftUI
import UIKit
import UniformTypeIdentifiers

private struct RegionChangeNoticeKey: EnvironmentKey {
    static var defaultValue: AccessHostStoreCoordinator.RegionChangeNotice? { nil }
}

private struct RegionNoticeConfirmationPresentedKey: EnvironmentKey {
    static var defaultValue: Binding<Bool> { .constant(false) }
}

extension EnvironmentValues {
    var regionChangeNotice: AccessHostStoreCoordinator.RegionChangeNotice? {
        get { self[RegionChangeNoticeKey.self] }
        set { self[RegionChangeNoticeKey.self] = newValue }
    }

    var regionNoticeConfirmationPresented: Binding<Bool> {
        get { self[RegionNoticeConfirmationPresentedKey.self] }
        set { self[RegionNoticeConfirmationPresentedKey.self] = newValue }
    }
}

struct RegionChangeNoticeOverlay: ViewModifier {
    @Environment(\.regionChangeNotice) private var notice
    var isVisible = true

    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            if isVisible, let notice {
                Text(notice.region == .mainland
                     ? "网络环境已切换至中国大陆，大陆以外网站规则现已适用。"
                     : "网络环境已切换至中国大陆以外，中国大陆网站规则现已适用。")
                    .font(.subheadline)
                    .padding()
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
                    .padding()
                    .accessibilityIdentifier("access-region-change-notice")
                    .allowsHitTesting(false)
            }
        }
    }
}

struct AegisRootView: View {
    @EnvironmentObject private var torrents: TorrentDownloads
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @EnvironmentObject private var accountSession: AccessAccountSession
    @Environment(\.scenePhase) private var scenePhase
    @State private var choosingFile = false
    @State private var address = ""
    @State private var regionNotice: AccessHostStoreCoordinator.RegionChangeNotice?
    @State private var regionNoticeConfirmationPresented = false
    @StateObject private var presentation = BrowserPresentationCoordinator()
    @StateObject private var closeCommand = BrowserWindowCloseCommand()
    @StateObject private var inputs = BrowserInputOwner()
    @StateObject private var readingWindow = ReadingWindowState()

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        let presented = presentation.current
        Group {
            if let tab = browser.activeTab {
                BrowserPane(
                    tab: tab,
                    address: $address,
                    presentation: presentation,
                    windowCommands: closeCommand,
                    chooseFile: { choosingFile = true }
                )
            } else {
                ContentUnavailableView {
                    Label("没有标签页", systemImage: "rectangle.stack")
                } actions: {
                    Button { _ = browser.newTab() } label: {
                        Label("新建标签页", systemImage: "plus")
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }.buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("new-tab-button")
                    Button { presentation.request(.tabs) } label: {
                        Label("标签 \(browser.displayedTabs.count)", systemImage: "rectangle.stack")
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }.buttonStyle(.bordered)
                        .accessibilityValue(browser.selectedGroupName)
                        .accessibilityIdentifier("tabs-button")
                }
                .focusedSceneValue(\.browserKeyboardActions, BrowserKeyboardActions.forWindow(browser, presentation: presentation))
            }
        }
        .background(Color(uiColor: .systemGroupedBackground))
        .modifier(RegionChangeNoticeOverlay(isVisible: presented == nil || presented?.route.isAlert == true))
        .onChange(of: hostStores.regionChangeNotice?.id) { _, _ in
            guard let notice = hostStores.regionChangeNotice,
                  notice.window == browser.standardProfileID, scenePhase == .active,
                  !browser.profile.isPrivate else { return }
            regionNotice = notice
            let announcement = notice.region == .mainland
                ? String(localized: "网络环境已切换至中国大陆，大陆以外网站规则现已适用。")
                : String(localized: "网络环境已切换至中国大陆以外，中国大陆网站规则现已适用。")
            AccessibilityNotification.Announcement(announcement).post()
        }
        .task(id: regionNotice?.id) {
            guard regionNotice != nil else { return }
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            regionNotice = nil
        }
        .background(BrowserWindowCloseAttachment(browser: browser, presentation: presentation, owner: closeCommand))
        .sheet(item: Binding(
            get: { presentation.isDismissing || presented?.route.isAlert == true ? nil : presented },
            set: { if $0 == nil, let presented { presentation.dismiss(presented.id) } }
        ), onDismiss: {
            regionNoticeConfirmationPresented = false
            if let presented {
                if case let .downloads(_, access) = presented.route { browser.releasePresentedAccessDownload(access) }
                presentation.didDismiss(presented.id)
                if case .filePreview = presented.route { consumeSharedURLIfPresent() }
            }
        }) { request in
            presentationContent(request.route)
                .modifier(RegionChangeNoticeOverlay(isVisible: !regionNoticeConfirmationPresented))
                .onAppear { presentation.didPresent(request.id) }
        }
#if DEBUG
        .task {
            let arguments = ProcessInfo.processInfo.arguments
            if arguments.contains("--ui-testing"), arguments.contains("--ui-testing-settings") {
                presentation.request(.settings)
            }
        }
#endif
        .onReceive(browser.markdownRequests) { event in
            guard let document = browser.consumePendingMarkdown(documentID: event.id) else { return }
            presentation.request(.markdown(document))
        }
        .onReceive(browser.downloadRequests) { event in
            guard let download = browser.consumePendingDownload(eventID: event.id) else { return }
            presentation.request(.downloads(download.url, download.access))
        }
        .onChange(of: browser.activeTabID) { _, _ in
            updateAddress()
            presentation.invalidate { route in
                if case .find = route { return true }
                return route.isPageCaptureOrShare
            }
        }
        .onChange(of: browser.isWindowClosed) { _, closed in
            if closed { inputs.close(); presentation.closeWindow() }
        }
        .onChange(of: browser.profile) { _, _ in
            updateAddress()
            choosingFile = false
            readingWindow.clear()
            if browser.profile.isPrivate {
                regionNotice = nil
                torrents.suspendAll()
            }
        }
        .fileImporter(isPresented: $choosingFile, allowedContentTypes: [.item]) { result in
            do { inputs.accept(try result.get(), browser: browser, presentation: presentation) }
            catch let error as CocoaError where error.code == .userCancelled { }
            catch { presentation.request(.inputError(.error(error))) }
        }
        .onOpenURL { input in
            inputs.accept(input, browser: browser, presentation: presentation)
        }
        .background(BrowserRouteAlert(request: presented, isDismissing: presentation.isDismissing,
                                      makeAlert: makeAlert, onDismiss: { id in
            presentation.dismiss(id)
            presentation.didDismiss(id)
        }).frame(width: 0, height: 0))
        .onAppear {
            updateAddress()
            consumeSharedURLIfPresent()
            while let document = browser.consumePendingMarkdown() { presentation.request(.markdown(document)) }
            while let download = browser.consumePendingDownload() { presentation.request(.downloads(download.url, download.access)) }
        }
        .task(id: scenePhase) {
            guard scenePhase == .active, !browser.profile.isPrivate else { return }
            let protection = TrackingProtection.shared
            _ = try? await protection.ruleList()
            if browser.preferences.claimFilterUpdate(lastSuccess: protection.updatedAt) {
                await protection.update()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else {
                regionNotice = nil
                browser.persistSession()
                presentation.invalidate { route in
                    // 系统语言包确认可能暂时让窗口失去焦点，由翻译面板区分下载和外发。
                    if phase == .inactive, case .pageTranslation = route { return false }
                    return route.isDocumentBound
                }
                return
            }
            consumeSharedURLIfPresent()
        }
        .environment(\.regionChangeNotice, regionNotice)
        .environment(\.regionNoticeConfirmationPresented, $regionNoticeConfirmationPresented)
    }

    private func makeAlert(_ request: BrowserPresentationCoordinator.Request, finished: @escaping @MainActor () -> Void) -> UIAlertController {
        presentation.didPresent(request.id)
        let title: String
        let message: String
        switch request.route {
        case let .external(url):
            title = AegisLocalization.string("在普通浏览中打开分享页面？")
            message = url.absoluteString
        case let .privateBookmark(_, url, _):
            title = AegisLocalization.string("修改已保存的收藏？")
            message = AegisLocalization.string("此操作会在普通收藏中添加或移除下面的网址，退出私密浏览后仍然保留。") + "\n\n" + url.absoluteString
        case let .windowError(error):
            title = AegisLocalization.string("无法新建窗口"); message = error.text
        case let .inputError(error):
            title = AegisLocalization.string("无法打开内容"); message = error.text
        case let .captureError(error):
            title = AegisLocalization.additional("无法截取整页"); message = error
        default: return UIAlertController()
        }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        switch request.route {
        case let .external(url):
            alert.addAction(UIAlertAction(title: AegisLocalization.string("用普通标签打开"), style: .default) { _ in
                presentation.dismiss(request.id)
                browser.switchProfile(to: .standard)
                browser.newTab().load(url)
                finished()
            })
        case let .privateBookmark(id, url, epoch):
            alert.addAction(UIAlertAction(title: AegisLocalization.string("确认修改"), style: .default) { _ in
                if browser.profile.isPrivate, let tab = browser.activeTab,
                   tab.id == id, tab.url == url, tab.navigationEpoch == epoch { browser.toggleBookmark(privateSaveConfirmed: true) }
                presentation.dismiss(request.id); finished()
            })
        case .windowError, .inputError, .captureError:
            alert.addAction(UIAlertAction(title: AegisLocalization.string("完成"), style: .default) { _ in
                presentation.dismiss(request.id); finished()
            })
        default: break
        }
        switch request.route {
        case .windowError, .captureError, .inputError: return alert
        default: break
        }
        alert.addAction(UIAlertAction(title: AegisLocalization.string("取消"), style: .cancel) { _ in
            presentation.dismiss(request.id); finished()
        })
        return alert
    }

    @ViewBuilder private func presentationContent(_ route: BrowserPresentationCoordinator.Route) -> some View {
        switch route {
        case .tabs: TabSwitcher()
        case .assistant: PageAssistantView().presentationDragIndicator(.visible)
        case .library: BrowserLibraryView(dataStore: browser.dataStore, workspaces: browser.workspaceStore)
        case .settings: BrowserSettingsView()
        case .website(.scripts): WebsiteEnhancementsView()
        case let .website(destination):
            CurrentWebsiteDetails(destination: destination).environmentObject(accountSession)
        case let .downloads(url, access): DownloadsView(initialURL: url, protectedContext: access)
        case let .find(id, instance):
            if let tab = browser.activeTab, tab.id == id, tab.instanceID == instance { FindInPageView(tab: tab).id(tab.instanceID) }
        case .reading: ReadingLibraryView(window: readingWindow)
        case let .readPage(record): ReadingEditor(record: record, window: readingWindow)
        case let .pageTranslation(preview):
            PageTranslationView(preview: preview, method: preview.method, open: presentation.request)
        case let .translationLimit(record): PageTranslationLimitView(record: record)
        case let .readingTranslation(record): ReadingEditor(record: record, translationFirst: true)
        case .assistantTranslation: PageAssistantView(startWithTranslation: true).presentationDragIndicator(.visible)
        case let .filePreview(item): FilePreviewView(item: item)
        case let .markdown(document): MarkdownReaderView(initial: document)
        case .windows: BrowserWindowsView()
        case .webApplications: WebApplicationsView(preferences: browser.preferences)
        case let .pageShare(share): BrowserPageShareSheet(share: share)
        case let .webpageCapture(item): WebpageCaptureView(item: item)
        case .external, .privateBookmark, .windowError, .captureError, .inputError: EmptyView()
        }
    }

    private func updateAddress() {
        address = browser.activeTab?.addressBarURL?.absoluteString ?? "aegis://start"
    }

    private func consumeSharedURLIfPresent() {
        inputs.wake(browser: browser, presentation: presentation)
    }
}

/// Receipt order belongs to the window, independently of actor scheduling or I/O completion.
@MainActor
final class BrowserInputOwner: ObservableObject {
    typealias Read = @Sendable (URL) async throws -> MarkdownDocument
    private let read: Read
    private let markdown: @Sendable () async throws -> MarkdownShareEnvelope?
    private let link: @Sendable () async throws -> URL?
    private weak var browser: BrowserSession?
    private weak var presentation: BrowserPresentationCoordinator?
    private var observers: Set<AnyCancellable> = []
    private var generation = UUID()
    private var tasks: [UUID: Task<Void, Never>] = [:]
    private var closed = false

    init(read: @escaping Read = { try await MarkdownIO.shared.read($0) },
         markdown: @escaping @Sendable () async throws -> MarkdownShareEnvelope? = { try await ShareInboxIO.shared.markdown() },
         link: @escaping @Sendable () async throws -> URL? = { try await ShareInboxIO.shared.link() }) {
        self.read = read; self.markdown = markdown; self.link = link
    }

    func bind(browser: BrowserSession, presentation: BrowserPresentationCoordinator) {
        guard !closed, self.browser !== browser else { return }
        invalidate()
        observers.removeAll()
        self.browser = browser; self.presentation = presentation
        browser.$profile.dropFirst().sink { [weak self, weak browser] _ in
            self?.invalidate()
            self?.presentation?.invalidate { $0.isProfileBound }
            browser?.pendingDownloadURL = nil
        }.store(in: &observers)
        browser.$isWindowClosed.sink { [weak self] value in if value { self?.close() } }.store(in: &observers)
    }

    func accept(_ url: URL, browser: BrowserSession, presentation: BrowserPresentationCoordinator) {
        bind(browser: browser, presentation: presentation)
        guard !closed, !browser.isWindowClosed else { return }
        if url.isFileURL, url.pathExtension.lowercased() == "torrent" {
            guard TorrentDownloads.canStart(browser) else { return }
            let id = presentation.reserve(scope: generation)
            presentation.resolve(id, to: .downloads(url, nil))
        } else if url.isFileURL, MarkdownDocument.accepts(url) {
            let scope = MarkdownSecurityScope(url)
            let read = read
            enqueue {
                defer { withExtendedLifetime(scope) {} }
                return .markdown(try await read(url))
            }
        } else if url.isFileURL {
            let id = presentation.reserve(scope: generation)
            presentation.resolve(id, to: .filePreview(FilePreviewItem(url)))
        } else if let destination = ExternalPageLink.destination(url) {
            let id = presentation.reserve(scope: generation)
            presentation.resolve(id, to: .external(destination))
        }
    }

    func wake(browser: BrowserSession, presentation: BrowserPresentationCoordinator) {
        bind(browser: browser, presentation: presentation)
        let markdown = markdown, link = link
        enqueue {
            do {
                guard let value = try await markdown() else { return nil }
                return .markdown(MarkdownDocument(title: value.title, text: value.text))
            } catch ShareInboxError.unavailableContainer { return nil }
        }
        enqueue {
            do {
                guard let value = try await link() else { return nil }
                return .external(value)
            } catch ShareInboxError.unavailableContainer { return nil }
        }
        enqueue {
            do { return try await ShareInboxIO.shared.file().map { .filePreview($0) } }
            catch ShareInboxError.unavailableContainer { return nil }
        }
    }

    private func enqueue(_ operation: @escaping @MainActor () async throws -> BrowserPresentationCoordinator.Route?) {
        guard !closed, let browser, !browser.isWindowClosed, let presentation else { return }
        let token = generation, profile = browser.profile
        let id = presentation.reserve(scope: token)
        tasks[id] = Task { [weak self] in
            guard self?.accepts(token, profile: profile) == true, !Task.isCancelled else { return }
            let route: BrowserPresentationCoordinator.Route?
            do { route = try await operation() }
            catch { route = .inputError(.error(error)) }
            guard let self, !self.closed, self.generation == token,
                  self.browser?.isWindowClosed == false, self.browser?.profile == profile,
                  !Task.isCancelled else { return }
            self.tasks[id] = nil
            self.presentation?.resolve(id, to: route)
        }
    }

    private func accepts(_ token: UUID, profile: BrowserProfile) -> Bool {
        !closed && generation == token && browser?.isWindowClosed == false && browser?.profile == profile
    }

    private func invalidate() {
        let previous = generation; generation = UUID()
        tasks.values.forEach { $0.cancel() }; tasks.removeAll()
        presentation?.revoke(scope: previous)
    }
    func close() {
        guard !closed else { return }
        closed = true; presentation?.closeWindow(); invalidate(); observers.removeAll()
    }
}

private struct BrowserPane: View {
    @EnvironmentObject private var settings: BrowserSettings
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @EnvironmentObject private var browser: BrowserSession
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ObservedObject var tab: BrowserTab
    @State private var toolbarCollapsed = false
    @Binding var address: String
    @ObservedObject var presentation: BrowserPresentationCoordinator
    let windowCommands: BrowserWindowCloseCommand
    let chooseFile: () -> Void
    @State private var addressFocused = false
    @State private var addressSelectionRequest = 0
    @State private var captureTask: Task<Void, Never>?
    private var sitePanelOpen: Bool {
        get { presentation.sitePanelOpen }
        nonmutating set { presentation.sitePanelOpen = newValue }
    }
    @State private var recentlyClosed: BrowserSession.ClosedTab?
    @Environment(\.scenePhase) private var scenePhase

    private var toolbarAtTop: Bool {
        UIDevice.current.userInterfaceIdiom == .pad && horizontalSizeClass == .regular
    }
    private var canCollapse: Bool {
        !toolbarAtTop && !addressFocused && !sitePanelOpen && !dynamicTypeSize.isAccessibilitySize && !voiceOverEnabled
    }
    private var isCollapsed: Bool { toolbarCollapsed && canCollapse }

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        VStack(spacing: 0) {
            if let error = browser.sessionError {
                Text(error).font(.caption).foregroundStyle(.red).padding(.horizontal)
            }
            ActiveTabView(tab: tab, address: $address, addressIsEditing: addressFocused,
                          onEditAddress: editAddress, onFind: { keyboardActions?.find() }, onScroll: updateToolbar,
                          onImage: { image in
                              guard !tab.isLoading, tab.protectionIncident == nil else { return }
                              presentation.request(.webpageCapture(WebpageCaptureItem(image: image, recognizesText: true)))
                          }, openStartItem: { presentation.request($0) })
                .id(tab.id)
                .accessibilityHidden(sitePanelOpen)
                .overlay { browserOverlay }
        }
        .safeAreaInset(edge: toolbarAtTop ? .top : .bottom, spacing: 0) { toolbar }
        .background(Color(uiColor: .systemBackground))
        .focusedSceneValue(\.browserKeyboardActions, keyboardActions)
        .onReceive(windowCommands.editAddressRequests) { _ in editAddress() }
        .onChange(of: tab.isLoading, initial: true) { _, loading in
            if !loading && !addressFocused { windowCommands.focusPageIfNeeded() }
        }
        .onChange(of: tab.id) { _, _ in
            toolbarCollapsed = false
            addressFocused = false
            sitePanelOpen = false
            if recentlyClosed?.next != tab.id { recentlyClosed = nil }
            clearWebpageCapture()
        }
        .onChange(of: presentation.current?.id) { _, id in
            if id != nil { recentlyClosed = nil }
        }
        .onChange(of: tab.url.flatMap(BrowserPreferences.origin)) { _, _ in sitePanelOpen = false }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { recentlyClosed = nil; sitePanelOpen = false }
        }
        .task(id: recentlyClosed?.id) {
            guard recentlyClosed != nil else { return }
            try? await Task.sleep(for: .seconds(6))
            if !Task.isCancelled { recentlyClosed = nil }
        }
        .onChange(of: tab.navigationEpoch) { _, _ in
            toolbarCollapsed = false
            clearWebpageCapture()
        }
        .onDisappear { clearWebpageCapture() }
    }

    private func updateToolbar(_ collapsed: Bool) {
        guard canCollapse, toolbarCollapsed != collapsed else { return }
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) { toolbarCollapsed = collapsed }
    }

    @ViewBuilder private var browserOverlay: some View {
        if sitePanelOpen {
            ZStack(alignment: toolbarAtTop ? .topLeading : .bottomLeading) {
                Color.black.opacity(0.13)
                    .onTapGesture { sitePanelOpen = false }
                    .accessibilityHidden(true)
                CurrentWebsiteView(tab: tab, store: browser.enhancements, toolbarAtTop: toolbarAtTop,
                                   onDone: { sitePanelOpen = false },
                                   open: { presentation.request(.website($0)) }) {
                    guard browser.agentIsAvailable else { return }
                    presentation.request(.assistant)
                }
                .padding(.horizontal, 12)
                .padding(toolbarAtTop ? .top : .bottom, 10)
            }
            .frame(maxWidth: toolbarAtTop ? 1100 : .infinity, maxHeight: .infinity)
        } else if let closed = recentlyClosed, tab.id == closed.next {
            HStack(spacing: 20) {
                Text("已关闭标签页")
                Button("撤销") {
                    recentlyClosed = nil
                    browser.undoClose(closed)
                }
                .fontWeight(.semibold)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityIdentifier("undo-closed-tab")
            }
            .padding(.horizontal, 18)
            .background(.regularMaterial, in: Capsule())
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        }
    }

    private func clearWebpageCapture() {
        captureTask?.cancel()
        captureTask = nil
        presentation.invalidate(where: \.isPageCaptureOrShare)
    }

    @ViewBuilder private var translationAction: some View {
        if tab.hasPageTranslation {
            Button(interfaceText("显示原文"), systemImage: "arrow.uturn.backward") {
                translatePage(restore: true)
            }.accessibilityIdentifier("restore-page-translation")
        } else {
            Button(interfaceText("翻译网页"), systemImage: "translate") { translatePage(restore: false) }
                .accessibilityIdentifier("translate-page")
        }
    }

    private func openPageReader() {
        guard captureTask == nil else { return }
        let profile = browser.profile
        captureTask = Task {
            defer { if !Task.isCancelled { captureTask = nil } }
            do {
                let record: ReadingRecord
                if tab.hasPageTranslation {
                    record = try await tab.translatedReading(privateReadConfirmed: profile.isPrivate)
                } else {
                    let snapshot = try await tab.snapshot(privateReadConfirmed: profile.isPrivate)
                    record = ReadingLibrary.fromSnapshot(snapshot)
                }
                guard !Task.isCancelled, scenePhase == .active, browser.profile == profile, browser.activeTab === tab else { return }
                presentation.request(.readPage(record))
            } catch {
                guard !Task.isCancelled, scenePhase == .active, browser.profile == profile, browser.activeTab === tab else { return }
                presentation.request(.inputError(.error(error)))
            }
        }
    }

    private var translationMenu: some View {
        Menu {
            Button(interfaceText("显示原文"), systemImage: "arrow.uturn.backward") { translatePage(restore: true) }
                .accessibilityIdentifier("translation-original")
            Button(interfaceText("阅读此页"), systemImage: "book") { openPageReader() }
                .accessibilityIdentifier("translation-reader")
            Button(interfaceText("恢复原文并换语言"), systemImage: "translate") { translatePage(restore: false) }
                .accessibilityIdentifier("translation-change")
            Button("刷新", systemImage: "arrow.clockwise") { tab.stopOrReload() }
        } label: {
            Text("译文").font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
                .padding(.horizontal, 6).padding(.vertical, 5)
                .background(Color.browserAccent.opacity(0.13), in: Capsule())
                .frame(minWidth: 44, minHeight: 44)
        }.menuOrder(.fixed).disabled(captureTask != nil || tab.isLoading)
        .accessibilityValue(Text(verbatim: tab.pageTranslationLanguage))
        .accessibilityIdentifier("translation-badge")
    }

    private func translatePage(restore: Bool) {
        guard captureTask == nil else { return }
        let profile = browser.profile
        captureTask = Task {
            defer { if !Task.isCancelled { captureTask = nil } }
            do {
                if restore || tab.hasPageTranslation {
                    try await tab.restorePageTranslation()
                    guard !restore, !Task.isCancelled, browser.profile == profile, browser.activeTab === tab else { return }
                }
                let route: BrowserPresentationCoordinator.Route
                do {
                    let page = try await tab.pageTranslation(privateReadConfirmed: profile.isPrivate)
                    route = .pageTranslation(PageTranslationPreview(page: page, settings: settings))
                } catch PageSnapshotError.tooLarge {
                    let snapshot = try await tab.snapshot(privateReadConfirmed: profile.isPrivate)
                    route = .translationLimit(ReadingLibrary.fromSnapshot(snapshot))
                }
                guard !Task.isCancelled, scenePhase == .active, browser.profile == profile, browser.activeTab === tab else { return }
                presentation.request(route)
            } catch {
                guard !Task.isCancelled, scenePhase == .active, browser.profile == profile else { return }
                presentation.request(.inputError(.error(error)))
            }
        }
    }

    private func capturePage(visibleOnly: Bool) {
        guard captureTask == nil else { return }
        captureTask = Task {
            defer { if !Task.isCancelled { captureTask = nil } }
            do {
                let image: UIImage
                if visibleOnly { image = try await tab.captureVisiblePage() }
                else { image = try await tab.captureFullPage() }
                guard !Task.isCancelled else { return }
                presentation.request(.webpageCapture(WebpageCaptureItem(image: image, recognizesText: false, visibleOnly: visibleOnly)))
            } catch {
                guard !Task.isCancelled else { return }
                let message = (error as? WebpageCaptureError) == .tooLarge
                    ? AegisLocalization.additional("网页超出整页截图的大小上限")
                    : AegisLocalization.additional("请在网页加载完成后重试")
                presentation.request(.captureError(message))
            }
        }
    }

    private func editAddress() {
        guard let current = browser.activeTab, !current.isDisposed else { return }
        sitePanelOpen = false
        recentlyClosed = nil
        toolbarCollapsed = false
        address = current.addressBarURL?.absoluteString == "aegis://start" ? "" : current.addressBarURL?.absoluteString ?? address
        addressFocused = true
        addressSelectionRequest += 1
    }

    private var keyboardActions: BrowserKeyboardActions? {
        BrowserKeyboardActions.forWindow(browser, presentation: presentation, editAddress: editAddress)

    }

    /// 浏览时只显示主机名；输入和辅助功能始终可取得完整网址。
    private var displayedAddress: String {
        guard let url = tab.addressBarURL, url.scheme != "aegis" else { return AegisLocalization.string("起始页") }
        guard let host = url.host(percentEncoded: true) else { return url.absoluteString }
        if AccessLocalSite.classify(host) == .loopback {
            return AccessSiteDisplayName.title(host)
        }
        return host
    }

    private var filterStatus: String {
        if !TrackingProtection.enabled { return AegisLocalization.string("广告过滤已关闭") }
        if let url = tab.url, TrackingProtection.isExcepted(url) { return AegisLocalization.string("此网站已暂停过滤") }
        return AegisLocalization.string("广告过滤已启用")
    }

    @ViewBuilder
    private var locationPrivacyButton: some View {
        let snapshot = hostStores.snapshot(for: tab, forLocationControl: true)
        if let host = snapshot.host {
            Button {
                hostStores.setSiteProxyEnabled(!snapshot.toggleOn, for: tab, displayedHost: host, forLocationControl: true)
            } label: {
                Image(systemName: snapshot.toggleOn ? "location.slash.fill" : "location")
                    .foregroundStyle(snapshot.locationProtected ? Color.accentColor : .secondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .disabled(!snapshot.toggleEnabled)
            .accessibilityLabel("隐藏地理位置")
            .accessibilityValue(Text(LocalizedStringKey(AccessSiteProxyToggleModel.siteStatusLine(snapshot))))
            .accessibilityAddTraits(snapshot.toggleOn ? .isSelected : [])
            .accessibilityIdentifier("address-location-privacy")
        }
    }

    private var toolbar: some View {
        HStack(spacing: 0) {
            if !isCollapsed && !addressFocused {
                let canClose = !sitePanelOpen && !tab.hasPreviousPage &&
                    (browser.displayedTabs.count > 1 || (tab.addressBarURL != nil && tab.addressBarURL?.absoluteString != "aegis://start"))
                Button {
                    if sitePanelOpen { sitePanelOpen = false }
                    else if tab.hasPreviousPage { tab.goBack() }
                    else if canClose { recentlyClosed = browser.closeFromToolbar(tab) }
                } label: {
                    Image(systemName: canClose ? "xmark" : "chevron.left").frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .disabled(!sitePanelOpen && !tab.hasPreviousPage && !canClose)
                .accessibilityLabel(canClose ? "关闭当前标签" : "后退")
                .accessibilityIdentifier("back-or-close")
            }
            HStack(spacing: 0) {
                if !isCollapsed && !addressFocused {
                    Button { sitePanelOpen.toggle(); recentlyClosed = nil } label: {
                        let enabled = TrackingProtection.enabled && !(tab.url.map { TrackingProtection.isExcepted($0) } ?? false)
                        let tint: Color = browser.profile.isPrivate ? .purple : enabled ? .siteProtection : .secondary
                        Image(systemName: browser.profile.isPrivate ? "eye.slash.fill" : enabled ? "checkmark.shield.fill" : "shield.slash.fill")
                            .foregroundStyle(tint)
                            .frame(width: 34, height: 34)
                            .background(tint.opacity(sitePanelOpen ? 0.18 : 0), in: Circle())
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("当前网站")
                    .accessibilityValue(browser.profile.isPrivate ? AegisLocalization.string("私密浏览：不记录历史，保存和发送资料前需确认") : filterStatus)
                    .accessibilityIdentifier("page-protection")
                }
                BrowserAddressField(address: $address, focused: $addressFocused,
                                    displayText: displayedAddress, displayAddress: tab.addressBarURL?.absoluteString,
                                    selectionRequest: addressSelectionRequest) { destination in
                    browser.navigate(address: destination)
                    browser.activeTab?.webView.becomeFirstResponder()
                }
                .frame(minWidth: 0, maxWidth: .infinity, minHeight: 44)
                .padding(.horizontal, addressFocused || isCollapsed ? 14 : 0)
                .onChange(of: addressFocused) { _, focused in
                    if focused { toolbarCollapsed = false; sitePanelOpen = false; recentlyClosed = nil }
                }
                if !addressFocused && !sitePanelOpen { locationPrivacyButton }
                if tab.hasPageTranslation && !addressFocused && !sitePanelOpen && !tab.isLoading {
                    translationMenu
                } else if !isCollapsed && !addressFocused {
                    Button { sitePanelOpen = false; tab.stopOrReload() } label: {
                        Image(systemName: tab.showsStopControl ? "xmark" : "arrow.clockwise").frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(tab.showsStopControl ? "停止加载" : "刷新")
                }
            }
            .frame(maxWidth: isCollapsed ? 240 : .infinity, minHeight: 44)
            .background(.regularMaterial, in: Capsule())
            .overlay { Capsule().strokeBorder(browser.profile.isPrivate ? Color.purple.opacity(0.35) : Color.primary.opacity(0.08), lineWidth: 0.5) }
            .shadow(color: .black.opacity(0.06), radius: 6, y: 2)
            .frame(maxWidth: .infinity)
            if addressFocused {
                Button("取消") {
                    address = tab.addressBarURL?.absoluteString ?? "aegis://start"
                    addressFocused = false
                    tab.webView.becomeFirstResponder()
                }.frame(minWidth: 44, minHeight: 44)
            } else {
                HStack(spacing: 0) {
                    tabsButton
                    moreMenu
                }
            }
        }
        .font(.system(size: 18, weight: .regular))
        .tint(browser.profile.isPrivate ? .purple : .blue)
        .padding(.horizontal, 6)
        .padding(.vertical, 6)
        .frame(maxWidth: toolbarAtTop ? 1100 : .infinity)
        .frame(maxWidth: .infinity)
        .background(Color(uiColor: .systemBackground).opacity(0.94))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(isCollapsed ? "browser-toolbar-collapsed" : "browser-toolbar-expanded")
        .onChange(of: tab.hasPageTranslation) { _, translated in
            let label = translated ? AegisLocalization.string("译文") + " " + tab.pageTranslationLanguage : AegisLocalization.string("原文")
            UIAccessibility.post(notification: .announcement, argument: label)
        }
    }

    private var tabsButton: some View {
        let count = browser.displayedTabs.count
        return Button { presentation.request(.tabs) } label: {
            Text(verbatim: count > 99 ? "99+" : count.formatted())
                .font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.65)
                .padding(.horizontal, 3)
                .frame(width: count > 99 ? 28 : 22, height: 22)
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(lineWidth: 1.4))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("标签页")
        .accessibilityValue(AegisLocalization.string("标签 \(count)"))
        .accessibilityIdentifier("tabs-button")
    }

    private var moreMenu: some View {
        Menu {
            if dynamicTypeSize.isAccessibilitySize {
                settingsMenuButton
            }
            Section(interfaceText("当前页面")) {
                Button(PageAssistantModel.supports(tab) ? interfaceText("问此页") : AegisLocalization.string("AI 助手"),
                       systemImage: "sparkles") { presentation.request(.assistant) }
                    .disabled(!browser.agentIsAvailable)
                    .accessibilityIdentifier("agent-button")
                if let scheme = tab.url?.scheme, ["http", "https"].contains(scheme) {
                    translationAction
                        .disabled(tab.isLoading || captureTask != nil || tab.protectionIncident != nil)
                    Button(interfaceText("阅读此页"), systemImage: "book") { openPageReader() }
                        .disabled(tab.isLoading || captureTask != nil || tab.protectionIncident != nil)
                        .accessibilityIdentifier("read-current-page")
                }
                Menu {
                    Button(browser.bookmarkIsActive ? "移除收藏" : "添加收藏", systemImage: browser.bookmarkIsActive ? "star.fill" : "star") {
                        if browser.profile.isPrivate, let url = tab.url {
                            presentation.request(.privateBookmark(tab.id, url, tab.navigationEpoch))
                        } else { browser.toggleBookmark() }
                    }.accessibilityIdentifier("toggle-bookmark")
                    Button("前进", systemImage: "chevron.right") { tab.goForward() }.disabled(!tab.canGoForward)
                    Button("编辑网址", systemImage: "text.cursor", action: editAddress)
                    Button("打开主页", systemImage: "house") { tab.load(browser.preferences.homeURL) }
                    if tab.securityResourcesTemporarilyAllowed {
                        Button("恢复安全资源拦截", systemImage: "shield.fill") { tab.restoreSecurityResourceProtection() }
                    } else if tab.url?.host != nil {
                        Button("临时允许本站安全资源（10 分钟）", systemImage: "shield.slash") { tab.temporarilyRestoreSecurityResources() }
                    }
                    Button("在页面中查找", systemImage: "doc.text.magnifyingglass") { presentation.request(.find(tab.id, tab.instanceID)) }
                        .accessibilityIdentifier("find-in-page")
                    if let url = tab.url, ["http", "https"].contains(url.scheme ?? "") {
                        Button("分享页面", systemImage: "square.and.arrow.up") {
                            if !browser.profile.isPrivate, !tab.isLoading, tab.webView.url == url {
                                presentation.request(.pageShare(BrowserPageShare(items: [tab.webView, url])))
                            } else {
                                presentation.request(.pageShare(BrowserPageShare(items: [url])))
                            }
                        }
                        .accessibilityIdentifier("share-webpage")
                        Button(interfaceText("截取可见区域"), systemImage: "viewfinder") { capturePage(visibleOnly: true) }
                            .disabled(tab.isLoading || captureTask != nil || tab.protectionIncident != nil)
                            .accessibilityIdentifier("capture-visible-webpage")
                        Button(AegisLocalization.additional("整页截图"), systemImage: "document.viewfinder") { capturePage(visibleOnly: false) }
                            .disabled(tab.isLoading || captureTask != nil || tab.protectionIncident != nil)
                            .accessibilityIdentifier("capture-full-webpage")
                    }
                    Button("打印或保存 PDF", systemImage: "printer") {
                        let controller = UIPrintInteractionController.shared
                        controller.printFormatter = tab.webView.viewPrintFormatter()
                        controller.present(animated: true)
                    }
                    Button("关闭当前标签", systemImage: "xmark") { browser.close(tab.id) }
                } label: { Label("页面操作", systemImage: "doc.text") }
                    .accessibilityIdentifier("page-actions")
            }
            Section(interfaceText("我的内容")) {
                Button("阅读库", systemImage: "text.book.closed") { presentation.request(.reading) }
                    .accessibilityIdentifier("reading-library-button")
                Button(interfaceText("书签与历史"), systemImage: "books.vertical") { presentation.request(.library) }
                    .accessibilityIdentifier("data-button")
                Button("下载", systemImage: "arrow.down.circle") { presentation.request(.downloads(nil, nil)) }.accessibilityIdentifier("downloads-button")
                Button("打开文件", systemImage: "folder", action: chooseFile)
                    .accessibilityIdentifier("open-local-file")
            }
            Section {
                Button("新建标签页", systemImage: "plus") { _ = browser.newTab() }
                    .accessibilityIdentifier("new-tab-button")
                Menu {
                    ForEach(BrowserProfile.allCases) { profile in
                        Button { browser.switchProfile(to: profile) } label: {
                            Label(profile.title, systemImage: profile.isPrivate ? "eye.slash" : "person.crop.circle")
                        }
                    }
                } label: {
                    Label(browser.profile.title, systemImage: browser.profile.isPrivate ? "eye.slash" : "person.crop.circle")
                }.accessibilityIdentifier("profile-menu")
                if !browser.profile.isPrivate {
                    Button("网页应用", systemImage: "app.badge") { presentation.request(.webApplications) }
                        .accessibilityIdentifier("web-applications")
                }
                BrowserWindowActions(managesWindows: Binding(get: { false }, set: { if $0 { presentation.request(.windows) } }), error: Binding(get: { nil }, set: { if let error = $0 { presentation.request(.windowError(error)) } }))
                if !dynamicTypeSize.isAccessibilitySize {
                    settingsMenuButton
                }
            }
        } label: {
            Image(systemName: "ellipsis").frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .menuOrder(.fixed)
        .accessibilityLabel(Text(interfaceText("打开 Aegis 菜单")))
        .simultaneousGesture(TapGesture().onEnded { sitePanelOpen = false })
        .accessibilityIdentifier("browser-more")
    }

    private var settingsMenuButton: some View {
        Button("设置", systemImage: "gearshape") { presentation.request(.settings) }
            .accessibilityIdentifier("open-browser-settings")
    }
}

struct ProxyRetryButton: UIViewRepresentable {
    @Environment(\.isEnabled) private var isEnabled
    var title: String
    var action: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(action: action) }

    func makeUIView(context: Context) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.isEnabled = isEnabled
        button.titleLabel?.font = .preferredFont(forTextStyle: .body)
        button.titleLabel?.adjustsFontForContentSizeCategory = true
        button.titleLabel?.numberOfLines = 0
        button.accessibilityIdentifier = "page-load-proxy-retry"
        var configuration = UIButton.Configuration.tinted()
        configuration.cornerStyle = .capsule
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12)
        button.configuration = configuration
        button.addAction(UIAction { [weak coordinator = context.coordinator] _ in coordinator?.action() }, for: .touchUpInside)
        return button
    }

    func updateUIView(_ button: UIButton, context: Context) {
        button.setTitle(title, for: .normal)
        button.isEnabled = isEnabled
        context.coordinator.action = action
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIButton, context: Context) -> CGSize? {
        let width = proposal.width ?? uiView.intrinsicContentSize.width
        let content = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: max(44, content.height))
    }

    final class Coordinator {
        var action: () -> Void
        init(action: @escaping () -> Void) { self.action = action }
    }
}

struct PageLoadFailureBanner: View {
    @Environment(\.locale) private var localizationLocale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var detailsExpanded = false
    @ObservedObject var tab: BrowserTab
    var showsManualPrompt = true
    var preparingRecovery = false

    var terminalError: String? {
        tab.isLoading || preparingRecovery ? nil : tab.loadingError
    }
    var locationPrivacyOn = false
    var offersLocationService = true
    var failureProxyRetry: AccessHostStoreCoordinator.FailureProxyRetry? = nil
    var autoRecoveryOn: Bool = false
    var autoRecoveryLine: String? = nil
    var setAutoRecovery: ((BrowserTab, Bool) -> Void)? = nil
    var pendingAddressProxyState: ((BrowserTab, BrowserPendingAddressNavigation) -> AccessHostStoreCoordinator.PendingAddressProxyState)? = nil
    var openAddressViaProxy: ((BrowserTab, BrowserPendingAddressNavigation) -> Void)? = nil
    var editAddress: (() -> Void)? = nil
    var proxyRetry: (BrowserTab) -> Void

    private var availableProxyRetry: AccessHostStoreCoordinator.FailureProxyRetry {
        guard tab.loadingErrorAllowsProxyRetry else { return .unavailable }
        if let failureProxyRetry { return failureProxyRetry }
        if locationPrivacyOn { return .required }
        return offersLocationService ? .optional : .unavailable
    }

    var body: some View {
        let _ = localizationLocale
        if let error = terminalError {
            let failure = tab.lastMainFrameFailure
            let retry = availableProxyRetry
            let originalRequest = showsManualPrompt ? originalRetryRequest(failure: failure, retry: retry) : nil
            let inlineRetry = retry == .unavailable && originalRequest != nil && !dynamicTypeSize.isAccessibilitySize
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    failureTitle(failure)
                    Spacer(minLength: 0)
                    if inlineRetry, let originalRequest {
                        originalRetryButton(failure: failure, request: originalRequest)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                    Button {
                        detailsExpanded.toggle()
                    } label: {
                        Label("错误详情", systemImage: detailsExpanded ? "info.circle.fill" : "info.circle")
                            .labelStyle(.iconOnly)
                            .foregroundStyle(.secondary)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(detailsExpanded ? .isSelected : [])
                    .accessibilityIdentifier("page-load-error-details")
                }
                if showsManualPrompt, !inlineRetry, originalRequest != nil || retry != .unavailable {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) {
                            retryButtons(failure: failure, request: originalRequest, retry: retry)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        VStack(alignment: .leading, spacing: 6) {
                            retryButtons(failure: failure, request: originalRequest, retry: retry)
                        }
                    }
                }
                if showsManualPrompt, retry != .required, originalRequest == nil {
                    resubmissionActions
                }
                if detailsExpanded {
                    Divider()
                    failureDetails(error, failure: failure)
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 6)
            .padding(.vertical, 8)
            .background(.background.secondary, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.quaternary, lineWidth: 1).allowsHitTesting(false))
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("page-load-error")
            .onChange(of: failure?.failureID) { detailsExpanded = false }
            .onDisappear { detailsExpanded = false }
        } else if tab.reloadRequiresResubmission {
            VStack(alignment: .leading, spacing: 8) {
                resubmissionActions
            }
            .padding(12)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("page-reload-refused")
        } else if showsManualPrompt, let pending = tab.pendingAddressNavigation, tab.matchesPendingAddressNavigation(pending),
                  let openAddressViaProxy {
            let state = pendingAddressProxyState?(tab, pending) ?? (offersLocationService ? .available : .unavailable)
            if offersLocationService || state == .preparing {
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: AccessSiteDisplayName.title(pending.url.host(percentEncoded: true)))
                        .font(.callout.weight(.semibold))
                        .accessibilityIdentifier("page-load-pending-host")
                    Text(AegisLocalization.string(state == .preparing ? "正在准备连接…" : "正在连接…"))
                        .font(.caption)
                        .accessibilityIdentifier("page-load-pending-status")
                    if state == .available {
                        ProxyRetryButton(title: AegisLocalization.string("加速打开")) { openAddressViaProxy(tab, pending) }
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                }
                .padding(12)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("page-load-pending-proxy")
            }
        }
    }

    private func failureTitle(_ failure: BrowserMainFrameFailure?) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text("页面暂时无法打开").font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                if let failure {
                    Text(verbatim: AccessSiteDisplayName.title(failure.url.host(percentEncoded: true)))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .accessibilityIdentifier("page-load-failed-host")
                }
            }
        } icon: {
            Image(systemName: "exclamationmark.circle.fill")
                .font(.title3)
                .foregroundStyle(.orange)
                .accessibilityHidden(true)
        }
    }

    private func originalRetryRequest(failure: BrowserMainFrameFailure?,
                                      retry: AccessHostStoreCoordinator.FailureProxyRetry) -> URLRequest? {
        guard retry != .required, let request = tab.safeRouteReloadRequest,
              failure == nil || (request.url == failure?.url && request.httpMethod == failure?.method) else { return nil }
        return request
    }

    private func originalRetryButton(failure: BrowserMainFrameFailure?, request: URLRequest) -> some View {
        Button {
            guard !tab.isLoading, tab.loadingError != nil, tab.lastMainFrameFailure == failure,
                  tab.safeRouteReloadRequest == request else { return }
            tab.reload()
        } label: {
            Text("重试")
                .font(.subheadline.weight(.semibold))
                .padding(.horizontal, 8)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityIdentifier("page-load-retry")
    }

    @ViewBuilder
    private func retryButtons(failure: BrowserMainFrameFailure?, request: URLRequest?,
                              retry: AccessHostStoreCoordinator.FailureProxyRetry) -> some View {
        if let request { originalRetryButton(failure: failure, request: request) }
        if retry != .unavailable {
            ProxyRetryButton(title: AegisLocalization.string(retry == .required ? "重试" : "加速重试")) {
                guard tab.loadingErrorAllowsProxyRetry, tab.lastMainFrameFailure == failure else { return }
                proxyRetry(tab)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func failureDetails(_ error: String, failure: BrowserMainFrameFailure?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let host = failure?.url.host, AccessSiteDisplayName.localLabel(for: host) != nil {
                Text("请检查本地服务是否可用。")
            } else {
                Text(verbatim: error).textSelection(.enabled)
            }
            if let autoRecoveryLine {
                Text(LocalizedStringKey(autoRecoveryLine))
                    .accessibilityIdentifier("page-load-auto-recovery-status")
            }
            if let setAutoRecovery {
                Toggle(LocalizedStringKey(AccessAutoRecoveryCopy.toggleTitle), isOn: Binding(
                    get: { autoRecoveryOn },
                    set: { setAutoRecovery(tab, $0) }
                ))
                .font(.callout)
                .accessibilityIdentifier("page-load-auto-recovery")
                Text(LocalizedStringKey(AccessAutoRecoveryCopy.explanation))
                Text(LocalizedStringKey(AccessAutoRecoveryCopy.scopeWarning))
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
    }

    private var resubmissionActions: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("请返回原页面重新提交。").font(.callout)
            HStack {
                if tab.canGoBack { Button("后退") { tab.goBack() }.frame(minHeight: 44) }
                if let editAddress {
                    Button("编辑网址", action: editAddress).frame(minHeight: 44)
                        .accessibilityIdentifier("page-load-edit-address")
                }
            }
        }
    }
}

struct BrowserPageShare {
    let items: [Any]
}

private struct BrowserPageShareSheet: UIViewControllerRepresentable {
    let share: BrowserPageShare

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: share.items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// 只列出当前普通标签组仍打开的网页，不查询其他窗口、无痕标签或历史记录。
private struct BrowserStartSurface: View {
    @EnvironmentObject private var browser: BrowserSession
    @Environment(\.dynamicTypeSize) private var textSize
    let addressIsEditing: Bool
    let editAddress: () -> Void
    let open: (BrowserPresentationCoordinator.Route) -> Void

    private var recent: [BrowserTab] {
        guard !browser.profile.isPrivate else { return [] }
        return Array(browser.displayedTabs.filter {
            !$0.isDisposed && $0.protectionIncident == nil && ["http", "https"].contains($0.url?.scheme ?? "")
        }.sorted { $0.lastActivatedAt > $1.lastActivatedAt }.prefix(3))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(alignment: .leading, spacing: 10) {
                    Image(systemName: browser.profile.isPrivate ? "eye.slash.fill" : "shield.checkered")
                        .font(.largeTitle).foregroundStyle(browser.profile.isPrivate ? Color.purple : .browserAccent)
                    Text(verbatim: "Aegis").font(.largeTitle.bold()).foregroundStyle(.primary)
                    if browser.profile.isPrivate {
                        Text("私密浏览：不记录历史，保存和发送资料前需确认")
                    } else {
                        Text("安心浏览，清楚掌控。")
                    }
                }.foregroundStyle(.secondary).padding(.top, 32)
                if !addressIsEditing {
                    Button(action: editAddress) {
                        HStack(spacing: 12) {
                            Image(systemName: "magnifyingglass").foregroundStyle(Color.browserAccent)
                            Text("搜索或输入网址").foregroundStyle(.secondary)
                            Spacer()
                            Image(systemName: "text.cursor").font(.callout).foregroundStyle(.tertiary)
                        }
                        .padding(.horizontal, 18).frame(minHeight: 58)
                        .background(.background, in: Capsule())
                        .overlay { Capsule().strokeBorder(.quaternary) }
                    }.accessibilityIdentifier("start-search")
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: textSize.isAccessibilitySize ? 138 : 116), spacing: 10)], spacing: 10) {
                    shortcut("AI 助手", "sparkles", "start-assistant", .assistant).disabled(!browser.agentIsAvailable)
                    shortcut("阅读库", "text.book.closed", "start-reading", .reading)
                    shortcut("资料", "books.vertical", "start-data", .library)
                    shortcut("下载", "arrow.down.circle", "start-downloads", .downloads(nil, nil))
                }
                let tabs = recent
                if !tabs.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(interfaceText("继续浏览")).font(.headline)
                        ForEach(tabs) { tab in
                            Button { browser.activate(tab.id) } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: "rectangle.on.rectangle").foregroundStyle(Color.browserAccent)
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(verbatim: tab.title).lineLimit(1)
                                        Text(verbatim: tab.url?.host ?? "").font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.forward").font(.caption).foregroundStyle(.tertiary)
                                }.padding(.vertical, 8).contentShape(Rectangle())
                            }.accessibilityIdentifier("start-tab-" + tab.id.uuidString)
                        }
                    }
                }
            }.frame(maxWidth: 620, alignment: .leading).padding(22).frame(maxWidth: .infinity)
        }
        .buttonStyle(.plain)
        .background(LinearGradient(colors: [.browserAction.opacity(0.08), .clear], startPoint: .topLeading, endPoint: .center))
        .background(Color(uiColor: .systemGroupedBackground))
    }

    private func shortcut(_ title: LocalizedStringKey, _ icon: String, _ id: String,
                          _ target: BrowserPresentationCoordinator.Route) -> some View {
        Button { open(target) } label: {
            HStack(spacing: 10) {
                Image(systemName: icon).foregroundStyle(Color.browserAccent)
                Group {
                    if id == "start-data" { Text(interfaceText("书签与历史")) }
                    else { Text(title) }
                }.font(.subheadline.weight(.medium)).multilineTextAlignment(.leading)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 58, alignment: .leading)
            .background(.background, in: RoundedRectangle(cornerRadius: 16))
        }.accessibilityIdentifier(id)
    }
}

struct ActiveTabView: View {
    @ObservedObject var tab: BrowserTab
    @Binding var address: String
    let addressIsEditing: Bool
    let onEditAddress: () -> Void
    let onFind: () -> Void
    let onScroll: (Bool) -> Void
    let onImage: (UIImage) -> Void
    var openStartItem: ((BrowserPresentationCoordinator.Route) -> Void)?
    @State private var originalSentence: String?

    private var translatedPress: ((CGPoint) -> Void)? {
        guard tab.hasPageTranslation else { return nil }
        return { point in Task { originalSentence = await tab.originalTranslation(at: point) } }
    }
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        let site = hostStores.snapshot(for: tab)
        VStack(spacing: 0) {
            PageLoadFailureBanner(
                tab: tab,
                showsManualPrompt: hostStores.showsManualConnectionPrompt(for: tab),
                preparingRecovery: hostStores.isPreparingPageRecovery(for: tab),
                offersLocationService: hostStores.offersLocationService,
                failureProxyRetry: hostStores.failureProxyRetry(for: tab),
                autoRecoveryOn: site.autoRecoveryEnabled,
                autoRecoveryLine: site.autoRecoveryLine,
                setAutoRecovery: { failed, enabled in
                    _ = hostStores.setAutoRecoveryEnabled(enabled, for: failed)
                },
                pendingAddressProxyState: { hostStores.pendingAddressProxyState(tab: $0, pending: $1) },
                openAddressViaProxy: { pendingTab, pending in
                    _ = hostStores.openPendingAddressViaProxy(tab: pendingTab, pending: pending)
                },
                editAddress: onEditAddress,
                proxyRetry: { failed in
                    _ = hostStores.retryViaProxy(tab: failed)
                }
            )
            if let decision = tab.lastPolicyIntervention {
                NavigationPolicyBanner(decision: decision) {
                    tab.dismissPolicyIntervention()
                }
            }
            if let incident = tab.protectionIncident {
                ScrollView {
                  VStack(alignment: .leading, spacing: 18) {
                    Label("已阻止风险页面", systemImage: "exclamationmark.shield.fill").font(.title2.bold()).accessibilityIdentifier("page-protection-blocked")
                    Text(incident.url.host ?? "").font(.headline).textSelection(.enabled)
                    Text(incident.fromPage ? AegisLocalization.string("页面结构检查发现高风险，已卸载该页面。检查发生在页面开始加载之后。") : AegisLocalization.string("本地网址检查已阻止此次导航。"))
                    Text(incident.reasons.contains("known_phishing_host") ? AegisLocalization.string("命中本地已知钓鱼主机规则。") : AegisLocalization.string("网址或登录表单包含多项风险信号。"))
                    Button("返回起始页") { tab.load(URL(string: "aegis://start")!) }.buttonStyle(.borderedProminent)
                    DisclosureGroup {
                      VStack(alignment: .leading, spacing: 12) {
                        ForEach(incident.explanations, id: \.self) { Text($0).font(.callout) }
                        Text("评分：\(incident.score)").font(.caption)
                        Text("临时允许仅限当前标签和此完整网址，切换网址即失效；不会关闭挖矿与指纹资源规则。")
                            .font(.footnote).foregroundStyle(.secondary)
                        Button("仍然访问此网址（10 分钟）") { tab.continueProtectedPageOnce() }
                            .accessibilityIdentifier("protection-continue-once")
                      }
                    } label: {
                        Text("保护明细").accessibilityIdentifier("protection-risk-details")
                    }
                  }.frame(maxWidth: .infinity, alignment: .leading).padding(24)
                }
            } else {
                if let notice = tab.protectionNotice { Text(notice).font(.caption).padding(8).accessibilityIdentifier("page-protection-notice") }
                if tab.fingerprintSignals.count >= 2 {
                    Text("观察到多种指纹读取接口；正常绘图与音频也可能使用这些接口。")
                        .font(.caption).padding(8).accessibilityIdentifier("fingerprint-observation")
                }
                // 仅接管应用自身的起始页。保留 WebKit 视图和历史，外部页面不能触发原生快捷操作。
                let starting = tab.url?.absoluteString == "aegis://start" &&
                    tab.addressBarURL == tab.url && openStartItem != nil && tab.lastPolicyIntervention == nil
                BrowserWebView(webView: tab.webView, onFind: onFind, onScroll: onScroll, onImage: onImage,
                               onTranslatedPress: translatedPress)
                    .id("\(tab.webViewGeneration)-\(ObjectIdentifier(tab.webView))")
                    .accessibilityIdentifier("browser-webview")
                    .accessibilityHidden(starting)
                    .overlay {
                        if starting, let openStartItem {
                            BrowserStartSurface(addressIsEditing: addressIsEditing, editAddress: onEditAddress, open: openStartItem)
                        }
                    }
            }
        }
        .alert("原文", isPresented: Binding(get: { originalSentence != nil }, set: { if !$0 { originalSentence = nil } })) {
            Button("关闭") { originalSentence = nil }
        } message: { Text(verbatim: originalSentence ?? "") }
        .onChange(of: tab.hasPageTranslation) { _, translated in if !translated { originalSentence = nil } }
        .onChange(of: tab.addressBarURL) { _, url in
            if !addressIsEditing, let url { address = url.absoluteString }
        }
    }
}

private struct NavigationPolicyBanner: View {
    let decision: BrowserNavigationPolicyDecision
    let dismiss: () -> Void

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: decision.kind == .blocked ? "exclamationmark.shield.fill" : "checkmark.shield.fill")
            VStack(alignment: .leading, spacing: 3) {
                Text(decision.kind == .blocked ? blockedTitle : AegisLocalization.string("已清理追踪参数"))
                    .font(.callout.weight(.semibold))
                    .accessibilityIdentifier(
                        decision.kind == .blocked
                            ? "navigation-policy-blocked"
                            : "navigation-policy-sanitized"
                    )
                if decision.kind == .blocked {
                    Text(blockedDetail)
                } else {
                    Text("已移除：\(decision.removedQueryParameters.joined(separator: "、"))")
                }
            }
            .font(.caption)
            Spacer()
            Button(action: dismiss) {
                Image(systemName: "xmark")
            }
            .accessibilityLabel("关闭策略提示")
        }
        .foregroundStyle(decision.kind == .blocked ? Color.red : Color.green)
        .padding(.horizontal, 16)
        .padding(.vertical, 9)
        .background(
            (decision.kind == .blocked ? Color.red : Color.green).opacity(0.10)
        )
    }

    private var blockedTitle: String {
        if decision.reasonCodes.contains("unsupported_top_level_scheme") {
            return AegisLocalization.string("已阻止不受支持的链接")
        }
        if decision.reasonCodes.contains("unsafe_sanitization_method")
            || decision.reasonCodes.contains("invalid_sanitized_target") {
            return AegisLocalization.string("已阻止无法安全清理的请求")
        }
        if decision.reasonCodes.contains("credentialed_url") {
            return AegisLocalization.string("已阻止含凭据的 URL")
        }
        return AegisLocalization.string("已阻止高风险导航")
    }

    private var blockedDetail: String {
        if decision.reasonCodes.contains("unsupported_top_level_scheme") {
            return AegisLocalization.string("仅允许 HTTP(S) 与 Aegis 内部页面 · 请求未加载")
        }
        if decision.reasonCodes.contains("unsafe_sanitization_method")
            || decision.reasonCodes.contains("invalid_sanitized_target") {
            return AegisLocalization.string("非 GET/HEAD 请求含追踪参数 · 请求未发送")
        }
        if decision.reasonCodes.contains("credentialed_url") {
            return AegisLocalization.string("URL 中包含 user/password · 请求未加载")
        }
        return AegisLocalization.string("本地钓鱼评分 \(decision.phishingScore) · 请求未加载")
    }
}

struct TabRow: View {
    @ObservedObject var tab: BrowserTab
    let isActive: Bool
    let action: () -> Void

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        Button(action: action) {
            HStack {
                Image(systemName: tab.profile.isPrivate ? "eye.slash" : "globe")
                VStack(alignment: .leading) {
                    Text(tab.title).lineLimit(2)
                    Text(tab.url?.host ?? AegisLocalization.string("起始页")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    if tab.isSuspended { Text("已休眠，切换时加载").font(.caption).foregroundStyle(.secondary) }
                }
                Spacer()
            }
            .padding(10)
            .background(isActive ? Color.accentColor.opacity(0.13) : Color.clear, in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }
}
