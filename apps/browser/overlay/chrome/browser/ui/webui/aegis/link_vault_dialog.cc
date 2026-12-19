// Windows 桌面密码库。窗口绑定原标签、主文档、账号和会话。
// 只通过原生密码管理器处理用户选中的凭据，不接受脚本消息。
#include "chrome/browser/ui/webui/aegis/link_vault_dialog.h"

#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "base/task/single_thread_task_runner.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/password_manager/chrome_password_manager_client.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "chrome/browser/ui/webui/aegis/link_vault_fill.h"
#include "chrome/browser/ui/webui/aegis/link_vault_operation.h"
#include "chrome/browser/ui/webui/aegis/link_vault_recovery.h"
#include "components/constrained_window/constrained_window_views.h"
#include "components/os_crypt/async/browser/os_crypt_async.h"
#include "components/os_crypt/async/common/encryptor.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "crypto/secure_util.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "ui/base/idle/idle.h"
#include "ui/base/models/simple_combobox_model.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/controls/combobox/combobox.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/textfield/textfield.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/window/dialog_delegate.h"

namespace aegis::link {
namespace {
constexpr char kDialog[] = "aegis.link.vault.window";
using Button = ui::mojom::DialogButton;
using Credential = VaultPasswords::Credential;
using Widget = views::Widget;

std::u16string Text(const char16_t* zh,
                    const char16_t* tw,
                    const char16_t* en) {
  const auto locale = g_browser_process->GetApplicationLocale();
  if (locale == "zh-TW" || locale == "zh-HK") {
    return tw;
  }
  return locale.starts_with("zh") ? zh : en;
}
void Wipe(std::string& value) {
  crypto::SecureZeroBuffer(base::as_writable_byte_span(value));
  value.clear();
}
void Clear(views::Textfield* field) {
  field->SetText(u"");
  field->ClearEditHistory();
}

class VaultDialog final : public views::DialogDelegate,
                          public content::WebContentsObserver,
                          public base::SupportsUserData::Data {
 public:
  explicit VaultDialog(content::WebContents* tab)
      : WebContentsObserver(tab),
        origin_(tab->GetPrimaryMainFrame()->GetLastCommittedOrigin()) {
    SetOwnershipOfNewWidget(Widget::InitParams::CLIENT_OWNS_WIDGET);
    SetModalType(ui::mojom::ModalType::kChild);
    SetTitle(Text(u"Aegis Link 密码库", u"Aegis Link 密碼庫",
                  u"Aegis Link password vault"));
    SetButtonLabel(Button::kOk, Text(u"继续", u"繼續", u"Continue"));
    SetButtonEnabled(Button::kOk, false);
    SetAcceptCallbackWithClose(
        base::BindRepeating(&VaultDialog::Submit, base::Unretained(this)));
    RegisterWindowClosingCallback(
        base::BindOnce(&VaultDialog::Stop, base::Unretained(this)));
    auto* panel = SetContentsView(std::make_unique<views::View>());
    panel->SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical, gfx::Insets::VH(16, 24), 10));
    set_fixed_width(460);
    auto label = [panel](std::u16string name) {
      auto* view = panel->AddChildView(std::make_unique<views::Label>(name));
      view->SetMultiLine(true);
      view->SetAllowCharacterBreak(true);
      view->SetMaximumWidth(412);
      view->SetHorizontalAlignment(gfx::ALIGN_LEFT);
      return view;
    };
    account_ =
        label(base::UTF8ToUTF16(std::string_view(AEGIS_LINK_PORTAL_ORIGIN)));
    std::vector<ui::SimpleComboboxModel::Item> choices;
    choices.emplace_back(
        Text(u"自动填充当前网站", u"自動填入目前網站", u"Autofill this site"));
    choices.emplace_back(Text(u"修改 Aegis Link 密码", u"變更 Aegis Link 密碼",
                              u"Change Aegis Link password"));
    action_ = panel->AddChildView(std::make_unique<views::Combobox>(
        std::make_unique<ui::SimpleComboboxModel>(std::move(choices))));
    action_->GetViewAccessibility().SetName(Text(u"操作", u"操作", u"Action"));
    action_->SetSelectedIndex(0);
    auto field = [panel](std::u16string name, bool secret) {
      auto* box = panel->AddChildView(std::make_unique<views::Textfield>());
      box->GetViewAccessibility().SetName(name);
      box->SetPlaceholderText(name);
      if (secret) {
        box->SetTextInputType(ui::TEXT_INPUT_TYPE_PASSWORD);
      }
      return box;
    };
    site_ = label(base::UTF8ToUTF16(origin_.Serialize()));
    user_ = field(Text(u"网站用户名", u"網站使用者名稱", u"Website username"),
                  false);
    password_ = field(Text(u"当前 Aegis Link 密码", u"目前的 Aegis Link 密碼",
                           u"Current Aegis Link password"),
                      true);
    extra_ = field(u"", true);
    confirm_ = field(
        Text(u"确认新密码", u"確認新密碼", u"Confirm new password"), true);
    backup_ = label(u"");
    status_ = label(u"");
    action_->SetCallback(
        base::BindRepeating(&VaultDialog::Choose, base::Unretained(this)));
    Choose();
  }
  ~VaultDialog() override {
    Stop();
    widget_.reset();
  }
  bool active() const { return !stopped_; }
  // 锁定提示和恢复窗口都不接收页面提供的口令或密钥。
  void LockedNotice(base::OnceClosure closed) {
    closed_ = std::move(closed);
    End(Text(
        u"账号已登录，密码同步暂未恢复。请检查网络。若刚重置密码，请在原设"
        u"备上用新密码重新登录，或前往用户中心的「账号安全 › 密码同步」。",
        u"帳號已登入，密碼同步暫未恢復。請檢查網路。若剛重設密碼，請在原裝"
        u"置上用新密碼重新登入，或前往使用者中心的「帳號安全 › 密碼同步」。",
        u"Signed in, but passwords are locked. Check your connection. "
        u"After a reset, sign in on your original device or use a "
        u"recovery key in the user center under Account security › Password "
        u"sync."));
    action_->SetVisible(false);
    site_->SetVisible(false);
    account_->SetVisible(false);
    SetButtons(static_cast<int>(Button::kOk));
    Show();
  }
  // 在创建窗口之前绑定操作和身份。切号、导航、隐藏、锁屏都销毁未完成的备份。
  void Settings(VaultSetting setting,
                std::string_view owner,
                std::string_view csrf,
                base::OnceClosure closed) {
    closed_ = std::move(closed);
    owner_ = owner;
    csrf_ = csrf;
    setting_ = setting;
    action_->SetVisible(false);
    // 网页的回车不能直接确认生成或重建，凭据输入只在会话复核通过后开放。
    SetDefaultButton(static_cast<int>(Button::kNone));
    Choose();
    ClearFields();
    Show();
  }
  void Show() {
    widget_ = constrained_window::ShowWebModalDialogViewsOwned(
        this, web_contents(), Widget::InitParams::CLIENT_OWNS_WIDGET);
    lock_ = ui::AddScreenLockCallback(
        base::BindRepeating(&VaultDialog::Locked, weak_.GetWeakPtr()));
    lifetime_.Start(FROM_HERE, base::Minutes(3),
                    base::BindOnce(&VaultDialog::Shutdown, weak_.GetWeakPtr()));
    if (!finished_) {
      Lookup(std::nullopt);
    }
  }

 private:
  // 网络请求期间网页端也可能退出或切换 Cookie，填充前必须再次核验会话。
  void Lookup(std::optional<Credential> candidate) {
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("aegis_link_vault_session", R"(
      semantics { sender: "Aegis Link password vault"
        description: "Confirm the current Aegis Link account before using the vault."
        trigger: "The user opens the native Aegis Link vault or confirms autofill."
        data: "First-party session cookie." destination: OTHER
        destination_other: "Configured Aegis Link HTTPS portal" }
      policy { cookies_allowed: YES cookies_store: "Regular profile"
        setting: "User opens the password vault."
        policy_exception_justification: "Optional account feature." })");
    lookup_ = network::SimpleURLLoader::Create(
        PortalRequest("/api/v1/auth/session"), annotation);
    lookup_->SetTimeoutDuration(base::Seconds(15));
    lookup_->DownloadToString(
        profile()
            ->GetDefaultStoragePartition()
            ->GetURLLoaderFactoryForBrowserProcess()
            .get(),
        base::BindOnce(&VaultDialog::Session, weak_.GetWeakPtr(),
                       std::move(candidate)),
        128 * 1024);
  }

  Profile* profile() {
    return Profile::FromBrowserContext(web_contents()->GetBrowserContext());
  }
  void Choose() {
    const auto index = action_->GetSelectedIndex().value_or(0);
    mode_ = index == 0 ? VaultMode::kFill : VaultMode::kChange;
    if (setting_) {
      mode_ = *setting_ == VaultSetting::kBackup    ? VaultMode::kBackup
              : *setting_ == VaultSetting::kRecover ? VaultMode::kRestoreBackup
                                                    : VaultMode::kRestart;
    }
    const bool fill = mode_ == VaultMode::kFill;
    site_->SetVisible(fill);
    user_->SetVisible(fill);
    password_->SetVisible(mode_ != VaultMode::kBackup &&
                          (!fill || !session_ || !session_->Current()));
    extra_->SetVisible(mode_ == VaultMode::kChange ||
                       mode_ == VaultMode::kRestoreBackup);
    confirm_->SetVisible(mode_ == VaultMode::kChange ||
                         mode_ == VaultMode::kRestart);
    auto label =
        mode_ == VaultMode::kChange
            ? Text(u"Aegis Link 新密码（15 至 128 个字符）",
                   u"Aegis Link 新密碼（15 至 128 個字元）",
                   u"New Aegis Link password (15–128 characters)")
            : Text(u"原恢复密钥", u"原復原金鑰", u"Previous recovery key");
    extra_->SetPlaceholderText(label);
    extra_->GetViewAccessibility().SetName(label);
    Clear(password_);
    Clear(extra_);
    Clear(confirm_);
    if (mode_ == VaultMode::kBackup) {
      SetTitle(Text(u"备份恢复密钥", u"備份復原金鑰", u"Back up recovery key"));
      SetButtonLabel(Button::kOk,
                     Text(u"生成密钥", u"產生金鑰", u"Generate key"));
      status_->SetText(
          Text(u"换设备后若忘记密码，可用恢复密钥找回已同步的网站密码。请离线保"
               u"管。确认新密钥后，旧密钥将失效。",
               u"換裝置後若忘記密碼，可用復原金鑰找回已同步的網站密碼。請離線保"
               u"管。確認新金鑰後，舊金鑰將失效。",
               u"Keep a recovery key offline to recover passwords if you lose "
               u"your devices. Confirming a new key replaces the old one."));
    } else if (mode_ == VaultMode::kRestart) {
      SetTitle(Text(u"重新建立密码库？", u"重新建立密碼庫？",
                    u"Start a new password vault?"));
      SetButtonLabel(Button::kOk, Text(u"新建并开启同步", u"新建並開啟同步",
                                       u"Start over and sync"));
      auto prompt = Text(u"再次输入当前密码以确认", u"再次輸入目前密碼以確認",
                         u"Repeat your current password to confirm");
      confirm_->SetPlaceholderText(prompt);
      confirm_->GetViewAccessibility().SetName(prompt);
      status_->SetText(
          Text(u"仅在邮箱重置后无法恢复时使用。重新开始后，旧库的网站密码将无法"
               u"再访问，旧恢复密钥也会失效。本机密码不受影响，不会自动上传。",
               u"僅在郵箱重設後無法復原時使用。重新開始後，舊庫的網站密碼將無法"
               u"再存取，舊復原金鑰也會失效。本機密碼不受影響，不會自動上傳。",
               u"Only after an email reset. Previous synced passwords will be "
               u"inaccessible and the old recovery key will stop working. "
               u"Local passwords stay on this device."));
    } else if (mode_ == VaultMode::kRestoreBackup) {
      SetTitle(Text(u"使用恢复密钥", u"使用復原金鑰", u"Use recovery key"));
      SetButtonLabel(Button::kOk, Text(u"恢复并开启同步", u"復原並開啟同步",
                                       u"Recover and sync"));
      status_->SetText(
          Text(u"请输入当前密码和备份的恢复密钥。成功后此密钥失效，可在用户中心"
               u"重新备份。",
               u"請輸入目前密碼和備份的復原金鑰。成功後此金鑰失效，可在使用者中"
               u"心重新備份。",
               u"Enter your current password and recovery key. After recovery, "
               u"back up a new key in the user center."));
    } else if (fill && session_ && !session_->SyncEnabled()) {
      user_->SetVisible(false);
      password_->SetVisible(false);
      status_->SetText(Text(
          u"密码同步已关闭。如需使用，请在「设置 › 账号与同步」中开启。",
          u"密碼同步已關閉。請在「設定 › 帳號與同步」中開啟。",
          u"Password sync is off. Turn it on in Settings › Account and sync."));
    } else if (fill) {
      status_->SetText(Text(u"请先聚焦网站登录框。仅填入上方网站，不自动提交。",
                            u"請先聚焦網站登入欄。僅填入上方網站，不自動提交。",
                            u"Focus the login field first. Only the site above "
                            u"is filled, without submitting."));
    } else {
      status_->SetText(Text(u"请验证当前 Aegis Link 密码。",
                            u"請驗證目前的 Aegis Link 密碼。",
                            u"Confirm your current Aegis Link password."));
    }
    Resize();
  }
  void Resize() {
    if (widget_ && !stopped_) {
      widget_->SetSize(widget_->GetContentsView()->GetPreferredSize({}));
    }
  }
  void Session(std::optional<Credential> candidate,
               std::optional<std::string> body) {
    auto loader = std::move(lookup_);
    auto* info = loader->ResponseInfo();
    auto json = body && info && info->mime_type == "application/json" &&
                        info->headers && info->headers->response_code() == 200
                    ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                    : std::nullopt;
    auto* data = json ? json->FindDict("data") : nullptr;
    const auto* id =
        data ? data->FindStringByDottedPath("principal.id") : nullptr;
    const auto* csrf = data ? data->FindString("csrf_token") : nullptr;
    const auto* email =
        data ? data->FindStringByDottedPath("principal.email") : nullptr;
    const auto* kind =
        data ? data->FindStringByDottedPath("principal.kind") : nullptr;
    const bool authenticated = id && csrf && email && kind && *kind == "user" &&
                               !csrf->empty() && !email->empty();
    if (candidate) {
      if (!authenticated || *id != owner_ || *csrf != csrf_ || !Valid()) {
        Failed();
        return;
      }
      Fill(*candidate);
      return;
    }
    if (!authenticated ||
        (setting_ && (!IsRecoveryPage(*web_contents()) || *id != owner_ ||
                      *csrf != csrf_)) ||
        !(session_ = VaultPasswords::ForAccount(profile(), *id, *csrf)) ||
        (mode_ == VaultMode::kBackup && !session_->SyncEnabled()) ||
        !(lease_ = session_->Acquire())) {
      End(Text(u"请先登录 Aegis Link，并关闭其他密码库窗口。",
               u"請先登入 Aegis Link，並關閉其他密碼庫視窗。",
               u"Sign in to Aegis Link and close any other vault window."));
      return;
    }
    owner_ = *id;
    csrf_ = *csrf;
    Choose();
    account_->SetText(base::UTF8ToUTF16(
        setting_ ? *email : *email + "  ·  " + AEGIS_LINK_PORTAL_ORIGIN));
    SetButtonEnabled(Button::kOk, true);
    guard_.Start(
        FROM_HERE, base::Milliseconds(250),
        base::BindRepeating(&VaultDialog::CheckSession, weak_.GetWeakPtr()));
    Resize();
  }
  // 只允许当前文档。页面、Profile、Cookie 绑定和终端锁定状态在交付时再次检查。
  bool Valid() const {
    return !stopped_ && session_ && web_contents() &&
           (!setting_ || IsRecoveryPage(*web_contents())) &&
           !web_contents()->IsBeingDestroyed() &&
           web_contents()->GetVisibility() == content::Visibility::VISIBLE &&
           !ui::CheckIdleStateIsLocked() &&
           web_contents()->GetPrimaryMainFrame()->GetLastCommittedOrigin() ==
               origin_;
  }
  void CheckSession() {
    if (!Valid()) {
      Shutdown();
    }
  }
  bool Submit() {
    if (finished_) {
      return true;
    }
    if (!Valid()) {
      return true;
    }
    if (mode_ == VaultMode::kFill && !session_->SyncEnabled()) {
      return true;
    }
    if (confirming_) {
      auto value = base::UTF16ToUTF8(extra_->GetText());
      backup_->SetText(u"");
      Clear(extra_);
      extra_->SetVisible(false);
      confirming_ = false;
      SetButtonEnabled(Button::kOk, false);
      operation_->Confirm(value);
      Wipe(value);
      return false;
    }
    if (busy_) {
      return false;
    }
    if ((password_->GetVisible() && password_->GetText().empty()) ||
        password_->GetText().size() > 512 ||
        (mode_ == VaultMode::kChange &&
         (extra_->GetText() != confirm_->GetText() ||
          extra_->GetText().size() < 15)) ||
        (mode_ == VaultMode::kRestart &&
         password_->GetText() != confirm_->GetText()) ||
        (mode_ == VaultMode::kRestoreBackup &&
         extra_->GetText().size() != 80)) {
      status_->SetText(
          Text(u"请检查密码、确认输入或恢复密钥。",
               u"請檢查密碼、確認輸入或復原金鑰。",
               u"Check your password, confirmation or recovery key."));
      Resize();
      return false;
    }
    busy_ = true;
    SetButtonEnabled(Button::kOk, false);
    action_->SetEnabled(false);
    user_->SetEnabled(false);
    status_->SetText(Text(u"正在验证…", u"正在驗證…", u"Verifying…"));
    if (mode_ == VaultMode::kFill) {
      auto* client =
          ChromePasswordManagerClient::FromWebContents(web_contents());
      if (!client || origin_.opaque() || origin_.scheme() != "https" ||
          origin_.GetURL().DomainIs(GURL(AEGIS_LINK_PORTAL_ORIGIN).host()) ||
          user_->GetText().empty() || user_->GetText().size() > 1024 ||
          !client->IsSavingAndFillingEnabled(origin_) ||
          !client->IsFillingEnabled(origin_)) {
        Failed();
        return false;
      }
      if (!(target_ = VaultFillTarget::Find(*web_contents()))) {
        Failed();
        return false;
      }
      if (!password_->GetVisible()) {
        auto* live = session_->Current();
        if (!live) {
          Failed();
          return false;
        }
        live->Fill(origin_.GetURL().spec(), base::UTF16ToUTF8(user_->GetText()),
                   base::BindOnce(&VaultDialog::Output, weak_.GetWeakPtr(),
                                  VaultEvent::kFill));
        return false;
      }
    }
    Device();
    return false;
  }
  void Device() {
    auto* service = g_browser_process->os_crypt_async();
    if (!service) {
      Failed();
      return;
    }
    service->GetInstance(
        base::BindOnce(&VaultDialog::Prepared, weak_.GetWeakPtr()));
  }
  void Prepared(scoped_refptr<os_crypt_async::Encryptor> encryptor) {
    if (!Valid() || !encryptor ||
        !session_->WithDevice(
            *encryptor, mode_ != VaultMode::kBackup,
            base::BindOnce(&VaultDialog::Launch, weak_.GetWeakPtr()))) {
      Failed();
    }
  }
  void Launch(base::span<const uint8_t, 32> seed) {
    if (!Valid()) {
      Failed();
      return;
    }
    operation_ = std::make_unique<VaultOperation>(
        *profile(), session_, csrf_,
        base::BindRepeating(&VaultDialog::Output, weak_.GetWeakPtr()));
    auto password = base::UTF16ToUTF8(password_->GetText());
    std::string extra;
    if (mode_ == VaultMode::kChange || mode_ == VaultMode::kRestoreBackup) {
      extra = base::UTF16ToUTF8(extra_->GetText());
    }
    auto user = base::UTF16ToUTF8(user_->GetText());
    auto realm = setting_ ? std::string() : origin_.GetURL().spec();
    VaultBytes fields[] = {
        VaultBytes::From(owner_),   {seed.data(), seed.size()},
        VaultBytes::From(password), VaultBytes::From(extra),
        VaultBytes::From(realm),    VaultBytes::From(user)};
    ClearFields();
    operation_->Start(mode_, fields);
    Wipe(password);
    Wipe(extra);
    Resize();
  }
  void ClearFields() {
    for (auto* field : {password_.get(), extra_.get(), confirm_.get()}) {
      Clear(field);
      field->SetVisible(false);
    }
    backup_->SetText(u"");
  }
  void Output(VaultEvent event, std::string_view value) {
    if (!Valid()) {
      Failed();
      return;
    }
    if (event == VaultEvent::kBackup && value.size() == 80 &&
        mode_ == VaultMode::kBackup) {
      auto secret = base::UTF8ToUTF16(value);
      backup_->SetText(secret);
      crypto::SecureZeroBuffer(base::as_writable_byte_span(secret));
      backup_->SetSelectable(true);
      SetButtonLabel(Button::kOk,
                     Text(u"确认备份", u"確認備份", u"Confirm backup"));
      status_->SetText(Text(u"请离线保存，重新输入完整恢复密钥后才会提交。",
                            u"請離線保存，重新輸入完整復原金鑰後才會提交。",
                            u"Save this recovery key offline, then re-enter it "
                            u"in full to confirm."));
      const auto label =
          Text(u"确认恢复密钥", u"確認復原金鑰", u"Confirm recovery key");
      extra_->SetPlaceholderText(label);
      extra_->GetViewAccessibility().SetName(label);
      extra_->SetVisible(true);
      extra_->RequestFocus();
      confirming_ = true;
      SetButtonEnabled(Button::kOk, true);
      Resize();
      return;
    }
    if (event == VaultEvent::kFill && mode_ == VaultMode::kFill &&
        !value.empty()) {
      auto* client =
          ChromePasswordManagerClient::FromWebContents(web_contents());
      if (!client) {
        Failed();
        return;
      }
      Credential item;
      item.url = origin_.GetURL();
      item.signon_realm = item.url.spec();
      item.username_value = user_->GetText();
      item.password_value =
          password_manager::PasswordString(base::UTF8ToUTF16(value));
      session_->Match(
          *web_contents(), *client, std::move(item),
          base::BindOnce(&VaultDialog::Verified, weak_.GetWeakPtr()));
      return;
    }
    if (event == VaultEvent::kReady && value.empty() &&
        (mode_ == VaultMode::kRestart || mode_ == VaultMode::kRestoreBackup)) {
      // 只有用户点击明确写着开启同步的按钮，且新会话已证明持有主密钥，才交给自动填充。
      session_->SetSyncEnabled(true);
      if (!session_ || !session_->SyncEnabled()) {
        Failed();
        return;
      }
      operation_->Activate();
      session_->Adopt(std::move(operation_));
      End(Text(u"密码同步已开启。", u"密碼同步已開啟。",
               u"Password sync is on."));
      return;
    }
    if (event != VaultEvent::kDone) {
      Failed();
      return;
    }
    if (mode_ == VaultMode::kBackup) {
      End(Text(u"恢复密钥已生效，请妥善保管。", u"復原金鑰已生效，請妥善保管。",
               u"Your recovery key is active. Keep it safe."));
    } else if (mode_ == VaultMode::kChange) {
      End(Text(u"密码已修改，请重新登录 Aegis Link。",
               u"密碼已變更，請重新登入 Aegis Link。",
               u"Password changed. Sign in to Aegis Link again."));
      ClearSession(profile());
    } else {
      End(Text(u"操作已完成。", u"操作已完成。", u"Completed."));
    }
  }
  // 密码只交给当前主文档的 Chromium 驱动。不注入脚本、不跨框架、也不自动提交。
  void Verified(std::optional<Credential> item) {
    if (!Valid() || !item || item->username_value != user_->GetText() ||
        item->url != origin_.GetURL()) {
      Failed();
      return;
    }
    Lookup(std::move(item));
  }
  void Fill(const Credential& item) {
    auto* client = ChromePasswordManagerClient::FromWebContents(web_contents());
    if (!client || !client->IsFillingEnabled(origin_) ||
        !client->IsSavingAndFillingEnabled(origin_) || !target_ ||
        !target_->Dispatch(*web_contents(), item)) {
      Failed();
      return;
    }
    Shutdown();
  }
  void Failed() {
    if (setting_) {
      End(
          Text(u"操作未确认。请检查网络和账号状态。仅在邮箱重置后原设备无法恢复"
               u"时才可重新建库。",
               u"操作未確認。請檢查網路和帳號狀態。僅在郵箱重設後原裝置無法復原"
               u"時才可重新建庫。",
               u"Check your connection and account. A new vault is only "
               u"available after an email reset when this device cannot "
               u"recover the old one."));
      return;
    }
    End(Text(u"未完成。请检查登录、网络或本机同名密码。",
             u"未完成。請檢查登入、網路或本機同名密碼。",
             u"Check sign-in, connectivity or a conflicting local "
             u"password."));
  }
  void End(std::u16string message) {
    if (stopped_ || finished_) {
      return;
    }
    finished_ = true;
    ClearFields();
    operation_.reset();
    guard_.Stop();
    lease_.RunAndReset();
    Wipe(csrf_);
    action_->SetEnabled(false);
    user_->SetVisible(false);
    status_->SetText(message);
    SetButtonEnabled(Button::kOk, true);
    SetButtonLabel(Button::kOk, Text(u"关闭", u"關閉", u"Close"));
    Resize();
  }
  void Locked(bool locked) {
    if (locked) {
      Shutdown();
    }
  }
  void WebContentsDestroyed() override { Shutdown(); }
  void PrimaryPageChanged(content::Page&) override { Shutdown(); }
  // 单页路由切换不会触发 PrimaryPageChanged，离开密码同步页同样撤销本次操作。
  void DidFinishNavigation(content::NavigationHandle* nav) override {
    if (setting_ && nav->IsInPrimaryMainFrame() && nav->HasCommitted() &&
        !IsRecoveryPage(*web_contents())) {
      Shutdown();
    }
  }
  void OnVisibilityChanged(content::Visibility v) override {
    if (v != content::Visibility::VISIBLE) {
      Shutdown();
    }
  }
  void Shutdown() {
    if (stopped_) {
      return;
    }
    Stop();
    if (widget_) {
      widget_->Close();
    }
  }
  void Stop() {
    if (stopped_) {
      return;
    }
    stopped_ = true;
    weak_.InvalidateWeakPtrs();
    Observe(nullptr);
    lifetime_.Stop();
    guard_.Stop();
    lookup_.reset();
    operation_.reset();
    lease_.RunAndReset();
    ClearFields();
    Wipe(csrf_);
    // 标签可能比窗口存活更久，窗口子控件销毁前解除全部非拥有引用。
    action_ = nullptr;
    account_ = site_ = backup_ = status_ = nullptr;
    user_ = password_ = extra_ = confirm_ = nullptr;
    if (closed_) {
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, std::move(closed_));
    }
  }

  std::optional<VaultSetting> setting_;
  base::OnceClosure closed_;
  const url::Origin origin_;
  std::string owner_, csrf_;
  VaultMode mode_ = VaultMode::kFill;
  bool busy_ = false, confirming_ = false, finished_ = false, stopped_ = false;
  raw_ptr<views::Combobox> action_;
  raw_ptr<views::Label> account_, site_, backup_, status_;
  raw_ptr<views::Textfield> user_, password_, extra_, confirm_;
  std::unique_ptr<network::SimpleURLLoader> lookup_;
  std::optional<VaultFillTarget> target_;
  base::WeakPtr<VaultPasswords> session_;
  base::ScopedClosureRunner lease_;
  std::unique_ptr<VaultOperation> operation_;
  base::OneShotTimer lifetime_;
  base::RepeatingTimer guard_;
  base::CallbackListSubscription lock_;
  std::unique_ptr<Widget> widget_;
  base::WeakPtrFactory<VaultDialog> weak_{this};
};
}  // namespace
void ShowVaultLocked(content::WebContents* tab, base::OnceClosure closed) {
  auto result = std::make_unique<VaultDialog>(tab);
  auto* view = result.get();
  tab->SetUserData("aegis.link.vault.result", std::move(result));
  view->LockedNotice(std::move(closed));
}
void ShowVaultSetting(content::WebContents& tab,
                      VaultSetting setting,
                      std::string_view owner,
                      std::string_view csrf,
                      base::OnceClosure closed) {
  auto* previous = static_cast<VaultDialog*>(tab.GetUserData(kDialog));
  if ((previous && previous->active()) || tab.IsBeingDestroyed() ||
      owner.empty() || csrf.empty() || !IsRecoveryPage(tab) ||
      tab.GetVisibility() != content::Visibility::VISIBLE ||
      ui::CheckIdleStateIsLocked()) {
    std::move(closed).Run();
    return;
  }
  auto dialog = std::make_unique<VaultDialog>(&tab);
  auto* current = dialog.get();
  tab.SetUserData(kDialog, std::move(dialog));
  current->Settings(setting, owner, csrf, std::move(closed));
}
void ShowVaultDialog(content::WebContents* tab) {
  if (!tab || tab->IsBeingDestroyed() ||
      !GURL(AEGIS_LINK_PORTAL_ORIGIN).SchemeIs("https")) {
    return;
  }
  auto* profile = Profile::FromBrowserContext(tab->GetBrowserContext());
  if (!profile->IsRegularProfile() || profile->IsGuestSession() ||
      profile->IsOffTheRecord()) {
    return;
  }
  auto* previous = static_cast<VaultDialog*>(tab->GetUserData(kDialog));
  if (previous && previous->active()) {
    return;
  }
  auto dialog = std::make_unique<VaultDialog>(tab);
  auto* current = dialog.get();
  tab->SetUserData(kDialog, std::move(dialog));
  current->Show();
}
}  // namespace aegis::link
