import CryptoKit
import Foundation
import Security

enum AccessExternalBetaEnvelope {
    static let header = Data("Aegis iOS Beta distribution\u{0}v1\u{0}".utf8)
    static let internalHeader = Data("Aegis iOS internal Beta distribution\u{0}v1\u{0}".utf8)
    static let unknownQuotaHeader = Data("Aegis iOS internal Beta unknown quota\u{0}v1\u{0}".utf8)
    static let readyHeader = Data("Aegis iOS internal Beta preset nodes\u{0}v1\u{0}".utf8)
    static let internalPlaintextLimit = 150_000
    static let cataloguePlaintextLimit = 131_500
    static let maximumSize = max(internalHeader.count, unknownQuotaHeader.count, readyHeader.count) + 32 + 28 + internalPlaintextLimit

    enum Failure: Error { case invalid, unavailable }

    private static func item(_ account: String) -> [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.gcsa.aegis.ios.external-beta-delivery.v1",
        kSecAttrAccount as String: account,
        kSecAttrSynchronizable as String: false
    ] }

    private static func readItem(_ account: String) throws -> Data? {
        var query = item(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let key = found as? Data, key.count == 32 else { throw Failure.unavailable }
        return key
    }

    static func deviceKey() throws -> Data? { try readItem("current") }

    static func pairingKey() throws -> P256.KeyAgreement.PrivateKey {
        let account = "device-enrollment"
        if let raw = try readItem(account) { return try P256.KeyAgreement.PrivateKey(rawRepresentation: raw) }
        let key = P256.KeyAgreement.PrivateKey()
        var record = item(account)
        record[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        record[kSecValueData as String] = key.rawRepresentation
        let status = SecItemAdd(record as CFDictionary, nil)
        if status == errSecDuplicateItem, let raw = try readItem(account) {
            return try P256.KeyAgreement.PrivateKey(rawRepresentation: raw)
        }
        guard status == errSecSuccess else { throw Failure.unavailable }
        return key
    }

    static func storeDeviceKey(_ key: Data) throws {
        guard key.count == 32 else { throw Failure.invalid }
        let attributes: [String: Any] = [
            kSecValueData as String: key,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let query = item("current")
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw Failure.unavailable }
    }

    static func open(_ data: Data, internalBeta: Bool = false, provisionedKey: () -> Data?,
                     read: () throws -> Data? = deviceKey,
                     store: (Data) throws -> Void = storeDeviceKey) throws -> Data {
        // The release identifier and format version are covered by the authentication tag.
        let audience = internalBeta ? (data.starts(with: unknownQuotaHeader) ? unknownQuotaHeader : internalHeader) : header
        let prefixSize = audience.count + 32
        let limit = internalBeta ? internalPlaintextLimit : cataloguePlaintextLimit
        guard data.count > prefixSize + 28, data.count <= prefixSize + 28 + limit, data.starts(with: audience) else {
            throw Failure.invalid
        }
        let prefix = data.prefix(prefixSize)
        let box = try AES.GCM.SealedBox(combined: data.dropFirst(prefixSize))
        func decrypt(_ key: Data) throws -> Data {
            guard key.count == 32 else { throw Failure.invalid }
            return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: prefix)
        }
        if let key = try read(), let clear = try? decrypt(key) { return clear }
        guard let supplied = provisionedKey() else { throw Failure.unavailable }
        let clear = try decrypt(supplied)
        try store(supplied)
        return clear
    }

    static func resource(_ url: URL) throws -> Data {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        guard let bytes = try file.read(upToCount: maximumSize + 1), bytes.count <= maximumSize else { throw Failure.invalid }
        return bytes
    }

    static func read(_ bytes: Data, internalBeta: Bool, grant: String?) throws -> Data {
        try open(bytes, internalBeta: internalBeta, provisionedKey: {
            guard let grant else { return nil }
            return try? AccessBetaDeviceGrant.receive(grant, resource: bytes, key: pairingKey())
        })
    }

    /// The preset key ships with this internal IPA. The signed app and restricted
    /// distribution, rather than a per-installation grant, protect these test routes.
    static func openReadyInternal(_ bytes: Data) throws -> Data {
        let prefixSize = readyHeader.count + 32
        guard bytes.starts(with: readyHeader), bytes.count > prefixSize + 28,
              bytes.count <= prefixSize + 28 + internalPlaintextLimit else { throw Failure.invalid }
        let prefix = bytes.prefix(prefixSize)
        let key = SymmetricKey(data: prefix.suffix(32))
        let box = try AES.GCM.SealedBox(combined: bytes.dropFirst(prefixSize))
        return try AES.GCM.open(box, using: key, authenticating: prefix)
    }
}

/// Enrollment requests contain only a public key and the digest of the signed resource.
/// A response opens only with that installation's private key and that resource.
enum AccessBetaDeviceGrant {
    private static let context = Data("Aegis iOS Beta device enrollment v1".utf8)
    private static let suite = HPKE.Ciphersuite.P256_SHA256_AES_GCM_256

    static func request(for bytes: Data, key: P256.KeyAgreement.PublicKey) -> String {
        ["aegis-request-v1", Data(SHA256.hash(data: bytes)).base64EncodedString(),
         key.x963Representation.base64EncodedString()].joined(separator: ".")
    }

    private static func fields(_ text: String, kind: String, sizes: [Int]) throws -> [Data] {
        guard text.utf8.count <= 512 else { throw AccessExternalBetaEnvelope.Failure.invalid }
        let parts = text.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: ".")
        guard parts.first == kind, parts.count == sizes.count + 1 else { throw AccessExternalBetaEnvelope.Failure.invalid }
        return try zip(parts.dropFirst(), sizes).map { field, size in
            guard let raw = Data(base64Encoded: field), raw.count == size else { throw AccessExternalBetaEnvelope.Failure.invalid }
            return raw
        }
    }

    static func issue(request: String, resource: Data, packageKey: Data) throws -> String {
        let fields = try fields(request, kind: "aegis-request-v1", sizes: [32, 65])
        let digest = Data(SHA256.hash(data: resource))
        guard fields[0] == digest, packageKey.count == 32 else { throw AccessExternalBetaEnvelope.Failure.invalid }
        let recipient = try P256.KeyAgreement.PublicKey(x963Representation: fields[1])
        var sender = try HPKE.Sender(recipientKey: recipient, ciphersuite: suite, info: context + digest)
        let wrapped = try sender.seal(packageKey)
        return ["aegis-grant-v1", digest.base64EncodedString(), sender.encapsulatedKey.base64EncodedString(),
                wrapped.base64EncodedString()].joined(separator: ".")
    }

    static func receive(_ grant: String, resource: Data, key: P256.KeyAgreement.PrivateKey) throws -> Data {
        let fields = try fields(grant, kind: "aegis-grant-v1", sizes: [32, 65, 48])
        let digest = Data(SHA256.hash(data: resource))
        guard fields[0] == digest else { throw AccessExternalBetaEnvelope.Failure.invalid }
        var recipient = try HPKE.Recipient(privateKey: key, ciphersuite: suite, info: context + digest, encapsulatedKey: fields[1])
        return try recipient.open(fields[2])
    }
}
