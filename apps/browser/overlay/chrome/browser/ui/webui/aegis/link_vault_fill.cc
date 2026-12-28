// 共用同源表单约束。手动填充另要求已聚焦，自动填充交给 Chromium 的原生策略。
#include "chrome/browser/ui/webui/aegis/link_vault_fill.h"

#include "components/autofill/core/common/aliases.h"
#include "components/password_manager/content/browser/content_password_manager_driver.h"
#include "components/password_manager/core/browser/password_form.h"
#include "components/password_manager/core/browser/password_form_cache.h"
#include "components/password_manager/core/browser/password_form_manager.h"
#include "components/password_manager/core/browser/password_manager_interface.h"
#include "components/password_manager/core/browser/password_store/stored_credential.h"
#include "content/public/browser/web_contents.h"
#include "crypto/secure_util.h"
#include "url/origin.h"

namespace aegis::link {
using Driver = password_manager::ContentPasswordManagerDriver;

std::optional<VaultFillTarget> VaultFillTarget::FromForm(
    const password_manager::PasswordForm& parsed,
    const GURL& origin) {
  if (!origin.SchemeIs("https") || !parsed.IsLikelyLoginForm() ||
      parsed.only_for_fallback || parsed.url.has_username() ||
      parsed.url.has_password() || parsed.action.has_username() ||
      parsed.action.has_password() ||
      parsed.signon_realm != origin.spec() ||
      url::Origin::Create(parsed.url).GetURL() != origin ||
      (!parsed.action.is_empty() &&
       url::Origin::Create(parsed.action).GetURL() != origin))
    return std::nullopt;
  bool user = false, secret = false;
  for (const auto& field : parsed.form_data.fields()) {
    if (!field.is_focusable() || !field.is_enabled() || field.is_readonly())
      continue;
    if (field.renderer_id() == parsed.username_element_renderer_id &&
        field.IsTextInputElement() && !field.IsPasswordInputElement())
      user = true;
    if (field.renderer_id() == parsed.password_element_renderer_id &&
        field.IsPasswordInputElement())
      secret = true;
  }
  if (!user || !secret)
    return std::nullopt;
  return VaultFillTarget{parsed.form_data.renderer_id(),
                         parsed.username_element_renderer_id,
                         parsed.password_element_renderer_id, parsed.action};
}

std::optional<VaultFillTarget> VaultFillTarget::Find(
    content::WebContents& tab) {
  auto* frame = tab.GetPrimaryMainFrame();
  if (!frame || !frame->IsActive() || tab.GetFocusedFrame() != frame)
    return std::nullopt;
  auto* driver = Driver::GetForRenderFrameHost(frame);
  auto* manager = driver ? driver->GetPasswordManager() : nullptr;
  auto* cache = manager ? manager->GetPasswordFormCache() : nullptr;
  if (!cache)
    return std::nullopt;
  std::optional<VaultFillTarget> found;
  const auto origin = frame->GetLastCommittedOrigin().GetURL();
  for (const auto& form : cache->GetFormManagers()) {
    if (form->GetDriver().get() != driver)
      continue;
    const auto* parsed = form->GetParsedObservedForm();
    if (!parsed || !parsed->IsLikelyLoginForm())
      continue;
    if (found || !(found = FromForm(*parsed, origin)))
      return std::nullopt;
  }
  return found;
}

bool VaultFillTarget::Dispatch(
    content::WebContents& tab,
    const password_manager::StoredCredential& item) const {
  if (item.url !=
          tab.GetPrimaryMainFrame()->GetLastCommittedOrigin().GetURL() ||
      item.signon_realm != item.url.spec() || Find(tab) != *this)
    return false;
  // 按原生密码管理器的来源和确切字段 ID 交付选中的账号。渲染器还须复核
  // 表单与密码框类型，并登记退出时应撤回的字段。新设备不要求本机已存记录。
  auto* driver = Driver::GetForRenderFrameHost(tab.GetPrimaryMainFrame());
  const auto secret = item.password_value.secure_value();
  std::u16string text(secret.begin(), secret.end());
  driver->FillSuggestionById(
      username, password, item.username_value, text,
      autofill::AutofillSuggestionTriggerSource::kPasswordManager);
  crypto::SecureZeroBuffer(base::as_writable_byte_span(text));
  return true;
}
}  // namespace aegis::link
