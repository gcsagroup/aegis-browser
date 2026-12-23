import AgentKit
import SwiftUI

/// 每次检测绑定一次不可复用的请求标识，即使服务忽略取消，迟到的回调也不能发布结果。
@MainActor
final class ModelConnection: ObservableObject {
    typealias Detect = @MainActor (ModelConfiguration, String) async throws -> [String]
    @Published private(set) var configuration = ModelConfiguration()
    @Published private(set) var key = ""
    @Published private(set) var hasSavedKey = false
    @Published private(set) var models: [String] = []
    @Published private(set) var message: String?
    @Published private(set) var busy = false
    private let credential: @MainActor (ModelConfiguration) -> String
    private let lookup: Detect
    private var request: UUID?
    private(set) var operation: Task<Void, Never>?
    private var baseline: ModelConfiguration?
    var dirty: Bool { baseline != nil && (baseline != configuration || !key.isEmpty) }

    init(credential: @escaping @MainActor (ModelConfiguration) -> String = { ModelCredentialStore.read(for: $0) },
         lookup: @escaping Detect = { try await ModelClient(configuration: $0, key: $1).models() }) {
        self.credential = credential
        self.lookup = lookup
    }

    func load(_ value: ModelConfiguration) {
        guard baseline == nil else { return }
        baseline = value
        configuration = value
        hasSavedKey = !credential(value).isEmpty
    }

    func update<Value: Equatable>(_ path: WritableKeyPath<ModelConfiguration, Value>, _ value: Value) {
        guard configuration[keyPath: path] != value else { return }
        let previous = configuration.credentialAccount
        configuration[keyPath: path] = value
        message = nil
        if configuration.credentialAccount != previous {
            cancel()
            key = ""
            hasSavedKey = !credential(configuration).isEmpty
        }
    }

    func updateKey(_ value: String) {
        guard key != value else { return }
        cancel()
        key = value
    }

    func cancel() {
        request = nil
        operation?.cancel()
        operation = nil
        busy = false
        message = nil
        models = []
    }

    var matchedSingleModel: Bool {
        models.count == 1 && models.first == configuration.model
    }

    func detect() {
        cancel()
        let id = UUID()
        let target = configuration
        let saved = credential(target)
        let token = key.isEmpty ? saved : key
        request = id
        busy = true
        operation = Task { @MainActor [weak self, lookup] in
            let result: Result<[String], any Error>
            do { result = .success(try await lookup(target, token)) }
            catch { result = .failure(error) }
            guard let self, !Task.isCancelled, self.request == id else { return }
            self.busy = false
            self.request = nil
            self.operation = nil
            guard self.configuration.credentialAccount == target.credentialAccount,
                  self.credential(target) == saved else { return }
            switch result {
            case .success(let names):
                self.models = names
                if self.configuration.model.isEmpty, let first = names.first { self.configuration.model = first }
                self.message = names.isEmpty ? interfaceText("未列出模型，请手动填写名称。")
                    : self.matchedSingleModel ? interfaceText("已选择唯一可用的模型，请保存。")
                    : AegisLocalization.string("连接成功，请选择模型并保存。")
            case .failure(let error):
                self.message = error.localizedDescription
            }
        }
    }

    @discardableResult
    func save(in settings: BrowserSettings) -> Bool {
        do {
            _ = try configuration.validatedURL()
            guard !configuration.model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw ModelClientError.missingModel
            }
            if !key.isEmpty { try ModelCredentialStore.save(key, for: configuration) }
            settings.model = configuration
            baseline = configuration
            key = ""
            hasSavedKey = !credential(configuration).isEmpty
            message = AegisLocalization.string("模型设置已保存。")
            return true
        } catch {
            message = error.localizedDescription
            return false
        }
    }

    func removeKey() {
        cancel()
        do {
            try ModelCredentialStore.save("", for: configuration)
            key = ""
            hasSavedKey = false
            message = interfaceText("已清除此服务的密钥。")
        } catch { message = error.localizedDescription }
    }
}

struct ModelSettingsView: View {
    var onSaved: (() -> Void)?
    @EnvironmentObject private var settings: BrowserSettings
    @Environment(\.locale) private var locale
    @StateObject private var connection = ModelConnection()
    @State private var filter = ""
    @State private var clearing = false
    @State private var detectionVisible = false
    @FocusState private var editing: Bool

    private func field<Value: Equatable>(_ path: WritableKeyPath<ModelConfiguration, Value>) -> Binding<Value> {
        Binding(get: { connection.configuration[keyPath: path] }, set: { connection.update(path, $0) })
    }

    var body: some View {
        let _ = locale
        Form {
            Section {
                SettingsPicker("接口类型", selection: field(\.provider), value: connection.configuration.provider.title) {
                    ForEach(ModelProvider.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                SettingsField("服务地址（包含 API 版本路径）") {
                    TextField("服务地址（包含 API 版本路径）", text: field(\.endpoint),
                              prompt: Text(verbatim: ""))
                        .visibleHint("https://example.com/v1", whenEmpty: connection.configuration.endpoint.isEmpty,
                                     label: Text("服务地址（包含 API 版本路径）"))
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("model-endpoint").focused($editing)
                }
                if connection.configuration.endpoint.count > 42, let url = try? connection.configuration.validatedURL() {
                    Text(verbatim: url.absoluteString).font(.footnote).textSelection(.enabled)
                }
                SettingsField("API 密钥（本机服务可留空）") {
                    SecureField("", text: Binding(get: { connection.key }, set: connection.updateKey))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityLabel(Text("API 密钥（本机服务可留空）"))
                        .accessibilityIdentifier("model-key").focused($editing)
                    if connection.hasSavedKey {
                        Text(interfaceText("已保存在钥匙串，留空沿用现有密钥。")).font(.footnote)
                    }
                }
                if connection.busy {
                    Button("取消", role: .cancel) { connection.cancel() }.accessibilityIdentifier("cancel-model-detection")
                } else {
                    Button("检测可用模型") { editing = false; filter = ""; connection.detect() }
                        .accessibilityIdentifier("detect-models")
                        .onScrollVisibilityChange(threshold: 0.95) { detectionVisible = $0 }
                }
                if let message = connection.message {
                    Text(message).font(.callout).textSelection(.enabled).accessibilityIdentifier("model-status")
                }
            } footer: {
                Text("兼容接口示例：https://服务地址/v1。密钥保存在系统钥匙串，仅用于当前服务。")
            }
            Section {
                SettingsField("模型名称") {
                    TextField("", text: field(\.model)).accessibilityLabel(Text("模型名称"))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("model-name").focused($editing)
                }
                if connection.models.count > 8 {
                    TextField(interfaceText("搜索可用模型"), text: $filter)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("model-filter")
                }
                if !connection.matchedSingleModel {
                    ForEach(connection.models.filter { filter.isEmpty || $0.localizedStandardContains(filter) }, id: \.self) { name in
                        Button { connection.update(\.model, name) } label: {
                            HStack {
                                Text(name)
                                Spacer()
                                if name == connection.configuration.model { Image(systemName: "checkmark").accessibilityHidden(true) }
                            }
                        }
                    }
                }
            }
            Section("任务授权") {
                Label(interfaceText("每次发送前都会列出服务和资料。取消即撤销本次授权，操作网页需单独确认。"), systemImage: "hand.raised")
                    .font(.footnote).foregroundStyle(.secondary)
                DisclosureGroup("范围") {
                    Text("只读取所选页面的正文，不读取输入框、密码或 Cookie。此步骤不联系模型服务。")
                    Text("检测到的个人信息会脱敏；发现密钥或登录令牌会停止发送。请仍检查预览内容。")
                    Text("私密分析只在本次界面保留，不自动保存任务、来源网址或回答。发送前会说明模型服务；主动保存或导出后，结果会保留在设备上。")
                }.font(.callout).accessibilityIdentifier("model-consent-scope")
            }
            if connection.hasSavedKey {
                Section {
                    Button(interfaceText("清除已保存的密钥"), role: .destructive) { clearing = true }
                }
            }
        }
        .localizedNavigationTitle("模型服务")
        .navigationBarTitleDisplayMode(.inline)
        .guardSettingsDraft(connection.dirty, editing: $editing)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("保存设置") {
                    editing = false
                    if connection.save(in: settings) { onSaved?() }
                }.disabled(connection.busy || connection.configuration.model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityIdentifier("save-model")
            }
            ToolbarItemGroup(placement: .keyboard) {
                if editing {
                    if !detectionVisible && !connection.busy {
                        Button("检测可用模型") { editing = false; filter = ""; connection.detect() }
                            .accessibilityIdentifier("keyboard-detect-models")
                    }
                    Spacer()
                    Button("收起键盘") { editing = false }.accessibilityIdentifier("model-dismiss-keyboard")
                }
            }
        }
        .alert(interfaceText("清除已保存的密钥"), isPresented: $clearing) {
            Button(interfaceText("清除已保存的密钥"), role: .destructive) { connection.removeKey() }
            Button("取消", role: .cancel) {}
        } message: { Text(verbatim: connection.configuration.endpoint) }
        .onAppear { connection.load(settings.model) }
        .scrollDismissesKeyboard(.interactively)
        .onDisappear { connection.cancel() }
    }
}
