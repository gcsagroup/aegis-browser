import SwiftUI
import WebKit
import XCTest
@testable import Aegis

@MainActor final class FilePreviewTests: XCTestCase {
    func testOCRPreservesMixedTextAndLineBreaks() {
        let text = " 订 单　编  号 5729\n臺 北 市 信 義 路\nAegis Browser 12 E1024 中 文， 英 文\n甲\t乙\r\n丙 123 456"
        let expected = " 订单编号 5729\n臺北市信義路\nAegis Browser 12 E1024 中文， 英文\n甲\t乙\r\n丙 123 456"
        XCTAssertEqual(OCRService.normalizedText(text), expected)
        XCTAssertEqual(OCRService.normalizedText(expected), expected)
        XCTAssertEqual(OCRService.normalizedText(""), "")
    }

    func test中文文档及工作簿在实际阅读器中显示() async throws {
        for (file, ext, expected) in [("meeting", "docx", "会议表格内容"), ("ledger", "xlsx", "本期复式账簿")] {
            let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: file, withExtension: ext, subdirectory: "Fixtures/file-viewer"))
            let item = FilePreviewItem(url)
            var failure: String?
            let coordinator = FileReaderWebView.Coordinator(item: item) { failure = $0 }
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 800), configuration: config)
            let window = UIWindow(frame: web.frame)
            window.rootViewController = UIViewController()
            window.rootViewController?.view.addSubview(web)
            window.isHidden = false
            defer { window.isHidden = true }
            let page = try XCTUnwrap(coordinator.page)
            web.navigationDelegate = coordinator
            web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
            var body = ""
            for _ in 0..<150 {
                body = (try? await web.evaluateJavaScript("document.body.innerText") as? String) ?? ""
                if failure != nil || body.contains(expected) { break }
                try await Task.sleep(for: .milliseconds(100))
            }
            XCTAssertNil(failure)
            XCTAssertTrue(body.contains(expected), body)
            for (language, label, source) in [("en-GB", "Find next", "On device · Read-only"),
                                              ("zh-Hant-HK", "尋找下一個", "本機預覽 · 唯讀"),
                                              ("zh-Hans", "查找下一个", "本机预览 · 只读")] {
                let controls = try await web.callAsyncJavaScript("""
                    const name = document.getElementById("filename").textContent;
                    AegisFiles.setLocale(language);
                    return [document.querySelector("#find button").textContent,
                            document.getElementById("filename").textContent === name ? "same" : "changed",
                            document.getElementById("read-only").textContent,
                            document.getElementById("page").innerText];
                    """, arguments: ["language": language], in: nil, contentWorld: .page) as? [String]
                XCTAssertEqual(controls?.first, label)
                XCTAssertEqual(controls?[1], "same")
                XCTAssertEqual(controls?[2], source)
                XCTAssertTrue(controls?.last?.contains(expected) == true)
            }
            if ext == "docx" {
                let value = try await web.evaluateJavaScript("document.querySelector('td')?.textContent || ''") as? String
                XCTAssertEqual(value, expected)
            } else {
                let selected = try await web.evaluateJavaScript("""
                    const sheet = document.getElementById('sheet');
                    sheet.selectedIndex = 1;
                    sheet.dispatchEvent(new Event('change'));
                    document.getElementById('page').innerText;
                    """) as? String
                XCTAssertTrue(selected?.contains("上期明细") == true)
            }
        }
    }

    func testPDFNoteImportChecksActualSizeAndRejectsSymlinks() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let url = root.appendingPathComponent("example.PDF")
        let bytes = Data("PDF".utf8)
        try bytes.write(to: url)
        XCTAssertEqual(try FilePreviewItem(url).readPDFForNotes(), bytes)
        let link = root.appendingPathComponent("alias.pdf")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: url)
        XCTAssertThrowsError(try FilePreviewItem(link).readPDFForNotes())
        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: 20_000_001)
        try handle.close()
        XCTAssertThrowsError(try FilePreviewItem(url).readPDFForNotes())
    }

    func test已下载的RTF仍能使用系统预览() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".rtf")
        try Data(#"{\rtf1\ansi Aegis reader}"#.utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let item = FilePreviewItem(url)
        XCTAssertTrue(FilePreviewView(item: item, fromDownloads: true).usesSystemPreview)
        XCTAssertFalse(FilePreviewView(item: item).usesSystemPreview)
    }

    func test拒绝超限文件且不写入共享副本() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let input = root.appendingPathComponent("large.txt")
        try Data().write(to: input)
        let output = try FileHandle(forWritingTo: input)
        try output.truncate(atOffset: UInt64(FilePreviewItem.maximumBytes + 1))
        try output.close()
        let inbox = try FilePreviewInbox(root: root)
        XCTAssertThrowsError(try inbox.store(input, name: input.lastPathComponent))
        XCTAssertNil(try inbox.consume())
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path), ["large.txt"])
    }

    func test分享文件仅领取一次及过期处理() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let input = root.appendingPathComponent("表格.csv")
        let bytes = Data("城市,数量\n上海,42".utf8)
        try bytes.write(to: input)
        let inbox = try FilePreviewInbox(root: root)
        let now = Date()
        try inbox.store(input, name: input.lastPathComponent, now: now)
        var preview = try inbox.consume(now: now)
        let selected = try XCTUnwrap(preview?.url)
        XCTAssertEqual(try Data(contentsOf: selected), bytes)
        XCTAssertNil(try inbox.consume(now: now))
        preview = nil
        XCTAssertFalse(FileManager.default.fileExists(atPath: selected.path))
        try inbox.store(input, name: input.lastPathComponent, now: now)
        XCTAssertNil(try inbox.consume(now: now.addingTimeInterval(61)))
        XCTAssertThrowsError(try inbox.store(input, name: "../表格.csv"))
    }
}
