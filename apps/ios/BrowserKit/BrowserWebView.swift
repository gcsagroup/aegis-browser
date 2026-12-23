import SwiftUI
import WebKit

public struct BrowserWebView: UIViewRepresentable {
    public let webView: WKWebView

    private let onFind: (() -> Void)?
    private let onScroll: ((Bool) -> Void)?
    private let onImage: ((UIImage) -> Void)?
    private let onTranslatedPress: ((CGPoint) -> Void)?

    public init(webView: WKWebView, onFind: (() -> Void)? = nil, onScroll: ((Bool) -> Void)? = nil,
                onImage: ((UIImage) -> Void)? = nil, onTranslatedPress: ((CGPoint) -> Void)? = nil) {
        self.onTranslatedPress = onTranslatedPress
        self.webView = webView; self.onFind = onFind; self.onScroll = onScroll; self.onImage = onImage
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public func makeUIView(context: Context) -> WKWebView {
        (webView as? BrowserContentWebView)?.onFind = onFind
        context.coordinator.onScroll = onScroll
        (webView as? BrowserContentWebView)?.onImage = onImage
        context.coordinator.scrollView = webView.scrollView
        context.coordinator.updatePress(onTranslatedPress, in: webView)
        webView.scrollView.panGestureRecognizer.addTarget(context.coordinator, action: #selector(Coordinator.didPan(_:)))
        return webView
    }
    public func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.updatePress(onTranslatedPress, in: uiView)
        (uiView as? BrowserContentWebView)?.onFind = onFind
        context.coordinator.onScroll = onScroll
        (uiView as? BrowserContentWebView)?.onImage = onImage
    }
    public static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        (uiView as? BrowserContentWebView)?.onFind = nil
        uiView.scrollView.panGestureRecognizer.removeTarget(coordinator, action: #selector(Coordinator.didPan(_:)))
        coordinator.updatePress(nil, in: uiView)
        coordinator.onScroll = nil
        (uiView as? BrowserContentWebView)?.onImage = nil
        coordinator.scrollView = nil
    }

    /// 只响应用户在网页上的拖动，不更换 WebKit 的滚动代理，也不读取页面内容。
    @MainActor public final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        private var press: UILongPressGestureRecognizer?
        private var showOriginal: ((CGPoint) -> Void)?

        func updatePress(_ action: ((CGPoint) -> Void)?, in view: WKWebView) {
            showOriginal = action
            if action == nil, let press {
                view.removeGestureRecognizer(press)
                self.press = nil
            } else if action != nil && press == nil {
                let gesture = UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:)))
                gesture.delegate = self
                gesture.cancelsTouchesInView = false
                view.addGestureRecognizer(gesture)
                press = gesture
            }
        }

        public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                                      shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool { true }

        @objc private func pressed(_ gesture: UILongPressGestureRecognizer) {
            guard gesture.state == .began, let view = gesture.view, !view.bounds.isEmpty else { return }
            let p = gesture.location(in: view)
            showOriginal?(CGPoint(x: p.x / view.bounds.width, y: p.y / view.bounds.height))
        }

        weak var scrollView: UIScrollView?
        var onScroll: ((Bool) -> Void)?
        private var anchor: CGFloat = 0

        @objc func didPan(_ gesture: UIPanGestureRecognizer) {
            guard let scrollView else { return }
            let translation = gesture.translation(in: scrollView).y
            if gesture.state == .began { anchor = translation; return }
            guard gesture.state == .changed else { return }
            let offset = scrollView.contentOffset.y + scrollView.adjustedContentInset.top
            guard scrollView.contentSize.height > scrollView.bounds.height + 120, offset > 12 else {
                onScroll?(false); anchor = translation; return
            }
            if translation - anchor < -48 {
                onScroll?(true); anchor = translation
            } else if translation - anchor > 24 {
                onScroll?(false); anchor = translation
            }
        }
    }
}

/// 网页取得焦点后，查找快捷键由 WebKit 的响应链处理。
final class BrowserContentWebView: WKWebView {
    var onImage: ((UIImage) -> Void)?

    // 只往 WebKit 正在显示的菜单里补充识字，不再用第二套长按菜单抢手势。
    func addImageRecognitionToMenu() {
        guard onImage != nil else { return }
        func interactions(in view: UIView) -> [UIContextMenuInteraction] {
            view.interactions.compactMap { $0 as? UIContextMenuInteraction }
                + view.subviews.flatMap { interactions(in: $0) }
        }
        for interaction in interactions(in: self) {
            let point = interaction.location(in: self)
            guard bounds.contains(point) else { continue }
            let page = url
            Task { @MainActor [weak self, weak interaction] in
                guard let self, let image = await WebpageImageHitTest.capture(at: point, in: self),
                      let interaction, self.window != nil, self.url == page, self.onImage != nil,
                      interaction.location(in: self) == point else { return }
                interaction.updateVisibleMenu { menu in
                    let recognize = UIAction(title: AegisLocalization.additional("识别图片文字"),
                                             image: UIImage(systemName: "text.viewfinder")) { [weak self] _ in
                        guard let self, self.url == page else { return }
                        self.onImage?(image)
                    }
                    return menu.replacingChildren([recognize] + menu.children)
                }
            }
        }
    }

    private var terminalNavigation: TerminalNavigation?
    private var installingTerminalDocument = false
    private static let inertHTML = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'none'\"><title></title>"

    func terminateDocument(completion: @escaping @MainActor () -> Void) {
        guard terminalNavigation == nil else { return }
        stopLoading()
        onFind = nil; onDidMoveToWindow = nil
        configuration.userContentController.removeAllUserScripts()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        let terminal = TerminalNavigation(completion: completion)
        terminalNavigation = terminal
        navigationDelegate = terminal
        installingTerminalDocument = true
        terminal.navigation = super.loadHTMLString(Self.inertHTML, baseURL: URL(string: "about:blank")!)
        installingTerminalDocument = false
    }

    override func load(_ request: URLRequest) -> WKNavigation? {
        guard terminalNavigation == nil || installingTerminalDocument else { return nil }
        return super.load(request)
    }
    override func loadHTMLString(_ string: String, baseURL: URL?) -> WKNavigation? {
        guard terminalNavigation == nil || installingTerminalDocument else { return nil }
        return super.loadHTMLString(string, baseURL: baseURL)
    }
    override func loadFileURL(_ URL: URL, allowingReadAccessTo readAccessURL: URL) -> WKNavigation? {
        guard terminalNavigation == nil || installingTerminalDocument else { return nil }
        return super.loadFileURL(URL, allowingReadAccessTo: readAccessURL)
    }
    override func reload() -> WKNavigation? { terminalNavigation == nil ? super.reload() : nil }
    override func reloadFromOrigin() -> WKNavigation? { terminalNavigation == nil ? super.reloadFromOrigin() : nil }
    override func goBack() -> WKNavigation? { terminalNavigation == nil ? super.goBack() : nil }
    override func goForward() -> WKNavigation? { terminalNavigation == nil ? super.goForward() : nil }
    override func go(to item: WKBackForwardListItem) -> WKNavigation? {
        terminalNavigation == nil ? super.go(to: item) : nil
    }

    /// A committed inert document has destroyed the prior JS realm. If UIKit
    /// releases the view first, delegate destruction supplies the same receipt.
    private final class TerminalNavigation: NSObject, WKNavigationDelegate {
        var navigation: WKNavigation?
        private var completion: (@MainActor () -> Void)?
        init(completion: @escaping @MainActor () -> Void) { self.completion = completion }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            guard let navigation, navigation === self.navigation else { return }
            let finish = completion; completion = nil
            finish?()
        }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            decisionHandler(completion != nil && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
        }
        deinit {
            let finish = completion
            Task { @MainActor in finish?() }
        }
    }
    var onFind: (() -> Void)?
    var onDidMoveToWindow: (() -> Void)?
    override var canBecomeFirstResponder: Bool { true }
    override var keyCommands: [UIKeyCommand]? {
        let find = UIKeyCommand(input: "f", modifierFlags: .command, action: #selector(showPageFind))
        find.discoverabilityTitle = AegisLocalization.string("在页面中查找")
        find.wantsPriorityOverSystemBehavior = true
        return [find] + (super.keyCommands ?? [])
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        onDidMoveToWindow?()
    }

    @objc private func showPageFind() {
        onFind?()
    }
}
