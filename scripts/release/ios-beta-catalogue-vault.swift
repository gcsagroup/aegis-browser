// Operator-side encrypted storage for the external Beta catalogue. The Keychain
// item belongs on a trusted Mac, separate from the host holding the sealed file.
import CryptoKit
import Darwin
import Foundation
import LocalAuthentication
import Security

private enum VaultFailure: Error { case refused, storage, malformed }

private let header = Data("Aegis external Beta catalogue\u{0}v1\u{0}".utf8)
private let maximum = 131_500
private let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.gcsa.aegis.operator.external-beta-catalogue.v1",
    kSecAttrAccount as String: "sealing-key",
    kSecAttrSynchronizable as String: false
]

private func storedKey(create: Bool, itemQuery: [String: Any] = query) throws -> SymmetricKey {
    var search = itemQuery
    search[kSecReturnData as String] = true
    search[kSecMatchLimit as String] = kSecMatchLimitOne
    let authentication = LAContext()
    authentication.interactionNotAllowed = true
    search[kSecUseAuthenticationContext as String] = authentication
    var found: CFTypeRef?
    let status = SecItemCopyMatching(search as CFDictionary, &found)
    if status == errSecSuccess, let data = found as? Data, data.count == 32 {
        return SymmetricKey(data: data)
    }
    guard status == errSecItemNotFound, create else { throw VaultFailure.storage }
    let key = SymmetricKey(size: .bits256)
    var item = itemQuery
    item[kSecValueData as String] = key.withUnsafeBytes { Data($0) }
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    let added = SecItemAdd(item as CFDictionary, nil)
    if added == errSecDuplicateItem { return try storedKey(create: false, itemQuery: itemQuery) }
    guard added == errSecSuccess else { throw VaultFailure.storage }
    return key
}

private func readInput(limit: Int) throws -> Data {
    var data = Data()
    while data.count <= limit {
        guard let part = try FileHandle.standardInput.read(upToCount: min(16_384, limit + 1 - data.count)),
              !part.isEmpty else { break }
        data.append(part)
    }
    guard !data.isEmpty, data.count <= limit else { throw VaultFailure.malformed }
    return data
}

private func run() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    guard let mode = args.first,
          (mode == "grant" ? args.count == 2 : args.count == 1),
          ["seal", "open", "verify", "package", "package-internal", "package-internal-ready", "verify-package", "open-internal", "open-external", "grant"].contains(mode),
          ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == nil,
          isatty(STDIN_FILENO) == 0,
          ["verify", "verify-package"].contains(args[0]) || isatty(STDOUT_FILENO) == 0 else { throw VaultFailure.refused }
    let delivery = !["seal", "open", "verify"].contains(mode)
    if mode == "package-internal-ready" {
        let clear = try readInput(limit: AccessExternalBetaEnvelope.internalPlaintextLimit)
        guard let record = try JSONSerialization.jsonObject(with: clear) as? [String: Any],
              Set(record.keys) == ["routes", "quota"], record["quota"] as? String == "unknown",
              let routes = record["routes"] as? [[String: Any]], routes.count == 7,
              routes.allSatisfy({ Set($0.keys) == ["uri"] && $0["uri"] is String })
        else { throw VaultFailure.malformed }
        let key = SymmetricKey(size: .bits256)
        let prefix = AccessExternalBetaEnvelope.readyHeader + key.withUnsafeBytes { Data($0) }
        let sealed = try AES.GCM.seal(clear, using: key, authenticating: prefix)
        guard let box = sealed.combined else { throw VaultFailure.malformed }
        try FileHandle.standardOutput.write(contentsOf: prefix + box)
        return
    }
    if ["seal", "package", "package-internal"].contains(mode) {
        let internalBeta = mode == "package-internal"
        let data = try readInput(limit: internalBeta ? 150_000 : maximum)
        let parsed = try JSONSerialization.jsonObject(with: data)
        let rows = internalBeta ? (parsed as? [String: Any])?["routes"] as? [[String: Any]] : parsed as? [[String: Any]]
        guard let rows, (1...16).contains(rows.count), rows.allSatisfy({ $0["uri"] is String })
        else { throw VaultFailure.malformed }
        var context = delivery ? AccessExternalBetaEnvelope.header : header
        if internalBeta {
            guard let record = parsed as? [String: Any] else { throw VaultFailure.malformed }
            if Set(record.keys) == ["routes", "quota"], record["quota"] as? String == "unknown" {
                context = AccessExternalBetaEnvelope.unknownQuotaHeader
            } else if Set(record.keys) == ["anchor", "routes", "subscription"], record["anchor"] is String,
                      record["subscription"] is [String: Any] {
                context = AccessExternalBetaEnvelope.internalHeader
            } else { throw VaultFailure.malformed }
        }
        // The random delivery identifier selects one per-package Keychain record.
        // Device enrollment grants that record alone and cannot decrypt the operator vault.
        let identifier = delivery ? SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) } : Data()
        let prefix = context + identifier
        let key = try storedKey(create: true, itemQuery: keyQuery(deliveryID: identifier))
        let sealed = try AES.GCM.seal(data, using: key, authenticating: prefix)
        guard let box = sealed.combined else { throw VaultFailure.malformed }
        try FileHandle.standardOutput.write(contentsOf: prefix + box)
    } else {
        let data = try readInput(limit: AccessExternalBetaEnvelope.maximumSize)
        if data.starts(with: AccessExternalBetaEnvelope.readyHeader) {
            guard ["open-internal", "open-external"].contains(mode) else { throw VaultFailure.refused }
            try FileHandle.standardOutput.write(contentsOf: AccessExternalBetaEnvelope.openReadyInternal(data))
            return
        }
        let unknownQuota = data.starts(with: AccessExternalBetaEnvelope.unknownQuotaHeader)
        let internalBeta = unknownQuota || data.starts(with: AccessExternalBetaEnvelope.internalHeader)
        let deviceHeader = unknownQuota ? AccessExternalBetaEnvelope.unknownQuotaHeader :
            (internalBeta ? AccessExternalBetaEnvelope.internalHeader : AccessExternalBetaEnvelope.header)
        let context = delivery ? deviceHeader : header
        let prefixSize = context.count + (delivery ? 32 : 0)
        guard mode != "open-internal" || internalBeta,
              mode != "open-external" || !internalBeta,
              data.starts(with: context), data.count > prefixSize + 28 else { throw VaultFailure.malformed }
        let prefix = data.prefix(prefixSize)
        let id = Data(prefix.dropFirst(context.count))
        let key = try storedKey(create: false, itemQuery: keyQuery(deliveryID: id))
        let box = try AES.GCM.SealedBox(combined: data.dropFirst(prefixSize))
        let raw = try AES.GCM.open(box, using: key, authenticating: prefix)
        guard !raw.isEmpty, raw.count <= (internalBeta ? 150_000 : maximum) else { throw VaultFailure.malformed }
        if ["open", "open-internal", "open-external"].contains(mode) { try FileHandle.standardOutput.write(contentsOf: raw) }
        if mode == "grant" {
            let request = try FileHandle(forReadingFrom: URL(fileURLWithPath: args[1]))
            defer { try? request.close() }
            guard let bytes = try request.read(upToCount: 513), bytes.count <= 512,
                  let text = String(data: bytes, encoding: .utf8) else { throw VaultFailure.malformed }
            let grant = try AccessBetaDeviceGrant.issue(request: text, resource: data, packageKey: key.withUnsafeBytes { Data($0) })
            try FileHandle.standardOutput.write(contentsOf: Data(grant.utf8))
        }
    }
}

private func keyQuery(deliveryID: Data) -> [String: Any] {
    guard !deliveryID.isEmpty else { return query }
    var result = query
    result[kSecAttrService as String] = "com.gcsa.aegis.operator.external-beta-delivery.v1"
    result[kSecAttrAccount as String] = deliveryID.base64EncodedString()
    return result
}

@main
private struct OperatorTool {
    static func main() {
        do { try run() }
        catch {
            FileHandle.standardError.write(Data("Private catalogue operation failed.\n".utf8))
            exit(1)
        }
    }
}
