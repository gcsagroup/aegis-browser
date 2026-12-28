import Foundation
import UniformTypeIdentifiers

final class FilePreviewItem: Identifiable, Sendable {
    static let maximumBytes = 20 * 1024 * 1024
    static let readerExtensions: Set<String> = ["txt", "log", "json", "csv", "docx", "xls", "xlsx"]
    static let systemExtensions: Set<String> = ["pdf", "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff"]
    static let shareTypes = (readerExtensions.union(systemExtensions).sorted()).compactMap { UTType(filenameExtension: $0) }
    let id = UUID()
    let url: URL
    private let hasScope: Bool
    private let ownedDirectory: URL?

    init(_ url: URL, ownedDirectory: URL? = nil) {
        self.url = url
        self.ownedDirectory = ownedDirectory
        hasScope = url.startAccessingSecurityScopedResource()
    }
    deinit {
        if hasScope { url.stopAccessingSecurityScopedResource() }
        if let ownedDirectory { try? FileManager.default.removeItem(at: ownedDirectory) }
    }
    enum Failure: LocalizedError {
        case tooLarge, unsupported, failed
        var errorDescription: String? {
            switch self {
            case .tooLarge: AegisLocalization.string("文件超过 20 MiB，可用其他应用打开。")
            case .unsupported: AegisLocalization.string("此格式暂不支持预览。")
            case .failed: AegisLocalization.string("无法打开内容")
            }
        }
    }
    // 同时限制元数据和实际读取字节数，处理文件提供方不报告大小或读取中变化的情况。
    static func readChunks(_ url: URL, consume: (Data) throws -> Void) throws {
        let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true else { throw Failure.unsupported }
        guard (info.fileSize ?? 0) <= maximumBytes else { throw Failure.tooLarge }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var total = 0
        while let bytes = try handle.read(upToCount: 65536), !bytes.isEmpty {
            try Task.checkCancellation()
            total += bytes.count
            guard total <= maximumBytes else { throw Failure.tooLarge }
            try consume(bytes)
        }
    }
}

/// 分享扩展的临时授权只在回调内有效。先写入受保护的目录，再原子移交给一个窗口。
struct FilePreviewInbox {
    let root: URL
    init(root: URL? = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: ShareInbox.appGroupIdentifier)) throws {
        guard let root else { throw ShareInboxError.unavailableContainer }
        self.root = root
    }

    func store(_ source: URL, name: String, now: Date = Date()) throws {
        let fm = FileManager.default
        _ = try availableEntries(now: now)
        guard !name.isEmpty, !name.hasPrefix("."), (name as NSString).lastPathComponent == name,
              name.utf8.count <= 255 else { throw ShareInboxError.invalidEnvelope }
        let id = UUID().uuidString
        let staging = root.appendingPathComponent(".file-staging-" + id, isDirectory: true)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
        defer { try? fm.removeItem(at: staging) }
        let destination = staging.appendingPathComponent(name)
        guard fm.createFile(atPath: destination.path, contents: nil, attributes: [.protectionKey: FileProtectionType.complete]) else { throw FilePreviewItem.Failure.failed }
        let output = try FileHandle(forWritingTo: destination)
        do {
            try FilePreviewItem.readChunks(source) { try output.write(contentsOf: $0) }
            try output.close()
        } catch { try? output.close(); throw error }
        try fm.setAttributes([.modificationDate: now], ofItemAtPath: staging.path)
        try fm.moveItem(at: staging, to: root.appendingPathComponent("file-ready-" + id))
    }

    // 扩展和 App 任一方再次使用收件箱时都回收未领取或异常退出的传输。
    private func availableEntries(now: Date) throws -> [URL] {
        let fm = FileManager.default
        var ready: [URL] = []
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .isDirectoryKey, .isSymbolicLinkKey]
        let entries = try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: Array(keys))
        for entry in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            let name = entry.lastPathComponent
            guard name.hasPrefix("file-ready-") || name.hasPrefix(".file-staging-") || name.hasPrefix(".file-claimed-"),
                  let info = try? entry.resourceValues(forKeys: keys), info.isDirectory == true,
                  info.isSymbolicLink != true, let created = info.contentModificationDate else { continue }
            if now.timeIntervalSince(created) > ShareInbox.timeToLive || created > now {
                try? fm.removeItem(at: entry)
                continue
            }
            if name.hasPrefix("file-ready-") { ready.append(entry) }
        }
        return ready
    }

    func consume(now: Date = Date()) throws -> FilePreviewItem? {
        let fm = FileManager.default
        for entry in try availableEntries(now: now) {
            let claimed = root.appendingPathComponent(".file-claimed-" + UUID().uuidString)
            do { try fm.moveItem(at: entry, to: claimed) }
            catch let error as CocoaError where [.fileNoSuchFile, .fileReadNoSuchFile].contains(error.code) { continue }
            defer { try? fm.removeItem(at: claimed) }
            let files = try fm.contentsOfDirectory(at: claimed, includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard files.count == 1, let source = files.first else { throw ShareInboxError.invalidEnvelope }
            let fileInfo = try source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard fileInfo.isRegularFile == true, fileInfo.isSymbolicLink != true,
                  (fileInfo.fileSize ?? Int.max) <= FilePreviewItem.maximumBytes else { throw ShareInboxError.invalidEnvelope }
            let local = fm.temporaryDirectory.appendingPathComponent("AegisFile-" + UUID().uuidString, isDirectory: true)
            try fm.moveItem(at: claimed, to: local)
            return FilePreviewItem(local.appendingPathComponent(source.lastPathComponent), ownedDirectory: local)
        }
        return nil
    }
}
