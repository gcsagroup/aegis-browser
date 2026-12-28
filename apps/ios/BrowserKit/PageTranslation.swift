import Foundation
import WebKit

/// 原文与节点的对应关系仅保存在当前文档的独立脚本环境里。
public struct PageTranslation: Sendable {
    public let segments: [String]
    fileprivate let id: String
    fileprivate let tab: UUID
    fileprivate let url: URL
    fileprivate let epoch: UInt64
    fileprivate let generation: UInt64

    @MainActor fileprivate static let world = WKContentWorld.world(name: "AegisPageTranslation")
    fileprivate static let capture = #"""
    if (location.href !== expectedURL || !document.body || globalThis.restorePage) return {changed:true};
    const sensitive = () => document.querySelector(
        'input[type=password],input[autocomplete~="cc-number" i],input[autocomplete~="one-time-code" i]');
    if (sensitive()) return {sensitive:true};
    const readable = element => {
        if (!element || element.isContentEditable ||
            element.closest('\#(PageSnapshot.excludedElements),code,pre')) return false;
        for (let e = element; e; e = e.parentElement) {
            const style = getComputedStyle(e);
            if (style.display === 'none' || style.visibility !== 'visible' ||
                style.opacity === '0' || style.contentVisibility === 'hidden') return false;
        }
        return true;
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const segments = [], rows = [];
    let length = 0, node;
    while ((node = walker.nextNode())) {
        const original = node.data;
        const text = original.trim().replace(/\s+/g, ' ');
        if (!text || !readable(node.parentElement)) continue;
        length += text.length + (segments.length ? 1 : 0);
        if (length > 24000 || rows.length >= 1200) return {tooLarge:true};
        segments.push(text);
        rows.push({node, parent:node.parentElement, original});
    }
    if (!rows.length) return {segments:[]};
    const intact = row => row.node.isConnected && row.node.ownerDocument === document &&
        row.node.parentElement === row.parent && readable(row.parent);
    const restore = () => {
        for (const row of rows) {
            if (intact(row) && row.node.data === row.translated) row.node.data = row.original;
        }
        delete globalThis.originalAt;
        delete globalThis.readTranslation;
        delete globalThis.restorePage;
        removeEventListener('pagehide', restore);
    };
    globalThis.pageDraft = {id, run(translations, language) {
        if (location.href !== expectedURL || sensitive() ||
            rows.some(row => !intact(row) || row.node.data !== row.original)) return false;
        if (!translations) return true;
        if (translations.length !== rows.length) return false;
        rows.forEach((row, index) => {
            const source = row.original;
            row.translated = source.slice(0, source.length - source.trimStart().length) +
                translations[index] + source.slice(source.trimEnd().length);
            row.node.data = row.translated;
        });
        delete globalThis.pageDraft;
        // 与恢复原文共用文档生命周期。页面变化后，不再把旧译文交给阅读器。
        globalThis.originalAt = (x, y) => {
            if (location.href !== expectedURL || sensitive()) return null;
            const v = visualViewport;
            const range = document.caretRangeFromPoint(x * (v?.width || innerWidth) + (v?.offsetLeft || 0),
                                                       y * (v?.height || innerHeight) + (v?.offsetTop || 0));
            const row = rows.find(({node}) => node === range?.startContainer);
            if (!row || !intact(row) || row.node.data !== row.translated || row.parent.closest('a,button')) return null;
            return row.original.trim();
        };
        globalThis.readTranslation = () => {
            if (location.href !== expectedURL || sensitive() ||
                rows.some(row => !intact(row) || row.node.data !== row.translated)) return null;
            return {original:segments.join('\n'), translation:translations.join('\n'), language};
        };
        globalThis.restorePage = restore;
        addEventListener('pagehide', restore, {once:true});
        return true;
    }};
    return {segments};
    """#
}

extension BrowserTab {
    public func pageTranslation(privateReadConfirmed: Bool = false) async throws -> PageTranslation {
        guard (!profile.isPrivate || privateReadConfirmed), let url, ["http", "https"].contains(url.scheme ?? ""),
              isResident, !isDisposed, !isLoading, protectionIncident == nil, loadingError == nil,
              !hasPageTranslation, webView.url == url else { throw PageSnapshotError.unavailable }
        let epoch = navigationEpoch, generation = webViewGeneration, id = UUID().uuidString
        let value = try await webView.callAsyncJavaScript(PageTranslation.capture,
            arguments: ["expectedURL": url.absoluteString, "id": id], in: nil, contentWorld: PageTranslation.world)
        try Task.checkCancellation()
        guard navigationEpoch == epoch, webViewGeneration == generation, self.url == url, !isLoading,
              let result = value as? [String: Any], result["changed"] == nil else { throw PageSnapshotError.changed }
        guard result["sensitive"] == nil else { throw PageSnapshotError.sensitive }
        guard result["tooLarge"] == nil else { throw PageSnapshotError.tooLarge }
        guard let segments = result["segments"] as? [String], !segments.isEmpty else { throw PageSnapshotError.unavailable }
        return PageTranslation(segments: segments, id: id, tab: instanceID, url: url, epoch: epoch, generation: generation)
    }

    /// 发送前和写回前都重新核对。仅修改原文本节点，模型输出永远不作为 HTML 或脚本执行。
    public func checkPageTranslation(_ page: PageTranslation, applying translations: [String]? = nil,
                                     language: String = "") async throws {
        try Task.checkCancellation()
        guard !isDisposed, isResident, instanceID == page.tab, webViewGeneration == page.generation,
              !isLoading, navigationEpoch == page.epoch, url == page.url, webView.url == page.url,
              protectionIncident == nil, loadingError == nil else { throw PageSnapshotError.changed }
        let result = try await webView.callAsyncJavaScript(
            "const draft = globalThis.pageDraft; return draft?.id === id && draft.run(translations, language);",
            arguments: ["id": page.id, "translations": translations as Any? ?? NSNull(), "language": language],
            in: nil, contentWorld: PageTranslation.world)
        guard result as? Bool == true, webViewGeneration == page.generation, navigationEpoch == page.epoch,
              !isDisposed, url == page.url else { throw PageSnapshotError.changed }
        if translations != nil {
            pageTranslationLanguage = language
            hasPageTranslation = true
        }
    }

    /// 长按只在当前文档的隔离脚本环境中找原句，不读取表单，不重新翻译。
    public func originalTranslation(at fraction: CGPoint) async -> String? {
        guard hasPageTranslation, !isDisposed, isResident, !isLoading, protectionIncident == nil, let url,
              webView.url == url else { return nil }
        let epoch = navigationEpoch, generation = webViewGeneration
        let result = try? await webView.callAsyncJavaScript("return globalThis.originalAt?.(x,y);",
            arguments: ["x": fraction.x, "y": fraction.y], in: nil, contentWorld: PageTranslation.world)
        guard !Task.isCancelled, hasPageTranslation, !isDisposed, isResident, !isLoading, protectionIncident == nil,
              self.url == url, epoch == navigationEpoch, generation == webViewGeneration else { return nil }
        return result as? String
    }

    public func translatedReading(privateReadConfirmed: Bool = false) async throws -> ReadingRecord {
        guard (!profile.isPrivate || privateReadConfirmed), hasPageTranslation, !isDisposed, isResident, !isLoading,
              protectionIncident == nil, loadingError == nil, let url, webView.url == url else { throw PageSnapshotError.changed }
        let generation = webViewGeneration, epoch = navigationEpoch
        let result = try await webView.callAsyncJavaScript("return globalThis.readTranslation?.();", arguments: [:],
                                                          in: nil, contentWorld: PageTranslation.world)
        try Task.checkCancellation()
        guard hasPageTranslation, !isDisposed, isResident, !isLoading, protectionIncident == nil, loadingError == nil,
              generation == webViewGeneration, navigationEpoch == epoch, self.url == url, webView.url == url,
              let pair = result as? [String: String], let original = pair["original"], let translation = pair["translation"],
              !original.isEmpty, !translation.isEmpty else { throw PageSnapshotError.changed }
        var record = ReadingLibrary.fromSnapshot(PageSnapshot(id: id, navigationEpoch: epoch, url: url,
            title: String(title.prefix(300)), text: original, capturedAt: Date(), truncated: false))
        record.translation = translation
        record.translationLanguage = pair["language"] ?? ""
        return record
    }

    public func restorePageTranslation() async throws {
        guard hasPageTranslation, !isDisposed, isResident, !isLoading else { throw PageSnapshotError.changed }
        let generation = webViewGeneration, epoch = navigationEpoch
        _ = try await webView.callAsyncJavaScript("globalThis.restorePage?.(); return true;", arguments: [:],
                                                  in: nil, contentWorld: PageTranslation.world)
        if generation == webViewGeneration, navigationEpoch == epoch { hasPageTranslation = false }
    }
}
