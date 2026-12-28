import Foundation

/// 只在前台、服务器提供强 ETag 且支持字节范围时尝试。各段必须来自同一版本的同一资源。
enum ParallelDownload {
    static let minimumSize: Int64 = 4 * 1024 * 1024
    private static let chunkSize: Int64 = 4 * 1024 * 1024

    static func fetch(_ item: BrowserDownload, to file: URL,
                      progress: @escaping @Sendable (Int64, Int64) async throws -> Void) async throws -> HTTPURLResponse {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 20
        let session = URLSession(configuration: config, delegate: RangeReceiver(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = (item.transferPreferences ?? DownloadTransferPreferences()).request(for: item.currentURL)
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        request.httpMethod = "HEAD"
        let (_, response) = try await session.data(for: request)
        guard let head = response as? HTTPURLResponse, head.statusCode == 200, head.url == item.currentURL,
              let length = head.value(forHTTPHeaderField: "Content-Length").flatMap(Int64.init) else {
            throw URLError(.badServerResponse)
        }
        // 已知超过上限的镜像不再请求正文，即使它也不符合分段条件。
        guard length <= item.maximumBytes else { throw DownloadError.tooLarge }
        guard length >= minimumSize,
              head.value(forHTTPHeaderField: "Accept-Ranges")?.lowercased() == "bytes",
              let tag = head.value(forHTTPHeaderField: "ETag"),
              tag.range(of: #"^"[^"\s]*"$"#, options: .regularExpression) != nil,
              item.expectedSize == nil || item.expectedSize == length else { throw URLError(.badServerResponse) }
        try await progress(0, length)
        try Task.checkCancellation()
        try Data().write(to: file, options: [.withoutOverwriting, .completeFileProtectionUnlessOpen])
        let handle = try FileHandle(forWritingTo: file)
        defer { try? handle.close() }
        request.httpMethod = "GET"
        request.setValue(tag, forHTTPHeaderField: "If-Match")
        let size = min(chunkSize, (length + 3) / 4)
        // 每次最多四个请求。按实际偏移写入，先完成的后半段不会挤占前半段。
        var written: Int64 = 0
        try await withThrowingTaskGroup(of: (Int64, Data).self) { group in
            var offsets = stride(from: Int64(0), to: length, by: Int(size)).makeIterator()
            var pending = 0
            while written < length {
                while pending < 4, let offset = offsets.next() {
                    try Task.checkCancellation()
                    let end = min(offset + size, length) - 1
                    var part = request
                    part.setValue("bytes=\(offset)-\(end)", forHTTPHeaderField: "Range")
                    group.addTask { [part] in
                        let receiver = RangeReceiver { http in
                            http.url == item.currentURL && http.statusCode == 206 &&
                                http.value(forHTTPHeaderField: "Content-Range") == "bytes \(offset)-\(end)/\(length)" &&
                                http.value(forHTTPHeaderField: "ETag") == tag &&
                                (http.value(forHTTPHeaderField: "Content-Encoding") ?? "identity").lowercased() == "identity" &&
                                http.expectedContentLength == end - offset + 1
                        }
                        return (offset, try await receiver.load(part, session: session, count: Int(end - offset + 1)))
                    }
                    pending += 1
                }
                guard let (position, bytes) = try await group.next() else { throw URLError(.badServerResponse) }
                pending -= 1
                try Task.checkCancellation()
                try handle.seek(toOffset: UInt64(position))
                try handle.write(contentsOf: bytes)
                written += Int64(bytes.count)
                try await progress(written, length)
            }
        }
        guard written == length else { throw URLError(.badServerResponse) }
        try handle.synchronize()
        return head
    }

    // 先审核响应头，再接收分片，防止服务器忽略 Range 时并行接收多份完整文件。
    private final class RangeReceiver: NSObject, URLSessionDataDelegate, Sendable {
        private let channel = AsyncThrowingStream<Data, Error>.makeStream()
        private let accepts: @Sendable (HTTPURLResponse) -> Bool

        init(accepts: @escaping @Sendable (HTTPURLResponse) -> Bool = { _ in true }) {
            self.accepts = accepts
        }

        func load(_ request: URLRequest, session: URLSession, count: Int) async throws -> Data {
            let task = session.dataTask(with: request)
            task.delegate = self
            task.resume()
            defer { task.cancel() }
            var result = Data(capacity: count)
            for try await chunk in channel.stream {
                guard chunk.count <= count - result.count else { throw URLError(.badServerResponse) }
                result.append(chunk)
            }
            try Task.checkCancellation()
            guard result.count == count else { throw URLError(.badServerResponse) }
            return result
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
            guard let http = response as? HTTPURLResponse, accepts(http) else {
                completionHandler(.cancel)
                return
            }
            completionHandler(.allow)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            channel.continuation.yield(data)
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
            channel.continuation.finish(throwing: error)
        }
    }
}
