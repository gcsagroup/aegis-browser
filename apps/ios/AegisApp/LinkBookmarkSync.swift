import BrowserKit
import CryptoKit
import Foundation

enum LinkCollection: String, Sendable {
    case bookmarks = "bookmark_tree"
    case history = "history_tabs"
    case reading = "reading_list"
}

enum LinkSyncFailure: Error {
    case account, changed, invalid, legacy, limit, network
}

/// 与桌面端 account_crypto.js 的 v2 信封互通。密钥仅在本次预览或提交期间使用。
struct LinkBookmarkCipher {
    private let master: SymmetricKey
    private let binding: Data
    private static let limit = 2 * 1024 * 1024

    init(origin: String, account: String, base64: String, kind: LinkCollection = .bookmarks) throws {
        guard let bytes = Data(base64Encoded: base64), bytes.count == 32 else { throw LinkSyncFailure.invalid }
        master = SymmetricKey(data: bytes)
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        binding = try encoder.encode(["aegis-link-v1", origin, account, kind.rawValue])
    }

    private func key(salt: Data) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: master, salt: salt, info: binding, outputByteCount: 32)
    }

    func seal(_ cleartext: Data) throws -> String {
        guard cleartext.count <= Self.limit - 45 else { throw LinkSyncFailure.limit }
        let salt = SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }
        let box = try AES.GCM.seal(cleartext, using: key(salt: salt), authenticating: binding)
        guard let combined = box.combined else { throw LinkSyncFailure.invalid }
        return (Data([2]) + salt + combined).base64EncodedString()
    }

    func open(_ encoded: String) throws -> Data {
        guard encoded.utf8.count <= 4 * ((Self.limit + 2) / 3),
              let bytes = Data(base64Encoded: encoded), (46...Self.limit).contains(bytes.count)
        else { throw LinkSyncFailure.invalid }
        guard bytes.first != 1 else { throw LinkSyncFailure.legacy }
        guard bytes.first == 2 else { throw LinkSyncFailure.invalid }
        let box = try AES.GCM.SealedBox(combined: Data(bytes.dropFirst(17)))
        return try AES.GCM.open(box, using: key(salt: bytes.subdata(in: 1..<17)), authenticating: binding)
    }
}

struct LinkBookmarkTree: Codable, Equatable, Sendable {
    struct Item: Codable, Equatable, Sendable {
        let id: String
        let title: String
        let url: String?
        let children: [Item]?
    }

    var bar: [Item] = []
    var other: [Item] = []
    var mobile: [Item] = []

    // Chromium 的永久根、托管根和历史同步错误 UUID，不能由云端条目占用。
    private static let reserved: Set<String> = [
        "2509a7dc-215d-52f7-a429-8d80431c6c75", "0bc5d13f-2cba-5d74-951f-3f233fe6c908",
        "82b081ec-3dd3-529c-8475-ab6c344590dd", "4cf2e351-0e85-532b-bb37-df045d8f8d0f",
        "323123f4-9381-5aee-80e6-ea5fca2f7672", "da39a3ee-5e6b-fb0d-b255-bfef95601890",
    ]

    static func decode(_ input: Data) throws -> Self {
        let tree = try JSONDecoder().decode(Self.self, from: input)
        // 旧客户端无法无损保留的扩展字段必须拒绝，不能在写回时静默删除。
        let original = try JSONSerialization.jsonObject(with: input) as? NSDictionary
        let copy = try JSONSerialization.jsonObject(with: JSONEncoder().encode(tree)) as? NSDictionary
        guard let original, let copy, original == copy else { throw LinkSyncFailure.invalid }
        return tree
    }

    static func webURL(_ value: String) -> Bool {
        guard let url = URL(string: value, encodingInvalidCharacters: false),
              let scheme = url.scheme?.lowercased(), ["https", "http"].contains(scheme),
              url.host?.isEmpty == false, url.user == nil, url.password == nil else { return false }
        return true
    }

    /// iOS 仅有一个平铺收藏列表。读取三个根但不改动原有目录、顺序、重复项或未选择的本机资料。
    func preview(local: [BrowserBookmark]) throws -> (upload: [BrowserBookmark], download: [BrowserBookmark]) {
        var cloudIDs = [UUID: Item]()
        var cloudURLs = Set<String>()
        var localURLs = Set(local.map(\.url))
        var upload = [BrowserBookmark]()
        var download = [BrowserBookmark]()
        func visit(_ rows: [Item], depth: Int) throws {
            guard depth <= 128 else { throw LinkSyncFailure.invalid }
            for row in rows {
                guard let uuid = UUID(uuidString: row.id), uuid.uuidString.lowercased() == row.id,
                      !Self.reserved.contains(row.id), row.title.utf8.count <= 65_536, cloudIDs.count < 50_000,
                      cloudIDs.updateValue(row, forKey: uuid) == nil,
                      (row.children == nil) != (row.url == nil) else { throw LinkSyncFailure.invalid }
                if let children = row.children {
                    try visit(children, depth: depth + 1)
                } else if let url = row.url {
                    cloudURLs.insert(url)
                    if Self.webURL(url), localURLs.insert(url).inserted {
                        download.append(BrowserBookmark(id: uuid, title: row.title, url: url))
                    }
                }
            }
        }
        for root in [bar, other, mobile] { try visit(root, depth: 0) }
        var localIDs = Set<UUID>()
        for row in local {
            guard !Self.reserved.contains(row.id.uuidString.lowercased()), localIDs.insert(row.id).inserted
            else { throw LinkSyncFailure.invalid }
            if let prior = cloudIDs[row.id] {
                guard prior.url == row.url else { throw LinkSyncFailure.changed }
            } else if Self.webURL(row.url), row.title.utf8.count <= 65_536, cloudURLs.insert(row.url).inserted {
                upload.append(row)
            }
        }
        guard cloudIDs.count + upload.count <= 50_000 else { throw LinkSyncFailure.limit }
        return (upload, download)
    }

    func appending(_ additions: [BrowserBookmark]) -> Self {
        var tree = self
        tree.mobile += additions.map {
            Item(id: $0.id.uuidString.lowercased(), title: $0.title, url: $0.url, children: nil)
        }
        return tree
    }
}

/// 固定来源、禁止重定向及缓存。每次进入页面仅使用本次登录的临时会话。
private final class LinkNoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class LinkBookmarkPortal: Sendable {
    struct User: Decodable, Sendable {
        struct Principal: Decodable, Sendable { let id: String; let email: String; let kind: String }
        let principal: Principal
        let csrf_token: String
    }
    struct Collection: Decodable, Sendable {
        let version: Int64
        let envelope: String?
    }
    private struct Response<T: Decodable>: Decodable { let data: T }
    private struct AccountKey: Decodable { let key: String }
    private struct Write: Encodable { let expected_version: Int64; let envelope: String }
    private let origin: URL
    private let session: URLSession
    private let path = "/api/v1/me/browser-sync/"

    // 仅开发包未指定来源时使用本机 Aegis Link 门户，正式包仍须显式配置 HTTPS 域名。
    static func portal(_ raw: String, development: Bool) -> URL? {
        let value = raw.isEmpty && development ? "http://localhost:5276" : raw
        guard let url = URL(string: value, encodingInvalidCharacters: false),
              let host = url.host, host == host.lowercased(),
              url.user == nil, url.password == nil, url.path.isEmpty, url.query == nil, url.fragment == nil,
              (1...65535).contains(url.port ?? 443),
              value == (url.scheme ?? "") + "://" + host + (url.port.map { ":\($0)" } ?? "")
        else { return nil }
        if (url.scheme == "https" && url.port == 443) || (url.scheme == "http" && url.port == 80) {
            return portal((url.scheme ?? "") + "://" + host, development: development)
        }
        if development && ["localhost", "127.0.0.1"].contains(host) && ["http", "https"].contains(url.scheme ?? "") {
            return url
        }
        guard url.scheme == "https", host.count <= 253,
              host.wholeMatch(of: /(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}/) != nil,
              !host.hasSuffix(".localhost") else { return nil }
        return url
    }

    init(origin: URL, cookies: [HTTPCookie]) {
        self.origin = origin
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage?.setCookies(cookies, for: origin, mainDocumentURL: origin)
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 25
        config.timeoutIntervalForResource = 45
        session = URLSession(configuration: config, delegate: LinkNoRedirect(), delegateQueue: nil)
    }

    func cancel() { session.invalidateAndCancel() }

    private func request(_ path: String, user: User? = nil, method: String = "GET", body: Data? = nil) async throws -> Data {
        try Task.checkCancellation()
        guard let url = URL(string: path, relativeTo: origin)?.absoluteURL else { throw LinkSyncFailure.invalid }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        if let user {
            request.setValue(user.principal.id, forHTTPHeaderField: "X-Aegis-Browser-Account")
            if method != "GET" {
                request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin")
                request.setValue(user.csrf_token, forHTTPHeaderField: "X-CSRF-Token")
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = body ?? Data("{}".utf8)
            }
        }
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.url == url else { throw LinkSyncFailure.network }
        switch http.statusCode {
        case 200: break
        case 401, 403: throw LinkSyncFailure.account
        case 409: throw LinkSyncFailure.changed
        default: throw LinkSyncFailure.network
        }
        var result = Data()
        for try await byte in bytes {
            guard result.count < 3 * 1024 * 1024 else { throw LinkSyncFailure.limit }
            result.append(byte)
        }
        return result
    }

    private func payload<T: Decodable>(_ data: Data) throws -> T {
        try JSONDecoder().decode(Response<T>.self, from: data).data
    }

    func verify() async throws -> User {
        let user: User = try payload(await request("/api/v1/auth/session"))
        guard user.principal.kind == "user", !user.principal.email.isEmpty,
              !user.principal.id.isEmpty, !user.csrf_token.isEmpty,
              [user.principal.id, user.csrf_token].allSatisfy({ $0.utf8.allSatisfy { (33...126).contains($0) } })
        else { throw LinkSyncFailure.account }
        return user
    }

    func logout(_ user: User) async throws {
        _ = try await request("/api/v1/auth/logout", user: user, method: "POST")
    }

    private func cipher(for user: User, kind: LinkCollection) async throws -> LinkBookmarkCipher {
        let accountKey: AccountKey = try payload(await request(path + "key", user: user, method: "POST"))
        return try LinkBookmarkCipher(origin: origin.absoluteString, account: user.principal.id, base64: accountKey.key, kind: kind)
    }

    func read(_ user: User, kind: LinkCollection) async throws -> (bytes: Data?, version: Int64) {
        let snapshot: Collection = try payload(await request(path + kind.rawValue, user: user))
        guard snapshot.version >= 0 else { throw LinkSyncFailure.invalid }
        if snapshot.version == 0 {
            guard snapshot.envelope?.isEmpty != false else { throw LinkSyncFailure.invalid }
            if kind == .bookmarks {
                let legacy: Collection = try payload(await request(path + "bookmarks", user: user))
                guard legacy.version == 0, legacy.envelope?.isEmpty != false else { throw LinkSyncFailure.legacy }
            }
            return (nil, 0)
        }
        guard let envelope = snapshot.envelope else { throw LinkSyncFailure.invalid }
        let key = try await cipher(for: user, kind: kind)
        return (try key.open(envelope), snapshot.version)
    }

    func write(_ clear: Data, kind: LinkCollection, expected: Int64, user: User) async throws {
        guard expected >= 0, expected < Int64.max else { throw LinkSyncFailure.limit }
        let key = try await cipher(for: user, kind: kind)
        let update = try Write(expected_version: expected, envelope: key.seal(clear))
        let result: Collection = try payload(await request(path + kind.rawValue, user: user,
                                                           method: "PUT", body: JSONEncoder().encode(update)))
        guard result.version == expected + 1 else { throw LinkSyncFailure.changed }
    }
}

struct LinkHistorySnapshot: Codable, Sendable {
    var visits: [String: String] = [:]

    // Chromium 的访问标识是从 1601 年起的整数微秒，绝不能先将完整值转成 Double。
    private static let offset: Int64 = 11_644_473_600_000_000

    static func key(_ entry: BrowserHistoryEntry) -> String? {
        let seconds = entry.visitedAt.timeIntervalSince1970
        guard (0...Date().timeIntervalSince1970 + 300).contains(seconds),
              LinkBookmarkTree.webURL(entry.url), let url = URL(string: entry.url),
              url.query == nil, url.fragment == nil else { return nil }
        let ticks = Int64((seconds * 1_000_000).rounded()) + offset
        return String(ticks) + " " + entry.url
    }

    /// 下载时沿用本机历史规则。查询参数、片段、标签页和设备信息不落盘。
    static func entry(_ key: String, title: String) -> BrowserHistoryEntry? {
        guard let index = key.firstIndex(of: " "), let ticks = Int64(key[..<index]),
              ticks >= offset, title.utf8.count <= 65_536 else { return nil }
        let when = Date(timeIntervalSince1970: Double(ticks - offset) / 1_000_000)
        let address = String(key[key.index(after: index)...])
        guard when <= Date().addingTimeInterval(300), LinkBookmarkTree.webURL(address),
              var parts = URLComponents(string: address) else { return nil }
        parts.query = nil
        parts.fragment = nil
        guard let safe = parts.url else { return nil }
        return BrowserHistoryEntry(title: title, url: safe.absoluteString, visitedAt: when)
    }

    func preview(local: [BrowserHistoryEntry]) -> (upload: [BrowserHistoryEntry], download: [BrowserHistoryEntry]) {
        var seen = Set(local.compactMap(Self.key))
        var cloud = Set<String>()
        let additions = visits.keys.sorted().compactMap { key -> BrowserHistoryEntry? in
            guard let title = visits[key], let row = Self.entry(key, title: title),
                  let safeKey = Self.key(row) else { return nil }
            cloud.insert(safeKey)
            return seen.insert(safeKey).inserted ? row : nil
        }
        let upload = local.filter { row in
            guard let key = Self.key(row), row.title.utf8.count <= 65_536 else { return false }
            return cloud.insert(key).inserted
        }
        return (upload, additions.sorted { $0.visitedAt > $1.visitedAt })
    }
}

struct LinkTransferRow: Identifiable, Sendable {
    let id: String
    let title: String
    let url: String
    var visit: BrowserHistoryEntry?
    var bookmark: BrowserBookmark?
    var link: BrowserReadingLink?

    static func bookmarkRow(_ item: BrowserBookmark) -> Self {
        Self(id: item.id.uuidString, title: item.title, url: item.url, bookmark: item)
    }

    static func historyRow(_ item: BrowserHistoryEntry) -> Self {
        Self(id: item.id.uuidString, title: item.title, url: item.url, visit: item)
    }

    @MainActor
    static func readingRow(_ url: String, value: BrowserReadingLink) -> Self? {
        guard LinkBookmarkTree.webURL(url), value.title.utf8.count <= 65_536,
              let address = URL(string: url), address.query == nil, address.fragment == nil,
              WorkspaceStore.persistableURLs([address]).first?.absoluteString == url
        else { return nil }
        return Self(id: url, title: value.title, url: url, link: value)
    }
}

@MainActor
struct LinkTransferPlan {
    typealias Links = [String: BrowserReadingLink]
    enum Source {
        case bookmarks([BrowserBookmark], LinkBookmarkTree)
        case history([BrowserHistoryEntry], LinkHistorySnapshot)
        case reading(Links, Links)
    }

    let source: Source
    let upload: [LinkTransferRow]
    let download: [LinkTransferRow]

    private static func decode<T: Codable>(_ data: Data?, empty: T) throws -> T {
        guard let data else { return empty }
        let value = try JSONDecoder().decode(T.self, from: data)
        let old = try JSONSerialization.jsonObject(with: data) as? NSDictionary
        let new = try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? NSDictionary
        guard let old, let new, old == new else { throw LinkSyncFailure.legacy }
        return value
    }

    init(kind: LinkCollection, remote: Data?, data: BrowserDataStore, library: ReadingLibrary) throws {
        switch kind {
        case .bookmarks:
            let cloud = try remote.map(LinkBookmarkTree.decode) ?? LinkBookmarkTree()
            let diff = try cloud.preview(local: data.bookmarks)
            source = .bookmarks(data.bookmarks, cloud)
            upload = diff.upload.map(LinkTransferRow.bookmarkRow)
            download = diff.download.map(LinkTransferRow.bookmarkRow)
        case .history:
            let cloud = try Self.decode(remote, empty: LinkHistorySnapshot())
            let diff = cloud.preview(local: data.history)
            source = .history(data.history, cloud)
            upload = diff.upload.map(LinkTransferRow.historyRow)
            download = diff.download.map(LinkTransferRow.historyRow)
        case .reading:
            let local = try library.readingList()
            let cloud = try Self.decode(remote, empty: Links())
            source = .reading(local, cloud)
            upload = local.keys.sorted().compactMap { key in
                guard cloud[key] == nil, let value = local[key] else { return nil }
                return .readingRow(key, value: value)
            }
            download = cloud.keys.sorted().compactMap { key in
                guard local[key] == nil, let value = cloud[key] else { return nil }
                return .readingRow(key, value: value)
            }
        }
    }

    func check(data: BrowserDataStore, library: ReadingLibrary, adding count: Int) throws {
        switch source {
        case .bookmarks(let before, _):
            guard before == data.bookmarks else { throw LinkSyncFailure.changed }
        case .history(let before, _):
            guard before == data.history else { throw LinkSyncFailure.changed }
            guard count + before.count <= 500 else { throw LinkSyncFailure.limit }
        case .reading(let before, _):
            guard try before == library.readingList() else { throw LinkSyncFailure.changed }
        }
    }

    func encode(_ rows: [LinkTransferRow]) throws -> Data {
        switch source {
        case .bookmarks(_, let cloud):
            return try JSONEncoder().encode(cloud.appending(rows.compactMap(\.bookmark)))
        case .history(_, var cloud):
            for row in rows {
                guard let entry = row.visit, let key = LinkHistorySnapshot.key(entry) else { throw LinkSyncFailure.invalid }
                cloud.visits[key] = row.title
            }
            return try JSONEncoder().encode(cloud)
        case .reading(_, var cloud):
            for row in rows { cloud[row.url] = row.link }
            return try JSONEncoder().encode(cloud)
        }
    }

    func apply(_ rows: [LinkTransferRow], data: BrowserDataStore, library: ReadingLibrary) throws {
        guard !rows.isEmpty else { return }
        switch source {
        case .bookmarks(let before, _):
            try data.appendSyncedBookmarks(rows.compactMap(\.bookmark), expected: before)
        case .history(let before, _):
            try data.appendSyncedHistory(rows.compactMap(\.visit), expected: before)
        case .reading(let before, _):
            var after = before
            for row in rows { after[row.url] = row.link }
            try library.replaceReadingList(after, expected: before)
        }
    }
}
