import UIKit
import XCTest

@MainActor final class FilePreviewUITests: XCTestCase {
    func testOpenExternalTextFile() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("预览验收-\(UUID().uuidString).txt")
        try Data("外部文件已在浏览器内打开".utf8).write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        app.open(url)
        let content = app.webViews.staticTexts["外部文件已在浏览器内打开"].firstMatch
        XCTAssertTrue(content.waitForExistence(timeout: 12), app.debugDescription)
        XCTAssertTrue(app.buttons["用其他应用打开"].exists)
    }

    func testPDFPreviewCanAnnotateSecondPageWithoutSharing() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("reading-\(UUID().uuidString).pdf")
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 300, height: 420))
        try renderer.writePDF(to: url) { context in
            for number in 1...2 {
                context.beginPage()
                ("Local excerpt \(number)" as NSString).draw(at: CGPoint(x: 18, y: 30), withAttributes: nil)
            }
        }
        defer { try? FileManager.default.removeItem(at: url) }
        app.open(url)
        let notes = app.buttons["preview-pdf-reading"]
        XCTAssertTrue(notes.waitForExistence(timeout: 12))
        notes.tap()
        let page = app.textFields["pdf-page-number"]
        XCTAssertTrue(page.waitForExistence(timeout: 5))
        page.tap()
        page.typeText(XCUIKeyboardKey.delete.rawValue + "2")
        app.buttons["reading-extract-pdf"].tap()
        let original = app.staticTexts["reading-original"]
        XCTAssertTrue(original.waitForExistence(timeout: 8))
        XCTAssertTrue(original.label.contains("Local excerpt 2"))
        XCTAssertFalse(app.buttons["reading-translate"].exists)
        XCTAssertFalse(app.staticTexts["reading-translation-notice"].exists)
        app.buttons["批注与归档"].firstMatch.tap()
        let note = app.textFields["reading-note"].exists ? app.textFields["reading-note"] : app.textViews["reading-note"]
        note.tap()
        note.typeText("PDF note")
        if app.keyboards.firstMatch.exists { app.buttons["reading-dismiss-keyboard"].tap() }
        let save = app.buttons["reading-save"]
        if !save.isHittable { app.swipeUp() }
        save.tap()
        XCTAssertTrue(app.staticTexts["阅读资料已保存。"].waitForExistence(timeout: 5))
        let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        image.name = "PDF 第二页批注已保存"
        image.lifetime = .keepAlways
        add(image)
    }

    func testOpenSystemDocumentPicker() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        let more = app.buttons["browser-more"]
        XCTAssertTrue(more.waitForExistence(timeout: 12))
        more.tap()
        let open = app.buttons["open-local-file"]
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        open.tap()
        let picker = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Browse", "Recents", "Cancel", "浏览", "最近项目", "取消"])).firstMatch
        XCTAssertTrue(picker.waitForExistence(timeout: 10), app.debugDescription)
        let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        image.name = "打开文件系统选择器"
        image.lifetime = .keepAlways
        add(image)
    }
}
