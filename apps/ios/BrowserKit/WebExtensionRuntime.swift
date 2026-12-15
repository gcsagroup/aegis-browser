import Foundation
import WebKit

@available(iOS 18.4, *)
@MainActor
public final class WebExtensionRuntime {
    public enum RuntimeError: Error {
        case missingResources
        case loadRejected
        case backgroundTimedOut
        case invalidSite
    }

    public let controller: WKWebExtensionController
    public private(set) var context: WKWebExtensionContext?
    private var loading = false
    public private(set) var status = "尚未加载"

    public init(isPrivate: Bool) {
        let configuration = isPrivate
            ? WKWebExtensionController.Configuration.nonPersistent()
            : WKWebExtensionController.Configuration.default()
        controller = WKWebExtensionController(configuration: configuration)
    }

    public func apply(to configuration: WKWebViewConfiguration) {
        configuration.webExtensionController = controller
    }

    public func loadSharedResources(from resourceURL: URL?) async throws {
        guard let resourceURL else {
            status = "共享扩展资源缺失"
            throw RuntimeError.missingResources
        }
        guard !loading else { throw RuntimeError.loadRejected }
        if context == nil {
            try await prepareContext(from: resourceURL)
        }
        try await setEnabled(true)
    }

    private func prepareContext(from resourceURL: URL) async throws {
        loading = true
        defer { loading = false }
        let webExtension = try await WKWebExtension(resourceBaseURL: resourceURL)
        let extensionContext = WKWebExtensionContext(for: webExtension)
        extensionContext.uniqueIdentifier = "com.gcsa.aegis.shared.readonly"
        extensionContext.unsupportedAPIs = [
            "browser.downloads",
            "browser.tabs.create",
            "browser.tabs.remove",
            "browser.webNavigation"
        ]
        context = extensionContext
    }

    public func setEnabled(_ enabled: Bool) async throws {
        guard let context else { throw RuntimeError.loadRejected }
        if !enabled {
            if context.isLoaded { try controller.unload(context) }
            status = "Shared WebExtension 已停用"
            return
        }
        guard !loading else { throw RuntimeError.loadRejected }
        loading = true
        defer { loading = false }
        status = "WebExtension 正在初始化"
        do {
            if !context.isLoaded { try controller.load(context) }
            // 挂入控制器不代表后台脚本已就绪。保持上下文存活，等 WebKit 确认启动结果。
            if context.webExtension.hasBackgroundContent { try await loadBackground(context) }
            guard context.isLoaded else { throw RuntimeError.loadRejected }
            status = "Shared WebExtension 已加载"
        } catch {
            if context.isLoaded { try? controller.unload(context) }
            if status != "Shared WebExtension 已停用" { status = "共享扩展加载失败" }
            throw error
        }
    }

    private func loadBackground(_ context: WKWebExtensionContext) async throws {
        // WebKit 启动失败时可能不回调。只接受第一次完成，迟到的回复不能重新启用扩展。
        let (result, completion) = AsyncThrowingStream<Void, Error>.makeStream()
        let timeout = Task {
            try await Task.sleep(for: .seconds(10))
            completion.finish(throwing: RuntimeError.backgroundTimedOut)
        }
        defer { timeout.cancel() }
        context.loadBackgroundContent { error in completion.finish(throwing: error) }
        var iterator = result.makeAsyncIterator()
        _ = try await iterator.next()
        try Task.checkCancellation()
    }

    public func revokeSitePermission(_ url: URL) throws {
        guard let context else { throw RuntimeError.loadRejected }
        guard ["http", "https"].contains(url.scheme ?? ""), url.host != nil, url.user == nil, url.password == nil
        else { throw RuntimeError.invalidSite }
        context.setPermissionStatus(.deniedExplicitly, for: url)
    }
}
