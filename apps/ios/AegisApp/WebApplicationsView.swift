import BrowserKit
import SwiftUI
import WebKit

/// 只在原标签的隔离脚本环境中请求同源清单，保留页面已有的网络与代理策略。
struct WebApplicationManifest: Codable {
    let manifestURL: URL?
    let id: URL?
    let startURL: URL?
    let scope: URL?
    let name: String?
    let display: String?

    @MainActor static func inspect(_ webView: WKWebView, at url: URL) async throws -> Self {
        let script = """
        if (location.href !== expectedURL) return null;
        const link = document.querySelector('link[rel~="manifest" i][href]');
        if (!link) return JSON.stringify({});
        const sameOrigin = (value, base) => {
            if (typeof value !== 'string' || !value) return null;
            try {
                const parsed = new URL(value, base);
                return parsed.origin === location.origin && !parsed.username && !parsed.password ? parsed : null;
            } catch { return null; }
        };
        const manifestURL = sameOrigin(link.href, location.href);
        if (!manifestURL) throw Error('Manifest 需要与当前网页同源。');
        const response = await fetch(manifestURL, {credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000)});
        if (!response.ok || !response.body) throw Error('无法读取 Manifest。');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let bytes = 0;
        let contents = '';
        for (;;) {
            const {done, value} = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 65536) {
                await reader.cancel();
                throw Error('Manifest 超过 64 KB。');
            }
            contents += decoder.decode(value, {stream: true});
        }
        const manifest = JSON.parse(contents + decoder.decode());
        if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Error('Manifest 不是 JSON 对象。');
        const start = manifest.start_url ? sameOrigin(manifest.start_url, manifestURL) : new URL(location.href);
        if (!start) throw Error('网页应用的启动地址必须与页面同源。');
        const id = sameOrigin(manifest.id, start.origin + '/') ?? new URL(start);
        id.hash = '';
        const scope = sameOrigin(manifest.scope, manifestURL) ?? new URL('.', start);
        scope.search = '';
        scope.hash = '';
        const bounded = value => typeof value === 'string' ? value.slice(0, 512) : null;
        return JSON.stringify({manifestURL: manifestURL.href, id: id.href, startURL: start.href,
            scope: scope.href, name: bounded(manifest.name || manifest.short_name), display: bounded(manifest.display)});
        """
        let value = try await webView.callAsyncJavaScript(script, arguments: ["expectedURL": url.absoluteString],
            in: nil, contentWorld: .defaultClient)
        guard webView.url == url, !webView.isLoading, let json = value as? String else {
            throw WebApplicationError.unavailable
        }
        return try JSONDecoder().decode(Self.self, from: Data(json.utf8))
    }
}

enum WebApplicationError: Error {
    case unavailable
}

extension SavedWebApplication {
    @MainActor init(manifest: WebApplicationManifest, page: URL) throws {
        guard Self.isSecure(page), let manifestURL = manifest.manifestURL, let id = manifest.id,
              let start = manifest.startURL, let scope = manifest.scope, let name = manifest.name,
              [manifestURL, id, start, scope].allSatisfy({ BrowserPreferences.origin($0) == BrowserPreferences.origin(page) })
        else { throw WebApplicationError.unavailable }
        try self.init(id: id, name: name, startURL: start, scope: scope)
    }
}

struct WebApplicationsView: View {
    @EnvironmentObject private var browser: BrowserSession
    @EnvironmentObject private var windows: BrowserWindowStore
    @ObservedObject var preferences: BrowserPreferences
    @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismiss) private var dismiss
    @State private var proposal: SavedWebApplication?
    @State private var source: PageAssistantModel.SourceIdentity?
    @State private var inspecting = false
    @State private var failure = false
    @State private var storageFailure = false

    var body: some View {
        NavigationStack {
            List {
                if !browser.profile.isPrivate {
                    Section {
                        Button("检查当前网页", systemImage: "doc.text.magnifyingglass") {
                            inspecting = true
                        }
                        .accessibilityIdentifier("web-application-inspect")
                        .disabled(inspecting || preferences.webApplicationsUnreadable)
                        if inspecting { ProgressView() }
                        if failure {
                            Text("未找到可用的同源网页应用清单。").foregroundStyle(.secondary)
                        }
                        if let proposal {
                            details(proposal)
                            Button("保存到 Aegis") { save(proposal) }
                                .accessibilityIdentifier("web-application-save")
                        }
                    } footer: {
                        Text("网页应用在 Aegis 中打开。添加到主屏幕请使用系统分享菜单。")
                    }
                    if preferences.webApplicationsUnreadable || storageFailure {
                        Text("无法更新网页应用，已有记录已保留。").foregroundStyle(.red)
                    }
                    Section("已保存") {
                        ForEach(preferences.webApplications) { app in
                            VStack(alignment: .leading, spacing: 10) {
                                details(app)
                                HStack(spacing: 16) {
                                    Button("新标签页") { launch(app, inWindow: false) }
                                        .accessibilityIdentifier("web-application-launch")
                                    if supportsMultipleWindows {
                                        Button("新建窗口") { launch(app, inWindow: true) }
                                            .accessibilityIdentifier("web-application-window")
                                    }
                                    Spacer()
                                    ShareLink(item: app.startURL)
                                        .labelStyle(.iconOnly)
                                        .accessibilityLabel("分享页面")
                                    Button(role: .destructive) {
                                        guard !browser.profile.isPrivate else { return }
                                        do { try preferences.forgetWebApplication(app) }
                                        catch { storageFailure = true }
                                    } label: { Label("删除", systemImage: "trash") }
                                    .labelStyle(.iconOnly)
                                    .accessibilityIdentifier("web-application-remove")
                                }
                                .buttonStyle(.borderless)
                            }
                        }
                    }
                }
            }
            .localizedNavigationTitle("网页应用")
            .toolbar { Button("完成") { dismiss() } }
            .task(id: inspecting) { if inspecting { await inspect() } }
        }
    }

    private func details(_ app: SavedWebApplication) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: app.name).font(.headline)
            Text(verbatim: app.startURL.absoluteString).font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func inspect() async {
        defer { inspecting = false }
        proposal = nil
        failure = false
        guard browser.profile == .standard, let tab = browser.activeTab,
              let identity = PageAssistantModel.SourceIdentity(tab),
              identity.matches(tab), SavedWebApplication.isSecure(identity.url),
              tab.liveCommittedDocumentURL == identity.url, tab.webView.url == identity.url,
              tab.protectionIncident == nil else { failure = true; return }
        do {
            let manifest = try await WebApplicationManifest.inspect(tab.webView, at: identity.url)
            try Task.checkCancellation()
            guard browser.profile == .standard, browser.activeTab === tab, identity.matches(tab),
                  tab.protectionIncident == nil else { throw WebApplicationError.unavailable }
            source = identity
            proposal = try SavedWebApplication(manifest: manifest, page: identity.url)
        } catch { failure = true }
    }

    private func save(_ app: SavedWebApplication) {
        defer { proposal = nil }
        guard browser.profile == .standard, let tab = browser.activeTab, source?.matches(tab) == true,
              tab.protectionIncident == nil else { failure = true; return }
        do { try preferences.saveWebApplication(app, from: tab); storageFailure = false }
        catch { storageFailure = true }
    }

    private func launch(_ app: SavedWebApplication, inWindow: Bool) {
        guard browser.profile == .standard, !browser.isWindowClosed,
              preferences.webApplications.contains(app) else { return }
        if inWindow {
            guard supportsMultipleWindows else { return }
            do {
                let id = try windows.createWindow(opening: app)
                openWindow(id: "browser", value: id)
            } catch { storageFailure = true; return }
        } else {
            browser.newTab().loadFromAddressBar(app.startURL)
        }
        dismiss()
    }
}
