import Combine
import CryptoKit
import Foundation
import WebKit

private struct SavedContentFilters: Codable {
    let compilation: ContentFilterCompilation
    let updatedAt: Date
}

private final class FilterRedirectGuard: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) { completionHandler(nil) }
}

@MainActor
public final class TrackingProtection: ObservableObject {
    public static let shared = TrackingProtection()
    public static let sources = [URL(string: "https://easylist.to/easylist/easylist.txt")!, URL(string: "https://easylist.to/easylist/easyprivacy.txt")!]
    @Published public private(set) var networkCount = 31
    @Published public private(set) var cosmeticCount = 0
    @Published public private(set) var skippedCount = 0
    @Published public private(set) var updatedAt: Date?
    @Published public private(set) var updating = false
    @Published public private(set) var failure: String?
    @Published public private(set) var revision = 0
    public private(set) var currentList: WKContentRuleList?
    private var popupHosts = Set<String>()
    private var allowedPopupHosts = Set<String>()

    static func rejectsPopup(_ target: URL, blocked: Set<String>, allowed: Set<String>) -> Bool {
        guard ["http", "https"].contains(target.scheme?.lowercased() ?? ""), let host = target.host else { return false }
        var suffix = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))[...]
        var rejected = false
        while !suffix.isEmpty {
            if allowed.contains(String(suffix)) { return false }
            if blocked.contains(String(suffix)) { rejected = true }
            guard let dot = suffix.firstIndex(of: ".") else { break }
            suffix = suffix[suffix.index(after: dot)...]
        }
        return rejected
    }

    func blocksPopup(_ target: URL, from source: URL?) -> Bool {
        guard Self.enabled, let source, !Self.isExcepted(source) else { return false }
        return Self.rejectsPopup(target, blocked: popupHosts, allowed: allowedPopupHosts)
    }

    private var loading: Task<WKContentRuleList, Error>?
    private let persistenceURL: URL

    public init(persistenceURL: URL? = nil) {
        self.persistenceURL = persistenceURL ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("content-filters-v1.json")
    }
    public static var enabled: Bool {
        get { UserDefaults.standard.object(forKey: "tracking.enabled") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "tracking.enabled") }
    }
    public static var exceptionHosts: [String] { UserDefaults.standard.stringArray(forKey: "tracking.exceptions") ?? [] }
    public static func isExcepted(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased() else { return false }
        return exceptionHosts.contains(host)
    }
    public static func removeException(host: String) {
        UserDefaults.standard.set(exceptionHosts.filter { $0 != host }, forKey: "tracking.exceptions")
    }
    public static func setException(_ value: Bool, for url: URL) {
        guard let host = url.host?.lowercased(), ["http", "https"].contains(url.scheme ?? "") else { return }
        var hosts = Set(exceptionHosts)
        if value { hosts.insert(host) } else { hosts.remove(host) }
        UserDefaults.standard.set(hosts.sorted(), forKey: "tracking.exceptions")
    }

    public func ruleList() async throws -> WKContentRuleList {
        if let currentList { return currentList }
        if let loading { return try await loading.value }
        let task = Task { @MainActor in
            if let data = try? Data(contentsOf: persistenceURL), data.count <= 40_000_000,
               let saved = try? JSONDecoder().decode(SavedContentFilters.self, from: data),
               let list = try? await compile(saved.compilation.json) {
                accept(saved.compilation, list: list, date: saved.updatedAt)
                return list
            }
            let bundle = Bundle(for: BrowserSession.self)
            let texts = try ["easylist", "easyprivacy"].map { name in
                guard let url = bundle.url(forResource: name, withExtension: "txt") else { throw CocoaError(.fileNoSuchFile) }
                return try String(contentsOf: url, encoding: .utf8)
            }
            let compiled = try await Task.detached(priority: .utility) { try ContentFilterCompiler.compile(texts) }.value
            let list = try await compile(compiled.json)
            accept(compiled, list: list, date: nil)
            return list
        }
        loading = task
        do { let value = try await task.value; loading = nil; return value }
        catch { failure = error.localizedDescription; loading = nil; throw error }
    }

    /// 两份列表全部下载、转换及 WebKit 编译成功后才原子替换；失败保留旧规则。
    public func update() async {
        guard !updating else { return }
        updating = true; failure = nil
        defer { updating = false }
        do {
            _ = try await ruleList()
            let configuration = URLSessionConfiguration.ephemeral
            configuration.httpCookieStorage = nil; configuration.urlCredentialStorage = nil
            configuration.timeoutIntervalForRequest = 30; configuration.timeoutIntervalForResource = 90
            let session = URLSession(configuration: configuration, delegate: FilterRedirectGuard(), delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            var texts: [String] = []
            for url in Self.sources {
                let (bytes, response) = try await session.bytes(from: url)
                guard let response = response as? HTTPURLResponse, response.statusCode == 200, response.url == url,
                      response.expectedContentLength <= 6_000_000 else { throw ContentFilterError.invalidResponse }
                var data = Data()
                for try await byte in bytes {
                    if data.count >= 6_000_000 { throw ContentFilterError.tooLarge }
                    data.append(byte)
                }
                guard let text = String(data: data, encoding: .utf8), text.hasPrefix("[Adblock") else { throw ContentFilterError.invalidResponse }
                texts.append(text)
            }
            let compilation = try await Task.detached(priority: .utility) { try ContentFilterCompiler.compile(texts) }.value
            let list = try await compile(compilation.json)
            try Task.checkCancellation()
            let saved = SavedContentFilters(compilation: compilation, updatedAt: Date())
            let data = try JSONEncoder().encode(saved)
            try FileManager.default.createDirectory(at: persistenceURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: persistenceURL, options: [.atomic, .completeFileProtectionUnlessOpen])
            accept(compilation, list: list, date: saved.updatedAt)
        } catch { failure = error.localizedDescription }
    }
    private func compile(_ json: String) async throws -> WKContentRuleList {
        let version = SHA256.hash(data: Data(json.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        let identifier = "aegis-trackers-\(version)"
        if let existing = try? await WKContentRuleListStore.default().contentRuleList(forIdentifier: identifier) { return existing }
        guard let list = try await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: identifier, encodedContentRuleList: json) else { throw CocoaError(.coderInvalidValue) }
        return list
    }
    private func accept(_ value: ContentFilterCompilation, list: WKContentRuleList, date: Date?) {
        popupHosts = value.popupHosts ?? []
        allowedPopupHosts = value.allowedPopupHosts ?? []
        currentList = list; networkCount = value.networkCount; cosmeticCount = value.cosmeticCount
        skippedCount = value.skippedCount; updatedAt = date; revision += 1; failure = nil
    }
}

// 与桌面 cookie_classify.cc 保持相同的精确项、前缀、域名边界和同分优先级。
enum TrackingCookiePolicy {
    private static let exactAdvertising = [
        "ide", "dsid", "anid", "fr", "_fbp",
        "_fbc", "personalization_id", "muc_ads", "muid", "muidb",
        "tuuid", "tuuid_lu", "cto_bundle", "_gcl_au", "_gcl_aw"
    ]
    private static let exactAnalytics = [
        "_ga", "_gid", "_gat", "__utma", "__utmb",
        "__utmc", "__utmz", "__utmt", "_hjid", "ajs_anonymous_id",
        "ajs_user_id", "ajs_group_id", "_clck", "_clsk", "_pk_id",
        "_pk_ses", "_ym_uid", "_ym_d", "_vwo_uuid"
    ]
    private static let prefixAdvertising = [
        "_gcl_"
    ]
    private static let prefixAnalytics = [
        "_ga_", "_gat_", "__utm", "mp_", "_hj",
        "amp_"
    ]
    private static let adNetworkDomains = [
        "doubleclick.net", "googlesyndication.com", "adnxs.com", "criteo.com", "taboola.com",
        "outbrain.com", "amazon-adsystem.com", "adsrvr.org", "pubmatic.com", "casalemedia.com",
        "scorecardresearch.com", "quantserve.com", "moatads.com", "openx.net", "rubiconproject.com"
    ]
    private static let adHints = [
        "ads", "ad_", "_ad", "advert", "doubleclick",
        "personalization_id", "muc_ads"
    ]
    private static let analyticsHints = [
        "_ga", "_gid", "_gat", "mixpanel", "amplitude",
        "hotjar", "optimizely", "segment", "analytics"
    ]
    private static let functionalityHints = [
        "lang", "locale", "theme", "timezone", "prefs",
        "preference", "sidebar", "consent", "cookie_consent"
    ]
    private static let necessaryHints = [
        "session", "sess", "csrf", "xsrf", "auth",
        "token", "sid", "login", "secure", "__host-",
        "__secure-"
    ]
    private static let loginPreservedNames = [
        "c_user", "datr", "sb", "xs", "presence"
    ]
    private static let loginPreservedDomains = [
        "facebook.com", "messenger.com"
    ]

    static func rejects(name: String, domain: String) -> Bool {
        let key = name.lowercased()
        let host = domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        func matches(_ suffix: String) -> Bool { host == suffix || host.hasSuffix("." + suffix) }
        if loginPreservedNames.contains(key) && loginPreservedDomains.contains(where: matches) { return false }
        if exactAdvertising.contains(key) || exactAnalytics.contains(key) ||
            prefixAdvertising.contains(where: key.hasPrefix) || prefixAnalytics.contains(where: key.hasPrefix) ||
            adNetworkDomains.contains(where: matches) { return true }
        let text = key + " " + host
        func score(_ hints: [String]) -> Int { hints.filter { text.contains($0) }.count }
        return max(score(analyticsHints), score(adHints)) > max(score(necessaryHints), score(functionalityHints))
    }
}

// WebKit 只通知存储已变化。合并同一存储的连续通知，不把隐私存储留在浏览会话之外。
@MainActor final class TrackingCookieCleaner: NSObject, WKHTTPCookieStoreObserver {
    private let stores = NSMapTable<WKWebsiteDataStore, WKHTTPCookieStore>.weakToStrongObjects()
    private var pending = Set<ObjectIdentifier>()
    private var running = Set<ObjectIdentifier>()
    private var sweep: Task<Void, Never>?
    private var foregroundWindows = Set<UUID>()
    private var activeStores: [WKHTTPCookieStore] {
        stores.objectEnumerator()?.allObjects.compactMap { $0 as? WKHTTPCookieStore } ?? []
    }
    var enabled = false {
        didSet {
            guard enabled != oldValue else { return }
            for store in activeStores {
                if enabled { start(store) } else { store.remove(self) }
            }
            refreshSweep()
        }
    }

    func setForeground(_ active: Bool, window: UUID) {
        if active { foregroundWindows.insert(window) } else { foregroundWindows.remove(window) }
        refreshSweep()
    }

    // 某些 WebKit 存储写入后没有变化回调。前台启动时补查一次，随后每分钟复查。
    private func refreshSweep() {
        sweep?.cancel()
        guard enabled, !foregroundWindows.isEmpty else { sweep = nil; return }
        sweep = Task { @MainActor [weak self] in
            while !Task.isCancelled, self != nil {
                self?.sweepActiveStores()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            }
        }
    }

    private func sweepActiveStores() {
        for store in activeStores { cookiesDidChange(in: store) }
    }

    isolated deinit {
        sweep?.cancel()
        if enabled {
            for store in activeStores { store.remove(self) }
        }
    }

    func track(_ data: WKWebsiteDataStore) {
        guard stores.object(forKey: data) == nil else { return }
        let store = data.httpCookieStore
        stores.setObject(store, forKey: data)
        if enabled { start(store) }
    }

    private func start(_ store: WKHTTPCookieStore) {
        store.add(self)
        cookiesDidChange(in: store)
    }

    func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
        guard enabled, TrackingProtection.enabled else { return }
        let id = ObjectIdentifier(cookieStore)
        guard running.insert(id).inserted else { pending.insert(id); return }
        Task { @MainActor [weak self, weak cookieStore] in
            guard let self else { return }
            defer { running.remove(id); pending.remove(id) }
            guard let cookieStore else { return }
            repeat {
                pending.remove(id)
                let cookies = await cookieStore.allCookies()
                for cookie in cookies {
                    guard enabled, TrackingProtection.enabled else { return }
                    let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
                    guard !TrackingProtection.exceptionHosts.contains(where: {
                        $0 == domain || (cookie.domain.hasPrefix(".") && $0.hasSuffix("." + domain))
                    }), TrackingCookiePolicy.rejects(name: cookie.name, domain: domain) else { continue }
                    await cookieStore.deleteCookie(cookie)
                }
            } while pending.contains(id) && enabled
        }
    }
}
