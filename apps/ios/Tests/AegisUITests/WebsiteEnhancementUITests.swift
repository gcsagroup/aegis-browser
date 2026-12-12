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
      let system = app.buttons["system-app-settings"]
      XCTAssertTrue(general.waitForExistence(timeout: 5))
      XCTAssertTrue(system.exists)
      if large {
        XCTAssertLessThanOrEqual(general.frame.maxY, system.frame.minY + 1)
      } else {
        XCTAssertEqual(general.frame.midY, system.frame.midY, accuracy: 3)
        XCTAssertLessThanOrEqual(general.frame.maxX, system.frame.minX + 1)
        let access = app.buttons["access-test-node-options"]
        let diagnostics = app.buttons["access-diagnostics-settings"]
        if access.isHittable && diagnostics.isHittable {
          XCTAssertEqual(access.frame.midY, diagnostics.frame.midY, accuracy: 3)
        }
      }
      capture(large ? "全局设置-辅助字号" : "全局设置-横排")
      general.tap()
      XCTAssertTrue(app.descendants(matching: .any)["search-engine-picker"].waitForExistence(timeout: 5))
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
    for (identifier, title) in links {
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
    let presets = app.buttons["site-environment-presets"]
    let advanced = app.buttons["site-environment-advanced"]
    XCTAssertTrue(presets.isHittable && advanced.isHittable)
    XCTAssertEqual(presets.frame.midY, advanced.frame.midY, accuracy: 3)
    XCTAssertLessThanOrEqual(presets.frame.maxX, advanced.frame.minX + 1)
    capture("盾牌单行城市选择框")
    city.tap()
    let paris = app.buttons["巴黎"]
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
    XCTAssertTrue(app.staticTexts["site-privacy-status"].waitForExistence(timeout: 5))
    XCTAssertFalse(city.exists)
    capture("私密网站的隐私设置")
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
    app.buttons["巴黎"].tap()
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
      app.descendants(matching: .any).matching(identifier: "site-environment-summary").firstMatch.label
    }

    enterSite()
    app.buttons["site-environment"].tap()
    app.buttons["巴黎"].tap()
    XCTAssertTrue(summary().contains("Europe/Paris"))
    app.buttons["site-environment-advanced"].tap()
    XCTAssertTrue(app.textFields["env-language"].waitForExistence(timeout: 4))
    XCTAssertEqual(app.textFields["env-zone"].value as? String, "Europe/Paris")
    XCTAssertEqual(app.textFields["env-latitude"].value as? String, "48.857")
    capture("高级设置显示巴黎的四项值")
    app.buttons["site-environment-advanced"].tap()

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
    XCTAssertTrue(app.buttons["Paris QA 2"].waitForExistence(timeout: 4))
    app.buttons["Paris QA 2"].tap()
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
    XCTAssertFalse(app.buttons["Paris QA 2"].exists)
    app.buttons["跟随设备"].tap()
    XCTAssertTrue(summary().contains("设备时区"))
  }

  func testWebsiteSettingSurvivesRestartAndPrivateProfileIsEmpty() {
    var app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-details"].tap()
    tapVisible(app.switches["site-copy"], app, at: CGVector(dx: 0.94, dy: 0.5))
    XCTAssertEqual(app.switches["site-copy"].value as? String, "1")
    XCTAssertTrue(app.staticTexts["site-rule-result"].waitForExistence(timeout: 5))
    capture("网站设置已保存")
    app.terminate()
    app = launch(reset: false)
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-details"].tap()
    reveal(app.switches["site-copy"], in: app)
    XCTAssertEqual(app.switches["site-copy"].value as? String, "1")
    app.buttons["website-done"].tap()
    open("profile-menu", app)
    app.buttons["私密"].tap()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-details"].tap()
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
    let env = ProcessInfo.processInfo.environment
    guard let origin = env["AEGIS_S1_FIXTURE_ORIGIN"], let token = env["AEGIS_S1_FIXTURE_C"] else {
      throw XCTSkip("Start the controlled simulator account fixture")
    }
    let app = XCUIApplication()
    app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launchEnvironment["AEGIS_ACCESS_LOCAL_V2RAY_CONFIG"] = ""
    app.launchEnvironment["AEGIS_ACCOUNT_SIM_ORIGIN"] = origin
    app.launchEnvironment["AEGIS_ACCOUNT_SIM_ACTION"] = "bind"
    app.launchEnvironment["AEGIS_ACCOUNT_SIM_ID"] = "C"
    app.launchEnvironment["AEGIS_ACCOUNT_SIM_TOKEN"] = token
    app.launch()
    defer {
      app.terminate()
      app.launchEnvironment.removeValue(forKey: "AEGIS_ACCOUNT_SIM_TOKEN")
      app.launchEnvironment["AEGIS_ACCOUNT_SIM_ACTION"] = "clear"
      app.launch()
      app.terminate()
    }
    openFixturePageProtection(app)
    XCTAssertFalse(app.staticTexts["VLESS · TCP · REALITY · Vision"].exists)
    openLocationServiceFromWebsite(app)
    let style = ByteCountFormatStyle(allowedUnits: .bytes, spellsOutZero: false, locale: Locale(identifier: "zh_CN"))
    for (key, bytes) in [("quota", 10_000), ("remaining", 9_970), ("uploaded", 10), ("downloaded", 20), ("used", 30)] {
      let metric = app.descendants(matching: .any).matching(identifier: "access-usage-" + key).firstMatch
      XCTAssertTrue(metric.waitForExistence(timeout: 10), key)
      XCTAssertEqual(metric.value as? String, style.format(Int64(bytes)), key)
    }
    capture("受控账户C额度显示")
  }

  private func openLocationServiceFromWebsite(_ app: XCUIApplication) {
    XCTAssertFalse(app.buttons["access-usage-link"].exists)
    app.buttons["website-done"].tap()
    app.buttons["browser-more"].tap()
    tapMenuItem(labels: ["设置"], in: app)
    tapVisible(app.buttons["access-usage-link"], app)
  }

  private func openFixturePageProtection(_ app: XCUIApplication) {
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-details"].tap()
  }

  func testLocalPagesKeepLocationProtectionOffInBothProfiles() {
    let app = launch()
    navigate(app, "http://127.0.0.1:8768/enhancements/page")
    XCTAssertTrue(app.webViews.staticTexts["网站增强验收文章"].firstMatch.waitForExistence(timeout: 12))
    app.buttons["page-protection"].tap()
    app.buttons["site-details"].tap()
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
    app.buttons["site-details"].tap()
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
    app.buttons["site-details"].tap()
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
    app.buttons["site-details"].tap()
    tapVisible(app.buttons["site-new-script"], app)
    let source = app.textViews["user-script-source"]
    XCTAssertTrue(source.waitForExistence(timeout: 5))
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
    app.buttons["site-details"].tap()
    tapVisible(app.buttons["此网站的全部设置"], app)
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
    app.buttons["site-details"].tap()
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
    app.buttons["page-protection"].tap(); app.buttons["site-details"].tap()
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
    app.buttons["page-protection"].tap(); app.buttons["site-details"].tap()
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
    app.buttons["page-protection"].tap(); app.buttons["site-details"].tap()
    tapVisible(app.buttons["site-read-markdown"], app)
    let assistant = app.buttons["markdown-assistant"]
    XCTAssertTrue(assistant.waitForExistence(timeout: 10)); assistant.tap()
    let send = app.buttons["确认范围并发送"]
    XCTAssertTrue(send.waitForExistence(timeout: 5)); tapVisible(send, app)
    XCTAssertTrue(app.alerts["发送所选文档内容？"].waitForExistence(timeout: 5))
    XCUIDevice.shared.press(.home); app.activate()
    XCTAssertFalse(app.alerts["发送所选文档内容？"].exists)
    tapVisible(send, app)
    XCTAssertTrue(app.alerts["发送所选文档内容？"].waitForExistence(timeout: 5))
    app.alerts.buttons["取消"].tap()
  }
}
