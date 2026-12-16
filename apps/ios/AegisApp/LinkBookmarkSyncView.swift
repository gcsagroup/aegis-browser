import BrowserKit
import SwiftUI
import WebKit

/// 登录页与普通标签、无痕标签分别存储。由用户结束登录后再向固定门户核对身份。
@MainActor
private struct LinkPortalLogin: UIViewRepresentable {
    let portal: URL
    let store: WKWebsiteDataStore

    func makeCoordinator() -> Coordinator { Coordinator(portal) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        if let url = URL(string: "/login/browser#aegis-native", relativeTo: portal)?.absoluteURL {
            web.load(URLRequest(url: url))
        }
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.stopLoading()
        view.navigationDelegate = nil
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        let portal: URL
        init(_ portal: URL) { self.portal = portal }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url, url.scheme == portal.scheme, url.host == portal.host,
                  url.port == portal.port, url.user == nil, url.password == nil else { return .cancel }
            return .allow
        }
    }
}

@MainActor
private final class LinkBookmarkSession: ObservableObject {
    struct Preview {
        let account: LinkBookmarkPortal.User
        let kind: LinkCollection
        let version: Int64
        let remote: Data?
        let transfer: LinkTransferPlan
    }

    @Published var kind = LinkCollection.bookmarks {
        didSet { if oldValue != kind { clearPlan(); notice = nil } }
    }
    @Published var login = false
    @Published private(set) var preview: Preview?
    @Published private(set) var operation: Task<Void, Never>?
    @Published private(set) var notice: String?
    @Published var upload = Set<String>()
    @Published var download = Set<String>()
    @Published private(set) var user: LinkBookmarkPortal.User?
    private var client: LinkBookmarkPortal?
    private(set) var store = WKWebsiteDataStore.nonPersistent()

    func startLogin() {
        let requested = kind
        reset()
        kind = requested
        login = true
    }

    private func clearPlan() {
        preview = nil
        upload.removeAll()
        download.removeAll()
    }

    func reset() {
        operation?.cancel()
        operation = nil
        clearPlan()
        kind = .bookmarks
        notice = nil
        client?.cancel()
        client = nil
        store = .nonPersistent()
        user = nil
        login = false
    }

    private func perform(_ work: @escaping @MainActor () async throws -> Void) {
        guard operation == nil else { return }
        notice = nil
        operation = Task { @MainActor [weak self] in
            guard let self else { return }
            defer { if !Task.isCancelled { operation = nil } }
            do {
                try await work()
            } catch {
                guard !Task.isCancelled else { return }
                clearPlan()
                switch error {
                case LinkSyncFailure.account:
                    store = .nonPersistent()
                    client?.cancel()
                    client = nil
                    user = nil
                    notice = "登录已失效，请重新登录。"
                case LinkSyncFailure.changed:
                    notice = "资料已变化，请重新比较。"
                case LinkSyncFailure.legacy:
                    notice = "请先在桌面版迁移旧资料。"
                case LinkSyncFailure.limit:
                    notice = "所选内容超过容量上限。"
                default:
                    notice = "未能完成同步，请重新比较。"
                }
            }
        }
    }

    private func check(_ browser: BrowserSession) throws {
        try Task.checkCancellation()
        guard !browser.isWindowClosed, browser.profile == .standard else { throw LinkSyncFailure.account }
    }

    func compare(_ browser: BrowserSession, library: ReadingLibrary, portal: URL) {
        let requested = kind
        perform { [self] in
            try check(browser)
            clearPlan()
            if client == nil {
                let cookies = await store.httpCookieStore.allCookies()
                try check(browser)
                client = LinkBookmarkPortal(origin: portal, cookies: cookies)
                store = .nonPersistent()
            }
            guard let client else { throw LinkSyncFailure.account }
            let identity = try await client.verify()
            try check(browser)
            if let user, identity.principal.id != user.principal.id { throw LinkSyncFailure.account }
            user = identity
            let remote = try await client.read(identity, kind: requested)
            try check(browser)
            guard kind == requested else { throw LinkSyncFailure.changed }
            let transfer = try LinkTransferPlan(kind: requested, remote: remote.bytes,
                                                data: browser.dataStore, library: library)
            preview = Preview(account: identity, kind: requested, version: remote.version,
                              remote: remote.bytes, transfer: transfer)
        }
    }

    func commit(_ browser: BrowserSession, library: ReadingLibrary) {
        guard let plan = preview, plan.kind == kind, let client else { return }
        let sent = plan.transfer.upload.filter { upload.contains($0.id) }
        let received = plan.transfer.download.filter { download.contains($0.id) }
        guard !sent.isEmpty || !received.isEmpty else { return }
        perform { [self] in
            try check(browser)
            let identity = try await client.verify()
            try check(browser)
            guard identity.principal.id == plan.account.principal.id else { throw LinkSyncFailure.account }
            let current = try await client.read(identity, kind: plan.kind)
            try check(browser)
            guard kind == plan.kind, current.version == plan.version,
                  current.bytes == plan.remote else { throw LinkSyncFailure.changed }
            try plan.transfer.check(data: browser.dataStore, library: library, adding: received.count)
            if !sent.isEmpty {
                try await client.write(plan.transfer.encode(sent), kind: plan.kind,
                                       expected: plan.version, user: identity)
            }
            try check(browser)
            if !received.isEmpty {
                let finalUser = try await client.verify()
                try check(browser)
                guard finalUser.principal.id == identity.principal.id else { throw LinkSyncFailure.account }
                try plan.transfer.check(data: browser.dataStore, library: library, adding: received.count)
                try plan.transfer.apply(received, data: browser.dataStore, library: library)
            }
            clearPlan()
            notice = "已同步所选内容。"
        }
    }

    func logout() {
        guard let client, let user else { reset(); return }
        perform { [self] in
            do {
                try await client.logout(user)
                try Task.checkCancellation()
                reset()
            } catch {
                try Task.checkCancellation()
                reset()
                notice = "已清除本机登录，未能确认服务器已退出。"
            }
        }
    }
}

struct LinkBookmarkSyncView: View {
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var library: ReadingLibrary
    @StateObject private var session = LinkBookmarkSession()
    @State private var confirm = false
    let portal: URL

    static var configuredPortal: URL? {
        let configured = Bundle.main.object(forInfoDictionaryKey: "AegisLinkPortal") as? String ?? ""
        return LinkBookmarkPortal.portal(configured, development: _isDebugAssertConfiguration())
    }

    var body: some View {
        Form {
            Section {
                Picker(selection: $session.kind) {
                    Text(browserKey: "收藏", table: "LinkBookmarkSync").tag(LinkCollection.bookmarks)
                    Text(browserKey: "历史记录", table: "LinkBookmarkSync").tag(LinkCollection.history)
                    Text(browserKey: "阅读清单", table: "LinkBookmarkSync").tag(LinkCollection.reading)
                } label: { Text(browserKey: "同步内容", table: "LinkBookmarkSync") }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("link-sync-collection")
                if session.kind == .history {
                    Text(browserKey: "历史记录只保留标题、访问时间和去掉查询参数及片段的网页地址。", table: "LinkBookmarkSync")
                        .font(.footnote)
                } else if session.kind == .reading {
                    Text(browserKey: "阅读清单只添加新网址及其标题和已读状态。跳过带查询参数或片段的网址，保留已有项目，不同步正文和批注。", table: "LinkBookmarkSync")
                        .font(.footnote)
                }
                Text(verbatim: portal.absoluteString).font(.footnote)
                if let identity = session.user {
                    Text(verbatim: identity.principal.email)
                    Button { session.compare(browser, library: library, portal: portal) } label: {
                        Text(browserKey: "重新比较", table: "LinkBookmarkSync")
                    }
                    Button(role: .destructive) { session.logout() } label: {
                        Text(browserKey: "退出账号", table: "LinkBookmarkSync")
                    }
                } else {
                    Button { session.startLogin() } label: {
                        Text(browserKey: "登录 Aegis Link", table: "LinkBookmarkSync")
                    }
                    .accessibilityIdentifier("link-bookmark-login")
                }
                if session.operation != nil { ProgressView() }
                if let notice = session.notice {
                    Text(browserKey: notice, table: "LinkBookmarkSync").accessibilityIdentifier("link-bookmark-status")
                }
            } footer: {
                Text(browserKey: "只添加勾选的项目，不删除或覆盖已有内容。离开后清除本次登录，已导入的内容保留在本机。", table: "LinkBookmarkSync")
            }
            if let plan = session.preview {
                if plan.transfer.upload.isEmpty && plan.transfer.download.isEmpty {
                    Text(browserKey: "没有可以添加的项目。", table: "LinkBookmarkSync")
                }
                if !plan.transfer.upload.isEmpty {
                    Section {
                        rows(plan.transfer.upload, selection: $session.upload)
                    } header: { Text(browserKey: "加密上传", table: "LinkBookmarkSync") }
                }
                if !plan.transfer.download.isEmpty {
                    Section {
                        rows(plan.transfer.download, selection: $session.download)
                    } header: { Text(browserKey: "添加到本机", table: "LinkBookmarkSync") }
                }
                Button { confirm = true } label: { Text(browserKey: "同步所选内容", table: "LinkBookmarkSync") }
                    .disabled(session.upload.isEmpty && session.download.isEmpty)
                    .accessibilityIdentifier("link-bookmark-sync")
                    .confirmationDialog(Text(browserKey: "同步所选内容", table: "LinkBookmarkSync"),
                                        isPresented: $confirm, titleVisibility: .visible) {
                        Button { session.commit(browser, library: library) } label: {
                            Text(browserKey: "确认同步", table: "LinkBookmarkSync")
                        }
                    } message: { Text(verbatim: plan.account.principal.email) }
            }
        }
        .navigationTitle(Text(browserKey: "资料同步", table: "LinkBookmarkSync"))
        .disabled(session.operation != nil)
        .sheet(isPresented: $session.login, onDismiss: {
            if session.operation == nil && session.user == nil && session.notice == nil { session.reset() }
        }) {
            NavigationStack {
                LinkPortalLogin(portal: portal, store: session.store)
                    .navigationTitle(Text(verbatim: portal.host ?? "Aegis Link"))
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("取消") { session.reset() }
                        }
                        ToolbarItem(placement: .confirmationAction) {
                            Button {
                                session.login = false
                                session.compare(browser, library: library, portal: portal)
                            } label: { Text(browserKey: "核对账号并比较", table: "LinkBookmarkSync") }
                        }
                    }
            }
        }
        .onChange(of: browser.profile) { _, _ in session.reset() }
        .onChange(of: browser.isWindowClosed) { _, _ in session.reset() }
        .onDisappear { if !session.login { session.reset() } }
    }

    private func rows(_ items: [LinkTransferRow], selection: Binding<Set<String>>) -> some View {
        ForEach(items) { item in
            Toggle(isOn: Binding(get: { selection.wrappedValue.contains(item.id) }, set: { value in
                if value { selection.wrappedValue.insert(item.id) }
                else { selection.wrappedValue.remove(item.id) }
            })) {
                VStack(alignment: .leading) {
                    Text(verbatim: item.title)
                    if let visit = item.visit {
                        Text(visit.visitedAt, format: .dateTime.year().month().day().hour().minute().second()).font(.caption)
                    }
                    if let link = item.link {
                        (link.read ? Text(browserKey: "已读", table: "LinkBookmarkSync") : Text(browserKey: "未读", table: "LinkBookmarkSync")).font(.caption)
                    }
                    Text(verbatim: item.url).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }
}
