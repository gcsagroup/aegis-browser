// 密码库只允许原生代码向固定门户提交两类协议报文。禁止此接口注册到 JS
// 消息分派。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_TRANSPORT_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_TRANSPORT_H_

#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"

class Profile;
namespace network {
class SimpleURLLoader;
}

namespace aegis::link {
// 每个会话最多一个进行中的请求。网络错误返回状态
// 0，非成功响应不交付正文。销毁即取消。
class VaultTransport final {
 public:
  // 仅表示可恢复的连接错误，区别于参数、证书或响应格式校验失败。
  static constexpr int kUnavailable = -1;
  using Response = base::OnceCallback<void(int, std::string)>;
  VaultTransport();
  ~VaultTransport();
  // 只接受原生密码库内核产生的 JSON。Cookie 由 Profile 网络栈自动附加。
  void Post(Profile& profile,
            std::string_view csrf,
            std::string_view path,
            std::string body,
            Response callback);
  void Cancel();

 private:
  void Complete(Response callback, std::optional<std::string> body);
  std::unique_ptr<network::SimpleURLLoader> loader_;
  base::WeakPtrFactory<VaultTransport> weak_{this};
};
}  // namespace aegis::link
#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_TRANSPORT_H_
