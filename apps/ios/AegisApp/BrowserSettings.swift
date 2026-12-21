import AgentKit
import AccessKit
import BrowserKit
import SwiftUI

struct ImageOcrConfiguration: Codable, Equatable {
    enum Mode: String, CaseIterable, Codable {
        case official
        case custom
        case local

        var label: LocalizedStringKey {
            switch self {
            case .official: "使用 Aegis 服务"
            case .custom: "自定义服务器"
            case .local: "仅本机识别"
            }
        }
    }

    static let storageKey = "browser.imageOCR"
    var mode: Mode = .official
    var endpoint = ""
}

@MainActor
final class BrowserSettings: ObservableObject {
    @Published var pageTranslationMethod: PageTranslationMethod {
        didSet { defaults.set(pageTranslationMethod.rawValue, forKey: "browser.pageTranslationMethod") }
    }
    @Published var model: ModelConfiguration {
        didSet { if let data = try? JSONEncoder().encode(model) { defaults.set(data, forKey: "model.configuration.v1") } }
    }
    @Published var appearance: String { didSet { defaults.set(appearance, forKey: "browser.appearance") } }
    @Published var imageOCR: ImageOcrConfiguration {
        didSet {
            if let data = try? JSONEncoder().encode(imageOCR) {
                defaults.set(data, forKey: ImageOcrConfiguration.storageKey)
            }
        }
    }
    let browserPreferences: BrowserPreferences
    private let defaults: UserDefaults
    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        pageTranslationMethod = defaults.string(forKey: "browser.pageTranslationMethod")
            .flatMap(PageTranslationMethod.init(rawValue:)) ?? .ask
        browserPreferences = BrowserPreferences(defaults: defaults)
        model = defaults.data(forKey: "model.configuration.v1").flatMap { try? JSONDecoder().decode(ModelConfiguration.self, from: $0) } ?? ModelConfiguration()
        appearance = defaults.string(forKey: "browser.appearance") ?? "system"
        imageOCR = defaults.data(forKey: ImageOcrConfiguration.storageKey)
            .flatMap { try? JSONDecoder().decode(ImageOcrConfiguration.self, from: $0) } ?? ImageOcrConfiguration()
    }
    var colorScheme: ColorScheme? { appearance == "dark" ? .dark : appearance == "light" ? .light : nil }
}

struct BrowserSettingsView: View {
    @EnvironmentObject private var settings: BrowserSettings
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var localizationLocale
    @Environment(\.dynamicTypeSize) private var size
    @EnvironmentObject private var downloads: DownloadManager
    @State private var query = ""
    @State private var path: [SettingsDestination] = []
    @State private var dirty = false
    @State private var leaving = false
    @State private var pending: SettingsDestination?
    @State private var showsDownloads = false
    @State private var showsLibrary = false
    @State private var expanded: SettingsDestination?
    @State private var lastCategory: SettingsDestination?
    @State private var scrollAnchor: SettingsDestination?
    @State private var restoreSearchFocus = false
    @FocusState private var searching: Bool

    private var routes: [SettingsDestination] {
        let results = SettingsDestination.matches(query).filter(available)
        guard query.isEmpty, let expanded, let index = results.firstIndex(of: expanded) else { return results }
        var tree = results
        tree.insert(contentsOf: children(of: expanded), at: index + 1)
        return tree
    }

    private func children(of category: SettingsDestination) -> [SettingsDestination] {
        SettingsDestination.allCases.filter { $0 != category && $0.category == category && available($0) }
    }

    private func available(_ route: SettingsDestination) -> Bool {
        switch route {
        case .account: browser.profile == .standard && LinkBookmarkSyncView.configuredPortal != nil
        case .addTorrent, .torrentPreferences: TorrentDownloads.canStart(browser)
        case .location: browser.activeTab != nil
        case .region, .acceleration:
            if let tab = browser.activeTab { hostStores.offersWebsiteAcceleration(for: tab) }
            else { false }
        default: true
        }
    }

    var body: some View {
        let _ = localizationLocale
        GeometryReader { proxy in
            let wide = DirectoryPresentationSize.showsSidebar(
                width: proxy.size.width, idiom: UIDevice.current.userInterfaceIdiom, textSize: size)
            HStack(spacing: 0) {
                if wide {
                    NavigationStack { directory(wide: true) }
                        .frame(width: min(330, proxy.size.width * 0.39))
                    Divider()
                }
                NavigationStack(path: $path) {
                    Group {
                        if wide { about }
                        else { directory(wide: false) }
                    }
                    .navigationDestination(for: SettingsDestination.self) { target in
                        destination(target)
                            .navigationBarBackButtonHidden(dirty || (wide && path.count == 1))
                    }
                }
            }
        }
        .onPreferenceChange(SettingsDraftKey.self) { [binding = $dirty] value in
            binding.wrappedValue = value
        }
        .interactiveDismissDisabled(dirty)
        .presentationSizing(DirectoryPresentationSize())
        .onChange(of: path) { _, newPath in
            if newPath.isEmpty && restoreSearchFocus {
                searching = true
                restoreSearchFocus = false
            }
        }
        .sheet(isPresented: $showsDownloads) { DownloadsView() }
        .sheet(isPresented: $showsLibrary) { ReadingLibraryView() }
        .alert(interfaceText("放弃未保存的修改？"), isPresented: $leaving) {
            Button(interfaceText("放弃修改"), role: .destructive) { navigate(pending) }
            Button("取消", role: .cancel) { pending = nil }
        }
    }

    private func select(_ target: SettingsDestination?) {
        restoreSearchFocus = searching && !query.isEmpty
        searching = false
        if let target, path == [target] { return }
        if dirty { pending = target; leaving = true }
        else { navigate(target) }
    }

    private func navigate(_ target: SettingsDestination?) {
        guard let target else { dismiss(); return }
        if query.isEmpty { lastCategory = target }
        path = [target]
    }

    private func directory(wide: Bool) -> some View {
        VStack(spacing: 0) {
            HStack {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
                TextField(interfaceText("搜索设置"), text: $query, prompt: Text(verbatim: ""))
                    .visibleHint(interfaceText("搜索设置"), whenEmpty: query.isEmpty)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .focused($searching).accessibilityIdentifier("settings-search")
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel(Text(interfaceText("清除搜索")))
                    .accessibilityIdentifier("settings-clear-search")
                }
            }
            .padding(.horizontal, 12).frame(minHeight: 44)
            .background(.background, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 18).padding(.vertical, 8)
            ScrollViewReader { scroll in
                List {
                    ForEach(routes) { route in
                        directoryRow(route, wide: wide)
                            .buttonStyle(.plain)
                            .listRowBackground(wide && path.first == route ? Color.browserAccent.opacity(0.14) : Color(uiColor: .secondarySystemGroupedBackground))
                            .id(route)
                    }
                }
                .contentMargins(.top, 8, for: .scrollContent)
                .scrollDismissesKeyboard(.interactively)
                .overlay {
                    if routes.isEmpty { ContentUnavailableView.search(text: query) }
                }
                .scrollPosition(id: $scrollAnchor, anchor: .top)
                .onChange(of: query) { previous, new in
                    if previous.isEmpty && !new.isEmpty { lastCategory = scrollAnchor ?? lastCategory }
                    if new.isEmpty, let lastCategory { scroll.scrollTo(lastCategory) }
                }
            }
        }
        .background(Color(uiColor: .systemGroupedBackground))
        .localizedNavigationTitle("设置")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) {
            Button("完成") { select(nil) }.accessibilityIdentifier("settings-done")
        } }
    }

    private func directoryRow(_ route: SettingsDestination, wide: Bool) -> some View {
        let child = route != route.category
        let canExpand = query.isEmpty && !child && !children(of: route).isEmpty
        return HStack(spacing: 0) {
            Button { select(route) } label: {
                HStack(spacing: 12) {
                    if !child {
                        // 只限制装饰图标，避免大字号下越过图标列挤到标题。
                        Image(systemName: route.icon)
                            .resizable().scaledToFit()
                            .frame(width: 24, height: 22).foregroundStyle(.tint)
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(route.title).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
                        if !query.isEmpty && child {
                            Text(route.category.title).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    Spacer(minLength: 0)
                    if !wide && !size.isAccessibilitySize && query.isEmpty, let value = detail(route) {
                        Text(verbatim: value).font(.subheadline).foregroundStyle(.secondary)
                            .lineLimit(1).truncationMode(.middle).frame(maxWidth: 124, alignment: .trailing)
                    }
                    if !canExpand {
                        Image(systemName: "chevron.forward").font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary).accessibilityHidden(true)
                    }
                }
                // 父项图标和间距共 36 点，子项再缩进 20 点，整行仍可点按。
                .padding(.leading, child ? 56 : 0)
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .accessibilityIdentifier(query.isEmpty && child ? "tree-" + route.id : route.id)
            if canExpand {
                Button { expanded = expanded == route ? nil : route } label: {
                    Image(systemName: expanded == route ? "chevron.up" : "chevron.down")
                        .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityIdentifier("expand-" + route.id)
                .accessibilityLabel(route.title)
                .accessibilityValue(expanded == route ? interfaceText("已展开") : interfaceText("已收起"))
            }
        }
    }

    private func detail(_ target: SettingsDestination) -> String? {
        switch target {
        case .account: "Aegis Link"
        case .browsing: browser.preferences.values.searchEngine?.title
        case .model: settings.model.model.isEmpty ? interfaceText("未配置") : settings.model.model
        case .downloads: downloads.storedBytes > 0 ? ByteCountFormatter.string(fromByteCount: downloads.storedBytes, countStyle: .file) : nil
        case .about: version
        default: nil
        }
    }

    @ViewBuilder private func destination(_ route: SettingsDestination) -> some View {
        switch route {
        case .account:
            if let portal = LinkBookmarkSyncView.configuredPortal { LinkBookmarkSyncView(portal: portal) }
        case .browsing: BrowserGeneralSettingsView(preferences: browser.preferences)
        case .privacy: AegisProtectionSettingsView()
        case .network: network
        case .region:
            if let tab = browser.activeTab, hostStores.offersWebsiteAcceleration(for: tab) {
                AccessRegionSettingsView(tab: tab)
            }
        case .acceleration:
            if let tab = browser.activeTab, hostStores.offersWebsiteAcceleration(for: tab) {
                WebsiteAccelerationSettingsView(tab: tab)
            }
        case .model: ModelSettingsView()
        case .scripts: WebsiteEnhancementsView(embedded: true, fromSettingsDirectory: true)
        case .downloads:
            Form {
                Button("下载", systemImage: "arrow.down.circle") { showsDownloads = true }
                    .accessibilityIdentifier("settings-download-center")
                DownloadPreferenceControls()
                if TorrentDownloads.canStart(browser) {
                    Section { TorrentPreferenceControls() } header: { Text(interfaceText("BT 下载偏好")) }
                }
            }
            .navigationTitle(route.title).navigationBarTitleDisplayMode(.inline)
        case .reading:
            Form {
                Button(interfaceText("阅读资料库"), systemImage: "books.vertical") { showsLibrary = true }
                    .accessibilityIdentifier("settings-reading-library")
                Picker(interfaceText("默认网页翻译方式"), selection: $settings.pageTranslationMethod) {
                    ForEach(PageTranslationMethod.allCases, id: \.self) { method in
                        Text(verbatim: method.title).tag(method)
                    }
                }
                .accessibilityIdentifier("page-translation-default")
                routeLink(.readingAppearance)
                routeLink(.markdown)
                routeLink(.ocr)
            }.navigationTitle(route.title).navigationBarTitleDisplayMode(.inline)
        case .about: about
        case .addTorrent:
            if TorrentDownloads.canStart(browser) { TorrentDownloadsView(initialURL: nil) }
        case .torrentPreferences:
            Form { TorrentPreferenceControls() }.navigationTitle(route.title).navigationBarTitleDisplayMode(.inline)
        case .fingerprint:
            if let url = browser.activeTab?.url, BrowserPreferences.origin(url) != nil {
                SitePreferenceEditor(preferences: browser.preferences, url: url, focusFingerprint: true)
            } else {
                ProtectionOptionsView(preferences: browser.preferences, focusFingerprint: true)
            }
        case .siteList, .markdown: WebsiteSettingsView(preferences: browser.preferences, markdownOnly: route == .markdown)
        case .siteData: WebsiteDataSettingsView()
        case .ocr: ImageOcrSettingsView()
        case .language: LanguageSettingsView()
        case .usage: AccessUsagePage(isPrivate: browser.profile.isPrivate)
        case .diagnostics: AccessDiagnosticsView()
        case .readingAppearance: ReadingPreferencesView()
        case .filters: ContentFilterSettingsView()
        case .location:
            if let tab = browser.activeTab { SiteLocationPrivacySettingsView(tab: tab) }
        case .security: ProtectionOptionsView(preferences: browser.preferences)
        case .appearance: Form { AppearanceSettings() }.navigationTitle(route.title).navigationBarTitleDisplayMode(.inline)
        case .notices: ThirdPartyNoticesView()
        }
    }

    private func routeLink(_ route: SettingsDestination) -> some View {
        NavigationLink(value: route) { Text(route.title) }.accessibilityIdentifier(route.id)
    }

    private var network: some View {
        Form {
            if let tab = browser.activeTab, hostStores.offersWebsiteAcceleration(for: tab) {
                AccessNetworkCountryLink(tab: tab) { AccessRegionSettingsView(tab: tab) }
                    .accessibilityIdentifier("access-region-link")
                NavigationLink("网站加速", value: SettingsDestination.acceleration)
                    .accessibilityIdentifier("domestic-acceleration-link")
            }
            routeLink(.usage)
            AccessTestNodeOptionsLink(isPrivate: browser.profile.isPrivate)
            AccessReadyBetaNodesLink(isPrivate: browser.profile.isPrivate)
            routeLink(.diagnostics)
        }.navigationTitle(SettingsDestination.network.title).navigationBarTitleDisplayMode(.inline)
    }

    private var about: some View {
        Form {
            Section("关于") {
                Group {
                    SettingsField("应用") {
                        Text(verbatim: Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Aegis Browser")
                    }.accessibilityElement(children: .combine)
                    SettingsField("版本") { Text(verbatim: version) }.accessibilityElement(children: .combine)
                }
                LabeledContent("网页引擎") { Text("系统 WebKit") }
                NavigationLink("开源许可与鸣谢", value: SettingsDestination.notices)
                    .accessibilityIdentifier("third-party-notices-link")
                SettingsColumns {
                    if let website = URL(string: "https://www.gcsa.com/") {
                        Link(destination: website) { SettingsTileLabel("官方网站", symbol: "arrow.up.forward") }
                            .accessibilityIdentifier("aegis-website-link")
                    }
                    if let support = URL(string: "https://www.gcsa.com/about#contact") {
                        Link(destination: support) { SettingsTileLabel("技术支持", symbol: "arrow.up.forward") }
                            .accessibilityIdentifier("aegis-support-link")
                    }
                }.buttonStyle(.plain)
                if let privacyPolicy = URL(string: "https://gist.github.com/GCSA-ToolsTeam/7d8772461740216defce94e5be654cc5") {
                    Link("隐私政策", destination: privacyPolicy)
                        .accessibilityIdentifier("aegis-privacy-policy-link")
                }
#if DEBUG
                Text("开发测试版")
#endif
                Text("私密浏览不自动保存历史和会话。主动保存的收藏、工作区、下载和分析结果会继续保留。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }.navigationTitle(SettingsDestination.about.title).navigationBarTitleDisplayMode(.inline)
    }

    private var version: String {
        let info = Bundle.main.infoDictionary ?? [:]
        return "Ver \(info["CFBundleShortVersionString"] as? String ?? "2.0") (\(info["CFBundleVersion"] as? String ?? "0"))"
    }
}


private struct WebsiteAccelerationSettingsView: View {
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @ObservedObject var tab: BrowserTab
    @State private var refreshSaveFailed = false
    @State private var ruleUpdateRequestRejected = false
    @State private var isVisible = false
    @State private var modeSaveFailed = false
    @State private var pendingOriginalHost: AccessSiteHost?

    private var canEdit: Bool {
        browser.activeTab === tab && hostStores.offersWebsiteAcceleration(for: tab)
    }

    private var ruleUpdatePresentation: GeoSiteRuleUpdatePresentation {
        .init(state: hostStores.ruleUpdateState, awaitsConfirmation: hostStores.ruleUpdateAwaitsConfirmation)
    }

    private var ruleUpdatePaused: Bool {
        guard hostStores.overseasSettings.remotelyPaused, let cache = hostStores.geoSiteCache,
              cache.runtimeStatus == .ready else { return false }
        return cache.ruleUpdateNowContext() == nil
    }

    private var ruleUpdateActionTitle: LocalizedStringKey {
        if ruleUpdatePaused { return "立即更新" }
        return switch hostStores.ruleUpdateState {
        case .interrupted: "继续下载"
        case .failed: "重试"
        default: "立即更新"
        }
    }

    var body: some View {
        Form {
            if canEdit {
                Section {
                    choiceButton("手动", selected: !hostStores.automaticSelected) {
                        do {
                            try hostStores.selectManual(for: tab)
                            modeSaveFailed = false
                        } catch { modeSaveFailed = true }
                    }
                    .accessibilityIdentifier("website-acceleration-manual")
                    NavigationLink {
                        RegionalAccelerationSettingsView(tab: tab)
                    } label: {
                        HStack {
                            Text("自动")
                            Spacer()
                            if hostStores.automaticSelected { Image(systemName: "checkmark").accessibilityHidden(true) }
                        }
                    }
                    .accessibilityAddTraits(hostStores.automaticSelected ? .isSelected : [])
                    .accessibilityIdentifier("website-acceleration-automatic")
                } footer: {
                    if !hostStores.automaticSelected {
                        Text("默认使用原有连接。加载失败时可选择加速重试。")
                    } else if hostStores.websiteSelection?.needsManualRegion == true {
                        Text("请设置网络环境以应用地区规则。")
                    }
                    if !hostStores.offersLocationService {
                        Text("加速服务未配置。")
                            .accessibilityIdentifier("website-acceleration-service-unavailable")
                    }
                    if modeSaveFailed || hostStores.geoSiteStatus == .unsaved {
                        Text("设置未保存，请重试。")
                    }
                }
                if hostStores.geoSiteCache != nil { ruleUpdateSection }
                if let host = hostStores.websiteAccelerationHost(for: tab) {
                    Section {
                        LabeledContent("当前网站", value: host.rawValue)
                        LabeledContent("下次打开时的连接") {
                            switch hostStores.websiteRouteSelection(for: tab) {
                            case .service:
                                Text("使用连接服务")
                            case .original:
                                Text("使用原有连接")
                            case nil:
                                Text("按现有规则选择连接")
                            }
                        }
                        siteButton(.service, title: "使用连接服务", host: host)
                        siteButton(.original, title: "使用原有连接", host: host)
                        siteButton(nil, title: "清除站点选择", host: host)
                    } header: {
                        Text("本站连接")
                    } footer: {
                        Text("站点选择用于此域名的主页面。清除后恢复所选模式和已有隐私设置。")
                    }
                    .alert("关闭本站的位置保护？", isPresented: Binding(
                        get: { pendingOriginalHost != nil },
                        set: { if !$0 { pendingOriginalHost = nil } }
                    ), presenting: pendingOriginalHost) { confirmedHost in
                        Button("取消", role: .cancel) {}
                        Button("使用原有连接", role: .destructive) {
                            guard browser.activeTab === tab, confirmedHost == host else { return }
                            hostStores.setWebsiteRouteChoice(.original, for: tab, displayedHost: confirmedHost)
                        }
                    }
                }
            }
        }
        .localizedNavigationTitle("网站加速")
        .onAppear { isVisible = true }
        .onDisappear { isVisible = false }
        .task(id: canEdit && scenePhase == .active) {
            if canEdit && scenePhase == .active { await hostStores.restoreRuleDownloadStatus() }
        }
        .onChange(of: ruleUpdateAnnouncement) { _, announcement in
            ruleUpdateRequestRejected = false
            if isVisible, canEdit, scenePhase == .active, let announcement {
                AccessibilityNotification.Announcement(announcement).post()
            }
        }
        .onChange(of: browser.tabSelectionRevision) { _, _ in ruleUpdateRequestRejected = false }
    }

    private var ruleUpdateAnnouncement: String? {
        if ruleUpdatePaused {
            return AegisLocalization.string("已启用的海外规则已暂停，暂时无法更新。")
        }
        return ruleUpdatePresentation.announcement
    }

    private var ruleUpdateSection: some View {
        Section {
            SettingsPicker("规则更新周期", selection: Binding(
                get: { hostStores.geoSiteRefreshDays },
                set: { days in
                    do {
                        try hostStores.setGeoSiteRefreshDays(days, for: tab)
                        refreshSaveFailed = false
                    } catch {
                        refreshSaveFailed = true
                    }
                }), value: refreshIntervalLabel(hostStores.geoSiteRefreshDays)) {
                ForEach(AccessGeoSiteRefreshPolicy.supportedDays, id: \.self) { days in
                    Text(LocalizedStringKey(refreshIntervalLabel(days))).tag(days)
                }
            }
            .accessibilityLabel("规则更新周期")
            .accessibilityValue(LocalizedStringKey(refreshIntervalLabel(hostStores.geoSiteRefreshDays)))
            .accessibilityIdentifier("geosite-refresh-interval")
            Button(ruleUpdateActionTitle, action: requestRuleUpdate)
                .disabled(ruleUpdatePresentation.isRunning || !hostStores.canRequestRuleUpdateNow(for: browser))
                .accessibilityIdentifier("geosite-update-now")
            if ruleUpdatePaused {
                Text("已启用的海外规则已暂停，暂时无法更新。")
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("geosite-update-paused")
            } else {
                GeoSiteRuleUpdateFeedback(presentation: ruleUpdatePresentation)
                if hostStores.ruleUpdateExpansionTooLarge {
                    Text("新增范围过大，无法批准。")
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("geosite-update-expansion-too-large")
                }
                if hostStores.canCancelRuleUpdateNow(for: browser) {
                    Button("取消") { hostStores.cancelRuleUpdateNow(for: browser) }
                        .accessibilityIdentifier("geosite-cancel-update")
                }
                if ruleUpdateRequestRejected {
                    Text("暂不可用").foregroundStyle(.secondary)
                }
            }
        } footer: {
            if refreshSaveFailed { Text("设置未保存，请重试。") }
            if hostStores.geoSiteRefreshDays == 7 { Text("为保证规则有效，可能会提前更新。") }
        }
    }

    private func requestRuleUpdate() {
        do {
            try hostStores.requestRuleUpdateNow(for: browser)
            ruleUpdateRequestRejected = false
        } catch {
            ruleUpdateRequestRejected = true
        }
    }

    private func refreshIntervalLabel(_ days: Int) -> String {
        switch days {
        case 1: "每天"
        case 7: "每 7 天"
        default: "每 3 天"
        }
    }

    private func siteButton(_ choice: AccessWebsiteRouteChoice?, title: LocalizedStringKey, host: AccessSiteHost) -> some View {
        choiceButton(title, selected: hostStores.websiteRouteChoice(for: tab) == choice) {
            guard browser.activeTab === tab else { return }
            if choice == .original, hostStores.requiresLocationPrivacy(tab: tab, host: host.rawValue) {
                pendingOriginalHost = host
            } else {
                hostStores.setWebsiteRouteChoice(choice, for: tab, displayedHost: host)
            }
        }
    }

    private func choiceButton(_ title: LocalizedStringKey, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title)
                Spacer()
                if selected { Image(systemName: "checkmark").accessibilityHidden(true) }
            }
            .contentShape(Rectangle())
        }
        .accessibilityLabel(Text(title))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct SiteLocationPrivacySettingsView: View {
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var siteStores: AccessSiteProxyStoreRegistry
    @ObservedObject var tab: BrowserTab

    var body: some View {
        Form {
            if browser.activeTab === tab {
                AccessSiteProxyToggleView(store: siteStores.store(for: tab.websiteDataStore, isPrivate: tab.profile.isPrivate),
                                          url: tab.url, tab: tab, showsConnectionOptions: false)
            } else {
                Text("请先打开网站。")
            }
        }
        .localizedNavigationTitle("隐藏地理位置")
    }
}

extension AccessGeoSiteCategory {
    var displayName: LocalizedStringResource {
        switch self {
        case .debian: "Debian"
        case .douban: "豆瓣"
        case .meituan: "美团"
        }
    }
}

struct WebsiteCategoriesView: View {
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @Environment(\.locale) private var locale
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject var tab: BrowserTab
    var visibleCategories: Set<AccessGeoSiteCategory>?
    @State private var approval: Task<Void, Never>?
    @State private var unsavedApproval: AccessGeoSiteCache.Proposal?

    var body: some View {
        Form {
            if browser.activeTab === tab, let categories = hostStores.websiteCategories(for: tab) {
                Section("分类范围") {
                    ForEach(AccessGeoSiteCategory.allCases.filter { visibleCategories?.contains($0) ?? true }, id: \.self) { category in
                        if category != .debian || categories.selected.contains(.debian) {
                            DisclosureGroup {
                                scopeDetails(category, categories: categories)
                            } label: {
                                Text(verbatim: AegisLocalization.string(category.displayName))
                                    .accessibilityIdentifier("website-acceleration-details-\(category.rawValue)")
                            }
                        }
                    }
                }
            }
        }
        .localizedNavigationTitle("加速分类")
        .navigationBarTitleDisplayMode(.inline)
        .onDisappear { approval?.cancel() }
        .onChange(of: browser.tabSelectionRevision) { _, _ in approval?.cancel() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { approval?.cancel() } }
    }

    @ViewBuilder
    private func scopeDetails(_ category: AccessGeoSiteCategory,
                              categories: AccessHostStoreCoordinator.WebsiteCategories) -> some View {
        switch categories.scopes?[category] {
        case .available(let group, let version):
            LabeledContent("版本", value: version?.release.tag ?? categories.catalogue.tag)
            if let version { expiry(version.expiry) }
            LabeledContent("域名数", value: group.rules.count.formatted(.number.locale(locale)))
            typedRules(group.rules)
        case .withdrawn(let tag):
            LabeledContent("版本", value: tag)
            Text("暂无规则")
        case .expired(_, let version):
            LabeledContent("版本", value: version.release.tag)
            expiry(version.expiry)
            Text("暂不可用")
        case .unavailable:
            Text("暂不可用")
        case nil:
            if let group = categories.catalogue.groups[category] {
                LabeledContent("版本", value: categories.catalogue.tag)
                LabeledContent("域名数", value: group.rules.count.formatted(.number.locale(locale)))
                typedRules(group.rules)
            }
        }
        if let staged = categories.staged[category] {
            stagedDetails(staged, category: category)
        }
    }

    private func expiry(_ date: Date) -> some View {
        LabeledContent("到期时间") { Text(date, format: .dateTime.year().month().day().hour().minute()) }
    }

    @ViewBuilder
    private func stagedDetails(_ staged: AccessGeoSiteCache.StagedScope, category: AccessGeoSiteCategory) -> some View {
        LabeledContent("等待确认", value: staged.release.tag)
            .accessibilityIdentifier("website-acceleration-candidate-\(category.rawValue)")
        expiry(staged.expiry)
        LabeledContent("新增域名数", value: staged.addedRules.count.formatted(.number.locale(locale)))
        if staged.addedRules.count > 32 {
            Text("新增范围过大，无法批准。").font(.footnote)
        } else {
            typedRules(staged.addedRules)
            Text("页面资源随主页面使用同一连接。").font(.footnote).foregroundStyle(.secondary)
            if let proposal = hostStores.websiteCategoryProposal(category, for: browser) {
                Button("批准新增范围") { approve(proposal) }
                    .disabled(approval != nil || scenePhase != .active)
                    .accessibilityIdentifier("website-acceleration-approve-\(category.rawValue)")
                    .onDisappear { approval?.cancel() }
                if unsavedApproval == proposal { Text("设置未保存，请重试。").font(.footnote) }
            }
        }
    }

    private func approve(_ proposal: AccessGeoSiteCache.Proposal) {
        guard approval == nil, scenePhase == .active, browser.activeTab === tab else { return }
        unsavedApproval = nil
        approval = Task { @MainActor in
            let accepted = await hostStores.confirmWebsiteCategory(proposal, for: browser)
            if !accepted, !Task.isCancelled { unsavedApproval = proposal }
            approval = nil
        }
    }

    @ViewBuilder
    private func typedRules(_ rules: [AccessGeoSiteCatalogue.Rule]) -> some View {
        let domains = rules.filter { $0.kind == .domain }
        let exact = rules.filter { $0.kind == .full }
        if !domains.isEmpty {
            Text("含所列域名的子域名。").font(.footnote).foregroundStyle(.secondary)
            domainList(domains)
        }
        if !exact.isEmpty {
            Text("仅匹配所列域名。").font(.footnote).foregroundStyle(.secondary)
            domainList(exact)
        }
    }

    private func domainList(_ rules: [AccessGeoSiteCatalogue.Rule]) -> some View {
        Text(verbatim: rules.map(\.host).joined(separator: "\n"))
            .font(.footnote)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct ImageOcrSettingsView: View {
    @EnvironmentObject private var settings: BrowserSettings
    @State private var draft = ImageOcrConfiguration()
    @State private var message: LocalizedStringKey?

    var body: some View {
        Form {
            Section {
                Picker("服务器兜底", selection: $draft.mode) {
                    ForEach(ImageOcrConfiguration.Mode.allCases, id: \.self) { mode in
                        Text(mode.label).tag(mode)
                    }
                }.accessibilityIdentifier("image-ocr-mode")
                if draft.mode == .custom {
                    TextField("HTTPS 接口地址", text: $draft.endpoint,
                              prompt: Text("https://ocr.example.com/v1/ocr"))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .accessibilityIdentifier("image-ocr-endpoint")
                }
                if draft.mode == .official {
                    if let service = OCRService.configured(for: ImageOcrConfiguration()) {
                        Text(service.destination).foregroundStyle(.secondary)
                    } else {
                        Text("此版本尚未配置 Aegis 服务器。").foregroundStyle(.secondary)
                    }
                }
                if let message { Text(message).accessibilityIdentifier("image-ocr-settings-status") }
            } footer: {
                Text("优先在本机识别。使用服务器时，每次发送前都需要确认。")
            }
        }
        .localizedNavigationTitle("图片文字识别")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("保存") { save() }.accessibilityIdentifier("image-ocr-save")
            }
        }
        .guardSettingsDraft(draft != settings.imageOCR)
        .onAppear { draft = settings.imageOCR }
    }

    private func save() {
        if draft.mode == .custom {
            guard let url = OCRService.httpsEndpoint(draft.endpoint) else {
                message = "请输入以 /v1/ocr 结尾的 HTTPS 接口地址。"
                return
            }
            draft.endpoint = url.absoluteString
        } else {
            draft.endpoint = settings.imageOCR.endpoint
        }
        settings.imageOCR = draft
        message = "设置已保存。"
    }
}

private struct AegisProtectionSettingsView: View {
    @EnvironmentObject private var browser: BrowserSession
    @State private var clearing = false
    @State private var clearingWebsites = false
    @State private var deletingWebsites = false
    @State private var message: AegisLocalizedMessage?

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        Form {
            Section {
                LabeledContent("已保存的网站设置") {
                    Text(verbatim: String(browser.preferences.values.sites.count))
                }
                NavigationLink("网站设置与权限", value: SettingsDestination.siteList)
                    .accessibilityIdentifier("website-settings")
                NavigationLink("网站数据管理", value: SettingsDestination.siteData)
                    .accessibilityIdentifier("website-data-settings")
                if browser.activeTab != nil {
                    NavigationLink("隐藏地理位置", value: SettingsDestination.location)
                        .accessibilityIdentifier("site-location-privacy-link")
                }
            }
            Section("隐私与保护") {
                NavigationLink("保护选项", value: SettingsDestination.security)
                    .accessibilityIdentifier("protection-options")
                NavigationLink("广告与跟踪过滤", value: SettingsDestination.filters)
                    .accessibilityIdentifier("content-filter-settings")
                if let url = browser.activeTab?.url, ["http", "https"].contains(url.scheme ?? ""), !browser.profile.isPrivate {
                    Button(TrackingProtection.isExcepted(url) ? "恢复当前网站的跟踪拦截" : "为当前网站暂停跟踪拦截") {
                        TrackingProtection.setException(!TrackingProtection.isExcepted(url), for: url)
                        browser.activeTab?.reload()
                        message = .resource("已更新当前网站的设置并重新加载。")
                    }
                    Text(url.host ?? "").font(.caption).foregroundStyle(.secondary)
                }
                Text("网址检查基于本地规则，不能保证识别所有风险。网页内容仍由系统 WebKit 加载。")
                    .font(.footnote).foregroundStyle(.secondary)
                Button("清除浏览历史", role: .destructive) { clearing = true }
                Button("清除网站数据", role: .destructive) { clearingWebsites = true }
                    .disabled(browser.profile.isPrivate || deletingWebsites)
            }
            Section {
                NavigationLink {
                    Form { FirebaseControlsView() }
                        .localizedNavigationTitle("诊断与使用分析")
                        .navigationBarTitleDisplayMode(.inline)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("诊断与使用分析")
                        Text("崩溃报告、使用分析与远程诊断配置默认开启，可随时关闭。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .accessibilityIdentifier("firebase-data-collection-details")
            } header: {
                Text("诊断与使用分析")
            }
            if let message { Text(message.text).foregroundStyle(.secondary) }
        }
        .navigationTitle(SettingsDestination.privacy.title)
        .navigationBarTitleDisplayMode(.inline)
        .alert("清除网站数据？", isPresented: $clearingWebsites) {
            Button("清除并关闭普通标签", role: .destructive) {
                deletingWebsites = true
                Task { @MainActor in
                    await browser.clearWebsiteData()
                    deletingWebsites = false
                    message = .resource("网站数据已清除。")
                }
            }
            Button("取消", role: .cancel) { }
        } message: { Text("将关闭普通标签并清除 Cookie、网站存储和缓存。网站登录会退出，收藏和工作区会保留。") }
        .confirmationDialog("清除全部浏览历史？", isPresented: $clearing, titleVisibility: .visible) {
            Button("清除历史", role: .destructive) {
                guard !browser.profile.isPrivate else { return }
                browser.dataStore.clearHistory()
                message = .verbatim(browser.dataStore.history.isEmpty ? AegisLocalization.string("浏览历史已清除。") : AegisLocalization.string("浏览历史未能清除，请重启后重试。"))
            }
        }
    }
}

private struct AccessDiagnosticsView: View {
    @AppStorage(AccessDiagnosticLog.preferenceKey) private var level = AccessDiagnosticLog.defaultLevel.rawValue
    @State private var log = ""
    @State private var unavailable = false
    @State private var persistenceProblem = false
    @State private var clearing = false
    @State private var storageClearing = false
    @State private var clearMessage: String?
    @State private var share: AccessDiagnosticShare?
    @State private var presentedShareURL: URL?
    @State private var archiveCleanupPending = AccessDiagnosticArchive.hasPendingCleanup
    @State private var showShareConfirmation = false
    @State private var errorMessage: String?

    var body: some View {
        Form {
            Section(AegisLocalization.additional("日志级别")) {
                Picker(AegisLocalization.additional("级别"), selection: $level) {
                    Text(AegisLocalization.additional("调试 (debug)")).tag(AccessLogLevel.debug.rawValue)
                    Text(AegisLocalization.additional("信息 (info)")).tag(AccessLogLevel.info.rawValue)
                    Text(AegisLocalization.additional("警告 (warning)")).tag(AccessLogLevel.warning.rawValue)
                    Text(AegisLocalization.additional("错误 (error)")).tag(AccessLogLevel.error.rawValue)
                    Text(AegisLocalization.additional("关闭 (none)")).tag(AccessLogLevel.none.rawValue)
                }
                Text(AegisLocalization.additional("关闭立即生效并清空日志；其他级别在代理核心下次启动时生效。"))
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Section(AegisLocalization.additional("诊断日志")) {
                Text("最近约 256 KB 的诊断日志保存在本机。普通和私密浏览的访问地址均已隐藏。")
                    .font(.footnote).foregroundStyle(.secondary)
                if persistenceProblem {
                    Text(AegisLocalization.additional("磁盘日志读取或保存失败；当前内存日志仍可查看。清理后可重试。"))
                        .foregroundStyle(.secondary)
                }
                if archiveCleanupPending {
                    Text(AegisLocalization.additional("压缩日志的临时文件清理失败。清理成功后可再次分享。"))
                        .foregroundStyle(.secondary)
                    Button(AegisLocalization.additional("重试清理压缩日志"), action: retryArchiveCleanup)
                }
                if unavailable {
                    Text(AegisLocalization.additional("日志接收器不可用；代理仍可使用。请重新启动代理后重试。"))
                        .foregroundStyle(.secondary)
                }
                if log.isEmpty {
                    Text(AegisLocalization.additional("暂无日志")).foregroundStyle(.secondary)
                } else {
                    Text(log).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                        .accessibilityIdentifier("access-diagnostics-log")
                }
                Button(clearing || storageClearing ? AegisLocalization.additional("正在清理…") : AegisLocalization.additional("清理内存和磁盘日志"), action: clearLogs)
                    .disabled(clearing || storageClearing)
                    .accessibilityIdentifier("access-diagnostics-clear")
                if let clearMessage { Text(clearMessage).font(.footnote).foregroundStyle(.secondary) }
                Button(AegisLocalization.additional("压缩并分享")) { showShareConfirmation = true }
                    .disabled(log.isEmpty || archiveCleanupPending || presentedShareURL != nil)
                    .accessibilityIdentifier("access-diagnostics-share")
                    .confirmationDialog("日志包含时间和连接状态。确认压缩并分享？", isPresented: $showShareConfirmation, titleVisibility: .visible) {
                        Button(AegisLocalization.additional("继续分享"), action: prepareShare)
                        Button("取消", role: .cancel) { }
                    }
                if let errorMessage { Text(errorMessage).foregroundStyle(.red) }
            }
        }
        .localizedNavigationTitle("日志诊断")
        .onChange(of: level) { _, value in
            if value == AccessLogLevel.none.rawValue { AccessDiagnosticLog.shared.disableAndClear(); log = "" }
        }
        .task {
            while !Task.isCancelled {
                log = AccessDiagnosticLog.shared.snapshot()
                unavailable = AccessDiagnosticLog.shared.unavailable
                persistenceProblem = AccessDiagnosticLog.shared.persistenceUnavailable
                storageClearing = AccessDiagnosticLog.shared.isClearingStorage
                archiveCleanupPending = AccessDiagnosticArchive.hasPendingCleanup
                try? await Task.sleep(for: .seconds(1))
            }
        }
        .sheet(item: $share, onDismiss: {
            if let url = presentedShareURL { finishShare(url) }
        }) { item in
            AccessDiagnosticShareSheet(url: item.url) { finishShare(item.url) }
        }
    }

    private func prepareShare() {
        do {
            let url = try AccessDiagnosticArchive.createTemporary(snapshot: AccessDiagnosticLog.shared.snapshot())
            errorMessage = nil
            presentedShareURL = url
            share = AccessDiagnosticShare(url: url)
        } catch AccessDiagnosticArchive.ArchiveError.cleanupRequired {
            archiveCleanupPending = true
        } catch AccessDiagnosticArchive.ArchiveError.shareInProgress {
            errorMessage = AegisLocalization.additional("请先结束另一个窗口中的日志分享。")
        } catch {
            errorMessage = AegisLocalization.additional("无法生成压缩日志，请重试。")
        }
    }

    private func finishShare(_ url: URL) {
        guard presentedShareURL == url else { return }
        presentedShareURL = nil
        do {
            try AccessDiagnosticArchive.removeTemporary(url)
        } catch {
            archiveCleanupPending = true
        }
    }

    private func retryArchiveCleanup() {
        do {
            try AccessDiagnosticArchive.retryTemporaryCleanup()
        } catch {
            archiveCleanupPending = true
            return
        }
        archiveCleanupPending = AccessDiagnosticArchive.hasPendingCleanup
    }

    private func clearLogs() {
        clearing = true
        clearMessage = nil
        errorMessage = nil
        Task {
            do {
                try await AccessDiagnosticLog.shared.clearStoredLogs()
                log = AccessDiagnosticLog.shared.snapshot()
                retryArchiveCleanup()
                if !archiveCleanupPending {
                    clearMessage = AegisLocalization.additional("已清理历史日志；新日志仍会继续记录。")
                }
            } catch {
                errorMessage = AegisLocalization.additional("未能删除磁盘日志，请重试。")
            }
            clearing = false
        }
    }
}

private struct AccessDiagnosticShare: Identifiable {
    let id = UUID()
    let url: URL
}

private struct AccessDiagnosticShareSheet: UIViewControllerRepresentable {
    let url: URL
    let finished: @MainActor @Sendable () -> Void
    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        controller.completionWithItemsHandler = { _, _, _, _ in
            Task { @MainActor in finished() }
        }
        return controller
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) { }
}
