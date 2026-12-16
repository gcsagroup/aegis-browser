import BrowserKit
import QuickLook
import SwiftUI
import WebKit

struct FilePreviewView: View {
    let item: FilePreviewItem
    var fromDownloads = false
    @Environment(\.dismiss) private var dismiss
    @State private var failure: String?
    @State private var saveCopy = false
    @State private var saved = false
    @State private var pdfSource: FilePreviewItem?
    @State private var draft: ReadingRecord?

    var usesSystemPreview: Bool {
        (fromDownloads || FilePreviewItem.systemExtensions.contains(item.url.pathExtension.lowercased()))
            && QLPreviewController.canPreview(item.url as NSURL)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let failure {
                    ContentUnavailableView(failure, systemImage: "doc.badge.ellipsis")
                } else if FilePreviewItem.readerExtensions.contains(item.url.pathExtension.lowercased()) {
                    FileReaderWebView(item: item) { failure = $0 }
                } else if usesSystemPreview {
                    SystemFilePreview(item: item)
                } else {
                    ContentUnavailableView("此格式暂不支持预览。", systemImage: "doc.badge.ellipsis")
                }
            }
            .navigationTitle(Text(verbatim: item.url.lastPathComponent))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("完成") { dismiss() } }
                if item.url.pathExtension.lowercased() == "pdf" {
                    ToolbarItem(placement: .primaryAction) {
                        Button("阅读与批注", systemImage: "highlighter") { pdfSource = item }
                            .accessibilityIdentifier("preview-pdf-reading")
                    }
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 4) {
                    HStack {
                        Label(interfaceText("只读"), systemImage: "lock")
                        Text(verbatim: item.url.lastPathComponent).lineLimit(1).truncationMode(.middle)
                        if saved { Text("文件已保存。") }
                    }.font(.caption).foregroundStyle(.secondary)
                    HStack {
                        Button("保存到文件", systemImage: "folder") { saveCopy = true }
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .accessibilityIdentifier("preview-save-copy")
                        ShareLink(item: item.url) {
                            Label("用其他应用打开", systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity, minHeight: 48)
                                .contentShape(Rectangle())
                        }
                        .accessibilityLabel("用其他应用打开")
                    }
                }
                .padding(.horizontal, 12).padding(.top, 8).background(.bar)
            }
        }
        .sheet(isPresented: $saveCopy) {
            FileExportPicker(url: item.url) { success in saved = success; saveCopy = false }
        }
        .fullScreenCover(item: $draft) { ReadingEditor(record: $0) }
        .pdfReading(source: $pdfSource, draft: $draft)
    }
}

private struct SystemFilePreview: UIViewControllerRepresentable {
    let item: FilePreviewItem
    final class Source: NSObject, QLPreviewControllerDataSource {
        let item: FilePreviewItem
        init(_ item: FilePreviewItem) { self.item = item }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { item.url as NSURL }
    }
    func makeCoordinator() -> Source { Source(item) }
    func makeUIViewController(context: Context) -> QLPreviewController {
        let controller = QLPreviewController()
        controller.dataSource = context.coordinator
        return controller
    }
    func updateUIViewController(_ controller: QLPreviewController, context: Context) {}
}

struct FileReaderWebView: UIViewRepresentable {
    @Environment(\.locale) private var localizationLocale
    let item: FilePreviewItem
    let failed: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(item: item, failed: failed) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        if let page = context.coordinator.page {
            web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        } else {
            Task { @MainActor in failed(FilePreviewItem.Failure.failed.localizedDescription) }
        }
        return web
    }
    func updateUIView(_ view: WKWebView, context: Context) {
        let _ = localizationLocale
        let dialect = AegisLocalization.current.dialect
        guard context.coordinator.dialect != dialect else { return }
        context.coordinator.dialect = dialect
        // 只更新随应用提供的工具栏。保留当前文件、搜索结果与工作表位置。
        guard !view.isLoading, view.url == context.coordinator.page else { return }
        view.callAsyncJavaScript("globalThis.AegisFiles.setLocale(locale);", arguments: ["locale": dialect],
                                 in: nil, in: .page, completionHandler: nil)
    }
    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        coordinator.task?.cancel()
        web.stopLoading()
        web.navigationDelegate = nil
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        let page = Bundle.main.url(forResource: "viewer", withExtension: "html", subdirectory: "file_viewer")
        let item: FilePreviewItem
        let failed: (String) -> Void
        var task: Task<Void, Never>?
        var dialect = AegisLocalization.current.dialect
        init(item: FilePreviewItem, failed: @escaping (String) -> Void) {
            self.item = item
            self.failed = failed
        }
        func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            let isBundledPage = action.navigationType == .other && action.targetFrame?.isMainFrame == true
                && action.request.url?.standardizedFileURL == page?.standardizedFileURL
            decisionHandler(isBundledPage ? .allow : .cancel)
        }
        func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
            task?.cancel()
            task = Task { [weak web, weak self, item] in
                do {
                    guard let root = self?.page?.deletingLastPathComponent() else { throw FilePreviewItem.Failure.failed }
                    let (encoded, worker) = try await Self.read(item, resources: root)
                    try Task.checkCancellation()
                    guard let web else { return }
                    _ = try await web.callAsyncJavaScript(
                        """
                        document.getElementById('filename')?.setAttribute('hidden', '');
                        globalThis.AegisFiles.setLocale(locale);
                        globalThis.AegisFiles.installWorkerSource(worker);
                        await globalThis.AegisFiles.openBase64(name, encoded);
                        return true;
                        """,
                        arguments: ["name": item.url.lastPathComponent, "encoded": encoded, "worker": worker,
                                    "locale": AegisLocalization.current.dialect], in: nil, contentWorld: .page)
                } catch {
                    if !Task.isCancelled { self?.failed(error.localizedDescription) }
                }
            }
        }
        nonisolated private static func read(_ item: FilePreviewItem, resources: URL) async throws -> (String, String) {
            // 通过“文件”选择的 URL 可能来自文件提供方，协调读取期间保持单文件授权。
            var coordinationError: NSError?
            var contents: Result<Data, Error>?
            NSFileCoordinator().coordinate(readingItemAt: item.url, options: .withoutChanges, error: &coordinationError) { url in
                contents = Result {
                    var bytes = Data()
                    try FilePreviewItem.readChunks(url) { bytes.append($0) }
                    return bytes
                }
            }
            if let coordinationError { throw coordinationError }
            guard let contents else { throw FilePreviewItem.Failure.failed }
            let bytes = try contents.get()

            // WKWebView 的 file URL 无法通用地启动相邻脚本。Worker 源码只来自 App 资源。
            let names = ["vendor/mammoth.min.js", "vendor/xlsx.full.min.js", "vendor/markdown-it.min.js", "parser.js", "worker.js"]
            let worker = try names.map { try String(contentsOf: resources.appendingPathComponent($0), encoding: .utf8) }
            return (bytes.base64EncodedString(), worker.joined(separator: "\n;\n"))
        }
        func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failed(error.localizedDescription)
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            failed(FilePreviewItem.Failure.failed.localizedDescription)
        }
    }
}
