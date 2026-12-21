import AegisPolicyKit
import AgentKit
import BrowserKit
import SwiftUI
import UniformTypeIdentifiers

struct TextReportDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.plainText] }
    var text: String
    init(text: String) { self.text = text }
    init(configuration: ReadConfiguration) throws { text = String(data: configuration.file.regularFileContents ?? Data(), encoding: .utf8) ?? "" }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: Data(text.utf8)) }
}

struct PageAssistantView: View {
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var settings: BrowserSettings
    @EnvironmentObject private var tasks: AssistantTaskStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State var startWithTranslation = false
    @StateObject private var model = PageAssistantModel()
    @State private var showingBookmarks = false
    @State private var export = false
    @State private var showingHistory = false
    @State private var showingOperations = false
    @State private var showingScripts = false
    @State private var confirmsPrivateSave = false
    @State private var confirmsPrivateExport = false
    @FocusState private var goalFocused: Bool

    @State private var showingSources = false
    @State private var template: String?
    @State private var showingPreview = false
    @State private var showJump = false
    @State private var detent: PresentationDetent = .large
    @Environment(\.locale) private var localizationLocale
    @Environment(\.verticalSizeClass) private var height
    @Environment(\.dynamicTypeSize) private var typeSize

    private var configured: Bool {
        (try? settings.model.validatedURL()) != nil &&
        !settings.model.model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        let _ = localizationLocale
        NavigationStack {
            conversation
            .localizedNavigationTitle("AI 助手")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .topBarLeading) {
                    Button("任务记录与继续", systemImage: "clock.arrow.circlepath") {
                        goalFocused = false
                        showingHistory = true
                    }.accessibilityIdentifier("assistant-history")
                    Button("任务中心", systemImage: "square.grid.2x2") {
                        goalFocused = false
                        showingBookmarks = true
                    }.disabled(model.busy).accessibilityIdentifier("bookmark-organizer")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { model.cancel(); dismiss() }
                }
            }
            .sheet(isPresented: $showingSources) { sourceSelection }
            .confirmationDialog(interfaceText("要怎样使用模板？"),
                                isPresented: Binding(get: { template != nil }, set: { if !$0 { template = nil } }),
                                titleVisibility: .visible) {
                if let text = template {
                    Button(interfaceText("追加到草稿")) { model.applyTemplate(text) }
                    Button(interfaceText("替换草稿"), role: .destructive) { model.applyTemplate(text, replacing: true) }
                }
                Button("取消", role: .cancel) {}
            }
            .sheet(isPresented: $showingHistory) {
                AssistantHistoryView(model: model, privateMode: browser.profile.isPrivate) { record in
                    model.restore(record)
                    showingHistory = false
                }
            }
            .sheet(isPresented: $showingBookmarks) {
                // 整理的是已保存的普通收藏，不把私密页面或私密任务身份交给持久化执行器。
                AgentCenterView(currentURL: browser.profile.isPrivate ? nil : browser.activeTab?.url,
                                profileID: browser.standardProfileID, isPrivateProfile: false,
                                dataStore: browser.dataStore, choosePageGoal: choosePageGoal)
            }
            .sheet(isPresented: $showingOperations) { BrowserOperationsView() }
            .sheet(isPresented: $showingScripts) {
                UserScriptEditor(store: browser.enhancements, tab: browser.activeTab, record: nil, imported: nil, focusGoal: true)
            }
            .sheet(isPresented: Binding(get: { model.consent != nil }, set: { if !$0 { model.dismissConsent() } })) {
                if let consent = model.consent { confirmation(consent) }
            }
            .alert("保存私密分析结果？", isPresented: $confirmsPrivateSave) {
                Button("确认保存") { model.saveResult() }
                Button("取消", role: .cancel) { }
            } message: { Text("任务目标、来源网址和回答会加密保存在任务记录中，退出私密浏览后仍然保留。") }
            .alert("导出私密分析结果？", isPresented: $confirmsPrivateExport) {
                Button("继续导出") { export = true }
                Button("取消", role: .cancel) { }
            } message: { Text("回答和来源网址会写入你选择的文件，退出私密浏览后仍然保留。") }
            .fileExporter(isPresented: $export, document: TextReportDocument(text: model.report), contentType: .plainText,
                          defaultFilename: AegisLocalization.additional("Aegis 研究结果")) { result in
                if case let .failure(failure) = result { model.error = failure }
            }
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .background(AssistantSceneAttachment(lifetime: model.lifetime).frame(width: 0, height: 0))
        .onAppear {
            model.attach(browser: browser, settings: settings, tasks: tasks)
            if startWithTranslation {
                startWithTranslation = false
                proposeTranslation()
            }
        }
        .onDisappear { model.revoke(clearSources: true) }
        .onChange(of: browser.profile) { _, _ in model.revoke(clearSources: true); dismiss() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { model.revoke(clearSources: true) } }
        .onChange(of: model.status) { _, value in
            if UIAccessibility.isVoiceOverRunning && value != "准备中" { UIAccessibility.post(notification: .announcement, argument: AegisLocalization.string(value)) }
        }
    }


    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if model.busy || model.error != nil || !model.output.isEmpty ||
                        !model.snapshots.isEmpty || model.status != "准备中" {
                        if let error = model.error {
                            Label(error.localizedDescription, systemImage: "exclamationmark.triangle")
                                .foregroundStyle(.red).accessibilityIdentifier("assistant-error")
                        } else {
                            Label(AegisLocalization.string(model.status), systemImage: model.busy ? "hourglass" : "checkmark.circle")
                                .font(.subheadline).accessibilityIdentifier("assistant-status")
                        }
                    }
                    if !model.output.isEmpty { result.id("answer") }
                    if typeSize.isAccessibilitySize && !model.busy { question }
                    if !goalFocused || (height != .compact && !typeSize.isAccessibilitySize) {
                        context
                        if browser.profile.isPrivate {
                            Text("私密分析只在本次界面保留，不自动保存任务、来源网址或回答。发送前会说明模型服务；主动保存或导出后，结果会保留在设备上。")
                                .font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("private-assistant-notice")
                        }
                    }
                    if !model.busy {
                        if !typeSize.isAccessibilitySize { question }
                        templates
                    }
                    if !model.snapshots.isEmpty { preview }
                    if let storageError = tasks.storageError { Text(storageError).foregroundStyle(.red) }
                    if !model.selected.isEmpty && model.snapshots.isEmpty {
                        Text("只读取所选页面的正文，不读取输入框、密码或 Cookie。此步骤不联系模型服务。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    Divider()
                    Button("浏览器操作与工作流", systemImage: "list.bullet.clipboard") { showingOperations = true }
                        .disabled(model.busy).accessibilityIdentifier("browser-operations")
                    Button(AegisLocalization.additional("为当前网站编写脚本"), systemImage: "curlybraces") { showingScripts = true }
                        .disabled(model.busy)
                }
                .frame(maxWidth: 680, alignment: .leading)
                .padding(.horizontal, 18).padding(.vertical, 12)
                .frame(maxWidth: .infinity)
            }
            .accessibilityIdentifier("assistant-scroll")
            .scrollDismissesKeyboard(.interactively)
            .background(Color(uiColor: .systemGroupedBackground))
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack {
                    if showJump && !model.output.isEmpty {
                        Button(interfaceText("查看新回答"), systemImage: "arrow.up") {
                            showJump = false
                            proxy.scrollTo("answer", anchor: .top)
                        }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    }
                    if model.outputComplete && !goalFocused {
                        Button(interfaceText("继续提问"), systemImage: "square.and.pencil") {
                            if model.goal == model.resultGoal { model.goal = "" }
                            proxy.scrollTo("goal", anchor: .center)
                            goalFocused = true
                        }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    }
                    primaryAction
                        .buttonStyle(.borderedProminent).controlSize(.large)
                        .tint(Color.browserAction)
                        .frame(maxWidth: .infinity)
                    if goalFocused {
                        Button("完成", systemImage: "keyboard.chevron.compact.down") { goalFocused = false }
                            .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 6).background(.bar)
            }
            .onChange(of: model.output.isEmpty) { _, empty in
                if empty { showJump = false }
                else if !showJump { proxy.scrollTo("answer", anchor: .top) }
            }
            .onScrollPhaseChange { _, phase in
                if phase == .interacting && model.busy { showJump = true }
            }
            .onChange(of: goalFocused) { _, active in
                if active { detent = .large; proxy.scrollTo("goal", anchor: .center) }
            }
        }
    }

    private var question: some View {
        TextField(interfaceText("希望我做什么？"), text: $model.goal, prompt: Text(verbatim: ""), axis: .vertical)
            .lineLimit(height == .compact ? 1...3 : 2...6)
            .visibleHint(interfaceText("希望我做什么？"), whenEmpty: model.goal.isEmpty)
            .padding(12).background(.background, in: RoundedRectangle(cornerRadius: 14))
            .accessibilityIdentifier("assistant-goal").focused($goalFocused).id("goal")
    }

    private var context: some View {
        VStack(alignment: .leading, spacing: 4) {
            if configured || (!model.selected.isEmpty && model.snapshots.isEmpty) {
                NavigationLink {
                    ModelSettingsView()
                } label: {
                    HStack {
                        Label(configured ? settings.model.model : interfaceText("未配置模型"), systemImage: "slider.horizontal.3")
                            .lineLimit(2).truncationMode(.middle)
                        Spacer()
                        if browser.profile.isPrivate { Image(systemName: "lock.fill").accessibilityLabel(Text(AegisLocalization.additional("私密浏览"))) }
                        Image(systemName: "chevron.forward").font(.caption).accessibilityHidden(true)
                    }.frame(minHeight: 44)
                }.disabled(model.busy).accessibilityIdentifier("assistant-model-settings")
            } else {
                Label(interfaceText("未配置模型"), systemImage: browser.profile.isPrivate ? "lock.fill" : "slider.horizontal.3")
                    .font(.footnote).foregroundStyle(.primary.opacity(0.72))
                    .accessibilityIdentifier("assistant-model-missing")
            }
            HStack {
                Button {
                    goalFocused = false
                    showingSources = true
                } label: {
                    let titles = browser.visibleTabs.filter { model.selected.contains($0.id) }.compactMap { $0.url?.host }
                    HStack {
                        Image(systemName: "plus.circle")
                        Text(titles.isEmpty ? interfaceText("添加资料") : titles.joined(separator: " · "))
                            .lineLimit(2).truncationMode(.middle)
                        Spacer()
                        Text(verbatim: "\(model.selected.count)/5").monospacedDigit()
                    }.frame(minHeight: 44).contentShape(Rectangle())
                }.accessibilityIdentifier("assistant-sources")
                if model.selected.count == 1, let id = model.selected.first {
                    Button(interfaceText("移除资料"), systemImage: "xmark.circle") { model.select(id, included: false) }
                        .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                }
            }.disabled(model.busy).font(.subheadline)
            if model.selected.isEmpty && !browser.visibleTabs.contains(where: { PageAssistantModel.supports($0) }) {
                Text(interfaceText("打开网页后可添加资料，也可以直接提问。")).font(.footnote)
                    .foregroundStyle(.primary.opacity(0.72)).accessibilityIdentifier("assistant-no-page")
            }
        }
    }

    @ViewBuilder private var primaryAction: some View {
        if model.busy {
            Button("取消任务", role: .cancel) { model.cancel() }.accessibilityIdentifier("cancel-assistant")
        } else if !model.selected.isEmpty && model.snapshots.isEmpty {
            Button("读取所选页面") { goalFocused = false; model.readPages() }
                .disabled(!browser.agentIsAvailable).accessibilityIdentifier("read-pages")
        } else if !configured {
            NavigationLink { ModelSettingsView() } label: { Text(interfaceText("配置模型")) }
                .accessibilityIdentifier("assistant-configure")
        } else {
            Button {
                goalFocused = false
                model.requestConsent()
            } label: {
                if model.error != nil { Text("重新确认并重试") }
                else if model.snapshots.isEmpty { Text(interfaceText("预览问题")) }
                else { Text("使用模型分析") }
            }
            .disabled(!browser.agentIsAvailable || model.resolvedGoal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier(model.error == nil ? "analyze-pages" : "retry-model-request")
        }
    }

    private func confirmation(_ consent: PageAssistantModel.Consent) -> some View {
        NavigationStack {
            Form {
                Section("模型服务") {
                    Text(verbatim: consent.configuration.model).bold()
                    Text(verbatim: consent.configuration.endpoint).font(.callout).textSelection(.enabled)
                    if browser.profile.isPrivate {
                        Text(interfaceText("你正在私密浏览。模型服务可能保留请求或回答。浏览器不会自动保存本次记录。"))
                            .accessibilityIdentifier("private-model-send-notice")
                    }
                    Text(interfaceText("仅本次发送以下内容，服务可能收费。网页操作需另行授权。"))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section("发送前预览") {
                    if consent.sources.isEmpty { Text(interfaceText("仅发送问题，不读取网页。")) }
                    else {
                        ForEach(consent.sources) { source in
                            Text(verbatim: source.url.host ?? "").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Text(verbatim: consent.preview).textSelection(.enabled).accessibilityIdentifier("assistant-send-preview")
                    Text("检测到的个人信息会脱敏；发现密钥或登录令牌会停止发送。请仍检查预览内容。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button("确认发送") { model.send() }.buttonStyle(.borderedProminent).controlSize(.large)
                    .tint(Color.browserAction)
                    .accessibilityIdentifier("confirm-model-send").padding(8).frame(maxWidth: .infinity).background(.bar)
            }
            .localizedNavigationTitle("将资料发送给模型？").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button("取消") { model.dismissConsent() }
            } }
        }
    }

    private var templates: some View {
        HStack(spacing: 12) {
            if !typeSize.isAccessibilitySize {
                Button("摘要") { propose(AegisLocalization.string("总结主要内容，并给出来源引用。")) }
                Button("翻译", action: proposeTranslation)
            }
            Menu {
                if typeSize.isAccessibilitySize {
                    Button("摘要") { propose(AegisLocalization.string("总结主要内容，并给出来源引用。")) }
                    Button("翻译", action: proposeTranslation)
                }
                Button("研究比较") { choosePageGoal(.research) }
                Button("商品比较") { choosePageGoal(.shopping) }
            } label: { Image(systemName: "ellipsis.circle").accessibilityLabel(Text("更多")) }
            if model.canUndoTemplate {
                Button("撤销", systemImage: "arrow.uturn.backward") { model.undoTemplate() }
                    .labelStyle(.iconOnly).accessibilityIdentifier("assistant-template-undo")
            }
        }.buttonStyle(.bordered).controlSize(.large).frame(minHeight: 44)
    }

    private func proposeTranslation() {
        propose(AegisLocalization.string("将正文完整翻译为简体中文；如果篇幅过长，请明确标注未完成的范围。"))
    }

    private func propose(_ text: String) {
        if model.hasCustomDraft { template = text }
        else { model.applyTemplate(text) }
    }

    private func choosePageGoal(_ kind: AgentWorkflowKind) {
        switch kind {
        case .research:
            propose(AegisLocalization.string("比较所选来源的观点、证据和分歧，逐项引用，说明资料不足之处。"))
        case .shopping:
            propose(AegisLocalization.string("比较所选页面的商品、价格和规格，列出来源；说明未知的运费、库存和时效。"))
        case .browserManager, .safeDownload:
            break
        }
    }

    private var sourceSelection: some View {
        NavigationStack {
            List {
                Section("资料范围（最多 5 个页面）") {
                    ForEach(browser.visibleTabs) { tab in
                        Toggle(isOn: Binding(get: { model.selected.contains(tab.id) }, set: { value in
                            model.select(tab.id, included: value)
                        })) {
                            VStack(alignment: .leading) {
                                Text(tab.title).lineLimit(2)
                                Text(tab.url?.host ?? AegisLocalization.string("起始页")).font(.caption).foregroundStyle(.secondary)
                                if !PageAssistantModel.supports(tab) {
                                    Text(PageSnapshotError.unavailable.localizedDescription).font(.footnote)
                                } else if let issue = model.skipped[tab.id] {
                                    Text(issue).font(.footnote)
                                }
                            }
                        }
                        .accessibilityIdentifier("assistant-source-" + tab.id.uuidString)
                        .disabled(model.busy || (!model.selected.contains(tab.id) &&
                                  (!PageAssistantModel.supports(tab) || model.selected.count >= PageAssistantModel.sourceLimit)))
                    }
                }
            }
            .navigationTitle("\(model.selected.count)/5")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { showingSources = false } }
        }
    }
    private var preview: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(browser.visibleTabs) { tab in
                if let issue = model.skipped[tab.id] {
                    Label([tab.url?.host ?? "", issue].joined(separator: " · "), systemImage: "exclamationmark.triangle")
                        .font(.footnote)
                }
            }
            DisclosureGroup("发送前预览", isExpanded: $showingPreview) {
                ForEach(model.snapshots) { source in
                    DisclosureGroup(PIIScanner.scan(source.title).redacted) {
                        if source.truncated { Text("此页面正文较长，仅使用前 24,000 个字符。").font(.caption).foregroundStyle(.orange) }
                        Text(PIIScanner.scan(source.text).redacted).font(.callout).textSelection(.enabled)
                    }
                }
            }
        }
    }
    private var result: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(model.outputComplete ? "分析结果" : "尚未完成的回答").font(.headline)
            Text(model.output).textSelection(.enabled).accessibilityIdentifier("assistant-output")
            Text(model.outputComplete ? (model.snapshots.isEmpty ? interfaceText("回答由 AI 生成，请核实重要信息。") : AegisLocalization.string("AI 生成内容，请结合下方原文核对。")) : AegisLocalization.string("当前内容尚未完成核对，不能保存为完成结果。"))
                .font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("assistant-output-status")
            ForEach(Array(model.snapshots.enumerated()), id: \.element.id) { index, source in
                Button {
                    browser.navigate(address: source.url.absoluteString)
                    dismiss()
                } label: { Label("[\(index + 1)] \(source.title)", systemImage: "link") }
            }
            if model.outputComplete {
                Button("加密保存研究结果") {
                    if browser.profile.isPrivate { confirmsPrivateSave = true } else { model.saveResult() }
                }.accessibilityIdentifier("save-assistant-report")
            }
            Button("导出结果与来源") {
                if browser.profile.isPrivate { confirmsPrivateExport = true } else { export = true }
            }.disabled(!model.outputComplete)
        }
    }
}
