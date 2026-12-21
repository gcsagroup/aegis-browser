import XCTest

@MainActor
final class SettingsLayoutUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    override func tearDownWithError() throws {
        XCUIDevice.shared.orientation = .portrait
    }

    func testAddressBarAndSettingsAgreeWhenLocationProtectionIsUnavailable() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        defer { app.terminate() }
        let field = app.textFields["address-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("http://127.0.0.1:64999/missing\n")
        let icon = app.buttons["address-location-privacy"]
        XCTAssertTrue(icon.waitForExistence(timeout: 15))
        XCTAssertFalse(icon.isSelected)
        XCTAssertFalse(icon.isEnabled)
        XCTAssertEqual(icon.value as? String, "位置保护不可用")

        openSettings(app)
        enterCategory("aegis-privacy-settings", app)
        let entry = app.buttons["site-location-privacy-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let toggle = app.switches["access-site-proxy-toggle"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        XCTAssertEqual(toggle.value as? String, "0")
        XCTAssertFalse(toggle.isEnabled)
        XCTAssertEqual(app.staticTexts["access-site-proxy-connection"].label, "位置保护不可用")
        XCTAssertFalse(app.descendants(matching: .any)["access-usage-page"].exists)
        capture("设置与地址栏-位置保护不可用", app)
    }


    func testLocationPrivacyControlsHideNodeDetailsAndKeepFailedTarget() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        defer { app.terminate() }
        let address = app.textFields["address-field"]
        XCTAssertTrue(address.waitForExistence(timeout: 10))
        address.tap()
        address.typeText("http://127.0.0.1:64999/missing\n")
        let retry = app.buttons["page-load-proxy-retry"]
        let failedHost = app.staticTexts["page-load-failed-host"]
        XCTAssertTrue(failedHost.waitForExistence(timeout: 15))
        XCTAssertFalse(retry.exists)
        XCTAssertTrue(app.buttons["重试"].isHittable)
        XCTAssertEqual(failedHost.label, "本机页面")
        XCTAssertFalse((failedHost.value as? String ?? "").contains("127.0.0.1"))
        capture("加载失败-隐藏地理位置", app)
        app.buttons["page-protection"].tap()
        app.buttons["site-proxy"].tap(); app.buttons["site-proxy-more"].tap()
        let toggle = app.switches["access-site-proxy-toggle"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        XCTAssertEqual(toggle.label, "隐藏地理位置")
        XCTAssertEqual(app.staticTexts["access-site-proxy-host"].label, "本机页面")
        XCTAssertFalse(app.descendants(matching: .any)["access-proxy-configured-node"].exists)
        XCTAssertFalse(app.staticTexts["VLESS · TCP · REALITY · Vision"].exists)
        XCTAssertFalse(app.switches["access-site-auto-recovery-toggle"].exists)
        XCTAssertFalse(app.buttons["access-dev-allow-block-allow"].exists)
        assertInsideWindow(toggle, app)
        capture("当前网站-隐藏地理位置", app)
    }

    func testInternalNodeEditorKeepsTextEntryAvailableAfterCameraUnavailable() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(en)",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["access-test-node-options"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let profile = app.buttons["access-test-profile"]
        XCTAssertTrue(reveal(profile, app))
        profile.tap()
        let saved = app.staticTexts["access-test-node-saved"]
        XCTAssertFalse(saved.exists, "The UI test launch must start with an empty profile")
        let scan = app.buttons["access-test-node-scan"]
        XCTAssertTrue(reveal(scan, app))
        scan.tap()
        let cameraError = app.staticTexts["access-test-node-error"]
        XCTAssertTrue(reveal(cameraError, app))
        XCTAssertEqual(cameraError.label, "Camera scanning is unavailable. You can still enter a node link.")

        let field = app.secureTextFields["access-test-node-link"]
        XCTAssertTrue(reveal(field, app, scrollDown: true))
        field.tap()
        let syntheticLink = "vless://550e8400-e29b-41d4-a716-446655440000@198.51.100.10:443"
            + "?type=tcp&security=reality&flow=xtls-rprx-vision&sni=www.example.com"
            + "&pbk=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8&sid=&spx=%2Fsynthetic"
            + "&support-x25519mlkem768=true#synthetic-node"
        field.typeText(syntheticLink)
        let preview = app.buttons["access-test-node-preview"]
        XCTAssertTrue(reveal(preview, app))
        preview.tap()
        let redacted = app.staticTexts["access-test-node-redacted-preview"]
        XCTAssertTrue(reveal(redacted, app))
        XCTAssertEqual(redacted.label, "3X-UI test node")
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "synthetic-node")).firstMatch.exists)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "198.51.100.10")).firstMatch.exists)
        let apply = app.buttons["access-test-node-apply"]
        XCTAssertTrue(reveal(apply, app))
        XCTAssertTrue(apply.isEnabled)
        let discard = app.buttons["access-test-node-discard"]
        XCTAssertTrue(reveal(discard, app))
        discard.tap()
        XCTAssertFalse(redacted.exists)
        // Removing the draft section can reset this virtualized Form's scroll
        // position, especially with a saved node and accessibility text sizes.
        XCTAssertTrue(reveal(apply, app))
        XCTAssertFalse(apply.isEnabled)

        XCTAssertTrue(reveal(field, app, scrollDown: true))
        field.tap()
        field.typeText(syntheticLink)
        XCTAssertTrue(reveal(preview, app))
        preview.tap()
        XCTAssertTrue(reveal(apply, app))
        apply.tap()
        XCTAssertTrue(reveal(saved, app, scrollDown: true))
        XCTAssertEqual(saved.label, "Node saved.")
        // The saved section includes a URL TextField. Start below-viewport
        // scrolling in the form gutter so text interaction cannot absorb it.
        XCTAssertTrue(reveal(apply, app, dragOffsetX: 0.96))
        XCTAssertFalse(apply.isEnabled)
        let remove = app.buttons["access-test-node-remove"]
        XCTAssertTrue(reveal(remove, app, dragOffsetX: 0.96))
        XCTAssertTrue(remove.isEnabled)
        remove.tap()
        // UIKit may expose both a popup wrapper and its button with this identifier.
        let confirm = app.sheets.buttons.matching(identifier: "access-test-node-confirm-remove").firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "One tap on Remove must present confirmation")
        confirm.tap()
        XCTAssertTrue(confirm.waitForNonExistence(timeout: 5))
        XCTAssertTrue(remove.waitForNonExistence(timeout: 5), "Confirmation must remove the visible saved-node action")
        XCTAssertTrue(saved.waitForNonExistence(timeout: 5))

        let profileBar = app.navigationBars["3X-UI test profile"]
        if profileBar.exists {
            let back = profileBar.buttons.firstMatch
            XCTAssertTrue(back.isHittable)
            back.tap()
        }
        XCTAssertTrue(reveal(profile, app))
        profile.tap()
        let emptyProfile = app.staticTexts["access-test-node-empty"]
        XCTAssertTrue(reveal(emptyProfile, app))
        XCTAssertEqual(emptyProfile.label, "No node saved.")
    }

    func testAccountUsageEntryShowsHonestEmptyStateInChinese() {
        inspectAccountUsage(language: "zh-Hans", largeText: false)
    }

    func testLogDiagnosticsIsListedWithNetworkAcceleration() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)",
                               "-AppleLocale", "zh_CN"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        let diagnostics = app.buttons["access-diagnostics-settings"]
        XCTAssertTrue(reveal(diagnostics, app))
        XCTAssertEqual(diagnostics.label, "日志诊断")
        XCTAssertLessThan(app.buttons["access-usage-link"].frame.midY, diagnostics.frame.midY)
        XCTAssertFalse(app.buttons["site-location-privacy-link"].exists)

        diagnostics.tap()
        XCTAssertTrue(app.navigationBars["日志诊断"].waitForExistence(timeout: 5))
    }

    func testAccountUsageEntryIsReachableInEnglishAtLargestTextSize() {
        inspectAccountUsage(language: "en", largeText: true)
    }

    private func inspectAccountUsage(language: String, largeText: Bool) {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(\(language))",
            "-UIPreferredContentSizeCategoryName", largeText ? "UICTContentSizeCategoryAccessibilityXXXL" : "UICTContentSizeCategoryL"]
        app.launchEnvironment["AEGIS_ACCESS_LOCAL_V2RAY_CONFIG"] = ""
        app.launchEnvironment["AEGIS_ACCOUNT_SIM_ORIGIN"] = "http://127.0.0.1:1"
        app.launchEnvironment["AEGIS_ACCOUNT_SIM_ACTION"] = "clear"
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["access-usage-link"]
        XCTAssertTrue(reveal(entry, app))
        assertInsideWindow(entry, app)
        XCTAssertEqual(entry.label, language == "en" ? "Data usage" : "流量管理")
        if language == "zh-Hans" { capture("设置-网络加速", app) }
        entry.tap()
        let page = app.descendants(matching: .any).matching(identifier: "access-usage-page").firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: 5))
        XCTAssertTrue(app.navigationBars[language == "en" ? "Data usage" : "流量管理"].exists)
        // 当前产品使用订阅用量页；没有配置时显示查询不可用，不能把未知额度当成零。
        XCTAssertFalse(app.descendants(matching: .any)["access-usage-progress"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["access-usage-used"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["access-proxy-configured-node"].exists)
        let emptyState = app.staticTexts[language == "en"
            ? "Allowance query unavailable; this does not mean the balance is zero"
            : "额度查询不可用，不代表余额为零"]
        XCTAssertTrue(emptyState.waitForExistence(timeout: 5))
        XCTAssertTrue(reveal(emptyState, app))
        assertInsideWindow(emptyState, app)
        let refresh = app.buttons["access-usage-refresh"]
        XCTAssertTrue(reveal(refresh, app)); XCTAssertTrue(refresh.isEnabled)
        refresh.tap()
        XCTAssertTrue(emptyState.waitForExistence(timeout: 5))
        XCTAssertFalse(app.descendants(matching: .any)["access-usage-used"].exists)
        capture("账号与用量-\(language)-\(largeText ? "最大字体" : "普通字体")", app)
    }

    #if DEBUG
    func testWebsiteAccelerationBetaIsReadableAtLargestTextSize() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(en)",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        automatic.tap()
        openRegionFromAutomatic(app)
        let automaticRegion = app.buttons["access-region-source-automatic"]
        XCTAssertTrue(reveal(automaticRegion, app))
        XCTAssertEqual(automaticRegion.label, "Detect automatically")
        assertInsideWindow(automaticRegion, app)
        app.buttons["access-region-source-manual"].tap()
        let outside = app.buttons["access-region-outsideMainland"]
        XCTAssertTrue(reveal(outside, app))
        assertInsideWindow(outside, app)
        outside.tap()
        let confirmRegion = app.buttons["access-region-confirm"]
        let cancelRegion = app.buttons["access-region-cancel"]
        assertInsideWindow(confirmRegion, app)
        assertInsideWindow(cancelRegion, app)
        confirmRegion.tap()
        let overseas = app.switches["regional-overseas-enabled"]
        XCTAssertFalse(overseas.exists)
        let mainland = app.switches["regional-mainland-enabled"]
        XCTAssertTrue(reveal(mainland, app))
        assertInsideWindow(mainland, app)
        capture("Automatic routing - Largest Text", app)
    }


    func testWebsiteAccelerationBetaIsHiddenInPrivateSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["AEGIS_ACCESS_LOCAL_V2RAY_CONFIG"] = ""
        app.launch()
        defer { app.terminate() }
        let more = app.buttons["browser-more"]
        XCTAssertTrue(more.waitForExistence(timeout: 10))
        openSettings(app)
        enterCategory("network-settings", app)
        let domestic = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(domestic, app))
        domestic.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        app.navigationBars["网站加速"].buttons.element(boundBy: 0).tap()
        returnToDirectory(app)
        app.buttons["settings-done"].tap()

        more.tap()
        let profiles = app.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", "profile-menu", "普通")).firstMatch
        XCTAssertTrue(profiles.waitForExistence(timeout: 5))
        profiles.tap()
        let privateProfile = app.buttons["私密"]
        XCTAssertTrue(privateProfile.waitForExistence(timeout: 5))
        privateProfile.tap()
        XCTAssertEqual(app.buttons["page-protection"].value as? String, "私密浏览：不记录历史，保存和发送资料前需确认")
        openSettings(app)
        XCTAssertTrue(app.navigationBars["设置"].waitForExistence(timeout: 10))
        enterCategory("network-settings", app)
        XCTAssertFalse(domestic.exists)
        XCTAssertFalse(app.buttons["access-region-link"].exists)
        XCTAssertFalse(app.buttons["website-acceleration-categories"].exists)
        capture("私密浏览-设置隐藏网站加速", app)
    }

    func testWebsiteAccelerationBetaSelectionAndPersistence() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "--ui-testing-geosite-cache",
                               "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        func openAutomatic() {
            let entry = app.buttons["domestic-acceleration-link"]
            XCTAssertTrue(reveal(entry, app))
            entry.tap()
            let automatic = app.buttons["website-acceleration-automatic"]
            XCTAssertTrue(reveal(automatic, app))
            automatic.tap()
        }

        let regionEntry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(regionEntry, app))
        regionEntry.tap()
        app.buttons["access-region-source-manual"].tap()
        let outside = app.buttons["access-region-outsideMainland"]
        XCTAssertTrue(reveal(outside, app))
        outside.tap()
        XCTAssertTrue(outside.isSelected)
        app.buttons["access-region-confirm"].tap()

        openAutomatic()
        openRegionFromAutomatic(app)
        XCTAssertTrue(reveal(outside, app))
        XCTAssertTrue(outside.isSelected)
        app.buttons["access-region-cancel"].tap()
        let full = app.buttons["regional-scope-all"]
        XCTAssertTrue(reveal(full, app))
        XCTAssertTrue(full.isSelected)
        let overseas = app.switches["regional-overseas-enabled"]
        let mainland = app.switches["regional-mainland-enabled"]
        XCTAssertFalse(overseas.exists)
        XCTAssertTrue(mainland.exists)
        XCTAssertEqual(mainland.value as? String, "0")
        turnOnRegionSwitch(mainland)
        let categories = app.buttons["regional-scope-categories"]
        XCTAssertTrue(reveal(categories, app))
        categories.tap()
        XCTAssertTrue(categories.isSelected)

        let douban = app.switches["website-acceleration-category-DOUBAN"]
        XCTAssertFalse(app.switches["overseas-category-AI"].exists)
        XCTAssertTrue(reveal(douban, app))
        XCTAssertEqual(douban.value as? String, "0")
        turnOnRegionSwitch(douban)
        let meituan = app.switches["website-acceleration-category-MEITUAN"]
        XCTAssertTrue(reveal(meituan, app))
        XCTAssertEqual(meituan.value as? String, "0")
        let review = app.buttons["regional-review-choice"]
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        let confirm = app.buttons["regional-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["网站加速"].waitForExistence(timeout: 10))

        app.terminate()
        app.launchArguments.append("--ui-testing-geosite-cache-keep")
        app.launch()
        enterCategory("network-settings", app)
        openAutomatic()
        openRegionFromAutomatic(app)
        XCTAssertTrue(reveal(outside, app))
        XCTAssertTrue(outside.isSelected)
        app.buttons["access-region-cancel"].tap()
        XCTAssertTrue(reveal(douban, app))
        XCTAssertEqual(douban.value as? String, "1")
        XCTAssertTrue(reveal(meituan, app))
        XCTAssertEqual(meituan.value as? String, "0")
        capture("自动模式-重新启动后保留分类", app)
    }


    func testRegionChangeNoticeRequiresApprovedDirectionAndDoesNotRepeat() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "--ui-testing-geosite-cache",
                               "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["AEGIS_UI_TEST_REGION_SEQUENCE"] =
            "outsideMainland,mainland,outsideMainland,outsideMainland"
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        let regionEntry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(regionEntry, app))
        regionEntry.tap()
        let status = app.descendants(matching: .any).matching(identifier: "access-region-status").firstMatch
        let retry = app.buttons["access-region-retry"]
        let notice = app.staticTexts.matching(identifier: "access-region-change-notice")

        func detect(_ expectedRegion: String, expectNotice: Bool = false) {
            let checking = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "label CONTAINS %@", "正在检测"), object: status
            )
            retry.tap()
            XCTAssertEqual(XCTWaiter.wait(for: [checking], timeout: 8), .completed)
            if expectNotice {
                XCTAssertTrue(notice.firstMatch.waitForExistence(timeout: 12))
                XCTAssertEqual(notice.count, 1)
                XCTAssertEqual(notice.firstMatch.label, "网络环境已切换至中国大陆以外，中国大陆网站规则现已适用。")
            }
            let resolved = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "label CONTAINS %@", expectedRegion), object: status
            )
            XCTAssertEqual(XCTWaiter.wait(for: [resolved], timeout: 12), .completed)
        }

        XCTAssertTrue(status.label.contains("尚未检测"))
        detect("中国大陆以外")
        XCTAssertFalse(notice.firstMatch.exists)
        app.buttons["access-region-cancel"].tap()

        let acceleration = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(acceleration, app))
        acceleration.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        automatic.tap()
        let domestic = app.switches["regional-mainland-enabled"]
        XCTAssertTrue(reveal(domestic, app))
        XCTAssertEqual(domestic.value as? String, "0")
        XCTAssertFalse(app.switches["regional-overseas-enabled"].exists)
        turnOnRegionSwitch(domestic)
        let categories = app.buttons["regional-scope-categories"]
        XCTAssertTrue(reveal(categories, app))
        categories.tap()
        let douban = app.switches["website-acceleration-category-DOUBAN"]
        XCTAssertTrue(reveal(douban, app))
        XCTAssertEqual(douban.value as? String, "0")
        turnOnRegionSwitch(douban)
        let meituan = app.switches["website-acceleration-category-MEITUAN"]
        XCTAssertTrue(reveal(meituan, app))
        XCTAssertEqual(meituan.value as? String, "0")
        let review = app.buttons["regional-review-choice"]
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        let confirm = app.buttons["regional-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["网站加速"].waitForExistence(timeout: 10))
        XCTAssertTrue(automatic.isSelected)
        app.navigationBars["网站加速"].buttons.element(boundBy: 0).tap()

        XCTAssertTrue(reveal(regionEntry, app))
        regionEntry.tap()
        detect("中国大陆")
        XCTAssertFalse(notice.firstMatch.waitForExistence(timeout: 1))
        detect("中国大陆以外", expectNotice: true)
        XCTAssertTrue(app.navigationBars["网络环境"].exists)
        XCTAssertTrue(notice.firstMatch.waitForNonExistence(timeout: 8))

        detect("中国大陆以外")
        XCTAssertFalse(notice.firstMatch.waitForExistence(timeout: 1))
    }

    func testWebsiteAccelerationConsentAndRelaunch() throws {
        guard ProcessInfo.processInfo.environment["AEGIS_GEOSITE_METADATA"] != nil else {
            throw XCTSkip("First prepare the GeoSite consent cache with the isolated HTTPS fixture")
        }
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "--ui-testing-geosite-consent-fixture",
                               "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["AEGIS_ACCESS_LOCAL_V2RAY_CONFIG"] = ""
        defer { app.terminate() }

        func open(expectAwaitingConfirmation: Bool) {
            app.launch()
            XCTAssertTrue(app.navigationBars["设置"].waitForExistence(timeout: 10))
            enterCategory("network-settings", app)
            let entry = app.buttons["domestic-acceleration-link"]
            XCTAssertTrue(reveal(entry, app))
            entry.tap()
            let update = app.buttons["geosite-update-now"]
            XCTAssertTrue(reveal(update, app))
            let status = app.staticTexts["geosite-update-status"]
            if expectAwaitingConfirmation {
                XCTAssertTrue(reveal(status, app))
                XCTAssertEqual(status.label, "等待确认")
            } else {
                XCTAssertFalse(status.exists)
            }
            let automatic = app.buttons["website-acceleration-automatic"]
            XCTAssertTrue(reveal(automatic, app))
            automatic.tap()
            openRegionFromAutomatic(app)
            app.buttons["access-region-source-manual"].tap()
            app.buttons["access-region-outsideMainland"].tap()
            let regionConfirm = app.buttons["access-region-confirm"]
            if regionConfirm.isEnabled {
                regionConfirm.tap()
            } else {
                app.buttons["access-region-cancel"].tap()
            }
            let link = app.buttons["website-acceleration-categories"]
            XCTAssertTrue(reveal(link, app))
            link.tap()
            XCTAssertTrue(app.navigationBars["加速分类"].waitForExistence(timeout: 5))
        }

        func control(_ identifier: String) -> XCUIElement {
            app.descendants(matching: .any).matching(identifier: identifier).firstMatch
        }

        open(expectAwaitingConfirmation: true)
        let details = app.buttons["website-acceleration-details-DOUBAN"]
        let candidate = control("website-acceleration-candidate-DOUBAN")
        let approve = app.buttons["website-acceleration-approve-DOUBAN"]
        XCTAssertFalse(candidate.exists)
        XCTAssertFalse(approve.exists)
        XCTAssertTrue(reveal(details, app))
        details.tap()
        XCTAssertTrue(reveal(candidate, app))
        XCTAssertTrue(reveal(app.staticTexts["expanded.example.com"], app))
        XCTAssertTrue(reveal(approve, app))
        approve.tap()
        XCTAssertTrue(approve.waitForNonExistence(timeout: 10))
        XCTAssertFalse(candidate.exists)

        app.terminate()
        open(expectAwaitingConfirmation: false)
        XCTAssertTrue(reveal(details, app))
        details.tap()
        XCTAssertFalse(approve.exists)
        let verifiedDomains = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "expanded.example.com")).firstMatch
        XCTAssertTrue(reveal(verifiedDomains, app))
        capture("加速分类-批准新增范围并重新启动", app)
    }

    func testOverseasSettingsRequiresExplicitConfirmationAndRestoresChoice() throws {
        guard ProcessInfo.processInfo.environment["AEGIS_OVERSEAS_UI_READY"] == "1" else {
            throw XCTSkip("The hosted overseas snapshot fixture must be staged first")
        }
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "--ui-testing-overseas-fixture",
                               "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        automatic.tap()
        openRegionFromAutomatic(app)
        app.buttons["access-region-source-manual"].tap()
        let mainland = app.buttons["access-region-mainland"]
        XCTAssertTrue(reveal(mainland, app))
        mainland.tap()
        app.buttons["access-region-confirm"].tap()
        let overseas = app.switches["regional-overseas-enabled"]
        XCTAssertTrue(overseas.exists)
        XCTAssertFalse(app.switches["regional-mainland-enabled"].exists)
        XCTAssertEqual(overseas.value as? String, "0")
        turnOnRegionSwitch(overseas)
        let review = app.buttons["regional-review-choice"]
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        let confirm = app.buttons["regional-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        let version = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "版本、[0-9]{14}")).firstMatch
        XCTAssertTrue(reveal(version, app))
        let reviewedVersion = version.label
        app.buttons["取消"].firstMatch.tap()
        XCTAssertTrue(confirm.waitForNonExistence(timeout: 5))
        app.navigationBars["自动"].buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["website-acceleration-manual"].isSelected)

        automatic.tap()
        XCTAssertEqual(overseas.value as? String, "0")
        turnOnRegionSwitch(overseas)
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["网站加速"].waitForExistence(timeout: 10))
        XCTAssertTrue(automatic.isSelected)

        // Editing a scope makes a subsequent region selection part of the same draft.
        automatic.tap()
        let categories = app.buttons["regional-scope-categories"]
        XCTAssertTrue(reveal(categories, app))
        categories.tap()
        let ai = app.switches["overseas-category-AI"]
        XCTAssertTrue(reveal(ai, app))
        XCTAssertEqual(ai.value as? String, "0")
        turnOnRegionSwitch(ai)
        XCTAssertEqual(ai.value as? String, "1")
        openRegionFromAutomatic(app)
        let outside = app.buttons["access-region-outsideMainland"]
        XCTAssertTrue(reveal(outside, app))
        outside.tap()
        app.buttons["access-region-confirm"].tap()

        let domestic = app.switches["regional-mainland-enabled"]
        XCTAssertTrue(reveal(domestic, app))
        XCTAssertEqual(domestic.value as? String, "0")
        XCTAssertFalse(overseas.exists)
        let regionLink = app.buttons["regional-region-link"]
        XCTAssertTrue(reveal(regionLink, app))
        XCTAssertEqual(regionLink.label, "网络环境")
        XCTAssertEqual(regionLink.value as? String, "全球")
        let pending = app.descendants(matching: .any)["regional-region-pending"].firstMatch
        XCTAssertTrue(pending.label.contains("待应用"))
        XCTAssertTrue(pending.label.contains("手动选择"))
        XCTAssertTrue(pending.label.contains("中国大陆以外"))
        openRegionFromAutomatic(app)
        mainland.tap()
        app.buttons["access-region-confirm"].tap()
        XCTAssertTrue(reveal(ai, app))
        XCTAssertEqual(ai.value as? String, "1")
        openRegionFromAutomatic(app)
        outside.tap()
        app.buttons["access-region-confirm"].tap()
        XCTAssertTrue(reveal(domestic, app))
        XCTAssertEqual(domestic.value as? String, "0")
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        let confirmationForm = try XCTUnwrap(app.collectionViews.allElementsBoundByIndex.last)
        let overseasHeading = confirmationForm.staticTexts["大陆以外网站"]
        XCTAssertTrue(reveal(overseasHeading, app))
        let overseasBefore = confirmationForm.staticTexts["regional-confirm-overseas-before"]
        XCTAssertTrue(reveal(overseasBefore, app))
        XCTAssertEqual(overseasBefore.label, "变更前")
        XCTAssertTrue(reveal(confirmationForm.staticTexts["全量"].firstMatch, app))
        XCTAssertTrue(reveal(confirmationForm.staticTexts[reviewedVersion].firstMatch, app))
        let overseasAfter = confirmationForm.staticTexts["regional-confirm-overseas-after"]
        XCTAssertTrue(reveal(overseasAfter, app))
        XCTAssertEqual(overseasAfter.label, "变更后")
        XCTAssertTrue(reveal(confirmationForm.staticTexts["按分类"].firstMatch, app))
        XCTAssertTrue(reveal(confirmationForm.staticTexts["AI 工具"].firstMatch, app))
        let mainlandHeading = confirmationForm.staticTexts["中国大陆网站"]
        XCTAssertTrue(reveal(mainlandHeading, app))
        // iPad 的确认浮层会分批加载表单行。按顺序滚动并核对两个方向各自的状态。
        for (id, label) in [("regional-confirm-mainland-before", "变更前"),
                            ("regional-confirm-mainland-before-disabled", "未启用"),
                            ("regional-confirm-mainland-after", "变更后"),
                            ("regional-confirm-mainland-after-disabled", "未启用")] {
            let row = confirmationForm.staticTexts[id]
            XCTAssertTrue(reveal(row, app), id)
            XCTAssertEqual(row.label, label, id)
        }
        app.navigationBars["确认启用"].buttons["取消"].tap()
        XCTAssertTrue(confirm.waitForNonExistence(timeout: 5))
        XCTAssertEqual(domestic.value as? String, "0")

        // Leaving the scope editor discards both the region and scope drafts.
        app.navigationBars["自动"].buttons.element(boundBy: 0).tap()
        automatic.tap()
        XCTAssertTrue(overseas.waitForExistence(timeout: 5))
        XCTAssertEqual(overseas.value as? String, "1")
        XCTAssertTrue(app.buttons["regional-scope-all"].isSelected)
        XCTAssertFalse(domestic.exists)

        // A region-only change is saved independently. The opposite direction
        // remains disabled until it is explicitly enabled and confirmed.
        openRegionFromAutomatic(app)
        XCTAssertTrue(reveal(outside, app))
        outside.tap()
        app.buttons["access-region-confirm"].tap()
        XCTAssertTrue(reveal(domestic, app))
        XCTAssertEqual(domestic.value as? String, "0")
        XCTAssertFalse(overseas.exists)
        turnOnRegionSwitch(domestic)
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["网站加速"].waitForExistence(timeout: 10))
        automatic.tap()
        XCTAssertTrue(reveal(domestic, app))
        XCTAssertEqual(domestic.value as? String, "1")
        XCTAssertFalse(overseas.exists)
    }


    func testRuleUpdateActionIsAccessibleAtLargestTextSize() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(en)",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()

        let update = app.buttons["geosite-update-now"]
        XCTAssertTrue(reveal(update, app))
        XCTAssertEqual(update.label, "Update now")
        assertInsideWindow(update, app)
        XCTAssertFalse(update.isEnabled, "The UI-test launch disables the real rules transport")
        XCTAssertFalse(app.buttons["geosite-cancel-update"].exists)
    }

    func testWebsiteAccelerationModesInDevSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let manual = app.buttons["website-acceleration-manual"]
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(manual.waitForExistence(timeout: 5))
        XCTAssertTrue(manual.isSelected)
        XCTAssertFalse(automatic.isSelected)
        XCTAssertFalse(app.switches["regional-overseas-enabled"].exists)
        let refresh = app.buttons["geosite-refresh-interval"]
        XCTAssertTrue(reveal(refresh, app))
        XCTAssertEqual(refresh.value as? String, "每 3 天")
        refresh.tap()
        app.buttons["每 7 天"].tap()
        XCTAssertEqual(refresh.value as? String, "每 7 天")
    }

    func testLoadFailurePromptOnlyAppearsInManualMode() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        defer { app.terminate() }

        let address = app.textFields["address-field"]
        XCTAssertTrue(address.waitForExistence(timeout: 10))
        address.tap()
        address.typeText("http://127.0.0.1:64999/missing\n")
        let details = app.buttons["page-load-error-details"]
        let retry = app.buttons["page-load-retry"]
        let failedHost = app.staticTexts["page-load-failed-host"]
        let diagnostic = app.staticTexts["请检查本地服务是否可用。"]
        XCTAssertTrue(details.waitForExistence(timeout: 10))
        XCTAssertTrue(retry.isHittable)
        XCTAssertEqual(failedHost.label, "本机页面")
        XCTAssertFalse(diagnostic.exists)
        capture("手动模式-简化失败提示", app)
        details.tap()
        XCTAssertTrue(diagnostic.waitForExistence(timeout: 5))
        details.tap()

        func openRoutingSettings() {
            openSettings(app)
            enterCategory("network-settings", app)
            let entry = app.buttons["domestic-acceleration-link"]
            XCTAssertTrue(reveal(entry, app))
            entry.tap()
        }

        func closeRoutingSettings() {
            app.navigationBars["网站加速"].buttons.element(boundBy: 0).tap()
            returnToDirectory(app)
            app.buttons["settings-done"].tap()
        }

        openRoutingSettings()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        automatic.tap()
        openRegionFromAutomatic(app)
        app.buttons["access-region-source-manual"].tap()
        let region = app.buttons["access-region-outsideMainland"]
        XCTAssertTrue(reveal(region, app))
        region.tap()
        app.buttons["access-region-confirm"].tap()
        let domestic = app.switches["regional-mainland-enabled"]
        XCTAssertTrue(reveal(domestic, app))
        XCTAssertEqual(domestic.value as? String, "0")
        turnOnRegionSwitch(domestic)
        let review = app.buttons["regional-review-choice"]
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        let confirm = app.buttons["regional-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["网站加速"].waitForExistence(timeout: 10))
        XCTAssertTrue(automatic.isSelected)
        closeRoutingSettings()

        // 智能模式仍显示最终失败原因，只有手动重试操作应当隐藏。
        XCTAssertTrue(details.waitForExistence(timeout: 5))
        XCTAssertEqual(failedHost.label, "本机页面")
        XCTAssertFalse(retry.exists)
        XCTAssertFalse(app.buttons["page-load-proxy-retry"].exists)
        XCTAssertTrue((address.value as? String ?? "").contains("127.0.0.1"))
        details.tap()
        XCTAssertTrue(diagnostic.waitForExistence(timeout: 5))
        capture("自动模式-显示最终失败原因并隐藏重试", app)
        details.tap()

        openRoutingSettings()
        let manual = app.buttons["website-acceleration-manual"]
        XCTAssertTrue(reveal(manual, app))
        manual.tap()
        XCTAssertTrue(manual.isSelected)
        closeRoutingSettings()
        XCTAssertTrue(details.waitForExistence(timeout: 5))
        XCTAssertTrue(retry.isHittable)
    }


    #endif

    func testIndentedSettingsAndParallelDownloadSwitch() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        let expand = app.buttons["expand-general-browser-settings"]
        XCTAssertTrue(expand.waitForExistence(timeout: 10))
        expand.tap()
        let language = app.buttons["tree-language-settings-link"]
        XCTAssertTrue(language.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(language.frame.height, 44)
        capture("设置树展开浏览与外观", app)
        language.tap()
        XCTAssertTrue(app.navigationBars["语言"].waitForExistence(timeout: 5))
        returnToDirectory(app)
        expand.tap()
        XCTAssertTrue(language.waitForNonExistence(timeout: 5))
        enterCategory("aegis-downloads-settings", app)
        let parallel = app.switches["download-parallel-ranges"]
        XCTAssertTrue(reveal(parallel, app))
        let switches = app.switches.matching(identifier: "download-parallel-ranges").allElementsBoundByIndex
        let row = parallel.frame.midY
        XCTAssertTrue(switches.allSatisfy { abs($0.frame.midY - row) < 10 }, "多线程开关只显示一行")
        let value = parallel.value as? String
        parallel.switches.firstMatch.exists ? parallel.switches.firstMatch.tap() : parallel.tap()
        XCTAssertNotEqual(parallel.value as? String, value)
        capture("单文件分段下载开关", app)
        parallel.switches.firstMatch.exists ? parallel.switches.firstMatch.tap() : parallel.tap()
        XCTAssertEqual(parallel.value as? String, value)
    }

    func testUnifiedSearchRoutesAndPreservesQuery() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        let search = app.textFields["settings-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 8))
        search.tap()
        search.typeText("magnet")
        let add = app.buttons["settings-add-torrent"]
        let preferences = app.buttons["settings-torrent-preferences"]
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        XCTAssertTrue(preferences.exists)
        XCTAssertLessThan(add.frame.midY, preferences.frame.midY)
        capture("搜索磁力链接与偏好", app)
        preferences.tap()
        XCTAssertTrue(app.switches["torrent-dht"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.switches["torrent-pex"].exists)
        returnToDirectory(app)
        XCTAssertEqual(search.value as? String, "magnet")
        app.buttons["settings-clear-search"].tap()
        for (keyword, route, control) in [
            ("API Key", "model-service-settings", "model-endpoint"),
            ("OCR", "image-ocr-settings", "image-ocr-mode"),
            ("UserJS", "enhancement-settings", "enhance-new-script")
        ] {
            search.tap()
            search.typeText(keyword)
            let result = app.buttons[route]
            XCTAssertTrue(result.waitForExistence(timeout: 5))
            result.tap()
            let target = app.descendants(matching: .any)[control].firstMatch
            XCTAssertTrue(reveal(target, app))
            if keyword == "UserJS" {
                XCTAssertTrue(app.navigationBars["脚本与网站增强"].exists)
                for (identifier, label) in [("enhance-new-script", "新建脚本"), ("enhance-ai-script", "AI 编写"),
                                            ("enhance-import-script", "导入 .user.js 文件")] {
                    let action = app.buttons[identifier]
                    XCTAssertTrue(action.isHittable)
                    XCTAssertEqual(action.label, label)
                    XCTAssertGreaterThanOrEqual(action.frame.height, 44)
                    XCTAssertLessThanOrEqual(action.frame.height, 80)
                }
            }
            capture("搜索直达" + keyword, app)
            returnToDirectory(app)
            XCTAssertEqual(search.value as? String, keyword)
            app.buttons["settings-clear-search"].tap()
        }
        XCTAssertTrue(app.buttons["general-browser-settings"].waitForExistence(timeout: 5))
    }

    func testSettingsPagesAtStandardSize() {
        inspectSettings(largeText: false)
    }

    func testSettingsPagesAtLargestTextSize() {
        inspectSettings(largeText: true)
    }

    func testAboutAppNameAtStandardSize() {
        inspectAboutAppName(largeText: false)
    }

    func testAboutAppNameAtLargestTextSize() {
        inspectAboutAppName(largeText: true)
    }

    private func inspectAboutAppName(largeText: Bool) {
        let app = XCUIApplication()
        let language = largeText ? "zh-Hans" : "en"
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(\(language))",
                               "-AppleLocale", largeText ? "zh_CN" : "en_US",
                               "-UIPreferredContentSizeCategoryName", largeText ? "UICTContentSizeCategoryAccessibilityXXXL" : "UICTContentSizeCategoryL"]
        app.launch()
        XCTAssertTrue(app.navigationBars[largeText ? "设置" : "Settings"].waitForExistence(timeout: 10))
        enterCategory("about-settings", app)
        let appName = "Aegis Browser"
        let appField = largeText ? "应用" : "App"
        let nameLabels = NSPredicate(format: "label == %@ OR (label BEGINSWITH %@ AND label ENDSWITH %@)",
                                     appName, appField, appName)
        // 设置表单背后的网页标题也可能叫 Aegis Browser，必须在表单里核对应用名称。
        let name = app.collectionViews.staticTexts.matching(nameLabels).firstMatch
        XCTAssertTrue(reveal(name, app), "The About app name must remain visible at the requested text size")
        XCTAssertEqual(app.label, appName)
        XCTAssertTrue(name.label.hasSuffix(appName))
        XCTAssertFalse(name.label.contains("GCSA"))
        XCTAssertTrue(name.isHittable)
        assertInsideWindow(name, app)
        capture("Aegis Browser-About-\(largeText ? "largest" : "standard")", app)
        app.terminate()
    }

    func testAboutLinksAtLargestTextSize() {
        let app = XCUIApplication()
        // Standard-size coverage enters through the browser menu. Keep this
        // large-type check focused on the About links and license content.
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        XCTAssertTrue(app.navigationBars["设置"].waitForExistence(timeout: 10))
        enterCategory("about-settings", app)
        for identifier in ["aegis-website-link", "aegis-support-link", "aegis-privacy-policy-link", "third-party-notices-link"] {
            let link = app.descendants(matching: .any).matching(identifier: identifier).firstMatch
            // iPad 的最大字体表单会在中央命中主题菜单，沿列表右边缘滚动。
            XCTAssertTrue(reveal(link, app, dragOffsetX: 0.96), "关于中的链接必须可达：\(identifier)")
            assertInsideWindow(link, app)
            XCTAssertTrue(link.isHittable)
        }
        capture("支持与隐私政策入口-最大字体", app)
        let notices = app.buttons["third-party-notices-link"]
        XCTAssertTrue(reveal(notices, app))
        notices.tap()
        assertNoticesContent(app, title: "开源许可与鸣谢", name: "许可正文-最大字体")
        app.terminate()
    }

    func testThirdPartyNoticesAtStandardSize() {
        inspectNotices(largeText: false)
    }

    func testThirdPartyNoticesAtLargestTextSize() {
        inspectNotices(largeText: true)
    }

    func testThirdPartyNoticesInEnglishAtStandardSize() {
        inspectNotices(largeText: false, language: "en")
    }

    func testThirdPartyNoticesInEnglishAtLargestTextSize() {
        inspectNotices(largeText: true, language: "en")
    }

    private func inspectNotices(largeText: Bool, language: String = "zh-Hans") {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(\(language))",
                               "-UIPreferredContentSizeCategoryName", largeText ? "UICTContentSizeCategoryAccessibilityXXXL" : "UICTContentSizeCategoryL"]
        if largeText { app.launchArguments.append("--ui-testing-settings") }
        app.launch()
        if !largeText {
            XCTAssertTrue(app.buttons["browser-more"].waitForExistence(timeout: 10))
            openSettings(app, title: language == "en" ? "Settings" : "设置")
        }
        enterCategory("about-settings", app)
        let entry = app.buttons["third-party-notices-link"]
        // Reaching About in the iPad settings sheet can take more drags at maximum Dynamic Type.
        XCTAssertTrue(reveal(entry, app, maxDrags: largeText ? 32 : 14))
        entry.tap()
        let title = language == "en" ? "Open Source Licenses & Acknowledgements" : "开源许可与鸣谢"
        assertNoticesContent(app, title: title, name: "许可正文-\(language)-\(largeText ? "最大字体" : "普通字体")")
        app.terminate()
    }

    private func assertNoticesContent(_ app: XCUIApplication, title: String, name: String) {
        let list = app.collectionViews["third-party-notices-list"]
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        let heading = app.staticTexts["third-party-notices-title"]
        XCTAssertEqual(heading.label, title)
        XCTAssertTrue(heading.isHittable)
        assertHorizontalBounds(heading, in: list)
        XCTAssertGreaterThan(heading.frame.height, 0)
        // Check the initial viewport before any scroll: the heading must wrap
        // within the list and leave the first real component directly usable.
        let firstComponent = app.buttons["third-party-notices-component-1"]
        XCTAssertTrue(firstComponent.waitForExistence(timeout: 5))
        XCTAssertTrue(firstComponent.isHittable)
        assertHorizontalBounds(firstComponent, in: list)
        XCTAssertGreaterThanOrEqual(firstComponent.frame.minY, heading.frame.maxY - 1)
        XCTAssertGreaterThan(list.frame.intersection(firstComponent.frame).height, 0)
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(
            format: "label CONTAINS %@", "GCSA Aegis — Third-party licenses and acknowledgements"
        )).firstMatch.exists)
        capture(name + "-列表", app)

        XCTAssertFalse(app.buttons["third-party-notices-component-0"].exists)
        let components = [
            ("markdown-it", "15.0.2", "MIT"),
            ("DOMPurify", "3.4.16", "Apache-2.0 OR MPL-2.0"),
            ("markdown-it-task-lists", "2.1.1", "ISC"),
            ("acorn", "8.15.0", "MIT"),
            ("highlight.js", "11.12.0", "BSD-3-Clause")
        ]
        for (index, component) in components.enumerated() {
            let (componentTitle, version, licenseID) = component
            let entry = app.buttons["third-party-notices-component-\(index + 1)"]
            if index == 0 {
                XCTAssertTrue(entry.isHittable)
            } else {
                XCTAssertTrue(reveal(entry, app))
            }
            XCTAssertTrue(entry.label.contains(componentTitle))
            XCTAssertTrue(entry.label.contains(version))
            XCTAssertTrue(entry.label.contains(licenseID))
            XCTAssertFalse(entry.label.contains("-LICENSE"))
            assertHorizontalBounds(entry, in: list)
            entry.tap()
            let scroll = app.scrollViews["third-party-notice-detail-scroll"]
            XCTAssertTrue(scroll.waitForExistence(timeout: 5))
            let detailHeading = app.staticTexts["third-party-notice-detail-title"]
            XCTAssertEqual(detailHeading.label, componentTitle)
            XCTAssertTrue(detailHeading.isHittable)
            assertHorizontalBounds(detailHeading, in: scroll)
            XCTAssertGreaterThan(detailHeading.frame.height, 0)
            let metadata = app.staticTexts["third-party-notice-detail-metadata"]
            XCTAssertTrue(revealNoticeElement(metadata, in: scroll, app: app))
            XCTAssertEqual(metadata.label, "\(version) · \(licenseID)")
            assertHorizontalBounds(metadata, in: scroll)
            let website = app.descendants(matching: .any)
                .matching(identifier: "third-party-notice-detail-website").firstMatch
            XCTAssertTrue(revealNoticeElement(website, in: scroll, app: app))
            XCTAssertEqual(website.label, title == "开源许可与鸣谢" ? "官方网站" : "Official Website")
            assertHorizontalBounds(website, in: scroll)
            let firstParagraph = app.staticTexts["third-party-notice-detail-paragraph-0"]
            XCTAssertTrue(revealNoticeElement(firstParagraph, in: scroll, app: app))
            XCTAssertFalse(firstParagraph.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            assertHorizontalBounds(firstParagraph, in: scroll)
            assertNoNoticeEngineeringText(app)
            capture(name + "-" + componentTitle, app)

            if index == 0 {
                // Exercise every legal paragraph, including the final disclaimer.
                // Exact full bodies for all five libraries are checked by the model test.
                for (paragraph, marker) in [
                    (0, "Copyright (c) 2014 Vitaly Puzrin, Alex Kocharin."),
                    (1, "Permission is hereby granted"),
                    (2, "included in all copies or substantial portions of the Software."),
                    (3, "OTHER DEALINGS IN THE SOFTWARE.")
                ] {
                    let legal = app.staticTexts["third-party-notice-detail-paragraph-\(paragraph)"]
                    XCTAssertTrue(revealNoticeElement(legal, in: scroll, app: app))
                    XCTAssertTrue(legal.label.contains(marker))
                    assertHorizontalBounds(legal, in: scroll)
                    assertNoNoticeEngineeringText(app)
                }
                capture(name + "-完整许可条款", app)
            }
            app.navigationBars.buttons.element(boundBy: 0).tap()
            XCTAssertTrue(list.waitForExistence(timeout: 5))
            XCTAssertTrue(reveal(entry, app))
        }
        // The next independent notice remains reachable after the web libraries.
        // Match by title: bundled rule notices can be inserted before it.
        let otherNotice = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@",
            "third-party-notices-component-", "EasyList and EasyPrivacy"
        )).firstMatch
        XCTAssertTrue(reveal(otherNotice, app))
        XCTAssertTrue(otherNotice.label.contains("EasyList and EasyPrivacy"))
        otherNotice.tap()
        XCTAssertTrue(app.scrollViews["third-party-notice-detail-scroll"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["third-party-notice-detail-title"].label,
                       "EasyList and EasyPrivacy — The EasyList authors")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        // The rights note remains accessible below every component, including
        // at largest text where the list needs more than the usual 14 swipes.
        let introduction = app.staticTexts["third-party-notices-introduction-0"]
        for _ in 0..<100 {
            if introduction.exists, introduction.isHittable,
               list.frame.intersection(introduction.frame).height >= min(80, introduction.frame.height) { break }
            list.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.8))
                .press(forDuration: 0.1, thenDragTo: list.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.3)))
        }
        XCTAssertTrue(introduction.exists)
        XCTAssertTrue(introduction.isHittable)
        XCTAssertGreaterThanOrEqual(list.frame.intersection(introduction.frame).height,
                                    min(80, introduction.frame.height))
        XCTAssertTrue(introduction.label.contains("Third-party works retain their own licenses. These notices do not change those licenses."))
        XCTAssertFalse(introduction.label.contains("GCSA Aegis — Third-party licenses and acknowledgements"))
        assertHorizontalBounds(introduction, in: list)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["third-party-notices-link"].waitForExistence(timeout: 5))
    }

    private func assertNoNoticeEngineeringText(_ app: XCUIApplication) {
        for text in ["Source file:", "manifest.json", "CDN", "网页增强内置资源",
                     "Web enhancements — component versions and sources",
                     "apps/browser/overlay/"] {
            XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch.exists,
                           "Engineering metadata must not appear in component details: \(text)")
        }
    }

    private func revealNoticeElement(_ element: XCUIElement, in scroll: XCUIElement,
                                     app: XCUIApplication) -> Bool {
        for _ in 0..<26 {
            assertNoNoticeEngineeringText(app)
            // Lazy paragraphs may not exist yet. Selectable Text can report an AX
            // frame taller than the viewport: require visible intersection, not a
            // centered or fully contained frame, and keep gestures off the text.
            if element.exists, element.isHittable,
               scroll.frame.intersection(element.frame).height >= min(80, element.frame.height) {
                return true
            }
            scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.8))
                .press(forDuration: 0.1, thenDragTo: scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.35)))
        }
        return false
    }

    private func assertHorizontalBounds(_ element: XCUIElement, in surface: XCUIElement) {
        XCTAssertGreaterThanOrEqual(element.frame.minX, surface.frame.minX - 1)
        XCTAssertLessThanOrEqual(element.frame.maxX, surface.frame.maxX + 1)
        XCTAssertGreaterThan(element.frame.width, 0)
    }

    func testSingleSiteDataRemovalKeepsLiveTabAndDraft() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        defer { app.terminate() }
        let url = "http://127.0.0.1:8768/site-data-check"
        let address = app.textFields["address-field"]
        XCTAssertTrue(address.waitForExistence(timeout: 10))
        address.tap()
        address.typeText(url + "\n")
        let fill = app.webViews.buttons["填写草稿"]
        XCTAssertTrue(fill.waitForExistence(timeout: 8))
        fill.tap()
        XCTAssertTrue(app.webViews.staticTexts["已有草稿"].waitForExistence(timeout: 5))
        capture("单站清理前保留的表单", app)
        openSettings(app)
        enterCategory("aegis-privacy-settings", app)
        enterCategory("website-data-settings", app)
        let text = app.staticTexts["website-data-description"]
        XCTAssertTrue(text.waitForExistence(timeout: 5))
        let notice = text.label
        capture("单站清理说明", app)
        let site = app.buttons.matching(NSPredicate(format: "label CONTAINS '127.0.0.1'")).firstMatch
        XCTAssertTrue(reveal(site, app))
        site.tap()
        let dialog = app.alerts.firstMatch
        XCTAssertTrue(dialog.waitForExistence(timeout: 5))
        XCTAssertTrue(dialog.buttons["清除"].exists)
        capture("单站清理确认", app)
        dialog.buttons["取消"].tap()
        XCTAssertTrue(dialog.waitForNonExistence(timeout: 5))
        XCTAssertTrue(site.isHittable)
        site.tap()
        XCTAssertTrue(dialog.buttons["清除"].waitForExistence(timeout: 5))
        dialog.buttons["清除"].tap()
        XCTAssertTrue(app.staticTexts["所选网站的数据已清除。"].waitForExistence(timeout: 8))
        capture("单站清理完成", app)
        returnToDirectory(app)
        app.buttons["settings-done"].tap()
        XCTAssertTrue(app.webViews.buttons["检查草稿"].waitForExistence(timeout: 5))
        app.webViews.buttons["检查草稿"].tap()
        XCTAssertTrue(app.webViews.staticTexts["草稿已保留"].waitForExistence(timeout: 5))
        capture("单站清理后标签和草稿仍在", app)
        app.webViews.links["验证存储"].tap()
        XCTAssertTrue(app.webViews.staticTexts["网站数据已清除"].waitForExistence(timeout: 5))
        capture("单站清理后读取本地存储", app)
        XCTAssertTrue(notice.contains("保留打开的标签页"), notice)
    }

    func testSettingsPagesInLandscape() {
        XCUIDevice.shared.orientation = .landscapeLeft
        inspectSettings(largeText: false)
    }

    func testFirebaseControlsAreIndependentAtLargestTextSize() {
        inspectFirebaseControls(largeText: true)
    }

    func testFirebaseControlsThroughSettingsMenu() {
        inspectFirebaseControls(largeText: false)
    }

    private func inspectFirebaseControls(largeText: Bool) {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        if largeText {
            // Focus the large-type check on the settings controls. The separate
            // menu test verifies the production entry without a launch shortcut.
            app.launchArguments += ["--ui-testing-settings", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        } else {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryL"]
        }
        app.launch()
        if !largeText {
            XCTAssertTrue(app.buttons["browser-more"].waitForExistence(timeout: 10))
            openSettings(app)
        } else {
            XCTAssertTrue(app.navigationBars["设置"].waitForExistence(timeout: 10))
        }
        enterCategory("aegis-privacy-settings", app)
        let entry = app.buttons["firebase-data-collection-details"]
        XCTAssertTrue(reveal(entry, app))
        assertInsideWindow(entry, app)
        entry.tap()
        let crashes = app.switches["firebase-crash-reports"]
        let analytics = app.switches["firebase-analytics"]
        let remote = app.switches["firebase-remote-configuration"]
        for control in [crashes, analytics, remote] {
            XCTAssertTrue(reveal(control, app))
            assertInsideWindow(control, app)
            XCTAssertEqual(control.value as? String, "1")
        }
        XCTAssertTrue(reveal(analytics, app, scrollDown: true))
        capture("Firebase-使用分析-点击前", app)
        let controls = XCTAttachment(string: app.debugDescription)
        controls.name = "Firebase-开关层级"
        controls.lifetime = .keepAlways
        add(controls)
        tapFirebaseSwitch(analytics)
        capture("Firebase-使用分析-点击后", app)
        XCTAssertEqual(analytics.value as? String, "0")
        XCTAssertEqual(crashes.value as? String, "1")
        XCTAssertTrue(reveal(remote, app)); tapFirebaseSwitch(remote)
        XCTAssertEqual(remote.value as? String, "0")
        tapFirebaseSwitch(remote)
        XCTAssertEqual(remote.value as? String, "1")
        XCTAssertTrue(reveal(analytics, app, scrollDown: true))
        XCTAssertEqual(analytics.value as? String, "0")
        tapFirebaseSwitch(analytics)
        XCTAssertEqual(analytics.value as? String, "1")
        let disclosure = app.staticTexts["已获准发送的崩溃报告无法撤回。"]
        XCTAssertTrue(reveal(disclosure, app))
        assertInsideWindow(disclosure, app)
        capture(largeText ? "Firebase-独立开关-最大字体" : "Firebase-独立开关-普通字体", app)
        app.terminate()
    }

    private func tapFirebaseSwitch(_ control: XCUIElement) {
        // SwiftUI exposes the whole label row as the switch accessibility frame.
        // Tap the trailing native switch rather than the center of its text.
        XCTAssertTrue(control.isHittable)
        control.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    }

    func testExpandedSettingsAtLargestTextSize() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN",
                               "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let address = app.textFields["address-field"]
        XCTAssertTrue(address.waitForExistence(timeout: 10))
        address.tap()
        address.typeText("http://127.0.0.1:8768/article\n")
        XCTAssertTrue(app.webViews.staticTexts["城市绿地观察"].waitForExistence(timeout: 10))
        openSettings(app)
        enterCategory("aegis-privacy-settings", app)
        let website = app.buttons["website-settings"]
        XCTAssertTrue(reveal(website, app)); website.tap()
        app.buttons["current-site-settings"].tap()
        for title in ["网页缩放", "网站模式", "JavaScript", "系统加固", "指纹防护", "相机", "麦克风"] {
            // SwiftUI 菜单在不同系统快照中可报告为按钮或弹出菜单。
            let control = app.descendants(matching: .any).matching(NSPredicate(
                format: "(elementType == %d OR elementType == %d) AND label BEGINSWITH %@",
                XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.popUpButton.rawValue, title
            )).firstMatch
            XCTAssertTrue(reveal(control, app, dragOffsetX: 0.96), title)
            assertInsideWindow(control, app)
            capture("网站权限-" + title, app)
            if title == "指纹防护" {
                let strict = app.switches["严格指纹限制（实验）"].firstMatch
                XCTAssertTrue(reveal(strict, app, dragOffsetX: 0.96))
                assertInsideWindow(strict, app)
                capture("网站权限-严格指纹限制（实验）", app)
            }
        }
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        returnToDirectory(app)
        let enhancements = app.buttons["enhancement-settings"]
        XCTAssertTrue(reveal(enhancements, app)); enhancements.tap()
        let newScript = app.buttons["enhance-new-script"]
        XCTAssertTrue(reveal(newScript, app)); newScript.tap()
        let disclosure = app.buttons["执行环境与子框架"]
        XCTAssertTrue(reveal(disclosure, app)); disclosure.tap()
        let world = app.buttons["script-world-setting"]
        XCTAssertTrue(reveal(world, app)); assertInsideWindow(world, app)
        capture("脚本执行设置", app)
        app.navigationBars["编辑用户脚本"].buttons["完成"].tap()
        returnToDirectory(app)
        app.buttons["settings-done"].tap()
        let downloads = app.buttons["downloads-button"]
        if !downloads.isHittable {
            app.buttons["browser-more"].tap()
            // 极大字体下「更多」从底部展开，向下拖动菜单才会显示上方的下载入口。
            XCTAssertTrue(reveal(downloads, app, scrollDown: true, dragOffsetX: 0.5))
        }
        downloads.tap()
        let storage = app.buttons["下载设置与存储"]
        XCTAssertTrue(reveal(storage, app)); storage.tap()
        for name in ["download-concurrency", "download-parallel-ranges", "download-size-limit", "download-recovery"] {
            let control = name == "download-parallel-ranges" ? app.switches[name] : app.buttons[name]
            XCTAssertTrue(reveal(control, app)); assertInsideWindow(control, app)
            capture("下载设置-" + name, app)
        }
        app.terminate()
    }

    private func inspectSettings(largeText: Bool) {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        if largeText {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launch()
        XCTAssertTrue(app.buttons["browser-more"].waitForExistence(timeout: 10))
        openSettings(app)
        capture("设置首页", app)

        // 横屏目录只渲染可见行，按从上到下的顺序检查，避免从页尾继续向下找上方入口。
        for (entry, control, name) in [
            ("general-browser-settings", "search-engine-picker", "浏览设置"),
            ("website-settings", "已保存的网站设置", "网站设置"),
            ("website-data-settings", "website-data-description", "网站数据管理"),
            ("protection-options", "mining-protection", "保护选项"),
            ("content-filter-settings", "filter-network-count", "广告过滤"),
            ("model-service-settings", "model-endpoint", "模型服务"),
            ("enhancement-settings", "enhance-new-script", "网站增强"),
            ("reading-preferences-settings", "reading-width-setting", "阅读外观")
        ] {
            if entry == "reading-preferences-settings" {
                enterCategory("aegis-reading-settings", app)
            } else if ["website-settings", "website-data-settings", "protection-options", "content-filter-settings"].contains(entry) {
                enterCategory("aegis-privacy-settings", app)
            }
            let link = app.buttons[entry]
            XCTAssertTrue(reveal(link, app), "设置入口必须可达：\(entry)")
            assertInsideWindow(link, app)
            link.tap()
            let target = app.descendants(matching: .any)[control].firstMatch
            XCTAssertTrue(reveal(target, app), "页面控件必须可达：\(control)")
            assertInsideWindow(target, app)
            capture(name, app)
            if entry == "model-service-settings" {
                for identifier in ["model-endpoint", "model-name", "save-model"] {
                    let field = app.descendants(matching: .any)[identifier].firstMatch
                    if identifier == "save-model" { XCTAssertTrue(field.isHittable) }
                    else { XCTAssertTrue(reveal(field, app)) }
                    assertInsideWindow(field, app)
                }
                capture("模型服务底部", app)
            }
            returnToDirectory(app)
        }
        XCTAssertFalse(app.buttons["aegis-gestures-settings"].exists)
        XCTAssertFalse(app.buttons["aegis-tools-settings"].exists)
        XCTAssertFalse(app.buttons["aegis-feature-settings"].exists)
        let search = app.textFields["settings-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("严格指纹")
        let experiments = app.buttons["aegis-experiments-settings"]
        XCTAssertTrue(experiments.waitForExistence(timeout: 5))
        experiments.tap()
        let strict = app.switches["strict-fingerprinting"]
        XCTAssertTrue(reveal(strict, app))
        assertInsideWindow(strict, app)
        capture("搜索直达严格指纹", app)
        returnToDirectory(app)
        XCTAssertEqual(search.value as? String, "严格指纹")
        app.buttons["settings-clear-search"].tap()
        enterCategory("aegis-downloads-settings", app)
        let limit = app.buttons["download-size-limit"]
        XCTAssertTrue(reveal(limit, app))
        capture("统一入口-下载偏好", app)
        let center = app.buttons["settings-download-center"]
        XCTAssertTrue(reveal(center, app, scrollDown: true))
        center.tap()
        XCTAssertTrue(app.textFields["download-url"].waitForExistence(timeout: 5))
        capture("统一入口-下载增强", app)
        app.navigationBars["下载"].buttons["完成"].tap()
        XCTAssertTrue(center.waitForExistence(timeout: 5))
        app.terminate()
    }

    private func enterCategory(_ id: String, _ app: XCUIApplication) {
        let category = app.buttons[id]
        XCTAssertTrue(reveal(category, app), id)
        category.tap()
    }

    private func returnToDirectory(_ app: XCUIApplication) {
        // iPad 双栏保留目录，紧凑布局逐层返回，保持搜索词。
        for _ in 0..<3 {
            if app.textFields["settings-search"].isHittable { return }
            let back = app.navigationBars.buttons.firstMatch
            XCTAssertTrue(back.isHittable)
            back.tap()
        }
        XCTAssertTrue(app.textFields["settings-search"].isHittable)
    }

    private func openSettings(_ app: XCUIApplication, title: String = "设置") {
        app.buttons["browser-more"].tap()
        let settings = app.buttons[title]
        _ = settings.waitForExistence(timeout: 5)
        // 原生菜单的行可能被裁剪，或以虚拟节点报告；按实际容器定位后点击坐标。
        func viewport() -> CGRect {
            guard settings.exists, !settings.identifier.isEmpty else { return app.frame }
            return app.otherElements.containing(.button, identifier: settings.identifier).allElementsBoundByIndex
                .map { $0.frame.intersection(app.frame) }
                .filter { !$0.isEmpty && $0.width >= settings.frame.width && $0.height >= 44 }
                .min { $0.width * $0.height < $1.width * $1.height } ?? app.frame
        }
        for _ in 0..<8 {
            let bounds = viewport()
            if settings.exists, settings.isHittable, bounds.contains(settings.frame) { break }
            let down = !settings.exists || settings.frame.midY < bounds.midY
            let origin = app.coordinate(withNormalizedOffset: .zero)
            let start = origin.withOffset(CGVector(dx: bounds.midX - app.frame.minX,
                dy: bounds.minY + bounds.height * (down ? 0.3 : 0.7) - app.frame.minY))
            let end = origin.withOffset(CGVector(dx: bounds.midX - app.frame.minX,
                dy: bounds.minY + bounds.height * (down ? 0.7 : 0.3) - app.frame.minY))
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(settings.exists)
        XCTAssertTrue(settings.isHittable)
        XCTAssertTrue(viewport().contains(settings.frame))
        let frame = settings.frame
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(
            dx: frame.midX - app.frame.minX, dy: frame.midY - app.frame.minY)).tap()
        XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 5))
    }

    #if DEBUG
    private func openRegionFromAutomatic(_ app: XCUIApplication) {
        let region = app.buttons["regional-region-link"]
        XCTAssertTrue(reveal(region, app))
        region.tap()
    }

    private func turnOnRegionSwitch(_ control: XCUIElement) {
        XCTAssertTrue(control.isHittable)
        XCTAssertEqual(control.value as? String, "0")
        let frame = control.frame
        let origin = control.coordinate(withNormalizedOffset: .zero)
        let trailingOffsets: [CGFloat] = [56, 28]
        for offset in trailingOffsets {
            if control.value as? String == "1" { return }
            XCTAssertEqual(control.value as? String, "0")
            origin.withOffset(CGVector(dx: max(0, frame.width - offset), dy: frame.height / 2)).tap()
            let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "1"), object: control)
            if XCTWaiter.wait(for: [enabled], timeout: 5) == .completed { return }
        }
        XCTFail("Switch did not turn on: \(control.identifier)")
    }

    #if targetEnvironment(simulator)
    func testNetworkCountryEntriesUseCommittedResultAndKeepDraftOutsideLink() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)",
                               "-AppleLocale", "en_US"]
        app.launchEnvironment["AEGIS_UI_TEST_REGION_SEQUENCE"] = "SG,JP"
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(entry, app))
        XCTAssertEqual(entry.label, "网络环境")
        XCTAssertEqual(entry.value as? String, "全球")
        XCTAssertFalse(app.descendants(matching: .any)["access-region-status"].exists)
        let globalHeight = entry.frame.height
        capture("网络环境-全球-中文默认字号", app)
        entry.tap()
        let status = app.descendants(matching: .any)["access-region-status"].firstMatch
        func detect(_ expected: String) {
            let retry = app.buttons["access-region-retry"]
            XCTAssertTrue(reveal(retry, app))
            retry.tap()
            let resolved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", expected), object: status)
            XCTAssertEqual(XCTWaiter.wait(for: [resolved], timeout: 12), .completed)
        }
        detect("中国大陆以外")
        app.buttons["access-region-cancel"].tap()
        XCTAssertEqual(entry.value as? String, "新加坡", "Name follows the app language, not en_US device formatting")
        XCTAssertEqual(entry.label, "网络环境")
        XCTAssertLessThanOrEqual(entry.frame.height, globalHeight + 2, "Country value stays on one line")
        capture("网络环境-单行国家-中文默认字号", app)
        entry.tap()
        detect("中国大陆以外")
        app.buttons["access-region-cancel"].tap()
        XCTAssertEqual(entry.value as? String, "日本", "Same binary region still updates country")

        let acceleration = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(acceleration, app))
        acceleration.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        automatic.tap()
        let regional = app.buttons["regional-region-link"]
        XCTAssertTrue(reveal(regional, app))
        XCTAssertEqual(regional.label, "网络环境")
        XCTAssertEqual(regional.value as? String, "日本")
        let categories = app.buttons["regional-scope-categories"]
        XCTAssertTrue(reveal(categories, app))
        categories.tap()
        openRegionFromAutomatic(app)
        app.buttons["access-region-source-manual"].tap()
        let mainland = app.buttons["access-region-mainland"]
        XCTAssertTrue(reveal(mainland, app))
        mainland.tap()
        app.buttons["access-region-confirm"].tap()
        XCTAssertTrue(reveal(regional, app))
        XCTAssertEqual(regional.value as? String, "日本", "Draft binary region cannot replace committed egress")
        XCTAssertFalse(regional.label.contains("待应用"))
        let pending = app.descendants(matching: .any)["regional-region-pending"].firstMatch
        XCTAssertTrue(pending.label.contains("待应用"))
        XCTAssertTrue(pending.label.contains("中国大陆"))
        XCTAssertTrue(pending.label.contains("手动选择"))
    }

    func testNetworkCountryEntryClearsAfterFailureAndManualCommit() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(en)", "-AppleLocale", "zh_CN", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launchEnvironment["AEGIS_UI_TEST_REGION_SEQUENCE"] = "XK,unavailable,SG"
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(entry, app))
        XCTAssertEqual(entry.value as? String, "Global")
        let globalHeight = entry.frame.height
        let editor = app.navigationBars["Network environment"]
        let cancel = app.buttons["access-region-cancel"]
        func detect(_ expected: String) {
            XCTAssertTrue(reveal(entry, app, dragOffsetX: 0.5))
            entry.tap()
            XCTAssertTrue(editor.waitForExistence(timeout: 5))
            let retry = app.buttons["access-region-retry"]
            // At largest text, the retry row is below the viewport. Scroll through
            // the content center rather than the right-edge scroll indicator.
            XCTAssertTrue(reveal(retry, app, dragOffsetX: 0.5))
            retry.tap()
            let status = app.descendants(matching: .any)["access-region-status"].firstMatch
            let resolved = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", expected), object: status)
            XCTAssertEqual(XCTWaiter.wait(for: [resolved], timeout: 12), .completed)
            cancel.tap()
            XCTAssertTrue(cancel.waitForNonExistence(timeout: 5))
            XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
        }
        detect("Outside mainland China")
        XCTAssertEqual(entry.value as? String, "Kosovo")
        XCTAssertLessThanOrEqual(entry.frame.height, globalHeight + 2)
        capture("Network-country-Kosovo-English-largest-type", app)
        detect("Unable to detect")
        XCTAssertEqual(entry.value as? String, "Global")
        detect("Outside mainland China")
        XCTAssertEqual(entry.value as? String, "Singapore")
        XCTAssertTrue(reveal(entry, app, dragOffsetX: 0.5))
        entry.tap()
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        app.buttons["access-region-source-manual"].tap()
        let outside = app.buttons["access-region-outsideMainland"]
        XCTAssertTrue(reveal(outside, app))
        outside.tap()
        app.buttons["access-region-confirm"].tap()
        XCTAssertEqual(entry.value as? String, "Global", "Manual binary selection cannot imply a country")
    }

    #endif

    func testNetworkRegionDraftCancelAndRelaunchPersistence() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let manual = app.buttons["access-region-source-manual"]
        let automatic = app.buttons["access-region-source-automatic"]
        let confirm = app.buttons["access-region-confirm"]
        let cancel = app.buttons["access-region-cancel"]
        XCTAssertFalse(confirm.isEnabled)
        XCTAssertEqual(automatic.label, "自动检测")
        XCTAssertTrue(app.staticTexts["GCSA 会看到当前网络的公网 IP。使用系统 VPN 时，检测到的是 VPN 出口。"].exists)
        XCTAssertTrue(app.staticTexts["自动检测无需设备定位权限。"].exists)
        manual.tap()
        XCTAssertFalse(confirm.isEnabled)
        let mainland = app.buttons["access-region-mainland"]
        XCTAssertTrue(reveal(mainland, app))
        mainland.tap()
        XCTAssertTrue(confirm.isEnabled)
        cancel.tap()

        entry.tap()
        XCTAssertTrue(automatic.isSelected)
        manual.tap()
        XCTAssertFalse(mainland.isSelected)
        mainland.tap()
        confirm.tap()

        entry.tap()
        XCTAssertTrue(mainland.waitForExistence(timeout: 5))
        XCTAssertTrue(mainland.isSelected)
        automatic.tap()
        let previewDisclosure = app.staticTexts["access-region-preview-disclosure"]
        XCTAssertTrue(reveal(previewDisclosure, app))
        XCTAssertEqual(previewDisclosure.label, "检测一次仅预览结果，不保存设置。")
        XCTAssertTrue(reveal(app.buttons["access-region-preview"], app))
        XCTAssertTrue(reveal(app.staticTexts["保存自动检测后，符合条件时会自动检测。"], app))
        cancel.tap()

        app.terminate()
        app.launchArguments.append("--ui-testing-geosite-cache-keep")
        app.launch()
        enterCategory("network-settings", app)
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        XCTAssertTrue(manual.isSelected)
        XCTAssertTrue(mainland.isSelected)
        XCTAssertFalse(confirm.isEnabled)
    }

    func testProtectedSiteBlocksRegionDetectionAndAllowsManualSelection() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-geosite-cache",
                               "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        let entry = app.buttons["access-region-link"]
        openSettings(app)
        enterCategory("network-settings", app)
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        XCTAssertTrue(app.buttons["access-region-source-automatic"].isSelected)
        app.buttons["access-region-cancel"].tap()
        returnToDirectory(app)
        app.buttons["settings-done"].tap()
        app.terminate()

        // Restore a saved automatic-region ledger and a normal site's existing
        // location-protection intent through the application's defaults domain.
        app.launchArguments += ["--ui-testing-geosite-cache-keep",
                                "-browser.websiteAcceleration.siteChoices.v1",
                                "{ \"protected.example.invalid\" = \"privacy\"; }"]
        app.launch()
        defer { app.terminate() }
        let address = app.textFields["address-field"]
        XCTAssertTrue(address.waitForExistence(timeout: 10))
        address.tap()
        address.typeText("https://protected.example.invalid/\n")
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
        openSettings(app)
        enterCategory("network-settings", app)
        XCTAssertTrue(reveal(entry, app))
        entry.tap()

        // A protected navigation may be held before the address bar displays its target.
        // The blocked state confirms that the active tab retains the protected intent.
        let blocked = app.staticTexts["access-region-detection-blocked"]
        XCTAssertTrue(blocked.waitForExistence(timeout: 15))
        XCTAssertEqual(blocked.label, "为保护此网站的位置隐私，请在普通新标签页检测，或手动选择网络环境。")
        let retry = app.buttons["access-region-retry"]
        XCTAssertTrue(retry.exists)
        XCTAssertFalse(retry.isEnabled)
        app.buttons["access-region-source-manual"].tap()
        let mainland = app.buttons["access-region-mainland"]
        XCTAssertTrue(reveal(mainland, app))
        mainland.tap()
        let confirm = app.buttons["access-region-confirm"]
        XCTAssertTrue(confirm.isEnabled)
        confirm.tap()

        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        XCTAssertTrue(mainland.isSelected)
        app.buttons["access-region-source-automatic"].tap()
        XCTAssertTrue(blocked.waitForExistence(timeout: 5))
        let preview = app.buttons["access-region-preview"]
        XCTAssertTrue(preview.exists)
        XCTAssertFalse(preview.isEnabled)
        app.buttons["access-region-source-manual"].tap()
        XCTAssertTrue(mainland.isSelected)
    }

    func testLegacyUnknownRegionCanApplyAutomaticSourceAndScopeTogether() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)",
                               "-browser.websiteAcceleration.mode", "manual"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        automatic.tap()
        let categories = app.buttons["regional-scope-categories"]
        XCTAssertTrue(reveal(categories, app))
        categories.tap()
        XCTAssertTrue(app.buttons["regional-set-network-environment"].exists)
        XCTAssertFalse(app.switches["regional-overseas-enabled"].exists)
        XCTAssertFalse(app.switches["regional-mainland-enabled"].exists)

        openRegionFromAutomatic(app)
        XCTAssertTrue(app.buttons["access-region-source-manual"].isSelected)
        app.buttons["access-region-source-automatic"].tap()
        XCTAssertTrue(reveal(app.staticTexts["此处确认只暂存选择，请在「检查并应用」中确认保存。"], app))
        app.buttons["access-region-confirm"].tap()
        let pending = app.descendants(matching: .any)["regional-region-pending"].firstMatch
        XCTAssertTrue(pending.waitForExistence(timeout: 5))
        XCTAssertTrue(pending.label.contains("自动检测"))
        let review = app.buttons["regional-review-choice"]
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        let confirm = app.buttons["regional-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        XCTAssertTrue(reveal(app.staticTexts["自动检测无需设备定位权限。"], app))
        XCTAssertTrue(reveal(app.staticTexts["保存自动检测后，符合条件时会自动检测。"], app))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["网站加速"].waitForExistence(timeout: 10))
        XCTAssertTrue(automatic.isSelected)

        automatic.tap()
        XCTAssertTrue(categories.waitForExistence(timeout: 5))
        XCTAssertTrue(categories.isSelected)
        openRegionFromAutomatic(app)
        XCTAssertTrue(app.buttons["access-region-source-automatic"].isSelected)
    }

    func testRegionOnlySaveRebasesLaterCombinedDraft() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        automatic.tap()
        openRegionFromAutomatic(app)
        app.buttons["access-region-source-manual"].tap()
        app.buttons["access-region-mainland"].tap()
        app.buttons["access-region-confirm"].tap()

        let categories = app.buttons["regional-scope-categories"]
        XCTAssertTrue(reveal(categories, app))
        categories.tap()
        openRegionFromAutomatic(app)
        app.buttons["access-region-outsideMainland"].tap()
        app.buttons["access-region-confirm"].tap()
        let mainland = app.switches["regional-mainland-enabled"]
        XCTAssertTrue(reveal(mainland, app))
        turnOnRegionSwitch(mainland)
        let douban = app.switches["website-acceleration-category-DOUBAN"]
        XCTAssertTrue(reveal(douban, app))
        turnOnRegionSwitch(douban)

        let review = app.buttons["regional-review-choice"]
        XCTAssertTrue(reveal(review, app))
        XCTAssertTrue(review.isEnabled)
        review.tap()
        let confirm = app.buttons["regional-confirm"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        XCTAssertTrue(app.navigationBars["网站加速"].waitForExistence(timeout: 10))
        automatic.tap()
        XCTAssertTrue(categories.waitForExistence(timeout: 5))
        XCTAssertTrue(categories.isSelected)
        XCTAssertTrue(reveal(mainland, app))
        XCTAssertEqual(mainland.value as? String, "1")
        openRegionFromAutomatic(app)
        XCTAssertTrue(app.buttons["access-region-outsideMainland"].isSelected)
    }

    func testLegacyDebianDetailsRemainReachableWithoutExposingOtherDirections() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)",
                               "-browser.websiteAcceleration.mode", "smart",
                               "-browser.websiteAcceleration.categories", "(DEBIAN)"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        let automatic = app.buttons["website-acceleration-automatic"]
        XCTAssertTrue(reveal(automatic, app))
        XCTAssertTrue(automatic.isSelected)
        automatic.tap()

        let debianLink = app.buttons["website-acceleration-debian-categories"]
        func checkDebianDetails() {
            XCTAssertTrue(reveal(debianLink, app))
            XCTAssertEqual(app.buttons.matching(identifier: "website-acceleration-debian-categories").count, 1)
            debianLink.tap()
            XCTAssertTrue(app.navigationBars["加速分类"].waitForExistence(timeout: 5))
            let debian = app.buttons["website-acceleration-details-DEBIAN"]
            XCTAssertTrue(reveal(debian, app))
            XCTAssertFalse(app.buttons["website-acceleration-details-DOUBAN"].exists)
            XCTAssertFalse(app.buttons["website-acceleration-details-MEITUAN"].exists)
            debian.tap()
            let rules = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "debian.org")).firstMatch
            XCTAssertTrue(reveal(rules, app))
            app.navigationBars["加速分类"].buttons.element(boundBy: 0).tap()
        }

        XCTAssertTrue(app.buttons["regional-set-network-environment"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.switches["regional-mainland-enabled"].exists)
        checkDebianDetails()
        openRegionFromAutomatic(app)
        app.buttons["access-region-source-manual"].tap()
        app.buttons["access-region-mainland"].tap()
        app.buttons["access-region-confirm"].tap()
        XCTAssertTrue(app.switches["regional-overseas-enabled"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.switches["regional-mainland-enabled"].exists)
        checkDebianDetails()
    }

    func testUnknownNetworkRegionHidesBothDirectionsAndKeepsManualMode() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let regionEntry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(regionEntry, app))
        regionEntry.tap()
        XCTAssertTrue(app.buttons["access-region-source-automatic"].isSelected)
        let status = app.descendants(matching: .any)["access-region-status"].firstMatch
        XCTAssertTrue(status.label.contains("尚未检测"))
        app.buttons["access-region-retry"].tap()
        let unavailable = NSPredicate(format: "label CONTAINS %@", "无法检测")
        expectation(for: unavailable, evaluatedWith: status)
        waitForExpectations(timeout: 5)
        app.buttons["access-region-cancel"].tap()

        let entry = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        XCTAssertTrue(app.buttons["website-acceleration-manual"].isSelected)
        app.buttons["website-acceleration-automatic"].tap()
        XCTAssertTrue(app.buttons["regional-set-network-environment"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.switches["regional-overseas-enabled"].exists)
        XCTAssertFalse(app.switches["regional-mainland-enabled"].exists)
    }

    func testNetworkRegionSwipeBackDiscardsDraft() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)"]
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }
        let entry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        app.buttons["access-region-source-manual"].tap()
        app.buttons["access-region-mainland"].tap()
        XCTAssertTrue(app.buttons["access-region-confirm"].isEnabled)
        let navigationBar = app.navigationBars["网络环境"]
        XCTAssertTrue(navigationBar.waitForExistence(timeout: 5))
        XCTAssertTrue(navigationBar.buttons["access-region-cancel"].exists)
        XCTAssertTrue(navigationBar.buttons["access-region-confirm"].exists)
        XCTAssertFalse(navigationBar.buttons["BackButton"].exists)
        let navigationFrame = navigationBar.frame
        XCTAssertGreaterThan(navigationFrame.width, 0)
        capture("网络环境-侧滑前", app)
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "网络环境-侧滑前界面层级"
        hierarchy.lifetime = .keepAlways
        add(hierarchy)
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let y = min(navigationFrame.maxY + 80, app.frame.maxY - 60) - app.frame.minY
        let start = origin.withOffset(CGVector(dx: navigationFrame.minX + 2 - app.frame.minX, dy: y))
        let end = origin.withOffset(CGVector(dx: navigationFrame.minX + navigationFrame.width * 0.8 - app.frame.minX, dy: y))
        start.press(forDuration: 0.05, thenDragTo: end)
        XCTAssertTrue(navigationBar.waitForNonExistence(timeout: 5))
        XCTAssertTrue(entry.waitForExistence(timeout: 5))
        entry.tap()
        XCTAssertTrue(app.buttons["access-region-source-automatic"].isSelected)
        app.buttons["access-region-source-manual"].tap()
        XCTAssertFalse(app.buttons["access-region-mainland"].isSelected)
    }

    func testSuccessfulRegionPreviewDoesNotChangeSavedRegionWhenCancelled() {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--ui-testing-settings", "-AppleLanguages", "(zh-Hans)"]
        app.launchEnvironment["AEGIS_UI_TEST_REGION_SEQUENCE"] = "outsideMainland"
        app.launch()
        enterCategory("network-settings", app)
        defer { app.terminate() }

        let entry = app.buttons["access-region-link"]
        XCTAssertTrue(reveal(entry, app))
        entry.tap()
        app.buttons["access-region-source-manual"].tap()
        app.buttons["access-region-mainland"].tap()
        app.buttons["access-region-confirm"].tap()

        entry.tap()
        app.buttons["access-region-source-automatic"].tap()
        app.buttons["access-region-preview"].tap()
        let preview = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ AND label CONTAINS %@",
                        "access-region-status", "中国大陆以外")
        ).firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 12))
        app.buttons["access-region-cancel"].tap()

        let acceleration = app.buttons["domestic-acceleration-link"]
        XCTAssertTrue(reveal(acceleration, app))
        acceleration.tap()
        XCTAssertTrue(app.buttons["website-acceleration-manual"].isSelected)
        app.buttons["website-acceleration-automatic"].tap()
        XCTAssertTrue(app.switches["regional-overseas-enabled"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.switches["regional-mainland-enabled"].exists)
        openRegionFromAutomatic(app)
        XCTAssertTrue(app.buttons["access-region-source-manual"].isSelected)
        XCTAssertTrue(app.buttons["access-region-mainland"].isSelected)
    }
    #endif

    private func reveal(_ element: XCUIElement, _ app: XCUIApplication, scrollDown: Bool? = nil,
                        dragOffsetX: CGFloat = 0.96, maxDrags: Int = 14) -> Bool {
        _ = element.waitForExistence(timeout: 3)
        for drag in 0...maxDrags {
            // iPad 可同时保留背景表单和前台编辑器，优先选目标所属的列表。
            let lists = app.collectionViews.allElementsBoundByIndex
            let containing = element.exists && !element.identifier.isEmpty
                ? app.collectionViews.containing(.any, identifier: element.identifier).allElementsBoundByIndex : []
            let surface = containing.last ?? lists.last ?? app
            let bounds = surface.frame.intersection(app.frame)
            let top = max(bounds.minY, app.navigationBars.allElementsBoundByIndex.last?.frame.maxY ?? bounds.minY)
            var bottom = bounds.maxY
            // 系统底部搜索栏覆盖列表时，AX 仍可能把被遮住的行报告为可点击。
            let search = app.searchFields.firstMatch
            if search.exists, search.isHittable, search.frame.minY > top {
                bottom = min(bottom, search.frame.minY - 8)
            }
            let frame = element.exists ? element.frame : .null
            if element.exists, element.isHittable {
                if frame.height <= bottom - top {
                    if frame.minY >= top - 1, frame.maxY <= bottom + 1 { return true }
                } else if frame.midY >= top, frame.midY <= bottom { return true }
            }
            guard drag < maxDrags else { break }
            let down = scrollDown ?? (!frame.isNull && !frame.isEmpty && frame.minY < top)
            let height = max(1, bottom - top)
            var distance = height * 0.4
            if !frame.isNull, !frame.isEmpty {
                let clipped = down ? top - frame.minY : frame.maxY - bottom
                if clipped > 0 { distance = min(distance, max(32, clipped + 16)) }
            }
            let origin = app.coordinate(withNormalizedOffset: .zero)
            let startX = bounds.minX + bounds.width * dragOffsetX - app.frame.minX
            let startY = top + height * (down ? 0.3 : 0.7) - app.frame.minY
            let start = origin.withOffset(CGVector(dx: startX, dy: startY))
            let end = origin.withOffset(CGVector(dx: startX, dy: startY + (down ? distance : -distance)))
            if app.frame.width > app.frame.height {
                // 横屏列表较矮，松手前停在落点，避免惯性滚动反复越过目标行。
                start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.15)
            } else {
                start.press(forDuration: 0.1, thenDragTo: end)
            }
        }
        capture("无法定位设置控件", app)
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = "无法定位时的界面层级"
        hierarchy.lifetime = .keepAlways
        add(hierarchy)
        return false
    }

    private func assertInsideWindow(_ element: XCUIElement, _ app: XCUIApplication) {
        XCTAssertGreaterThan(element.frame.width, 0)
        XCTAssertGreaterThanOrEqual(element.frame.minX, app.frame.minX - 1)
        XCTAssertLessThanOrEqual(element.frame.maxX, app.frame.maxX + 1, "控件不得横向溢出：\(element.identifier)")
    }

    private func capture(_ name: String, _ app: XCUIApplication) {
        let screenshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
