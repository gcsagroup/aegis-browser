// 设备种子只在原生 UI 序列和系统加密服务间传递。禁止通过
// WebUI、同步偏好或日志转发。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_DEVICE_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_DEVICE_H_

#include <cstdint>
#include <string_view>

#include "base/containers/span.h"
#include "base/functional/callback.h"

class Profile;
namespace os_crypt_async {
class Encryptor;
}

namespace aegis::link {
// 仅限本次原生签名器初始化期间借用，返回后立即清除，调用方不得保存指针。
using DeviceConsumer = base::OnceCallback<void(base::span<const uint8_t, 32>)>;

// 仅由已核验会话的 VaultPasswords 调用。enroll
// 只允许首次创建，拒绝覆盖任何已有密文。
bool UseVaultDevice(Profile& profile,
                    std::string_view account,
                    os_crypt_async::Encryptor& encryptor,
                    bool enroll,
                    DeviceConsumer consume);
}  // namespace aegis::link
#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_DEVICE_H_
