// 回调随模态窗口的 WebContents 释放，关闭父标签时无需另外清理。
#include "chrome/browser/ui/webui/aegis/link_signout_dialog.h"

namespace aegis::link {
SignoutDialog::SignoutDialog(base::OnceClosure close) : close_(std::move(close)) {}
SignoutDialog::~SignoutDialog() = default;
}  // namespace aegis::link
