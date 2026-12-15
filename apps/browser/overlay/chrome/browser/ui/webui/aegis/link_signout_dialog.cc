// 回调随模态窗口的 WebContents 释放，关闭父标签时无需另外清理。
#include "chrome/browser/ui/webui/aegis/link_signout_dialog.h"

#include "base/functional/bind.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/webui/constrained_web_dialog_ui.h"
#include "chrome/common/aegis/link_account.h"
#include "components/web_modal/web_contents_modal_dialog_manager.h"
#include "ui/gfx/geometry/size.h"
#include "ui/web_dialogs/web_dialog_delegate.h"
#include "url/gurl.h"

namespace aegis::link {
std::u16string SignoutDialog::Label() {
  const auto& locale = g_browser_process->GetApplicationLocale();
  if (locale.starts_with("zh-TW") || locale.starts_with("zh-HK") ||
      locale.starts_with("zh-MO") || locale.starts_with("zh-Hant")) {
    return u"在 Aegis 中登出帳號";
  }
  return locale.starts_with("zh") ? u"在 Aegis 中退出账号"
                                  : u"Sign out of Aegis";
}

void SignoutDialog::Show(content::WebContents* parent, std::string expected_epoch) {
  // 快速重复触发时将焦点留在现有模态窗，不叠加第二次退出操作。
  auto* manager = web_modal::WebContentsModalDialogManager::FromWebContents(parent);
  if (!manager || manager->IsDialogActive()) return;
  auto dialog = std::make_unique<ui::WebDialogDelegate>();
  dialog->set_dialog_content_url(GURL(kSignoutPage));
  dialog->set_show_dialog_title(false);
  dialog->set_accessible_dialog_title(Label());
  dialog->set_delete_on_close(false);
  auto* host = ShowConstrainedWebDialogWithAutoResize(
      parent->GetBrowserContext(), std::move(dialog), parent,
      gfx::Size(448, 165), gfx::Size(448, 430));
  host->GetWebContents()->SetUserData(&kKey, std::make_unique<SignoutDialog>(
      base::BindOnce(&ConstrainedWebDialogDelegate::OnDialogCloseFromWebUI,
                     base::Unretained(host)), std::move(expected_epoch)));
}

std::string SignoutDialog::ExpectedEpoch(content::WebContents* contents) {
  const auto* data = static_cast<SignoutDialog*>(contents->GetUserData(&kKey));
  return data ? data->expected_epoch_ : std::string();
}

SignoutDialog::SignoutDialog(base::OnceClosure close, std::string expected_epoch)
    : close_(std::move(close)), expected_epoch_(std::move(expected_epoch)) {}
SignoutDialog::~SignoutDialog() = default;
}  // namespace aegis::link
