import AccessKit
import BrowserKit
import SwiftUI
import UIKit

extension AccessGeoSiteCache.Region {
    var localizedTitle: LocalizedStringKey {
        switch self {
        case .mainland: "中国大陆"
        case .outsideMainland: "中国大陆以外"
        }
    }
}

struct AccessRegionSummary: View {
    let selection: AccessGeoSiteCache.Selection?
    let state: AccessNetworkRegionResolver.State

    var body: some View {
        VStack(alignment: .trailing, spacing: 2) {
            if selection == nil {
                Text("暂不可用")
            } else if selection?.usesAutomaticRegion == true {
                Text("自动检测")
                switch state {
                case .idle: Text("尚未检测")
                case .checking: Text("正在检测")
                case .resolved(let region): Text(region.localizedTitle)
                case .unavailable: Text("无法检测")
                }
            } else {
                Text("手动选择")
                if let region = selection?.region { Text(region.localizedTitle) }
                else { Text("未选择") }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("access-region-status")
    }
}

// Only entry links use this value. Detail/confirmation summaries retain source and scope.
struct AccessNetworkCountryLink<Destination: View>: View {
    @Environment(\.locale) private var locale
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @ObservedObject var tab: BrowserTab
    private let destination: Destination

    init(tab: BrowserTab, @ViewBuilder destination: () -> Destination) {
        self.tab = tab
        self.destination = destination()
    }

    var body: some View {
        let country = AccessNetworkCountryPresentation(countryCode: hostStores.networkCountryCode(for: tab), locale: locale)
        let name = country?.name ?? AegisLocalization.string("全球")
        NavigationLink {
            destination
        } label: {
            LabeledContent("网络环境") {
                Text(verbatim: country?.text ?? AccessNetworkCountryPresentation.globalSymbol + " " + name)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .truncationMode(.tail)
            }
        }
        .accessibilityLabel(Text("网络环境"))
        .accessibilityValue(Text(verbatim: name))
    }
}

private struct AccessRegionChoices: View {
    let selected: AccessGeoSiteCache.Region?
    let choose: (AccessGeoSiteCache.Region) -> Void

    var body: some View {
        ForEach(AccessGeoSiteCache.Region.allCases, id: \.self) { region in
            Button {
                choose(region)
            } label: {
                HStack {
                    Text(region.localizedTitle)
                    Spacer()
                    if selected == region { Image(systemName: "checkmark").accessibilityHidden(true) }
                }
                .contentShape(Rectangle())
            }
            .accessibilityAddTraits(selected == region ? .isSelected : [])
            .accessibilityIdentifier("access-region-" + region.rawValue)
        }
    }
}

struct AccessRegionDraft {
    let source: AccessGeoSiteCache.RegionSource
    let region: AccessGeoSiteCache.Region?
}

private struct AccessRegionBackSwipe: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> Controller { Controller() }
    func updateUIViewController(_ controller: Controller, context: Context) { }

    final class Controller: UIViewController {
        private weak var gesture: UIGestureRecognizer?
        private weak var previousDelegate: (any UIGestureRecognizerDelegate)?
        private var previouslyEnabled = false

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            guard let navigationController, navigationController.viewControllers.count > 1,
                  let gesture = navigationController.interactivePopGestureRecognizer else { return }
            if self.gesture !== gesture {
                restoreGesture()
                self.gesture = gesture
                previousDelegate = gesture.delegate
                previouslyEnabled = gesture.isEnabled
            }
            gesture.delegate = nil
            gesture.isEnabled = true
        }

        override func viewDidDisappear(_ animated: Bool) {
            super.viewDidDisappear(animated)
            restoreGesture()
        }

        private func restoreGesture() {
            if let gesture, gesture.delegate == nil {
                gesture.delegate = previousDelegate
                gesture.isEnabled = previouslyEnabled
            }
            gesture = nil
            previousDelegate = nil
        }
    }
}

private struct AccessRegionDetectionDisclosure: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("GCSA 会看到当前网络的公网 IP。使用系统 VPN 时，检测到的是 VPN 出口。")
            Text("自动检测无需设备定位权限。")
        }
    }
}

struct AccessRegionSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.layoutDirection) private var layoutDirection
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @ObservedObject var tab: BrowserTab
    var initialDraft: AccessRegionDraft?
    var stageChange: ((AccessRegionDraft) -> Void)?
    var didCommit: ((AccessGeoSiteCache.Selection, AccessGeoSiteCache.Selection) -> Void)?
    @State private var edit: AccessHostStoreCoordinator.RegionEdit?
    @State private var source: AccessGeoSiteCache.RegionSource = .automatic
    @State private var region: AccessGeoSiteCache.Region?
    @State private var saveFailed = false
    @State private var editIsStale = false

    var body: some View {
        Form {
            if browser.activeTab === tab, let edit {
                Section {
                    sourceChoice(.automatic, title: hostStores.showsNetworkRegionBeta ? "自动检测 Beta" : "自动检测")
                    sourceChoice(.manual, title: "手动选择")
                } footer: {
                    AccessRegionDetectionDisclosure()
                }
                Section {
                    if source == .automatic {
                        if edit.selection.usesAutomaticRegion {
                            AccessRegionSummary(selection: edit.selection, state: hostStores.networkRegionState)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Button("重新检测") {
                                withRevalidatedEdit { hostStores.retryNetworkRegion(for: $0, browser: browser) }
                            }
                            .disabled(!canDetect)
                            .accessibilityIdentifier("access-region-retry")
                        } else {
                            Text("检测一次仅预览结果，不保存设置。")
                                .foregroundStyle(.secondary)
                                .accessibilityIdentifier("access-region-preview-disclosure")
                            AccessRegionSummary(selection: previewSelection(edit.selection),
                                                state: hostStores.regionPreviewState(for: edit))
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Button("检测一次") {
                                withRevalidatedEdit { hostStores.previewRegion(for: $0, browser: browser) }
                            }
                            .disabled(!canDetect)
                            .accessibilityIdentifier("access-region-preview")
                        }
                        if hostStores.isRegionDetectionBlockedByLocationProtection(for: tab) {
                            Text("为保护此网站的位置隐私，请在普通新标签页检测，或手动选择网络环境。")
                                .foregroundStyle(.secondary)
                                .accessibilityIdentifier("access-region-detection-blocked")
                        }
                    } else {
                        AccessRegionChoices(selected: region) { choice in
                            region = choice
                        }
                    }
                } footer: {
                    if source == .manual { Text("港澳台请选择中国大陆以外。") }
                    if stageChange != nil {
                        Text("此处确认只暂存选择，请在「检查并应用」中确认保存。")
                    } else if source == .automatic && !edit.selection.usesAutomaticRegion {
                        Text("保存自动检测后，符合条件时会自动检测。")
                    }
                }
            }
            if editIsStale {
                Section {
                    Text("设置已更改，请重新查看。")
                        .accessibilityIdentifier("access-region-stale-error")
                    Text("请取消并重新打开网络环境设置。")
                }
            } else if saveFailed {
                Text("设置未保存，请重试。").accessibilityIdentifier("access-region-save-error")
            }
        }
        .localizedNavigationTitle("网络环境")
        .navigationBarBackButtonHidden(true)
        .background {
            if UIDevice.current.userInterfaceIdiom != .pad {
                AccessRegionBackSwipe().frame(width: 0, height: 0)
            }
        }
        .overlay(alignment: .leading) {
            // iPad 设置浮层的前缘位于屏幕内部，系统的屏幕边缘手势收不到这段拖动。
            if UIDevice.current.userInterfaceIdiom == .pad {
                Color.clear.frame(width: 16)
                    .accessibilityHidden(true)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 20).onEnded { drag in
                        let distance = layoutDirection == .rightToLeft ? -drag.translation.width : drag.translation.width
                        if distance >= 80 && distance > 2 * abs(drag.translation.height) { dismiss() }
                    })
            }
        }
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("取消") { dismiss() }.accessibilityIdentifier("access-region-cancel")
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("确认", action: save)
                    .disabled(!canSave)
                    .accessibilityIdentifier("access-region-confirm")
            }
        }
        .onAppear {
            hostStores.setRegionSettingsVisible(true, window: browser.standardProfileID)
            guard edit == nil else { return }
            do {
                let draft = try hostStores.beginRegionEdit(for: browser)
                edit = draft
                source = initialDraft?.source ?? draft.selection.regionSource ?? .manual
                region = initialDraft?.region ?? draft.selection.region
            } catch { saveFailed = true }
        }
        .onDisappear {
            if let edit { hostStores.cancelRegionEdit(edit, for: browser) }
            hostStores.setRegionSettingsVisible(false, window: browser.standardProfileID)
        }
        .onChange(of: browser.tabSelectionRevision) { _, _ in
            if edit != nil { editIsStale = true }
        }
    }

    private var canInteract: Bool {
        scenePhase == .active && !editIsStale && browser.activeTab === tab
            && hostStores.isRegionEditWindowForeground(browser.standardProfileID)
    }

    private var canDetect: Bool {
        canInteract && !hostStores.isRegionDetectionBlockedByLocationProtection(for: tab)
    }

    private var canSave: Bool {
        guard let edit, canInteract else { return false }
        guard source != .manual || region != nil else { return false }
        let startingSource = initialDraft?.source ?? edit.selection.regionSource ?? .manual
        let startingRegion = initialDraft?.region ?? edit.selection.region
        return source != startingSource || (source == .manual && region != startingRegion)
    }

    private func sourceChoice(_ choice: AccessGeoSiteCache.RegionSource, title: LocalizedStringKey) -> some View {
        Button {
            if choice == .manual, let edit { hostStores.cancelRegionPreview(edit) }
            source = choice
        } label: {
            HStack {
                Text(title)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer()
                if source == choice { Image(systemName: "checkmark").accessibilityHidden(true) }
            }
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(source == choice ? .isSelected : [])
        .accessibilityIdentifier("access-region-source-" + choice.rawValue)
    }

    private func previewSelection(_ selection: AccessGeoSiteCache.Selection) -> AccessGeoSiteCache.Selection {
        var preview = selection
        preview.regionSource = .automatic
        return preview
    }

    private func save() {
        guard canSave else { return }
        withRevalidatedEdit { edit in
            if let stageChange {
                stageChange(AccessRegionDraft(source: source, region: source == .manual ? region : edit.selection.region))
                hostStores.cancelRegionEdit(edit, for: browser)
            } else {
                let committed = try hostStores.commitRegionEdit(edit, source: source, region: region, for: browser)
                didCommit?(edit.selection, committed)
            }
            saveFailed = false
            dismiss()
        }
    }

    private func withRevalidatedEdit(_ action: (AccessHostStoreCoordinator.RegionEdit) throws -> Void) {
        guard let edit, canInteract else { return }
        do {
            let renewed = try hostStores.revalidateRegionEdit(edit, for: browser)
            self.edit = renewed
            try action(renewed)
        } catch AccessGeoSiteCache.Failure.stale {
            editIsStale = true
            saveFailed = false
        } catch AccessGeoSiteCache.Failure.ineligible {
            // The parent scene may still be reporting the window as inactive.
        } catch { saveFailed = true }
    }
}

struct RegionalAccelerationSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.regionNoticeConfirmationPresented) private var noticeConfirmationPresented
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
    @ObservedObject var tab: BrowserTab
    @State private var scope: AccessOverseasSelection.Mode = .all
    @State private var overseasEnabled = false
    @State private var mainlandEnabled = false
    @State private var overseas: Set<AccessOverseasCategory> = []
    @State private var mainland: Set<AccessGeoSiteCategory> = []
    @State private var confirmation: AccessHostStoreCoordinator.RegionalConfirmation?
    @State private var operation: Task<Void, Never>?
    @State private var message: LocalizedStringKey?
    @State private var populated = false
    @State private var isVisible = false
    @State private var reviewedRegion: AccessGeoSiteCache.Region?
    @State private var lastEditingRegion: AccessGeoSiteCache.Region?
    @State private var reviewedRegionState: AccessNetworkRegionResolver.State = .idle
    @State private var previousRegionState: AccessNetworkRegionResolver.State = .idle
    @State private var previousWebsite: AccessGeoSiteCache.Selection?
    @State private var previousOverseas: AccessOverseasSelection?
    @State private var previousOverseasVersion: String?
    @State private var previousDomesticVersions: [AccessGeoSiteCategory: String] = [:]
    @State private var baselineWebsite: AccessGeoSiteCache.Selection?
    @State private var baselineOverseas: AccessOverseasSelection?
    @State private var initialScope: AccessOverseasSelection.Mode = .all
    @State private var initialOverseasEnabled = false
    @State private var initialMainlandEnabled = false
    @State private var initialOverseas: Set<AccessOverseasCategory> = []
    @State private var initialMainland: Set<AccessGeoSiteCategory> = []
    @State private var pendingRegion: AccessRegionDraft?

    private var canEdit: Bool {
        browser.activeTab === tab && hostStores.offersWebsiteAcceleration(for: tab)
    }

    private var effectiveRegion: AccessGeoSiteCache.Region? {
        guard let selection = displayedSelection else { return nil }
        if !selection.usesAutomaticRegion { return selection.region }
        if case .resolved(let region) = displayedRegionState { return region }
        return nil
    }

    private var displayedSelection: AccessGeoSiteCache.Selection? {
        guard var selection = hostStores.websiteSelection else { return nil }
        if let pendingRegion {
            selection.regionSource = pendingRegion.source
            selection.region = pendingRegion.region
        }
        return selection
    }

    private var displayedRegionState: AccessNetworkRegionResolver.State {
        if pendingRegion?.source == .automatic && hostStores.websiteSelection?.usesAutomaticRegion != true { return .idle }
        return hostStores.networkRegionState
    }

    private var hasScopeChanges: Bool {
        scope != initialScope || overseasEnabled != initialOverseasEnabled || mainlandEnabled != initialMainlandEnabled
            || overseas != initialOverseas || mainland != initialMainland
    }

    private struct ReviewDraft: Equatable {
        let website: AccessGeoSiteCache.Selection
        let overseas: AccessOverseasSelection
    }

    private var reviewDraft: ReviewDraft? {
        guard let selection = hostStores.websiteSelection else { return nil }
        let website = AccessGeoSiteCache.Selection(
            mode: .smart, categories: mainland, region: pendingRegion?.region ?? selection.region,
            automaticScope: scope, mainlandEnabled: mainlandEnabled,
            regionSource: pendingRegion?.source ?? selection.regionSource
        )
        return ReviewDraft(website: website, overseas: .init(enabled: overseasEnabled, mode: scope, categories: overseas))
    }

    private var regionEditor: some View {
        AccessRegionSettingsView(tab: tab, initialDraft: pendingRegion,
                                 stageChange: hasScopeChanges || pendingRegion != nil ? { draft in
            pendingRegion = draft
        } : nil, didCommit: { previous, committed in
            guard var baseline = baselineWebsite,
                  baseline.region == previous.region,
                  baseline.regionSource == previous.regionSource else { return }
            baseline.region = committed.region
            baseline.regionSource = committed.regionSource
            baselineWebsite = baseline
        })
    }

    var body: some View {
        Form {
            if canEdit, hostStores.websiteSelection != nil {
                Section {
                    AccessNetworkCountryLink(tab: tab) {
                        regionEditor
                    }
                    .accessibilityIdentifier("regional-region-link")
                } footer: {
                    if let pendingRegion {
                        HStack {
                            Text("待应用")
                            if pendingRegion.source == .automatic {
                                Text("自动检测")
                            } else {
                                Text("手动选择")
                                if let region = pendingRegion.region { Text(region.localizedTitle) }
                            }
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("regional-region-pending")
                    }
                }
                Section {
                    scopeChoice(.all, title: "全量")
                    scopeChoice(.categories, title: "按分类")
                } header: {
                    Text("加速范围")
                } footer: {
                    Text("跨地区命中规则时加速，同地区优先使用原有连接。")
                }
                if effectiveRegion == .mainland {
                    overseasSection
                } else if effectiveRegion == .outsideMainland {
                    mainlandSection
                } else {
                    Section {
                        Text("请设置网络环境以应用地区规则。")
                        NavigationLink("设置网络环境") { regionEditor }
                            .accessibilityIdentifier("regional-set-network-environment")
                    }
                }
                if hostStores.canFetchOverseasPreview, !hostStores.overseasSettings.remotelyPaused {
                    Section { ruleUpdateRow }
                }
                if hostStores.websiteSelection?.regionalCategoryDraft.contains(.debian) == true {
                    Section {
                        Toggle("Debian", isOn: Binding(get: { mainland.contains(.debian) },
                                                      set: { if $0 { mainland.insert(.debian) } else { mainland.remove(.debian) } }))
                        if hostStores.websiteAccelerationMode == .smart {
                            NavigationLink("分类范围") { WebsiteCategoriesView(tab: tab, visibleCategories: [.debian]) }
                                .accessibilityIdentifier("website-acceleration-debian-categories")
                        }
                    }
                }
                Section {
                    Button(action: prepare) {
                        HStack {
                            Text("检查并应用")
                            if operation != nil && confirmation == nil {
                                Spacer()
                                ProgressView()
                            }
                        }
                    }
                    .disabled(operation != nil || scenePhase != .active || !canReview)
                    .accessibilityIdentifier("regional-review-choice")
                    if let message { Text(message).foregroundStyle(.secondary) }
                }
            }
        }
        .overlay {
            let status = ruleUpdateHUDStatus
            GeoSiteRuleUpdateHUD(status: status) { hostStores.cancelOverseasPreview(for: browser) }
                .allowsHitTesting(status != nil)
        }
        .localizedNavigationTitle("自动")
        .onChange(of: hostStores.websiteSelection, initial: true) { previous, selection in
            if previous?.region != selection?.region || previous?.regionSource != selection?.regionSource {
                invalidateConfirmation()
            }
            if !populated {
                populate(selection)
                populated = selection != nil
            }
        }
        .onChange(of: effectiveRegion, initial: true) { _, region in
            if let region { lastEditingRegion = region }
        }
        .task(id: canEdit && hostStores.canFetchOverseasPreview) {
            if canEdit && hostStores.canFetchOverseasPreview {
                await hostStores.restoreRuleDownloadStatus()
            }
        }
        .onChange(of: ruleUpdatePresentation.announcement) { _, announcement in
            if isVisible, canEdit, scenePhase == .active, confirmation == nil, let announcement {
                AccessibilityNotification.Announcement(announcement).post()
            }
        }
        .onChange(of: reviewDraft) { _, _ in invalidateConfirmation() }
        .onChange(of: browser.tabSelectionRevision) { _, _ in invalidateConfirmation() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { invalidateConfirmation() } }
        .onChange(of: confirmation?.id) { _, id in
            if id != nil { noticeConfirmationPresented.wrappedValue = true }
        }
        .onAppear { isVisible = true }
        .onDisappear {
            isVisible = false
            invalidateConfirmation()
        }
        .sheet(item: $confirmation, onDismiss: {
            noticeConfirmationPresented.wrappedValue = false
            operation?.cancel()
        }) { confirmation in
            confirmationDetails(confirmation)
        }
    }

    private func scopeChoice(_ choice: AccessOverseasSelection.Mode, title: LocalizedStringKey) -> some View {
        Button {
            scope = choice
        } label: {
            HStack {
                Text(title)
                Spacer()
                if scope == choice { Image(systemName: "checkmark").accessibilityHidden(true) }
            }
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(scope == choice ? .isSelected : [])
        .accessibilityIdentifier("regional-scope-" + choice.rawValue)
    }

    private var overseasSection: some View {
        Section {
            Toggle("大陆以外网站", isOn: $overseasEnabled)
                .accessibilityIdentifier("regional-overseas-enabled")
            if !overseasEnabled { Text("此方向尚未启用").foregroundStyle(.secondary) }
            if scope == .categories && overseasEnabled {
                ForEach(AccessOverseasCategory.allCases, id: \.self) { category in
                    Toggle(category.localizedTitle, isOn: Binding(
                        get: { overseas.contains(category) },
                        set: { if $0 { overseas.insert(category) } else { overseas.remove(category) } }
                    ))
                    .accessibilityIdentifier("overseas-category-" + category.rawValue)
                }
            }
            if hostStores.overseasSettings.remotelyPaused { Text("海外加速已暂停。") }
            if hostStores.overseasSettings.awaitingExpansion { Text("等待确认") }
            if let preview = hostStores.overseasPreview {
                NavigationLink("分类范围") {
                    OverseasScopeDetails(version: preview.release, policy: preview.fullPolicy, bundled: preview.bundled,
                                         counts: preview.catalogue.counts, projections: preview.catalogue.hosts,
                                         unused: preview.catalogue.unusedRules)
                        .localizedNavigationTitle("分类范围")
                }
            }
        }
    }

    @ViewBuilder
    private var ruleUpdateRow: some View {
        let showingHUD = ruleUpdateHUDStatus != nil
        if !showingHUD {
            if effectiveRegion != .mainland || !ruleUpdatePresentation.awaitsConfirmation {
                GeoSiteRuleUpdateFeedback(presentation: ruleUpdatePresentation)
            }
            switch ruleUpdatePresentation.state {
            case .idle where hostStores.overseasPreview?.bundled != false:
                Button("检查规则更新", action: fetchOfficialRules)
                    .accessibilityIdentifier("geosite-check-update")
            case .interrupted:
                Button("继续下载", action: fetchOfficialRules)
                    .accessibilityIdentifier("geosite-continue-update")
            case .failed:
                Button("重试", action: fetchOfficialRules)
                    .accessibilityIdentifier("geosite-retry-update")
            default:
                EmptyView()
            }
            if hostStores.canCancelOverseasPreview(for: browser) {
                Button("取消") { hostStores.cancelOverseasPreview(for: browser) }
                    .accessibilityIdentifier("geosite-cancel-update")
            }
        }
    }

    private var ruleUpdatePresentation: GeoSiteRuleUpdatePresentation {
        let state = hostStores.displayedRuleUpdateState
        let finished = state == .updated || state == .current
        return .init(state: state, awaitsConfirmation: finished && hostStores.overseasSettings.awaitingExpansion)
    }

    private var ruleUpdateHUDStatus: GeoSiteRuleUpdateHUD.Status? {
        guard canEdit, scenePhase == .active, confirmation == nil, hostStores.canFetchOverseasPreview,
              !hostStores.overseasSettings.remotelyPaused, hostStores.canCancelOverseasPreview(for: browser) else { return nil }
        switch ruleUpdatePresentation.state {
        case .checking: return .checking
        case .downloading(let received, let total):
            let download = GeoSiteRuleUpdatePresentation.DownloadProgress(received: received, total: total)
            return .downloading(fraction: download.fraction, size: download.size(locale: locale))
        case .verifying: return .verifying
        default: return nil
        }
    }

    private var mainlandSection: some View {
        Section {
            Toggle("中国大陆网站", isOn: $mainlandEnabled)
                .accessibilityIdentifier("regional-mainland-enabled")
            if !mainlandEnabled { Text("此方向尚未启用").foregroundStyle(.secondary) }
            if scope == .categories && mainlandEnabled {
                ForEach(AccessGeoSiteCategory.allCases.filter { AccessGeoSiteCache.Selection.mainlandCategories.contains($0) }, id: \.self) { category in
                    Toggle(String(localized: category.displayName), isOn: Binding(
                        get: { mainland.contains(category) },
                        set: { if $0 { mainland.insert(category) } else { mainland.remove(category) } }
                    ))
                    .accessibilityIdentifier("website-acceleration-category-" + category.rawValue)
                }
            }
            NavigationLink("分类范围") { WebsiteCategoriesView(tab: tab) }
                .accessibilityIdentifier("website-acceleration-categories")
        }
    }

    private func populate(_ selection: AccessGeoSiteCache.Selection?) {
        guard let selection else { return }
        invalidateConfirmation()
        let state = hostStores.overseasSettings
        baselineWebsite = selection
        baselineOverseas = state.selection
        scope = selection.automaticScope
            ?? (state.hasSavedSelection ? state.selection.mode : (selection.mode == .smart ? .categories : .all))
        overseasEnabled = state.hasSavedSelection && state.selection.enabled
        overseas = state.hasSavedSelection ? Set(state.selection.categories) : []
        mainlandEnabled = Self.mainlandWasEnabled(selection)
        if selection.automaticScope == nil && selection.mode == .manual && selection.categories == [.debian] {
            mainland = []
        } else {
            mainland = selection.regionalCategoryDraft
        }
        initialScope = scope
        initialOverseasEnabled = overseasEnabled
        initialMainlandEnabled = mainlandEnabled
        initialOverseas = overseas
        initialMainland = mainland
    }

    private static func mainlandWasEnabled(_ selection: AccessGeoSiteCache.Selection) -> Bool {
        if let enabled = selection.mainlandEnabled { return enabled }
        if selection.automaticScope != nil { return selection.mode == .smart }
        return selection.mode == .smart
            && !selection.categories.intersection(AccessGeoSiteCache.Selection.mainlandCategories).isEmpty
    }

    private var canReview: Bool {
        guard let selection = displayedSelection, !selection.needsManualRegion else { return false }
        guard effectiveRegion != nil || lastEditingRegion != nil else {
            return pendingRegion?.source == .automatic
        }
        return hostStores.automaticSelected || overseasEnabled || mainlandEnabled || mainland.contains(.debian)
    }

    private var configurationStillCurrent: Bool {
        guard let current = hostStores.websiteSelection, let baselineWebsite,
              hostStores.overseasSettings.selection == baselineOverseas else { return false }
        return current == baselineWebsite
    }

    private func fetchOfficialRules() {
        do {
            try hostStores.requestOverseasPreview(for: browser)
            message = nil
        } catch {
            message = "暂不可用"
        }
    }

    private func prepare() {
        guard let selection = hostStores.websiteSelection, let draft = reviewDraft,
              canEdit, canReview, operation == nil, scenePhase == .active else { return }
        guard configurationStillCurrent else {
            message = "设置已更改，请重新查看。"
            return
        }
        let currentRegionAtReview = effectiveRegion
        let regionAtReview = currentRegionAtReview ?? lastEditingRegion
        let regionStateAtReview = displayedRegionState
        let previousRegionStateAtReview = hostStores.networkRegionState
        let savedOverseas = hostStores.overseasSettings
        let oldDomesticVersions = selection.selectedMainlandCategories.reduce(into: [AccessGeoSiteCategory: String]()) { versions, category in
            if case .available(_, let version) = hostStores.geoSiteCache?.view.groups[category] {
                versions[category] = version?.release.tag ?? AccessGeoSiteCatalogue.bundled.tag
            }
        }
        operation = Task { @MainActor in
            defer { operation = nil }
            do {
                let result = try await hostStores.regionalConfirmation(draft.website, overseas: draft.overseas, for: browser,
                                                                       reviewOverseasExpansion: currentRegionAtReview == .mainland)
                try Task.checkCancellation()
                guard hostStores.websiteSelection == selection, reviewDraft == draft else { return }
                reviewedRegion = regionAtReview
                reviewedRegionState = regionStateAtReview
                previousRegionState = previousRegionStateAtReview
                previousWebsite = selection
                previousOverseas = savedOverseas.selection
                previousOverseasVersion = savedOverseas.activeTag
                previousDomesticVersions = oldDomesticVersions
                confirmation = result
                message = nil
            } catch is CancellationError {
                return
            } catch AccessGeoSiteCache.Failure.expansionTooLarge {
                message = "新增范围过大，无法批准。"
            } catch AccessHostStoreCoordinator.RegionalConfirmationFailure.rulesUnavailable {
                message = hostStores.ruleUpdateState.isInterrupted ? "下载已中断"
                    : hostStores.overseasSettings.refreshFailed ? "规则更新失败" : "暂不可用"
            } catch {
                message = "连接暂不可用"
            }
        }
    }

    private func save(_ offer: AccessHostStoreCoordinator.RegionalConfirmation) {
        guard operation == nil, canEdit, scenePhase == .active else { return }
        operation = Task { @MainActor in
            defer { operation = nil }
            do {
                try await hostStores.confirmRegional(offer, for: browser) {
                    canEdit && scenePhase == .active && confirmation?.id == offer.id
                }
                confirmation = nil
                dismiss()
            } catch is CancellationError {
                return
            } catch {
                confirmation = nil
                message = "设置未保存，请重试。"
            }
        }
    }

    private func invalidateConfirmation() {
        operation?.cancel()
        confirmation = nil
    }

    private func confirmationDetails(_ confirmation: AccessHostStoreCoordinator.RegionalConfirmation) -> some View {
        NavigationStack {
            Form {
                Section {
                    if pendingRegion != nil, let previousWebsite {
                        LabeledContent("变更前") {
                            AccessRegionSummary(selection: previousWebsite, state: previousRegionState)
                        }
                    }
                    LabeledContent("网络环境") {
                        AccessRegionSummary(selection: confirmation.website, state: reviewedRegionState)
                    }
                    LabeledContent("加速范围") { Text(confirmation.overseas.mode == .all ? "全量" : "按分类") }
                }
                if reviewedRegion == .mainland || overseasChanged(confirmation) || sharedScopeChanged || confirmation.offer != nil {
                    overseasConfirmation(confirmation)
                }
                if reviewedRegion == .outsideMainland || mainlandChanged(confirmation) || sharedScopeChanged {
                    mainlandConfirmation(confirmation)
                }
                if let previousWebsite,
                   previousWebsite.regionalCategoryDraft.contains(.debian) != confirmation.website.categories.contains(.debian) {
                    Section("Debian") {
                        LabeledContent("变更前") {
                            Text(previousWebsite.regionalCategoryDraft.contains(.debian) ? "已启用" : "未启用")
                        }
                        LabeledContent("变更后") {
                            Text(confirmation.website.categories.contains(.debian) ? "已启用" : "未启用")
                        }
                    }
                }
                if confirmation.website.usesAutomaticRegion {
                    Section {
                        AccessRegionDetectionDisclosure()
                        if pendingRegion?.source == .automatic || reviewedRegion == nil {
                            Text("保存自动检测后，符合条件时会自动检测。")
                        }
                    }
                } else if reviewedRegion == nil {
                    Text("请设置网络环境以应用地区规则。")
                }
            }
            .localizedNavigationTitle("确认启用")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消", action: invalidateConfirmation) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("确认") { save(confirmation) }
                        .disabled(operation != nil)
                        .accessibilityIdentifier("regional-confirm")
                }
            }
            .modifier(RegionChangeNoticeOverlay())
        }
    }

    private var sharedScopeChanged: Bool {
        guard let previousWebsite else { return false }
        let oldScope = previousWebsite.automaticScope ?? previousOverseas?.mode ?? .categories
        return oldScope != scope
    }

    private func overseasChanged(_ confirmation: AccessHostStoreCoordinator.RegionalConfirmation) -> Bool {
        previousOverseas != confirmation.overseas
    }

    private func mainlandChanged(_ confirmation: AccessHostStoreCoordinator.RegionalConfirmation) -> Bool {
        guard let previousWebsite else { return false }
        return Self.mainlandChanged(from: previousWebsite, to: confirmation.website)
    }

    static func mainlandChanged(from previousWebsite: AccessGeoSiteCache.Selection,
                                to website: AccessGeoSiteCache.Selection) -> Bool {
        let wasEnabled = mainlandWasEnabled(previousWebsite)
        let oldCategories = previousWebsite.categories.intersection(AccessGeoSiteCache.Selection.mainlandCategories)
        let newCategories = website.categories.intersection(AccessGeoSiteCache.Selection.mainlandCategories)
        return wasEnabled != mainlandWasEnabled(website) || oldCategories != newCategories
            || previousWebsite.selectedMainlandCategories != website.selectedMainlandCategories
    }

    private func overseasConfirmation(_ confirmation: AccessHostStoreCoordinator.RegionalConfirmation) -> some View {
        Section("大陆以外网站") {
            let offeredSelection = confirmation.offer?.selection ?? confirmation.overseas
            if (sharedScopeChanged || overseasChanged(confirmation)), let previousOverseas {
                Text("变更前").accessibilityIdentifier("regional-confirm-overseas-before")
                if previousOverseas.enabled {
                    Text(previousOverseas.mode == .all ? "全量" : "按分类")
                    if let previousOverseasVersion { LabeledContent("版本", value: previousOverseasVersion) }
                    if previousOverseas.mode == .categories {
                        if previousOverseas.categories.isEmpty { Text("未选择") }
                        ForEach(previousOverseas.categories, id: \.self) { Text($0.localizedTitle) }
                    }
                } else { Text("未启用") }
                Text("变更后").accessibilityIdentifier("regional-confirm-overseas-after")
            }
            if offeredSelection.enabled {
                Text(offeredSelection.mode == .all ? "全量" : "按分类")
                if let version = confirmation.offer?.release ?? confirmation.overseasVersion {
                    LabeledContent("版本", value: version)
                } else {
                    Text("暂不可用")
                }
                if offeredSelection.mode == .categories {
                    if offeredSelection.categories.isEmpty { Text("未选择") }
                    ForEach(offeredSelection.categories, id: \.self) { Text($0.localizedTitle) }
                }
            } else { Text("未启用") }
            if let offer = confirmation.offer {
                NavigationLink("分类范围") {
                    OverseasScopeDetails(version: offer.release, policy: offer.policy, bundled: offer.bundled,
                                         addedRules: offer.newRules, removedExclusions: offer.removedExclusions)
                        .localizedNavigationTitle("分类范围")
                }
            }
        }
    }

    private func mainlandConfirmation(_ confirmation: AccessHostStoreCoordinator.RegionalConfirmation) -> some View {
        Section("中国大陆网站") {
            if (sharedScopeChanged || mainlandChanged(confirmation)), let previousWebsite {
                Text("变更前").accessibilityIdentifier("regional-confirm-mainland-before")
                if Self.mainlandWasEnabled(previousWebsite) {
                    Text(previousWebsite.automaticScope == .all ? "全量" : "按分类")
                    if previousWebsite.selectedMainlandCategories.isEmpty { Text("未选择") }
                    ForEach(AccessGeoSiteCategory.allCases.filter { previousWebsite.selectedMainlandCategories.contains($0) }, id: \.self) { category in
                        LabeledContent {
                            if let version = previousDomesticVersions[category] { Text(verbatim: version) }
                            else { Text("暂不可用") }
                        } label: { Text(String(localized: category.displayName)) }
                    }
                } else {
                    Text("未启用").accessibilityIdentifier("regional-confirm-mainland-before-disabled")
                }
                Text("变更后").accessibilityIdentifier("regional-confirm-mainland-after")
            }
            if confirmation.website.mainlandEnabled != false {
                Text(confirmation.website.automaticScope == .all ? "全量" : "按分类")
                if confirmation.website.selectedMainlandCategories.isEmpty { Text("未选择") }
                ForEach(AccessGeoSiteCategory.allCases.filter { confirmation.website.selectedMainlandCategories.contains($0) }, id: \.self) { category in
                    LabeledContent {
                        if let version = confirmation.domesticVersions[category] { Text(verbatim: version) }
                        else { Text("暂不可用") }
                    } label: { Text(String(localized: category.displayName)) }
                }
            } else {
                Text("未启用").accessibilityIdentifier("regional-confirm-mainland-after-disabled")
            }
        }
    }
}

private struct OverseasScopeDetails: View {
    let version: String
    let policy: AccessOverseasCatalogue.Policy
    var bundled = false
    var counts: AccessOverseasCatalogue.Counts?
    var projections: [AccessOverseasCategory: Set<String>] = [:]
    var unused: [AccessOverseasCatalogue.UnusedRule] = []
    var addedRules: [AccessOverseasCatalogue.Record] = []
    var removedExclusions: [AccessOverseasCatalogue.Record] = []
    @State private var search = ""

    var body: some View {
        List {
            Section {
                LabeledContent("版本", value: version)
                if bundled { Text("内置规则") }
                if let counts {
                    LabeledContent("来源规则", value: counts.source.formatted())
                    LabeledContent("通过主机校验", value: counts.admitted.formatted())
                    LabeledContent("分类入口", value: projections.values.reduce(0) { $0 + $1.count }.formatted())
                }
                LabeledContent("范围", value: policy.rules.count.formatted())
                LabeledContent("例外规则", value: policy.exclusions.count.formatted())
            }
            if !addedRules.isEmpty { rows(addedRules, title: "新增范围") }
            if !removedExclusions.isEmpty { rows(removedExclusions, title: "取消的例外") }
            ForEach(AccessOverseasCategory.allCases, id: \.self) { category in
                let hosts = (projections[category] ?? []).sorted().filter(includes)
                if !hosts.isEmpty {
                    Section(category.localizedTitle) {
                        ForEach(hosts, id: \.self) { Text(verbatim: $0) }
                    }
                }
            }
            rows(policy.rules, title: "范围")
            rows(policy.exclusions, title: "例外规则")
            if !unused.isEmpty {
                let results = unused.filter { includes($0.value) }
                Section("未采用的规则") {
                    ForEach(Array(results.enumerated()), id: \.offset) { _, row in
                        LabeledContent {
                            Text(row.reason == .hostRejected ? "主机校验未通过" : "未支持的规则")
                        } label: { Text(verbatim: row.value) }
                    }
                }
            }
        }
        .searchable(text: $search, prompt: "搜索")
    }

    private func rows(_ rules: [AccessOverseasCatalogue.Record], title: LocalizedStringKey) -> some View {
        Section(title) {
            ForEach(rules.filter { includes($0.value) }, id: \.self) { rule in
                LabeledContent {
                    switch rule.kind {
                    case .domain: Text("包含子域名")
                    case .full: Text("仅匹配所列域名。")
                    case .keyword: Text("关键词")
                    case .regexp: Text("未支持的规则")
                    }
                } label: { Text(verbatim: rule.value) }
            }
        }
    }

    private func includes(_ value: String) -> Bool {
        search.isEmpty || value.localizedCaseInsensitiveContains(search)
    }
}

private extension AccessOverseasCategory {
    var localizedTitle: LocalizedStringKey {
        switch self {
        case .video: "视频与直播"
        case .ai: "AI 工具"
        case .web: "网页与搜索"
        case .social: "社交与通讯"
        case .news: "新闻资讯"
        case .development: "开发与代码"
        case .reference: "百科与学术"
        case .cloud: "办公与网盘"
        }
    }
}
