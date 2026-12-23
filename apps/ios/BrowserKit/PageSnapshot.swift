import Foundation
import WebKit

public struct PageSnapshot: Identifiable, Codable, Equatable, Sendable {
    public let id: UUID
    public let navigationEpoch: UInt64
    public let url: URL
    public let title: String
    public let text: String
    public let capturedAt: Date
    public let truncated: Bool
}

public enum PageSnapshotError: LocalizedError {
    case unavailable, changed, sensitive, tooLarge
    public var errorDescription: String? {
        switch self {
        case .unavailable: AegisLocalization.string("此页面暂时无法读取，请等待加载完成或换一个普通网页。")
        case .changed: AegisLocalization.string("页面已经变化，请重新确认要使用的页面。")
        case .tooLarge: AegisLocalization.string(LocalizedStringResource("此页内容过多，请改用阅读翻译。", table: "Interface"))
        case .sensitive: AegisLocalization.string("此页面包含登录或支付表单，请换一个不含敏感表单的页面。")
        }
    }
}

extension BrowserTab {
    /// 调用方必须先取得明确授权。固定标签、完整 URL 和导航版本，读取后再次核对。
    public func snapshot(privateReadConfirmed: Bool = false) async throws -> PageSnapshot {
        guard (!profile.isPrivate || privateReadConfirmed), let expectedURL = requestedURL ?? url,
              ["http", "https"].contains(expectedURL.scheme ?? "") else { throw PageSnapshotError.unavailable }
        snapshotReaders += 1
        defer { snapshotReaders -= 1 }
        try await prepareForReading()
        guard url == expectedURL else { throw PageSnapshotError.changed }
        let epoch = navigationEpoch
        let content = try await PageSnapshot.visibleDOM(in: webView, at: expectedURL)
        guard epoch == navigationEpoch, url == expectedURL, !isLoading else { throw PageSnapshotError.changed }
        return PageSnapshot(id: id, navigationEpoch: epoch, url: expectedURL,
                            title: content.title ?? title, text: content.text, capturedAt: Date(), truncated: content.truncated)
    }
}

extension PageSnapshot {
    // 问答、阅读与原页翻译共用控件和隐藏区域的排除规则。
    static let excludedElements = "script,style,template,noscript,iframe,object,canvas,svg,math,form,input,textarea,select,option,button," +
        "[contenteditable],[role=textbox i],[role=searchbox i],[role=combobox i],[role=button i],[role=toolbar i],[role=navigation i]," +
        "[translate=no i],.notranslate,[hidden],[inert],[aria-hidden=true i]"

    /// 从固定文档读取可见文本，拒绝登录、支付及验证码页面。
    @MainActor
    public static func visibleDOM(in webView: WKWebView, at expectedURL: URL) async throws
        -> (title: String?, text: String, truncated: Bool) {
        guard webView.url == expectedURL, !webView.isLoading,
              ["http", "https"].contains(expectedURL.scheme ?? "") else { throw PageSnapshotError.unavailable }
        let script = """
        const expected = expectedURL;
        if (location.href !== expected) return {changed: true};
        if (document.querySelector('input[type=password],input[autocomplete~="cc-number" i],input[autocomplete~="one-time-code" i]')) return {sensitive: true};
        const root = document.querySelector('main,article') || document.body;
        const pieces = [];
        let length = 0;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const parent = node.parentElement;
                if (!parent || parent.isContentEditable || parent.closest('\(excludedElements),nav,footer,aside,[role=banner i],[role=contentinfo i],body>header')) return NodeFilter.FILTER_REJECT;
                for (let element = parent; element; element = element.parentElement) {
                    const style = getComputedStyle(element);
                    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0' || style.contentVisibility === 'hidden') return NodeFilter.FILTER_REJECT;
                }
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        while (walker.nextNode()) {
            const text = walker.currentNode.textContent.replace(/\\s+/g, ' ').trim();
            if (text) { pieces.push(text); length += text.length + 1; }
            if (length > 24000) break;
        }
        return {url: location.href, title: document.title.slice(0, 300), text: pieces.join(' ').slice(0, 24000), truncated: length > 24000};
        """
        let result = try await webView.callAsyncJavaScript(script, arguments: ["expectedURL": expectedURL.absoluteString],
                                                          in: nil, contentWorld: .defaultClient)
        try Task.checkCancellation()
        guard webView.url == expectedURL, !webView.isLoading,
              let value = result as? [String: Any], value["changed"] == nil else { throw PageSnapshotError.changed }
        guard value["sensitive"] == nil else { throw PageSnapshotError.sensitive }
        guard value["url"] as? String == expectedURL.absoluteString,
              let text = value["text"] as? String, !text.isEmpty else { throw PageSnapshotError.unavailable }
        return (value["title"] as? String, text, value["truncated"] as? Bool ?? false)
    }
}
