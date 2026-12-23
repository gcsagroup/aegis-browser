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

// 只解释独立、肯定且唯一的英文免票年龄条件。不改写模型输出，不推断票价。
enum AgeBoundary: Equatable {
    case exclusive(Int), inclusive(Int)

    static func checked(source: String, answer: String) -> AgeBoundary? {
        guard !answer.isEmpty,
              let rule = source.firstMatch(of: #/(?i)(?:^|[.!?\n])\s*(?:children|kids|visitors|passengers|guests)\s+(?:aged\s+)?(?:under\s+([1-9]\d?)|([1-9]\d?)\s+and\s+under)\s+(?:enter|travel|ride|are\s+admitted)\s+(?:for\s+)?free(?:[.!](?=\s|$)|$|\n)/#),
              let digits = rule.1 ?? rule.2, let age = Int(digits) else { return nil }
        let rest = source.replacingCharacters(in: rule.range, with: " ")
        guard !rest.contains(#/(?i)\b(?:under|over|ages?|aged|except|exceptions?|unless|excluding|excludes?|restrictions?|only|without|not\s+(?:valid|on|available|applicable|for)|does\s+not\s+apply)\b|\d+\s*(?:[-–—]|to|through)\s*\d+|\d+[- ]years?/#) else { return nil }
        let mentions = answer.matches(of: #/(?i)(?:\bunder\s+|未满\s*|未滿\s*)(\d+)|(\d+)\s*(?:and\s+under\b|[岁歲]及?以下)/#)
        guard !mentions.isEmpty, mentions.allSatisfy({ ($0.1 ?? $0.2) == digits }) else { return nil }
        return rule.1 == nil ? .inclusive(age) : .exclusive(age)
    }
}

struct SourceAgeNote: View {
    let source: String
    let answer: String

    var body: some View {
        if let boundary = AgeBoundary.checked(source: source, answer: answer) {
            Label {
                switch boundary {
                case let .exclusive(age):
                    Text(interfaceText("under \(age) 表示未满 \(age) 岁，不含 \(age) 岁。"))
                case let .inclusive(age):
                    Text(interfaceText("\(age) and under 表示 \(age) 岁及以下，包含 \(age) 岁。"))
                }
            } icon: { Image(systemName: "info.circle") }
            .font(.callout.weight(.medium)).accessibilityIdentifier("source-age-note")
        }
    }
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
    @State private var configuringModel = false
    @State private var template: String?
    @State private var expandedPreview = false
    @State private var expandPreviousAnswer = false
    @State private var showJump = false
    @State private var detent: PresentationDetent = .fraction(0.72)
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
            .navigationDestination(isPresented: $configuringModel) {
                ModelSettingsView { configuringModel = false }
            }
            .onChange(of: configuringModel) { _, active in
                if active {
                    goalFocused = false
                    detent = .large
                } else if model.output.isEmpty && !typeSize.isAccessibilitySize && !browser.profile.isPrivate {
                    detent = .fraction(0.72)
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
        .presentationDetents([.fraction(0.72), .large], selection: $detent)
        .background(AssistantSceneAttachment(lifetime: model.lifetime).frame(width: 0, height: 0))
        .onAppear {
            if typeSize.isAccessibilitySize || browser.profile.isPrivate { detent = .large }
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
            if UIAccessibility.isVoiceOverRunning && value != "准备中" && (value != PageAssistantModel.draftStatus || model.consent == nil) { UIAccessibility.post(notification: .announcement, argument: AegisLocalization.string(value)) }
        }
    }


    private var draftVisible: Bool {
        !model.busy && model.consent == nil && model.output.isEmpty &&
        (model.status == PageAssistantModel.draftStatus ||
         (model.status == "准备中" && !model.goal.isEmpty && !goalFocused))
    }

    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if draftVisible || model.busy || model.error != nil || !model.output.isEmpty ||
                        !model.snapshots.isEmpty || model.status != "准备中" {
                        if let error = model.error {
                            Label(error.localizedDescription, systemImage: "exclamationmark.triangle")
                                .foregroundStyle(.red).accessibilityIdentifier("assistant-error")
                        } else if draftVisible {
                            Label(interfaceText("草稿 · 未发送"), systemImage: "square.and.pencil")
                                .font(.subheadline).accessibilityIdentifier("assistant-status")
                        } else {
                            Label(AegisLocalization.string(model.status), systemImage: model.busy ? "hourglass" : model.outputComplete ? "checkmark.circle" : "info.circle")
                                .font(.subheadline).accessibilityIdentifier("assistant-status")
                        }
                    }
                    if !model.output.isEmpty { result.id("answer") }
                    if !model.outputComplete && !model.busy {
                        if typeSize.isAccessibilitySize || height == .compact { question }
                        if model.output.isEmpty && model.previousAnswer.isEmpty && model.snapshots.isEmpty && !goalFocused && !typeSize.isAccessibilitySize {
                            Text(interfaceText("想了解什么？")).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                        }
                        if !goalFocused || (height != .compact && !typeSize.isAccessibilitySize && model.previousAnswer.isEmpty) {
                            context
                            if browser.profile.isPrivate {
                                Text("私密分析只在本次界面保留，不自动保存任务、来源网址或回答。发送前会说明模型服务；主动保存或导出后，结果会保留在设备上。")
                                    .font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("private-assistant-notice")
                            }
                        }
                        if !model.previousAnswer.isEmpty {
                            Button {
                                expandPreviousAnswer.toggle()
                            } label: {
                                HStack {
                                    Text(interfaceText("上次回答仅供对照，不会随新问题发送。"))
                                    Spacer()
                                    Image(systemName: expandPreviousAnswer ? "chevron.up" : "chevron.down")
                                }.font(.footnote).frame(minHeight: 36)
                            }.accessibilityIdentifier("assistant-expand-previous")
                            Text(verbatim: model.previousAnswer).textSelection(.enabled)
                                .lineLimit(expandPreviousAnswer ? nil : 2)
                                .accessibilityIdentifier("assistant-previous-answer")
                        }
                        if !configured && !model.snapshots.isEmpty { sourceDetails }
                    }
                    if let storageError = tasks.storageError { Text(storageError).foregroundStyle(.red) }
                    if !model.busy && !model.selected.isEmpty && model.snapshots.isEmpty {
                        Text("只读取所选页面的正文，不读取输入框、密码或 Cookie。此步骤不联系模型服务。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: 680, alignment: .leading)
                .padding(.horizontal, 18).padding(.vertical, 12)
                .frame(maxWidth: .infinity)
            }
            .accessibilityIdentifier("assistant-scroll")
            .scrollDismissesKeyboard(.interactively)
            .background(Color(uiColor: .systemGroupedBackground))
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(alignment: .leading, spacing: 8) {
                    if !model.outputComplete && !model.busy && !typeSize.isAccessibilitySize && height != .compact {
                        if model.output.isEmpty && (model.previousAnswer.isEmpty || !goalFocused) { templates }
                        question
                    }
                    HStack {
                        if showJump && !model.output.isEmpty {
                            Button(interfaceText("查看新回答"), systemImage: "arrow.up") {
                                showJump = false
                                proxy.scrollTo("answer", anchor: .top)
                            }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                        }
                        if !model.busy { moreTools }
                        if model.outputComplete {
                            ViewThatFits(in: .horizontal) {
                                HStack { nextQuestionActions }.fixedSize(horizontal: true, vertical: false)
                                VStack { nextQuestionActions }
                            }.frame(maxWidth: .infinity)
                        } else {
                            primaryAction
                                .buttonStyle(.borderedProminent).controlSize(.large)
                                .tint(Color.browserAction)
                                .frame(maxWidth: .infinity)
                        }
                        if goalFocused {
                            Button("完成", systemImage: "keyboard.chevron.compact.down") { goalFocused = false }
                                .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                        }
                    }
                }
                .frame(maxWidth: 680)
                .padding(.horizontal, 16).padding(.vertical, 10)
                .frame(maxWidth: .infinity).background(.bar)
            }
            .onChange(of: model.output.isEmpty) { _, empty in
                if empty { showJump = false }
                else { detent = .large }
                if !empty && !showJump { proxy.scrollTo("answer", anchor: .top) }
            }
            .onScrollPhaseChange { _, phase in
                if phase == .interacting && model.busy { showJump = true }
            }
            .onChange(of: goalFocused) { _, active in
                if active {
                    detent = .large
                    if typeSize.isAccessibilitySize || height == .compact { proxy.scrollTo("goal", anchor: .center) }
                }
            }
        }
    }

    @ViewBuilder private var question: some View {
        if goalFocused || !model.previousAnswer.isEmpty {
            Label(model.selected.isEmpty ? interfaceText("仅发送问题，不读取网页。") : interfaceText("本次问题＋所选网页"),
                  systemImage: model.selected.isEmpty ? "text.bubble" : "globe")
                .font(.footnote).foregroundStyle(.secondary)
                .accessibilityIdentifier("assistant-send-scope")
        }
        TextField(interfaceText("希望我做什么？"), text: $model.goal, prompt: Text(verbatim: ""), axis: .vertical)
            .lineLimit(height == .compact ? 1...3 : 2...4)
            .visibleHint(interfaceText("希望我做什么？"), whenEmpty: model.goal.isEmpty)
            .padding(12).background(.background, in: RoundedRectangle(cornerRadius: 14))
            .accessibilityIdentifier("assistant-goal").focused($goalFocused).id("goal")
    }

    private var context: some View {
        let sources = browser.visibleTabs.filter { model.selected.contains($0.id) }
        let available = browser.visibleTabs.contains { PageAssistantModel.supports($0) }
        return VStack(alignment: .leading, spacing: 6) {
            Picker(interfaceText("资料范围"), selection: Binding(
                get: { !model.selected.isEmpty }, set: chooseScope
            )) {
                Text(interfaceText("只问问题")).tag(false)
                if !sources.isEmpty && (sources.count > 1 || sources.first?.id != browser.activeTab?.id) {
                    Text(interfaceText("已选 \(sources.count) 页")).tag(true)
                } else {
                    Text(interfaceText("结合此页")).tag(true)
                }
            }.pickerStyle(.segmented).disabled(model.busy || !available)
                .accessibilityIdentifier("assistant-scope")
            if !available {
                Text(interfaceText("打开网页后可添加资料，也可以直接提问。")).font(.footnote)
                    .foregroundStyle(.secondary).accessibilityIdentifier("assistant-no-page")
            } else if sources.isEmpty {
                Text(interfaceText("仅发送问题，不读取网页。")).font(.callout).foregroundStyle(.secondary)
                    .padding(.vertical, 6).accessibilityIdentifier("assistant-question-only")
            }
            if available {
                HStack {
                    Button {
                        goalFocused = false
                        showingSources = true
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "rectangle.on.rectangle")
                            if let first = sources.first {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(verbatim: first.title).lineLimit(1).font(.subheadline.weight(.medium))
                                    Text(verbatim: first.url?.host ?? "").font(.caption).foregroundStyle(.secondary)
                                }
                            } else {
                                Text(interfaceText("选择普通网页"))
                            }
                            Spacer()
                            if !sources.isEmpty {
                                Text(interfaceText("已选 \(sources.count) 页")).font(.caption.weight(.medium))
                            }
                            Image(systemName: "chevron.forward").font(.caption)
                        }.frame(minHeight: 44).contentShape(Rectangle())
                    }.accessibilityIdentifier("assistant-sources")
                    if let single = sources.first, sources.count == 1 {
                        Button(interfaceText("移除资料"), systemImage: "xmark.circle") { model.select(single.id, included: false) }
                            .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                    }
                }.disabled(model.busy).font(.subheadline)
            }
            if !configured && !model.selected.isEmpty && model.snapshots.isEmpty {
                Button(interfaceText("预览网页正文")) { goalFocused = false; detent = .large; model.readPages() }
                    .disabled(!browser.agentIsAvailable).accessibilityIdentifier("read-pages")
            }
            if configured {
                Button {
                    configuringModel = true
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
        }
    }

    // 选择范围只改变本轮资料，读取和外发始终分别经过预览和确认。
    private func chooseScope(_ includePage: Bool) {
        guard !model.busy else { return }
        if !includePage {
            model.clearSelection()
        } else if let current = browser.activeTab, PageAssistantModel.supports(current) {
            model.select(current.id, included: true)
        } else {
            showingSources = true
        }
    }

    private func beginQuestion(keepingSources: Bool) {
        expandPreviousAnswer = false
        model.beginQuestion(keepingSources: keepingSources)
        goalFocused = true
    }

    @ViewBuilder private var nextQuestionActions: some View {
        Button(interfaceText("新问题")) { beginQuestion(keepingSources: false) }
            .buttonStyle(.bordered).controlSize(.large).accessibilityIdentifier("assistant-new")
        if !model.snapshots.isEmpty {
            Button(model.snapshots.count == 1 ? interfaceText("继续问此页") : interfaceText("继续问这些页面")) {
                beginQuestion(keepingSources: true)
            }.buttonStyle(.borderedProminent).controlSize(.large).tint(Color.browserAction)
                .accessibilityIdentifier("assistant-follow-up")
        }
    }

    @ViewBuilder private var primaryAction: some View {
        if model.busy {
            Button("取消任务", role: .cancel) { model.cancel() }.accessibilityIdentifier("cancel-assistant")
        } else if !configured {
            Button(interfaceText("配置模型")) { configuringModel = true }
                .accessibilityIdentifier("assistant-configure")
        } else {
            let needsRead = !model.selected.isEmpty && model.snapshots.isEmpty
            Button(interfaceText("预览发送内容")) {
                goalFocused = false
                detent = .large
                expandedPreview = false
                if needsRead { model.readPages(thenPreview: true) }
                else { model.requestConsent() }
            }
            .disabled(!browser.agentIsAvailable || (!needsRead && model.resolvedGoal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            .accessibilityIdentifier(needsRead ? "read-pages" : model.error == nil ? "analyze-pages" : "retry-model-request")
        }
    }

    private func confirmation(_ consent: PageAssistantModel.Consent) -> some View {
        let text = consent.preview
        let goal = PIIScanner.scan(consent.goal).redacted
        let separate = !consent.sources.isEmpty && text.hasPrefix(goal + "\n\n")
        let body = separate ? String(text.dropFirst(goal.count + 2)) : text
        let excerpt = String(body.prefix(280))
        return NavigationStack {
            Form {
                Section("发送前预览") {
                    if separate {
                        Text(verbatim: goal).font(.headline).textSelection(.enabled)
                            .accessibilityIdentifier("assistant-send-question")
                    }
                    if consent.sources.isEmpty { Text(interfaceText("仅发送问题，不读取网页。")) }
                    else {
                        ForEach(consent.sources) { source in
                            Label(source.url.host ?? "", systemImage: "globe").font(.caption).foregroundStyle(.secondary)
                            if source.truncated { Text("此页面正文较长，仅使用前 24,000 个字符。").font(.caption).foregroundStyle(.orange) }
                        }
                        skippedSources
                    }
                    Text(verbatim: expandedPreview || excerpt == body ? body : excerpt + "…")
                        .textSelection(.enabled).accessibilityIdentifier("assistant-send-preview")
                    if excerpt != body {
                        Button(expandedPreview ? interfaceText("收起全文") : interfaceText("展开全文")) {
                            expandedPreview.toggle()
                        }.accessibilityIdentifier("assistant-expand-preview")
                    }
                }
                Section("模型服务") {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(verbatim: consent.configuration.model).bold()
                        Text(verbatim: consent.configuration.endpoint).font(.callout).textSelection(.enabled)
                    }
                    if browser.profile.isPrivate {
                        Text(interfaceText("你正在私密浏览。模型服务可能保留请求或回答。浏览器不会自动保存本次记录。"))
                            .accessibilityIdentifier("private-model-send-notice")
                    }
                    Text(interfaceText("仅本次发送预览内容，服务可能收费。网页操作需另行授权。"))
                        .font(.footnote).foregroundStyle(.secondary)
                    Text("检测到的个人信息会脱敏；发现密钥或登录令牌会停止发送。请仍检查预览内容。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button("确认发送") { detent = .large; model.send() }.buttonStyle(.borderedProminent).controlSize(.large)
                    .tint(Color.browserAction)
                    .accessibilityIdentifier("confirm-model-send").padding(8).frame(maxWidth: .infinity).background(.bar)
            }
            .localizedNavigationTitle("将资料发送给模型？").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button(interfaceText("返回编辑")) { model.dismissConsent() }.accessibilityIdentifier("assistant-edit")
            } }
        }
    }

    private var templates: some View {
        HStack(spacing: 10) {
            Button("摘要") { propose(AegisLocalization.string("总结主要内容，并给出来源引用。")) }
            Button("翻译", action: proposeTranslation)
            if !model.outputComplete && model.canUndoTemplate {
                Button("撤销", systemImage: "arrow.uturn.backward") { model.undoTemplate() }
                    .labelStyle(.iconOnly).accessibilityIdentifier("assistant-template-undo")
            }
        }.buttonStyle(.bordered).buttonBorderShape(.capsule).tint(.browserAccent)
    }

    private var moreTools: some View {
        Menu {
            if model.outputComplete {
                Button(interfaceText("返回编辑")) {
                    let previous = model.resultGoal
                    beginQuestion(keepingSources: true)
                    model.goal = previous
                }
            }
            if height == .compact || typeSize.isAccessibilitySize || !model.output.isEmpty || (!model.previousAnswer.isEmpty && goalFocused) {
                Button("摘要") { propose(AegisLocalization.string("总结主要内容，并给出来源引用。")) }
                Button("翻译", action: proposeTranslation)
                if !model.outputComplete && model.canUndoTemplate {
                    Button("撤销", systemImage: "arrow.uturn.backward") { model.undoTemplate() }
                        .accessibilityIdentifier("assistant-template-undo")
                }
            }
            Button("研究比较") { choosePageGoal(.research) }
            Button("商品比较") { choosePageGoal(.shopping) }
            Divider()
            Button("浏览器操作与工作流", systemImage: "list.bullet.clipboard") {
                goalFocused = false
                showingOperations = true
            }.accessibilityIdentifier("browser-operations")
            Button(AegisLocalization.additional("为当前网站编写脚本"), systemImage: "curlybraces") {
                goalFocused = false
                showingScripts = true
            }.accessibilityIdentifier("assistant-script")
        } label: {
            ViewThatFits(in: .horizontal) {
                Text(interfaceText("更多工具")).font(.subheadline.weight(.medium)).fixedSize()
                Image(systemName: "ellipsis.circle")
            }.frame(minWidth: 44, minHeight: 44)
        }.accessibilityLabel(Text(interfaceText("更多工具")))
            .accessibilityIdentifier("assistant-tools")
    }

    private func proposeTranslation() {
        propose(AegisLocalization.string("将正文完整翻译为简体中文；如果篇幅过长，请明确标注未完成的范围。"))
    }

    private func propose(_ text: String) {
        if model.outputComplete { model.beginQuestion(keepingSources: true) }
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
    private var skippedSources: some View {
        ForEach(browser.visibleTabs) { tab in
            if let issue = model.skipped[tab.id] {
                Label([tab.url?.host ?? "", issue].joined(separator: " · "), systemImage: "exclamationmark.triangle")
                    .font(.footnote)
            }
        }
    }

    private var sourceDetails: some View {
        VStack(alignment: .leading, spacing: 10) {
            skippedSources
            ForEach(Array(model.snapshots.enumerated()), id: \.element.id) { index, source in
                DisclosureGroup {
                    if source.truncated { Text("此页面正文较长，仅使用前 24,000 个字符。").font(.caption).foregroundStyle(.orange) }
                    if model.outputComplete && model.snapshots.count == 1 && !source.truncated {
                        SourceAgeNote(source: source.text, answer: model.output)
                    }
                    Text(verbatim: PIIScanner.scan(source.text).redacted).font(.callout).textSelection(.enabled)
                        .accessibilityIdentifier("assistant-source-text-\(index)")
                    Button {
                        browser.navigate(address: source.url.absoluteString)
                        dismiss()
                    } label: { Label(source.url.host ?? source.title, systemImage: "link") }
                } label: {
                    Label("[\(index + 1)] " + PIIScanner.scan(source.title).redacted, systemImage: "text.quote")
                        .lineLimit(2)
                }.accessibilityIdentifier("assistant-citation-\(index)")
            }
        }
    }

    private var result: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(verbatim: PIIScanner.scan(model.resultGoal).redacted)
                .lineLimit(1).font(.subheadline).foregroundStyle(.secondary)
                .accessibilityIdentifier("assistant-sent-question")
            if !model.outputComplete { Text("尚未完成的回答").font(.headline) }
            if let warning = model.priceWarning {
                Text(verbatim: warning.summary).font(.headline).textSelection(.enabled).accessibilityIdentifier("assistant-output")
                Label(interfaceText("原文未证实"), systemImage: "exclamationmark.triangle")
                    .font(.subheadline.weight(.semibold)).accessibilityIdentifier("assistant-price-warning")
                Text(verbatim: warning.evidence).font(.callout).textSelection(.enabled)
                DisclosureGroup(interfaceText("模型原答")) {
                    Text(verbatim: model.output).textSelection(.enabled)
                }.accessibilityIdentifier("assistant-original-answer")
            } else {
                Text(verbatim: model.output).textSelection(.enabled).accessibilityIdentifier("assistant-output")
            }
            Text(model.outputComplete ? (model.snapshots.isEmpty ? interfaceText("回答由 AI 生成，请核实重要信息。") : AegisLocalization.string("AI 生成内容，请结合下方原文核对。")) : AegisLocalization.string("当前内容尚未完成核对，不能保存为完成结果。"))
                .font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("assistant-output-status")
            if !model.snapshots.isEmpty { sourceDetails }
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
