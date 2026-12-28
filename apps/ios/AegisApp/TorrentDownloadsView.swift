import BrowserKit
import SwiftUI
import UniformTypeIdentifiers

struct TorrentDownloadsView: View {
    let initialURL: URL?
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var downloads: DownloadManager
    @EnvironmentObject private var torrents: TorrentDownloads
    @State private var magnet = ""
    @State private var importing = false
    @State private var preparing = false
    @State private var input: TorrentInput?
    @State private var preview: TorrentPreview?
    @State private var selection = Set<Int>()
    @State private var confirmStart = false
    @State private var deletion: String?
    @State private var export: ExportedFile?
    @State private var preparedInitialURL = false
    @FocusState private var editing: Bool

    private var busy: Bool { preparing || torrents.busy }

    var body: some View {
        List {
            if !browser.profile.isPrivate {
                if let notice = torrents.notice { message(notice) }
                if let preview, let input {
                    previewSection(input, preview)
                } else {
                    inputSection
                }
                transferOptions
                taskSections
            }
        }
        .navigationTitle(Text(browserKey: "BT 与磁力下载", table: "BTDownloads"))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await torrents.restore()
            guard let initialURL, !preparedInitialURL else { return }
            preparedInitialURL = true
            if initialURL.scheme?.lowercased() == "magnet" { magnet = initialURL.absoluteString }
            await prepare(initialURL)
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
            switch result {
            case .success(let url): Task { await prepare(url) }
            case .failure(let error):
                if (error as? CocoaError)?.code != .userCancelled { torrents.notice = .invalid }
            }
        }
        .sheet(item: $export) { item in
            FileExportPicker(url: item.url) { _ in export = nil }
        }
        .alert(Text(browserKey: "确认开始 BT 下载？", table: "BTDownloads"), isPresented: $confirmStart) {
            Button { start() } label: { Text(browserKey: "允许直连并开始", table: "BTDownloads") }
            Button("取消", role: .cancel) {}
        } message: {
            Text(browserKey: "BT 不经过本站代理。Tracker 与其他节点可看到你的 IP 和资源标识，下载时可能上传文件片段。完成后停止做种。请只下载有权使用的内容。", table: "BTDownloads")
        }
        .confirmationDialog(Text(browserKey: "删除任务和应用内文件？", table: "BTDownloads"),
                            isPresented: Binding(get: { deletion != nil }, set: { if !$0 { deletion = nil } }),
                            titleVisibility: .visible, presenting: deletion) { id in
            Button(role: .destructive) { Task { await torrents.delete(id) } } label: {
                Text(browserKey: "停止并删除", table: "BTDownloads")
            }
            Button("取消", role: .cancel) {}
        } message: { _ in Text(browserKey: "已导出到「文件」的副本不受影响。", table: "BTDownloads") }
    }

    private var inputSection: some View {
        Section {
            TextField("magnet:?xt=…", text: $magnet, axis: .vertical)
                .lineLimit(1...4).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                .focused($editing).accessibilityIdentifier("torrent-magnet")
            HStack {
                Button {
                    editing = false
                    let text = magnet.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard text.utf8.count <= 16 * 1024, text.prefix(8).lowercased() == "magnet:?",
                          let url = URL(string: text) else { torrents.notice = .invalid; return }
                    Task { await prepare(url) }
                } label: { Text(browserKey: "预览磁力链接", table: "BTDownloads") }
                .disabled(magnet.isEmpty).accessibilityIdentifier("torrent-preview-magnet")
                Button { editing = false; importing = true } label: { Text(browserKey: "导入种子文件", table: "BTDownloads") }
                    .accessibilityIdentifier("torrent-import")
            }.buttonStyle(.bordered).disabled(busy)
            if preparing { ProgressView() }
        } footer: {
            Text(browserKey: "预览不会连接节点。种子文件上限为 4 MiB。切到后台或私密浏览时暂停，重启应用后需重新添加未完成的任务。", table: "BTDownloads")
        }
    }

    private func prepare(_ url: URL) async {
        guard !busy, TorrentDownloads.canStart(browser) else { return }
        preparing = true
        torrents.notice = nil
        defer { preparing = false }
        do {
            let (source, details) = try await torrents.engine.prepare(url)
            guard !Task.isCancelled, TorrentDownloads.canStart(browser) else { return }
            input = source
            preview = details
            selection = Set(details.files.map(\.index))
        } catch { torrents.notice = .invalid }
    }

    @ViewBuilder
    private func previewSection(_ input: TorrentInput, _ preview: TorrentPreview) -> some View {
        Section {
            Text(verbatim: preview.name.isEmpty ? "Magnet" : preview.name)
                .font(.headline).lineLimit(3).accessibilityIdentifier("torrent-preview")
            let versions = [preview.hasV1 ? "v1" : nil, preview.hasV2 ? "v2" : nil].compactMap { $0 }
            Text(verbatim: "\(versions.joined(separator: " + "))   ·   Tracker × \(preview.trackerCount)")
                .font(.caption).foregroundStyle(.secondary)
            Text(interfaceText("保存在浏览器下载目录。退到后台时暂停，回到前台后可继续。结束应用后无法恢复未完成的 BT 任务。"))
                .font(.footnote).foregroundStyle(.secondary)
            let discovery = [preview.trackerCount > 0 ? "Tracker" : nil, torrents.options.dht ? "DHT" : nil, torrents.options.pex ? "PEX" : nil].compactMap { $0 }
            Text(verbatim: discovery.joined(separator: " · ")).font(.footnote)
            if preview.files.isEmpty {
                Text(browserKey: "仅在确认后获取磁力链接的文件列表，校验通过后下载全部文件。", table: "BTDownloads")
                    .font(.footnote)
            } else {
                let selectedSize = preview.files.filter { selection.contains($0.index) }.reduce(Int64(0)) { $0 + $1.size }
                HStack {
                    Text(verbatim: "\(selection.count) / \(preview.files.count)   ·   \(size(selectedSize))")
                    Spacer()
                    Button { selection = Set(preview.files.map(\.index)) } label: { Text(browserKey: "全选", table: "BTDownloads") }
                    Button { selection.removeAll() } label: { Text(browserKey: "清空选择", table: "BTDownloads") }
                }.buttonStyle(.borderless)
            }
            HStack {
                Button { editing = false; confirmStart = true } label: { Text("开始下载") }
                    .buttonStyle(.borderedProminent)
                    .disabled(busy || selection.isEmpty && !preview.files.isEmpty || !TorrentDownloads.canStart(browser))
                    .accessibilityIdentifier("torrent-start")
                Button("取消") { clearInput() }.buttonStyle(.bordered).disabled(busy)
                    .accessibilityIdentifier("torrent-dismiss-preview")
            }
        }
        if !preview.files.isEmpty {
            Section {
                ForEach(preview.files) { file in
                    Toggle(isOn: Binding(get: { selection.contains(file.index) }, set: { included in
                        if included { selection.insert(file.index) } else { selection.remove(file.index) }
                    })) { fileLabel(file) }
                    .accessibilityIdentifier("torrent-select-\(file.index)")
                }
            } header: { Text(browserKey: "选择文件", table: "BTDownloads") }
        } else if case .magnet(let uri) = input {
            DisclosureGroup { Text(verbatim: uri).font(.caption).textSelection(.enabled) }
                label: { Text(browserKey: "查看完整磁力链接", table: "BTDownloads") }
        }
    }

    private func start() {
        guard let input, let preview else { return }
        Task {
            if await torrents.start(input: input, preview: preview, selected: selection,
                                    preferences: downloads.transferPreferences, browser: browser) {
                clearInput()
            }
        }
    }

    private func clearInput() {
        magnet = ""
        selection.removeAll()
        preview = nil
        input = nil
    }

    private var transferOptions: some View {
        DisclosureGroup {
            TorrentPreferenceControls()
        } label: {
            // 标识只给标题，避免折叠组覆盖内部开关的辅助功能标识。
            Text(browserKey: "节点发现与限速", table: "BTDownloads").accessibilityIdentifier("torrent-options")
        }
    }

    @ViewBuilder private var taskSections: some View {
        if !torrents.items.isEmpty {
            Section("进行中") {
                ForEach(torrents.items) { item in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(verbatim: item.title.isEmpty ? "Magnet" : item.title).font(.headline)
                        if item.failed { Text("下载失败") }
                        else if item.paused { Text("已暂停").accessibilityIdentifier("torrent-paused") }
                        else if item.status?.state == "metadata" { Text(browserKey: "获取元数据", table: "BTDownloads") }
                        else if item.status?.state == "checking" { Text("正在校验文件") }
                        else { Text("正在下载") }
                        if let status = item.status {
                            if status.totalBytes > 0 {
                                ProgressView(value: Double(status.completedBytes), total: Double(status.totalBytes))
                                Text(verbatim: "\(size(status.completedBytes)) / \(size(status.totalBytes))").font(.caption)
                            }
                            Text(verbatim: "↓ \(size(status.downloadRate))/s   ↑ \(size(status.uploadRate))/s")
                                .font(.caption.monospacedDigit())
                            HStack {
                                Text(browserKey: "节点", table: "BTDownloads")
                                Text(verbatim: String(status.peers))
                                Text(browserKey: "种子", table: "BTDownloads")
                                Text(verbatim: String(status.seeds))
                            }.font(.caption).foregroundStyle(.secondary)
                        }
                        HStack {
                            if !item.failed {
                                Button(item.paused ? "继续下载" : "暂停") {
                                    Task { await torrents.setPaused(!item.paused, id: item.id, browser: browser) }
                                }.accessibilityIdentifier("torrent-pause-resume")
                            }
                            removeButton(item.id)
                        }.buttonStyle(.bordered).disabled(busy)
                    }.padding(.vertical, 5)
                }
            }
        }
        if !torrents.completed.isEmpty {
            Section("已完成") {
                ForEach(torrents.completed) { receipt in
                    DisclosureGroup {
                        ForEach(receipt.files) { file in
                            Button {
                                Task {
                                    do {
                                        let url = try await torrents.engine.fileURL(file, in: receipt)
                                        export = try ExportedFile(url: url)
                                    } catch { torrents.notice = .unavailable }
                                }
                            } label: {
                                HStack {
                                    fileLabel(file)
                                    Spacer()
                                    Image(systemName: "square.and.arrow.down")
                                }
                            }.accessibilityHint("保存到文件").accessibilityIdentifier("torrent-export-\(file.index)")
                        }
                        removeButton(receipt.id)
                    } label: {
                        Text(verbatim: receipt.name.isEmpty ? "Magnet" : receipt.name)
                            .accessibilityIdentifier("torrent-completed")
                    }
                }
            }
        }
        if !torrents.interrupted.isEmpty {
            Section("暂停或失败") {
                ForEach(torrents.interrupted, id: \.self) { id in
                    HStack {
                        Text(verbatim: "BT · " + id.prefix(8))
                        Spacer()
                        removeButton(id)
                    }.buttonStyle(.bordered)
                }
            }
        }
    }

    private func removeButton(_ id: String) -> some View {
        Button("移除", role: .destructive) { deletion = id }.disabled(busy)
    }

    private func size(_ bytes: Int64) -> String {
        ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
    }

    private func fileLabel(_ file: TorrentFile) -> some View {
        VStack(alignment: .leading) {
            Text(verbatim: file.path).lineLimit(3)
            Text(size(file.size)).font(.caption).foregroundStyle(.secondary)
        }
    }

    private func message(_ notice: TorrentDownloads.Notice) -> some View {
        let text: String = switch notice {
        case .invalid: "种子或磁力链接无效，或含不安全的文件路径。"
        case .network: "当前网络不符合下载设置，请检查后手动继续。"
        case .capacity: "所选文件超过下载容量上限。"
        case .unableToStart: "未能开始下载，请核对网络、可用空间和重复任务。"
        case .failed: "传输中断，请检查网络与剩余空间后重试。"
        case .unavailable: "文件不可用或无法保存，请检查设备存储空间。"
        case .paused: "已暂停 BT 下载，返回普通浏览后可手动继续。"
        }
        return Text(browserKey: text, table: "BTDownloads").font(.footnote).accessibilityIdentifier("torrent-notice")
    }
}

struct TorrentPreferenceControls: View {
    @EnvironmentObject private var torrents: TorrentDownloads
    @FocusState private var editing: Bool

    var body: some View {
        Group {
            Toggle("DHT", isOn: $torrents.options.dht).accessibilityIdentifier("torrent-dht")
            Toggle("PEX", isOn: $torrents.options.pex).accessibilityIdentifier("torrent-pex")
            Text(interfaceText("DHT 通过分布式网络寻找节点，PEX 让已连接的节点交换地址。关闭两者后，仍可通过 Tracker 获取节点。"))
                .font(.footnote).foregroundStyle(.secondary)
            rateField("下载限速", $torrents.options.downloadKiB)
            rateField("上传限速", $torrents.options.uploadKiB)
            Text(browserKey: "单位 KiB/s，0 表示不限速，最大 1,000,000。设置只用于新任务。所选总量使用下载设置中的容量上限。", table: "BTDownloads")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func rateField(_ label: String, _ value: Binding<Int32>) -> some View {
        HStack {
            Text(browserKey: label, table: "BTDownloads")
            Spacer()
            TextField("KiB/s", text: Binding(
                get: { String(value.wrappedValue) },
                set: { text in
                    if text.isEmpty { value.wrappedValue = 0 }
                    else if let n = Int32(text), (0...1_000_000).contains(n) { value.wrappedValue = n }
                }
            )).keyboardType(.numberPad).multilineTextAlignment(.trailing).focused($editing)
            Text(verbatim: "KiB/s").font(.footnote).foregroundStyle(.secondary)
        }
    }

}
