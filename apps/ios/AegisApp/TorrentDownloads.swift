import BrowserKit
import Combine
import Foundation
import Network

/// 应用级传输归属。离开下载面板仍可下载；进入后台或切换到私密浏览后必须手动恢复。
@MainActor
final class TorrentDownloads: ObservableObject {
    struct Item: Identifiable {
        let id: String
        let title: String
        let network: DownloadTransferPreferences
        var status: TorrentStatus?
        var failed = false
        var paused = false
    }

    enum Notice {
        case invalid, network, capacity, unableToStart, failed, unavailable, paused
    }

    let engine: TorrentEngine
    @Published private(set) var items: [Item] = []
    @Published private(set) var completed: [TorrentReceipt] = []
    @Published private(set) var interrupted: [String] = []
    @Published private(set) var busy = false
    @Published var notice: Notice?
    @Published var options: TorrentOptions {
        didSet {
            if options.isValid, let data = try? JSONEncoder().encode(options) {
                defaults.set(data, forKey: Self.optionsKey)
            }
        }
    }

    private static let optionsKey = "downloads.bt.options.v1"
    private let defaults: UserDefaults
    private let monitor = NWPathMonitor()
    private var restored = false
    private var foreground = false
    private var generation = UUID()
    private var poll: Task<Void, Never>?

    init(directory: URL?, defaults: UserDefaults) {
        self.defaults = defaults
        engine = TorrentEngine(directory: directory ?? URL.applicationSupportDirectory.appendingPathComponent("BT", isDirectory: true))
        let saved = defaults.data(forKey: Self.optionsKey).flatMap { try? JSONDecoder().decode(TorrentOptions.self, from: $0) }
        options = saved.flatMap { $0.isValid ? $0 : nil } ?? TorrentOptions()
        monitor.pathUpdateHandler = { [weak self] path in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if items.contains(where: { !$0.paused && !Self.networkAllowed($0.network, path) }) {
                    suspendAll(reason: .network)
                }
            }
        }
        monitor.start(queue: DispatchQueue(label: "com.gcsa.aegis.bt.network"))
    }

    deinit { monitor.cancel() }

    private static func networkAllowed(_ prefs: DownloadTransferPreferences, _ path: NWPath) -> Bool {
        path.status == .satisfied && (prefs.allowsCellular || !path.usesInterfaceType(.cellular))
            && (prefs.allowsExpensive || !path.isExpensive) && (prefs.allowsConstrained || !path.isConstrained)
    }

    func restore() async {
        guard !restored else { return }
        restored = true
        do { (completed, interrupted) = try await engine.restore() }
        catch { restored = false; notice = .unavailable }
    }

    func setForeground(_ active: Bool) {
        foreground = active
        if !active { suspendAll() }
    }

    func suspendAll(reason: Notice = .paused) {
        generation = UUID()
        guard busy || items.contains(where: { !$0.paused }) else { return }
        poll?.cancel()
        poll = nil
        for i in items.indices { items[i].paused = true }
        notice = reason
        Task { await engine.pauseAll() }
    }

    /// 预览不触发此方法，只有明确接受本次直连和上传才允许传输。
    func start(input: TorrentInput, preview: TorrentPreview, selected: Set<Int>,
               preferences: DownloadTransferPreferences, browser: BrowserSession) async -> Bool {
        guard !busy, foreground, Self.canStart(browser), options.isValid else {
            notice = .unableToStart
            return false
        }
        guard Self.networkAllowed(preferences, monitor.currentPath) else { notice = .network; return false }
        let size = preview.files.filter { selected.contains($0.index) }.reduce(Int64(0)) { $0 + $1.size }
        guard size <= preferences.boundedMaximumBytes else { notice = .capacity; return false }
        let token = generation
        busy = true
        defer { busy = false }
        do {
            let id = try await engine.start(input, selected: selected, options: options, maxBytes: preferences.boundedMaximumBytes)
            let allowed = token == generation && foreground && Self.canStart(browser) && Self.networkAllowed(preferences, monitor.currentPath)
            items.insert(Item(id: id, title: preview.name, network: preferences, paused: !allowed), at: 0)
            if !allowed {
                try await engine.command(.pause, id: id)
                notice = .paused
            } else {
                notice = nil
                beginPolling()
            }
            return true
        } catch { notice = .unableToStart; return false }
    }

    static func canStart(_ browser: BrowserSession) -> Bool {
        !browser.isWindowClosed && !browser.profile.isPrivate && browser.activeTab?.permitsTorrentDownload == true
    }

    func setPaused(_ paused: Bool, id: String, browser: BrowserSession) async {
        guard !busy, let item = items.first(where: { $0.id == id }) else { return }
        if !paused {
            guard foreground, Self.canStart(browser) else { notice = .unableToStart; return }
            guard Self.networkAllowed(item.network, monitor.currentPath) else { notice = .network; return }
        }
        let token = generation
        busy = true
        defer { busy = false }
        do {
            try await engine.command(paused ? .pause : .resume, id: id)
            guard let i = items.firstIndex(where: { $0.id == id }) else { return }
            if !paused && (token != generation || !foreground || !Self.canStart(browser)) {
                try await engine.command(.pause, id: id)
                items[i].paused = true
                notice = .paused
                return
            }
            items[i].paused = paused
            items[i].failed = false
            notice = nil
            if !paused { beginPolling() }
        } catch { notice = .failed }
    }

    func delete(_ id: String) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            try await engine.delete(id: id)
            items.removeAll { $0.id == id }
            completed.removeAll { $0.id == id }
            interrupted.removeAll { $0 == id }
            notice = nil
        } catch { notice = .unavailable }
    }

    private func beginPolling() {
        guard poll == nil else { return }
        poll = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                if !items.contains(where: { !$0.paused }) { poll = nil; return }
                if !busy {
                    for id in items.filter({ !$0.paused }).map(\.id) {
                        guard !busy, !Task.isCancelled else { break }
                        await refresh(id)
                    }
                }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    private func refresh(_ id: String) async {
        do {
            let status = try await engine.status(id)
            guard !Task.isCancelled, !busy, let i = items.firstIndex(where: { $0.id == id }), !items[i].paused else { return }
            items[i].status = status
            if status.state == "error" || !(status.error ?? "").isEmpty { throw TorrentError.stopped }
            if status.finished {
                busy = true
                defer { busy = false }
                let receipt = try await engine.finish(status)
                items.removeAll { $0.id == id }
                completed.insert(receipt, at: 0)
            } else {
                items[i].paused = status.paused
            }
        } catch {
            guard !Task.isCancelled, let i = items.firstIndex(where: { $0.id == id }) else { return }
            items[i].failed = true
            items[i].paused = true
            notice = .failed
            try? await engine.command(.pause, id: id)
        }
    }
}
