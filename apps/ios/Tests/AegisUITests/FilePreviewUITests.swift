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
