// 观察 Chromium 已完成解析和本机查询的登录表单。只向当前主文档提供精确
// 来源的短期候选，不导入 PasswordStore、不注入页面脚本、不提交表单。
#include "chrome/browser/ui/webui/aegis/link_vault_autofill.h"

#include <algorithm>
#include <memory>
#include <set>
#include <string_view>
#include <utility>
#include <vector>

#include "base/callback_list.h"
#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/memory/raw_ref.h"
#include "base/no_destructor.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "base/timer/timer.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_vault_fill.h"
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"
#include "components/autofill/core/common/password_form_fill_data.h"
#include "components/password_manager/core/browser/features/password_features.h"
#include "components/password_manager/core/browser/form_fetcher.h"
#include "components/password_manager/core/browser/password_autofill_manager.h"
#include "components/password_manager/core/browser/password_feature_manager.h"
#include "components/password_manager/core/browser/password_form_cache.h"
#include "components/password_manager/core/browser/password_form_filling.h"
#include "components/password_manager/core/browser/password_form_manager.h"
#include "components/password_manager/core/browser/password_manager_client.h"
#include "components/password_manager/core/browser/password_manager_driver.h"
#include "components/password_manager/core/browser/password_manager_interface.h"
#include "components/password_manager/core/browser/password_store/password_store_interface.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "crypto/secure_util.h"

namespace aegis::link {
namespace pm = password_manager;
namespace {
// 关联域名及子域名匹配仍归 Chromium 处理，不能冒充当前来源的精确匹配。
bool ExactLocal(const pm::StoredCredential& item, const GURL& site) {
  return item.match_type == affiliations::MatchType::kExact &&
         item.scheme == pm::PasswordForm::Scheme::kHtml &&
         item.signon_realm == site.spec() &&
         url::Origin::Create(item.url).GetURL() == site &&
         !item.blocked_by_user && !item.federation_origin.IsValid();
}
}  // namespace

std::optional<std::vector<std::u16string>> AdditionalVaultUsernames(
    const GURL& site,
    base::span<const pm::StoredCredential> local,
    std::string_view encoded) {
  if (!site.SchemeIs("https") || url::Origin::Create(site).GetURL() != site)
    return std::nullopt;
  // 与密码库的条目标识一致，保留大小写、空白及 Unicode 原始形式。
  std::set<std::u16string> seen;
  for (const auto& item : local) {
    if (ExactLocal(item, site))
      seen.insert(item.username_value);
  }
  std::vector<std::u16string> names;
  size_t count = 0;
  while (!encoded.empty()) {
    const auto end = encoded.find('\0');
    if (++count > 10000 || !end || end > 1024 ||
        !base::IsStringUTF8(encoded.substr(0, end)))
      return std::nullopt;
    auto name = base::UTF8ToUTF16(encoded.substr(0, end));
    if (seen.insert(name).second)
      names.push_back(std::move(name));
    encoded.remove_prefix(end + 1);
  }
  return names;
}

namespace {
constexpr char kObserver[] = "aegis.link.vault.autofill";
using Signals = base::RepeatingCallbackList<void(Profile*, bool)>;
Signals& StateChanges() {
  static base::NoDestructor<Signals> signals;
  return *signals;
}

// 本地密码仅在 Chromium 的原生填充数据中短暂复制，绝不放入 Link 请求。
void WipePassword(autofill::PasswordAndMetadata& item) {
  crypto::SecureZeroBuffer(base::as_writable_byte_span(item.password_value));
  if (item.backup_password_value)
    crypto::SecureZeroBuffer(
        base::as_writable_byte_span(*item.backup_password_value));
}

void WipePasswords(autofill::PasswordFormFillData& data) {
  WipePassword(data.preferred_login);
  for (auto& item : data.additional_logins)
    WipePassword(item);
}

// Chromium 选择时按用户名和存储类型回查。保留本机首选并剔除同名副本，
// 避免关联域名的同名账号先命中，导致选择本站账号却填入其他站点的密码。
void MergeUsernames(autofill::PasswordFormFillData& data,
                    base::span<const std::u16string> names,
                    bool has_local) {
  std::set<std::u16string> used(names.begin(), names.end());
  auto keep = [&used](autofill::PasswordAndMetadata& item) {
    if (used.insert(item.username_value).second)
      return true;
    WipePassword(item);
    return false;
  };
  bool preferred = has_local && keep(data.preferred_login);
  std::erase_if(data.additional_logins,
                [&](auto& item) { return !keep(item); });
  for (const auto& name : names) {
    if (!preferred) {
      data.preferred_login = autofill::PasswordAndMetadata();
      data.preferred_login.username_value = name;
      preferred = true;
    } else {
      data.additional_logins.emplace_back().username_value = name;
    }
  }
}

class VaultAutofill final : public base::SupportsUserData::Data,
                            public content::WebContentsObserver,
                            public pm::PasswordFormManagerObserver {
 public:
  VaultAutofill(content::WebContents& tab,
                pm::PasswordManagerClient& client,
                pm::PasswordFormCache& cache)
      : WebContentsObserver(&tab),
        client_(client),
        cache_(cache),
        subscription_(
            StateChanges().Add(base::BindRepeating(&VaultAutofill::State,
                                                   base::Unretained(this)))) {
    cache_->AddObserver(this);
    Schedule();
  }
  ~VaultAutofill() override {
    cache_->RemoveObserver(this);
    Reset(true, false);
  }

 private:
  Profile* profile() const {
    return Profile::FromBrowserContext(web_contents()->GetBrowserContext());
  }
  void State(Profile* owner, bool ready) {
    if (!web_contents() || owner != profile())
      return;
    if (ready)
      Schedule();
    else
      Reset(true);
  }
  void Reset(bool clear, bool restore_local = true) {
    weak_.InvalidateWeakPtrs();
    debounce_.Stop();
    pending_ = false;
    offered_.clear();
    auto driver = std::exchange(delivered_, {});
    const bool clear_fields = std::exchange(cloud_fields_, false);
    if (!clear || !driver || !driver->IsInPrimaryMainFrame())
      return;
    auto* popup = driver->GetPasswordAutofillManager();
    if (!popup)
      return;
    popup->DeleteFillData();
    if (clear_fields)
      driver->InformNoSavedCredentials(false);
    if (!restore_local)
      return;
    // 退出或锁定后只恢复当前表单原有的本机候选。即使是后台标签，也要
    // 撤销云端回调；这里不自动填入本机口令，不触发新一轮云端查询。
    for (const auto& manager : cache_->GetFormManagers()) {
      if (manager->GetDriver().get() != driver.get() ||
          !manager->IsFetchCompleted() || manager->IsBlocklisted() ||
          manager->GetBestMatches().empty())
        continue;
      const auto* form = manager->GetParsedObservedForm();
      const auto origin = driver->GetLastCommittedOrigin();
      if (form &&
          VaultFillTarget::FromForm(*form, origin.GetURL()) == target_ &&
          client_->IsFillingEnabled(origin)) {
        auto data = LocalData(*manager);
        popup->OnAddPasswordFillData(data);
        WipePasswords(data);
        break;
      }
    }
  }
  void DidStartNavigation(content::NavigationHandle* navigation) override {
    // 在旧主文档进入往返缓存前清理其候选，避免返回时复用上一个账号的填充。
    if (navigation->IsInPrimaryMainFrame() && !navigation->IsSameDocument())
      Reset(true, false);
  }
  void PrimaryPageChanged(content::Page&) override { Reset(false); }
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility == content::Visibility::VISIBLE)
      Schedule();
  }
  void OnPasswordFormParsed(pm::PasswordFormManager* manager) override {
    auto driver = manager->GetDriver();
    if (!driver || !driver->IsInPrimaryMainFrame())
      return;
    // Chromium 重新解析后会自行重建本机列表，旧表单的异步选择必须失效。
    weak_.InvalidateWeakPtrs();
    pending_ = false;
    offered_.clear();
    Schedule();
  }
  void Schedule() {
    if (!web_contents() || pending_ ||
        web_contents()->GetVisibility() != content::Visibility::VISIBLE)
      return;
    // 解析回调发生在 Chromium 自身填充之前。合并同一个页面的解析及预测更新。
    debounce_.Start(FROM_HERE, base::Milliseconds(150), this,
                    &VaultAutofill::Lookup);
  }

  // 发送请求和交付结果均重新查找，不跨异步边界保存表单指针。
  pm::PasswordFormManager* Target(const GURL& site, VaultFillTarget* target) {
    auto* tab = web_contents();
    const auto origin = tab->GetPrimaryMainFrame()->GetLastCommittedOrigin();
    auto* store = client_->GetProfilePasswordStore();
    if (tab->GetVisibility() != content::Visibility::VISIBLE ||
        !tab->GetPrimaryMainFrame()->IsActive() || origin.opaque() ||
        site != origin.GetURL() || !site.SchemeIs("https") ||
        site.DomainIs(GURL(AEGIS_LINK_PORTAL_ORIGIN).host()) ||
        client_->GetLastCommittedOrigin() != origin ||
        !client_->IsCommittedMainFrameSecure() ||
        !client_->IsSavingAndFillingEnabled(origin) ||
        !client_->IsFillingEnabled(origin) || client_->IsActorTaskActive() ||
        client_->IsPasswordChangeOngoing() || !store ||
        store->GetError() != pm::ActionableError::kNoError)
      return nullptr;
    pm::PasswordFormManager* found = nullptr;
    for (const auto& manager : cache_->GetFormManagers()) {
      auto driver = manager->GetDriver();
      if (!driver || !driver->IsInPrimaryMainFrame())
        continue;
      const auto* form = manager->GetParsedObservedForm();
      if (!form || !form->IsLikelyLoginForm())
        continue;
      if (found || !manager->IsFetchCompleted() || manager->IsBlocklisted() ||
          !manager->GetFederatedMatches().empty() ||
          driver->GetLastCommittedOrigin() != origin ||
          driver->HasCrossOriginAncestor())
        return nullptr;
      auto fields = VaultFillTarget::FromForm(*form, site);
      if (!fields)
        return nullptr;
      *target = *fields;
      found = manager.get();
    }
    return found;
  }

  void Lookup() {
    auto session = VaultPasswords::ForAutofill(profile());
    if (!session)
      return;
    const GURL site = client_->GetLastCommittedOrigin().GetURL();
    VaultFillTarget target;
    if (!Target(site, &target))
      return;
    pending_ = true;
    session->Current()->Suggestions(
        site.spec(), base::BindOnce(&VaultAutofill::Deliver, weak_.GetWeakPtr(),
                                    session, site, target));
  }

  // 保留原生首选、来源及验证标志。混合列表只交给浏览器进程中的原生菜单，
  // 不再向渲染器下发一次本地数据，从而保留页面上已有的输入和原生策略。
  autofill::PasswordFormFillData LocalData(pm::PasswordFormManager& manager) {
    return pm::CreatePasswordFormFillData(
        *manager.GetParsedObservedForm(), manager.GetBestMatches(),
        manager.GetFormFetcher()->GetPreferredMatch(),
        client_->GetLastCommittedOrigin(), true, {});
  }

  void Deliver(base::WeakPtr<VaultPasswords> session,
               GURL site,
               VaultFillTarget expected,
               std::string_view bytes) {
    pending_ = false;
    VaultFillTarget current;
    auto* manager = Target(site, &current);
    if (!session || !session->Current() || !manager || current != expected)
      return;
    const auto local = manager->GetBestMatches();
    auto names = AdditionalVaultUsernames(site, local, bytes);
    auto* features = client_->GetPasswordFeatureManager();
    auto driver = manager->GetDriver();
    auto* popup = driver->GetPasswordAutofillManager();
    if (!names || names->empty() || !features || !popup) {
      if (delivered_)
        Reset(true);
      return;
    }
    // 续期可带来其他设备的新账号。列表不变时不要重复填充或打断用户选择。
    if (delivered_.get() == driver.get() && current == target_ &&
        offered_ == *names)
      return;
    target_ = current;
    delivered_ = driver;
    offered_ = std::move(*names);
    const auto& form = *manager->GetParsedObservedForm();
    if (local.empty() && offered_.size() == 1 &&
        !form.accepts_webauthn_credentials && form.username_value.empty() &&
        !form.HasNonEmptyPasswordValue() &&
        !features->IsBiometricAuthenticationBeforeFillingEnabled() &&
        !base::FeatureList::IsEnabled(pm::features::kFillOnAccountSelect)) {
      Request(session, site, expected, true, offered_.front());
      return;
    }

    auto data = LocalData(*manager);
    MergeUsernames(data, offered_, !local.empty());
    popup->SetDeferredPassword(base::BindRepeating(&VaultAutofill::Request,
                                                   weak_.GetWeakPtr(), session,
                                                   site, expected, false));
    if (local.empty()) {
      cloud_fields_ = true;
      driver->PropagateFillDataOnParsingCompletion(data);
    } else {
      popup->OnAddPasswordFillData(data);
    }
    WipePasswords(data);
  }

  // 选择与解密完成时均校验会话、来源、原表单以及最新的本地匹配。
  // 选择期间若新增同名本地记录，丢弃异步返回的云端密码。
  pm::PasswordFormManager* CheckChoice(base::WeakPtr<VaultPasswords> session,
                                       const GURL& site,
                                       const VaultFillTarget& expected,
                                       bool automatic,
                                       const std::u16string& user) {
    if (!session || !session->Current() || !delivered_ ||
        !std::ranges::contains(offered_, user))
      return nullptr;
    VaultFillTarget current;
    auto* manager = Target(site, &current);
    if (!manager || current != expected || target_ != current ||
        manager->GetDriver().get() != delivered_.get())
      return nullptr;
    const auto local = manager->GetBestMatches();
    if (std::ranges::any_of(local, [&](const auto& item) {
          return ExactLocal(item, site) && item.username_value == user;
        }))
      return nullptr;
    const auto& form = *manager->GetParsedObservedForm();
    if (automatic &&
        (!local.empty() || offered_.size() != 1 ||
         !form.username_value.empty() || form.HasNonEmptyPasswordValue()))
      return nullptr;
    return manager;
  }
  void Request(base::WeakPtr<VaultPasswords> session,
               GURL site,
               VaultFillTarget expected,
               bool automatic,
               std::u16string user) {
    if (!CheckChoice(session, site, expected, automatic, user))
      return;
    auto name = base::UTF16ToUTF8(user);
    session->Current()->Fill(
        site.spec(), name,
        base::BindOnce(&VaultAutofill::Fill, weak_.GetWeakPtr(), session, site,
                       expected, automatic, std::move(user)));
  }

  void Fill(base::WeakPtr<VaultPasswords> session,
            GURL site,
            VaultFillTarget expected,
            bool automatic,
            std::u16string user,
            std::string_view bytes) {
    auto* manager = CheckChoice(session, site, expected, automatic, user);
    if (!manager || bytes.empty() || bytes.size() > 4096 ||
        bytes.contains('\0') || !base::IsStringUTF8(bytes)) {
      if (automatic)
        offered_.clear();
      return;
    }
    pm::StoredCredential item;
    item.url = site;
    item.signon_realm = site.spec();
    item.match_type = affiliations::MatchType::kExact;
    item.username_value = std::move(user);
    item.password_value = pm::PasswordString(base::UTF8ToUTF16(bytes));
    if (!automatic) {
      if (expected.Dispatch(*web_contents(), item))
        cloud_fields_ = true;
      return;
    }
    auto data = pm::CreatePasswordFormFillData(
        *manager->GetParsedObservedForm(), base::span_from_ref(item), &item,
        client_->GetLastCommittedOrigin(), false, {});
    cloud_fields_ = true;
    delivered_->PropagateFillDataOnParsingCompletion(data);
    WipePasswords(data);
  }

  const raw_ref<pm::PasswordManagerClient> client_;
  const raw_ref<pm::PasswordFormCache> cache_;
  base::CallbackListSubscription subscription_;
  base::OneShotTimer debounce_;
  bool pending_ = false;
  bool cloud_fields_ = false;
  VaultFillTarget target_;
  std::vector<std::u16string> offered_;
  base::WeakPtr<pm::PasswordManagerDriver> delivered_;
  base::WeakPtrFactory<VaultAutofill> weak_{this};
};
}  // namespace

void AttachVaultAutofill(content::WebContents& tab,
                         pm::PasswordManagerClient* client) {
  auto* profile = Profile::FromBrowserContext(tab.GetBrowserContext());
  if (!client || !profile->IsRegularProfile() || profile->IsGuestSession() ||
      profile->IsOffTheRecord() || tab.GetUserData(kObserver))
    return;
  auto* manager = client->GetPasswordManager();
  if (auto* cache = manager ? manager->GetPasswordFormCache() : nullptr)
    tab.SetUserData(kObserver,
                    std::make_unique<VaultAutofill>(tab, *client, *cache));
}
void DetachVaultAutofill(content::WebContents& tab) {
  tab.RemoveUserData(kObserver);
}
void VaultAutofillStateChanged(Profile& profile, bool ready) {
  StateChanges().Notify(&profile, ready);
}
}  // namespace aegis::link
