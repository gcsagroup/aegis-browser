import AgentKit
import BrowserKit
import SwiftUI

struct MarkdownAssistantView: View {
  let document: MarkdownDocument
  @EnvironmentObject private var settings: BrowserSettings
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.verticalSizeClass) private var verticalSize
  @Environment(\.dynamicTypeSize) private var typeSize
  private enum Editing { case input, goal }
  @FocusState private var editing: Editing?
  @State private var goal = AegisLocalization.additional("总结文档要点，并保留必要来源引用。")
  @State private var input = ""
  @State private var output = ""
  @State private var error: AegisLocalizedMessage = .verbatim("")
  @State private var confirms = false
  @State private var busy = false
  @StateObject private var lifetime = AssistantOperationLifetime()
  @State private var consentToken: UUID?
  @State private var destination: ModelSendDestination?
  @State private var pendingInput = ""
  @State private var pendingGoal = ""
  private var editorHeight: CGFloat {
    if verticalSize == .compact { return 124 }
    // iPad 居中表单比手机竖屏短，给下方的确认操作保留完整行高。
    return UIDevice.current.userInterfaceIdiom == .pad ? 144 : 188
  }

  private var modelConsentMessage: String {
    let endpoint = destination?.configuration.endpoint ?? ""
    let model = destination?.configuration.model ?? ""
    return AegisLocalization.additional("\(endpoint)\n\(model)\n发送已预览文本，不发送本地文件路径。")
  }
  @Environment(\.locale) private var localizationLocale
  var body: some View {
    let _ = localizationLocale
    let actions = typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    NavigationStack {
      Form {
        Section(AegisLocalization.additional("处理范围")) {
          Text(document.title).font(.headline).lineLimit(2)
          Text(AegisLocalization.additional("只发送下方可编辑的文本；最多 32 KiB。文档过长时，请保留需要处理的部分。原文件不会改写。"))
            .font(.footnote).foregroundStyle(.secondary)
          // 正文单独滚动，文档长度不应把任务和发送操作挤出页面。
          TextEditor(text: $input)
            .font(.body).frame(height: editorHeight)
            .focused($editing, equals: .input)
            .accessibilityLabel(AegisLocalization.additional("处理范围"))
            .accessibilityIdentifier("markdown-assistant-input")
          TextField(AegisLocalization.additional("任务"), text: $goal, axis: .vertical)
            .lineLimit(2...5).focused($editing, equals: .goal)
            .accessibilityIdentifier("markdown-assistant-goal")
          actions {
            Button {
              editing = nil
              goal = AegisLocalization.additional("总结文档要点，并保留必要来源引用。")
            } label: {
              Text(AegisLocalization.additional("总结要点")).frame(maxWidth: .infinity, minHeight: 30)
            }
            Button {
              editing = nil
              goal = AegisLocalization.additional("将提供的文档完整翻译为简体中文，保留 Markdown 格式和代码，引用来源 [1]。")
            } label: {
              Text(AegisLocalization.additional("翻译成中文")).frame(maxWidth: .infinity, minHeight: 30)
            }
          }
          .buttonStyle(.bordered).font(.subheadline)
          .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
          Button {
            guard lifetime.isCurrent(lifetime.generation) else { return }
            editing = nil
            destination = ModelSendDestination(settings.model)
            pendingInput = input
            pendingGoal = goal
            consentToken = lifetime.generation
            confirms = true
          } label: {
            Text(AegisLocalization.additional("确认范围并发送")).frame(maxWidth: .infinity, minHeight: 30)
          }
          .buttonStyle(.borderedProminent)
          .disabled(busy || input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || input.utf8.count > 32_768 || goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }.disabled(busy)
        if busy {
          ProgressView(AegisLocalization.additional("正在处理…"))
          Button("取消") { cancel() }
        }
        if !error.text.isEmpty { Text(error.text).foregroundStyle(.red) }
        if !output.isEmpty {
          Section(AegisLocalization.additional("结果")) {
            Text(output).textSelection(.enabled)
            Button(AegisLocalization.additional("复制结果")) { UIPasteboard.general.string = output }
          }
        }
      }
      .scrollDismissesKeyboard(.interactively)
      .localizedNavigationTitle("文档助手").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("完成") {
            cancel()
            dismiss()
          }
        }
        if editing != nil {
          ToolbarItem(placement: .topBarLeading) {
            Button("收起键盘", systemImage: "keyboard.chevron.compact.down") { editing = nil }
              .labelStyle(.iconOnly)
              .accessibilityIdentifier("markdown-assistant-dismiss-keyboard")
          }
        }
      }
      .onAppear { input = document.text }
      .onDisappear { cancel() }
      .background(AssistantSceneAttachment(lifetime: lifetime))
      .onReceive(lifetime.sceneDeactivated) { _ in cancel() }
      .onChange(of: scenePhase) { _, phase in if phase != .active { cancel() } }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in cancel() }
      .alert(AegisLocalization.additional("发送所选文档内容？"), isPresented: $confirms) {
        Button(AegisLocalization.additional("发送")) { generate() }
        Button("取消", role: .cancel) { cancel() }
      } message: {
        Text(modelConsentMessage)
      }
    }
  }
  private func generate() {
    guard let destination, lifetime.isCurrent(consentToken), scenePhase == .active, goal == pendingGoal, input == pendingInput else { cancel(); return }
    let goal = pendingGoal
    let input = pendingInput
    cancel()
    busy = true
    output = ""
    error = .verbatim("")
    let token = lifetime.generation
    lifetime.operation = Task { @MainActor in
      guard lifetime.isCurrent(token), !Task.isCancelled else { return }
      do {
        let result = try await ModelClient(
          configuration: destination.configuration, key: destination.approvedKey(for: settings.model)
        ).complete(goal: goal, sources: [input], language: AegisLocalization.current.dialect)
        try Task.checkCancellation()
        if lifetime.isCurrent(token), scenePhase == .active {
          _ = try destination.approvedKey(for: settings.model)
          output = result
        }
      } catch { if lifetime.isCurrent(token) { self.error = .error(error) } }
      if lifetime.isCurrent(token) {
        busy = false
        lifetime.operation = nil
      }
    }
  }
  private func cancel() {
    lifetime.invalidate()
    confirms = false; destination = nil; consentToken = nil
    pendingInput = ""; pendingGoal = ""
    busy = false
  }
}
