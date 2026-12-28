import Foundation

enum TorrentError: Error {
    case invalidInput, invalidSelection, unusableFile, unavailable, stopped
}

/// 只让经过预览的同一份字节进入引擎，不在确认后重新打开外部文件。
enum TorrentInput: Sendable {
    case seed(Data)
    case magnet(String)

    static func read(_ url: URL) throws -> Self {
        if !url.isFileURL { return .magnet(url.absoluteString) }
        guard url.pathExtension.lowercased() == "torrent" else { throw TorrentError.invalidInput }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let resource = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard resource.isRegularFile == true, resource.isSymbolicLink != true,
              let size = resource.fileSize, (1...maxSeedBytes).contains(size) else { throw TorrentError.invalidInput }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        guard let bytes = try handle.read(upToCount: maxSeedBytes + 1), bytes.count == size else {
            throw TorrentError.invalidInput
        }
        return .seed(bytes)
    }

    private static let maxSeedBytes = 4 * 1024 * 1024

    fileprivate func withSource<T>(
        _ call: (UnsafePointer<UInt8>?, Int, UnsafePointer<CChar>?) throws -> T
    ) throws -> T {
        switch self {
        case .seed(let bytes):
            guard (1...Self.maxSeedBytes).contains(bytes.count) else { throw TorrentError.invalidInput }
            return try bytes.withUnsafeBytes { raw in
                try call(raw.bindMemory(to: UInt8.self).baseAddress, bytes.count, nil)
            }
        case .magnet(let uri):
            guard uri.utf8.count <= 16 * 1024, uri.lowercased().hasPrefix("magnet:?"),
                  !uri.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else {
                throw TorrentError.invalidInput
            }
            let canonical = "magnet:" + uri.dropFirst(7)
            return try canonical.withCString { try call(nil, 0, $0) }
        }
    }
}

struct TorrentOptions: Codable, Sendable, Equatable {
    var dht = true
    var pex = true
    var downloadKiB: Int32 = 0
    var uploadKiB: Int32 = 256

    var isValid: Bool {
        (0...1_000_000).contains(downloadKiB) && (0...1_000_000).contains(uploadKiB)
    }
}

struct TorrentFile: Codable, Sendable, Identifiable, Hashable {
    var id: Int { index }
    let index: Int
    let path: String
    let size: Int64
}

struct TorrentPreview: Decodable, Sendable {
    let name: String
    let totalBytes: Int64
    let hasV1: Bool
    let hasV2: Bool
    let trackerCount: Int
    let files: [TorrentFile]
}

struct TorrentStatus: Decodable, Sendable {
    let id: String
    let name: String
    let state: String
    let totalBytes: Int64
    let completedBytes: Int64
    let downloadRate: Int64
    let uploadRate: Int64
    let peers: Int
    let seeds: Int
    let paused: Bool
    let finished: Bool
    let files: [TorrentFile]?
    let error: String?
}

struct TorrentReceipt: Codable, Identifiable, Sendable {
    let id: String
    let name: String
    let files: [TorrentFile]
    let date: Date
}

/// C 接口持有传输会话，所有调用都在同一个非主线程隔离域内完成。
actor TorrentEngine {
    enum Command: String, Sendable { case pause, resume, remove }

    private struct Reply: Decodable {
        let ok: Bool
        let id: String?
    }

    private let directory: URL
    private var sessionIDs: Set<String> = []

    init(directory: URL) {
        self.directory = directory
    }

    private func unpack<T: Decodable>(_ pointer: UnsafeMutablePointer<CChar>?, as: T.Type,
                                       failure: TorrentError = .unavailable) throws -> T {
        guard let pointer else { throw failure }
        defer { aegis_bt_free(pointer) }
        let data = Data(bytes: pointer, count: strlen(pointer))
        let decoder = JSONDecoder()
        guard try decoder.decode(Reply.self, from: data).ok else { throw failure }
        return try decoder.decode(T.self, from: data)
    }

    func preview(_ input: TorrentInput) throws -> TorrentPreview {
        try input.withSource { bytes, count, uri in
            try unpack(aegis_bt_preview(bytes, count, uri), as: TorrentPreview.self, failure: .invalidInput)
        }
    }

    func prepare(_ url: URL) throws -> (TorrentInput, TorrentPreview) {
        let input = try TorrentInput.read(url)
        return (input, try preview(input))
    }

    func start(_ input: TorrentInput, selected: Set<Int>, options: TorrentOptions, maxBytes: Int64) throws -> String {
        guard options.isValid, maxBytes > 0 else { throw TorrentError.invalidSelection }
        let expected = try preview(input)
        let allowed = Set(expected.files.map(\.index))
        guard selected.isSubset(of: allowed), allowed.isEmpty == selected.isEmpty else {
            throw TorrentError.invalidSelection
        }
        let indices = selected.sorted().map(String.init).joined(separator: ",")
        var root = directory
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true,
                                                attributes: [.protectionKey: FileProtectionType.complete])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try root.setResourceValues(values)
        try Task.checkCancellation()
        let reply = try input.withSource { bytes, count, uri in
            try unpack(aegis_bt_start(bytes, count, uri, root.path, indices, options.dht, options.pex,
                                      options.downloadKiB, options.uploadKiB, UInt64(maxBytes)), as: Reply.self)
        }
        guard let id = reply.id, Self.validID(id) else { throw TorrentError.unavailable }
        sessionIDs.insert(id)
        return id
    }

    func status(_ id: String) throws -> TorrentStatus {
        guard sessionIDs.contains(id) else { throw TorrentError.stopped }
        let result = try unpack(aegis_bt_task(id, "status"), as: TorrentStatus.self)
        guard result.id == id else { throw TorrentError.unavailable }
        return result
    }

    func command(_ action: Command, id: String) throws {
        guard sessionIDs.contains(id) else { throw TorrentError.stopped }
        _ = try unpack(aegis_bt_task(id, action.rawValue), as: Reply.self)
        if action == .remove { sessionIDs.remove(id) }
    }

    func pauseAll() {
        for id in sessionIDs { try? command(.pause, id: id) }
    }

    static func validID(_ id: String) -> Bool {
        id.utf8.count == 32 && id.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    private func directory(for id: String) throws -> URL {
        guard Self.validID(id) else { throw TorrentError.unusableFile }
        let url = directory.appendingPathComponent(id, isDirectory: true)
        guard url.resolvingSymlinksInPath().standardizedFileURL.path ==
                directory.resolvingSymlinksInPath().appendingPathComponent(id).standardizedFileURL.path
        else { throw TorrentError.unusableFile }
        return url
    }

    /// 记录只保留核验完成的文件清单。种子、磁力链接、Tracker 及认证参数均不落盘。
    func finish(_ status: TorrentStatus) throws -> TorrentReceipt {
        guard status.finished, (status.error ?? "").isEmpty, let files = status.files, !files.isEmpty,
              sessionIDs.contains(status.id), Set(files.map(\.id)).count == files.count else {
            throw TorrentError.unusableFile
        }
        let receipt = TorrentReceipt(id: status.id, name: status.name, files: files, date: Date())
        _ = try directory(for: receipt.id)
        let data = try JSONEncoder().encode(receipt)
        try data.write(to: directory.appendingPathComponent(receipt.id + ".json"), options: [.atomic, .completeFileProtection])
        try command(.remove, id: status.id)
        return receipt
    }

    func restore() throws -> (completed: [TorrentReceipt], interrupted: [String]) {
        guard FileManager.default.fileExists(atPath: directory.path) else { return ([], []) }
        let entries = try FileManager.default.contentsOfDirectory(atPath: directory.path)
        var completed: [TorrentReceipt] = []
        var interrupted: [String] = []
        for id in entries where Self.validID(id) && !sessionIDs.contains(id) {
            _ = try directory(for: id)
            let url = directory.appendingPathComponent(id + ".json")
            guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 16 * 1024 * 1024,
                  let item = try? JSONDecoder().decode(TorrentReceipt.self, from: Data(contentsOf: url)),
                  item.id == id, (1...2048).contains(item.files.count),
                  Set(item.files.map(\.id)).count == item.files.count else {
                interrupted.append(id)
                continue
            }
            completed.append(item)
        }
        return (completed.sorted { $0.date > $1.date }, interrupted)
    }

    func fileURL(_ file: TorrentFile, in receipt: TorrentReceipt) throws -> URL {
        guard receipt.files.contains(file), file.size >= 0, !file.path.contains("\\"),
              !file.path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              file.path.split(separator: "/", omittingEmptySubsequences: false)
                .allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else { throw TorrentError.unusableFile }
        let base = try directory(for: receipt.id).resolvingSymlinksInPath()
        let url = base.appendingPathComponent(file.path)
        let resolved = url.resolvingSymlinksInPath()
        guard resolved.path == url.path, resolved.path.hasPrefix(base.path + "/") else { throw TorrentError.unusableFile }
        let resources = try resolved.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard resources.isRegularFile == true, let size = resources.fileSize,
              Int64(size) == file.size else { throw TorrentError.unusableFile }
        return resolved
    }

    /// 仅删除引擎生成的单个任务目录。不会触及用户导出到「文件」的副本。
    func delete(id: String) throws {
        let folder = try directory(for: id)
        if sessionIDs.contains(id) { try command(.remove, id: id) }
        let manager = FileManager.default
        let receipt = directory.appendingPathComponent(id + ".json")
        if manager.fileExists(atPath: folder.path) { try manager.removeItem(at: folder) }
        if manager.fileExists(atPath: receipt.path) { try manager.removeItem(at: receipt) }
    }
}
