import CryptoKit
import Foundation

// 发行公钥必须能验证即将上传的完整磁盘映像。
guard CommandLine.arguments.count == 4,
      let key = Data(base64Encoded: CommandLine.arguments[2]),
      let signature = Data(base64Encoded: CommandLine.arguments[3]) else {
    exit(1)
}
let signingKey = try Curve25519.Signing.PublicKey(rawRepresentation: key)
let image = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]), options: .mappedIfSafe)
exit(signingKey.isValidSignature(signature, for: image) ? 0 : 1)
