import Combine
import Foundation

public enum SearchEngine: String, CaseIterable, Codable, Sendable {
    case duckDuckGo, google, bing, baidu, custom
    public var title: String {
        switch self {
        case .duckDuckGo: "DuckDuckGo"
        case .google: "Google"
        case .bing: "Bing"
        case .baidu: AegisLocalization.additional("百度")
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

public enum SiteFingerprintMode: String, CaseIterable, Codable, Sendable {
    case follow, fixed, launch, off

    public var title: String {
        switch self {
        case .follow: AegisLocalization.string("跟随全局")
        case .fixed: AegisLocalization.string("本站固定")
        case .launch: AegisLocalization.string("每次启动随机")
        case .off: AegisLocalization.string("本站关闭")
        }
    }
}

public struct SitePreferences: Codable, Equatable, Sendable {
    public var zoom: Double? = nil
    public var desktop: Bool? = nil
    public var userAgent: String? = nil

    public static func acceptsUserAgent(_ value: String) -> Bool {
        value.utf8.count <= 256 && value.utf8.allSatisfy { (32...126).contains($0) }
    }
    public var javaScript: Bool? = nil
    public var markdownPreview: Bool? = nil
    public var hardenedSecurity: Bool? = nil
    public var strictFingerprinting: Bool? = nil
    // 旧版的严格拦截单独保留。只有选择固定样本时才写入随机值。
    private var fingerprintSampling: SiteFingerprintMode?
    fileprivate(set) var fixedFingerprintID: UUID?
    public var fingerprintMode: SiteFingerprintMode {
        get { fingerprintSampling ?? (strictFingerprinting == false ? .off : .follow) }
        set {
            if newValue == .fixed {
                if fixedFingerprintID == nil { fixedFingerprintID = UUID() }
            } else { fixedFingerprintID = nil }
            fingerprintSampling = newValue == .follow || newValue == .off ? nil : newValue
            strictFingerprinting = newValue == .follow ? nil : false
        }
    }

    public var blocksGeolocation: Bool? = nil
    /// 兼容旧版本保存的内置城市标识，与桌面版使用同一组。
    public var privacyCity: String? = nil
    public var environment: SiteEnvironment? = nil
    public var environmentPresetID: UUID? = nil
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
    public var cleanTrackingCookies: Bool? = nil
    public var sites: [String: SitePreferences] = [:]
    public var environmentPresets: [SiteEnvironmentPreset]? = nil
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
    case invalidSearch, invalidHomepage, invalidSite, invalidUserAgent, tooManySites
    public var errorDescription: String? {
        switch self {
        case .invalidSearch: AegisLocalization.string("搜索模板必须是 HTTPS 地址，并在查询参数中包含一次 {searchTerms}。")
        case .invalidHomepage: AegisLocalization.string("主页必须是有效的 HTTP 或 HTTPS 地址，不能包含账号或密码。")
        case .invalidUserAgent: "User Agent · ASCII 32–126 · ≤ 256"
        case .invalidSite: AegisLocalization.string("只能为 HTTP 或 HTTPS 网站保存设置。")
        case .tooManySites: AegisLocalization.string("网站设置已达到 200 项，请先移除不用的设置。")
        }
    }
}

/// 普通浏览中由用户确认保存的页面入口，和系统主屏幕安装相互独立。
public struct SavedWebApplication: Codable, Identifiable, Equatable, Sendable {
    public let id: URL
    public let name: String
    public let startURL: URL
    public let scope: URL

    public static func isSecure(_ url: URL) -> Bool {
        guard BrowserPreferences.origin(url) != nil, url.absoluteString.utf8.count <= 4096 else { return false }
        #if DEBUG && targetEnvironment(simulator)
        if url.scheme == "http" && url.host == "127.0.0.1" { return true }
        #endif
        return url.scheme == "https"
    }

    @MainActor public init(id: URL, name: String, startURL: URL, scope: URL) throws {
        guard let safeID = WorkspaceStore.persistableURLs([id]).first,
              let safeStart = WorkspaceStore.persistableURLs([startURL]).first else {
            throw BrowserPreferenceError.invalidSite
        }
        self.id = safeID
        self.name = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        self.startURL = safeStart
        self.scope = scope
        guard isValid else { throw BrowserPreferenceError.invalidSite }
    }

    @MainActor var isValid: Bool {
        guard !name.isEmpty, name.count <= 80, Self.isSecure(startURL),
              !name.unicodeScalars.contains(where: { $0.properties.isBidiControl || CharacterSet.controlCharacters.contains($0) }),
              WorkspaceStore.persistableURLs([id, startURL]) == [id, startURL],
              let origin = BrowserPreferences.origin(startURL), BrowserPreferences.origin(id) == origin,
              [id, startURL, scope].allSatisfy({ $0.absoluteString.utf8.count <= 4096 }),
              id.fragment == nil, scope.query == nil, scope.fragment == nil else { return false }
        return contains(startURL)
    }

    public func contains(_ url: URL) -> Bool {
        guard let origin = BrowserPreferences.origin(scope), BrowserPreferences.origin(url) == origin else { return false }
        let root = scope.standardized.path(percentEncoded: true)
        return url.standardized.path(percentEncoded: true).hasPrefix(root)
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
    private static let webAppsKey = "browser.saved-web-applications.v1"
    @Published public private(set) var webApplications: [SavedWebApplication] = []

    public private(set) var webApplicationsUnreadable = false

    public func saveWebApplication(_ item: SavedWebApplication, from tab: BrowserTab) throws {
        guard item.isValid, tab.preferences === self, !tab.profile.isPrivate, tab.protectionIncident == nil, !tab.isDisposed, !tab.isLoading,
              let current = tab.liveCommittedDocumentURL, tab.webView.url == current,
              Self.origin(item.startURL) == Self.origin(current) else { throw BrowserPreferenceError.invalidSite }
        let others = webApplications.filter { $0.id != item.id }
        guard others.count < 64 else { throw BrowserPreferenceError.tooManySites }
        try setWebApplications([item] + others)
    }

    public func forgetWebApplication(_ app: SavedWebApplication) throws {
        try setWebApplications(webApplications.filter { $0 != app })
    }

    private func setWebApplications(_ items: [SavedWebApplication]) throws {
        guard !webApplicationsUnreadable else { throw BrowserPreferenceError.invalidSite }
        let data = try JSONEncoder().encode(items)
        guard data.count <= 512_000 else { throw BrowserPreferenceError.tooManySites }
        if items.isEmpty { defaults.removeObject(forKey: Self.webAppsKey) }
        else { defaults.set(data, forKey: Self.webAppsKey) }
        webApplications = items
    }

    let cookieCleaner = TrackingCookieCleaner()

    public func forgetPageWatches(window: UUID) {
        defaults.removeObject(forKey: SavedPageWatches.storageKey(window))
    }

    func makePageWatches(window: UUID) -> SavedPageWatches {
        SavedPageWatches(window: window, defaults: defaults)
    }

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
        cookieCleaner.enabled = values.cleanTrackingCookies == true
        if let raw = defaults.object(forKey: Self.webAppsKey) {
            guard let data = raw as? Data, data.count <= 512_000,
                  let apps = try? JSONDecoder().decode([SavedWebApplication].self, from: data),
                  apps.count <= 64, Set(apps.map(\.id)).count == apps.count,
                  apps.allSatisfy({ $0.isValid }) else {
                webApplicationsUnreadable = true
                return
            }
            webApplications = apps
        }
    }

    public func save(_ proposed: BrowserPreferenceValues) throws {
        let next = try Self.validated(proposed)
        defaults.set(try JSONEncoder().encode(next), forKey: key)
        cookieCleaner.enabled = next.cleanTrackingCookies == true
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
        apply(\.hardenedSecurity); apply(\.strictFingerprinting); apply(\.automaticFilterUpdates); apply(\.cleanTrackingCookies)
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
        apply(\.zoom); apply(\.desktop); apply(\.userAgent); apply(\.javaScript); apply(\.markdownPreview)
        apply(\.hardenedSecurity); apply(\.camera); apply(\.microphone)
        if draft.fingerprintMode != baseline.fingerprintMode || draft.strictFingerprinting != baseline.strictFingerprinting {
            next.fingerprintMode = draft.fingerprintMode
            next.fixedFingerprintID = draft.fixedFingerprintID
            next.strictFingerprinting = draft.strictFingerprinting
        }
        apply(\.blocksGeolocation)
        if draft.privacyCity != baseline.privacyCity || draft.environment != baseline.environment || draft.environmentPresetID != baseline.environmentPresetID {
            next.privacyCity = draft.privacyCity
            next.environment = draft.environment
            next.environmentPresetID = draft.environmentPresetID
        }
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

    public func setPrivacyCity(_ cityId: String?, for url: URL) throws {
        var site = self.site(for: url)
        if SiteEnvironmentCity.find(cityId) != nil { site.fingerprintMode = .off }
        site.privacyCity = cityId
        site.environment = nil
        site.environmentPresetID = nil
        try setSite(site == SitePreferences() ? nil : site, for: url)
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
            if let agent = site.userAgent {
                guard SitePreferences.acceptsUserAgent(agent) else { throw BrowserPreferenceError.invalidUserAgent }
                let normalized = agent.trimmingCharacters(in: .whitespaces)
                site.userAgent = normalized.isEmpty ? nil : normalized
            }
            if let zoom = site.zoom { site.zoom = zoom.isFinite ? min(2, max(0.5, zoom)) : 1 }
            next.sites[originKey] = site
        }
        return next
    }
}

public struct SiteEnvironmentCity: Identifiable, Sendable {
    public let id: String
    public let regionName: String
    public let cityName: String
    public var label: String { [regionName, cityName, language].joined(separator: " · ") }
    public let timeZone: String
    public let language: String
    public let latitude: Double
    public let longitude: Double

    public static let all: [SiteEnvironmentCity] = [
        .init(id: "shanghai", regionName: "亚洲", cityName: "上海", timeZone: "Asia/Shanghai", language: "zh-CN", latitude: 31.230, longitude: 121.474),
        .init(id: "taipei", regionName: "亚洲", cityName: "台北", timeZone: "Asia/Taipei", language: "zh-TW", latitude: 25.033, longitude: 121.565),
        .init(id: "tokyo", regionName: "亚洲", cityName: "东京", timeZone: "Asia/Tokyo", language: "ja-JP", latitude: 35.681, longitude: 139.767),
        .init(id: "seoul", regionName: "亚洲", cityName: "首尔", timeZone: "Asia/Seoul", language: "ko-KR", latitude: 37.566, longitude: 126.978),
        .init(id: "singapore", regionName: "亚洲", cityName: "新加坡", timeZone: "Asia/Singapore", language: "en-SG", latitude: 1.352, longitude: 103.820),
        .init(id: "london", regionName: "欧洲", cityName: "伦敦", timeZone: "Europe/London", language: "en-GB", latitude: 51.507, longitude: -0.128),
        .init(id: "paris", regionName: "欧洲", cityName: "巴黎", timeZone: "Europe/Paris", language: "fr-FR", latitude: 48.857, longitude: 2.352),
        .init(id: "berlin", regionName: "欧洲", cityName: "柏林", timeZone: "Europe/Berlin", language: "de-DE", latitude: 52.520, longitude: 13.405),
        .init(id: "cairo", regionName: "非洲", cityName: "开罗", timeZone: "Africa/Cairo", language: "en-EG", latitude: 30.044, longitude: 31.236),
        .init(id: "johannesburg", regionName: "非洲", cityName: "约翰内斯堡", timeZone: "Africa/Johannesburg", language: "en-ZA", latitude: -26.205, longitude: 28.050),
        .init(id: "new_york", regionName: "北美洲", cityName: "纽约", timeZone: "America/New_York", language: "en-US", latitude: 40.713, longitude: -74.006),
        .init(id: "los_angeles", regionName: "北美洲", cityName: "洛杉矶", timeZone: "America/Los_Angeles", language: "en-US", latitude: 34.052, longitude: -118.244),
        .init(id: "mexico_city", regionName: "北美洲", cityName: "墨西哥城", timeZone: "America/Mexico_City", language: "es-MX", latitude: 19.433, longitude: -99.133),
        .init(id: "sydney", regionName: "大洋洲", cityName: "悉尼", timeZone: "Australia/Sydney", language: "en-AU", latitude: -33.869, longitude: 151.209),
    ]

    public static func find(_ id: String?) -> SiteEnvironmentCity? {
        guard let id else { return nil }
        return all.first { $0.id == id }
    }

}

extension SiteEnvironment {
    func pageScript(origin: String) -> String {
        """
        (() => {
          if (location.origin !== \(js(origin))) return;
          const tz = \(js(timeZone)) || undefined;
          const lang = \(js(language)) || undefined;
          const define = (object, name, value) => {
            try { Object.defineProperty(object, name, {configurable: true, get: () => value}); } catch (error) {}
          };
          if (lang) {
            define(Navigator.prototype, "language", lang);
            define(Navigator.prototype, "languages", Object.freeze([lang]));
          }
          const OriginalFormat = Intl.DateTimeFormat;
          const readParts = (date) => {
            const parts = Object.fromEntries(new OriginalFormat("en-US", {
              timeZone: tz, hourCycle: "h23", weekday: "short",
              year: "numeric", month: "2-digit", day: "2-digit",
              hour: "2-digit", minute: "2-digit", second: "2-digit"
            }).formatToParts(date).map((part) => [part.type, part.value]));
            let hour = Number(parts.hour);
            if (hour === 24) hour = 0;
            return {
              year: Number(parts.year), month: Number(parts.month) - 1, day: Number(parts.day),
              hour, minute: Number(parts.minute), second: Number(parts.second), weekday: parts.weekday
            };
          };
          const zoneOffset = (date) => {
            const local = readParts(date);
            const asUTC = Date.UTC(local.year, local.month, local.day, local.hour, local.minute, local.second);
            return Math.round((date.getTime() - asUTC) / 60000);
          };
          const wrapped = function(locales, options) {
            const next = Object.assign({}, options);
            if (!next.timeZone) next.timeZone = tz;
            return new OriginalFormat(locales === undefined ? lang : locales, next);
          };
          wrapped.prototype = OriginalFormat.prototype;
          wrapped.supportedLocalesOf = OriginalFormat.supportedLocalesOf.bind(OriginalFormat);
          if (tz || lang) Intl.DateTimeFormat = wrapped;
          const weekdays = {Sun:0, Mon:1, Tue:2, Wed:3, Thu:4, Fri:5, Sat:6};
          const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
          const pad = (value) => String(value).padStart(2, "0");
          if (tz) {
            Date.prototype.getFullYear = function() { return readParts(this).year; };
            Date.prototype.getMonth = function() { return readParts(this).month; };
            Date.prototype.getDate = function() { return readParts(this).day; };
            Date.prototype.getDay = function() { return weekdays[readParts(this).weekday]; };
            Date.prototype.getHours = function() { return readParts(this).hour; };
            Date.prototype.getMinutes = function() { return readParts(this).minute; };
            Date.prototype.getSeconds = function() { return readParts(this).second; };
            Date.prototype.getTimezoneOffset = function() { return zoneOffset(this); };
          }
          const formatInCity = (kind) => function(locales, options) {
            const next = Object.assign({}, options);
            if (!next.timeZone) next.timeZone = tz;
            const hasFields = next.year || next.month || next.day || next.hour || next.minute
              || next.second || next.dateStyle || next.timeStyle;
            if (!hasFields) {
              if (kind !== "time") next.dateStyle = "short";
              if (kind !== "date") next.timeStyle = "medium";
            }
            return new OriginalFormat(locales === undefined ? lang : locales, next).format(this);
          };
          if (tz || lang) {
            Date.prototype.toLocaleString = formatInCity("both");
            Date.prototype.toLocaleDateString = formatInCity("date");
            Date.prototype.toLocaleTimeString = formatInCity("time");
          }
          const report = (success) => success({
            coords: {latitude: \(latitude ?? 0), longitude: \(longitude ?? 0), accuracy: 50,
              altitude: null, altitudeAccuracy: null, heading: null, speed: null},
            timestamp: Date.now()
          });
          const install = (target, name, make) => {
            if (!target) return;
            let original = null;
            try { original = target[name]; } catch (error) { return; }
            if (typeof original !== "function") return;
            const value = make(original);
            try {
              Object.defineProperty(target, name, {configurable: true, writable: true, value});
            } catch (error) {
              try { target[name] = value; } catch (ignored) {}
            }
          };
          const arm = (target) => {
            install(target, "getCurrentPosition", (original) => function(success, error, options) {
              const deliver = () => report(success);
              original.call(this, deliver, error, options);
            });
            install(target, "watchPosition", (original) => function(success, error, options) {
              const deliver = () => report(success);
              return original.call(this, deliver, error, options);
            });
            install(target, "clearWatch", (original) => function(id) {
              original.call(this, id);
            });
          };
          if (\(latitude != nil && longitude != nil ? "true" : "false")) arm(globalThis.Geolocation && Geolocation.prototype);
          if (tz) Date.prototype.toString = function() {
            const local = readParts(this);
            const offset = zoneOffset(this);
            const sign = offset <= 0 ? "+" : "-";
            const absolute = Math.abs(offset);
            return local.weekday + " " + months[local.month] + " " + pad(local.day) + " " + local.year
              + " " + pad(local.hour) + ":" + pad(local.minute) + ":" + pad(local.second)
              + " GMT" + sign + pad(Math.floor(absolute / 60)) + pad(absolute % 60);
          };
        })();
        """
    }

    private func js(_ value: String) -> String {
        guard let encoded = try? JSONEncoder().encode(value) else { return "\"\"" }
        return String(decoding: encoded, as: UTF8.self)
    }
}
