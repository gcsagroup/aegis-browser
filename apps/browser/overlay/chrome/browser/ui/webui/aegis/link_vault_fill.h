// 仅保存 Chromium 表单标识，不保留页面对象或字段值。仅供当前主文档使用。
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_FILL_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_LINK_VAULT_FILL_H_

#include <optional>
#include "components/autofill/core/common/unique_ids.h"
#include "url/gurl.h"

namespace content {
class WebContents;
}
namespace password_manager {
struct PasswordForm;
struct StoredCredential;
}  // namespace password_manager

namespace aegis::link {
// 用户发起填充时冻结目标，系统验证完成后再解析、对比。页面变化时不得猜测填写位置。
struct VaultFillTarget {
  autofill::FormRendererId form;
  autofill::FieldRendererId username;
  autofill::FieldRendererId password;
  GURL action;
  bool operator==(const VaultFillTarget&) const = default;

  // 只接受同源、可见、可编辑的用户名和密码组合。拒绝注册、改密和跨站提交。
  static std::optional<VaultFillTarget> FromForm(
      const password_manager::PasswordForm& parsed,
      const GURL& origin);
  // 从 Chromium 已解析的主框架表单中选出唯一目标，不注入脚本。
  static std::optional<VaultFillTarget> Find(content::WebContents& tab);
  // 返回值仅表示已交给原生驱动。渲染器仍会判断字段能否填写，绝不提交表单。
  bool Dispatch(content::WebContents& tab,
                const password_manager::StoredCredential& item) const;
};
}  // namespace aegis::link
#endif
