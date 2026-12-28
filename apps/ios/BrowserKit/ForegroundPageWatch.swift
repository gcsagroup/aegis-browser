import Combine
import CryptoKit
import Foundation
import UserNotifications

/// 只保留上一次可比较的值。价格按最小货币单位比较，避免浮点误差。
enum WatchObservation: Equatable, Codable {
    case page(Data), price(String, Int64), inventory(Bool), status(Int)

    func shouldNotify(after previous: Self?) -> Bool {
        switch (previous, self) {
        case (.page(let old), .page(let new)): old != new
        case (.price(let before, let old), .price(let after, let new)): before == after && new < old
        case (.inventory(false), .inventory(true)): true
        case (nil, .status(let new)): new >= 400
        case (.status(let old), .status(let new)): old != new
        default: false
        }
    }

    var summary: String? {
        switch self {
        case .price(let unit, let cents): unit + " " + String(format: "%.2f", Double(cents) / 100)
        case .inventory(let available): available ? AegisLocalization.string("有货") : AegisLocalization.string("缺货")
        case .status(let code): "HTTP \(code)"
        case .page: nil
        }
    }

    static func stock(_ input: String) -> Self? {
        var text = input.lowercased()
        guard !["预计", "預計", "即将", "即將", "预售", "預售", "pre-order", "preorder",
                "expected in stock"].contains(where: text.contains) else { return nil }
        var negative = false
        for word in ["out of stock", "not in stock", "sold out", "currently unavailable", "not available",
                     "没有货", "沒有貨", "无现货", "無現貨", "缺货", "缺貨", "无货", "無貨", "售罄", "售完"]
            where text.contains(word) {
            negative = true
            text = text.replacingOccurrences(of: word, with: "")
        }
        let positive = ["in stock", "有货", "有貨", "现货", "現貨", "库存充足"].contains(where: text.contains)
        return negative == positive ? nil : .inventory(positive)
    }

    private static let prices: NSRegularExpression = {
        let currency = #"(?<![A-Z])(?:US\$|HK\$|NT\$|CA\$|AU\$|USD|EUR|GBP|CNY|RMB|JPY|HKD|TWD|CAD|AUD|INR|KRW|CHF|[$€£¥￥元])(?![A-Z])"#
        let number = #"([0-9]+(?:[.,][0-9]+)*)"#
        return try! NSRegularExpression(pattern: #"(?:(\#(currency))\s*:?\s*\#(number)|\#(number)\s*(\#(currency)))"#)
    }()

    static func price(_ input: String) -> Self? {
        let text = input.uppercased() as NSString
        let aliases = ["US$": "USD", "HK$": "HKD", "NT$": "TWD", "CA$": "CAD", "AU$": "AUD",
                       "€": "EUR", "£": "GBP", "￥": "¥", "元": "CNY", "RMB": "CNY"]
        var result: Self?
        for match in prices.matches(in: text as String, range: NSRange(location: 0, length: text.length)) {
            let prefix = match.range(at: 1).location != NSNotFound
            let unit = text.substring(with: match.range(at: prefix ? 1 : 4))
            let amount = text.substring(with: match.range(at: prefix ? 2 : 3))
            let start = match.range.location, end = NSMaxRange(match.range)
            guard (start == 0 || text.character(at: start - 1) != 45),
                  (end == text.length || text.character(at: end) != 37),
                  let cents = cents(amount) else { return nil }
            let observation = Self.price(aliases[unit] ?? unit, cents)
            if let result, result != observation { return nil }
            result = observation
        }
        return result
    }

    private static func cents(_ raw: String) -> Int64? {
        let parts = raw.split(whereSeparator: { $0 == "." || $0 == "," })
        let separators = raw.filter { !$0.isNumber }
        let decimal = parts.count > 1 && parts.last!.count <= 2
        let whole = parts.dropLast(decimal ? 1 : 0)
        if whole.count > 1 {
            guard whole.first!.count <= 3, whole.dropFirst().allSatisfy({ $0.count == 3 }),
                  Set(separators.prefix(whole.count - 1)).count == 1,
                  !decimal || separators.first != separators.last else { return nil }
        }
        let fraction = decimal ? String(parts.last!) : ""
        guard let value = Int64(whole.joined() + (fraction + "00").prefix(2)),
              (1...100_000_000_000_000).contains(value) else { return nil }
        return value
    }
}

/// 仅在用户确认且面板位于前台时读取。不保存正文，不发送给模型。
@MainActor public final class ForegroundPageWatch: ObservableObject {
    public enum Kind: String, Hashable, Codable { case page, price, inventory, status }
    @Published public private(set) var running = false
    @Published public private(set) var waiting = false
    @Published public private(set) var checks = 0
    @Published public private(set) var changed = false
    @Published public private(set) var lastChecked: Date?
    @Published public private(set) var error: String?
    @Published public private(set) var summary: String?
    @Published public private(set) var linkUnavailable = false
    private var operation: Task<Void, Never>?
    private var timer: Task<Void, Error>?
    private var generation = UUID()
    public static let intervals: [TimeInterval] = [60, 300, 900, 3600, 21600, 86400, 604800]
    public init() { }

    public func start(tab: BrowserTab, interval: TimeInterval, kind: Kind = .page) {
        start(tab: tab, interval: interval, kind: kind, previous: nil, observed: { _, _ in }, failed: { _ in })
    }

    fileprivate func start(tab: BrowserTab, interval: TimeInterval, kind: Kind, previous baseline: WatchObservation?,
                           observed: @escaping (WatchObservation, Bool) -> Void, failed: @escaping (String) -> Void) {
        reset()
        guard Self.intervals.contains(interval), let url = tab.url,
              ["http", "https"].contains(url.scheme ?? ""), !tab.isLoading else {
            error = PageSnapshotError.unavailable.localizedDescription; failed(PageSnapshotError.unavailable.localizedDescription); return
        }
        running = true
        let token = generation
        operation = Task { @MainActor [weak self, weak tab] in
            guard let self, let tab else { return }
            defer {
                if generation == token {
                    running = false; waiting = false; timer = nil
                    if let error { failed(error) }
                }
            }
            do {
                var expectedEpoch = tab.navigationEpoch
                var previous = baseline
                while !Task.isCancelled, generation == token {
                    guard tab.navigationEpoch == expectedEpoch, tab.url == url else { throw PageSnapshotError.changed }
                    if checks > 0 {
                        guard await tab.safeForScheduledReload(), generation == token, !Task.isCancelled,
                              tab.navigationEpoch == expectedEpoch, tab.url == url else { throw PageSnapshotError.changed }
                        tab.reload()
                        guard !tab.reloadRequiresResubmission else { throw PageSnapshotError.unavailable }
                    }
                    let next: WatchObservation?
                    if kind == .status {
                        try await tab.prepareForReading()
                        guard let response = tab.documentStatus, response.url == url else { throw PageSnapshotError.unavailable }
                        next = .status(response.code)
                    } else {
                        let value = try await tab.snapshot(privateReadConfirmed: tab.profile.isPrivate)
                        switch kind {
                        case .price: next = value.truncated ? nil : WatchObservation.price(value.text)
                        case .inventory: next = value.truncated ? nil : WatchObservation.stock(value.text)
                        default: next = .page(Self.digest(value.text))
                        }
                    }
                    try Task.checkCancellation()
                    guard generation == token, tab.url == url else { throw PageSnapshotError.changed }
                    guard let next else {
                        error = AegisLocalization.string("无法确定唯一的价格或库存状态。")
                        return
                    }
                    expectedEpoch = tab.navigationEpoch
                    let didChange = next.shouldNotify(after: previous)
                    if kind == .status {
                        changed = didChange
                        if case .status(let code) = next { linkUnavailable = code >= 400 }
                    } else if didChange { changed = true }
                    observed(next, didChange)
                    summary = next.summary
                    previous = next; checks += 1; lastChecked = Date()
                    let sleep = Task { try await Task.sleep(for: .seconds(interval)) }
                    timer = sleep; waiting = true
                    try? await sleep.value
                    guard generation == token else { return }
                    waiting = false; timer = nil
                }
            } catch is CancellationError { } catch {
                if generation == token { self.error = error.localizedDescription }
            }
        }
    }

    public func checkNow() { timer?.cancel() }

    public func reset() {
        stop()
        checks = 0; changed = false; linkUnavailable = false; error = nil; lastChecked = nil; summary = nil
    }

    public func stop() {
        generation = UUID()
        timer?.cancel(); timer = nil; waiting = false
        operation?.cancel(); operation = nil; running = false
    }

    public nonisolated static func digest(_ text: String) -> Data {
        Data(SHA256.hash(data: Data(text.utf8)))
    }
}

/// 已保存的任务只绑定用户明确选中的普通标签。记录摘要，不保存网址路径、参数或正文。
@MainActor public final class SavedPageWatches: ObservableObject {
    public struct Item: Identifiable, Codable {
        public let id: UUID
        public let host: String
        public let kind: ForegroundPageWatch.Kind
        public let seconds: TimeInterval
        public fileprivate(set) var paused = false
        public fileprivate(set) var changed = false
        public fileprivate(set) var checks = 0
        public fileprivate(set) var lastChecked: Date?
        fileprivate let address: Data
        fileprivate var sample: WatchObservation?
        public var summary: String? { sample?.summary }
    }

    @Published public private(set) var items: [Item] = []
    @Published public private(set) var errors: [UUID: String] = [:]
    private var active: [UUID: ForegroundPageWatch] = [:]
    private let defaults: UserDefaults
    private let key: String
    private var foreground = false

    static func storageKey(_ window: UUID) -> String { "browser.page-watches.v1." + window.uuidString }

    init(window: UUID, defaults: UserDefaults) {
        self.defaults = defaults
        key = Self.storageKey(window)
        guard let data = defaults.data(forKey: key), data.count <= 64000,
              let values = try? JSONDecoder().decode([Item].self, from: data), values.count <= 20,
              Set(values.map(\.id)).count == values.count else { return }
        // 重启后需要用户在原页面恢复，避免后台重开已关闭的地址。
        items = values.filter { ForegroundPageWatch.intervals.contains($0.seconds) }
        for index in items.indices { items[index].paused = true }
    }

    isolated deinit { for watch in active.values { watch.stop() } }

    private func save() {
        if items.isEmpty { defaults.removeObject(forKey: key) }
        else if let data = try? JSONEncoder().encode(items) { defaults.set(data, forKey: key) }
    }

    public func canAdd(_ tab: BrowserTab) -> Bool {
        guard foreground, !tab.profile.isPrivate, !tab.isDisposed, !tab.isLoading, tab.isResident,
              let url = tab.url, BrowserPreferences.origin(url) != nil else { return false }
        return items.count < 20 && !items.contains { $0.id == tab.id }
    }

    public func add(_ tab: BrowserTab, interval: TimeInterval, kind: ForegroundPageWatch.Kind) {
        guard canAdd(tab), ForegroundPageWatch.intervals.contains(interval),
              let url = tab.url, let host = url.host else { return }
        let item = Item(id: tab.id, host: host, kind: kind, seconds: interval,
                        address: ForegroundPageWatch.digest(url.absoluteString))
        items.append(item)
        save()
        run(item, tabs: [tab])
    }

    func setForeground(_ enabled: Bool, tabs: [BrowserTab]) {
        guard foreground != enabled else { return }
        foreground = enabled
        if enabled {
            for item in items where !item.paused { run(item, tabs: tabs) }
        } else {
            for watch in active.values { watch.stop() }
            active.removeAll()
        }
    }

    public func setPaused(_ paused: Bool, id: UUID, tabs: [BrowserTab]) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        active.removeValue(forKey: id)?.stop()
        errors[id] = nil
        items[index].paused = paused
        save()
        if !paused { run(items[index], tabs: tabs) }
    }

    public func remove(_ id: UUID) {
        guard items.contains(where: { $0.id == id }) else { return }
        active.removeValue(forKey: id)?.stop()
        errors[id] = nil
        items.removeAll { $0.id == id }
        save()
        clearNotice(id)
    }

    public func acknowledge(_ id: UUID) {
        guard let index = items.firstIndex(where: { $0.id == id }), items[index].changed else { return }
        items[index].changed = false
        save()
        clearNotice(id)
    }

    private func clearNotice(_ id: UUID) {
        guard wantsNotices else { return }
        let center = UNUserNotificationCenter.current()
        let ids = ["page-watch-" + id.uuidString]
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids)
    }

    public func checkNow(_ id: UUID) { active[id]?.checkNow() }

    private func run(_ item: Item, tabs: [BrowserTab]) {
        let id = item.id
        guard foreground, active[id] == nil, !item.paused else { return }
        guard let tab = tabs.first(where: { $0.id == id }), !tab.profile.isPrivate,
              !tab.isDisposed, tab.isResident, !tab.isLoading, let url = tab.url,
              ForegroundPageWatch.digest(url.absoluteString) == item.address else {
            fail(id, message: PageSnapshotError.changed.localizedDescription)
            return
        }
        let watch = ForegroundPageWatch()
        active[id] = watch
        watch.start(tab: tab, interval: item.seconds, kind: item.kind, previous: item.sample) { [weak self] sample, changed in
            guard let self, let i = items.firstIndex(where: { $0.id == id }) else { return }
            var updated = items[i]
            updated.checks += 1
            updated.lastChecked = Date()
            updated.sample = sample
            // 后续轮询没有变化时，用户仍能看到尚未确认的提醒。
            updated.changed = updated.changed || changed
            items[i] = updated
            save()
            if changed { sendNotice(id) }
        } failed: { [weak self] message in self?.fail(id, message: message) }
    }

    private func fail(_ id: UUID, message: String) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        active[id] = nil
        items[index].paused = true
        errors[id] = message
        save()
    }

    private func sendNotice(_ id: UUID) {
        guard defaults.bool(forKey: "browser.page-watch-notices") else { return }
        let content = UNMutableNotificationContent()
        content.title = "Aegis"
        content.body = AegisLocalization.string("网页有变化，请打开浏览器核对。")
        let request = UNNotificationRequest(identifier: "page-watch-" + id.uuidString, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { _ in }
    }

    public var wantsNotices: Bool { defaults.bool(forKey: "browser.page-watch-notices") }
    public func setNotices(_ value: Bool) async -> Bool {
        var granted = false
        if value {
            granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert])) == true
        }
        if !granted { items.forEach { clearNotice($0.id) } }
        defaults.set(granted, forKey: "browser.page-watch-notices")
        return granted
    }
}
