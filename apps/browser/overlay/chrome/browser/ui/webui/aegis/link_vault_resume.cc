// 重启时借用原生操作队列恢复同一 Profile 的 Link
// 会话。不弹窗，不读本机网站密码。
#include "chrome/browser/ui/webui/aegis/link_vault_resume.h"

#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_vault_operation.h"
#include "components/os_crypt/async/browser/os_crypt_async.h"
#include "components/os_crypt/async/common/encryptor.h"

namespace aegis::link {
namespace {
// 密钥服务异步返回时账号可能已经退出或切换。原来的弱引用必须仍然有效，
// 且只允许读取已有种子。缺失或损坏时禁止静默生成替代种子或重置云端。
void ResumeWithDevice(base::WeakPtr<Profile> profile,
                      base::WeakPtr<VaultPasswords> session,
                      std::string account,
                      std::string csrf,
                      base::ScopedClosureRunner lease,
                      scoped_refptr<os_crypt_async::Encryptor> encryptor) {
  if (!profile || !session || !encryptor || session->Current())
    return;
  session->WithDevice(
      *encryptor, false,
      base::BindOnce(
          [](base::WeakPtr<Profile> profile,
             base::WeakPtr<VaultPasswords> session, std::string account,
             std::string csrf, base::ScopedClosureRunner lease,
             base::span<const uint8_t, 32> seed) {
            if (!profile || !session)
              return;
            auto operation = std::make_unique<VaultOperation>(
                *profile, session, std::move(csrf), VaultOperation::Output());
            operation->Resume(account, seed, std::move(lease));
            // 由账号绑定持有尚未激活的任务。锁屏、退出和切号立即销毁，
            // 只有 Rust 验证完两次挑战和目录后 Current 才能返回可用能力。
            session->Adopt(std::move(operation));
          },
          profile, session, std::move(account), std::move(csrf),
          std::move(lease)));
}
}  // namespace

void ResumeVaultSession(Profile& profile,
                        std::string_view account,
                        std::string_view csrf) {
  auto session = VaultPasswords::ForAccount(&profile, account, csrf);
  if (!session || !session->SyncEnabled() || session->Current())
    return;
  auto lease = session->Acquire();
  auto* service = g_browser_process->os_crypt_async();
  if (!lease || !service)
    return;
  service->GetInstance(base::BindOnce(&ResumeWithDevice, profile.GetWeakPtr(),
                                      session, std::string(account),
                                      std::string(csrf), std::move(lease)));
}
}  // namespace aegis::link
