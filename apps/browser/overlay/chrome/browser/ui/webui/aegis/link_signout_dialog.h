// 头像菜单与账号页共用当前标签的退出窗口。只有弹窗自身可关闭原生宿主。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SIGNOUT_DIALOG_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_SIGNOUT_DIALOG_H_
#include <memory>
#include <string>
#include <utility>
#include "base/functional/callback.h"
#include "base/supports_user_data.h"
#include "content/public/browser/web_contents.h"
namespace aegis::link {
class SignoutDialog : public base::SupportsUserData::Data {
 public:
  // 为两个入口和弹窗的无障碍标题提供同一份本地化名称。
  static std::u16string Label();
  // 账号页传入显示中的关联标记，核验期间换号时不能改为退出新账号。
  static void Show(content::WebContents* parent, std::string expected_epoch = {});
  static std::string ExpectedEpoch(content::WebContents* contents);
  SignoutDialog(base::OnceClosure close, std::string expected_epoch);
  ~SignoutDialog() override;
  // 普通标签也能打开历史退出地址，但不能据此关闭浏览器窗口。
  static bool IsOpen(content::WebContents* contents) {
    return contents->GetUserData(&kKey) != nullptr;
  }
  static bool Close(content::WebContents* contents) {
    auto data = contents->TakeUserData(&kKey);
    if (!data) return false;
    std::move(static_cast<SignoutDialog*>(data.get())->close_).Run();
    return true;
  }
 private:
  inline static constexpr char kKey = 0;
  base::OnceClosure close_;
  const std::string expected_epoch_;
};
}  // namespace aegis::link
#endif
