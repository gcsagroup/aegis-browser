import BrowserKit
import CryptoKit
import XCTest
@testable import Aegis

@MainActor
final class TorrentDownloadTests: XCTestCase {
    private let magnet = "magnet:?xt=urn:btih:8616a0d248d19638723956359d3b7a0edaaeb966&dn=aegis-test.txt&tr=http%3A%2F%2F127.0.0.1%3A18765%2Fannounce"
    private let body = Data(String(repeating: "Aegis BT loopback test.\n", count: 4096).utf8)

    private var seed: Data {
        var bytes = Data("d8:announce31:http://127.0.0.1:18765/announce4:infod6:lengthi98304e4:name14:aegis-test.txt12:piece lengthi16384e6:pieces120:".utf8)
        for start in stride(from: 0, to: body.count, by: 16384) {
            bytes.append(contentsOf: Insecure.SHA1.hash(data: body[start..<(start + 16384)]))
        }
        bytes.append(Data("ee".utf8))
        return bytes
    }

    private func temporaryRoot() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("torrent-test-" + UUID().uuidString)
    }

    func testOfflinePreviewUsesNativeMetadataWithoutCreatingTask() async throws {
        let root = temporaryRoot()
        let engine = TorrentEngine(directory: root)
        let info = try await engine.preview(.seed(seed))
        XCTAssertEqual(info.name, "aegis-test.txt")
        XCTAssertEqual(info.totalBytes, Int64(body.count))
        XCTAssertTrue(info.hasV1)
        XCTAssertFalse(info.hasV2)
        XCTAssertEqual(info.files, [TorrentFile(index: 0, path: "aegis-test.txt", size: Int64(body.count))])
        XCTAssertEqual(info.trackerCount, 1)
        let link = try await engine.preview(.magnet(magnet))
        XCTAssertEqual(link.name, info.name)
        XCTAssertEqual(link.trackerCount, 1)
        XCTAssertTrue(link.files.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.path))
    }

    func testMalformedInputsAndEmptySelectionCannotStart() async throws {
        let root = temporaryRoot()
        let engine = TorrentEngine(directory: root)
        var malicious = seed
        let name = try XCTUnwrap(malicious.range(of: Data("aegis-test.txt".utf8)))
        malicious.replaceSubrange(name, with: Data("../escape1.txt".utf8))
        let invalid: [TorrentInput] = [
            .magnet("https://example.invalid/"), .magnet("magnet:?xt=invalid"),
            .magnet(magnet + "\0hidden"), .magnet(magnet + String(repeating: "x", count: 16384)),
            .seed(malicious), .seed(Data()), .seed(Data(repeating: 0, count: 4 * 1024 * 1024 + 1))
        ]
        for input in invalid {
            do { _ = try await engine.preview(input); XCTFail("接受了无效输入") }
            catch TorrentError.invalidInput {}
        }
        let invalidSelections: [Set<Int>] = [[], [1], [-1], [0, 1]]
        for selected in invalidSelections {
            do {
                _ = try await engine.start(.seed(seed), selected: selected, options: .init(dht: false, pex: false), maxBytes: 1_000_000)
                XCTFail("错误的索引不能回退为全选")
            } catch TorrentError.invalidSelection {}
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.path))
    }

    func testMagnetIsInternalOnlyAndBlockedForPrivateAndProxy() throws {
        let browser = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { browser.closeWindow() }
        let url = try XCTUnwrap(URL(string: magnet))
        XCTAssertFalse(ExternalAppURL.isHandOff(url))
        let original = browser.activeTab?.requestedURL
        browser.navigate(address: magnet)
        XCTAssertEqual(browser.consumePendingDownload()?.url, url)
        XCTAssertNil(browser.consumePendingDownload())
        XCTAssertEqual(browser.activeTab?.requestedURL, original)
        browser.activeTab?.selectedAccessHost = "example.test"
        browser.navigate(address: magnet)
        XCTAssertNil(browser.consumePendingDownload())
        XCTAssertFalse(TorrentDownloads.canStart(browser))
        browser.switchProfile(to: .privateMode)
        browser.navigate(address: magnet)
        XCTAssertNil(browser.consumePendingDownload())
        XCTAssertFalse(TorrentDownloads.canStart(browser))
    }

    func testUnsafeExportAndDeleteCannotEscapeTaskDirectory() async throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let engine = TorrentEngine(directory: root)
        let id = String(repeating: "0", count: 32)
        let dir = root.appendingPathComponent(id)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let outside = root.appendingPathComponent("keep")
        try body.write(to: outside)
        try FileManager.default.createSymbolicLink(at: dir.appendingPathComponent("alias"), withDestinationURL: outside)
        for path in ["alias", "../keep", "/keep", "..\\keep", ""] {
            let file = TorrentFile(index: 0, path: path, size: Int64(body.count))
            let completed = TorrentReceipt(id: id, name: "sample", files: [file], date: Date())
            do { _ = try await engine.fileURL(file, in: completed); XCTFail("不安全文件可导出") }
            catch TorrentError.unusableFile {}
        }
        let restored = try await engine.restore()
        XCTAssertEqual(restored.interrupted, [id])
        do { try await engine.delete(id: "../keep"); XCTFail("允许删除任务外路径") }
        catch TorrentError.unusableFile {}
        try await engine.delete(id: id)
        XCTAssertEqual(try Data(contentsOf: outside), body)
    }

    func testLoopbackSeedAndMagnetVerifyContentsPauseAndRestore() async throws {
        guard ProcessInfo.processInfo.environment["AEGIS_BT_LOOPBACK"] == "1" else {
            throw XCTSkip("需要本机测试 Tracker 和受控做种端")
        }
        for input in [TorrentInput.seed(seed), .magnet(magnet)] {
            let root = temporaryRoot()
            defer { try? FileManager.default.removeItem(at: root) }
            let engine = TorrentEngine(directory: root)
            let preview = try await engine.preview(input)
            let id = try await engine.start(input, selected: Set(preview.files.map(\.index)),
                                            options: .init(dht: false, pex: false), maxBytes: 1_000_000)
            do {
                try await engine.command(.pause, id: id)
                let paused = try await engine.status(id)
                XCTAssertTrue(paused.paused || paused.finished)
                try await engine.command(.resume, id: id)
                var status = try await engine.status(id)
                let deadline = ContinuousClock.now + .seconds(45)
                while !status.finished && status.state != "error" && ContinuousClock.now < deadline {
                    try await Task.sleep(for: .milliseconds(300))
                    status = try await engine.status(id)
                }
                XCTAssertTrue(status.finished, "状态 \(status.state)，原因 \(status.error ?? "")")
                XCTAssertEqual(status.completedBytes, Int64(body.count))
                XCTAssertEqual(status.uploadRate, 0)
                let receipt = try await engine.finish(status)
                let reopened = TorrentEngine(directory: root)
                let archive = try await reopened.restore()
                let saved = try XCTUnwrap(archive.completed.first)
                XCTAssertEqual(saved.id, receipt.id)
                XCTAssertEqual(saved.files.count, 1)
                let file = try XCTUnwrap(saved.files.first)
                let url = try await reopened.fileURL(file, in: saved)
                XCTAssertEqual(try Data(contentsOf: url), body)
                let manifest = try String(contentsOf: root.appendingPathComponent(id + ".json"), encoding: .utf8)
                XCTAssertFalse(manifest.contains("magnet:"))
                XCTAssertFalse(manifest.contains("announce"))
                try await reopened.delete(id: id)
                XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
            } catch {
                try? await engine.delete(id: id)
                throw error
            }
        }
    }
}
