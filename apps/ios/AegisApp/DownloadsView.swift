import BrowserKit
import Combine
import SwiftUI

struct DownloadsView: View {
    @EnvironmentObject private var accountSession: AccessAccountSession
    @EnvironmentObject private var downloads: DownloadManager
    @EnvironmentObject private var torrents: TorrentDownloads
    @EnvironmentObject private var browser: BrowserSession
    @Environment(\.dismiss) private var dismiss
    var initialURL: URL?
    var protectedContext: BrowserAccessDownload?
    var requiresChecksum = false
    private var hashPrompt: LocalizedStringKey {
        requiresChecksum ? "预期 SHA-256（必填）" : "预期 SHA-256（可选）"
    }
    @State private var address = ""
    @State private var expectedHash = ""
    @State private var mirrorAddresses = ""
    @State private var importingMetalink = false
    @State private var torrentURL: URL?
    @State private var showsTorrents = false
    @State private var handledInput = false

    @State private var importedPlan: DownloadPlan?
    @State private var error: AegisLocalizedMessage?
    @State private var exportFile: ExportedFile?
    @State private var savedMessage: AegisLocalizedMessage?
    @State private var query = ""
    @State private var filter: DownloadFilter = .all
    @State private var sort: DownloadSort = .newest
    @State private var selection: Set<UUID> = []
    @State private var pendingRemoval: Set<UUID> = []
    @State private var confirmsRemoval = false
    @State private var confirmsEmpty = false
    @State private var previewFile: FilePreviewItem?
    @StateObject private var markdownPreview = MarkdownFilePreview()
    @State private var recoveringFiles = false
    @State private var privateDownloadPlan: DownloadPlan?
    @State private var confirmsPrivateDownload = false
    private enum Field { case address, hash, mirrors }
    @FocusState private var editing: Field?

    private var offersTorrents: Bool {
        protectedContext == nil && !requiresChecksum && TorrentDownloads.canStart(browser)
    }

    private func openTorrent(_ url: URL? = nil) {
        guard offersTorrents else { return }
        editing = nil
        torrentURL = url
        showsTorrents = true
    }

    private enum DownloadFilter: String, CaseIterable {
        case all, active, completed, interrupted
        var title: String {
            switch self {
            case .all: AegisLocalization.string("全部")
            case .active: AegisLocalization.string("进行中")
            case .completed: AegisLocalization.string("已完成")
            case .interrupted: AegisLocalization.string("暂停或失败")
            }
        }
        func includes(_ item: BrowserDownload) -> Bool {
            switch self {
            case .all: true
            case .active: [.queued, .running, .pausing].contains(item.state)
            case .completed: item.state == .completed
            case .interrupted: [.paused, .failed, .cancelled].contains(item.state)
            }
        }
    }
    private enum DownloadSort: String, CaseIterable {
        case newest, name, size
        var title: String {
            switch self {
            case .newest: AegisLocalization.string("最新优先")
            case .name: AegisLocalization.string("按名称")
            case .size: AegisLocalization.string("按文件大小")
            }
        }
    }
    private var visibleItems: [BrowserDownload] {
        downloads.items.filter { item in
            filter.includes(item) && (query.isEmpty || (item.filename + " " + item.currentURL.absoluteString).localizedStandardContains(query))
        }.sorted {
            switch sort {
            case .newest: ($0.createdAt ?? .distantPast) > ($1.createdAt ?? .distantPast)
            case .name: $0.filename.localizedStandardCompare($1.filename) == .orderedAscending
            case .size: max($0.received, $0.expected) > max($1.received, $1.expected)
            }
        }
    }

    @Environment(\.locale) private var localizationLocale
    var body: some View {
        let _ = localizationLocale
        NavigationStack {
            List(selection: $selection) {
                if let error = downloads.storageError {
                    Text(error).foregroundStyle(.red).accessibilityIdentifier("download-storage-error")
                    Button("重试恢复下载记录") { Task { await downloads.retryStorage() } }
                        .accessibilityIdentifier("retry-download-storage")
                }
                if browser.profile.isPrivate {
                    Label(interfaceText("私密浏览 · 保存的下载和记录会保留在设备上。"), systemImage: "lock")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if offersTorrents {
                    Button { openTorrent() } label: {
                        HStack {
                            Label { Text(browserKey: "BT 与磁力下载", table: "BTDownloads") }
                            icon: { Image(systemName: "point.3.connected.trianglepath.dotted") }
                            Spacer()
                            if !torrents.items.isEmpty || !torrents.completed.isEmpty || !torrents.interrupted.isEmpty {
                                Text(verbatim: String(torrents.items.count + torrents.completed.count + torrents.interrupted.count))
                                    .foregroundStyle(.secondary).monospacedDigit()
                            }
                            Image(systemName: "chevron.forward").font(.caption).accessibilityHidden(true)
                        }
                    }.accessibilityIdentifier("torrent-downloads")
                }
                newDownloadSection
                if let plan = importedPlan { metalinkSection(plan) }
                if let error, error.text != downloads.storageError { Text(error.text).foregroundStyle(.red) }
                if let error = markdownPreview.error { Text(error.text).foregroundStyle(.red) }
                if let savedMessage { Text(savedMessage.text).accessibilityIdentifier("download-export-result") }
                storageSection
                Section("筛选与排序") {
                    Picker("下载状态", selection: $filter) {
                        ForEach(DownloadFilter.allCases, id: \.self) { Text($0.title).tag($0) }
                    }.accessibilityIdentifier("download-filter")
                    Picker("排序", selection: $sort) {
                        ForEach(DownloadSort.allCases, id: \.self) { Text($0.title).tag($0) }
                    }.accessibilityIdentifier("download-sort")
                }
                Section("下载记录") {
                    if downloads.items.isEmpty && query.isEmpty && filter == .all {
                        if !offersTorrents || (torrents.items.isEmpty && torrents.completed.isEmpty && torrents.interrupted.isEmpty) {
                            ContentUnavailableView("暂无下载", systemImage: "arrow.down.circle")
                        } else {
                            Text(interfaceText("暂无链接或镜像下载，BT 任务可从上方打开。"))
                        }
                    }
                    else if visibleItems.isEmpty { Text("没有匹配的下载") }
                    ForEach(visibleItems) { item in
                        downloadRow(item).tag(item.id)
                            .swipeActions {
                                Button("移除", role: .destructive) {
                                    pendingRemoval = [item.id]; confirmsRemoval = true
                                }.disabled([.running, .queued, .pausing].contains(item.state))
                            }
                    }
                }
            }
            .localizedNavigationTitle("下载")
            .navigationDestination(isPresented: $showsTorrents) {
                if !browser.profile.isPrivate { TorrentDownloadsView(initialURL: torrentURL) }
            }
            .searchable(text: $query, prompt: "搜索文件名或网址")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() }.keyboardShortcut(.escape, modifiers: []) }
                ToolbarItem(placement: .topBarLeading) { EditButton().accessibilityIdentifier("edit-downloads") }
                if !selection.isEmpty {
                    ToolbarItemGroup(placement: .bottomBar) {
                        Button("全选筛选结果") { selection = Set(visibleItems.map(\.id)) }
                        Spacer()
                        Button("管理所选 \(selection.count) 项") { pendingRemoval = selection; confirmsRemoval = true }
                            .accessibilityIdentifier("manage-selected-downloads")
                    }
                }
            }
            .alert("保存私密浏览中的下载？", isPresented: $confirmsPrivateDownload) {
                Button("确认下载并保留记录") {
                    if let privateDownloadPlan { start(privateDownloadPlan) }
                    privateDownloadPlan = nil
                }
                Button("取消", role: .cancel) { privateDownloadPlan = nil }
            } message: {
                Text(AegisLocalization.string("文件、下载链接和下载记录会保留在设备上，退出私密浏览后不会自动删除。")
                     + "\n\n" + (privateDownloadPlan?.urls.map(\.absoluteString).joined(separator: "\n") ?? ""))
            }
            .confirmationDialog("如何移除下载？", isPresented: $confirmsRemoval, titleVisibility: .visible) {
                Button("仅移除记录，保留文件") { remove(includingFiles: false) }
                Button("记录和文件移入回收站", role: .destructive) { remove(includingFiles: true) }
            } message: { Text("记录会先备份。保留的文件可重新识别，回收站文件在清空前可以恢复。正在下载的项目需要先暂停。") }
            .confirmationDialog("永久清空回收站？", isPresented: $confirmsEmpty, titleVisibility: .visible) {
                Button("永久删除回收站文件", role: .destructive) {
                    do { try downloads.emptyRecycleBin(); savedMessage = .resource("回收站已清空。") }
                    catch { self.error = .error(error) }
                }
            } message: { Text("只删除回收站中的文件，不能撤销。当前下载列表和其他备份不受影响。") }
        }
        .fileImporter(isPresented: $importingMetalink, allowedContentTypes: [.data, .xml], allowsMultipleSelection: false) { result in
            do {
                let url = try result.get()[0]
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                guard (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) <= 1_048_576 else { throw DownloadPlanError.invalidMetalink }
                importedPlan = try DownloadPlan.metalink(Data(contentsOf: url)); error = nil
            } catch { self.error = .error(error) }
        }
        .onAppear {
            markdownPreview.bind(browser)
            downloads.refreshStorageUsage()
            guard !handledInput else { return }
            handledInput = true
            if let url = initialURL, url.scheme?.lowercased() == "magnet" || url.isFileURL && url.pathExtension.lowercased() == "torrent" {
                openTorrent(url)
            } else {
                address = initialURL?.absoluteString ?? ""
            }
        }
        .onDisappear { markdownPreview.close() }
        .sheet(item: $previewFile) { item in FilePreviewView(item: item, fromDownloads: true) }
        .sheet(item: $markdownPreview.document) { document in MarkdownReaderView(initial: document) }
        .sheet(item: $exportFile) { file in
            FileExportPicker(url: file.url) { saved in
                exportFile = nil
                savedMessage = .resource(saved ? "文件已保存。" : "已取消")
            }
        }
    }

    private var newDownloadSection: some View {
        Section("新建下载") {
            SettingsField("文件链接") {
                TextField("https://example.com/file", text: $address).keyboardType(.URL)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityIdentifier("download-url")
                    .focused($editing, equals: .address)
            }
            SettingsField(hashPrompt) {
                TextField("SHA-256", text: $expectedHash)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityIdentifier("download-hash")
                    .focused($editing, equals: .hash)
            }
            DisclosureGroup("备用镜像（每行一个）") {
                TextField("备用文件链接", text: $mirrorAddresses, axis: .vertical)
                    .lineLimit(2...6).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .accessibilityIdentifier("download-mirrors").focused($editing, equals: .mirrors)
                Text("镜像失败后从下一个地址重新下载；不会合并不同镜像的文件片段。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Button("导入 Metalink 文件") { importingMetalink = true }.accessibilityIdentifier("import-metalink")
            Button {
                editing = nil
                let input = address.trimmingCharacters(in: .whitespacesAndNewlines)
                if offersTorrents, input.prefix(7).lowercased() == "magnet:",
                   input.utf8.count <= 16 * 1024, let url = URL(string: input) {
                    address = ""
                    openTorrent(url)
                    return
                }
                do {
                    let inputs = [address] + mirrorAddresses.split(whereSeparator: \.isNewline).map(String.init)
                    let urls = try inputs.map { try DownloadManager.validatedURL($0) }
                    requestDownload(DownloadPlan(urls: urls, sha256: expectedHash))
                } catch { self.error = .error(error) }
            } label: { Text("开始下载").frame(maxWidth: .infinity) }
            .buttonStyle(.borderedProminent)
            .disabled(address.isEmpty || !downloads.isReady ||
                      (requiresChecksum && expectedHash.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            .accessibilityIdentifier("start-download")
            Text("仅下载你指定的文件，不会执行或安装。登录后才能访问的文件可能需要网站提供直接下载链接。")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func metalinkSection(_ plan: DownloadPlan) -> some View {
        Section("确认 Metalink 下载") {
            Text(plan.filename ?? "")
            if let size = plan.size { Text(ByteCountFormatter.string(fromByteCount: size, countStyle: .file)) }
            ForEach(Array(plan.urls.enumerated()), id: \.offset) { _, url in Text(url.absoluteString).font(.caption) }
            Text(plan.sha256 != nil ? "包含 SHA-256 校验值" : "包含 SHA-512 校验值").font(.caption)
            Button("确认并开始下载") {
                requestDownload(plan)
            }.disabled(!downloads.isReady).accessibilityIdentifier("confirm-metalink")
            Button("取消", role: .cancel) { importedPlan = nil }
        }
    }

    private func requestDownload(_ plan: DownloadPlan) {
        if requiresChecksum && [plan.sha256, plan.sha512].compactMap({ $0 })
            .allSatisfy({ $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
            error = .resource("SHA-256 应为 64 位十六进制字符。")
            return
        }
        error = nil
        if browser.profile.isPrivate {
            privateDownloadPlan = plan
            confirmsPrivateDownload = true
        } else { start(plan) }
    }

    private func start(_ plan: DownloadPlan) {
        let captured = protectedContext
        if captured != nil, plan.urls.count != 1 {
            error = .resource("账户代理下载仅支持当前网站，不支持备用镜像。")
            return
        }
        Task {
            do {
                _ = try await accountSession.startDownload(plan, captured: captured,
                                                           browser: browser, downloads: downloads)
                importedPlan = nil
                error = nil
            } catch {
                if captured != nil { self.error = .resource("账户代理下载不可用。") }
                else { self.error = .error(error) }
            }
        }
    }

    private var storageSection: some View {
        Section {
            DisclosureGroup("下载设置与存储") {
                DownloadPreferenceControls()
                Text("下载与备份占用：\(ByteCountFormatter.string(fromByteCount: downloads.storedBytes, countStyle: .file))")
                Text("回收站占用：\(ByteCountFormatter.string(fromByteCount: downloads.recycleBinBytes, countStyle: .file))")
                if let available = downloads.availableBytes { Text("设备可用空间：\(ByteCountFormatter.string(fromByteCount: available, countStyle: .file))") }
                NavigationLink("备份与恢复") {
                    RecordRecoveryView(fileURL: downloads.recordFileURL, availableBackups: { downloads.backups },
                        reload: { try await downloads.reloadRecords() },
                        restore: { try await downloads.restoreBackup($0) },
                        reset: { try await downloads.resetRecords() })
                }.accessibilityIdentifier("download-recovery")
                Button("找回已完成文件") { recoverFiles(fromRecycleBin: false) }
                    .disabled(downloads.hasActiveDownloads || recoveringFiles).accessibilityIdentifier("recover-download-files")
                Button("恢复回收站文件") { recoverFiles(fromRecycleBin: true) }
                    .disabled(downloads.hasActiveDownloads || recoveringFiles || downloads.recycleBinBytes == 0)
                Button("清空回收站", role: .destructive) { confirmsEmpty = true }
                    .disabled(recoveringFiles || downloads.recycleBinBytes == 0)
                if recoveringFiles { ProgressView("正在校验文件").accessibilityIdentifier("download-recovery-progress") }
                Text("后台下载由系统调度。强制退出 App 会中止后台传输；重新打开后请确认状态并继续。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private func downloadRow(_ item: BrowserDownload) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(item.filename).font(.headline).lineLimit(2)
            HStack {
                Text(verbatim: (item.mirrors?.count ?? 1) > 1 ? interfaceText("镜像") : item.currentURL.scheme?.uppercased() ?? "")
                Text(verbatim: item.currentURL.host ?? "").lineLimit(1).truncationMode(.middle)
            }.font(.caption).foregroundStyle(.secondary)
            Text(stateTitle(item.state)).accessibilityIdentifier("download-state-\(item.id)")
            if let message = item.message { Text(message).font(.caption).foregroundStyle(.secondary) }
            if (item.mirrors?.count ?? 1) > 1 { Text("镜像 \((item.mirrorIndex ?? 0) + 1) / \(item.mirrors?.count ?? 1)").font(.caption) }
            if [.running, .queued].contains(item.state) {
                if item.state == .running {
                    if let progress = item.progress {
                        ProgressView(value: progress).accessibilityLabel("下载进度")
                            .accessibilityValue(progress.formatted(.percent.precision(.fractionLength(0))))
                    } else { ProgressView("正在下载") }
                }
                Text(ByteCountFormatter.string(fromByteCount: item.received, countStyle: .file)).font(.caption)
                HStack {
                    Button("暂停") { downloads.pause(item.id) }
                    Button("取消下载", role: .destructive) { downloads.cancel(item.id) }
                }
            } else if item.state == .pausing { ProgressView("正在暂停") }
            else if item.state == .completed {
                if let hash = item.sha256 {
                    DownloadIntegrityView(hash: hash)
                    Text(item.expectedSHA256 == nil ? "已计算文件摘要，未提供可信预期值。" : "与预期 SHA-256 一致。")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if item.expectedSHA512 != nil { Text("与预期 SHA-512 一致。").font(.caption) }
                ViewThatFits(in: .horizontal) {
                    HStack { fileActions(item) }.fixedSize(horizontal: true, vertical: false)
                    VStack(alignment: .leading, spacing: 8) { fileActions(item) }
                }.labelStyle(.titleAndIcon)
            } else {
                Button(item.state == .paused ? "继续下载" : "重新下载") {
                    do { try downloads.resume(item.id) } catch { self.error = .error(error) }
                }.disabled(!downloads.isReady)
            }
        }.padding(.vertical, 8).buttonStyle(.bordered).accessibilityElement(children: .contain)
    }

    @ViewBuilder private func fileActions(_ item: BrowserDownload) -> some View {
        if offersTorrents, downloads.fileURL(item).pathExtension.lowercased() == "torrent" {
            Button { openTorrent(downloads.fileURL(item)) } label: {
                Text(browserKey: "预览种子", table: "BTDownloads")
            }.accessibilityIdentifier("torrent-downloaded-file")
        } else {
            Button("预览文件", systemImage: "doc.text.magnifyingglass") { showFile(item, preview: true) }
                .accessibilityIdentifier("preview-download-file")
        }
        Button("保存到文件", systemImage: "folder") { showFile(item, preview: false) }.accessibilityIdentifier("save-download-file")
        ShareLink(item: downloads.fileURL(item)) { Label("分享文件", systemImage: "square.and.arrow.up") }
    }
    private func showFile(_ item: BrowserDownload, preview: Bool) {
        let url = downloads.fileURL(item)
        guard markdownPreview.prepareFile(url) else { return }
        if preview, MarkdownDocument.accepts(url) {
            markdownPreview.load(url)
        } else if preview {
            previewFile = FilePreviewItem(url)
        } else {
            do {
                exportFile = try ExportedFile(url: url)
                savedMessage = nil
                error = nil
            } catch {
                self.error = .error(error)
            }
        }
    }
    private func remove(includingFiles: Bool) {
        do {
            try downloads.removeDownloads(pendingRemoval, includingFiles: includingFiles)
            selection.subtract(pendingRemoval); savedMessage = .resource("下载记录已备份并移除。"); error = nil
        } catch { self.error = .error(error) }
    }
    private func recoverFiles(fromRecycleBin: Bool) {
        recoveringFiles = true; error = nil
        Task { @MainActor in
            do {
                let count: Int
                if fromRecycleBin { count = try await downloads.restoreRecycledFiles() }
                else { count = try await downloads.recoverCompletedFiles() }
                savedMessage = .resource("已恢复 \(count) 个文件的记录。")
            } catch { self.error = .error(error) }
            recoveringFiles = false
        }
    }
    private func stateTitle(_ state: BrowserDownload.State) -> String {
        switch state {
        case .queued: AegisLocalization.string("等待下载")
        case .running: AegisLocalization.string("正在下载")
        case .pausing: AegisLocalization.string("正在暂停")
        case .paused: AegisLocalization.string("已暂停")
        case .completed: AegisLocalization.string("已完成")
        case .failed: AegisLocalization.string("下载失败")
        case .cancelled: AegisLocalization.string("已取消")
        }
    }
}

/// 摘要与文件操作位于同一个可选列表项，点整行都应展开摘要，避免误选下载记录。
private struct DownloadIntegrityView: View {
    let hash: String
    @State private var expanded = false

    var body: some View {
        Button { expanded.toggle() } label: {
            HStack {
                Text("SHA-256")
                Spacer()
                Image(systemName: expanded ? "chevron.down" : "chevron.forward").accessibilityHidden(true)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("download-integrity")
        .accessibilityValue(expanded ? interfaceText("已展开") : interfaceText("已收起"))
        if expanded {
            Text(verbatim: hash).font(.caption.monospaced()).textSelection(.enabled)
        }
    }
}

@MainActor
final class MarkdownFilePreview: ObservableObject {
    @Published var document: MarkdownDocument?
    @Published private(set) var error: AegisLocalizedMessage?
    private let read: BrowserInputOwner.Read
    private var generation = UUID()
    private var closed = false
    private var task: Task<Void, Never>?
    private var observers: Set<AnyCancellable> = []
    private weak var browser: BrowserSession?
    init(read: @escaping BrowserInputOwner.Read = { try await MarkdownIO.shared.read($0) }) { self.read = read }
    func bind(_ browser: BrowserSession) {
        guard !closed, self.browser !== browser else { return }
        self.browser = browser
        browser.$profile.dropFirst().sink { [weak self] _ in self?.close() }.store(in: &observers)
        browser.$isWindowClosed.sink { [weak self] value in if value { self?.close() } }.store(in: &observers)
    }
    func reset() {
        generation = UUID(); task?.cancel(); task = nil; document = nil; error = nil
    }
    func prepareFile(_ url: URL) -> Bool {
        guard !closed else { return false }
        // A newer selection owns preflight failures too, before any early return.
        reset()
        guard FileManager.default.fileExists(atPath: url.path) else {
            error = .error(DownloadError.missingFile)
            return false
        }
        return true
    }
    @discardableResult func load(_ url: URL) -> Task<Void, Never>? {
        guard !closed else { return nil }
        reset()
        let token = generation, scope = MarkdownSecurityScope(url), read = read
        let task = Task { [weak self] in
            defer { withExtendedLifetime(scope) {} }
            guard self?.closed == false, self?.generation == token, !Task.isCancelled else { return }
            do {
                let value = try await read(url)
                guard let self, !self.closed, self.generation == token, !Task.isCancelled else { return }
                self.document = value; self.task = nil
            } catch {
                guard let self, !self.closed, self.generation == token, !Task.isCancelled else { return }
                self.error = .error(error); self.task = nil
            }
        }
        self.task = task
        return task
    }
    func close() {
        guard !closed else { return }
        closed = true; reset(); observers.removeAll()
    }
}

struct DownloadPreferenceControls: View {
    @EnvironmentObject private var downloads: DownloadManager
    @State private var error: AegisLocalizedMessage?

    var body: some View {
        Group {
            SettingsPicker("同时下载数量", selection: Binding(get: { downloads.maximumConcurrentDownloads }, set: { downloads.setConcurrencyLimit($0) }), value: AegisLocalization.string("\(downloads.maximumConcurrentDownloads) 个任务")) {
                ForEach(1...4, id: \.self) { Text("\($0) 个任务").tag($0) }
            }.accessibilityIdentifier("download-concurrency")
            Toggle(interfaceText("单文件多线程下载"), isOn: Binding(
                get: { downloads.transferPreferences.parallelRanges == true },
                set: { value in
                    var next = downloads.transferPreferences
                    next.parallelRanges = value
                    do { try downloads.setTransferPreferences(next) } catch { self.error = .error(error) }
                }))
                .accessibilityIdentifier("download-parallel-ranges")
            if downloads.transferPreferences.parallelRanges == true {
                Text(interfaceText("前台下载 4 MiB 以上的文件时，最多并行下载 4 段。服务器不支持或转入后台时，改为从头单线下载。"))
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Toggle("允许蜂窝网络下载", isOn: transferBinding(\.allowsCellular))
            Toggle("允许按流量计费的网络", isOn: transferBinding(\.allowsExpensive))
            Toggle("允许低数据模式下载", isOn: transferBinding(\.allowsConstrained))
            SettingsPicker("单文件容量上限", selection: Binding(get: { downloads.transferPreferences.boundedMaximumBytes }, set: { value in
                var next = downloads.transferPreferences; next.maximumBytes = value
                do { try downloads.setTransferPreferences(next) } catch { self.error = .error(error) }
            }), value: ByteCountFormatter.string(fromByteCount: downloads.transferPreferences.boundedMaximumBytes, countStyle: .file)) {
                Text("100 MB").tag(Int64(100_000_000)); Text("500 MB").tag(Int64(500_000_000))
                Text("1 GB").tag(Int64(1_000_000_000)); Text("5 GB").tag(Int64(5_000_000_000))
            }.accessibilityIdentifier("download-size-limit")
            Text("网络与容量选项只用于之后新建的任务。已有任务、续传和镜像切换沿用开始时的设置；系统仍可能延后后台传输。")
                .font(.footnote).foregroundStyle(.secondary)
            if let error { Text(error.text).foregroundStyle(.red) }
        }
    }

    private func transferBinding(_ key: WritableKeyPath<DownloadTransferPreferences, Bool>) -> Binding<Bool> {
        Binding(get: { downloads.transferPreferences[keyPath: key] }, set: { value in
            var next = downloads.transferPreferences; next[keyPath: key] = value
            do { try downloads.setTransferPreferences(next) } catch { self.error = .error(error) }
        })
    }

}
