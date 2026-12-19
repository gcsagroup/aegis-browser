// 原生密码库单条保存与匹配。整个请求只使用当前 Profile 的 Chromium 密码服务。
// 不观察全库内容，不修改本机存储，存储通知只用于取消失效的操作。
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"

#include <array>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/memory/scoped_refptr.h"
#include "base/power_monitor/power_monitor.h"
#include "base/power_monitor/power_observer.h"
#include "base/strings/string_number_conversions.h"
#include "base/supports_user_data.h"
#include "base/timer/timer.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/common/aegis/link_account.h"
#include "components/password_manager/core/browser/password_form_digest.h"
#include "components/password_manager/core/browser/password_manager_client.h"
#include "components/password_manager/core/browser/password_store/password_store_consumer.h"
#include "components/password_manager/core/browser/password_store/password_store_interface.h"
#include "components/password_manager/core/common/password_manager_pref_names.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "crypto/hash.h"
#include "ui/base/idle/idle.h"
#include "url/origin.h"

namespace aegis::link {
namespace {
namespace pm = password_manager;
using Store = pm::PasswordStoreInterface;
using Credential = pm::StoredCredential;
using Form = pm::PasswordForm;
constexpr char kVaultBinding[] = "aegis.link.vault.session";
using SessionHash = std::array<uint8_t, 32>;

bool Allowed(Profile* profile) {
  return profile && profile->IsRegularProfile() && !profile->IsGuestSession() &&
         !profile->IsOffTheRecord() &&
         profile->GetPrefs()->GetBoolean(pm::prefs::kCredentialsEnableService);
}

// 锁屏通知和密码存储回调可能排在同一 UI 队列。交付凭据、解封设备种子和
// 发包前再同步检查一次，避免通知尚未分发时依赖窗口关闭来撤销权限。
bool CanUseUnlockedProfile(Profile* profile) {
  return Allowed(profile) && !ui::CheckIdleStateIsLocked();
}

// PSL、关联应用、联合凭据以及 Link 自身认证材料一律不交给密码库。
bool Eligible(const Credential& item, const GURL& origin, Form::Store store) {
  return item.in_store == store && item.scheme == Form::Scheme::kHtml &&
         item.url.is_valid() && !item.url.has_username() &&
         !item.url.has_password() && !item.blocked_by_user &&
         !item.federation_origin.IsValid() && !item.password_value.empty() &&
         item.affiliated_web_realm.empty() &&
         item.type != Form::Type::kReceivedViaSharing &&
         item.signon_realm == origin.spec() &&
         url::Origin::Create(item.url).GetURL() == origin &&
         (item.action.is_empty() ||
          url::Origin::Create(item.action).GetURL() == origin);
}

class Transfer final : public content::WebContentsObserver,
                       public pm::PasswordStoreConsumer,
                       public Store::Observer {
 public:
  Transfer(content::WebContents& tab,
           Profile* profile,
           Store* store,
           std::optional<Credential> candidate,
           VaultPasswords::Result result)
      : WebContentsObserver(&tab),
        profile_(profile->GetWeakPtr()),
        store_(store),
        origin_(tab.GetPrimaryMainFrame()->GetLastCommittedOrigin().GetURL()),
        candidate_(std::move(candidate)),
        result_(std::move(result)) {
    store_->AddObserver(this);
  }
  ~Transfer() override {
    weak_.InvalidateWeakPtrs();
    if (observing_) {
      store_->RemoveObserver(this);
    }
  }

  bool pending() const { return !!result_; }

  void Start() {
    if (!Valid() ||
        (candidate_ && !Eligible(*candidate_, origin_, Form::Store::kNotSet))) {
      Finish(std::nullopt);
      return;
    }
    deadline_.Start(FROM_HERE, base::Minutes(1),
                    base::BindOnce(&Transfer::Cancel, weak_.GetWeakPtr()));
    store_->GetLogins(
        pm::PasswordFormDigest(Form::Scheme::kHtml, origin_.spec(), origin_),
        weak_.GetWeakPtr());
  }

 private:
  bool Valid() const {
    return CanUseUnlockedProfile(profile_.get()) && web_contents() &&
           web_contents()->GetVisibility() == content::Visibility::VISIBLE &&
           web_contents()
                   ->GetPrimaryMainFrame()
                   ->GetLastCommittedOrigin()
                   .GetURL() == origin_ &&
           store_->GetError() == pm::ActionableError::kNoError;
  }

  void OnGetPasswordStoreResultsOrErrorFrom(
      Store* store,
      base::expected<std::vector<Credential>, pm::PasswordStoreBackendError>
          rows) override {
    if (!Valid() || store != store_.get() || !rows.has_value()) {
      Cancel();
      return;
    }
    // 空结果不能推出删除；候选与本机冲突时交回原生管理器处理，不覆盖任何一方。
    std::optional<Credential> item;
    for (auto& row : *rows) {
      if (row.signon_realm != origin_.spec()) {
        continue;
      }
      if (row.blocked_by_user ||
          (candidate_ && row.username_value == candidate_->username_value)) {
        Cancel();
        return;
      }
    }
    item = std::move(candidate_);
    if (!item) {
      Cancel();
      return;
    }
    // 只交付网站、用户名和单个受保护的密码。去掉表单数据、备注、历史、主键及共享元数据。
    Credential safe;
    safe.url = origin_;
    safe.signon_realm = origin_.spec();
    safe.username_value = std::move(item->username_value);
    safe.password_value = std::move(item->password_value);
    safe.skip_zero_click = true;
    Finish(std::move(safe));
  }

  void PrimaryPageChanged(content::Page&) override { Cancel(); }
  void WebContentsDestroyed() override { Cancel(); }
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility != content::Visibility::VISIBLE) {
      Cancel();
    }
  }
  void OnLoginsChanged(Store*, const pm::PasswordStoreChangeList&) override {
    Cancel();
  }
  void OnLoginsRetained(Store*, const std::vector<Credential>&) override {
    Cancel();
  }
  void OnErrorStateChanged(Store*, pm::ActionableError) override { Cancel(); }

  void Cancel() { Finish(std::nullopt); }
  void Finish(std::optional<Credential> item) {
    // 先断开所有观察和弱回调，再调用可能同步销毁 Profile 的上层。
    if (!result_) {
      return;
    }
    deadline_.Stop();
    weak_.InvalidateWeakPtrs();
    Observe(nullptr);
    store_->RemoveObserver(this);
    observing_ = false;
    candidate_.reset();
    std::move(result_).Run(std::move(item));
  }

  base::WeakPtr<Profile> profile_;
  scoped_refptr<Store> store_;
  const GURL origin_;
  std::optional<Credential> candidate_;
  VaultPasswords::Result result_;
  bool observing_ = true;
  base::OneShotTimer deadline_;
  base::WeakPtrFactory<Transfer> weak_{this};
};

// 独立命名空间，不把选择写入普通资料同步集合。缺失表示尚未询问，
// false 表示已经询问或手动关闭。旧设备种子和 OPAQUE 标记均不构成同意。
std::string ChoiceKey(std::string_view account) {
  return "sync:" + base::HexEncode(crypto::hash::Sha256(
                       std::string(AEGIS_LINK_PORTAL_ORIGIN) + "\n" +
                       std::string(account)));
}

// 生命周期由 Profile 持有，只有已校验的用户 ID 和会话指纹留在内存。
class Binding final : public base::SupportsUserData::Data,
                      public VaultPasswords,
                      public base::PowerSuspendObserver {
 public:
  Binding(Profile* profile, std::string_view id, const SessionHash& session)
      : profile_(profile->GetWeakPtr()), account_(id), session_(session) {
    base::PowerMonitor::GetInstance()->AddPowerSuspendObserver(this);
    lock_ = ui::AddScreenLockCallback(
        base::BindRepeating(&Binding::Locked, base::Unretained(this)));
  }
  ~Binding() override {
    base::PowerMonitor::GetInstance()->RemovePowerSuspendObserver(this);
    weak_.InvalidateWeakPtrs();
    live_.reset();
  }
  // 锁屏或睡眠立即放弃全部会话密钥。恢复后仅有 Cookie 不能重新解锁。
  void Locked(bool locked) {
    if (locked)
      OnSuspend();
  }
  const std::string& choice() const { return choice_; }
  bool SyncEnabled() const override {
    return profile_ && profile_->GetPrefs()
                           ->GetDict(kVaultDevices)
                           .FindBool(choice_)
                           .value_or(false);
  }
  void SetSyncEnabled(bool enabled) override {
    if (!profile_ ||
        (enabled && (!busy_ || !CanUseUnlockedProfile(profile_.get()))))
      return;
    ScopedDictPrefUpdate(profile_->GetPrefs(), kVaultDevices)
        ->Set(choice_, enabled);
    // 包括启动中、正在填充与等待用户点击的旧操作。保留设备种子及防降级标记。
    if (!enabled)
      OnSuspend();
  }
  void Adopt(std::unique_ptr<LiveVault> live) override {
    if (busy_ && SyncEnabled() && CanUseUnlockedProfile(profile_.get())) {
      ++generation_;
      live_ = std::move(live);
    }
  }
  LiveVault* Current() override {
    return SyncEnabled() && live_ && live_->active() &&
                   CanUseUnlockedProfile(profile_.get())
               ? live_.get()
               : nullptr;
  }
  void OnSuspend() override {
    weak_.InvalidateWeakPtrs();
    live_.reset();
    Release();
  }
  base::ScopedClosureRunner Acquire() override {
    if (busy_ || !CanUseUnlockedProfile(profile_.get()))
      return {};
    busy_ = true;
    return base::ScopedClosureRunner(
        base::BindOnce(&Binding::Release, weak_.GetWeakPtr()));
  }
  void Release() {
    busy_ = false;
    transport_.Cancel();
    transfer_.reset();
  }
  void Post(std::string_view csrf,
            std::string_view path,
            std::string body,
            VaultTransport::Response callback) override {
    if (!busy_ || !CanUseUnlockedProfile(profile_.get()) ||
        session_ != crypto::hash::Sha256(csrf)) {
      std::move(callback).Run(0, {});
      return;
    }
    transport_.Post(*profile_, csrf, path, std::move(body),
                    std::move(callback));
  }
  bool WithDevice(os_crypt_async::Encryptor& encryptor,
                  bool enroll,
                  DeviceConsumer consume) override {
    return busy_ && CanUseUnlockedProfile(profile_.get()) &&
           GURL(AEGIS_LINK_PORTAL_ORIGIN).SchemeIs("https") &&
           UseVaultDevice(*profile_, account_, encryptor, enroll,
                          std::move(consume));
  }
  static Binding* Get(Profile* profile) {
    return static_cast<Binding*>(profile->GetUserData(kVaultBinding));
  }
  bool Matches(std::string_view id, const SessionHash& session) const {
    return id == account_ && session == session_;
  }
  base::WeakPtr<VaultPasswords> For(std::string_view id,
                                    std::string_view csrf) {
    return Matches(id, crypto::hash::Sha256(csrf)) ? weak_.GetWeakPtr()
                                                   : nullptr;
  }
  void Match(content::WebContents& tab,
             pm::PasswordManagerClient& client,
             Credential candidate,
             Result result) override {
    const auto origin = tab.GetPrimaryMainFrame()->GetLastCommittedOrigin();
    const auto portal = GURL(AEGIS_LINK_PORTAL_ORIGIN);
    if (!busy_ || !SyncEnabled() || !CanUseUnlockedProfile(profile_.get()) ||
        tab.GetBrowserContext() != profile_.get() ||
        (transfer_ && transfer_->pending()) || origin.opaque() ||
        origin.scheme() != "https" || !portal.SchemeIs("https") ||
        origin.GetURL().DomainIs(portal.host()) ||
        client.GetPrefs() != profile_->GetPrefs() ||
        client.GetLastCommittedOrigin() != origin ||
        !client.IsSavingAndFillingEnabled(origin) ||
        !client.IsFillingEnabled(origin)) {
      std::move(result).Run(std::nullopt);
      return;
    }
    auto* store = client.GetProfilePasswordStore();
    if (!store) {
      std::move(result).Run(std::nullopt);
      return;
    }
    transfer_ = std::make_unique<Transfer>(
        tab, profile_.get(), store, std::move(candidate), std::move(result));
    transfer_->Start();
  }
  // 同一账号在原会话内再次解锁也不能继承上一把密钥下的保存确认。
  uint64_t generation() const { return generation_; }
  base::WeakPtr<Binding> ForSave() { return weak_.GetWeakPtr(); }

 private:
  base::WeakPtr<Profile> profile_;
  base::CallbackListSubscription lock_;
  std::unique_ptr<LiveVault> live_;
  const std::string account_;
  const std::string choice_ = ChoiceKey(account_);
  const SessionHash session_;
  uint64_t generation_ = 0;
  bool busy_ = false;
  VaultTransport transport_;
  std::unique_ptr<Transfer> transfer_;
  base::WeakPtrFactory<Binding> weak_{this};
};
// 开始保存和确认保存可能跨越切号、锁屏、重新登录。失效的弱引用不能重新查找替代账号。
constexpr char kPrompt[] = "aegis.link.vault.pending";
struct Prompt final : base::SupportsUserData::Data {
  base::WeakPtr<Binding> binding;
  bool signed_out = false;
  bool offer = false;
  bool update = false;
  uint64_t generation = 0;
  uint64_t version = 0;
  std::string realm;
  std::u16string username;
};

// 判定和确认时使用相同的安全边界，页面和会话均可能在气泡显示期间变化。
bool CanSyncForm(content::WebContents& tab,
                 pm::PasswordManagerClient& client,
                 const Form& form) {
  auto* profile = Profile::FromBrowserContext(tab.GetBrowserContext());
  const auto origin = tab.GetPrimaryMainFrame()->GetLastCommittedOrigin();
  // 禁止 Link 自身、非安全来源、跨站提交、关联站点、共享或联合登录及后台标签。
  if (!CanUseUnlockedProfile(profile) ||
      tab.GetVisibility() != content::Visibility::VISIBLE || origin.opaque() ||
      origin.scheme() != "https" || !client.IsCommittedMainFrameSecure() ||
      origin.GetURL().DomainIs(GURL(AEGIS_LINK_PORTAL_ORIGIN).host()) ||
      client.GetPrefs() != profile->GetPrefs() ||
      client.GetLastCommittedOrigin() != origin ||
      !client.IsSavingAndFillingEnabled(origin) ||
      !client.IsFillingEnabled(origin) || form.scheme != Form::Scheme::kHtml ||
      form.signon_realm != origin.GetURL().spec() || form.url.has_username() ||
      form.url.has_password() || url::Origin::Create(form.url) != origin ||
      (!form.action.is_empty() && url::Origin::Create(form.action) != origin) ||
      form.blocked_by_user || form.federation_origin.IsValid() ||
      !form.affiliated_web_realm.empty() ||
      form.type == Form::Type::kReceivedViaSharing ||
      form.username_value.empty() || form.password_value.empty()) {
    return false;
  }
  return true;
}
}  // namespace

VaultSaveDisposition BeginVaultSave(content::WebContents& tab,
                                    pm::PasswordManagerClient& client,
                                    const Form* form,
                                    bool update) {
  tab.RemoveUserData(kPrompt);
  if (!form || !CanSyncForm(tab, client, *form)) {
    return VaultSaveDisposition::kNative;
  }
  auto* profile = Profile::FromBrowserContext(tab.GetBrowserContext());
  auto* binding = Binding::Get(profile);
  const auto key = binding ? binding->choice() : ChoiceKey({});
  const bool offer = !profile->GetPrefs()->GetDict(kVaultDevices).contains(key);
  auto* live = binding ? binding->Current() : nullptr;
  if (!offer && !live) {
    return VaultSaveDisposition::kNative;
  }

  const VaultMatch match = live ? live->Compare(*form) : VaultMatch{};
  if (match.version && match.same) {
    return VaultSaveDisposition::kUnchanged;
  }

  auto prompt = std::make_unique<Prompt>();
  prompt->signed_out = !binding;
  prompt->offer = offer;
  if (binding) {
    prompt->binding = binding->ForSave();
    prompt->generation = binding->generation();
  }
  prompt->update = update || match.version != 0;
  prompt->version = match.version;
  prompt->realm = form->signon_realm;
  prompt->username = form->username_value;
  tab.SetUserData(kPrompt, std::move(prompt));
  return match.version ? VaultSaveDisposition::kUpdate
                       : VaultSaveDisposition::kNative;
}

std::unique_ptr<VaultSyncOffer> ConfirmVaultSave(
    content::WebContents& tab,
    pm::PasswordManagerClient& client,
    const pm::PasswordForm& form) {
  auto data = tab.TakeUserData(kPrompt);
  auto* prompt = static_cast<Prompt*>(data.get());
  if (!prompt || !CanSyncForm(tab, client, form) ||
      prompt->realm != form.signon_realm) {
    return nullptr;
  }
  auto* profile = Profile::FromBrowserContext(tab.GetBrowserContext());
  auto binding = prompt->binding;
  const bool update = prompt->update;
  const bool signed_out = prompt->signed_out;
  if ((!signed_out && !binding) || Binding::Get(profile) != binding.get() ||
      (binding && binding->generation() != prompt->generation)) {
    return nullptr;
  }

  if (!prompt->offer) {
    auto* live = binding ? binding->Current() : nullptr;
    if (!live || (prompt->version && prompt->username != form.username_value)) {
      return nullptr;
    }
    // 不把用户中途改回的原密码再次同步，也不把旧确认套到异机的新版本上。
    const auto current = live->Compare(form);
    if (!current.same && current.version == prompt->version)
      live->Save(form, update, prompt->version);
    return nullptr;
  }
  // 多个标签可能同时出现首次保存气泡。确认时重新检查，关闭邀请亦视为仅保存在本机。
  const auto key = binding ? binding->choice() : ChoiceKey({});
  if (profile->GetPrefs()->GetDict(kVaultDevices).contains(key))
    return nullptr;
  ScopedDictPrefUpdate(profile->GetPrefs(), kVaultDevices)->Set(key, false);
  auto invitation = std::make_unique<VaultSyncOffer>();
  invitation->signed_out = signed_out;
  if (binding) {
    invitation->session = binding;
    invitation->update = update;
    auto& item = invitation->saved.emplace();
    item.signon_realm = form.signon_realm;
    item.username_value = form.username_value;
    item.password_value = form.password_value;
  }
  return invitation;
}

base::WeakPtr<VaultPasswords> VaultPasswords::ForAutofill(Profile* profile) {
  auto* binding =
      CanUseUnlockedProfile(profile) ? Binding::Get(profile) : nullptr;
  return binding && binding->Current() ? binding->ForSave() : nullptr;
}

void BindVaultProfile(Profile* profile,
                      std::string_view account,
                      std::string_view csrf) {
  if (!profile || !profile->IsRegularProfile() || profile->IsOffTheRecord() ||
      profile->IsGuestSession() || account.empty() || csrf.empty()) {
    ClearVaultProfile(profile);
    return;
  }
  const auto hash = crypto::hash::Sha256(csrf);
  auto* binding = Binding::Get(profile);
  if (!binding || !binding->Matches(account, hash)) {
    profile->SetUserData(kVaultBinding,
                         std::make_unique<Binding>(profile, account, hash));
  }
}

void ClearVaultProfile(Profile* profile) {
  if (profile) {
    profile->RemoveUserData(kVaultBinding);
  }
}

base::WeakPtr<VaultPasswords> VaultPasswords::ForAccount(
    Profile* profile,
    std::string_view account,
    std::string_view csrf) {
  auto* binding = Allowed(profile) ? Binding::Get(profile) : nullptr;
  return binding ? binding->For(account, csrf) : nullptr;
}
}  // namespace aegis::link
