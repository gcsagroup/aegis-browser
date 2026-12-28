import AegisPolicyKit
import Foundation

public enum ReadingTranslation {
    public static func preparedText(_ text: String) throws -> String {
        guard !text.isEmpty, text.count <= 24_000 else { throw ModelClientError.tooLarge }
        let scan = PIIScanner.scan(text)
        guard !scan.blocked else { throw ModelClientError.sensitiveData }
        return scan.redacted
    }

    public static func decode(_ output: String) throws -> String {
        struct Reply: Decodable { let translation: String }
        guard output.utf8.count <= 200_000, let data = output.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              Set(object.keys) == ["translation"],
              let value = try? JSONDecoder().decode(Reply.self, from: data),
              !value.translation.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              value.translation.count <= 48_000 else { throw ModelClientError.invalidResponse }
        return value.translation
    }
}

extension ReadingTranslation {
    /// 仅在每一个原文节点都能按顺序取得非空译文时才写回网页。
    public static func decodeSegments(_ output: String, count: Int) throws -> [String] {
        guard count > 0, output.utf8.count <= 200_000 else { throw ModelClientError.invalidResponse }
        // 只接受完整包裹在单个代码块内的 JSON，保留原有字段、段数和内容校验。
        var text = output.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("```") {
            let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            guard lines.count >= 3, ["```json", "```"].contains(lines[0].lowercased()),
                  lines.last == "```" else { throw ModelClientError.invalidResponse }
            text = lines.dropFirst().dropLast().joined(separator: "\n")
        }
        guard let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              Set(object.keys) == ["translations"], let segments = object["translations"] as? [String] else { throw ModelClientError.invalidResponse }
        return try validatedSegments(segments, count: count)
    }

    public static func validatedSegments(_ segments: [String], count: Int) throws -> [String] {
        guard count > 0, segments.count == count, segments.reduce(0, { $0 + $1.count }) <= 48_000,
              segments.allSatisfy({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
        else { throw ModelClientError.invalidResponse }
        return segments
    }
}

/// 只接受用户当次确认的脱敏文本。密钥不写入地址、持久化配置或浏览器会话。
public enum GooglePageTranslation {
    public static let batchSize = 128

    static func request(_ segments: [String], target: String, key: String) throws -> URLRequest {
        guard (1...batchSize).contains(segments.count), !key.isEmpty,
              key.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") })
        else { throw ModelClientError.unauthorized }
        var request = URLRequest(url: URL(string: "https://translation.googleapis.com/language/translate/v2")!,
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue(key, forHTTPHeaderField: "X-Goog-Api-Key")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["q": segments, "target": target, "format": "text"])
        return request
    }

    static func decode(_ data: Data, count: Int) throws -> [String] {
        struct Reply: Decodable {
            struct Results: Decodable {
                struct Entry: Decodable { let translatedText: String }
                let translations: [Entry]
            }
            let data: Results
        }
        guard data.count <= 400_000 else { throw ModelClientError.invalidResponse }
        let reply = try JSONDecoder().decode(Reply.self, from: data)
        return try ReadingTranslation.validatedSegments(reply.data.translations.map(\.translatedText), count: count)
    }

    public static func translate(_ segments: [String], target: String, key: String) async throws -> [String] {
        let request = try request(segments, target: target, key: key)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        let session = URLSession(configuration: configuration, delegate: ModelRedirectGuard(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw ModelClientError.invalidResponse }
        return try decode(data, count: segments.count)
    }
}
