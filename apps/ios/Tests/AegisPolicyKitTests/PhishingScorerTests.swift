// 用本地页面快照验证 iOS 与浏览器共享的钓鱼评分和拦截边界。
import XCTest
@testable import AegisPolicyKit

final class PhishingScorerTests: XCTestCase {
    // 局域网仅免除 IP 分，其他风险仍单独参与拦截。
    func testLANLoginKeepsOtherSignals() {
        let url = "http://192.168.50.1/Main_Login.asp"
        let result = PhishingScorer.scoreURL(url)
        XCTAssertEqual(result.score, 22)
        XCTAssertFalse(result.shouldBlock)
        XCTAssertEqual(result.reasons.map(\.code), ["insecure_http", "credential_path"])

        let page = PhishingScorer.assess(PolicyPageSnapshot(
            url: url, title: "Login", textSample: "", forms: 1, passwordFields: 1, crossSiteFormActions: 1
        ))
        XCTAssertEqual(page.score, 67)
        XCTAssertTrue(page.shouldBlock)
        XCTAssertEqual(page.reasons.last?.code, "cross_site_credential_submit")
    }

    // 即使 HTTPS 内网网址是零分，页面上的密码框仍命中原有来源检测。
    func testLANIPBoundariesAndPasswordFields() {
        for host in ["10.0.0.1", "172.16.0.1", "172.31.255.255", "169.254.0.1",
                     "[fc00::1]", "[fdff::1]", "[fe80::1]", "[::ffff:192.168.1.1]"] {
            let url = "https://\(host)/"
            XCTAssertEqual(PhishingScorer.scoreURL(url).score, 0, host)
            let page = PhishingScorer.assess(PolicyPageSnapshot(
                url: url, title: "Login", textSample: "", passwordFields: 1
            ))
            XCTAssertEqual(page.score, 25, host)
            XCTAssertEqual(page.reasons.last?.code, "password_on_risky_origin", host)
        }
        for host in ["172.15.255.255", "172.32.0.0", "192.169.0.1", "100.64.0.1",
                     "[2001:db8::1]", "[::ffff:8.8.8.8]"] {
            let result = PhishingScorer.scoreURL("http://\(host)/login")
            XCTAssertEqual(result.score, 57, host)
            XCTAssertTrue(result.shouldBlock, host)
        }
    }

    func testBlocksBrandAndSuspiciousTLDOnURLFeatures() {
        let result = PhishingScorer.scoreURL("http://paypal-secure-login.tk/signin")

        XCTAssertEqual(result.score, 70)
        XCTAssertEqual(result.severity, .high)
        XCTAssertTrue(result.shouldBlock)
        XCTAssertEqual(
            result.reasons.map(\.code),
            ["insecure_http", "suspicious_tld", "brand_spoof_host", "credential_path"]
        )
    }

    func testKeepsOrdinaryHTTPSURLLowRisk() {
        let result = PhishingScorer.scoreURL("https://example.com/docs")

        XCTAssertEqual(result.score, 0)
        XCTAssertEqual(result.severity, .low)
        XCTAssertFalse(result.shouldBlock)
        XCTAssertTrue(result.reasons.isEmpty)
    }

    func testDetectsDigitSubstitutionLookalike() {
        let result = PhishingScorer.scoreURL("https://micros0ft.com/")

        XCTAssertEqual(result.score, 40)
        XCTAssertEqual(result.reasons.first?.code, "brand_lookalike_host")
        XCTAssertEqual(result.reasons.first?.detail, "microsoft")
    }

    func testTreatsShortenerAsContextOnly() {
        let result = PhishingScorer.scoreURL("https://bit.ly/example")

        XCTAssertEqual(result.score, 15)
        XCTAssertFalse(result.shouldBlock)
        XCTAssertEqual(result.reasons.first?.code, "shortened_url")
    }

    func testInvalidPortableURLFailsClosed() {
        let result = PhishingScorer.scoreURL("not a valid URL")

        XCTAssertEqual(result.score, 100)
        XCTAssertEqual(result.severity, .critical)
        XCTAssertTrue(result.shouldBlock)
        XCTAssertEqual(result.reasons.first?.code, "invalid_url")
    }

    func testKeepsASCIIPunycodeHostForRiskDetection() {
        let result = PhishingScorer.scoreURL("http://xn--80ak6aa92e.tk/")

        XCTAssertEqual(result.score, 55)
        XCTAssertTrue(result.shouldBlock)
        XCTAssertTrue(result.reasons.contains { $0.code == "punycode_host" })
    }

    func testAllowlistCoversExactHostAndSubdomains() {
        let result = PhishingScorer.scoreURL(
            "http://login.safe.example/signin",
            allowlist: ["safe.example"]
        )

        XCTAssertEqual(result.score, 0)
        XCTAssertFalse(result.shouldBlock)
        XCTAssertEqual(result.reasons.first?.code, "allowlisted")
    }

    func testCrossSiteCredentialSubmissionBlocksCleanLookingPage() {
        let result = PhishingScorer.assess(
            PolicyPageSnapshot(
                url: "https://example.com/login",
                title: "Account login",
                textSample: "Enter your password",
                forms: 1,
                passwordFields: 1,
                crossSiteFormActions: 1
            )
        )

        XCTAssertEqual(result.score, 55)
        XCTAssertTrue(result.shouldBlock)
        XCTAssertEqual(
            result.reasons.map(\.code),
            ["credential_path", "cross_site_credential_submit"]
        )
    }

    func testLocalSafeFeedbackDampensScore() {
        let original = PhishingScorer.assess(
            PolicyPageSnapshot(
                url: "http://evil.tk/login",
                title: "Login",
                textSample: "verify your account",
                passwordFields: 1
            )
        )
        let adjusted = PhishingScorer.applyLocalFeedback(
            original,
            feedbackHosts: ["evil.tk": .safe]
        )

        XCTAssertLessThan(adjusted.score, original.score)
        XCTAssertEqual(adjusted.reasons.last?.code, "local_feedback_safe")
    }
}
