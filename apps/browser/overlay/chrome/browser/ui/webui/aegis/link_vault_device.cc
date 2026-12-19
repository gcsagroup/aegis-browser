// 设备密钥使用 Chromium 当前系统加密服务；不持久化恢复码、账号口令或库主密钥。
#include "chrome/browser/ui/webui/aegis/link_vault_device.h"

#include <string>
#include <utility>

#include "base/base64.h"
#include "base/files/file_path.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/common/aegis/link_account.h"
#include "components/os_crypt/async/common/encryptor.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "crypto/hash.h"
#include "crypto/secure_util.h"

namespace aegis::link {
bool UseVaultDevice(Profile& profile,
                    std::string_view account,
                    os_crypt_async::Encryptor& encryptor,
                    bool enroll,
                    DeviceConsumer consume) {
  if (!profile.IsRegularProfile() || profile.IsOffTheRecord() ||
      profile.IsGuestSession() || !consume || account.empty() ||
      !encryptor.IsEncryptionAvailable() ||
      !encryptor.IsDecryptionAvailable()) {
    return false;
  }
  // 外层索引只用于定位，内层再校验环境、用户和 Profile
  // 绑定，搬移密文不能换账号使用。
  const auto scope = crypto::hash::Sha256(
      std::string("aegis-link/device/v1/") + AEGIS_LINK_PORTAL_ORIGIN + "\n" +
      std::string(account) + "\n" + profile.GetPath().AsUTF8Unsafe());
  const auto slot = base::HexEncode(scope);
  PrefService* prefs = profile.GetPrefs();
  const auto* saved = prefs->GetDict(kVaultDevices).Find(slot);
  std::optional<std::vector<uint8_t>> ciphertext;
  if (saved) {
    if (!saved->is_string() || saved->GetString().size() > 4096) {
      return false;
    }
    ciphertext = base::Base64Decode(saved->GetString());
  } else if (enroll) {
    std::string payload(64, '\0');
    auto bytes = base::as_writable_byte_span(payload);
    bytes.first<32>().copy_from(scope);
    base::RandBytes(bytes.last<32>());
    ciphertext = encryptor.EncryptString(payload);
    crypto::SecureZeroBuffer(bytes);
  }
  if (!ciphertext || ciphertext->empty()) {
    return false;
  }
  // 系统服务不可用、无法回读或密文损坏时保持锁定，不降级，也不自动重置身份。
  auto plain = encryptor.DecryptData(*ciphertext);
  if (!plain) {
    return false;
  }
  auto bytes = base::as_writable_byte_span(*plain);
  if (bytes.size() != 64 || !crypto::SecureMemEqual(bytes.first<32>(), scope)) {
    crypto::SecureZeroBuffer(bytes);
    return false;
  }
  if (!saved) {
    ScopedDictPrefUpdate(prefs, kVaultDevices)
        ->Set(slot, base::Base64Encode(*ciphertext));
  }
  std::move(consume).Run(bytes.last<32>());
  crypto::SecureZeroBuffer(bytes);
  return true;
}
}  // namespace aegis::link
