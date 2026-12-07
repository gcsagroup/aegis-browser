// 只有头像菜单创建的模态 WebContents 持有关闭其宿主的一次性回调。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SIGNOUT_DIALOG_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SIGNOUT_DIALOG_H_
#include <memory>
#include <utility>
#include "base/functional/callback.h"
#include "base/supports_user_data.h"
#include "content/public/browser/web_contents.h"
namespace aegis::link {
class SignoutDialog : public base::SupportsUserData::Data {
 public:
  explicit SignoutDialog(base::OnceClosure close);
  ~SignoutDialog() override;
  // 宿主管理 WebContents 的生命周期，关闭回调不可转移到其他标签页。
  static void Attach(content::WebContents* contents, base::OnceClosure close) {
    contents->SetUserData(&kKey, std::make_unique<SignoutDialog>(std::move(close)));
  }
  // 普通标签也能打开历史退出地址，但不能据此关闭浏览器窗口。
  static bool Close(content::WebContents* contents) {
    auto data = contents->TakeUserData(&kKey);
    if (!data) return false;
    std::move(static_cast<SignoutDialog*>(data.get())->close_).Run();
    return true;
  }
 private:
  inline static constexpr char kKey = 0;
  base::OnceClosure close_;
};
}  // namespace aegis::link
#endif
