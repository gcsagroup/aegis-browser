import AccessKit
import CryptoKit
import Foundation

/// Only the latest release metadata and its two canonical, tag-bound assets
/// can enter admission. A fresh session has no browser or account state.
struct AccessGeoSiteUpdateTransport: Sendable {
    enum Result: Sendable {
        case candidate(AccessGeoSiteAdmission.Candidate, etag: String?)
        case notModified(etag: String?)
        case verifiedRelease(AccessGeoSiteAdmission.Receipt, etag: String?)
    }

    enum Progress: Sendable, Equatable {
        case checking
        case downloading(received: Int, total: Int)
        case verifying
    }

    enum Failure: Error, Equatable {
        case invalidURL, redirect, response, encoding, length, digest, deadline
        case status(Int), network(Int), range
    }

    typealias Authentication = @Sendable (URLAuthenticationChallenge)
        -> (URLSession.AuthChallengeDisposition, URLCredential?)

    private struct Source: Sendable {
        let metadataURL: URL
        var requestAssetURL: @Sendable (URL) -> URL = { $0 }
        var allowsCDN: @Sendable (URL) -> Bool
        var canonicalMetadata: @Sendable (Data) throws -> Data = { $0 }
        var authenticate: Authentication = { challenge in
            challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
                ? (.performDefaultHandling, nil) : (.cancelAuthenticationChallenge, nil)
        }
    }

    private let source: Source
    private let budget: Duration
    private static let requestIdleTimeout: TimeInterval = 30
    private static let databaseResourceTimeout: TimeInterval = 5 * 60
    private static let refreshBudget: Duration = .seconds(6 * 60)

    init() {
        source = Source(metadataURL: AccessGeoSiteAdmission.metadataURL, allowsCDN: { url in
            url.host(percentEncoded: true) == "release-assets.githubusercontent.com" && url.port == nil
        })
        budget = Self.refreshBudget
    }

#if DEBUG && targetEnvironment(simulator)
    init(metadataURL: URL, assetURL: @escaping @Sendable (URL) -> URL, cdnOrigin: URL,
         canonicalMetadata: @escaping @Sendable (Data) throws -> Data, authenticate: @escaping Authentication,
         budget: Duration? = nil) {
        source = Source(metadataURL: metadataURL, requestAssetURL: assetURL, allowsCDN: {
            $0.host(percentEncoded: true) == cdnOrigin.host(percentEncoded: true) && $0.port == cdnOrigin.port
        }, canonicalMetadata: canonicalMetadata, authenticate: authenticate)
        self.budget = budget ?? Self.refreshBudget
    }
#endif

    func load(etag: String?, highWater: AccessGeoSiteAdmission.Receipt?, now: Date,
              includeOverseas: Bool = false, download: AccessGeoSiteDownload? = nil,
              verifiedReceipt: AccessGeoSiteAdmission.Receipt? = nil,
              allowsReceipt: @escaping @Sendable (AccessGeoSiteAdmission.Receipt) -> Bool = { _ in true },
              progress: @escaping @Sendable (Progress) -> Void = { _ in },
              onLateAdmission: @Sendable (AccessGeoSiteAdmission.Candidate) async -> Void = { _ in }) async throws -> Result {
        try await withThrowingTaskGroup(of: Result.self) { work in
            work.addTask {
                try await loadRelease(etag: etag, highWater: highWater, now: now, includeOverseas: includeOverseas,
                                      download: download, verifiedReceipt: verifiedReceipt,
                                      allowsReceipt: allowsReceipt, progress: progress)
            }
            work.addTask {
                try await Task.sleep(for: budget)
                throw Failure.deadline
            }
            defer { work.cancelAll() }
            do {
                guard let result = try await work.next() else { throw CancellationError() }
                return result
            } catch {
                work.cancelAll()
                // A worker already in admission can finish after the timer.
                // Its verified result may narrow authorization without publishing.
                while let remaining = await work.nextResult() {
                    if case .success(.candidate(let candidate, _)) = remaining { await onLateAdmission(candidate) }
                }
                throw error
            }
        }
    }

    private func loadRelease(etag: String?, highWater: AccessGeoSiteAdmission.Receipt?, now: Date,
                             includeOverseas: Bool, download: AccessGeoSiteDownload?,
                             verifiedReceipt: AccessGeoSiteAdmission.Receipt?,
                             allowsReceipt: @Sendable (AccessGeoSiteAdmission.Receipt) -> Bool,
                             progress: @escaping @Sendable (Progress) -> Void) async throws -> Result {
        progress(.checking)
        let saved = download?.checkpoint(now: now)
        if saved == nil { try download?.discard() }
        let metadata = try await get(source.metadataURL, etag: saved == nil ? etag : nil,
                                     limit: AccessGeoSiteAdmission.maximumMetadataBytes)
        if metadata.status == 304 {
            guard saved == nil else { throw Failure.response }
            return .notModified(etag: metadata.etag)
        }
        let receipt = try AccessGeoSiteAdmission.metadata(source.canonicalMetadata(metadata.bytes), now: now, highWater: highWater)
        guard allowsReceipt(receipt) else {
            try download?.discard()
            throw Failure.response
        }
        if receipt == verifiedReceipt {
            return .verifiedRelease(receipt, etag: Self.validETag(metadata.etag))
        }
        let pair = try await get(source.requestAssetURL(receipt.checksumURL), asset: receipt.checksum,
                                 limit: AccessGeoSiteAdmission.maximumChecksumBytes)
        try AccessGeoSiteAdmission.validateChecksum(pair.bytes, receipt: receipt)
        let database: Data
        if let download {
            let checkpoint = saved.flatMap { $0.receipt == receipt ? $0 : nil }
            if checkpoint == nil { try download.discard() }
            if checkpoint?.count != receipt.database.byteCount {
                let file = FileTransfer(store: download, receipt: receipt, saved: checkpoint, now: now, progress: progress)
                let url = source.requestAssetURL(receipt.databaseURL)
                do {
                    _ = try await get(url, asset: receipt.database, limit: receipt.database.byteCount, file: file,
                                      resourceTimeout: Self.databaseResourceTimeout)
                } catch Failure.range where checkpoint != nil {
                    try download.discard()
                    _ = try await get(url, asset: receipt.database, limit: receipt.database.byteCount,
                                      file: FileTransfer(store: download, receipt: receipt, saved: nil, now: now, progress: progress),
                                      resourceTimeout: Self.databaseResourceTimeout)
                }
            }
            progress(.verifying)
            database = try download.read(length: receipt.database.byteCount)
        } else {
            database = try await get(source.requestAssetURL(receipt.databaseURL), asset: receipt.database,
                                     limit: AccessGeoSiteAdmission.maximumDatabaseBytes,
                                     resourceTimeout: Self.databaseResourceTimeout).bytes
            progress(.verifying)
        }
        let candidate: AccessGeoSiteAdmission.Candidate
        do {
            candidate = try AccessGeoSiteAdmission.admit(receipt: receipt, database: database,
                                                         checksum: pair.bytes, now: now, highWater: highWater,
                                                         includeOverseas: includeOverseas, allowDomesticFallback: true)
        } catch {
            if !(error is CancellationError) { try download?.discard() }
            throw error
        }
        return .candidate(candidate, etag: Self.validETag(metadata.etag))
    }

    func loadPolicy(at url: URL, limit: Int) async throws -> Data {
        let response = try await get(url, limit: limit)
        guard response.status == 200 else { throw Failure.status(response.status) }
        return response.bytes
    }

    static func validETag(_ value: String?) -> String? {
        guard let value, value.utf8.count <= 256,
              !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        let opaque = value.hasPrefix("W/") ? value.utf8.dropFirst(2) : value.utf8[...]
        guard opaque.count >= 2, opaque.first == 34, opaque.last == 34,
              opaque.dropFirst().dropLast().allSatisfy({ $0 == 33 || (35...126).contains($0) || $0 >= 128 })
        else { return nil }
        return value
    }

    private static func isHTTPS(_ url: URL) -> Bool {
        url.scheme == "https" && url.host(percentEncoded: true) != nil
            && url.user == nil && url.password == nil && url.fragment == nil
    }

    private static func request(_ url: URL, etag: String? = nil, file: FileTransfer? = nil) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: requestIdleTimeout)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        request.setValue("Aegis-GeoSite", forHTTPHeaderField: "User-Agent")
        if let etag = validETag(etag) { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        if let saved = file?.saved, let validator = saved.etag {
            request.setValue("bytes=\(saved.count)-", forHTTPHeaderField: "Range")
            request.setValue(validator, forHTTPHeaderField: "If-Range")
        }
        return request
    }

    private struct Response: Sendable {
        let status: Int
        let bytes: Data
        let etag: String?
    }

    private func get(_ url: URL, etag: String? = nil, asset: AccessGeoSiteAdmission.Asset? = nil,
                     limit: Int, file: FileTransfer? = nil,
                     resourceTimeout: TimeInterval = AccessGeoSiteUpdateTransport.requestIdleTimeout) async throws -> Response {
        guard Self.isHTTPS(url) else { throw Failure.invalidURL }
        try Task.checkCancellation()
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = Self.requestIdleTimeout
        config.timeoutIntervalForResource = resourceTimeout

        let (stream, result) = AsyncThrowingStream<Response, Error>.makeStream(bufferingPolicy: .bufferingNewest(1))
        let receiver = Receiver(url: url, asset: asset, limit: limit, source: source, file: file, result: result)
        let session = URLSession(configuration: config, delegate: receiver, delegateQueue: nil)
        let task = session.dataTask(with: Self.request(url, etag: etag, file: file))
        defer { session.invalidateAndCancel() }
        // Wait for the delegate to finish flushing a partial file before
        // releasing ownership to another update, even when the caller cancels.
        let completion = Task.detached {
            for try await response in stream { return response }
            throw CancellationError()
        }
        return try await withTaskCancellationHandler {
            task.resume()
            let response = try await completion.value
            try Task.checkCancellation()
            return response
        } onCancel: {
            task.cancel()
        }
    }

    private struct FileTransfer: Sendable {
        let store: AccessGeoSiteDownload
        let receipt: AccessGeoSiteAdmission.Receipt
        let saved: AccessGeoSiteDownload.Checkpoint?
        let now: Date
        let progress: @Sendable (Progress) -> Void
    }

    /// Foundation delivers callbacks on the session's serial delegate queue.
    private final class Receiver: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        private let initialURL: URL
        private let asset: AccessGeoSiteAdmission.Asset?
        private let limit: Int
        private let source: Source
        private let result: AsyncThrowingStream<Response, Error>.Continuation
        private let file: FileTransfer?
        private var writer: AccessGeoSiteDownload.Writer?
        private var fileError: (any Error)?
        private var lastProgress: ContinuousClock.Instant?
        private var received = 0
        private var offset = 0
        private var finalURL: URL
        private var failure: Failure?
        private var status: Int?
        private var etag: String?
        private var contentLength: Int?
        private var body = Data()
        private var sha = SHA256()

        init(url: URL, asset: AccessGeoSiteAdmission.Asset?, limit: Int, source: Source, file: FileTransfer?,
             result: AsyncThrowingStream<Response, Error>.Continuation) {
            initialURL = url
            finalURL = url
            self.asset = asset
            self.limit = min(limit, asset?.byteCount ?? limit)
            self.source = source
            self.file = file
            self.result = result
        }

        func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                        completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            let (disposition, credential) = source.authenticate(challenge)
            completionHandler(disposition, credential)
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                        completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            let (disposition, credential) = source.authenticate(challenge)
            completionHandler(disposition, credential)
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            guard asset != nil, finalURL == initialURL, response.url?.absoluteString == initialURL.absoluteString,
                  task.originalRequest?.url?.absoluteString == initialURL.absoluteString,
                  task.originalRequest?.httpMethod == "GET", newRequest.httpMethod == "GET",
                  let target = newRequest.url, AccessGeoSiteUpdateTransport.isHTTPS(target), source.allowsCDN(target)
            else {
                failure = .redirect
                completionHandler(nil)
                return
            }
            finalURL = target
            completionHandler(AccessGeoSiteUpdateTransport.request(target, file: file))
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
            if let rejection = validate(response, task: dataTask) {
                failure = failure ?? rejection
                completionHandler(.cancel)
                return
            }
            do {
                if let file {
                    writer = try file.store.writer(receipt: file.receipt, now: file.now, etag: etag,
                                                   continuing: status == 206 ? file.saved : nil)
                    reportFileProgress(force: true)
                }
                completionHandler(.allow)
            } catch {
                fileError = error
                completionHandler(.cancel)
            }
        }

        private func reportFileProgress(force: Bool = false) {
            guard let file else { return }
            let time = ContinuousClock.now
            guard force || lastProgress.map({ $0.duration(to: time) >= .milliseconds(250) }) != false else { return }
            lastProgress = time
            file.progress(.downloading(received: offset + received, total: limit))
        }

        private func validate(_ response: URLResponse, task: URLSessionTask) -> Failure? {
            guard let http = response as? HTTPURLResponse,
                  response.url?.absoluteString == finalURL.absoluteString,
                  task.currentRequest?.url?.absoluteString == finalURL.absoluteString,
                  task.currentRequest?.httpMethod == "GET" else { return .response }
            let code = http.statusCode
            if let encoding = http.value(forHTTPHeaderField: "Content-Encoding"),
               encoding.caseInsensitiveCompare("identity") != .orderedSame { return .encoding }
            let range = http.value(forHTTPHeaderField: "Content-Range")
            if code == 206, let saved = file?.saved {
                guard range == "bytes \(saved.count)-\(limit - 1)/\(limit)",
                      http.value(forHTTPHeaderField: "ETag") == saved.etag,
                      http.value(forHTTPHeaderField: "Content-Type")?.lowercased().hasPrefix("multipart/") != true
                else { return .range }
                offset = saved.count
            } else {
                if code == 416 && file?.saved != nil { return .range }
                guard code == 200 || (asset == nil && code == 304) else { return .status(code) }
                guard range == nil else { return .response }
            }
            // CFNetwork removes transfer framing before delivering the body.
            if code != 304, let rawLength = http.value(forHTTPHeaderField: "Content-Length") {
                guard rawLength.utf8.allSatisfy({ (48...57).contains($0) }),
                      let length = Int(rawLength), length <= limit - offset,
                      http.value(forHTTPHeaderField: "Transfer-Encoding") == nil else { return .length }
                // An undersized resume response is incompatible with the saved offset.
                if code == 206, length < limit - offset { return .range }
                guard length > 0, asset.map({ $0.byteCount - offset == length }) != false else { return .length }
                contentLength = length
            }
            status = code
            etag = http.value(forHTTPHeaderField: "ETag")
            return nil
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            guard failure == nil, fileError == nil, status == 200 || status == 206,
                  data.count <= limit - offset - received,
                  contentLength.map({ data.count <= $0 - received }) != false else {
                failure = failure ?? .length
                dataTask.cancel()
                return
            }
            do {
                if let writer { try writer.append(data) }
                else {
                    body.append(data)
                    if asset != nil { sha.update(data: data) }
                }
                received += data.count
                reportFileProgress()
            } catch {
                fileError = error
                dataTask.cancel()
            }
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            do {
                if let fileError { throw fileError }
                if let failure { throw failure }
                if let error {
                    let code = (error as NSError).code
                    if code == URLError.cannotDecodeRawData.rawValue { throw Failure.encoding }
                    try writer?.checkpoint()
                    throw Failure.network(code)
                }
                guard let status else { throw Failure.response }
                if let writer {
                    guard offset + received == limit else {
                        try writer.checkpoint()
                        throw Failure.length
                    }
                    try writer.checkpoint(complete: true)
                    reportFileProgress(force: true)
                } else if status == 200 {
                    guard !body.isEmpty, contentLength.map({ $0 == body.count }) != false else { throw Failure.length }
                    if let asset {
                        guard body.count == asset.byteCount else { throw Failure.length }
                        let digest = sha.finalize().map { String(format: "%02x", $0) }.joined()
                        guard digest == asset.sha256 else { throw Failure.digest }
                    }
                } else if !body.isEmpty {
                    throw Failure.length
                }
                writer = nil
                result.yield(Response(status: status, bytes: body, etag: etag))
                result.finish()
            } catch {
                writer = nil
                result.finish(throwing: error)
            }
        }
    }
}

/// The coordinator owns this directory for one update at a time. The receiver
/// writes on its serial delegate queue and closes the file before releasing it.
struct AccessGeoSiteDownload: Sendable {
    struct Checkpoint: Codable, Sendable {
        let version: Int
        let owner: UUID
        let receipt: AccessGeoSiteAdmission.Receipt
        let etag: String?
        let created: Date
        var count: Int
    }

    let directory: URL
    let owner: UUID

    private var dataURL: URL { directory.appendingPathComponent("geosite.part") }
    private var recordURL: URL { directory.appendingPathComponent("checkpoint.json") }

    func checkpoint(now: Date) -> Checkpoint? {
        guard let record = try? FileHandle(forReadingFrom: recordURL) else { return nil }
        defer { try? record.close() }
        guard let bytes = try? record.read(upToCount: 4097), bytes.count <= 4096,
              let saved = try? JSONDecoder().decode(Checkpoint.self, from: bytes),
              saved.version == 1, saved.owner == owner,
              saved.created <= now, now.timeIntervalSince(saved.created) < 86_400,
              (try? saved.receipt.expiry(at: now)) != nil,
              (1...saved.receipt.database.byteCount).contains(saved.count),
              saved.count == saved.receipt.database.byteCount || Self.strongETag(saved.etag) != nil,
              let attributes = try? FileManager.default.attributesOfItem(atPath: dataURL.path),
              attributes[.type] as? FileAttributeType == .typeRegular,
              let size = attributes[.size] as? NSNumber,
              (saved.count...saved.receipt.database.byteCount).contains(size.intValue)
        else { return nil }
        return saved
    }

    func discard() throws {
        try remove(recordURL)
        try remove(dataURL)
    }

    private func remove(_ url: URL) throws {
        do { try FileManager.default.removeItem(at: url) }
        catch let error as CocoaError where error.code == .fileNoSuchFile || error.code == .fileReadNoSuchFile {}
    }

    func read(length: Int) throws -> Data {
        let file = try FileHandle(forReadingFrom: dataURL)
        defer { try? file.close() }
        var bytes = Data()
        while bytes.count <= length, let chunk = try file.read(upToCount: min(length + 1 - bytes.count, 256 * 1024)),
              !chunk.isEmpty {
            bytes.append(chunk)
        }
        guard bytes.count == length else { throw AccessGeoSiteUpdateTransport.Failure.length }
        return bytes
    }

    private static func strongETag(_ value: String?) -> String? {
        guard let value = AccessGeoSiteUpdateTransport.validETag(value), !value.hasPrefix("W/") else { return nil }
        return value
    }

    func writer(receipt: AccessGeoSiteAdmission.Receipt, now: Date, etag: String?,
                continuing saved: Checkpoint?) throws -> Writer {
        if let saved {
            let handle = try FileHandle(forWritingTo: dataURL)
            try handle.truncate(atOffset: UInt64(saved.count))
            try handle.seek(toOffset: UInt64(saved.count))
            return Writer(handle: handle, recordURL: recordURL, saved: saved)
        }
        // Remove the old checkpoint first so a crash cannot associate its
        // offset with a replacement full response.
        try discard()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data().write(to: dataURL, options: .atomic)
        let handle = try FileHandle(forWritingTo: dataURL)
        let checkpoint = Checkpoint(version: 1, owner: owner, receipt: receipt,
                                    etag: Self.strongETag(etag), created: now, count: 0)
        return Writer(handle: handle, recordURL: recordURL, saved: checkpoint)
    }

    final class Writer {
        private let handle: FileHandle
        private let recordURL: URL
        private var saved: Checkpoint
        private var count: Int

        init(handle: FileHandle, recordURL: URL, saved: Checkpoint) {
            self.handle = handle
            self.recordURL = recordURL
            self.saved = saved
            count = saved.count
        }

        deinit { try? handle.close() }

        func append(_ data: Data) throws {
            try handle.write(contentsOf: data)
            count += data.count
            if count - saved.count >= 256 * 1024 { try checkpoint() }
        }

        func checkpoint(complete: Bool = false) throws {
            guard count > saved.count,
                  complete || (saved.etag != nil && count < saved.receipt.database.byteCount)
            else { return }
            try handle.synchronize()
            var next = saved
            next.count = count
            try JSONEncoder().encode(next).write(to: recordURL, options: .atomic)
            saved = next
        }
    }
}
