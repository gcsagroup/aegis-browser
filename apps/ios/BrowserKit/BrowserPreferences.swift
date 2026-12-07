import Combine
import Foundation

public enum SearchEngine: String, CaseIterable, Codable, Sendable {
    case duckDuckGo, google, bing, baidu, custom
    public var title: String {
        switch self {
        case .duckDuckGo: "DuckDuckGo"
        case .google: "Google"
        case .bing: "Bing"
        case .baidu: "百度"
        case .custom: AegisLocalization.string("自定义搜索")
        }
    }
}

public enum BrowserStartup: String, CaseIterable, Codable, Sendable {
    case restore, startPage, homePage
    public var title: String {
        switch self {
        case .restore: AegisLocalization.string("恢复上次普通标签")
        case .startPage: AegisLocalization.string("打开起始页")
        case .homePage: AegisLocalization.string("打开主页")
        }
    }
}

public enum SitePermission: String, CaseIterable, Codable, Sendable {
    case ask, deny
    public var title: String { self == .ask ? AegisLocalization.string("每次询问") : AegisLocalization.string("阻止") }
}

public struct SitePreferences: Codable, Equatable, Sendable {
    public var zoom: Double? = nil
    public var desktop: Bool? = nil
    public var javaScript: Bool? = nil
    public var markdownPreview: Bool? = nil
    public var hardenedSecurity: Bool? = nil
    public var strictFingerprinting: Bool? = nil
    public var blocksGeolocation: Bool? = nil
    public var camera: SitePermission = .ask
    public var microphone: SitePermission = .ask
    public init() { }
}

public struct BrowserPreferenceValues: Codable, Equatable, Sendable {
    public var searchEngine: SearchEngine? = .duckDuckGo
    // 旧版没有此字段，nil 表示全部可用；空的可用列表则明确关闭搜索。
    public var removedSearchEngines: [SearchEngine]? = nil
    public var customSearch = "https://www.google.com/search?q={searchTerms}"
    public var startup: BrowserStartup = .restore
    public var homepage = "https://www.apple.com/"
    public var newTabsUseHomepage = false
    public var zoom = 1.0
    public var desktop = false
    public var javaScript = true
    public var allowPopups = false
    public var requireMediaGesture = true
    public var saveHistory = true
    public var linkSanitization = true
    public var phishingProtection = true
    public var miningProtection: Bool? = nil
    public var fingerprintProtection: Bool? = nil
    public var hardenedSecurity: Bool? = nil
    public var strictFingerprinting: Bool? = nil
    public var automaticFilterUpdates = false
    public var sites: [String: SitePreferences] = [:]
    public init() { }

    public var availableSearchEngines: [SearchEngine] {
        SearchEngine.allCases.filter { !(removedSearchEngines ?? []).contains($0) }
    }

    public mutating func removeSearchEngine(_ engine: SearchEngine) {
        if !(removedSearchEngines ?? []).contains(engine) {
            removedSearchEngines = (removedSearchEngines ?? []) + [engine]
        }
        if searchEngine == engine { searchEngine = availableSearchEngines.first }
    }

    public mutating func restoreSearchEngines() {
        removedSearchEngines = nil
        if searchEngine == nil { searchEngine = .duckDuckGo }
    }
}

public enum BrowserPreferenceError: LocalizedError {
    case invalidSearch, invalidHomepage, invalidSite, tooManySites
    public var errorDescription: String? {
        switch self {
        case .invalidSearch: AegisLocalization.string("搜索模板必须是 HTTPS 地址，并在查询参数中包含一次 {searchTerms}。")
        case .invalidHomepage: AegisLocalization.string("主页必须是有效的 HTTP 或 HTTPS 地址，不能包含账号或密码。")
        case .invalidSite: AegisLocalization.string("只能为 HTTP 或 HTTPS 网站保存设置。")
        case .tooManySites: AegisLocalization.string("网站设置已达到 200 项，请先移除不用的设置。")
        }
    }
}

/// 应用和全部窗口共用同一实例；测试注入独立 defaults，避免覆盖日常配置。
@MainActor
public final class BrowserPreferences: ObservableObject {
    private nonisolated static let googleHongKongHomepage = URL(string: "https://www.google.com.hk/")!

    @Published public private(set) var values: BrowserPreferenceValues
    @Published private var errorPresentation: AegisLocalizedMessage?
    public private(set) var error: String? {
        get { errorPresentation?.text }
        set { errorPresentation = newValue.map(AegisLocalizedMessage.verbatim) }
    }
    private let defaults: UserDefaults
    private let key = "browser.preferences.v1"

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        if let data = defaults.data(forKey: key) {
            do {
                let decoded = try JSONDecoder().decode(BrowserPreferenceValues.self, from: data)
                values = try Self.validated(decoded)
            } catch {
                values = BrowserPreferenceValues()
                self.errorPresentation = .resource("浏览设置无法读取，暂用默认值。原设置已保留，保存新设置前请先检查。")
            }
        } else { values = BrowserPreferenceValues() }
    }

    public func save(_ proposed: BrowserPreferenceValues) throws {
        let next = try Self.validated(proposed)
        defaults.set(try JSONEncoder().encode(next), forKey: key)
        values = next; error = nil
    }

    /// A window edits a snapshot. Apply only its changes to the latest shared values.
    /// Validation and encoding happen before publication, so a failed save is atomic.
    public func saveChanges(_ draft: BrowserPreferenceValues, since baseline: BrowserPreferenceValues) throws {
        var next = values
        func apply<Value: Equatable>(_ key: WritableKeyPath<BrowserPreferenceValues, Value>) {
            if draft[keyPath: key] != baseline[keyPath: key] { next[keyPath: key] = draft[keyPath: key] }
        }
        apply(\.searchEngine); apply(\.removedSearchEngines); apply(\.customSearch)
        apply(\.startup); apply(\.homepage); apply(\.newTabsUseHomepage)
        apply(\.zoom); apply(\.desktop); apply(\.javaScript); apply(\.allowPopups)
        apply(\.requireMediaGesture); apply(\.saveHistory); apply(\.linkSanitization)
        apply(\.phishingProtection); apply(\.miningProtection); apply(\.fingerprintProtection)
        apply(\.hardenedSecurity); apply(\.strictFingerprinting); apply(\.automaticFilterUpdates)
        for origin in Set(baseline.sites.keys).union(draft.sites.keys) where draft.sites[origin] != baseline.sites[origin] {
            if let site = draft.sites[origin] {
                next.sites[origin] = Self.merging(site, since: baseline.sites[origin] ?? SitePreferences(),
                                                 into: next.sites[origin] ?? SitePreferences())
            } else { next.sites[origin] = nil }
        }
        try save(next)
    }

    public func saveSiteChanges(_ draft: SitePreferences, since baseline: SitePreferences, for url: URL) throws {
        guard Self.origin(url) != nil else { throw BrowserPreferenceError.invalidSite }
        guard draft != baseline else { return }
        try setSite(Self.merging(draft, since: baseline, into: site(for: url)), for: url)
    }

    private static func merging(_ draft: SitePreferences, since baseline: SitePreferences,
                                into latest: SitePreferences) -> SitePreferences {
        var next = latest
        func apply<Value: Equatable>(_ key: WritableKeyPath<SitePreferences, Value>) {
            if draft[keyPath: key] != baseline[keyPath: key] { next[keyPath: key] = draft[keyPath: key] }
        }
        apply(\.zoom); apply(\.desktop); apply(\.javaScript); apply(\.markdownPreview)
        apply(\.hardenedSecurity); apply(\.strictFingerprinting); apply(\.camera); apply(\.microphone)
        apply(\.blocksGeolocation)
        return next
    }

    public func setSite(_ site: SitePreferences?, for url: URL) throws {
        guard let origin = Self.origin(url) else { throw BrowserPreferenceError.invalidSite }
        var next = values
        next.sites[origin] = site
        try save(next)
    }

    public func site(for url: URL?) -> SitePreferences {
        guard let url, let origin = Self.origin(url) else { return SitePreferences() }
        return values.sites[origin] ?? SitePreferences()
    }

    func setGeolocationBlocked(_ blocked: Bool, for url: URL) throws {
        var site = self.site(for: url)
        site.blocksGeolocation = blocked ? true : nil
        try setSite(site == SitePreferences() ? nil : site, for: url)
    }

    /// 设置按来源隔离，HTTP、HTTPS 和不同端口不共享相机、麦克风及脚本规则。
    public nonisolated static func origin(_ url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = url.host?.lowercased(), !host.isEmpty, url.user == nil, url.password == nil else { return nil }
        var parts = URLComponents()
        // URL.host may omit IPv6 brackets; URLComponents.host requires them.
        let authorityHost = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
        parts.scheme = scheme; parts.host = authorityHost
        if let port = url.port, port != (scheme == "https" ? 443 : 80) { parts.port = port }
        return parts.string
    }

    public nonisolated static func searchURL(_ query: String, values: BrowserPreferenceValues) -> URL? {
        guard let engine = values.searchEngine, values.availableSearchEngines.contains(engine) else { return nil }
        var address: String
        var parameter: String
        switch engine {
        case .duckDuckGo: address = "https://duckduckgo.com/"; parameter = "q"
        case .google: address = googleHongKongHomepage.appendingPathComponent("search").absoluteString; parameter = "q"
        case .bing: address = "https://www.bing.com/search"; parameter = "q"
        case .baidu: address = "https://www.baidu.com/s"; parameter = "wd"
        case .custom:
            guard let components = try? validatedSearch(values.customSearch) else { return nil }
            var result = components
            result.queryItems = components.queryItems?.map {
                URLQueryItem(name: $0.name, value: $0.value?.replacingOccurrences(of: "{searchTerms}", with: query))
            }
            return result.url
        }
        var parts = URLComponents(string: address)
        parts?.queryItems = [URLQueryItem(name: parameter, value: query)]
        return parts?.url
    }

    public var homeURL: URL {
        guard let url = URL(string: values.homepage) else { return URL(string: "aegis://start")! }
        // Google's global homepage can send this client to an unavailable mainland URL.
        if let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let host = parts.host?.lowercased(), ["google.com", "www.google.com"].contains(host),
           parts.port == nil, parts.user == nil, parts.password == nil,
           parts.percentEncodedPath.isEmpty || parts.percentEncodedPath == "/",
           parts.query == nil, parts.fragment == nil {
            return Self.googleHongKongHomepage
        }
        return url
    }

    /// 失败后的检查也记账，前后台切换不会形成规则服务请求风暴。
    public func claimFilterUpdate(lastSuccess: Date?, now: Date = Date()) -> Bool {
        guard values.automaticFilterUpdates,
              lastSuccess.map({ now.timeIntervalSince($0) >= 86_400 }) ?? true,
              (defaults.object(forKey: "browser.filter.lastAttempt") as? Date).map({ now.timeIntervalSince($0) >= 3_600 }) ?? true else { return false }
        defaults.set(now, forKey: "browser.filter.lastAttempt")
        return true
    }

    private nonisolated static func validatedSearch(_ template: String) throws -> URLComponents {
        guard template.components(separatedBy: "{searchTerms}").count == 2,
              let parts = URLComponents(string: template), parts.scheme == "https",
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil, parts.fragment == nil,
              let query = parts.queryItems, query.filter({ $0.value?.contains("{searchTerms}") == true }).count == 1,
              !host.contains("searchTerms"), !parts.path.contains("searchTerms"),
              !query.contains(where: { $0.name.contains("searchTerms") }) else { throw BrowserPreferenceError.invalidSearch }
        return parts
    }

    private nonisolated static func validated(_ value: BrowserPreferenceValues) throws -> BrowserPreferenceValues {
        var next = value
        if next.searchEngine.map({ !next.availableSearchEngines.contains($0) }) ?? true {
            next.searchEngine = next.availableSearchEngines.first
        }
        if next.searchEngine == .custom { _ = try validatedSearch(next.customSearch) }
        next.homepage = next.homepage.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let home = URL(string: next.homepage), origin(home) != nil else { throw BrowserPreferenceError.invalidHomepage }
        guard next.sites.count <= 200 else { throw BrowserPreferenceError.tooManySites }
        next.zoom = next.zoom.isFinite ? min(2, max(0.5, next.zoom)) : 1
        for (originKey, var site) in next.sites {
            guard let url = URL(string: originKey), origin(url) == originKey else { throw BrowserPreferenceError.invalidSite }
            if let zoom = site.zoom { site.zoom = zoom.isFinite ? min(2, max(0.5, zoom)) : 1 }
            next.sites[originKey] = site
        }
        return next
    }
}
