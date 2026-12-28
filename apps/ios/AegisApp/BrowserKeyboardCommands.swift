import BrowserKit
import Combine
import OSLog
import SwiftUI
import UIKit
import WebKit

/// 按当前窗口分派快捷键，避免只在菜单展开后才能使用。
struct BrowserKeyboardActions {
    let newTab: () -> Void
    let closeTab: () -> Void
    let editAddress: () -> Void
    let find: () -> Void
    let reload: () -> Void
    let back: () -> Void
    let forward: () -> Void
    var canCloseTab = true
    var canUsePageCommands = true

    @MainActor static func forWindow(_ browser: BrowserSession, presentation: BrowserPresentationCoordinator,
                                     editAddress: @escaping () -> Void = {}) -> Self? {
        guard !browser.isWindowClosed, !presentation.blocksBrowserCommands else { return nil }
        let hasVisibleTab = browser.activeTab != nil
        func allowed(_ action: () -> Void) {
            guard !browser.isWindowClosed, !presentation.blocksBrowserCommands else { return }
            action()
        }
        // FocusedValues may cache this action across a rapid new-tab command.
        // Resolve the tab in this owning window when the key actually executes.
        func onCurrentTab(_ action: (BrowserTab) -> Void) {
            allowed {
                guard let tab = browser.activeTab, !tab.isDisposed else { return }
                action(tab)
            }
        }
        return Self(newTab: { allowed { _ = browser.newTab() } },
                    closeTab: { onCurrentTab { browser.close($0.id) } },
                    editAddress: { onCurrentTab { _ in editAddress() } },
                    find: { onCurrentTab { presentation.request(.find($0.id, $0.instanceID)) } },
                    reload: { onCurrentTab { $0.reload() } }, back: { onCurrentTab { $0.goBack() } }, forward: { onCurrentTab { $0.goForward() } },
                    canCloseTab: hasVisibleTab, canUsePageCommands: hasVisibleTab)
    }
}

/// 新建、编辑网址和关闭都按实际接收按键的窗口分派，避免弹窗退出后依赖旧焦点。
@MainActor
final class BrowserWindowCloseCommand: ObservableObject {
    let editAddressRequests = PassthroughSubject<Void, Never>()
    private final class Registration {
        weak var owner: BrowserWindowCloseCommand?
        let id: UUID
        init(_ owner: BrowserWindowCloseCommand, id: UUID) { self.owner = owner; self.id = id }
    }
    private static var registrations: [ObjectIdentifier: Registration] = [:]
    // 系统可以保留菜单命令的副本。命令标识跨启动保持稳定，窗口归属仍在执行时核验。
    private static let menuToken = "com.gcsa.aegis.browser.command."
    private weak var window: UIWindow?
    private weak var root: UIViewController?
    fileprivate weak var startPageReceiver: BrowserWindowCloseAttachment.AttachmentView?
    private weak var browser: BrowserSession?
    private weak var presentation: BrowserPresentationCoordinator?
    fileprivate private(set) var windowCommands: [UIKeyCommand] = []
    private var bridgeID: UUID?
    private var registrationKey: ObjectIdentifier?
    private var registrationID: UUID?

    fileprivate static func trace(_ stage: String) {
        #if DEBUG && targetEnvironment(simulator)
        guard ProcessInfo.processInfo.arguments.contains("--ui-testing") else { return }
        // 仅记录预定义的路由阶段，避免把输入字符、网址或页面内容写进日志。
        Logger(subsystem: "com.gcsa.aegis", category: "ShortcutRoute").notice("\(stage, privacy: .public)")
        #endif
    }

    fileprivate static func key(_ input: String, title: String) -> UIKeyCommand {
        // UIKit 用选择器与 propertyList 一起识别命令，同一分派入口下仍要区分按键。
        let command = UIKeyCommand(title: title, action: #selector(UIViewController.aegisPerformBrowserCommand(_:)),
                                   input: input, modifierFlags: .command, propertyList: menuToken + input,
                                   discoverabilityTitle: title)
        command.wantsPriorityOverSystemBehavior = true
        return command
    }

    static func pageCommands() -> [UIKeyCommand] {
        [
            key("t", title: AegisLocalization.string("新建标签页")),
            key("l", title: AegisLocalization.string("编辑网址")),
            key("w", title: AegisLocalization.string("关闭当前标签"))
        ]
    }

    static func navigationMenu() -> UIMenu {
        UIMenu(title: "", identifier: UIMenu.Identifier(rawValue: "com.gcsa.aegis.browser.navigation"),
               options: .displayInline, children: [
                key("t", title: AegisLocalization.string("新建标签页")),
                key("l", title: AegisLocalization.string("编辑网址"))
               ])
    }

    static func closeMenu(replacing menu: UIMenu?) -> UIMenu {
        return (menu ?? UIMenu(title: "", identifier: .close, options: .displayInline, children: []))
            .replacingChildren([key("w", title: AegisLocalization.string("关闭当前标签"))])
    }

    static func replaceCloseMenu(in builder: any UIMenuBuilder) {
        guard builder.system === UIMenuSystem.main else { return }
        let navigation = navigationMenu()
        if builder.menu(for: navigation.identifier) != nil {
            builder.replace(menu: navigation.identifier, with: navigation)
        } else {
            builder.insertChild(navigation, atStartOfMenu: .file)
        }
        if let menu = builder.menu(for: .close) {
            builder.replace(menu: .close, with: closeMenu(replacing: menu))
        } else {
            builder.insertChild(closeMenu(replacing: nil), atEndOfMenu: .file)
        }
    }

    func attach(window: UIWindow, bridgeID: UUID, browser: BrowserSession,
                presentation: BrowserPresentationCoordinator) {
        guard !browser.isWindowClosed, let root = window.rootViewController else { invalidate(); return }
        if self.window === window, self.root === root, self.browser === browser, self.presentation === presentation {
            self.bridgeID = bridgeID
            return
        }
        invalidate()
        let key = ObjectIdentifier(window)
        Self.registrations[key]?.owner?.invalidate()
        let id = UUID()
        self.window = window; self.root = root; self.browser = browser; self.presentation = presentation
        self.bridgeID = bridgeID; registrationKey = key; registrationID = id
        Self.registrations[key] = Registration(self, id: id)
        // 直接注册到该窗口的根控制器，让网页、地址栏和起始页共用相同的命令。
        if window.traitCollection.userInterfaceIdiom == .pad {
            windowCommands = Self.pageCommands()
            for command in windowCommands { root.addKeyCommand(command) }
        }
        UIMenuSystem.main.setNeedsRebuild()
    }

    func detach(bridgeID: UUID) {
        if self.bridgeID == bridgeID { invalidate() }
    }

    func invalidate() {
        if let registrationKey, let registrationID { Self.remove(registrationKey, id: registrationID) }
        for command in windowCommands { root?.removeKeyCommand(command) }
        windowCommands = []
        if startPageReceiver?.isFirstResponder == true { startPageReceiver?.resignFirstResponder() }
        startPageReceiver = nil
        window = nil; root = nil; browser = nil; presentation = nil; bridgeID = nil; registrationKey = nil; registrationID = nil
    }

    private static func remove(_ key: ObjectIdentifier, id: UUID) {
        if registrations[key]?.id == id { registrations.removeValue(forKey: key) }
    }

    fileprivate static func dispatch(_ command: UIKeyCommand, from page: WKWebView) {
        guard let window = page.window, let root = window.rootViewController,
              let tab = registrations[ObjectIdentifier(window)]?.owner?.browser?.activeTab,
              !tab.isDisposed, tab.webView === page else { return }
        dispatch(command, receiver: root)
    }

    fileprivate static func dispatch(_ command: UIKeyCommand, receiver: UIViewController) {
        guard let input = command.input, command.propertyList as? String == menuToken + input, command.modifierFlags == .command,
              let window = receiver.viewIfLoaded?.window, let owner = registrations[ObjectIdentifier(window)]?.owner else { return }
        trace("已收到菜单命令")
        owner.perform(input, in: window)
    }

    /// 窗口激活和网页挂载的先后顺序不固定。只在当前网页可见且没有输入焦点时恢复快捷键。
    func focusPageIfNeeded() {
        guard let window, window.traitCollection.userInterfaceIdiom == .pad,
              !UIAccessibility.isVoiceOverRunning, !UIAccessibility.isSwitchControlRunning,
              window.isKeyWindow, window.windowScene?.activationState == .foregroundActive,
              let root, window.rootViewController === root, root.presentedViewController == nil,
              presentation?.blocksBrowserCommands == false,
              let tab = browser?.activeTab, !tab.isDisposed, !tab.isLoading, tab.webView.window === window,
              let address = tab.webView.url else { return }
        let isStartPage = address.scheme == "aegis" && address.host == "start"
        func hasFocus(_ view: UIView) -> Bool {
            if isStartPage, view === tab.webView { return false }
            return view.isFirstResponder || view.subviews.contains(where: hasFocus)
        }
        // 起始页没有网页输入框。等页面挂载完成后，把未被占用的焦点留在浏览器，
        // 避免启动时强制激活尚未布局的 WebKit 输入会话。普通网页仍接收原生按键。
        if isStartPage, let receiver = startPageReceiver, receiver.window === window {
            guard !window.subviews.contains(where: hasFocus) else { return }
            let focused = receiver.becomeFirstResponder()
            Self.trace(focused ? "起始页已获得焦点" : "起始页未获得焦点")
        } else {
            if startPageReceiver?.isFirstResponder == true { startPageReceiver?.resignFirstResponder() }
            guard !window.subviews.contains(where: hasFocus) else { return }
            tab.webView.becomeFirstResponder()
        }
    }

    fileprivate func perform(_ input: String, in window: UIWindow) {
        guard self.window === window, let root, window.rootViewController === root,
              window.isKeyWindow, window.windowScene?.activationState == .foregroundActive,
              root.presentedViewController == nil, let browser, let presentation,
              let actions = BrowserKeyboardActions.forWindow(browser, presentation: presentation,
                  editAddress: { self.editAddressRequests.send() }) else { return }
        Self.trace("执行活动窗口命令")
        switch input {
        case "f": actions.find()
        case "t": actions.newTab()
        case "l": actions.editAddress()
        case "w": actions.closeTab()
        default: break
        }
    }

    deinit {
        guard let registrationKey, let registrationID else { return }
        Task { @MainActor in Self.remove(registrationKey, id: registrationID) }
    }
}

extension WKWebView {
    // WebKit 自己持有焦点时，核实该页面仍是活动标签，再交给所在窗口。
    @objc fileprivate func aegisPerformBrowserCommand(_ command: UIKeyCommand) {
        BrowserWindowCloseCommand.dispatch(command, from: self)
    }
}

extension UIViewController {
    /// 弹窗也接收此选择器，阻止按键继续传给下层标签或系统关闭操作。
    @objc fileprivate func aegisPerformBrowserCommand(_ command: UIKeyCommand) {
        BrowserWindowCloseCommand.dispatch(command, receiver: self)
    }
}

struct BrowserWindowCloseAttachment: UIViewRepresentable {
    let browser: BrowserSession
    let presentation: BrowserPresentationCoordinator
    let owner: BrowserWindowCloseCommand

    func makeUIView(context: Context) -> AttachmentView {
        AttachmentView(owner: owner, browser: browser, presentation: presentation)
    }
    func updateUIView(_ view: AttachmentView, context: Context) {
        view.update(owner: owner, browser: browser, presentation: presentation)
    }
    static func dismantleUIView(_ view: AttachmentView, coordinator: ()) { view.detach() }

    final class AttachmentView: UIView {
        private weak var owner: BrowserWindowCloseCommand?
        private weak var browser: BrowserSession?
        private weak var presentation: BrowserPresentationCoordinator?
        private let bridgeID = UUID()
        init(owner: BrowserWindowCloseCommand, browser: BrowserSession, presentation: BrowserPresentationCoordinator) {
            self.owner = owner; self.browser = browser; self.presentation = presentation
            super.init(frame: .zero)
            isAccessibilityElement = false
        }
        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { false }
        override var canBecomeFirstResponder: Bool { traitCollection.userInterfaceIdiom == .pad }
        override var keyCommands: [UIKeyCommand]? {
            guard isFirstResponder, let owner, owner.startPageReceiver === self else { return super.keyCommands }
            return owner.windowCommands + [BrowserWindowCloseCommand.key("f", title: AegisLocalization.string("在页面中查找"))]
        }
        @objc private func aegisPerformBrowserCommand(_ command: UIKeyCommand) {
            guard isFirstResponder, owner?.startPageReceiver === self, let root = window?.rootViewController else { return }
            BrowserWindowCloseCommand.dispatch(command, receiver: root)
        }
        override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
            // UIKit 优先匹配已注册的菜单。只消费交给起始页且未被菜单处理的完整组合键。
            if presses.contains(where: { $0.key?.modifierFlags.contains(.command) == true }) {
                BrowserWindowCloseCommand.trace("起始页收到修饰键事件")
            }
            var remaining = presses
            for press in presses where press.phase == .began {
                guard isFirstResponder, let owner, owner.startPageReceiver === self, let window,
                      let key = press.key, key.modifierFlags.subtracting(.alphaShift) == .command,
                      let command = keyCommands?.first(where: { $0.input == key.charactersIgnoringModifiers.lowercased() }),
                      let input = command.input else { continue }
                BrowserWindowCloseCommand.trace("起始页收到未匹配菜单的组合键")
                owner.perform(input, in: window)
                remaining.remove(press)
            }
            if !remaining.isEmpty { super.pressesBegan(remaining, with: event) }
        }
        required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
        override func didMoveToWindow() {
            super.didMoveToWindow()
            attach()
            NotificationCenter.default.removeObserver(self, name: UIWindow.didBecomeKeyNotification, object: nil)
            NotificationCenter.default.removeObserver(self, name: UIScene.didActivateNotification, object: nil)
            guard let window, traitCollection.userInterfaceIdiom == .pad else { return }
            NotificationCenter.default.addObserver(self, selector: #selector(windowActivated(_:)),
                                                   name: UIWindow.didBecomeKeyNotification, object: window)
            if let scene = window.windowScene {
                NotificationCenter.default.addObserver(self, selector: #selector(windowActivated(_:)),
                                                       name: UIScene.didActivateNotification, object: scene)
            }
            activate()
        }

        @objc private func windowActivated(_ notification: Notification) { activate() }

        private func activate() {
            attach()
            Task { @MainActor [weak self] in
                guard let self, let window = self.window, window.isKeyWindow else { return }
                self.owner?.focusPageIfNeeded()
                UIMenuSystem.main.setNeedsRebuild()
            }
        }

        func update(owner: BrowserWindowCloseCommand, browser: BrowserSession, presentation: BrowserPresentationCoordinator) {
            if self.owner !== owner { detach() }
            self.owner = owner; self.browser = browser; self.presentation = presentation
            attach()
        }
        func attach() {
            guard let window, let browser, let presentation else { detach(); return }
            owner?.attach(window: window, bridgeID: bridgeID, browser: browser, presentation: presentation)
            owner?.startPageReceiver = self
        }
        func detach() { owner?.detach(bridgeID: bridgeID) }
    }
}

private struct BrowserKeyboardActionsKey: FocusedValueKey {
    typealias Value = BrowserKeyboardActions
}

extension FocusedValues {
    var browserKeyboardActions: BrowserKeyboardActions? {
        get { self[BrowserKeyboardActionsKey.self] }
        set { self[BrowserKeyboardActionsKey.self] = newValue }
    }
}

struct BrowserKeyboardCommands: Commands {
    @ObservedObject var language: AppLanguageSettings
    @FocusedValue(\.browserKeyboardActions) private var actions
    var body: some Commands {
        let _ = language.revision
        // 窗口命令由 UIKit 统一注册，保留原有对系统新建窗口菜单的替换。
        CommandGroup(replacing: .newItem) { EmptyView() }
        CommandGroup(after: .textEditing) {
            // 网页由 BrowserWebView 接收 ⌘F，文本编辑器保留系统查找。
            Button(AegisLocalization.string("在页面中查找")) {
                actions?.find()
            }.disabled(actions?.canUsePageCommands != true)
            Button(AegisLocalization.string("刷新")) { actions?.reload() }.keyboardShortcut("r").disabled(actions?.canUsePageCommands != true)
            Button(AegisLocalization.string("后退")) { actions?.back() }.keyboardShortcut("[").disabled(actions?.canUsePageCommands != true)
            Button(AegisLocalization.string("前进")) { actions?.forward() }.keyboardShortcut("]").disabled(actions?.canUsePageCommands != true)
        }
    }
}
