import AgentKit
import CryptoKit
import SwiftUI
import UIKit
import XCTest
@testable import Aegis
@testable import BrowserKit

@MainActor
final class InterfaceRegressionTests: XCTestCase {
    func testAccentContrastInBothAppearancesAndIncreasedContrast() {
        func luminance(_ color: UIColor, _ traits: UITraitCollection) -> Double {
            var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
            XCTAssertTrue(color.resolvedColor(with: traits).getRed(&red, green: &green, blue: &blue, alpha: &alpha))
            func linear(_ component: CGFloat) -> Double {
                let value = Double(component)
                return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
        }
        for style in [UIUserInterfaceStyle.light, .dark] {
            for contrast in [UIAccessibilityContrast.normal, .high] {
                let traits = UITraitCollection { traits in
                    traits.userInterfaceStyle = style
                    traits.accessibilityContrast = contrast
                }
                for background in [UIColor.systemBackground, .systemGroupedBackground, .secondarySystemGroupedBackground] {
                    let accent = luminance(UIColor(Color.browserAccent), traits)
                    let surface = luminance(background, traits)
                    XCTAssertGreaterThanOrEqual((max(accent, surface) + 0.05) / (min(accent, surface) + 0.05), 4.5)
                }
                XCTAssertGreaterThanOrEqual(1.05 / (luminance(UIColor(Color.browserAction), traits) + 0.05), 4.5)
            }
        }
    }

    func testSidebarFollowsAvailableWidthAndTextSize() {
        for width in [CGFloat(320), 390, 507, 699, 700, 820, 1194] {
            XCTAssertEqual(DirectoryPresentationSize.showsSidebar(width: width, idiom: .pad, textSize: .large), width >= 700)
            XCTAssertFalse(DirectoryPresentationSize.showsSidebar(width: width, idiom: .pad, textSize: .accessibility5))
            XCTAssertFalse(DirectoryPresentationSize.showsSidebar(width: width, idiom: .phone, textSize: .large))
        }
    }

    func testTranslatedInterfaceTablesMatchAcrossAllAppLanguages() throws {
        let locales = ["zh-Hans", "zh-Hant", "en", "de", "es", "fr", "id", "it", "ja", "ko", "ms", "pt", "th", "vi"]
        var expected = Set<String>()
        for locale in locales {
            let path = try XCTUnwrap(Bundle.main.path(forResource: locale, ofType: "lproj"))
            let data = try Data(contentsOf: URL(fileURLWithPath: path).appendingPathComponent("Interface.strings"))
            let table = try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: String])
            XCTAssertNotNil(table["查看代码差异"])
            XCTAssertNotNil(table["截取可见区域"])
            XCTAssertNotNil(table["希望我做什么？"])
            XCTAssertNotNil(table["网络与代理"])
            if expected.isEmpty { expected = Set(table.keys) }
            XCTAssertEqual(Set(table.keys), expected, locale)
            XCTAssertTrue(table.values.allSatisfy { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }, locale)
        }
    }

    func testCompiledSpecializedTablesUseAppLanguageOrExplicitEnglishFallback() throws {
        func values(_ name: String, _ locale: String) throws -> [String: String] {
            let path = try XCTUnwrap(Bundle.main.path(forResource: locale, ofType: "lproj"))
            let url = URL(fileURLWithPath: path).appendingPathComponent(name + ".strings")
            let data = try Data(contentsOf: url)
            return try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: String])
        }
        for name in ["BTDownloads", "AccessTestNode", "LinkBookmarkSync", "UIExtras"] {
            let english = try values(name, "en")
            XCTAssertFalse(english.isEmpty)
            for family in Aegis.AegisLanguageFamily.allCases {
                let language = family.rawValue
                let own = try values(name, language)
                let snapshot = Aegis.AegisLocalizationSnapshot.resolve(
                    family: family, preferences: ["zh-CN"], systemLocale: Locale(identifier: "zh_CN"))
                XCTAssertEqual(Set(own.keys), Set(english.keys), "\(name)/\(language)")
                for (key, fallback) in english {
                    let chosen = Aegis.AegisLocalization.resourceLocalization(
                        in: .main, snapshot: snapshot, key: key, table: name)
                    XCTAssertEqual(chosen, own[key] == nil ? "en" : language, "\(name)/\(language)/\(key)")
                    XCTAssertFalse((own[key] ?? fallback).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    func testSupplementalMessagesKeepDynamicContentAndTranslateLabels() {
        let german = Aegis.AegisLocalizationSnapshot.resolve(
            family: .de, preferences: ["zh-CN"], systemLocale: Locale(identifier: "de_DE"))
        let english = Aegis.AegisLocalizationSnapshot.resolve(
            family: .en, preferences: ["en-GB"], systemLocale: Locale(identifier: "en_GB"))
        XCTAssertEqual(Aegis.AegisLocalization.additional("整页截图", snapshot: german), "Ganze Seite aufnehmen")
        let index = 2, title = "用户原文", page = "用户内容 %@"
        XCTAssertEqual(Aegis.AegisLocalization.additional("来源 [\(index)]：\(title)\n\(page)", snapshot: english),
                       "Source [2]: 用户原文\n用户内容 %@")
        XCTAssertEqual(Aegis.AegisLocalization.additional("收藏中存在重复 ID：\(title)", snapshot: english),
                       "Duplicate bookmark ID: 用户原文")
    }

    func testScreenshotMasksAreBakedIntoCroppedPixelsAndCanBeUndone() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        let image = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 20), format: format).image { renderer in
            UIColor.white.setFill()
            renderer.fill(CGRect(x: 0, y: 0, width: 20, height: 20))
        }
        let capture = WebpageCaptureItem(image: image, recognizesText: false, visibleOnly: true)
        let crop = CGRect(x: 0.25, y: 0.25, width: 0.5, height: 0.5)
        let masks = [CGRect(x: 0.15, y: 0.15, width: 0.3, height: 0.3), CGRect(x: 0.61, y: 0.51, width: 0.3, height: 0.4)]
        let bitmap = try XCTUnwrap(capture.rendered(crop: crop, masks: masks)?.cgImage)
        XCTAssertEqual(bitmap.width, 20)
        XCTAssertEqual(bitmap.height, 20)
        func rgba(_ bitmap: CGImage, _ x: Int, _ y: Int) throws -> [UInt8] {
            let sample = try XCTUnwrap(bitmap.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)))
            var pixel = [UInt8](repeating: 0, count: 4)
            try pixel.withUnsafeMutableBytes { buffer in
                let context = try XCTUnwrap(CGContext(data: buffer.baseAddress, width: 1, height: 1,
                    bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue))
                context.draw(sample, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            }
            return pixel
        }
        XCTAssertEqual(try rgba(bitmap, 2, 2), [0, 0, 0, 255])
        XCTAssertEqual(try rgba(bitmap, 17, 16), [0, 0, 0, 255])
        XCTAssertEqual(try rgba(bitmap, 9, 9), [255, 255, 255, 255])
        let restored = try XCTUnwrap(capture.rendered(crop: crop, masks: [])?.cgImage)
        XCTAssertEqual(try rgba(restored, 2, 2), [255, 255, 255, 255])
    }

    func testScriptComparisonShowsOnlyModifiedLinesAndTheirPositions() {
        let old = "header\nold\nshared\nremove\nend"
        let current = "header\nnew\nshared\nend"
        let diff = ScriptComparison.changes(before: old, after: current)
        XCTAssertTrue(diff.contains("- 2  old"))
        XCTAssertTrue(diff.contains("+ 2  new"))
        XCTAssertTrue(diff.contains("- 4  remove"))
        XCTAssertFalse(diff.contains("shared"))
        XCTAssertEqual(ScriptComparison.changes(before: old, after: old), "")
        let long = String(repeating: "let item = true\n", count: 900)
        XCTAssertTrue(ScriptComparison.changes(before: old, after: long).contains("+ 900  let item = true"))
    }

    func testSettingsDirectoryAndSearchTargets() {
        XCTAssertEqual(SettingsDestination.categories.count, 9)
        XCTAssertEqual(Set(SettingsDestination.allCases.map(\.id)).count, SettingsDestination.allCases.count)
        XCTAssertEqual(SettingsDestination.matches("磁力"), [.addTorrent, .torrentPreferences])
        XCTAssertEqual(SettingsDestination.matches(" "), SettingsDestination.categories)
        for query in ["UserJS", "脚本", "腳本", "USER.JS"] {
            XCTAssertEqual(SettingsDestination.matches(query).first, .scripts)
        }
        for query in ["密钥", "API Key", "金鑰", "密鑰"] {
            XCTAssertEqual(SettingsDestination.matches(query).first, .model)
        }
        XCTAssertEqual(SettingsDestination.matches("嚴格指紋").first, .fingerprint)
        XCTAssertEqual(SettingsDestination.matches("实验功能").first, .fingerprint)
        XCTAssertEqual(SettingsDestination.matches("图片识字").first, .ocr)
        XCTAssertEqual(SettingsDestination.matches("OCR").first, .ocr)
        XCTAssertEqual(SettingsDestination.matches("Markdown").first, .markdown)
        XCTAssertEqual(SettingsDestination.matches("代理").first, .network)
        XCTAssertTrue(SettingsDestination.matches("没有此设置_404").isEmpty)
        XCTAssertTrue(SettingsDestination.allCases.allSatisfy { SettingsDestination.categories.contains($0.category) })
    }

    func testLanguageShowsActualRegionOnly() {
        let locale = Locale(identifier: "zh-Hans")
        XCTAssertTrue(siteLanguageDisplay("en-US", locale: locale).hasSuffix(" · en-US"))
        XCTAssertTrue(siteLanguageDisplay("en-GB", locale: locale).hasSuffix(" · en-GB"))
        XCTAssertFalse(siteLanguageDisplay("en", locale: locale).contains("US"))
        XCTAssertTrue(siteLanguageDisplay("zh-Hant-HK", locale: locale).hasSuffix(" · zh-Hant-HK"))
    }

    func testLateModelLookupCannotOverrideAnotherEndpointOrUsePriorCredential() async throws {
        for fails in [true, false] {
            let started = expectation(description: "等待旧服务")
            var pending: CheckedContinuation<[String], any Error>?
            var sent: [String] = []
            let first = ModelConfiguration(endpoint: "https://one.test/v1")
            let second = ModelConfiguration(endpoint: "https://two.test/v1")
            let connection = ModelConnection(credential: { $0.credentialAccount == first.credentialAccount ? "first" : "" }) { target, key in
                sent.append(key)
                if target == first {
                    return try await withCheckedThrowingContinuation { reply in pending = reply; started.fulfill() }
                }
                return ["current"]
            }
            connection.load(first)
            XCTAssertTrue(connection.hasSavedKey)
            XCTAssertEqual(connection.key, "")
            connection.detect()
            let old = try XCTUnwrap(connection.operation)
            await fulfillment(of: [started], timeout: 2)
            connection.update(\.endpoint, second.endpoint)
            XCTAssertFalse(connection.hasSavedKey)
            XCTAssertFalse(connection.busy)
            connection.detect()
            let active = try XCTUnwrap(connection.operation)
            await active.value
            XCTAssertEqual(connection.models, ["current"])
            let status = connection.message
            if fails { pending?.resume(throwing: ModelClientError.offline) }
            else { pending?.resume(returning: ["stale"]) }
            await old.value
            XCTAssertEqual(connection.message, status)
            XCTAssertEqual(connection.models, ["current"])
            XCTAssertEqual(connection.configuration.model, "current")
            XCTAssertEqual(sent, ["first", ""])
        }
    }

    func testKeyProviderAndCancellationInvalidateModelLookup() async throws {
        let connection = ModelConnection(credential: { _ in "" }) { _, _ in ["wrong"] }
        connection.load(ModelConfiguration(endpoint: "https://one.test/v1"))
        for index in 0..<3 {
            connection.detect()
            let operation = try XCTUnwrap(connection.operation)
            XCTAssertTrue(connection.busy)
            switch index {
            case 0: connection.updateKey("changed")
            case 1: connection.update(\.provider, .gemini)
            default: connection.cancel()
            }
            await operation.value
            XCTAssertFalse(connection.busy)
            XCTAssertTrue(connection.models.isEmpty)
            XCTAssertNil(connection.message)
        }
        XCTAssertTrue(connection.key.isEmpty)
        XCTAssertTrue(connection.dirty)
    }

    func testAdmissionChecksAgeAndMapWithoutApplyingAdultPriceToAChild() throws {
        let source = """
        Tickets cost $23.75 per adult. Children under 12 enter free.
        Visitors aged 12 and under receive a free pocket map.
        """
        let question = "Can a visitor aged 12 enter free and get a free map Cite both rules in Chinese"
        let review = try XCTUnwrap(AdmissionEvidence.read(source: source, question: question))
        XCTAssertEqual(review.age, 12)
        XCTAssertEqual(review.canCollectMap, true)
        let original = """
        不能免费入场，但可以拿到免费地图。

        依据原文：
        1）“Children under 12 enter free.”——即未满12岁免费入场；12岁不属于“未满12岁”，所以要买票，票价为“Tickets cost $23.75 per adult.”中的23.75美元（该句只提到成人票价，未说明12岁游客适用的其他票价类别）。
        2）“Visitors aged 12 and under receive a free pocket map.”——即12岁及以下可获免费口袋地图；12岁包含在内，因此可以领取。
        """
        XCTAssertTrue(review.unverifiedPrice(in: original))
        XCTAssertTrue(review.unverifiedPrice(in: "要购票，票价为23.75美元。"))
        XCTAssertFalse(review.unverifiedPrice(in: "12 岁票价未说明。成人票价为 23.75 美元。"))
        XCTAssertFalse(review.unverifiedPrice(in: "Tickets cost $23.75 per adult."))
        XCTAssertFalse(review.unverifiedPrice(in: """
        总价为 23.75 美元。

        依据原文：“Tickets cost $23.75 per adult. Children under 12 enter free.”

        成人 23.75 美元；11 岁属于“未满 12 岁”，免费入场，故合计 23.75 美元。
        """))
        XCTAssertNil(AdmissionEvidence.read(source: source, question: "一位成人和 11 岁的孩子合计多少钱？"))
        XCTAssertNil(AdmissionEvidence.read(source: source, question: "11 岁可以领地图吗？"))
        XCTAssertNil(AdmissionEvidence.read(source: source + " Children pay $8.", question: question))
        XCTAssertNil(AdmissionEvidence.read(source: source + " Except on Mondays.", question: question))
        XCTAssertNil(AdmissionEvidence.read(source: source.replacingOccurrences(of: "under 12", with: "12 and under"), question: question))
        let alternate = source.replacingOccurrences(of: "aged 12 and under", with: "aged under 12")
        XCTAssertEqual(AdmissionEvidence.read(source: alternate, question: question)?.canCollectMap, false)
    }

    func testAccessibleVenueTermsStayScoped() {
        XCTAssertEqual(PageTranslationView.venueTranslation("请在入口索取可访问的路线图。",
            source: "Ask at the entrance for an audio guide or an accessible route map.", traditional: false),
            "请在入口索取无障碍路线图。")
        XCTAssertEqual(PageTranslationView.venueTranslation("入口地图标出可进入的出口。",
            source: "A map at the main entrance shows the lifts, restrooms and accessible exits.", traditional: false),
            "入口地图标出无障碍出口。")
        XCTAssertEqual(PageTranslationView.venueTranslation("文件可访问。", source: "This file is accessible.",
            traditional: false), "文件可访问。")
        XCTAssertEqual(PageTranslationView.venueTranslation("可访问的路线图", source: "An accessible route map file.",
            traditional: false), "可访问的路线图")
    }

    func testAgeNoteRequiresMatchingUnambiguousSource() {
        let source = "Tickets cost $18.50 per adult. Children under 12 enter free."
        let answer = "原文 under 12。12 岁以下儿童免票，11 岁符合，刚满 12 岁和 13 岁不符合。"
        XCTAssertEqual(AgeBoundary.checked(source: source, answer: answer), .exclusive(12))
        XCTAssertEqual(AgeBoundary.checked(source: "Visitors 9 and under enter free.", answer: "9 岁及以下免票。"), .inclusive(9))
        XCTAssertNil(AgeBoundary.checked(source: source, answer: "未满 13 岁免费。"))
        XCTAssertNil(AgeBoundary.checked(source: source, answer: "under 12 意思是未满 13 岁。"))
        XCTAssertNil(AgeBoundary.checked(source: source, answer: "周一咖啡馆不营业。"))
        for ambiguous in ["Children under 12 do not enter free.", "Children under 12 enter free except on Fridays.",
                          source + " Not valid on Sunday.", source + " Children under 8 ride free.",
                          source + " Ages 12–16 pay half.", "Tickets under 12 dollars are available."] {
            XCTAssertNil(AgeBoundary.checked(source: ambiguous, answer: answer), ambiguous)
        }
    }

    func testOneModelIsSelectedOnceAndManualEntrySurvivesDetection() async throws {
        let connection = ModelConnection(credential: { _ in "" }) { _, _ in ["available"] }
        connection.load(ModelConfiguration(endpoint: "https://one.test/v1"))
        connection.detect()
        await connection.operation?.value
        XCTAssertTrue(connection.matchedSingleModel)
        XCTAssertEqual(connection.configuration.model, "available")
        connection.update(\.model, "manual")
        connection.detect()
        await connection.operation?.value
        XCTAssertFalse(connection.matchedSingleModel)
        XCTAssertEqual(connection.configuration.model, "manual")
    }

    func testEmptyModelListLeavesManualChoiceEditable() async throws {
        let connection = ModelConnection(credential: { _ in "" }) { _, _ in [] }
        connection.load(ModelConfiguration(endpoint: "https://one.test/v1"))
        connection.detect()
        let task = try XCTUnwrap(connection.operation)
        await task.value
        XCTAssertFalse(connection.busy)
        XCTAssertTrue(connection.models.isEmpty)
        XCTAssertNotNil(connection.message)
        connection.update(\.model, "manual")
        XCTAssertEqual(connection.configuration.model, "manual")
    }

    func testPersistedHistoryDoesNotMixExplicitPrivateSavesWithNormalTasks() throws {
        let storeURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: storeURL) }
        let key = SymmetricKey(size: .bits256)
        let tasks = AssistantTaskStore(url: storeURL, key: key)
        let normal = try tasks.begin(goal: "普通", sources: [])
        let saved = try tasks.saveCompletedReport(goal: "私密", sources: [], report: "用户主动保存")
        let restored = AssistantTaskStore(url: storeURL, key: key)
        XCTAssertEqual(restored.records.filter { $0.visible(inPrivateMode: false) }.map(\.id), [normal])
        XCTAssertEqual(restored.records.filter { $0.visible(inPrivateMode: true) }.map(\.id), [saved])
    }

    func testTemplatesPreserveDraftAndDoNotSend() {
        let model = PageAssistantModel()
        model.goal = "原本的需求"
        model.applyTemplate("翻译")
        XCTAssertEqual(model.goal, "原本的需求\n翻译")
        model.undoTemplate()
        XCTAssertEqual(model.goal, "原本的需求")
        model.applyTemplate("比较", replacing: true)
        XCTAssertEqual(model.goal, "比较")
        model.undoTemplate()
        XCTAssertEqual(model.goal, "原本的需求")
        XCTAssertNil(model.consent)
        XCTAssertNil(model.lifetime.operation)
    }

    func testStartPageSendsOnlyReviewedQuestionAndNeverReadsPage() async throws {
        let session = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { session.closeWindow() }
        let storeURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: storeURL) }
        let tasks = AssistantTaskStore(url: storeURL, key: SymmetricKey(size: .bits256))
        let settings = BrowserSettings()
        var count = 0
        let model = PageAssistantModel(lifetime: AssistantOperationLifetime(applicationIsActive: { true }),
            credential: { _ in "" }, readPage: { _, _ in
                XCTFail("内部页不应进入读取流程")
                throw PageSnapshotError.unavailable
            }, stream: { _, _, _, sources, _, _ in
                XCTAssertTrue(sources.isEmpty)
                count += 1
                return "回答"
            })
        model.attach(browser: session, settings: settings, tasks: tasks)
        let tab = try XCTUnwrap(session.activeTab)
        XCTAssertFalse(PageAssistantModel.supports(tab))
        model.select(tab.id, included: true)
        XCTAssertTrue(model.selected.isEmpty)
        model.readPages()
        XCTAssertNil(model.lifetime.operation)
        model.requestConsent()
        XCTAssertNil(model.consent)
        model.goal = "测试 user@example.com"
        model.requestConsent()
        let approved = try XCTUnwrap(model.consent)
        XCTAssertTrue(approved.sources.isEmpty)
        XCTAssertFalse(approved.preview.contains("user@example.com"))
        let client = ModelClient(configuration: ModelConfiguration(endpoint: "https://model.test/v1", model: "test"), key: "")
        let request = try client.completionRequest(goal: approved.goal, sources: approved.sourceTexts, language: "zh-Hans")
        let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        let messages = try XCTUnwrap(payload["messages"] as? [[String: String]])
        XCTAssertEqual(messages.last?["content"], approved.preview)
        XCTAssertTrue(messages.first?["content"]?.contains("没有提供网页") == true)
        model.dismissConsent()
        model.send()
        XCTAssertEqual(count, 0)
        model.requestConsent()
        model.send()
        let task = try XCTUnwrap(model.lifetime.operation)
        await task.value
        XCTAssertEqual(count, 1)
        XCTAssertEqual(model.output, "回答")
        XCTAssertEqual(tasks.records.first?.sources, [])
        XCTAssertEqual(tasks.records.first?.goal, approved.preview)
        XCTAssertFalse(tasks.records.contains { $0.goal.contains("user@example.com") })
        model.goal = "token=" + String(repeating: "x", count: 20)
        model.requestConsent()
        XCTAssertNil(model.consent)
        model.send()
        XCTAssertEqual(count, 1)
        XCTAssertEqual(tasks.records.count, 1)
    }

    func testSinglePreviewAndFreshQuestionNeverForwardHistory() async throws {
        let session = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { session.closeWindow() }
        let storeURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: storeURL) }
        let tasks = AssistantTaskStore(url: storeURL, key: SymmetricKey(size: .bits256))
        let settings = BrowserSettings()
        let tab = session.newTab()
        tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://example.test/visit")!)
        tab.commitPendingMainFrameForTests()
        tab.stop()
        let original = "Under 12 enter free except on Sundays. 12 and under do not pay on Fridays. Adult $18.50."
        let answer = "未满 12 岁免票，周日除外。周五包括 12 岁。成人 $18.50。[1]"
        var count = 0
        let model = PageAssistantModel(lifetime: AssistantOperationLifetime(applicationIsActive: { true }),
            credential: { _ in "" }, readPage: { tab, _ in
                PageSnapshot(id: tab.id, navigationEpoch: tab.navigationEpoch, url: tab.url!,
                             title: "Tickets", text: original, capturedAt: Date(), truncated: false)
            }, stream: { _, _, _, sources, _, _ in
                count += 1
                XCTAssertTrue(sources.first?.contains(original) == true)
                return answer
            })
        model.attach(browser: session, settings: settings, tasks: tasks)
        model.goal = "第一个问题 user@example.com"
        model.readPages(thenPreview: true)
        await model.lifetime.operation?.value
        let proposal = try XCTUnwrap(model.consent)
        XCTAssertFalse(proposal.preview.contains("user@example.com"))
        XCTAssertTrue(proposal.preview.contains(original))
        let client = ModelClient(configuration: ModelConfiguration(endpoint: "https://model.test/v1", model: "test"), key: "")
        let request = try client.completionRequest(goal: proposal.goal, sources: proposal.sourceTexts, language: "zh-Hans")
        let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
        let messages = try XCTUnwrap(payload["messages"] as? [[String: String]])
        XCTAssertEqual(messages.last?["content"], proposal.preview)
        XCTAssertTrue(messages.first?["content"]?.contains("N and under") == true)
        XCTAssertTrue(messages.first?["content"]?.contains("不符合免票条件不代表适用成人票价") == true)
        model.dismissConsent()
        XCTAssertEqual(model.status, PageAssistantModel.draftStatus)
        XCTAssertTrue(model.awaitingConfirmation)
        model.send()
        XCTAssertEqual(count, 0)
        XCTAssertEqual(model.goal, "第一个问题 user@example.com")
        model.requestConsent()
        model.send()
        model.send()
        await model.lifetime.operation?.value
        XCTAssertEqual(count, 1)
        XCTAssertEqual(model.output, answer)
        model.beginQuestion(keepingSources: true)
        XCTAssertEqual(model.selected, [tab.id])
        XCTAssertTrue(model.goal.isEmpty && model.output.isEmpty && model.snapshots.isEmpty)
        XCTAssertEqual(model.previousAnswer, answer)
        model.goal = "第二个问题"
        model.readPages(thenPreview: true)
        await model.lifetime.operation?.value
        let next = try XCTUnwrap(model.consent)
        XCTAssertFalse(next.preview.contains(answer) || next.preview.contains("第一个问题"))
        XCTAssertTrue(next.preview.contains("第二个问题") && next.preview.contains(original))
        model.send()
        await model.lifetime.operation?.value
        model.beginQuestion(keepingSources: false)
        XCTAssertTrue(model.selected.isEmpty && model.goal.isEmpty && model.previousAnswer.isEmpty)
        XCTAssertNil(model.consent)
        XCTAssertEqual(count, 2)
    }

    func testQuestionOnlyRevokesTheReadPreviewAndKeepsDraft() async throws {
        let session = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { session.closeWindow() }
        let storeURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: storeURL) }
        let tasks = AssistantTaskStore(url: storeURL, key: SymmetricKey(size: .bits256))
        let settings = BrowserSettings()
        let tab = session.newTab()
        tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://example.test/visit")!)
        tab.commitPendingMainFrameForTests()
        tab.stop()
        let model = PageAssistantModel(lifetime: AssistantOperationLifetime(applicationIsActive: { true }),
            credential: { _ in "" }, readPage: { tab, _ in
                PageSnapshot(id: tab.id, navigationEpoch: tab.navigationEpoch, url: tab.url!,
                             title: "Title", text: "Page-only details", capturedAt: Date(), truncated: false)
            })
        model.attach(browser: session, settings: settings, tasks: tasks)
        model.goal = "保留这条问题"
        model.readPages()
        let read = try XCTUnwrap(model.lifetime.operation)
        await read.value
        model.requestConsent()
        XCTAssertTrue(try XCTUnwrap(model.consent).preview.contains("Page-only details"))
        model.clearSelection()
        XCTAssertNil(model.consent)
        XCTAssertTrue(model.snapshots.isEmpty && model.selected.isEmpty)
        model.requestConsent()
        let preview = try XCTUnwrap(model.consent)
        XCTAssertEqual(preview.goal, "保留这条问题")
        XCTAssertTrue(preview.sources.isEmpty)
        XCTAssertFalse(preview.preview.contains("Page-only details"))
        XCTAssertTrue(tasks.records.isEmpty)
    }

    func testMixedSourcesSkipSensitiveAndSixthSelectionPreservesAnswer() async throws {
        let session = BrowserSession(dataStore: BrowserDataStore(persistenceURL: nil))
        defer { session.closeWindow() }
        let storeURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: storeURL) }
        let tasks = AssistantTaskStore(url: storeURL, key: SymmetricKey(size: .bits256))
        let settings = BrowserSettings()
        let tabs = (0..<6).map { index -> BrowserTab in
            let tab = session.newTab()
            tab.adoptPolicyMainFrameNavigationForTests(url: URL(string: "https://example.test/\(index)")!)
            tab.commitPendingMainFrameForTests()
            tab.stop()
            return tab
        }
        let model = PageAssistantModel(lifetime: AssistantOperationLifetime(applicationIsActive: { true }),
            credential: { _ in "" }, readPage: { tab, _ in
                if tab === tabs[1] { throw PageSnapshotError.sensitive }
                return PageSnapshot(id: tab.id, navigationEpoch: tab.navigationEpoch, url: tab.url!,
                                    title: "Title", text: "Source", capturedAt: Date(), truncated: false)
            }, stream: { _, _, _, sources, _, _ in
                XCTAssertEqual(sources.count, 4)
                return "回答 [1]"
            })
        model.attach(browser: session, settings: settings, tasks: tasks)
        model.select(tabs[5].id, included: false)
        for tab in tabs.prefix(5) { model.select(tab.id, included: true) }
        XCTAssertEqual(model.selected.count, 5)
        model.goal = "保留提问"
        model.readPages()
        let read = try XCTUnwrap(model.lifetime.operation)
        await read.value
        XCTAssertEqual(model.snapshots.count, 4)
        XCTAssertNotNil(model.skipped[tabs[1].id])
        XCTAssertTrue(model.awaitingConfirmation)
        XCTAssertTrue(tasks.records.isEmpty)
        model.requestConsent()
        model.removePendingSources()
        XCTAssertTrue(model.selected.isEmpty)
        XCTAssertTrue(model.snapshots.isEmpty)
        XCTAssertFalse(model.awaitingConfirmation)
        XCTAssertNil(model.consent)
        XCTAssertEqual(model.goal, "保留提问")
        XCTAssertTrue(tasks.records.isEmpty)
        for tab in tabs.prefix(5) { model.select(tab.id, included: true) }
        model.readPages()
        let retry = try XCTUnwrap(model.lifetime.operation)
        await retry.value
        model.requestConsent()
        model.send()
        XCTAssertFalse(model.awaitingConfirmation)
        let task = try XCTUnwrap(model.lifetime.operation)
        await task.value
        XCTAssertTrue(model.outputComplete)
        let previous = model.snapshots
        model.requestConsent()
        for _ in 0..<3 { model.select(tabs[5].id, included: true) }
        XCTAssertEqual(model.selected, Set(tabs.prefix(5).map(\.id)))
        XCTAssertEqual(model.goal, "保留提问")
        XCTAssertEqual(model.output, "回答 [1]")
        XCTAssertEqual(model.snapshots, previous)
        XCTAssertNotNil(model.consent)
        model.select(tabs[0].id, included: false)
        XCTAssertNil(model.consent)
        XCTAssertTrue(model.snapshots.isEmpty)
    }
}
