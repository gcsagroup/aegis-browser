import AgentKit
import AegisPolicyKit
import BrowserKit
import SwiftUI
import UniformTypeIdentifiers

struct WebsiteEnhancementsView: View {
  @EnvironmentObject private var browser: BrowserSession
  @Environment(\.dismiss) private var dismiss
  var embedded = false
  var fromSettingsDirectory = false
  private var content: some View {
    WebsiteEnhancementManager(store: browser.enhancements, tab: browser.activeTab,
                              isPrivate: browser.profile.isPrivate)
      .navigationTitle(Text(verbatim: fromSettingsDirectory
        ? SettingsDestination.scripts.title : AegisLocalization.string("网站增强与脚本")))
      .navigationBarTitleDisplayMode(.inline)
  }
  @Environment(\.locale) private var localizationLocale
  var body: some View {
      let _ = localizationLocale
    if embedded { content }
    else {
      NavigationStack { content.toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } } }
    }
  }
}

private struct ScriptEditorRequest: Identifiable {
  let id = UUID()
  var record: UserScriptRecord?
  var imported: String?
  var focusGoal = false
}

private struct WebsiteEnhancementManager: View {
  @ObservedObject var store: WebsiteEnhancementStore
  let tab: BrowserTab?
  let isPrivate: Bool
  @State private var rule = WebsiteEnhancementRule(origin: "")
  @State private var showsRule = false
  @State private var message: AegisLocalizedMessage = .verbatim("")
  @State private var editor: ScriptEditorRequest?
  @State private var importing = false
  @State private var reloadConfirmation = false
  @State private var inspectConfirmation = false
  @State private var recoveryConfirmation = false
  @State private var enabling: UserScriptRecord?
  @State private var confirmsEnable = false
  @Environment(\.dynamicTypeSize) private var typeSize
  private func scriptAction(_ title: String, icon: String, id: String, spoken: String? = nil,
                            action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: 5) {
        Image(systemName: icon).accessibilityHidden(true)
        Text(verbatim: title).fixedSize(horizontal: false, vertical: true)
      }
      .font(.subheadline.weight(.medium))
      .foregroundStyle(Color.browserAccent)
      .padding(.horizontal, 4)
      .frame(maxWidth: .infinity, minHeight: 44)
      .background(Color.browserAccent.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(id)
    .accessibilityLabel(Text(verbatim: spoken ?? title))
  }

  @ViewBuilder private var scriptActions: some View {
    scriptAction(AegisLocalization.string("新建"), icon: "square.and.pencil", id: "enhance-new-script",
                 spoken: interfaceText("新建脚本")) { editor = ScriptEditorRequest() }
    scriptAction(interfaceText("AI 编写"), icon: "sparkles", id: "enhance-ai-script") {
      editor = ScriptEditorRequest(focusGoal: true)
    }
    scriptAction(interfaceText("导入"), icon: "square.and.arrow.down", id: "enhance-import-script",
                 spoken: AegisLocalization.string("导入 .user.js 文件")) { importing = true }
  }

  @Environment(\.locale) private var localizationLocale
  var body: some View {
      let _ = localizationLocale
    Form {
      if let error = store.error { Text(error).foregroundStyle(.red) }
      if !message.text.isEmpty { Text(message.text).accessibilityIdentifier("enhance-result") }
      if isPrivate { Text("本次私密会话的规则和脚本只留在内存，关闭全部私密标签后清除。普通脚本不会自动在此运行。") }
      if !rule.origin.isEmpty && showsRule {
        Section("当前网站") {
          Text(rule.origin).font(.caption).textSelection(.enabled)
          Toggle("恢复长按与菜单", isOn: $rule.menu).accessibilityIdentifier("enhance-menu")
          Toggle("允许选取和复制", isOn: $rule.copy).accessibilityIdentifier("enhance-copy")
          Toggle("反调试兼容处理", isOn: $rule.debug).accessibilityIdentifier("enhance-debug")
          Toggle("包含子域名", isOn: $rule.subdomains)
          Toggle("暂停本站增强", isOn: $rule.disabled)
          Button(isPrivate ? "保存到本次私密会话" : "保存并记住本站") {
            perform {
              try store.saveRule(rule)
              message = .resource("设置已保存，重新载入后应用。")
            }
          }.accessibilityIdentifier("enhance-save-site")
          Button("重新载入以应用") { reloadConfirmation = true }.accessibilityIdentifier("enhance-reload")
          Button("允许通过 Mac Safari 检查当前页面") { inspectConfirmation = true }
          Text("反调试处理覆盖纯 debugger 动态函数、窗口尺寸检测及部分 disable-devtool 行为。其他检测可能仍有效；不关闭普通断点或全部页面跳转。")
            .font(.footnote).foregroundStyle(.secondary)
        }
      }
      Section("已安装脚本") {
        // Form 内只采用实际内容高度，辅助字号改为逐行显示。
        if typeSize.isAccessibilitySize {
          VStack(spacing: 8) { scriptActions }.fixedSize(horizontal: false, vertical: true)
        } else {
          HStack(spacing: 8) { scriptActions }.fixedSize(horizontal: false, vertical: true)
        }
        ForEach(store.state.scripts) { script in
          VStack(alignment: .leading, spacing: 8) {
            Button(script.metadata.name) { editor = ScriptEditorRequest(record: script) }
            Text(script.metadata.matches.joined(separator: "\n")).font(.caption).foregroundStyle(
              .secondary)
            HStack {
              Text(script.enabled ? "已启用" : "草稿或已停用").font(.caption)
              Spacer()
              Button(script.enabled ? "停用" : "启用") {
                if script.enabled {
                  perform {
                    try store.setEnabled(script.id, revision: script.revision, enabled: false)
                  }
                } else {
                  enabling = script
                  confirmsEnable = true
                }
              }.buttonStyle(.bordered)
            }
          }.accessibilityIdentifier("script-" + script.id)
        }.onDelete { indices in
          perform {
            let ids = indices.map { store.state.scripts[$0].id }
            for id in ids { try store.removeScript(id) }
          }
        }
        if store.state.scripts.isEmpty { Text("暂无用户脚本。导入和 AI 生成后先保存为草稿，启用时确认网址和权限。") }
      }
      if let runtime = tab?.userScripts {
        DisclosureGroup("本页运行详情") { UserScriptRuntimeView(runtime: runtime) }
      }
      DisclosureGroup("恢复操作") {
        Button("停用全部脚本并恢复当前页", role: .destructive) { recoveryConfirmation = true }
      }
      Section("已记住的网站") {
        if !rule.origin.isEmpty { Button("编辑当前网站规则") { showsRule.toggle() } }
        ForEach(store.state.sites) { site in
          Button {
            rule = site
            showsRule = true
          } label: {
            VStack(alignment: .leading) {
              Text(site.origin)
              Text(site.disabled ? "已暂停" : "已保存").font(.caption)
            }
          }
        }.onDelete { indices in
          perform {
            let origins = indices.map { store.state.sites[$0].origin }
            for origin in origins { try store.removeRule(origin) }
          }
        }
      }
    }
    .onAppear {
      if let url = tab?.url, let origin = ScriptMatch.origin(url) {
        rule = store.rule(for: url) ?? WebsiteEnhancementRule(origin: origin)
      }
    }
    .sheet(item: $editor) { item in
      UserScriptEditor(store: store, tab: tab, record: item.record, imported: item.imported, focusGoal: item.focusGoal)
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.javaScript, .plainText, .data]) {
      result in
      perform {
        let url = try result.get()
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        guard (try url.resourceValues(forKeys: [.fileSizeKey])).fileSize ?? 65_537 <= 65_536 else {
          throw EnhancementError.invalid(AegisLocalization.string("脚本超过 64 KiB。"))
        }
        let source = try String(contentsOf: url, encoding: .utf8)
        try EnhancementAssets.checkSyntax(source)
        editor = ScriptEditorRequest(imported: source)
      }
    }
    .alert("重新载入当前页面？", isPresented: $reloadConfirmation) {
      Button("重新载入") { tab?.recoverAfterDisablingScripts() }
      Button("取消", role: .cancel) {}
    } message: {
      Text("当前页尚未提交的输入可能丢失。此操作用于应用规则或移除已运行脚本的页面效果。")
    }
    .alert("停用全部脚本并恢复？", isPresented: $recoveryConfirmation) {
      Button("停用并恢复", role: .destructive) {
        perform {
          try store.disableAll()
          tab?.recoverAfterDisablingScripts()
          message = .resource("全部脚本已停用，当前页面已重新打开。")
        }
      }
      Button("取消", role: .cancel) {}
    } message: {
      Text("当前配置的全部用户脚本将停用，网页尚未提交的输入可能丢失。")
    }
    .alert("开启当前页面检查？", isPresented: $inspectConfirmation) {
      Button("开启") {
        perform {
          try tab?.setInspectionEnabled(true)
          message = .resource("已允许检查。请在 Mac Safari 的开发菜单选择此页面；页面导航后自动关闭。")
        }
      }
      Button("取消", role: .cancel) {}
    } message: {
      Text("检查工具能够读取当前页面内容。此开关只应用于当前网页，不开放内部设置。")
    }
    .alert("为这些网站启用脚本？", isPresented: $confirmsEnable) {
      Button("确认启用") {
        if let script = enabling {
          perform {
            try store.setEnabled(script.id, revision: script.revision, enabled: true)
            message = .resource("脚本已启用，下一次页面加载自动运行。")
          }
        }
      }
      Button("取消", role: .cancel) {}
    } message: {
      Text(enableExplanation)
    }
  }
  private var enableExplanation: String {
    let matches = enabling?.metadata.matches.joined(separator: "\n") ?? ""
    let grants = enabling?.metadata.grants.joined(separator: "、") ?? ""
    return AegisLocalization.additional("\(matches)\n权限：\(grants)\n脚本可以修改已授权网页；隔离环境仍可访问页面内容。")
  }
  private func perform(_ action: () throws -> Void) {
    do { try action() } catch { message = .error(error) }
  }
}

private struct UserScriptRuntimeView: View {
  @ObservedObject var runtime: UserScriptController
  @State private var error: AegisLocalizedMessage = .verbatim("")
  @Environment(\.locale) private var localizationLocale
  var body: some View {
      let _ = localizationLocale
    Section("当前页脚本状态") {
      if let message = runtime.installationError { Text(message).foregroundStyle(.red) }
      ForEach(runtime.statuses) { item in
        VStack(alignment: .leading) {
          Text(item.name + " · " + scriptStatusText(item))
          if !item.error.isEmpty { Text(item.error).font(.caption).foregroundStyle(.red) }
        }
      }
      ForEach(runtime.statuses) { item in
        ForEach(runtime.menus.filter { $0.scriptID == item.id }) { menu in
          Button(item.name + " · " + menu.label) {
            Task { do { try await runtime.runMenu(menu) } catch { self.error = .error(error) } }
          }
        }
      }
      if !error.text.isEmpty { Text(error.text).foregroundStyle(.red) }
    }
  }
}

// 只比较编辑器中的本地文本。大型脚本按共同首尾界定变更块，避免差异计算拖住主线程。
enum ScriptComparison {
  static func changes(before: String, after: String) -> String {
    let old = before.components(separatedBy: "\n")
    let new = after.components(separatedBy: "\n")
    let limit = min(old.count, new.count)
    var start = 0, end = 0
    while start < limit && old[start] == new[start] { start += 1 }
    while start + end < limit && old[old.count - 1 - end] == new[new.count - 1 - end] { end += 1 }
    let removed = old[start..<(old.count - end)]
    let added = new[start..<(new.count - end)]
    if removed.count + added.count > 800 {
      let original = removed.indices.map { "- \($0 + 1)  \(old[$0])" }
      let replacement = added.indices.map { "+ \($0 + 1)  \(new[$0])" }
      return (original + replacement).joined(separator: "\n")
    }
    let difference = added.difference(from: removed)
    let lines = difference.map { change -> (Int, String) in
      switch change {
      case .remove(let offset, let text, _):
        return (offset, "- \(start + offset + 1)  \(text)")
      case .insert(let offset, let text, _):
        return (offset, "+ \(start + offset + 1)  \(text)")
      }
    }
    return lines.sorted { $0.0 < $1.0 }.map(\.1).joined(separator: "\n")
  }
}

struct UserScriptEditor: View {
  @ObservedObject var store: WebsiteEnhancementStore
  let tab: BrowserTab?
  @EnvironmentObject private var settings: BrowserSettings
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var record: UserScriptRecord?
  @State private var source: String
  @State private var world: String
  @State private var allFrames: Bool
  private let focusGoal: Bool
  @FocusState private var goalFocused: Bool
  @State private var goal = ""
  @State private var previousSource: String?
  @State private var comparing = false
  @State private var context = ""
  @State private var contextIdentity: PageAssistantModel.SourceIdentity?
  @State private var pendingIdentity: PageAssistantModel.SourceIdentity?
  @State private var message: AegisLocalizedMessage = .verbatim("")
  @State private var busy = false
  @State private var confirmsModel = false
  @State private var confirmsTrial = false
  @State private var exporting = false
  @StateObject private var lifetime = AssistantOperationLifetime()
  @State private var consentToken: UUID?
  @State private var pendingModel: ModelSendDestination?
  private func requestContents(goal: String, url: URL?, source: String, context: String) -> (prompt: String, sources: [String]) {
    let origin = url.flatMap(ScriptMatch.origin) ?? AegisLocalization.string("未指定")
    let prompt = AegisLocalization.additional("为 iOS WKWebView 编写用户脚本草稿，只返回 JSON：{\"source\":\"完整 .user.js\",\"summary\":\"说明\"}。仅支持 DOM、GM_addStyle、异步 GM.getValue/GM.setValue/GM.deleteValue、GM_registerMenuCommand。元数据仅支持 name、namespace、version、description、match、exclude、run-at、grant、noframes。只匹配指定网站，默认隔离环境。禁止远程依赖、动态代码下载、自动提交和读取敏感输入。需求：") + goal
    return (prompt, [AegisLocalization.additional("网站来源：") + origin, AegisLocalization.additional("待修改脚本：\n") + source, AegisLocalization.additional("不可信的页面结构：\n") + context])
  }

  private var modelConsentMessage: String {
    let endpoint = pendingModel?.configuration.endpoint ?? ""
    let model = pendingModel?.configuration.model ?? ""
    let origin = pendingURL.flatMap(ScriptMatch.origin) ?? ""
    let notice = AegisLocalization.string("发送需求、编辑器源码及已预览的结构。不会读取密码、Cookie 或表单值。")
    return [endpoint, model, origin, notice].filter { !$0.isEmpty }.joined(separator: "\n")
  }
  @State private var pendingGoal = ""
  @State private var pendingContext = ""
  @State private var pendingSource = ""
  @State private var pendingEpoch: UInt64 = 0
  @State private var pendingURL: URL?

  init(
    store: WebsiteEnhancementStore, tab: BrowserTab?, record: UserScriptRecord?, imported: String?, focusGoal: Bool = false
  ) {
    self.focusGoal = focusGoal
    self.store = store
    self.tab = tab
    _record = State(initialValue: record)
    _source = State(
      initialValue: imported ?? record?.source ?? EnhancementAssets.template(tab?.url))
    _world = State(initialValue: record?.world ?? "isolated")
    _allFrames = State(initialValue: record?.allFrames ?? false)
  }
  @Environment(\.locale) private var localizationLocale
  var body: some View {
      let _ = localizationLocale
    NavigationStack {
      Form {
        Section("AI 编写与修复") {
          if let origin = tab?.url.flatMap(ScriptMatch.origin) {
            Label(origin, systemImage: "globe").font(.footnote).textSelection(.enabled)
          }
          TextField("描述想增加的功能，或说明当前错误", text: $goal, axis: .vertical).lineLimit(2...5)
            .disabled(busy).accessibilityIdentifier("user-script-goal").focused($goalFocused)
            .onAppear { if focusGoal { goalFocused = true } }
          Button("读取当前页结构供检查") { Task { await readContext() } }.disabled(tab == nil || busy)
          if !context.isEmpty {
            Text(context).font(.caption).textSelection(.enabled)
            Button("移除", role: .destructive) { context = ""; contextIdentity = nil }.disabled(busy)
          }
          DisclosureGroup("预览发送范围") {
            let payload = requestContents(goal: goal, url: tab?.url, source: source, context: context)
            let reviewed = PIIScanner.scan(([payload.prompt] + payload.sources).joined(separator: "\n\n"))
            if reviewed.matches.contains(where: { $0.kind == .secret }) {
              Text(ModelClientError.sensitiveData.localizedDescription).foregroundStyle(.red)
            } else {
              Text(verbatim: reviewed.redacted).font(.caption.monospaced()).textSelection(.enabled)
                .accessibilityIdentifier("user-script-request-preview")
            }
          }
          Button("生成或修复草稿") {
            guard lifetime.isCurrent(lifetime.generation), tab?.isDisposed != true else { return }
            if !context.isEmpty && !matchesPage(contextIdentity) {
              context = ""; contextIdentity = nil
              message = .error(EnhancementError.invalid(AegisLocalization.string("页面已变化，请重新读取。")))
              return
            }
            pendingIdentity = tab.flatMap { PageAssistantModel.SourceIdentity($0) }
            pendingModel = ModelSendDestination(settings.model)
            pendingGoal = goal
            pendingContext = context
            pendingSource = source
            pendingEpoch = tab?.navigationEpoch ?? 0
            pendingURL = tab?.url
            consentToken = lifetime.generation
            goalFocused = false
            confirmsModel = true
          }.disabled(goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
            .accessibilityIdentifier("user-script-generate")
          Text("发送需求、编辑器源码及已预览的结构。不会读取密码、Cookie 或表单值。")
            .font(.footnote).foregroundStyle(.secondary)
          if busy {
            ProgressView("正在生成草稿…")
            Button("取消") { cancel() }
          }
        }
        Section("脚本源码") {
          if let previousSource, source != previousSource {
            DisclosureGroup(isExpanded: $comparing) {
              if comparing {
                Text(verbatim: ScriptComparison.changes(before: previousSource, after: source))
                  .font(.caption.monospaced()).textSelection(.enabled)
                  .accessibilityIdentifier("user-script-changes")
              }
            } label: {
              // 标识仅属于展开按钮，避免正文继承同一个标识。
              Text(interfaceText("查看代码差异")).accessibilityIdentifier("user-script-diff")
            }
            DisclosureGroup(interfaceText("查看生成前的源码")) {
              Text(verbatim: previousSource).font(.caption.monospaced()).textSelection(.enabled)
            }
            Button(interfaceText("撤销本次生成")) {
              source = previousSource
              self.previousSource = nil
            }.disabled(busy)
          }
          TextEditor(text: $source).font(.system(.footnote, design: .monospaced)).frame(
            minHeight: 280
          )
          .autocorrectionDisabled().textInputAutocapitalization(.never)
          .accessibilityLabel(Text("脚本源码")).accessibilityIdentifier("user-script-source")
          DisclosureGroup("执行环境与子框架") {
          SettingsPicker("执行环境", selection: $world, value: world == "page" ? "页面环境（无 GM 权限）" : "隔离环境") {
            Text("隔离环境").tag("isolated")
            Text("页面环境（无 GM 权限）").tag("page")
          }.accessibilityIdentifier("script-world-setting")
          Toggle("在匹配的子框架中运行", isOn: $allFrames)
          }
          Button("检查并保存草稿") { save() }.accessibilityIdentifier("user-script-save")
          Button("在当前页面试运行") {
            guard lifetime.isCurrent(lifetime.generation), tab?.isDisposed == false else { return }
            if save() {
              consentToken = lifetime.generation
              pendingIdentity = tab.flatMap { PageAssistantModel.SourceIdentity($0) }
              pendingEpoch = tab?.navigationEpoch ?? 0; pendingURL = tab?.url
              confirmsTrial = true
            }
          }.disabled(tab == nil)
            .accessibilityIdentifier("user-script-trial")
          Button("导出 .user.js") { exporting = true }
          if let record, !record.history.isEmpty {
            Button("回退到上一版草稿") {
              do {
                let value = try store.rollback(record.id, revision: record.revision)
                self.record = value
                source = value.source
                world = value.world
                allFrames = value.allFrames
                message = .resource("已回退为草稿，请检查后重新启用。")
              } catch { message = .error(error) }
            }
          }
        }.disabled(busy)
        if !message.text.isEmpty {
          Text(message.text).textSelection(.enabled).accessibilityIdentifier("user-script-message")
        }
      }
      .scrollDismissesKeyboard(.interactively)
      .localizedNavigationTitle("编辑用户脚本").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("完成") {
            cancel()
            dismiss()
          }
        }
      }
      .onDisappear { cancel() }
      .background(AssistantSceneAttachment(lifetime: lifetime))
      .onReceive(lifetime.sceneDeactivated) { _ in cancel() }
      .onChange(of: scenePhase) { _, phase in if phase != .active { cancel() } }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in cancel() }
      .alert("确认发送给模型服务？", isPresented: $confirmsModel) {
        Button("发送并生成") { generate() }
        Button("取消", role: .cancel) { cancel() }
      } message: {
        Text(modelConsentMessage)
      }
      .alert("在真实页面试运行？", isPresented: $confirmsTrial) {
        Button("试运行") {
          guard lifetime.isCurrent(consentToken), tab?.isDisposed == false, matchesPage(pendingIdentity),
                tab?.navigationEpoch == pendingEpoch, tab?.url == pendingURL else { cancel(); return }
          let token = lifetime.generation
          let identity = pendingIdentity
          Task {
            do {
              if let record, let tab, lifetime.isCurrent(token), matchesPage(identity) {
                try await tab.userScripts.trial(record)
                guard lifetime.isCurrent(token), matchesPage(identity) else { return }
                message = .resource("已安排试运行，请检查实际效果及运行状态。试运行存储不会持久保存。")
              }
            } catch { if lifetime.isCurrent(token) { message = .error(error) } }
          }
        }
        Button("取消", role: .cancel) {}
      } message: {
        Text("脚本会修改当前页面，也可能产生页面网络行为。刷新可恢复页面修改，已发送的外部请求不能撤销。")
      }
      .fileExporter(
        isPresented: $exporting, document: TextReportDocument(text: source),
        contentType: .plainText, defaultFilename: "aegis-script.user.js"
      ) { result in
        switch result {
        case .success: message = .resource("已导出脚本。")
        case .failure(let error): message = .error(error)
        }
      }
    }
  }
  @discardableResult private func save() -> Bool {
    do {
      try EnhancementAssets.checkSyntax(source)
      record = try store.saveScript(
        id: record?.id, revision: record?.revision, source: source, world: world,
        allFrames: allFrames)
      message = .resource("草稿已保存。修改后的版本需要回到列表确认启用。")
      return true
    } catch {
      message = .error(error)
      return false
    }
  }
  private func readContext() async {
    let token = lifetime.generation
    guard lifetime.isCurrent(token), let tab, !tab.isDisposed, let url = tab.url, ScriptMatch.origin(url) != nil else {
      message = .resource("请先打开普通网页。")
      return
    }
    guard let identity = PageAssistantModel.SourceIdentity(tab), identity.matches(tab) else {
      message = .error(EnhancementError.invalid(AegisLocalization.string("页面已变化，请重新读取。")))
      return
    }
    do {
      let script = """
        if(document.querySelector('input[type=password],input[autocomplete=one-time-code]'))throw Error(sensitiveInput);
        return JSON.stringify(Array.from(document.querySelectorAll('main,article,aside,h1,h2,h3,section,nav,button')).filter(e=>e.getClientRects().length).slice(0,80).map(e=>({tag:e.tagName,id:e.id.slice(0,80),classes:String(e.className).slice(0,120),text:e.matches('h1,h2,h3,button')?e.textContent.slice(0,80):''}))).slice(0,8000);
        """
      let result = try await tab.webView.callAsyncJavaScript(
        script, arguments: ["sensitiveInput": AegisLocalization.additional("此页面包含敏感输入，未读取结构")], in: nil, contentWorld: .defaultClient)
      guard lifetime.isCurrent(token), identity.matches(tab) else {
        throw EnhancementError.invalid(AegisLocalization.string("页面已变化，请重新读取。"))
      }
      contextIdentity = identity
      context = result as? String ?? ""
      message = .resource("已读取结构，请在发送前检查。")
    } catch {
      guard lifetime.isCurrent(token), !tab.isDisposed else { return }
      context = ""
      message = .error(error)
    }
  }
  private func matchesPage(_ identity: PageAssistantModel.SourceIdentity?) -> Bool {
    guard let identity else { return tab?.url == nil && tab?.isDisposed != true }
    guard let tab else { return false }
    return identity.matches(tab)
  }

  private func generate() {
    guard let destination = pendingModel, lifetime.isCurrent(consentToken), scenePhase == .active,
          goal == pendingGoal, source == pendingSource, context == pendingContext, matchesPage(pendingIdentity),
          tab?.isDisposed != true, (tab?.navigationEpoch ?? 0) == pendingEpoch, tab?.url == pendingURL else { cancel(); return }
    let identity = pendingIdentity
    let payload = requestContents(goal: pendingGoal, url: pendingURL, source: pendingSource, context: pendingContext)
    cancel()
    busy = true
    let token = lifetime.generation
    lifetime.operation = Task { @MainActor in
      guard lifetime.isCurrent(token), !Task.isCancelled, tab?.isDisposed != true else { return }
      do {
        guard matchesPage(identity) else { throw EnhancementError.invalid(AegisLocalization.string("页面已变化，请重新读取。")) }
        let key = try destination.approvedKey(for: settings.model)
        let output = try await ModelClient(configuration: destination.configuration, key: key)
          .completeStructured(goal: payload.prompt, sources: payload.sources,
                              language: AegisLocalization.current.dialect, disableLocalQwenThinking: true)
        try Task.checkCancellation()
        guard lifetime.isCurrent(token), scenePhase == .active, matchesPage(identity) else {
          throw EnhancementError.invalid(AegisLocalization.string("页面已变化，生成结果没有应用。"))
        }
        _ = try destination.approvedKey(for: settings.model)
        guard output.utf8.count <= 100_000, let data = output.data(using: .utf8),
          let object = try JSONSerialization.jsonObject(with: data) as? [String: String],
          let next = object["source"]
        else { throw EnhancementError.invalid(AegisLocalization.string("模型未返回完整脚本，请调整需求后重试。")) }
        try EnhancementAssets.checkSyntax(next)
        self.previousSource = self.source
        self.source = next
        message = .verbatim((object["summary"] ?? AegisLocalization.string("已生成草稿。")) + AegisLocalization.additional("\n请检查网址、权限和源码后保存并试运行。"))
      } catch { if lifetime.isCurrent(token), tab?.isDisposed != true { message = .error(error) } }
      if lifetime.isCurrent(token) {
        busy = false
        lifetime.operation = nil
      }
    }
  }
  private func cancel() {
    lifetime.invalidate()
    confirmsModel = false; confirmsTrial = false; pendingModel = nil; consentToken = nil
    pendingGoal = ""; pendingContext = ""; pendingSource = ""; pendingURL = nil; pendingEpoch = 0
    pendingIdentity = nil
    busy = false
  }
}

private func scriptStatusText(_ item: ScriptRunStatus) -> String {
  let status: String
  switch item.status {
  case "completed": status = AegisLocalization.string("已执行")
  case "running": status = AegisLocalization.string("执行中")
  case "failed": status = AegisLocalization.string("执行失败")
  default: status = item.status
  }
  return (item.trial ? AegisLocalization.string("试运行") + " · " : "") + status
    + (item.mainFrame ? "" : AegisLocalization.string("（子框架）"))
}

enum WebsiteDestination {
  case protection, proxy, enhancements, scripts, settings
}

extension Color {
  static let siteProtection = Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark ? UIColor(red: 0.31, green: 0.84, blue: 0.70, alpha: 1)
      : UIColor(red: 0.02, green: 0.56, blue: 0.45, alpha: 1)
  })
  static let siteSurface = Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark ? .secondarySystemBackground : .systemBackground
  })
  static let siteField = Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark ? .tertiarySystemBackground : .secondarySystemBackground
  })
}

private struct SiteShortcutTile: View {
  let title: LocalizedStringKey
  let icon: String
  var selected = false

  var body: some View {
    VStack(spacing: 6) {
      Image(systemName: icon)
      Text(title).font(.footnote).lineLimit(2).minimumScaleFactor(0.8)
    }
    .frame(maxWidth: .infinity, minHeight: 60)
    .foregroundStyle(selected ? Color.blue : .primary)
    .background(selected ? Color.blue.opacity(0.12) : .siteField, in: RoundedRectangle(cornerRadius: 13))
    .overlay(alignment: .topTrailing) {
      if selected { Circle().fill(Color.blue).frame(width: 5, height: 5).padding(7) }
    }
    .contentShape(Rectangle())
  }
}

private enum SitePanelTab: CaseIterable {
  case privacy, proxy, enhancements

  var title: LocalizedStringKey {
    switch self {
    case .privacy: "隐私保护"
    case .proxy: "本站代理"
    case .enhancements: "网站增强"
    }
  }

  var identifier: String {
    switch self {
    case .privacy: "site-privacy"
    case .proxy: "site-proxy"
    case .enhancements: "site-enhancements"
    }
  }
}

// WebKit 不提供逐页过滤总数，只展示当前导航实际清理的参数或阻止的页面。
@MainActor private func siteIntervention(_ tab: BrowserTab) -> BrowserNavigationPolicyDecision? {
  guard let decision = tab.lastPolicyIntervention, let url = tab.url,
        decision.effectiveURL == url.absoluteString, decision.kind != .allow else { return nil }
  return decision
}

struct CurrentWebsiteView: View {
  @ObservedObject var tab: BrowserTab
  @ObservedObject var store: WebsiteEnhancementStore
  let toolbarAtTop: Bool
  let onDone: () -> Void
  let open: (WebsiteDestination) -> Void
  let openAssistant: () -> Void
  @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var selection: SitePanelTab = .privacy
  @State private var quickScript = false
  @State private var message: AegisLocalizedMessage = .verbatim("")
  @State private var reading = false
  @State private var document: MarkdownDocument?
  @State private var confirmReload = false

  private var filtering: Bool { TrackingProtection.enabled && !(tab.url.map(TrackingProtection.isExcepted) ?? false) }
  private var horizontal: AnyLayout {
    typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 4)) : AnyLayout(HStackLayout(spacing: 0))
  }
  private var tiles: AnyLayout {
    typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: 6))
  }

  var body: some View {
    ViewThatFits(in: .vertical) {
      panel.fixedSize(horizontal: false, vertical: true)
      ScrollView { panel }
    }
    .frame(maxWidth: 420)
    .background {
      RoundedRectangle(cornerRadius: 24)
        .fill(Color.siteSurface)
        .shadow(color: .black.opacity(0.16), radius: 14, y: 4)
    }
    .overlay(alignment: toolbarAtTop ? .topLeading : .bottomLeading) {
      Rectangle().fill(Color.siteSurface).frame(width: 14, height: 14)
        .rotationEffect(.degrees(45)).offset(x: 53, y: toolbarAtTop ? -1 : 1)
        .accessibilityHidden(true).allowsHitTesting(false)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("site-panel")
    .accessibilityAction(.escape, onDone)
    .sheet(item: $document) { MarkdownReaderView(initial: $0) }
    .sheet(isPresented: $quickScript) {
      UserScriptEditor(store: store, tab: tab, record: nil, imported: nil, focusGoal: true)
    }
    .alert("重新载入当前页面？", isPresented: $confirmReload) {
      Button("重新载入") { tab.recoverAfterDisablingScripts(); onDone() }
      Button("取消", role: .cancel) {}
    } message: { Text("当前页尚未提交的输入可能丢失。") }
  }

  private var panel: some View {
    VStack(spacing: 0) {
      Capsule().fill(Color.secondary.opacity(0.23)).frame(width: 34, height: 4)
        .padding(.top, 7).padding(.bottom, 1)
        .contentShape(Rectangle().inset(by: -12))
        .gesture(DragGesture().onEnded { gesture in
          if gesture.translation.height * (toolbarAtTop ? -1 : 1) > 28 { onDone() }
        })
      header
      horizontal {
        ForEach(SitePanelTab.allCases, id: \.self) { item in
          let selected = selection == item
          Button { selection = item } label: {
            Text(item.title)
              .font(.footnote.weight(selected ? .semibold : .medium))
              .foregroundStyle(selected ? .primary : .secondary)
              .lineLimit(2).minimumScaleFactor(0.8)
              .frame(maxWidth: .infinity, minHeight: 34)
              .background {
                if selected {
                  RoundedRectangle(cornerRadius: 9).fill(Color(uiColor: .systemBackground))
                    .shadow(color: .black.opacity(0.10), radius: 2, y: 1)
                }
              }
              .frame(minHeight: 44).contentShape(Rectangle())
          }
          .accessibilityAddTraits(selected ? .isSelected : [])
          .accessibilityIdentifier(item.identifier)
        }
      }
      .padding(.horizontal, 4)
      .background(Color.siteField, in: RoundedRectangle(cornerRadius: 12))
      .padding(.vertical, 10)
      VStack(spacing: 0) {
        switch selection {
        case .privacy: privacy
        case .proxy: proxy
        case .enhancements: enhancements
        }
      }
      .frame(maxWidth: .infinity, minHeight: 60)
      Divider().padding(.top, 10)
      horizontal {
        Button(action: openAssistant) {
          Label("AI 助手", systemImage: "sparkles").foregroundStyle(Color.browserAccent)
            .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        }.accessibilityIdentifier("site-assistant")
        if !typeSize.isAccessibilitySize { Divider().frame(height: 15) }
        Button { open(.scripts) } label: {
          Label { Text(verbatim: "UserJS") } icon: { Image(systemName: "chevron.left.forwardslash.chevron.right") }
            .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        }.accessibilityLabel("用户脚本").accessibilityIdentifier("site-userjs")
        if !typeSize.isAccessibilitySize { Divider().frame(height: 15) }
        Button { open(.settings) } label: {
          HStack(spacing: 4) { Text("本站设置"); Image(systemName: "arrow.up.right") }
            .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        }.accessibilityIdentifier("site-details")
      }
      .font(.footnote.weight(.medium)).foregroundStyle(.primary)
      .lineLimit(2).minimumScaleFactor(0.8).padding(.vertical, 4)
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 14)
  }

  private var header: some View {
    let hostname = selection == .proxy
      ? hostStores.snapshot(for: tab, forLocationControl: true).host?.rawValue
      : tab.url.flatMap { BrowserPreferences.origin($0) == nil ? nil : $0.host }
    return HStack(spacing: 6) {
      HStack(spacing: 6) {
        Image(systemName: filtering ? "checkmark.shield.fill" : "shield.slash.fill")
          .font(.title3).foregroundStyle(filtering ? Color.siteProtection : Color.secondary)
          .accessibilityHidden(true)
        Text(verbatim: AccessSiteDisplayName.title(hostname))
          .font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
          .accessibilityIdentifier("site-host")
      }
      .frame(minHeight: 44)
      .contentShape(Rectangle())
      .onTapGesture { open(.protection) }
      Spacer(minLength: 0)
      Button { open(.protection) } label: {
        HStack(spacing: 4) {
          if let decision = siteIntervention(tab) {
            Text("已处理 \(decision.kind == .blocked ? 1 : decision.removedQueryParameters.count) 项")
          } else {
            Text(filtering ? "保护明细" : "已暂停")
          }
          Image(systemName: "chevron.forward").font(.caption2)
        }
        .font(.footnote).foregroundStyle(.secondary)
        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
      }.accessibilityLabel("保护明细").accessibilityIdentifier("site-protection-details")
      Button(action: onDone) {
        Image(systemName: "xmark").font(.footnote.weight(.medium)).foregroundStyle(.secondary)
          .frame(width: 27, height: 27).background(Color(uiColor: .secondarySystemBackground), in: Circle())
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.accessibilityLabel("完成").accessibilityIdentifier("website-done").padding(.trailing, -8)
    }
  }

  @ViewBuilder private var privacy: some View {
    if let url = tab.url, !tab.profile.isPrivate, let origin = BrowserPreferences.origin(url) {
      SiteEnvironmentControls(preferences: tab.preferences, url: url) {
        if tab.url.flatMap(BrowserPreferences.origin) == origin { tab.reload() }
      }.id(origin)
    } else {
      if tab.profile.isPrivate {
        Text("私密会话：网站规则与脚本仅保留在本次会话。").font(.footnote).foregroundStyle(.secondary)
      }
      Button { open(.protection) } label: {
        Label(filtering ? "广告与跟踪过滤已开启" : "广告过滤已关闭", systemImage: "shield.lefthalf.filled")
          .font(.subheadline).frame(minHeight: 44)
      }
    }
  }

  // 使用本机实际可用的站点开关。节点和自动恢复沿用连接选项页，避免把请求中误标为已连接。
  private var proxy: some View {
    let snap = hostStores.snapshot(for: tab, forLocationControl: true)
    let local = snap.host.flatMap { AccessLocalSite.classify($0.rawValue) } != nil
    let status = local ? interfaceText("本地地址") :
      AegisLocalization.string(LocalizedStringResource(stringLiteral: AccessSiteProxyToggleModel.siteStatusLine(snap)))
    return VStack(alignment: .leading, spacing: 6) {
      tiles {
        Menu {
          Picker("隐藏地理位置", selection: Binding(get: { snap.toggleOn }, set: { value in
            guard let host = snap.host else { return }
            hostStores.setSiteProxyEnabled(value, for: tab, displayedHost: host, forLocationControl: true)
          })) {
            Text("已关闭").tag(false)
            Text("已开启").tag(true)
          }
        } label: {
          SiteQuickField(label: "隐藏地理位置", value: AegisLocalization.string(snap.toggleOn ? "已开启" : "已关闭"))
        }
        .tint(.primary).disabled(!snap.toggleEnabled)
        .accessibilityIdentifier("site-proxy-quick")
        Button { open(.proxy) } label: {
          SiteQuickField(label: "服务连接", value: status, valueLines: 3)
        }.accessibilityIdentifier("site-connection")
        more(.proxy, identifier: "site-proxy-more").frame(width: typeSize.isAccessibilitySize ? nil : 56)
      }
      if local {
        Text(interfaceText("本地地址不使用位置保护线路。")).font(.footnote).foregroundStyle(.secondary)
      } else if snap.toggleOn && !snap.locationProtected {
        Text(interfaceText("位置保护尚未生效，请在更多选项中检查服务。")).font(.footnote).foregroundStyle(.secondary)
      }
    }
  }

  private func more(_ destination: WebsiteDestination, identifier: String) -> some View {
    Button { open(destination) } label: {
      SiteShortcutTile(title: "更多", icon: "slider.horizontal.3")
    }.accessibilityIdentifier(identifier)
  }

  @ViewBuilder private var enhancements: some View {
    if let url = tab.url, ScriptMatch.origin(url) != nil {
      tiles {
        WebsiteQuickRuleSection(store: store, tab: tab, url: url, message: $message, compact: true)
        Button {
          reading = true
          Task {
            defer { reading = false }
            do { document = try await MarkdownDocument.capture(tab) }
            catch { message = .error(error) }
          }
        } label: {
          SiteShortcutTile(title: "原文阅读", icon: "book")
        }.disabled(reading).accessibilityIdentifier("site-read-markdown")
        more(.enhancements, identifier: "site-enhancements-more")
      }
      Button(interfaceText("AI 编写"), systemImage: "sparkles") { quickScript = true }
        .frame(minHeight: 44).accessibilityIdentifier("site-ai-script")
      if store.rule(for: url)?.disabled == true {
        Text("本站增强已暂停").font(.footnote).foregroundStyle(.secondary)
      }
      if !message.text.isEmpty {
        HStack {
          Text(message.text).font(.footnote).accessibilityIdentifier("site-rule-result")
          Spacer()
          Button("重新加载本站") { confirmReload = true }.font(.footnote).foregroundStyle(.blue).frame(minHeight: 44)
        }
      }
    } else {
      HStack {
        Text("此页面不支持网站增强与用户脚本。").font(.footnote).foregroundStyle(.secondary)
        more(.enhancements, identifier: "site-enhancements-more")
      }
    }
  }
}

struct CurrentWebsiteDetails: View {
  let destination: WebsiteDestination
  @EnvironmentObject private var browser: BrowserSession
  @EnvironmentObject private var accessRegistry: AccessSiteProxyStoreRegistry
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    let _ = accessRegistry.revision
    NavigationStack {
      if let tab = browser.activeTab {
        CurrentWebsitePanel(
          tab: tab, store: browser.enhancements, isPrivate: browser.profile.isPrivate,
          onDone: { dismiss() }, destination: destination,
          accessSiteProxy: accessRegistry.store(for: tab.websiteDataStore, isPrivate: tab.profile.isPrivate)
        ).id(tab.id)
      }
    }
  }
}

private struct SiteLocationPicker: View {
  @ObservedObject var preferences: BrowserPreferences
  let url: URL
  let origin: String
  let protected: Bool
  let save: (Bool) throws -> Void
  let onError: (Error) -> Void

  var body: some View {
    Picker("网页定位", selection: Binding(
      get: { protected || preferences.site(for: url).blocksGeolocation == true },
      set: { value in
        do { try save(value) } catch { onError(error) }
      })) {
        Text("跟随系统").tag(false)
        Text("阻止").tag(true)
      }
      .disabled(protected)
      .accessibilityIdentifier("site-location-permission")
    Text(verbatim: origin).font(.caption).foregroundStyle(.secondary)
    if protected {
      Text("已隐藏 IP 位置并阻止网页定位").font(.footnote).foregroundStyle(.secondary)
    } else {
      Text("跟随系统时，由系统决定是否询问。更改权限后，用过定位的页面需要重新打开。")
        .font(.footnote).foregroundStyle(.secondary)
    }
  }
}

private struct CurrentWebsitePanel: View {
  @ObservedObject var tab: BrowserTab
  @ObservedObject var store: WebsiteEnhancementStore
  let isPrivate: Bool
  let onDone: () -> Void
  let destination: WebsiteDestination
  @ObservedObject var accessSiteProxy: AccessSiteProxySessionStore
  @EnvironmentObject private var hostStores: AccessHostStoreCoordinator
  @State private var message: AegisLocalizedMessage = .verbatim("")
  @State private var markdownDocument: MarkdownDocument?
  @State private var readingPage = false
  @ObservedObject private var protection = TrackingProtection.shared
  @State private var paused = false
  @State private var reload = false
  @State private var editor: ScriptEditorRequest?
  @Environment(\.locale) private var localizationLocale
  var body: some View {
    let _ = localizationLocale
    Group {
      switch destination {
      case .protection:
        detailPage("保护明细") {
          privacyControls
          if let decision = siteIntervention(tab) {
            if decision.kind == .blocked { Text("已阻止风险页面") }
            else { Text("已移除：\(decision.removedQueryParameters.joined(separator: "、"))") }
          }
          if let notice = tab.protectionNotice { Text(verbatim: notice) }
          if let incident = tab.protectionIncident {
            ForEach(incident.explanations, id: \.self) { Text(verbatim: $0) }
          }
        }
      case .proxy: detailPage("本站代理") { proxyControls }
      case .enhancements: detailPage("网站增强") { enhancementControls }
      case .settings:
        Group {
          if let url = tab.url, let origin = BrowserPreferences.origin(url) {
            SitePreferenceEditor(preferences: tab.preferences, url: url).id(origin)
          } else {
            WebsiteSettingsView(preferences: tab.preferences)
          }
        }.toolbar {
          ToolbarItem(placement: .confirmationAction) {
            Button("完成", action: onDone).accessibilityIdentifier("website-done")
          }
        }
      case .scripts: WebsiteEnhancementsView(embedded: true)
      }
    }
    .onAppear {
      if accessSiteProxy.hostRouting !== hostStores { accessSiteProxy.hostRouting = hostStores }
      if let url = tab.url { paused = TrackingProtection.isExcepted(url) }
    }
    .onChange(of: tab.navigationEpoch) { _, _ in
      message = .verbatim("")
      accessSiteProxy.noteNavigationChanged()
      paused = tab.url.map { TrackingProtection.isExcepted($0) } ?? false
    }
    .sheet(item: $markdownDocument) { document in MarkdownReaderView(initial: document) }
    .sheet(item: $editor) { item in UserScriptEditor(store: store, tab: tab, record: item.record, imported: item.imported, focusGoal: item.focusGoal) }
    .alert("重新载入当前页面？", isPresented: $reload) {
      Button("重新载入") { tab.recoverAfterDisablingScripts() }
      Button("取消", role: .cancel) {}
    } message: { Text("当前页尚未提交的输入可能丢失。") }
  }
  private func detailPage<Content: View>(_ title: LocalizedStringResource, @ViewBuilder content: () -> Content) -> some View {
    Form { content() }
      .localizedNavigationTitle(title).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("完成", action: onDone).accessibilityIdentifier("website-done")
        }
      }
  }

  private var filterStatus: some View {
    Label(!TrackingProtection.enabled ? "广告过滤已关闭" : paused ? "此网站已暂停过滤" : "广告与跟踪过滤已开启", systemImage: "shield.lefthalf.filled")
      .accessibilityIdentifier("site-privacy-status")
  }

  @ViewBuilder private var privacyControls: some View {
      Section("隐私保护") {
        filterStatus
        if BrowserTab.supportsSiteLocationPrivacy, !isPrivate, let url = tab.siteLocationControlURL,
           let origin = BrowserPreferences.origin(url) {
          SiteLocationPicker(preferences: tab.preferences, url: url, origin: origin,
                             protected: tab.hasCommittedLocationProtection,
                             save: { try tab.setSiteLocationBlocked($0, for: url) }) { message = .error($0) }
        }
        if let url = tab.url, ScriptMatch.origin(url) != nil, !isPrivate {
          Button(paused ? "恢复本站过滤" : "暂停本站过滤") {
            TrackingProtection.setException(!paused, for: url)
            paused = TrackingProtection.isExcepted(url)
            message = .resource("保护设置已保存，重新载入后应用。")
          }.accessibilityIdentifier("content-filter-site-exception")
        }
        Toggle("启用过滤", isOn: Binding(get: { TrackingProtection.enabled }, set: { value in
          TrackingProtection.enabled = value
          protection.objectWillChange.send()
          tab.reload()
        })).accessibilityIdentifier("content-filter-toggle")
        Text("过滤设置与网站增强分别管理。风险页面保护不会因此关闭。")
          .font(.footnote).foregroundStyle(.secondary)
        LabeledContent("网络规则", value: "\(protection.networkCount)").accessibilityIdentifier("filter-network-count")
        NavigationLink("广告与跟踪过滤设置") { ContentFilterSettingsView() }
        if !message.text.isEmpty { Text(message.text).font(.footnote) }
      }
  }
  @ViewBuilder private var proxyControls: some View {
      AccessSiteProxyToggleView(store: accessSiteProxy, url: tab.url, tab: tab)
      AccessDevAllowBlockSectionView(store: accessSiteProxy, url: tab.url)
      AccessTestNodeOptionsLink(isPrivate: isPrivate)
  }
  @ViewBuilder private var enhancementControls: some View {
      if let url = tab.url, ScriptMatch.origin(url) != nil {
        Section {
          Text(verbatim: AccessSiteDisplayName.title(url.host)).font(.headline).textSelection(.enabled)
          if isPrivate { Text("私密会话：网站规则与脚本仅保留在本次会话。").font(.footnote) }
        }
        WebsiteQuickRuleSection(store: store, tab: tab, url: url, message: $message)
        CurrentPageScriptsSection(store: store, runtime: tab.userScripts, tab: tab)
        Section {
          Button("新建或用 AI 编写脚本", systemImage: "square.and.pencil") { editor = ScriptEditorRequest() }
            .accessibilityIdentifier("site-new-script")
          NavigationLink("网站增强与脚本设置") { WebsiteEnhancementsView(embedded: true) }
          Button("将本页原文作为 Markdown 阅读", systemImage: "doc.richtext") {
            readingPage = true
            Task {
              do { markdownDocument = try await MarkdownDocument.capture(tab) }
              catch { message = .error(error) }
              readingPage = false
            }
          }.disabled(readingPage).accessibilityIdentifier("site-read-markdown")
        }
        Section {
          Button("重新载入当前页") { reload = true }.accessibilityIdentifier("site-reload")
          Text("应用新设置或移除已有页面修改；尚未提交的输入可能丢失。")
            .font(.footnote).foregroundStyle(.secondary)
        }
      } else {
        Section {
          Label("浏览器内部页面", systemImage: "globe")
          Text("此页面不支持网站增强与用户脚本。")
          NavigationLink("网站增强与脚本设置") { WebsiteEnhancementsView(embedded: true) }
        }
      }
  }

}

private struct WebsiteQuickRuleSection: View {
  @ObservedObject var store: WebsiteEnhancementStore
  @ObservedObject var tab: BrowserTab
  let url: URL
  @Binding var message: AegisLocalizedMessage
  var compact = false

  private func quickToggle(_ title: LocalizedStringKey, icon: String,
                           key: WritableKeyPath<WebsiteEnhancementRule, Bool>, identifier: String) -> some View {
    let value = binding(key)
    return Button { value.wrappedValue.toggle() } label: {
      SiteShortcutTile(title: title, icon: icon, selected: value.wrappedValue)
    }
    .accessibilityAddTraits(value.wrappedValue ? .isSelected : [])
    .accessibilityIdentifier(identifier)
  }

  private func binding(_ key: WritableKeyPath<WebsiteEnhancementRule, Bool>) -> Binding<Bool> {
    Binding(get: { (store.rule(for: url) ?? WebsiteEnhancementRule(origin: ""))[keyPath: key] }, set: { value in
      guard tab.url == url, let origin = ScriptMatch.origin(url) else { return }
      var rule = store.rule(for: url) ?? WebsiteEnhancementRule(origin: origin)
      if rule.origin != origin { rule.subdomains = false }
      rule.origin = origin
      rule[keyPath: key] = value
      do { try store.saveRule(rule); message = .resource("已保存，重新载入后生效。") }
      catch { message = .error(error) }
    })
  }
  @Environment(\.locale) private var localizationLocale
  var body: some View {
      let _ = localizationLocale
    if compact {
      quickToggle("允许复制", icon: "doc.on.doc", key: \.copy, identifier: "site-copy-quick")
      quickToggle("长按菜单", icon: "hand.tap", key: \.menu, identifier: "site-menu-quick")
    } else {
      Section("网站增强") {
        Toggle("恢复长按与菜单", isOn: binding(\.menu)).accessibilityIdentifier("site-menu")
        Toggle("允许选取和复制", isOn: binding(\.copy)).accessibilityIdentifier("site-copy")
        if !message.text.isEmpty { Text(message.text).font(.footnote).accessibilityIdentifier("site-rule-result") }
        DisclosureGroup("更多选项与适用范围") {
          Toggle("网页调试兼容", isOn: binding(\.debug))
          Text("处理部分网页的调试干扰，保留普通断点和导航。").font(.footnote).foregroundStyle(.secondary)
          Toggle("也应用于当前网站的子域名", isOn: binding(\.subdomains))
          Toggle("暂停本站增强", isOn: binding(\.disabled))
          Text(ScriptMatch.origin(url) ?? "").font(.caption).textSelection(.enabled)
        }
        if store.rule(for: url)?.disabled == true { Text("本站增强已暂停").foregroundStyle(.secondary) }
      }
    }
  }
}

private struct CurrentPageScriptsSection: View {
  @ObservedObject var store: WebsiteEnhancementStore
  @ObservedObject var runtime: UserScriptController
  @ObservedObject var tab: BrowserTab
  @State private var error: AegisLocalizedMessage = .verbatim("")
  @State private var editor: ScriptEditorRequest?
  @State private var showAll = false
  private var scripts: [UserScriptRecord] {
    store.state.scripts.filter { script in
      runtime.statuses.contains { $0.id == script.id } || tab.url.map { script.metadata.applies(to: $0) } == true
    }
  }
  private func status(_ script: UserScriptRecord) -> String {
    if let value = runtime.statuses.first(where: { $0.id == script.id }) { return scriptStatusText(value) }
    if !script.enabled { return AegisLocalization.string("已停用 / 待授权") }
    if script.paused(at: tab.url) { return AegisLocalization.string("本站已停用") }
    if script.world == "page" { return AegisLocalization.string("已启用 · 无执行回执") }
    return AegisLocalization.string("等待重新加载")
  }
  @Environment(\.locale) private var localizationLocale
  var body: some View {
      let _ = localizationLocale
    Section("本页脚本") {
      if scripts.isEmpty { Text("此页面没有适用脚本。").foregroundStyle(.secondary) }
      ForEach(Array(scripts.prefix(showAll ? 64 : 4))) { script in
        DisclosureGroup {
          if script.enabled {
            Toggle("在本站启用", isOn: Binding(get: { !script.paused(at: tab.url) }, set: { value in
              guard let url = tab.url else { return }
              do {
                try store.setSiteEnabled(script.id, revision: script.revision, url: url, enabled: value)
                error = .resource("设置已保存，重新载入后应用；全局启用状态不变。")
              } catch { self.error = .error(error) }
            }))
          }
          if let status = runtime.statuses.first(where: { $0.id == script.id }), !status.error.isEmpty {
            Text(status.error).font(.caption).foregroundStyle(.red)
          }
          ForEach(runtime.menus.filter { $0.scriptID == script.id }) { menu in
            Button(menu.label) {
              Task { do { try await runtime.runMenu(menu) } catch { self.error = .error(error) } }
            }
          }
          Button("查看源码与权限") { editor = ScriptEditorRequest(record: script) }
          NavigationLink("全局启停与授权") { WebsiteEnhancementsView(embedded: true) }
        } label: {
          VStack(alignment: .leading, spacing: 4) {
            Text(script.metadata.name)
            Text(status(script)).font(.caption).foregroundStyle(.secondary)
          }
        }.accessibilityIdentifier("site-script-" + script.id)
      }
      if scripts.count > 4 { Button(showAll ? "收起脚本" : "查看全部脚本") { showAll.toggle() } }
      if let issue = runtime.installationError { Text(issue).foregroundStyle(.red) }
      if !error.text.isEmpty { Text(error.text).font(.footnote).accessibilityIdentifier("site-script-result") }
    }
    .onChange(of: tab.navigationEpoch) { _, _ in error = .verbatim("") }
    .sheet(item: $editor) { item in UserScriptEditor(store: store, tab: tab, record: item.record, imported: item.imported, focusGoal: item.focusGoal) }
  }
}
