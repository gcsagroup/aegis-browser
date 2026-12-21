import ImageIO
import SwiftUI
import UniformTypeIdentifiers
import Vision

struct WebpageCaptureItem: Identifiable {
    let id = UUID()
    let image: UIImage
    let recognizesText: Bool
    var visibleOnly = false

    // 导出、分享、OCR 只接收合成后的像素图。遮盖使用原图归一化坐标，缩放和裁剪不会改变其作用位置。
    @MainActor
    func rendered(crop: CGRect?, masks: [CGRect]) -> UIImage? {
        if masks.isEmpty && crop == nil { return image }
        guard let bitmap = image.cgImage else { return nil }
        let width = image.size.width * image.scale
        let height = image.size.height * image.scale
        guard width > 0, height > 0 else { return nil }
        let full = CGRect(x: 0, y: 0, width: width, height: height)
        func pixels(_ selection: CGRect) -> CGRect {
            CGRect(x: selection.minX * width, y: selection.minY * height,
                   width: selection.width * width, height: selection.height * height)
                .integral.intersection(full)
        }
        let area = crop.map(pixels) ?? full
        guard !area.isEmpty else { return nil }
        if masks.isEmpty && image.imageOrientation == .up {
            return bitmap.cropping(to: area).map { UIImage(cgImage: $0) }
        }
        guard area.width * area.height <= 32_000_000 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = 1
        return UIGraphicsImageRenderer(size: area.size, format: format).image { context in
            context.cgContext.translateBy(x: -area.minX, y: -area.minY)
            UIColor.white.setFill()
            context.fill(full)
            image.draw(in: full)
            UIColor.black.setFill()
            for mask in masks {
                let region = pixels(mask)
                if !region.isEmpty { context.fill(region) }
            }
        }
    }
}

struct WebpageCaptureView: View {
    let item: WebpageCaptureItem
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var settings: BrowserSettings
    @State private var zoom = 1.0
    @State private var editingCrop = false
    @State private var crop: CGRect?
    @State private var pendingCrop: CGRect?
    @State private var editingMask = false
    @State private var masks: [CGRect] = []
    @State private var pendingMask: CGRect?
    private var editing: Bool { editingCrop || editingMask }
    @State private var output: PNGDocument?
    @State private var saves = false
    @State private var sharedImage: WebpageCaptureItem?
    @State private var copied = false
    @State private var showsRecognition = false
    @State private var recognizes = false
    @State private var result = ""
    @State private var message: LocalizedStringResource?
    @State private var remotePreview: OCRUploadPreview?
    @State private var recognition: Task<Void, Never>?

    private var selectedImage: UIImage? { item.rendered(crop: crop, masks: masks) }

    private func resetRecognition() {
        remotePreview = nil
        result = ""
        message = nil
        copied = false
        // 裁剪或遮盖只使旧结果失效，保留重试入口，上传仍需重新预览确认。
    }

    private var title: String {
        if item.recognizesText { return AegisLocalization.additional("识别图片文字") }
        return item.visibleOnly ? interfaceText("截取可见区域") : AegisLocalization.additional("整页截图")
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 8) {
                GeometryReader { geometry in
                    let width = max(1, (geometry.size.width - 24) * zoom)
                    ScrollView([.vertical, .horizontal]) {
                        imagePreview(width: width)
                            .padding(12)
                    }
                    .scrollDisabled(editing)
                    .background(.quaternary)
                }
                if showsRecognition { ocrResult }
                controls
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("完成") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button { recognizeLocally() } label: {
                        Label(AegisLocalization.additional("识别图片文字"), systemImage: "text.viewfinder")
                    }
                    .disabled(editing || recognizes)
                    .accessibilityIdentifier("capture-recognize-selection")
                }
            }
            .onChange(of: crop) { _, _ in resetRecognition() }
            .onChange(of: masks) { _, _ in resetRecognition() }
            .task {
                if item.recognizesText { recognizeLocally() }
            }
            .onDisappear { recognition?.cancel() }
            .sheet(item: $remotePreview) { preview in
                sendPreview(preview)
            }
            .sheet(item: $sharedImage) { image in
                ActivityPicker(image: image.image)
            }
            .fileExporter(isPresented: $saves, document: output, contentType: .png, defaultFilename: "Aegis") { response in
                output = nil
                if case .failure = response { message = LocalizedStringResource("保存图片失败", table: "UIExtras") }
            }
        }
    }

    private func imagePreview(width: CGFloat) -> some View {
        let height = max(1, width * item.image.size.height / max(1, item.image.size.width))
        return Image(uiImage: item.image)
            .resizable()
            .frame(width: width, height: height)
            .overlay(alignment: .topLeading) {
                ForEach(Array(masks.enumerated()), id: \.offset) { _, mask in
                    Rectangle().fill(.black)
                        .frame(width: width * mask.width, height: height * mask.height)
                        .position(x: width * mask.midX, y: height * mask.midY)
                        .accessibilityHidden(true).allowsHitTesting(false)
                }
                if let pendingMask {
                    Rectangle().fill(.black)
                        .frame(width: width * pendingMask.width, height: height * pendingMask.height)
                        .position(x: width * pendingMask.midX, y: height * pendingMask.midY)
                        .allowsHitTesting(false)
                }
                if let crop = pendingCrop ?? crop {
                    Rectangle().strokeBorder(.white, lineWidth: 2)
                        .overlay { Rectangle().strokeBorder(.blue, style: StrokeStyle(lineWidth: 1, dash: [4, 3])) }
                        .frame(width: width * crop.width, height: height * crop.height)
                        .position(x: width * crop.midX, y: height * crop.midY)
                        .allowsHitTesting(false)
                }
                if editing {
                    Rectangle().fill(.clear).contentShape(Rectangle())
                        .gesture(DragGesture(minimumDistance: 4)
                            .onChanged { gesture in
                                let left = max(0, min(1, min(gesture.startLocation.x, gesture.location.x) / width))
                                let top = max(0, min(1, min(gesture.startLocation.y, gesture.location.y) / height))
                                let right = max(0, min(1, max(gesture.startLocation.x, gesture.location.x) / width))
                                let bottom = max(0, min(1, max(gesture.startLocation.y, gesture.location.y) / height))
                                if (right - left) * width >= 4, (bottom - top) * height >= 4 {
                                    let area = CGRect(x: left, y: top, width: right - left, height: bottom - top)
                                    if editingMask { pendingMask = area }
                                    else { pendingCrop = area }
                                }
                            }
                            .onEnded { _ in
                                if editingMask, let pendingMask { masks.append(pendingMask) }
                                if editingCrop, let pendingCrop { crop = pendingCrop }
                                pendingCrop = nil
                                pendingMask = nil
                            })
                }
            }
            .accessibilityIdentifier("webpage-image-preview")
    }

    private var ocrResult: some View {
        VStack(alignment: .leading, spacing: 6) {
            if recognizes { ProgressView(AegisLocalization.additional("正在识别文字…")) }
            if !result.isEmpty {
                ScrollView {
                    Text(result).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                        .accessibilityIdentifier("webpage-ocr-result")
                }.frame(minHeight: 32, maxHeight: 120)
                Button(AegisLocalization.additional("复制全部文字")) { UIPasteboard.general.string = result; copied = true }
            }
            if let service = OCRService.configured(for: settings.imageOCR) {
                Button("用服务器识别") {
                    guard let image = selectedImage else { message = LocalizedStringResource("无法读取图片", table: "UIExtras"); return }
                    remotePreview = OCRUploadPreview(image: image, service: service)
                }.disabled(recognizes || editing)
                    .accessibilityIdentifier("webpage-ocr-remote")
            }
        }.padding(.horizontal)
    }

    private var controls: some View {
        VStack(spacing: 8) {
            if let message {
                Text(verbatim: AegisLocalization.string(message)).font(.footnote).foregroundStyle(.secondary)
                    .accessibilityIdentifier("webpage-capture-status")
            }
            if copied { Text(AegisLocalization.additional("已复制")).font(.footnote).foregroundStyle(.secondary) }
            if editingMask {
                Text(interfaceText("拖动遮盖隐私信息。识别和导出都会使用遮盖后的图片。")).font(.footnote)
            } else if editingCrop {
                Text(AegisLocalization.additional("拖动选取要保留的区域")).font(.footnote)
            } else {
                Slider(value: $zoom, in: 0.55...2.3)
                    .accessibilityLabel(AegisLocalization.additional("缩放预览"))
            }
            ViewThatFits(in: .horizontal) {
                HStack { imageActions }.fixedSize(horizontal: true, vertical: false)
                VStack { imageActions }
            }.buttonStyle(.bordered)
        }.padding([.horizontal, .bottom])
    }

    @ViewBuilder private var imageActions: some View {
        if !editingMask {
            Button(editingCrop ? AegisLocalization.additional("完成裁剪") : AegisLocalization.additional("裁剪")) {
                pendingCrop = nil
                editingCrop.toggle()
            }
                .disabled(recognizes).accessibilityIdentifier("webpage-crop")
            if crop != nil { Button(AegisLocalization.additional("恢复整张")) { crop = nil }.disabled(recognizes) }
        }
        if !editingCrop {
            Button(editingMask ? AegisLocalization.string("完成") : interfaceText("遮盖")) {
                if let pendingMask { masks.append(pendingMask) }
                pendingMask = nil
                editingMask.toggle()
            }.disabled(recognizes).accessibilityIdentifier("webpage-mask")
            if editingMask && !masks.isEmpty {
                Button("撤销") { masks.removeLast() }.accessibilityIdentifier("webpage-mask-undo")
            }
        }
        if !item.recognizesText && !editing {
            Menu(AegisLocalization.additional("导出图片")) {
                Button(AegisLocalization.additional("复制图片")) {
                    guard let image = selectedImage else { message = LocalizedStringResource("无法读取图片", table: "UIExtras"); return }
                    UIPasteboard.general.image = image
                    copied = true
                }
                Button(AegisLocalization.additional("保存 PNG")) {
                    guard let data = selectedImage?.pngData() else { message = LocalizedStringResource("保存图片失败", table: "UIExtras"); return }
                    output = PNGDocument(data: data)
                    saves = true
                }
                Button(AegisLocalization.additional("分享图片")) {
                    guard let image = selectedImage else { message = LocalizedStringResource("无法读取图片", table: "UIExtras"); return }
                    sharedImage = WebpageCaptureItem(image: image, recognizesText: false)
                }
            }
        }
    }

    private func sendPreview(_ preview: OCRUploadPreview) -> some View {
        NavigationStack {
            VStack(spacing: 16) {
                Image(uiImage: preview.image).resizable().scaledToFit()
                Text("仅将预览中的图片发送给下列服务器。")
                Text(preview.service.destination).font(.footnote).foregroundStyle(.secondary)
                Button(AegisLocalization.additional("发送并识别")) {
                    remotePreview = nil
                    guard OCRService.configured(for: settings.imageOCR) == preview.service else {
                        message = "服务器设置已变更，请重新打开上传预览。"
                        return
                    }
                    recognizeRemotely(preview.image, service: preview.service)
                }.buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("webpage-ocr-send")
            }.padding()
                .navigationTitle(AegisLocalization.additional("确认发送图片"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { remotePreview = nil }
                } }
        }
    }

    private func recognizeLocally() {
        guard !recognizes, !editing else { return }
        showsRecognition = true
        copied = false
        message = nil
        guard let data = selectedImage?.pngData() else { message = LocalizedStringResource("无法读取图片", table: "UIExtras"); return }
        recognizes = true
        recognition = Task {
            defer { recognizes = false }
            do {
                let text = try await Task.detached(priority: .userInitiated) { try OCRService.localText(data) }.value
                guard !Task.isCancelled else { return }
                result = text
                message = text.isEmpty ? LocalizedStringResource("本机未识别到文字", table: "UIExtras") : nil
            } catch {
                if !Task.isCancelled { message = LocalizedStringResource("本机识别不可用", table: "UIExtras") }
            }
        }
    }

    private func recognizeRemotely(_ image: UIImage, service: OCRService) {
        guard let data = image.pngData() else { message = LocalizedStringResource("无法读取图片", table: "UIExtras"); return }
        recognizes = true
        message = nil
        recognition = Task {
            defer { recognizes = false }
            do {
                let text = try await service.recognize(data)
                guard !Task.isCancelled else { return }
                if !text.isEmpty { result = text }
                message = text.isEmpty ? LocalizedStringResource("服务器未识别到文字", table: "UIExtras") : "已用服务器识别"
            } catch {
                if !Task.isCancelled { message = LocalizedStringResource("服务器识别失败，可重试", table: "UIExtras") }
            }
        }
    }
}

private struct ActivityPicker: UIViewControllerRepresentable {
    let image: UIImage

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [image], applicationActivities: nil)
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

private struct PNGDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.png]
    let data: Data

    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        self.data = data
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

private struct OCRUploadPreview: Identifiable {
    let id = UUID()
    let image: UIImage
    let service: OCRService
}

struct OCRService: Equatable, Sendable {
    let url: URL
    let token: String?

    var destination: String {
        var origin = URLComponents(url: url, resolvingAgainstBaseURL: false)
        origin?.path = ""
        return origin?.string ?? url.absoluteString
    }

    static func httpsEndpoint(_ endpoint: String) -> URL? {
        endpointURL(endpoint, scheme: "https")
    }

    private static func endpointURL(_ endpoint: String, scheme: String) -> URL? {
        guard endpoint.utf8.count <= 2048,
              let components = URLComponents(string: endpoint.trimmingCharacters(in: .whitespacesAndNewlines)),
              components.scheme?.lowercased() == scheme, let host = components.host, !host.isEmpty,
              components.percentEncodedPath == "/v1/ocr", components.query == nil, components.fragment == nil,
              components.user == nil, components.password == nil,
              components.port.map({ (1...65535).contains($0) }) ?? true else { return nil }
        return components.url
    }

    static func configured(for configuration: ImageOcrConfiguration) -> Self? {
        switch configuration.mode {
        case .local:
            return nil
        case .custom:
            return httpsEndpoint(configuration.endpoint).map { Self(url: $0, token: nil) }
        case .official:
            break
        }
        var endpoint = Bundle.main.object(forInfoDictionaryKey: "AegisOCRServiceURL") as? String
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        endpoint = env["AEGIS_OCR_TEST_URL"] ?? endpoint
        if let testEndpoint = env["AEGIS_OCR_TEST_URL"], let token = env["AEGIS_OCR_TEST_TOKEN"],
           let url = endpointURL(testEndpoint, scheme: "http"), url.host == "127.0.0.1" {
            return Self(url: url, token: token)
        }
        #endif
        return endpoint.flatMap(httpsEndpoint).map { Self(url: $0, token: nil) }
    }

    nonisolated static func localText(_ data: Data) throws -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        let supported = try request.supportedRecognitionLanguages()
        let languages = ["zh-Hans", "zh-Hant", "en-US"].filter(supported.contains)
        if !languages.isEmpty { request.recognitionLanguages = languages }
        try VNImageRequestHandler(data: data).perform([request])
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        return normalizedText(lines.joined(separator: "\n"))
    }

    // 仅合并汉字之间的空格，保留英文单词、数字、制表符和原有换行。
    nonisolated static func normalizedText(_ text: String) -> String {
        text.replacingOccurrences(of: #"(?<=\p{Han})\p{Zs}+(?=\p{Han})"#, with: "", options: .regularExpression)
    }

    func recognize(_ png: Data) async throws -> String {
        guard png.count <= 8 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = png
        request.setValue("image/png", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 12
        configuration.timeoutIntervalForResource = 16
        let session = URLSession(configuration: configuration, delegate: RejectRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (body, response) = try await session.bytes(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        var data = Data()
        for try await byte in body {
            guard data.count < 128 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        struct Result: Decodable { let text: String }
        return Self.normalizedText(try JSONDecoder().decode(Result.self, from: data).text)
    }

    private final class RejectRedirects: NSObject, URLSessionTaskDelegate, Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest,
                        completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}
