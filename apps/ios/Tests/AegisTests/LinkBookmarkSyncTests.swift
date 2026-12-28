import BrowserKit
import CryptoKit
import XCTest
@testable import Aegis

@MainActor
final class LinkBookmarkSyncTests: XCTestCase {
    // 门户开发端口只用于开发包默认值，不能作为正式包来源。
    func testPortalIsFixedOriginAndDevelopmentIsExplicit() async throws {
        for value in ["", "http://localhost:5276", "http://portal.example",
                      "https://user@portal.example", "https://portal.example/login",
                      "https://portal.example#other", "https://portal.example?test", "https://127.0.0.1"] {
            XCTAssertNil(LinkBookmarkPortal.portal(value, development: false))
        }
        XCTAssertEqual(LinkBookmarkPortal.portal("", development: true)?.absoluteString, "http://localhost:5276")
        XCTAssertEqual(LinkBookmarkPortal.portal("https://portal.example:443", development: false)?.absoluteString,
                       "https://portal.example")
    }

    func testDesktopV2EnvelopeBindsPortalAccountAndCollection() async throws {
        let secret = Data(repeating: 7, count: 32)
        let salt = Data(repeating: 3, count: 16)
        let nonce = try AES.GCM.Nonce(data: Data(repeating: 5, count: 12))
        let payload = Data(#"{"bar":[],"other":[],"mobile":[]}"#.utf8)
        let binding = Data(#"["aegis-link-v1","https://portal.example","a-1","bookmark_tree"]"#.utf8)
        let key = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: salt,
                                         info: binding, outputByteCount: 32)
        let box = try AES.GCM.seal(payload, using: key, nonce: nonce, authenticating: binding)
        var bytes = Data([2]) + salt
        bytes.append(try XCTUnwrap(box.combined))
        let cipher = try LinkBookmarkCipher(origin: "https://portal.example", account: "a-1",
                                            base64: secret.base64EncodedString())
        let other = try LinkBookmarkCipher(origin: "https://portal.example", account: "a-2",
                                           base64: secret.base64EncodedString())
        let otherOrigin = try LinkBookmarkCipher(origin: "https://other.example", account: "a-1",
                                                 base64: secret.base64EncodedString())
        XCTAssertEqual(try cipher.open(bytes.base64EncodedString()), payload)
        XCTAssertEqual(try cipher.open(cipher.seal(payload)), payload)
        XCTAssertThrowsError(try other.open(bytes.base64EncodedString()))
        XCTAssertThrowsError(try otherOrigin.open(bytes.base64EncodedString()))
        bytes[30] ^= 1
        XCTAssertThrowsError(try cipher.open(bytes.base64EncodedString()))
        bytes[0] = 1
        XCTAssertThrowsError(try cipher.open(bytes.base64EncodedString())) { error in
            guard case LinkSyncFailure.legacy = error else { return XCTFail("旧版信封必须阻止覆盖") }
        }
        bytes[0] = 3
        XCTAssertThrowsError(try cipher.open(bytes.base64EncodedString()))
        XCTAssertThrowsError(try cipher.seal(Data(count: 2 * 1024 * 1024)))
    }

    func testSelectionIsAdditiveAndPreservesDesktopFolders() async throws {
        let cloud = BrowserBookmark(title: "云端", url: "https://cloud.example/item")
        let local = BrowserBookmark(title: "本地", url: "https://local.example/")
        let skipped = BrowserBookmark(title: "不传", url: "https://a:b@local.example/")
        let item = LinkBookmarkTree.Item(id: cloud.id.uuidString.lowercased(), title: cloud.title,
                                         url: cloud.url, children: nil)
        var tree = LinkBookmarkTree()
        tree.bar = [.init(id: UUID().uuidString.lowercased(), title: "目录", url: nil, children: [item])]
        tree.other = [.init(id: UUID().uuidString.lowercased(), title: "脚本", url: "javascript:void(0)", children: nil)]
        let plan = try tree.preview(local: [local, skipped])
        XCTAssertEqual(plan.upload, [local])
        XCTAssertEqual(plan.download.map(\.id), [cloud.id])
        let merged = tree.appending(plan.upload)
        XCTAssertEqual(merged.other, tree.other)
        XCTAssertEqual(merged.bar, tree.bar)
        XCTAssertEqual(merged.mobile.first?.url, local.url)
        let after = try merged.preview(local: [local, skipped] + plan.download)
        XCTAssertTrue(after.upload.isEmpty && after.download.isEmpty)
        XCTAssertThrowsError(try tree.preview(local: [.init(id: cloud.id, title: "改动", url: local.url)]))
        tree.mobile = [item]
        XCTAssertThrowsError(try tree.preview(local: []))
        let extra = Data(#"{"bar":[],"other":[],"mobile":[],"extra":42}"#.utf8)
        XCTAssertThrowsError(try LinkBookmarkTree.decode(extra))
        XCTAssertEqual(try LinkBookmarkTree.decode(JSONEncoder().encode(merged)), merged)
    }

    func testCommitPerformsLocalCompareAndSwapBeforeMutation() async throws {
        let first = BrowserBookmark(title: "旧", url: "https://example.org/")
        let second = BrowserBookmark(title: "新", url: "https://example.net/")
        let store = BrowserDataStore(persistenceURL: nil, initialBookmarks: [first])
        XCTAssertThrowsError(try store.appendSyncedBookmarks([second], expected: []))
        XCTAssertThrowsError(try store.appendSyncedBookmarks([first], expected: [first]))
        XCTAssertThrowsError(try store.appendSyncedBookmarks(
            [.init(title: "本机", url: "file:///secret")], expected: [first]))
        XCTAssertEqual(store.bookmarks, [first])
        try store.appendSyncedBookmarks([second], expected: [first])
        XCTAssertEqual(store.bookmarks, [first, second])
        XCTAssertThrowsError(try store.appendSyncedBookmarks([second], expected: [first]))
        XCTAssertEqual(store.bookmarks, [first, second])
    }

    func testHistoryUsesExactDesktopMicrosAndRestoresWithoutSecrets() async throws {
        let date = Date(timeIntervalSince1970: 1_700_000_000.123456)
        let first = BrowserHistoryEntry(title: "原记录", url: "https://one.example/", visitedAt: date)
        let key = try XCTUnwrap(LinkHistorySnapshot.key(first))
        XCTAssertEqual(key, "13344473600123456 https://one.example/")
        let cloud = LinkHistorySnapshot(visits: [
            key + "?token=old": "同一访问",
            "13344473600123457 https://two.example/page?q=secret#details": "第二条",
            "13344473600123458 https://user:pass@invalid.example/": "不可导入",
        ])
        let plan = cloud.preview(local: [first])
        XCTAssertTrue(plan.upload.isEmpty)
        XCTAssertEqual(plan.download.map(\.url), ["https://two.example/page"])
        let second = try XCTUnwrap(plan.download.first)
        XCTAssertEqual(LinkHistorySnapshot.key(second), "13344473600123457 https://two.example/page")
        let store = BrowserDataStore(persistenceURL: nil)
        store.record(title: "无痕", url: try XCTUnwrap(URL(string: "https://private.example/")), isPrivate: true)
        XCTAssertTrue(store.history.isEmpty)
        try store.appendSyncedHistory([first], expected: [])
        XCTAssertThrowsError(try store.appendSyncedHistory([second], expected: []))
        XCTAssertEqual(store.history, [first])
        try store.appendSyncedHistory([second], expected: [first])
        XCTAssertTrue(cloud.preview(local: store.history).download.isEmpty)
        XCTAssertTrue(cloud.preview(local: store.history).upload.isEmpty)
    }

    func testCollectionKeysAreIndependentAndUnknownFieldsArePreservedByRefusingWrite() async throws {
        let secret = Data(repeating: 8, count: 32).base64EncodedString()
        let history = try LinkBookmarkCipher(origin: "https://portal.example", account: "user",
                                             base64: secret, kind: .history)
        let reading = try LinkBookmarkCipher(origin: "https://portal.example", account: "user",
                                             base64: secret, kind: .reading)
        let legacy = Data(#"{"visits":{},"tabs":[{"url":"https://example.org/"}]}"#.utf8)
        let wrapped = try history.seal(legacy)
        XCTAssertThrowsError(try reading.open(wrapped))
        XCTAssertEqual(try history.open(wrapped), legacy)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let library = ReadingLibrary(url: folder.appendingPathComponent("test"), key: .init(size: .bits256))
        let store = BrowserDataStore(persistenceURL: nil)
        XCTAssertThrowsError(try LinkTransferPlan(kind: .history, remote: legacy, data: store, library: library))
        let future = Data(#"{"https://example.org/":{"title":"一","read":true,"notes":"不应丢弃"}}"#.utf8)
        XCTAssertThrowsError(try LinkTransferPlan(kind: .reading, remote: future, data: store, library: library))
    }

    func testReadingListOnlyAddsSelectedLinksAndLeavesLibraryPrivate() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let library = ReadingLibrary(url: folder.appendingPathComponent("test"), key: .init(size: .bits256))
        let store = BrowserDataStore(persistenceURL: nil)
        let local = ["https://local.example/": BrowserReadingLink(title: "只传网页"),
                     "https://query.example/?page=2": BrowserReadingLink(title: "本机分页"),
                     "https://shared.example/": BrowserReadingLink(title: "本机标题"),
                     "https://skip.example/": BrowserReadingLink(title: "不勾选")]
        try library.replaceReadingList(local, expected: [:])
        let remote = ["https://cloud.example/": BrowserReadingLink(title: "桌面", read: true),
                      "https://fragment.example/#chapter": BrowserReadingLink(title: "章节"),
                      "https://other.example/": BrowserReadingLink(title: "不下载"),
                      "https://page.example/?page=3": BrowserReadingLink(title: "云端分页"),
                      "https://shared.example/": BrowserReadingLink(title: "云端标题", read: true),
                      "https://token.example/?token=hidden": BrowserReadingLink(title: "敏感网址")]
        let plan = try LinkTransferPlan(kind: .reading, remote: JSONEncoder().encode(remote),
                                        data: store, library: library)
        XCTAssertEqual(plan.upload.map(\.url), ["https://local.example/", "https://skip.example/"])
        XCTAssertEqual(plan.download.map(\.url), ["https://cloud.example/", "https://other.example/"])
        let sent = try plan.encode(plan.upload.filter { $0.url == "https://local.example/" })
        let merged = try JSONDecoder().decode(LinkTransferPlan.Links.self, from: sent)
        XCTAssertEqual(merged, remote.merging(["https://local.example/": .init(title: "只传网页")]) { old, _ in old })
        let received = plan.download.filter { $0.url == "https://cloud.example/" }
        try plan.apply(received, data: store, library: library)
        XCTAssertEqual(try library.readingList(), local.merging([
            "https://cloud.example/": .init(title: "桌面", read: true)
        ]) { old, _ in old })
        XCTAssertThrowsError(try plan.apply(received, data: store, library: library))
        XCTAssertThrowsError(try plan.check(data: store, library: library, adding: 1))
        XCTAssertNil(try Data(contentsOf: library.readingListURL).range(of: Data("https://cloud.example/".utf8)))
        XCTAssertTrue(library.records.isEmpty && store.bookmarks.isEmpty && store.history.isEmpty)
    }
}

#if targetEnvironment(simulator)
extension LinkBookmarkSyncTests {
    // 与本机的 JS 桌面解密器往返，服务启动命令见 apps/browser/tests/enhancements/link-loopback-fixture.mjs。
    // 每个模拟器只发送独立随机生成的临时 Cookie，不接触系统账号、正常浏览资料或正式门户。
    func testLoopbackPortalThreeCollectionsConflictAndLogout() async throws {
        let origin = try XCTUnwrap(LinkBookmarkPortal.portal("http://127.0.0.1:18768", development: true))
        func client() throws -> LinkBookmarkPortal {
            let cookie = try XCTUnwrap(HTTPCookie(properties: [
                .domain: "127.0.0.1", .path: "/", .name: "aegis_test_session", .value: UUID().uuidString,
            ]))
            return LinkBookmarkPortal(origin: origin, cookies: [cookie])
        }
        let first = try client()
        let other = try client()
        defer { first.cancel(); other.cancel() }
        let account: LinkBookmarkPortal.User
        do {
            account = try await first.verify()
        } catch let error as URLError where error.code == .cannotConnectToHost {
            throw XCTSkip("此用例需要在本机启动 link-loopback-fixture.mjs")
        }
        let secondAccount = try await other.verify()
        XCTAssertNotEqual(account.principal.id, secondAccount.principal.id)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let source = BrowserDataStore(persistenceURL: nil, initialBookmarks: [
            BrowserBookmark(title: "收藏", url: "https://book.example/"),
        ])
        let receiver = BrowserDataStore(persistenceURL: nil)
        let library = ReadingLibrary(url: folder.appendingPathComponent("source"), key: .init(size: .bits256))
        let received = ReadingLibrary(url: folder.appendingPathComponent("receiver"), key: .init(size: .bits256))
        source.record(title: "历史", url: try XCTUnwrap(URL(string: "https://history.example/?token=test#part")),
                      isPrivate: false)
        source.record(title: "无痕", url: try XCTUnwrap(URL(string: "https://private.example/")), isPrivate: true)
        let links = ["https://reading.example/": BrowserReadingLink(title: "阅读", read: true)]
        try library.replaceReadingList(links, expected: [:])

        for kind in [LinkCollection.bookmarks, .history, .reading] {
            let initial = try await first.read(account, kind: kind)
            XCTAssertEqual(initial.version, 0)
            XCTAssertNil(initial.bytes)
            let local = try LinkTransferPlan(kind: kind, remote: initial.bytes, data: source, library: library)
            XCTAssertEqual(local.upload.count, 1)
            let payload = try local.encode(local.upload)
            try await first.write(payload, kind: kind, expected: initial.version, user: account)
            do {
                try await first.write(payload, kind: kind, expected: initial.version, user: account)
                XCTFail("旧预览不能覆盖已经提交的版本")
            } catch LinkSyncFailure.changed {}
            let remote = try await first.read(account, kind: kind)
            XCTAssertEqual(remote.version, 1)
            let inbound = try LinkTransferPlan(kind: kind, remote: remote.bytes, data: receiver, library: received)
            XCTAssertEqual(inbound.download.count, 1)
            try inbound.check(data: receiver, library: received, adding: inbound.download.count)
            try inbound.apply(inbound.download, data: receiver, library: received)
            let stable = try LinkTransferPlan(kind: kind, remote: remote.bytes, data: receiver, library: received)
            XCTAssertTrue(stable.download.isEmpty && stable.upload.isEmpty)
            let separate = try await other.read(secondAccount, kind: kind)
            XCTAssertEqual(separate.version, 0)
            XCTAssertNil(separate.bytes)
        }
        XCTAssertEqual(receiver.bookmarks.map(\.url), ["https://book.example/"])
        XCTAssertEqual(receiver.history.map(\.url), ["https://history.example/"])
        XCTAssertEqual(try received.readingList(), links)
        XCTAssertTrue(received.records.isEmpty)
        try await first.logout(account)
        do {
            _ = try await first.read(account, kind: .bookmarks)
            XCTFail("退出后不能使用旧凭据继续读取")
        } catch LinkSyncFailure.account {}
        let active = try await other.verify()
        XCTAssertEqual(active.principal.id, secondAccount.principal.id)
        try await other.logout(active)
    }
}
#endif
