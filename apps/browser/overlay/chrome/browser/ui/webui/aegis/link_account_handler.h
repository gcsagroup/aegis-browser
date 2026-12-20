// 只向当前普通 Profile 的原生账号页提供固定门户会话、同步集合和本地资料读写。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_ACCOUNT_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_ACCOUNT_HANDLER_H_
#include <memory>
#include <optional>
#include <string>
#include "base/memory/weak_ptr.h"
#include "base/task/cancelable_task_tracker.h"
#include "components/history/core/browser/history_types.h"
#include "content/public/browser/web_ui_message_handler.h"
#include "url/gurl.h"
namespace network {
class SimpleURLLoader;
}
class LinkAccountHandler : public content::WebUIMessageHandler {
 public:
  LinkAccountHandler();
  ~LinkAccountHandler() override;
  void RegisterMessages() override;

 private:
  void OnJavascriptDisallowed() override;
  void Dispatch(const base::ListValue& args);
  // 查询返回时再次检查当前账号；离开可信页面后撤销未完成的历史读取。
  void HistoryReady(std::string callback,
                    GURL source_page,
                    std::string account,
                    base::DictValue input,
                    history::QueryResults rows);
  base::CancelableTaskTracker history_tasks_;
  void Fetch(std::string callback,
             std::string action,
             std::string path,
             const base::DictValue& input);
  void Received(std::string action, std::optional<std::string> body);
  // 登录按钮发出的显式请求进入固定门户；查询会话只向调用页返回状态。
  void StartLogin(const base::Value& callback);
  // 设置使用同一个 WebUI 切换分区，网络回调和已核验身份必须归属于同一路由。
  GURL active_page_;
  std::string offline_email_;
  std::string pending_callback_;
  std::unique_ptr<network::SimpleURLLoader> request_;
  std::string user_id_;
  std::string csrf_;
  base::WeakPtrFactory<LinkAccountHandler> weak_{this};
};
#endif
