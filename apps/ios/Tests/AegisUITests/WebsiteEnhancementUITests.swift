import CoreLocation
import UIKit
import XCTest

@MainActor
final class WebsiteEnhancementUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }
  private func launch(reset: Bool = true, accountOrigin: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments =
      ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
      + (reset ? ["--ui-testing-enhancements-reset"] : ["--ui-testing-preferences-keep"])
    if let accountOrigin { app.launchEnvironment["AEGIS_ACCOUNT_SIM_ORIGIN"] = accountOrigin }
    app.launch()
    return app
  }
  private func navigate(_ app: XCUIApplication, _ url: String) {
    let field = app.textFields["address-field"]
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap()
    field.typeText(
      String(
        repeating: XCUIKeyboardKey.delete.rawValue, count: (field.value as? String)?.count ?? 0))
    field.typeText(url + "\n")
  }
  private func open(_ name: String, _ app: XCUIApplication) {
    if !app.buttons[name].isHittable { app.buttons["browser-more"].tap() }
    XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 5))
    app.buttons[name].tap()
  }
  private func reveal(_ button: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<6 {
      if button.exists {
        let frame = button.frame
        // A restored form can expose an unrealized/offscreen cell with invalid
        // geometry. Scroll it into the viewport before asking AX for a hit point.
        if !frame.isEmpty, !frame.isInfinite, !frame.isNull,
           app.frame.contains(CGPoint(x: frame.midX, y: frame.midY)), button.isHittable { break }
      }
      // 编辑器内的 TextEditor 会吞掉居中的滑动；沿当前最上层表单边缘滚动。
      let scroll = app.collectionViews.allElementsBoundByIndex.last
        ?? app.scrollViews.allElementsBoundByIndex.last ?? app
      // 导航动画可能已经移除刚才枚举的表单。快照失效时，使用窗口范围完成当前滚动。
      let viewport = (try? scroll.snapshot())?.frame ?? app.frame
      var bounds = viewport.intersection(app.frame)
      if app.keyboards.firstMatch.exists {
        bounds.size.height = max(0, min(bounds.maxY, app.keyboards.firstMatch.frame.minY) - bounds.minY)
      }
      guard bounds.width > 16, bounds.height > 44 else { break }
      let origin = app.coordinate(withNormalizedOffset: .zero)
      let start = origin.withOffset(CGVector(dx: bounds.minX + 8 - app.frame.minX,
        dy: bounds.minY + bounds.height * 0.75 - app.frame.minY))
      let end = origin.withOffset(CGVector(dx: bounds.minX + 8 - app.frame.minX,
        dy: bounds.minY + bounds.height * 0.25 - app.frame.minY))
      start.press(forDuration: 0.05, thenDragTo: end)
    }
    XCTAssertTrue(button.waitForExistence(timeout: 5))
    XCTAssertTrue(button.isHittable)
  }
  private func tapVisible(_ button: XCUIElement, _ app: XCUIApplication, at point: CGVector? = nil) {
    reveal(button, in: app)
    if let point { button.coordinate(withNormalizedOffset: point).tap() } else { button.tap() }
  }
  private func capture(_ name: String) {
    let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    a.name = name
    a.lifetime = .keepAlways
    add(a)
  }

  func testSettingsColumnsAdaptToTextSize() {
    for large in [false, true] {
      let app = XCUIApplication()
      app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN",
                             "-UIPreferredContentSizeCategoryName", large ? "UICTContentSizeCategoryAccessibilityXXXL" : "UICTContentSizeCategoryL"]
      app.launch()
      open("设置", app)
      let general = app.buttons["general-browser-settings"]
      let privacy = app.buttons["aegis-privacy-settings"]
      XCTAssertTrue(general.waitForExistence(timeout: 5))
      XCTAssertTrue(privacy.exists)
      XCTAssertLessThanOrEqual(general.frame.maxY, privacy.frame.minY + 1)
      XCTAssertGreaterThanOrEqual(general.frame.height, 44)
      XCTAssertFalse(app.buttons["system-app-settings"].exists)
      capture(large ? "全局设置-辅助字号" : "全局设置-目录")
      let expand = app.buttons["expand-general-browser-settings"]
      XCTAssertTrue(expand.isHittable)
      expand.tap()
      let language = app.buttons["tree-language-settings-link"]
      XCTAssertTrue(language.waitForExistence(timeout: 5))
      XCTAssertGreaterThanOrEqual(language.frame.minY, general.frame.maxY - 1)
      XCTAssertGreaterThanOrEqual(language.frame.height, 44)
      capture(large ? "全局设置-辅助字号展开" : "全局设置-目录展开")
      expand.tap()
      XCTAssertTrue(language.waitForNonExistence(timeout: 5))
      general.tap()
      XCTAssertTrue(app.descendants(matching: .any)["search-engine-picker"].waitForExistence(timeout: 5))
      reveal(app.buttons["system-app-settings"], in: app)
      app.terminate()
    }
  }

  func testPairedSettingsLinksOpenTheirOwnDestinations() {
    let app = launch()
    open("设置", app)
    let links = [
      ("domestic-acceleration-link", "网站加速"), ("access-usage-link", "流量管理"),
      ("access-test-node-options", "Access 连接设置"), ("access-diagnostics-settings", "日志诊断"),
      ("site-location-privacy-link", "隐藏地理位置"), ("website-settings", "网站设置与权限"),
    ]
    tapVisible(app.buttons["network-settings"], app)
    for (identifier, title) in links {
      if identifier == "site-location-privacy-link" {
        if !app.textFields["settings-search"].isHittable { app.navigationBars.buttons.firstMatch.tap() }
        tapVisible(app.buttons["aegis-privacy-settings"], app)
      }
      let link = app.buttons[identifier]
      if identifier == "access-test-node-options", !link.exists { continue }
      tapVisible(link, app)
      let destination = app.navigationBars[title]
      guard destination.waitForExistence(timeout: 5) else {
        XCTFail("点按 " + identifier + " 应进入" + title + "，实际导航栏为" + app.navigationBars.firstMatch.identifier)
        return
      }
      destination.buttons.firstMatch.tap()
    }
  }

  func testCityPickerInNormalAndPrivateTabs() {
    let app = launch()
    let url = "http://127.0.0.1:8768/article"
    func openSite() {
      navigate(app, url)
      XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 12))
      open("page-protection", app)
    }
    openSite()
    let city = app.buttons["site-environment"]
    XCTAssertTrue(city.waitForExistence(timeout: 5))
    XCTAssertFalse(app.textFields["env-city"].exists)
    let language = app.buttons["site-language"]
    let fingerprint = app.buttons["site-fingerprint"]
    XCTAssertTrue(language.isHittable && fingerprint.isHittable)
    XCTAssertEqual(city.frame.midY, language.frame.midY, accuracy: 3)
    XCTAssertEqual(language.frame.midY, fingerprint.frame.midY, accuracy: 3)
    XCTAssertLessThanOrEqual(city.frame.maxX, language.frame.minX + 1)
    XCTAssertLessThanOrEqual(language.frame.maxX, fingerprint.frame.minX + 1)
    let actions = ["site-protection-details", "site-privacy", "site-proxy", "site-enhancements",
                   "site-assistant", "site-userjs", "site-details"]
    for key in actions {
      let link = app.buttons[key]
      XCTAssertTrue(link.isHittable, key)
      XCTAssertGreaterThanOrEqual(link.frame.width, 44)
    }
    XCTAssertEqual(app.staticTexts.matching(identifier: "site-host").count, 1)
    let assistant = app.buttons["site-assistant"]
    let scripts = app.buttons["site-userjs"]
    XCTAssertEqual(assistant.frame.midY, scripts.frame.midY, accuracy: 3)
    XCTAssertLessThanOrEqual(assistant.frame.maxX, scripts.frame.minX + 1)
    XCTAssertLessThan(app.buttons["site-enhancements"].frame.midY, assistant.frame.minY)
    XCTAssertEqual(scripts.frame.midY, app.buttons["site-details"].frame.midY, accuracy: 3)
    XCTAssertEqual(scripts.label, "用户脚本")
    XCTAssertLessThan(city.frame.maxY, assistant.frame.midY)
    XCTAssertLessThan(app.buttons["site-privacy"].frame.midY, city.frame.minY)
    let panel = app.otherElements["site-panel"]
    XCTAssertLessThan(panel.frame.height, app.frame.height * 0.42)
    XCTAssertTrue(app.textFields["address-field"].isHittable)
    if UIDevice.current.userInterfaceIdiom == .phone {
      XCTAssertLessThan(panel.frame.maxY, app.textFields["address-field"].frame.minY)
    }
    capture("盾牌首页跟随设备")
    city.tap()
    let paris = app.buttons["巴黎 · fr-FR"]
    XCTAssertTrue(paris.waitForExistence(timeout: 5))
    capture("本站原生城市选项")
    paris.tap()
    XCTAssertTrue(city.label.contains("巴黎") || (city.value as? String)?.contains("巴黎") == true)
    capture("普通网站选择巴黎")
    city.tap()
    app.buttons["跟随设备"].tap()
    app.buttons["website-done"].tap()
    open("profile-menu", app)
    app.buttons["私密"].tap()
    openSite()
    XCTAssertTrue(app.buttons["site-privacy"].waitForExistence(timeout: 5))
    XCTAssertFalse(city.exists)
    capture("私密网站的隐私设置")
    app.buttons["site-protection-details"].tap()
    XCTAssertTrue(app.staticTexts["site-privacy-status"].waitForExistence(timeout: 5))
    app.buttons["website-done"].tap()
    open("page-protection", app)
    scripts.tap()
    XCTAssertTrue(app.staticTexts["本次私密会话的规则和脚本只留在内存，关闭全部私密标签后清除。普通脚本不会自动在此运行。"].waitForExistence(timeout: 5))
    app.navigationBars["网站增强与脚本"].buttons.firstMatch.tap()
    open("page-protection", app)
    assistant.tap()
    XCTAssertTrue(app.staticTexts["private-assistant-notice"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["confirm-model-send"].exists)
    capture("私密盾牌直达 AI 助手")
  }

  func testSitePanelAIEditorTargetsOnlyCurrentSite() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/article")
    XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 12))
    open("page-protection", app)
    app.buttons["site-enhancements"].tap()
    tapVisible(app.buttons["site-ai-script"], app)
    let field = app.descendants(matching: .any)["user-script-goal"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["http://127.0.0.1:8768"].exists)
    XCTAssertFalse(app.alerts["确认发送给模型服务？"].exists)
    capture("本站直达 AI 脚本草稿")
  }

  func testSitePanelShortcuts() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/article")
    XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 12))
    open("page-protection", app)
    app.buttons["site-userjs"].tap()
    XCTAssertTrue(app.buttons["导入 .user.js 文件"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.textViews["user-script-source"].exists)
    capture("盾牌直达 UserJS 管理")
    app.navigationBars["网站增强与脚本"].buttons.firstMatch.tap()
    open("page-protection", app)
    app.buttons["site-assistant"].tap()
    XCTAssertTrue(app.descendants(matching: .any)["assistant-goal"].firstMatch.waitForExistence(timeout: 8))
    XCTAssertFalse(app.staticTexts["准备中"].exists)
    XCTAssertTrue(app.buttons["assistant-history"].exists)
    XCTAssertTrue(app.buttons["read-pages"].exists)
    XCTAssertFalse(app.buttons["confirm-model-send"].exists)
    XCTAssertFalse(app.staticTexts["assistant-output"].exists)
    capture("盾牌直达 AI 助手")
  }

  func testSitePanelDestinationsAndReloadConfirmation() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/article?utm_source=demo")
    XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 12))
    open("page-protection", app)
    let city = app.buttons["site-environment"]
    XCTAssertTrue(city.waitForExistence(timeout: 5))
    city.tap()
    app.buttons["洛杉矶 · en-US"].tap()
    XCTAssertTrue((city.value as? String)?.contains("en-US · America/Los_Angeles") == true)
    let zone = app.buttons["site-time-zone"]
    let location = app.buttons["site-location-source"]
    XCTAssertTrue(zone.isHittable && location.isHittable && app.buttons["site-user-agent"].isHittable)
    XCTAssertEqual(zone.value as? String, "America/Los_Angeles")
    XCTAssertEqual(location.value as? String, "指定坐标")
    capture("盾牌首页洛杉矶")
    location.tap()
    XCTAssertTrue(app.textFields["env-latitude"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.textFields["env-longitude"].exists)
    app.navigationBars["高级选项"].buttons["取消"].tap()
    XCTAssertTrue(zone.waitForExistence(timeout: 5))
    zone.tap()
    XCTAssertTrue(app.textFields["env-zone"].waitForExistence(timeout: 5))
    XCTAssertEqual(app.textFields["env-zone"].value as? String, "America/Los_Angeles")
    app.navigationBars["高级选项"].buttons["取消"].tap()
    let reload = app.buttons["site-environment-reload"]
    reload.tap()
    XCTAssertTrue(app.alerts["重新载入当前页面？"].waitForExistence(timeout: 3))
    app.alerts.buttons["取消"].tap()
    XCTAssertTrue(reload.exists)
    reload.tap()
    app.alerts.buttons["重新载入"].tap()
    XCTAssertTrue(reload.waitForNonExistence(timeout: 5))
    capture("盾牌洛杉矶生效")
    for (key, name) in [("site-protection-details", "保护明细"), ("site-proxy", "本站代理"),
                        ("site-enhancements", "网站增强"), ("site-details", "网站设置")] {
      app.buttons[key].tap()
      if ["site-proxy", "site-enhancements"].contains(key) {
        XCTAssertTrue(app.buttons[key].isSelected)
        XCTAssertTrue(app.buttons["site-userjs"].isHittable)
        capture("盾牌横排" + name)
        app.buttons[key + "-more"].tap()
      }
      XCTAssertTrue(app.navigationBars[name].waitForExistence(timeout: 4), key)
      XCTAssertFalse(app.buttons["site-privacy"].exists)
      if key == "site-details" {
        XCTAssertTrue(app.buttons["site-environment-presets"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["site-environment-advanced"].isHittable)
        capture("本站设置复用原页面")
      }
      app.buttons["website-done"].tap()
      open("page-protection", app)
      XCTAssertTrue(city.waitForExistence(timeout: 4))
    }
  }

  func testSiteAgentFromShieldAndRestore() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/site-agent")
    let marker = "AegisQA/2"
    let original = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Mozilla/'")).firstMatch
    XCTAssertTrue(original.waitForExistence(timeout: 12))
    for custom in [true, false] {
      open("page-protection", app)
      let agent = app.buttons["site-user-agent"]
      XCTAssertTrue(agent.waitForExistence(timeout: 6))
      XCTAssertTrue(agent.isHittable)
      capture(custom ? "自定义前的隐私面板" : "自定义后的隐私面板")
      agent.tap()
      if custom {
        let field = app.descendants(matching: .any)["site-user-agent-input"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(marker)
        app.buttons["保存"].firstMatch.tap()
      } else {
        app.buttons["跟随默认设置"].firstMatch.tap()
      }
      let reload = app.buttons["site-environment-reload"]
      XCTAssertTrue(reload.waitForExistence(timeout: 6))
      reload.tap()
      app.alerts.buttons["重新载入"].tap()
      XCTAssertTrue(reload.waitForNonExistence(timeout: 5))
      app.buttons["website-done"].tap()
      let expected = custom ? app.webViews.staticTexts[marker].firstMatch : original
      XCTAssertTrue(expected.waitForExistence(timeout: 10))
    }
  }

  func testWebApplicationConfirmsRestoresLaunchesAndRemoves() {
    var app = launch()
    navigate(app, "http://127.0.0.1:8768/web-application/setup")
    XCTAssertTrue(app.webViews.staticTexts["网页应用示例"].firstMatch.waitForExistence(timeout: 12))
    open("web-applications", app)
    tapVisible(app.buttons["web-application-inspect"], app)
    let save = app.buttons["web-application-save"]
    XCTAssertTrue(save.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["web-application-launch"].exists)
    XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "do-not-save")).firstMatch.exists)
    save.tap()
    XCTAssertTrue(app.buttons["web-application-launch"].waitForExistence(timeout: 5))
    capture("已保存网页应用")
    app.terminate()
    app = launch(reset: false)
    open("web-applications", app)
    tapVisible(app.buttons["web-application-launch"], app)
    XCTAssertTrue(app.webViews.staticTexts["资料速查已启动"].firstMatch.waitForExistence(timeout: 12))
    open("web-applications", app)
    tapVisible(app.buttons["web-application-remove"], app)
    XCTAssertTrue(app.buttons["web-application-launch"].waitForNonExistence(timeout: 5))
  }

  func testEnglishMarkdownAssistantLabelsFixedTranslationTarget() throws {
    let app = XCUIApplication()
    app.launchArguments = ["--ui-testing", "--ui-testing-enhancements-reset",
                           "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/document.md")
    let document = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Markdown 验收'")).firstMatch
    XCTAssertTrue(document.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-enhancements"].tap()
    app.buttons["site-enhancements-more"].tap()
    tapVisible(app.buttons["site-read-markdown"], app)
    let assistant = app.buttons["markdown-assistant"]
    XCTAssertTrue(assistant.waitForExistence(timeout: 10))
    assistant.tap()
    let title = "Document assistant"
    let bar = app.navigationBars[title]
    XCTAssertTrue(bar.waitForExistence(timeout: 5))
    let input = app.textViews["markdown-assistant-input"]
    XCTAssertTrue(input.waitForExistence(timeout: 5))
    XCTAssertLessThanOrEqual(input.frame.height, 240)
    XCTAssertTrue((input.value as? String)?.contains("Markdown 验收") == true)
    let translate = app.buttons["Translate to Chinese"]
    XCTAssertTrue(translate.waitForExistence(timeout: 8))
    XCTAssertTrue(translate.isHittable)
    let confirm = app.buttons["Confirm selection and send"]
    XCTAssertTrue(confirm.isHittable)
    // 按钮仅露出中心时也可能被判为可点击。以弹窗自己的表单边界检查完整底边。
    let forms = app.collectionViews.containing(.any, identifier: input.identifier).allElementsBoundByIndex
    let form = try XCTUnwrap(forms.last ?? app.collectionViews.allElementsBoundByIndex.last)
    let bottom = form.frame.intersection(app.frame).maxY
    XCTAssertLessThanOrEqual(confirm.frame.maxY + 12, bottom)
    XCTAssertFalse(app.buttons["翻译成中文"].exists)
    capture("英文文档助手标明翻译目标")
    input.tap()
    let hide = app.buttons["markdown-assistant-dismiss-keyboard"]
    XCTAssertTrue(hide.waitForExistence(timeout: 5))
    XCTAssertEqual(hide.label, "Hide keyboard")
    let halfWidth = (title as NSString).size(withAttributes: [.font: UIFont.preferredFont(forTextStyle: .headline)]).width / 2
    XCTAssertLessThanOrEqual(hide.frame.maxX + 8, bar.frame.midX - halfWidth)
    XCTAssertGreaterThanOrEqual(bar.buttons["Done"].frame.minX - 8, bar.frame.midX + halfWidth)
    capture("英文文档助手收键图标与标题")
    hide.tap()
    XCTAssertTrue(hide.waitForNonExistence(timeout: 5))
    reveal(translate, in: app)
    translate.tap()
    let selected = app.descendants(matching: .any).matching(
      NSPredicate(format: "value CONTAINS 'Translate the full document into Simplified Chinese'")).firstMatch
    XCTAssertTrue(selected.waitForExistence(timeout: 5))
    XCTAssertFalse(app.alerts.firstMatch.exists)
    XCTAssertLessThanOrEqual(confirm.frame.maxY + 12, bottom)
    capture("英文文档助手待发送任务")
  }

  func testEnglishCaptureEditorUsesTranslatedLabelsAndActions() {
    let app = XCUIApplication()
    app.launchArguments = ["--ui-testing", "--ui-testing-enhancements-reset",
                           "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launch()
    navigate(app, "http://127.0.0.1:8768/ocr-parity")
    XCTAssertTrue(app.webViews.staticTexts["ORDER 6519"].firstMatch.waitForExistence(timeout: 12))
    open("page-actions", app)
    app.buttons["capture-visible-webpage"].tap()
    let crop = app.buttons["webpage-crop"]
    XCTAssertTrue(crop.waitForExistence(timeout: 8))
    XCTAssertEqual(crop.label, "Crop")
    XCTAssertTrue(app.sliders["Zoom preview"].exists)
    crop.tap()
    XCTAssertEqual(crop.label, "Finish cropping")
    XCTAssertTrue(app.staticTexts["Drag to select the area to keep"].waitForExistence(timeout: 5))
    capture("英文截图裁剪与辅助标签")
  }

  func testVisiblePageCaptureMasksAndUndo() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/ocr-parity")
    XCTAssertTrue(app.webViews.staticTexts["ORDER 6519"].firstMatch.waitForExistence(timeout: 12))
    open("page-actions", app)
    app.buttons["capture-visible-webpage"].tap()
    let mask = app.buttons["webpage-mask"]
    XCTAssertTrue(mask.waitForExistence(timeout: 8))
    mask.tap()
    let image = app.descendants(matching: .any)["webpage-image-preview"].firstMatch
    let area = image.frame.intersection(app.frame)
    let origin = app.coordinate(withNormalizedOffset: .zero)
    let first = origin.withOffset(CGVector(dx: area.minX + 24, dy: area.minY + 48))
    let last = origin.withOffset(CGVector(dx: area.midX, dy: area.minY + 120))
    first.press(forDuration: 0.1, thenDragTo: last)
    let undo = app.buttons["webpage-mask-undo"]
    XCTAssertTrue(undo.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["capture-recognize-selection"].isEnabled)
    capture("截图遮盖与撤销")
    undo.tap()
    XCTAssertTrue(undo.waitForNonExistence(timeout: 4))
    mask.tap()
    XCTAssertTrue(app.buttons["capture-recognize-selection"].isEnabled)
  }

  func testRecognitionFromCaptureWithoutLongPress() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/ocr-parity")
    XCTAssertTrue(app.webViews.staticTexts["ORDER 6519"].firstMatch.waitForExistence(timeout: 12))
    open("page-actions", app)
    app.buttons["capture-full-webpage"].tap()
    let recognize = app.buttons["capture-recognize-selection"]
    XCTAssertTrue(recognize.waitForExistence(timeout: 12))
    recognize.tap()
    let text = app.descendants(matching: .any)["webpage-ocr-result"].firstMatch
    XCTAssertTrue(text.waitForExistence(timeout: 15))
    XCTAssertTrue(text.label.contains("6519"), text.label)
    capture("截图本机识字")
  }

  func testQuickChoicesAndBackOrClose() {
    let app = launch()
    let address = app.textFields["address-field"]
    let back = app.buttons["back-or-close"]
    let first = "http://127.0.0.1:8768/article"
    let second = "http://127.0.0.1:8768/site-language-check"
    navigate(app, first)
    XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 12))
    navigate(app, second)
    XCTAssertTrue(app.webViews.staticTexts["本站语言读数"].firstMatch.waitForExistence(timeout: 12))
    open("page-protection", app)
    let fingerprint = app.buttons["site-fingerprint"]
    for option in ["本站固定", "每次启动随机", "本站关闭", "跟随全局"] {
      fingerprint.tap()
      if option == "本站固定" { capture("指纹四档") }
      app.buttons[option].tap()
      XCTAssertEqual(fingerprint.value as? String, option)
    }
    app.buttons["site-environment"].tap()
    app.buttons["伦敦 · en-GB"].tap()
    XCTAssertEqual(app.buttons["site-language"].value as? String, "en-GB")
    XCTAssertEqual(fingerprint.value as? String, "本站关闭")
    app.buttons["site-language"].tap()
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "en-US")).firstMatch.tap()
    XCTAssertTrue((app.buttons["site-environment"].value as? String)?.contains("en-US · Europe/London") == true)
    app.buttons["site-enhancements"].tap()
    app.buttons["site-copy-quick"].tap()
    XCTAssertTrue(app.buttons["site-copy-quick"].isSelected)
    app.buttons["site-menu-quick"].tap()
    XCTAssertTrue(app.buttons["site-menu-quick"].isSelected)
    capture("增强横排快捷开关")
    back.tap()
    XCTAssertTrue(app.buttons["site-privacy"].waitForNonExistence(timeout: 3))
    XCTAssertEqual(address.value as? String, second)
    XCTAssertEqual(back.label, "后退")
    back.tap()
    XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 10))
    XCTAssertEqual(address.value as? String, first)
    XCTAssertEqual(back.label, "关闭当前标签")
    capture("到达首个网页")
    back.tap()
    let undo = app.buttons["undo-closed-tab"]
    XCTAssertTrue(undo.waitForExistence(timeout: 3))
    XCTAssertEqual(address.value as? String, "aegis://start")
    XCTAssertFalse(back.isEnabled)
    capture("关闭后可撤销")
    undo.tap()
    XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 10))
    XCTAssertEqual(address.value as? String, first)
    XCTAssertEqual(app.buttons["tabs-button"].value as? String, "标签 1")
  }

  func testRegionalLanguageOnPageAndAfterRestart() {
    var app = launch()
    let url = "http://127.0.0.1:8768/site-language-check"
    func verify(_ language: String, _ zone: String) {
      for line in ["navigator.language " + language, "navigator.languages " + language,
                   "Accept-Language " + language, "时区 " + zone] {
        XCTAssertTrue(app.webViews.staticTexts[line].firstMatch.waitForExistence(timeout: 8), line)
      }
    }
    navigate(app, url)
    XCTAssertTrue(app.webViews.staticTexts["本站语言读数"].firstMatch.waitForExistence(timeout: 12))
    for (name, code, zone) in [("洛杉矶", "en-US", "America/Los_Angeles"), ("伦敦", "en-GB", "Europe/London")] {
      open("page-protection", app)
      let city = app.buttons["site-environment"]
      city.tap()
      app.buttons[name + " · " + code].tap()
      XCTAssertTrue((city.value as? String)?.contains(code + " · " + zone) == true)
      app.buttons["site-environment-reload"].tap()
      app.alerts.buttons["重新载入"].tap()
      XCTAssertTrue(app.buttons["site-environment-reload"].waitForNonExistence(timeout: 5))
      capture(name + "地区语言卡片")
      app.buttons["website-done"].tap()
      verify(code, zone)
      capture(name + "网页和请求头")
    }
    app.terminate()
    app = launch(reset: false)
    navigate(app, url)
    verify("en-GB", "Europe/London")
    capture("重启后伦敦网页和请求头")
    open("page-protection", app)
    app.buttons["site-environment"].tap()
    app.buttons["site-environment-advanced"].tap()
    XCTAssertEqual(app.textFields["env-language"].value as? String, "en-GB")
    app.buttons["env-language-options"].tap()
    let singapore = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "en-SG")).firstMatch
    XCTAssertTrue(singapore.waitForExistence(timeout: 4))
    capture("高级选项语言和地区")
    singapore.tap()
    XCTAssertEqual(app.textFields["env-language"].value as? String, "en-SG")
    XCTAssertEqual(app.textFields["env-zone"].value as? String, "Europe/London")
  }

  func testWebLocationWithConsentUsesTheSelectedCity() {
    let permissions = XCUIApplication()
    permissions.resetAuthorizationStatus(for: .location)
    defer { permissions.resetAuthorizationStatus(for: .location) }
    let device = XCUIDevice.shared
    let previousLocation = device.location
    device.location = XCUILocation(location: CLLocation(latitude: 35.681, longitude: 139.767))
    defer { device.location = previousLocation }

    let app = launch()
    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    navigate(app, "http://localhost:8768/site-location-check")
    XCTAssertTrue(app.webViews.staticTexts["本站定位读数"].firstMatch.waitForExistence(timeout: 10))

    func read(_ expected: String) {
      app.webViews.buttons["读取网页位置"].tap()
      let result = app.webViews.staticTexts[expected].firstMatch
      let allowed = ["使用 App 时允许", "使用App时允许", "使用期间允许", "使用应用时允许", "允许一次", "允许",
                     "Allow While Using App", "Allow Once", "Allow"]
      for _ in 0..<12 {
        if result.waitForExistence(timeout: 1) { return }
        for owner in [system, app] {
          let alert = owner.alerts.firstMatch
          guard alert.exists else { continue }
          let button = alert.buttons.matching(NSPredicate(format: "label IN %@", allowed)).firstMatch
          if button.exists {
            capture("同意本机验收网页使用位置")
            button.tap()
          }
        }
      }
      XCTFail("网页未返回预期坐标：" + expected + "。实际页面：" + app.webViews.firstMatch.debugDescription)
    }

    read("网页坐标 35.681, 139.767")
    capture("跟随系统时网页返回东京测试坐标")
    open("page-protection", app)
    app.buttons["site-environment"].tap()
    app.buttons["巴黎 · fr-FR"].tap()
    app.buttons["site-environment-reload"].tap()
    app.alerts.buttons["重新载入"].tap()
    app.buttons["website-done"].tap()
    read("网页坐标 48.857, 2.352")
    capture("授权后网页返回巴黎预设坐标")
  }

  func testCustomCityPresetLifecycle() {
    var app = launch()
    let url = "http://127.0.0.1:8768/article"
    func enterSite() {
      navigate(app, url)
      XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].firstMatch.waitForExistence(timeout: 12))
      open("page-protection", app)
      XCTAssertTrue(app.buttons["site-environment"].waitForExistence(timeout: 6))
    }
    func rowButton(_ prefix: String) -> XCUIElement {
      app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix)).firstMatch
    }
    func summary() -> String {
      app.buttons["site-environment"].value as? String ?? ""
    }

    enterSite()
    app.buttons["site-environment"].tap()
    app.buttons["巴黎 · fr-FR"].tap()
    XCTAssertTrue(summary().contains("Europe/Paris"))
    app.buttons["site-environment"].tap()
    app.buttons["site-environment-advanced"].tap()
    XCTAssertTrue(app.textFields["env-language"].waitForExistence(timeout: 4))
    XCTAssertEqual(app.textFields["env-language"].value as? String, "fr-FR")
    XCTAssertEqual(app.textFields["env-zone"].value as? String, "Europe/Paris")
    XCTAssertEqual(app.textFields["env-latitude"].value as? String, "48.857")
    capture("高级设置显示巴黎的四项值")
    app.navigationBars.buttons.firstMatch.tap()

    app.buttons["site-environment"].tap()
    app.buttons["site-environment-presets"].tap()
    app.buttons["preset-add"].tap()
    let name = app.textFields["preset-name"]
    name.tap()
    name.typeText("Paris QA")
    tapVisible(app.buttons["preset-save"], app)
    XCTAssertTrue(app.staticTexts["Paris QA"].waitForExistence(timeout: 4))
    rowButton("preset-edit-").tap()
    name.tap()
    name.typeText(" 2")
    tapVisible(app.buttons["preset-save"], app)
    XCTAssertTrue(app.staticTexts["Paris QA 2"].waitForExistence(timeout: 4))
    capture("编辑后的自定义预设")
    app.buttons["应用到本站"].tap()
    XCTAssertTrue(app.buttons["site-environment"].waitForExistence(timeout: 5))
    app.terminate()

    app = launch(reset: false)
    enterSite()
    XCTAssertFalse(app.textFields["env-city"].exists)
    app.buttons["site-environment"].tap()
    XCTAssertTrue(app.buttons["Paris QA 2 · fr-FR"].waitForExistence(timeout: 4))
    app.buttons["Paris QA 2 · fr-FR"].tap()
    app.buttons["site-environment"].tap()
    app.buttons["site-environment-presets"].tap()
    rowButton("preset-delete-").tap()
    app.alerts.buttons["取消"].tap()
    XCTAssertTrue(app.staticTexts["Paris QA 2"].exists)
    rowButton("preset-delete-").tap()
    capture("删除预设前的确认")
    app.alerts.buttons["删除预设"].tap()
    XCTAssertTrue(app.staticTexts["还没有自定义预设"].waitForExistence(timeout: 4))
    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(summary().contains("Europe/Paris"))
    let picker = app.buttons["site-environment"]
    picker.tap()
    XCTAssertFalse(app.buttons["Paris QA 2 · fr-FR"].exists)
    app.buttons["跟随设备"].tap()
    XCTAssertTrue(summary().contains("设备时区"))
  }

  func testWebsiteSettingSurvivesRestartAndPrivateProfileIsEmpty() {
    var app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    tapVisible(app.switches["site-copy"], app, at: CGVector(dx: 0.94, dy: 0.5))
    XCTAssertEqual(app.switches["site-copy"].value as? String, "1")
    XCTAssertTrue(app.staticTexts["site-rule-result"].waitForExistence(timeout: 5))
    capture("网站设置已保存")
    app.terminate()
    app = launch(reset: false)
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    reveal(app.switches["site-copy"], in: app)
    XCTAssertEqual(app.switches["site-copy"].value as? String, "1")
    app.buttons["website-done"].tap()
    open("profile-menu", app)
    app.buttons["私密"].tap()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    reveal(app.switches["site-copy"], in: app)
    XCTAssertEqual(app.switches["site-copy"].value as? String, "0")
    capture("私密设置没有继承")
  }

  func testConfiguredServiceKeepsNodeDetailsPrivate() throws {
    let env = ProcessInfo.processInfo.environment
    guard let nodeConfig = env["AEGIS_UI_NODE_CONFIG"] else {
      throw XCTSkip("Supply a simulator node fixture path")
    }
    let app = XCUIApplication()
    app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launchEnvironment["AEGIS_ACCESS_LOCAL_V2RAY_CONFIG"] = nodeConfig
    app.launch()
    defer { app.terminate() }
    openFixturePageProtection(app)
    XCTAssertTrue(app.switches["access-site-proxy-toggle"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.descendants(matching: .any)["access-proxy-configured-node"].exists)
    XCTAssertFalse(app.staticTexts["VLESS · TCP · REALITY · Vision"].exists)
    openLocationServiceFromWebsite(app)
    XCTAssertTrue(app.staticTexts["测试服务用量（共享）"].waitForExistence(timeout: 5))
    capture("已配置的共享测试服务")
  }

  func testBoundAccountQuotaIsVisibleWithoutNodeConfiguration() throws {
    // 当前流量页使用构建时绑定的订阅。验收包只指向回环 HTTPS 服务，用户无需配置节点。
    guard ProcessInfo.processInfo.environment["AEGIS_UI_LOCAL_SUBSCRIPTION"] == "1" else {
      throw XCTSkip("需使用绑定本机合成订阅的专用模拟器构建")
    }
    let app = XCUIApplication()
    app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launchEnvironment["AEGIS_ACCESS_LOCAL_V2RAY_CONFIG"] = ""
    app.launch()
    defer { app.terminate() }
    openFixturePageProtection(app)
    XCTAssertFalse(app.staticTexts["VLESS · TCP · REALITY · Vision"].exists)
    openLocationServiceFromWebsite(app)
    XCTAssertTrue(app.staticTexts["连接由账号自动获取，无需手动配置。"].waitForExistence(timeout: 5))
    let style = ByteCountFormatStyle(allowedUnits: .bytes, spellsOutZero: false, locale: Locale(identifier: "zh_CN"))
    for (key, bytes) in [("quota", 10_000), ("remaining", 9_970), ("uploaded", 10), ("downloaded", 20), ("used", 30)] {
      let metric = app.descendants(matching: .any).matching(identifier: "access-usage-" + key).firstMatch
      XCTAssertTrue(metric.waitForExistence(timeout: 10), key)
      XCTAssertEqual(metric.value as? String, style.format(Int64(bytes)), key)
    }
    capture("本机合成订阅的五项流量数据")
  }

  private func openLocationServiceFromWebsite(_ app: XCUIApplication) {
    XCTAssertFalse(app.buttons["access-usage-link"].exists)
    app.buttons["website-done"].tap()
    app.buttons["browser-more"].tap()
    // 菜单顶行可能仅露出一部分，先滚到整行可见再点按。
    tapVisibleBrowserControl(NSPredicate(format: "identifier == %@ OR label == %@", "open-browser-settings", "设置"), in: app)
    XCTAssertTrue(app.buttons["settings-done"].waitForExistence(timeout: 5))
    tapVisible(app.buttons["network-settings"], app)
    tapVisible(app.buttons["access-usage-link"], app)
    XCTAssertTrue(app.navigationBars["流量管理"].waitForExistence(timeout: 5))
  }

  private func openFixturePageProtection(_ app: XCUIApplication) {
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-proxy"].tap(); app.buttons["site-proxy-more"].tap()
  }

  func testLocalPagesKeepLocationProtectionOffInBothProfiles() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-proxy"].tap(); app.buttons["site-proxy-more"].tap()
    let toggle = app.switches["access-site-proxy-toggle"]
    XCTAssertTrue(toggle.waitForExistence(timeout: 5))
    XCTAssertFalse(toggle.isEnabled)
    XCTAssertEqual(toggle.value as? String, "0")
    app.buttons["website-done"].tap()
    app.buttons["browser-more"].tap()
    let modeMenu = app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier == %@ OR label == %@", "profile-menu", "普通")
    ).firstMatch
    XCTAssertTrue(modeMenu.waitForExistence(timeout: 5), app.debugDescription)
    modeMenu.tap()
    app.buttons["私密"].tap()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-proxy"].tap(); app.buttons["site-proxy-more"].tap()
    let privateToggle = app.switches["access-site-proxy-toggle"]
    XCTAssertTrue(privateToggle.waitForExistence(timeout: 5))
    XCTAssertEqual(privateToggle.value as? String, "0")
    XCTAssertFalse(privateToggle.isEnabled)
    capture("普通和私密本机页面的位置保护不可用")
  }
  func testUnavailableAccountDownloadStaysHiddenWhenWebsiteRecoveryChanges() {
    let app = launch(accountOrigin: "http://127.0.0.1:8768")
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-proxy"].tap(); app.buttons["site-proxy-more"].tap()
    tapVisible(app.buttons["连接选项"], app)
    let recovery = app.switches["access-site-auto-recovery-toggle"]
    let download = app.switches["access-account-site-download-toggle"]
    // 当前产品不提供账户下载授权，网站恢复选项不能重新暴露该入口。
    XCTAssertTrue(recovery.waitForExistence(timeout: 5))
    XCTAssertFalse(download.exists)
    XCTAssertEqual(recovery.value as? String, "0")
    recovery.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    XCTAssertEqual(recovery.value as? String, "1")
    XCTAssertFalse(download.exists)
    recovery.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    XCTAssertEqual(recovery.value as? String, "0")
    XCTAssertFalse(download.exists)
  }

  func testScriptDraftTrialEnableAndRecovery() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    tapVisible(app.buttons["site-new-script"], app)
    capture("UserJS 脚本编辑器")
    let source = app.textViews["user-script-source"]
    XCTAssertTrue(source.waitForExistence(timeout: 5))
    XCTAssertEqual(source.label, "脚本源码")
    tapVisible(source, app)
    app.typeKey("a", modifierFlags: .command)
    source.typeText(XCUIKeyboardKey.delete.rawValue)
    source.typeText(
      "// ==UserScript==\n// @name UI acceptance\n// @match http://127.0.0.1:8768/enhancements/*\n// @grant none\n// ==/UserScript==\ndocument.querySelector('h1').textContent='SCRIPT_APPLIED';"
    )
    tapVisible(app.buttons["user-script-trial"], app)
    XCTAssertTrue(app.alerts["在真实页面试运行？"].waitForExistence(timeout: 5))
    app.alerts.buttons["试运行"].tap()
    app.navigationBars["编辑用户脚本"].buttons["完成"].tap()
    app.buttons["website-done"].tap()
    XCTAssertTrue(app.webViews.staticTexts["SCRIPT_APPLIED"].waitForExistence(timeout: 8))
    capture("脚本试运行效果")
    app.buttons["page-protection"].tap()
    app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    tapVisible(app.buttons["网站增强与脚本设置"], app)
    XCTAssertTrue(app.buttons["导入 .user.js 文件"].waitForExistence(timeout: 5))
    capture("UserJS 脚本导入和管理")
    tapVisible(app.buttons["启用"], app)
    app.alerts.buttons["确认启用"].tap()
    tapVisible(app.buttons["恢复操作"], app)
    tapVisible(app.buttons["停用全部脚本并恢复当前页"], app)
    app.alerts.buttons["停用并恢复"].tap()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.buttons["website-done"].tap()
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    XCTAssertFalse(app.webViews.staticTexts["SCRIPT_APPLIED"].exists)
  }
  func testMarkdownPreviewSourceAndLandscape() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/document.md")
    app.buttons["page-protection"].tap()
    app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    tapVisible(app.buttons["site-read-markdown"], app)
    XCTAssertTrue(app.webViews.staticTexts["Markdown 验收"].firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["markdown-actions"].waitForExistence(timeout: 5))
    app.buttons["markdown-actions"].tap()
    app.buttons["查看源码"].tap()
    XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'window.markdownExecuted'")).firstMatch.waitForExistence(timeout: 5))
    app.buttons["markdown-actions"].tap()
    app.buttons["查看源码"].tap()
    capture("Markdown 表格与任务列表")
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(app.buttons["markdown-outline"].waitForExistence(timeout: 5))
    capture("Markdown 横屏")
    XCUIDevice.shared.orientation = .portrait
  }

  func testMarkdownFilePickerCancellationKeepsReaderUsable() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/document.md")
    app.buttons["page-protection"].tap(); app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    tapVisible(app.buttons["site-read-markdown"], app)
    XCTAssertTrue(app.webViews.staticTexts["Markdown 验收"].firstMatch.waitForExistence(timeout: 10))
    app.buttons["markdown-actions"].tap(); app.buttons["打开文件"].tap()
    let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["取消", "Cancel"])).firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 10)); cancel.tap()
    XCTAssertTrue(app.buttons["markdown-actions"].waitForExistence(timeout: 10))
    app.buttons["markdown-actions"].tap()
    let source = app.buttons["查看源码"]
    XCTAssertTrue(source.waitForExistence(timeout: 5))
    XCTAssertTrue(source.isEnabled); source.tap()
    XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'window.markdownExecuted'")).firstMatch.waitForExistence(timeout: 5))
    capture("取消文件选择后仍可查看当前 Markdown 源码")
  }

  func testScriptAndMarkdownConsentMustBeRenewedAfterBackground() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap(); app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    tapVisible(app.buttons["site-new-script"], app)
    let goal = app.textFields["user-script-goal"]
    XCTAssertTrue(goal.waitForExistence(timeout: 5)); goal.tap(); goal.typeText("Synthetic DOM label")
    tapVisible(app.buttons["user-script-generate"], app)
    XCTAssertTrue(app.alerts["确认发送给模型服务？"].waitForExistence(timeout: 5))
    XCUIDevice.shared.press(.home); app.activate()
    XCTAssertFalse(app.alerts["确认发送给模型服务？"].exists)
    tapVisible(app.buttons["user-script-generate"], app)
    XCTAssertTrue(app.alerts["确认发送给模型服务？"].waitForExistence(timeout: 5))
    app.alerts.buttons["取消"].tap()
    app.navigationBars["编辑用户脚本"].buttons["完成"].tap()
    app.buttons["website-done"].tap()
    // The reader accepts raw Markdown, not the HTML article used for script editing.
    navigate(app, "http://127.0.0.1:8768/enhancements/document.md")
    XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Markdown 验收'")).firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap(); app.buttons["site-enhancements"].tap(); app.buttons["site-enhancements-more"].tap()
    tapVisible(app.buttons["site-read-markdown"], app)
    let assistant = app.buttons["markdown-assistant"]
    XCTAssertTrue(assistant.waitForExistence(timeout: 10)); assistant.tap()
    XCTAssertTrue(app.navigationBars["文档助手"].waitForExistence(timeout: 5))
    let send = app.buttons["确认范围并发送"]
    tapVisible(send, app)
    XCTAssertTrue(app.alerts["发送所选文档内容？"].waitForExistence(timeout: 5))
    XCUIDevice.shared.press(.home); app.activate()
    XCTAssertFalse(app.alerts["发送所选文档内容？"].exists)
    tapVisible(send, app)
    XCTAssertTrue(app.alerts["发送所选文档内容？"].waitForExistence(timeout: 5))
    app.alerts.buttons["取消"].tap()
  }
}
