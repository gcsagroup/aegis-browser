// 密码同步的首次邀请和开启确认。只在前台原生模态框内处理，拒绝、超时、切换
// 文档或账号都不影响 Chromium 的本机保存。邀请中不展示网站口令或恢复密钥。
#include "chrome/browser/ui/webui/aegis/link_vault_consent.h"

#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "base/task/single_thread_task_runner.h"
#include "base/timer/timer.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/password_manager/chrome_password_manager_client.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "chrome/browser/ui/webui/aegis/link_vault_operation.h"
#include "chrome/common/aegis/link_account.h"
#include "components/constrained_window/constrained_window_views.h"
#include "components/os_crypt/async/browser/os_crypt_async.h"
#include "components/os_crypt/async/common/encryptor.h"
#include "components/prefs/pref_service.h"
#include "components/vector_icons/vector_icons.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "crypto/secure_util.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "ui/base/idle/idle.h"
#include "ui/base/models/image_model.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/base/ui_base_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/color/color_id.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/window/dialog_delegate.h"
#include "url/origin.h"

namespace aegis::link {
namespace {
constexpr char kConsent[] = "aegis.link.vault.consent";
using Button = ui::mojom::DialogButton;
using Widget = views::Widget;
using Box = views::BoxLayout;
std::u16string Text(const char16_t* zh,
                    const char16_t* tw,
                    const char16_t* en) {
  const auto& locale = g_browser_process->GetApplicationLocale();
  if (locale == "zh-TW" || locale == "zh-HK" || locale == "zh-MO" ||
      locale.starts_with("zh-Hant"))
    return tw;
  return locale.starts_with("zh") ? zh : en;
}

// 提示内容只由浏览器提供。邮箱单独显示，避免账号文本挤掉隐私说明。
views::Label* Paragraph(views::View* panel, std::u16string message, int width) {
  auto* label = panel->AddChildView(std::make_unique<views::Label>(message));
  label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  label->SetMultiLine(true);
  label->SetAllowCharacterBreak(true);
  label->SetMaximumWidth(width);
  return label;
}

class Consent final : public views::DialogDelegate,
                      public content::WebContentsObserver,
                      public base::SupportsUserData::Data {
 public:
  Consent(content::WebContents& tab,
          std::unique_ptr<VaultSyncOffer> offer,
          base::OnceClosure closed)
      : WebContentsObserver(&tab),
        offer_(std::move(offer)),
        closed_(std::move(closed)),
        origin_(tab.GetPrimaryMainFrame()->GetLastCommittedOrigin()) {
    SetOwnershipOfNewWidget(Widget::InitParams::CLIENT_OWNS_WIDGET);
    SetModalType(ui::mojom::ModalType::kChild);
    set_fixed_width(464);
    SetShowTitle(false);
    SetButtonStyle(Button::kOk, ui::ButtonStyle::kProminent);
    SetButtonStyle(Button::kCancel, ui::ButtonStyle::kText);
    // 窗口的无障碍名称与可见标题共用同一份本地化文案。
    const auto title = Text(u"用 Aegis Link 同步密码？", u"用 Aegis Link 同步密碼？",
                            u"Sync passwords with Aegis Link?");
    SetTitle(title);
    SetDefaultButton(static_cast<int>(Button::kNone));
    SetButtonLabel(Button::kCancel, offer_->saved || offer_->signed_out
                                        ? Text(u"仅保存在本机", u"只儲存在本機",
                                               u"Keep on this device")
                                        : Text(u"取消", u"取消", u"Cancel"));
    SetButtonLabel(Button::kOk,
                   offer_->signed_out
                       ? Text(u"前往设置", u"前往設定", u"Open settings")
                       : Text(u"开启同步", u"開啟同步", u"Turn on sync"));
    SetAcceptCallbackWithClose(
        base::BindRepeating(&Consent::AcceptStep, base::Unretained(this)));
    RegisterWindowClosingCallback(
        base::BindOnce(&Consent::Stop, base::Unretained(this)));
    auto* panel = SetContentsView(std::make_unique<views::View>());
    panel->SetLayoutManager(std::make_unique<Box>(Box::Orientation::kVertical,
                                                  gfx::Insets::VH(8, 24), 12));
    panel->AddChildView(CreateVaultConsentArt());
    auto* header = panel->AddChildView(std::make_unique<views::View>());
    header->SetLayoutManager(
        std::make_unique<Box>(Box::Orientation::kVertical, gfx::Insets(), 5));
    title_ = Paragraph(header, title, 416);
    title_->SetFontList(
        title_->font_list().DeriveWithSizeDelta(8).DeriveWithWeight(
            gfx::Font::Weight::SEMIBOLD));
    title_->SetHorizontalAlignment(gfx::ALIGN_CENTER);
    if (!offer_->signed_out) {
      email_ = profile()->GetPrefs()->GetString(kEmail);
      auto* account = Paragraph(header, base::UTF8ToUTF16(email_), 416);
      account->SetEnabledColor(ui::kColorSysOnSurfaceSubtle);
      account->SetHorizontalAlignment(gfx::ALIGN_CENTER);
    }
    description_ = Paragraph(
        panel,
        offer_->signed_out
            ? Text(u"这条密码已保存在本机。登录 Aegis Link 并开启同步后，\n"
                   u"新保存的密码就能在其他设备上自动填充。",
                   u"這筆密碼已儲存在本機。登入 Aegis Link 並開啟同步後，\n"
                   u"新儲存的密碼就能在其他裝置上自動填入。",
                   u"Saved on this device. Sign in to Aegis Link and turn on "
                   u"sync to autofill future passwords on your other devices.")
        : offer_->saved
            ? Text(u"这条密码和今后保存或更新的密码，\n"
                   u"都能在其他已开启同步的设备上自动填充。",
                   u"這筆密碼和日後儲存或更新的密碼，\n"
                   u"都能在其他已開啟同步的裝置上自動填入。",
                   u"Autofill this password and future saves or updates on "
                   u"your other devices with sync turned on.")
            : Text(u"在这台设备上自动填充 Aegis Link 中的密码，\n"
                   u"并同步今后保存或更新的密码。",
                   u"在這台裝置上自動填入 Aegis Link 中的密碼，\n"
                   u"並同步日後儲存或更新的密碼。",
                   u"Autofill your Aegis Link passwords here and sync "
                   u"passwords you save or update from now on."),
        416);
    description_->SetLineHeight(22);
    description_->SetFontList(description_->font_list().DeriveWithSizeDelta(1));
    description_->SetHorizontalAlignment(gfx::ALIGN_CENTER);
    card_ = panel->AddChildView(std::make_unique<views::View>());
    card_->SetBackground(views::CreateRoundedRectBackground(
        ui::kColorSysSurfaceContainerLow, 16));
    auto* layout = card_->SetLayoutManager(std::make_unique<Box>(
        Box::Orientation::kHorizontal, gfx::Insets::VH(14, 16), 12));
    layout->set_cross_axis_alignment(Box::CrossAxisAlignment::kStart);
    auto* icon = card_->AddChildView(std::make_unique<views::ImageView>());
    icon->SetImage(ui::ImageModel::FromVectorIcon(vector_icons::kLockIcon,
                                                  ui::kColorSysPrimary, 20));
    icon->GetViewAccessibility().SetIsIgnored(true);
    auto* copy = card_->AddChildView(std::make_unique<views::View>());
    copy->SetLayoutManager(
        std::make_unique<Box>(Box::Orientation::kVertical, gfx::Insets(), 4));
    layout->SetFlexForView(copy, 1);
    auto* caption = Paragraph(
        copy, Text(u"端到端加密", u"端對端加密", u"End-to-end encryption"),
        352);
    caption->SetFontList(
        caption->font_list().DeriveWithWeight(gfx::Font::Weight::SEMIBOLD));
    caption->SetEnabledColor(ui::kColorSysPrimary);
    auto* privacy = Paragraph(
        copy,
        Text(u"密码先在本机加密，Aegis Link 无法读取明文。\n"
             u"不会批量上传已有密码，随时可在设置中关闭。",
             u"密碼先在本機加密，Aegis Link 無法讀取明文。\n"
             u"不會批次上傳已有密碼，隨時可在設定中關閉。",
             u"Passwords are encrypted here before upload. Aegis Link "
             u"can’t read them. No bulk uploads. Turn sync off anytime "
             u"in Settings."),
        352);
    privacy->SetEnabledColor(ui::kColorSysOnSurfaceSubtle);
    privacy->SetLineHeight(20);
    status_ = Paragraph(panel, u"", 416);
    status_->SetHorizontalAlignment(gfx::ALIGN_CENTER);
    status_->SetVisible(false);
  }
  ~Consent() override {
    Stop();
    widget_.reset();
  }
  bool showing() const { return !stopped_; }
  void Show() {
    if (!Valid()) {
      Stop();
      return;
    }
    widget_ = constrained_window::ShowWebModalDialogViewsOwned(
        this, web_contents(), Widget::InitParams::CLIENT_OWNS_WIDGET);
    lock_ = ui::AddScreenLockCallback(
        base::BindRepeating(&Consent::Locked, weak_.GetWeakPtr()));
    lifetime_.Start(FROM_HERE, base::Minutes(2),
                    base::BindOnce(&Consent::Shutdown, weak_.GetWeakPtr()));
    guard_.Start(FROM_HERE, base::Milliseconds(250),
                 base::BindRepeating(&Consent::Check, weak_.GetWeakPtr()));
  }

 private:
  Profile* profile() const {
    return Profile::FromBrowserContext(web_contents()->GetBrowserContext());
  }
  bool Valid() const {
    if (stopped_ || !web_contents() || web_contents()->IsBeingDestroyed() ||
        web_contents()->GetVisibility() != content::Visibility::VISIBLE ||
        ui::CheckIdleStateIsLocked() ||
        web_contents()->GetPrimaryMainFrame()->GetLastCommittedOrigin() !=
            origin_)
      return false;
    if (offer_->signed_out)
      return profile()->GetPrefs()->GetString(kEmail).empty();
    if (!offer_->session || email_.empty() ||
        email_ != profile()->GetPrefs()->GetString(kEmail))
      return false;
    if (finished_)
      return true;
    if (!offer_->saved)
      return web_contents()->GetLastCommittedURL().GetWithoutRef() ==
             GURL(kSettingsPage);
    auto* client = ChromePasswordManagerClient::FromWebContents(web_contents());
    return client && client->IsSavingAndFillingEnabled(origin_) &&
           client->IsFillingEnabled(origin_) &&
           origin_.GetURL().spec() == offer_->saved->signon_realm;
  }
  void Resize() {
    widget_->SetSize(widget_->GetContentsView()->GetPreferredSize({}));
  }
  bool AcceptStep() {
    if (finished_ || !Valid())
      return true;
    if (offer_->signed_out) {
      // 未登录时只引导至可信设置；不跨登录保留本次网站密码。
      auto target =
          content::OpenURLParams(GURL(kSettingsPage), content::Referrer(),
                                 WindowOpenDisposition::kNewForegroundTab,
                                 ui::PAGE_TRANSITION_LINK, false);
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce(
                         [](base::WeakPtr<content::WebContents> tab,
                            content::OpenURLParams target) {
                           if (tab)
                             tab->OpenURL(target, {});
                         },
                         web_contents()->GetWeakPtr(), target));
      return true;
    }
    if (busy_)
      return false;
    if (!(lease_ = offer_->session->Acquire())) {
      Failed();
      return false;
    }
    busy_ = true;
    status_->SetVisible(false);
    SetButtonEnabled(Button::kOk, false);
    SetButtonLabel(Button::kOk,
                   Text(u"正在开启…", u"正在開啟…", u"Turning on…"));
    Resize();
    // 只有明确同意后才查询凭据绑定。不能使用保存前缓存的邮箱作为授权。
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("aegis_link_vault_consent", R"(
      semantics { sender: "Aegis Link password sync"
        description: "Verify that password sync is enabled for the displayed account."
        trigger: "The user confirms turning on password sync."
        data: "First-party session cookie." destination: OTHER
        destination_other: "Configured Aegis Link HTTPS portal" }
      policy { cookies_allowed: YES cookies_store: "Regular profile"
        setting: "Password sync in Account and sync, disabled by default."
        policy_exception_justification: "Optional account feature." })");
    lookup_ = network::SimpleURLLoader::Create(
        PortalRequest("/api/v1/auth/session"), annotation);
    lookup_->SetTimeoutDuration(base::Seconds(15));
    lookup_->DownloadToString(
        profile()
            ->GetDefaultStoragePartition()
            ->GetURLLoaderFactoryForBrowserProcess()
            .get(),
        base::BindOnce(&Consent::Verified, weak_.GetWeakPtr()), 128 * 1024);
    return false;
  }
  void Verified(std::optional<std::string> body) {
    auto loader = std::move(lookup_);
    const auto* info = loader->ResponseInfo();
    auto doc = body && info && info->mime_type == "application/json" &&
                       info->headers && info->headers->response_code() == 200
                   ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                   : std::nullopt;
    const auto* data = doc ? doc->FindDict("data") : nullptr;
    const auto* owner =
        data ? data->FindStringByDottedPath("principal.id") : nullptr;
    const auto* csrf = data ? data->FindString("csrf_token") : nullptr;
    const auto* email =
        data ? data->FindStringByDottedPath("principal.email") : nullptr;
    const auto* kind =
        data ? data->FindStringByDottedPath("principal.kind") : nullptr;
    auto* service = g_browser_process->os_crypt_async();
    if (!Valid() || !owner || !csrf || !kind || *kind != "user" || !email ||
        email_ != *email || !service ||
        VaultPasswords::ForAccount(profile(), *owner, *csrf).get() !=
            offer_->session.get()) {
      Failed();
      return;
    }
    owner_ = *owner;
    operation_ = std::make_unique<VaultOperation>(
        *profile(), offer_->session, *csrf,
        base::BindRepeating(&Consent::Output, weak_.GetWeakPtr()));
    service->GetInstance(
        base::BindOnce(&Consent::Prepared, weak_.GetWeakPtr()));
  }
  void Prepared(scoped_refptr<os_crypt_async::Encryptor> encryptor) {
    if (!Valid() || !encryptor ||
        !offer_->session->WithDevice(
            *encryptor, false,
            base::BindOnce(&Consent::Launch, weak_.GetWeakPtr())))
      Failed();
  }
  void Launch(base::span<const uint8_t, 32> seed) {
    // 只接收本次会话和登录时已有的设备种子。确认界面不收集任何口令。
    const VaultBytes fields[6] = {
        VaultBytes::From(owner_), {seed.data(), seed.size()}, {}, {}, {}, {}};
    operation_->Start(VaultMode::kEnable, fields);
  }
  void Output(VaultEvent event, std::string_view result) {
    if (!Valid() || event != VaultEvent::kReady) {
      Failed();
      return;
    }
    // Rust
    // 已验证会话绑定、设备和主密钥证明，才持久化同意。仅移交这次明确保存的条目。
    auto code = base::UTF8ToUTF16(result);
    auto session = offer_->session;
    session->SetSyncEnabled(true);
    if (!session || !session->SyncEnabled()) {
      crypto::SecureZeroBuffer(base::as_writable_byte_span(code));
      Failed();
      return;
    }
    operation_->Activate();
    session->Adopt(std::move(operation_));
    if (offer_->saved && session->Current()) {
      password_manager::PasswordForm form;
      form.signon_realm = offer_->saved->signon_realm;
      form.username_value = std::move(offer_->saved->username_value);
      form.password_value = std::move(offer_->saved->password_value);
      session->Current()->Save(form, offer_->update);
    }
    offer_->saved.reset();
    lease_.RunAndReset();
    finished_ = true;
    if (code.empty()) {
      Shutdown();
      return;
    }
    // 仅首次创建密码库时展示恢复密钥，不把它返回给设置页或网站。
    title_->SetText(
        Text(u"保存恢复密钥", u"儲存復原金鑰", u"Save your recovery key"));
    SetTitle(std::u16string(title_->GetText()));
    description_->SetText(
        Text(u"已开启密码同步。请离线保存下方密钥，忘记 "
             u"Aegis Link 密码时需要它。密钥只显示一次。",
             u"已開啟密碼同步。請離線保存下方金鑰，忘記 "
             u"Aegis Link 密碼時需要它。金鑰只顯示一次。",
             u"Sync is on. Save this one-time recovery key offline in case you "
             u"forget your Aegis Link password."));
    status_->SetBackground(views::CreateRoundedRectBackground(
        ui::kColorSysSurfaceContainerLow, 12));
    status_->SetBorder(views::CreateEmptyBorder(gfx::Insets(12)));
    status_->SetLineHeight(24);
    status_->SetVisible(true);
    status_->SetText(code);
    status_->SetSelectable(true);
    crypto::SecureZeroBuffer(base::as_writable_byte_span(code));
    card_->SetVisible(false);
    SetButtons(static_cast<int>(Button::kOk));
    SetButtonLabel(Button::kOk, Text(u"完成", u"完成", u"Done"));
    SetButtonEnabled(Button::kOk, true);
    Resize();
  }
  void Failed() {
    operation_.reset();
    lease_.RunAndReset();
    busy_ = false;
    SetButtonEnabled(Button::kOk, true);
    SetButtonLabel(Button::kOk, Text(u"重试", u"重試", u"Try again"));
    status_->SetText(
        Text(u"同步未开启。请检查网络和 Aegis Link 登录状态，本机密码不受影响。",
             u"同步未開啟。請檢查網路和 Aegis Link 登入狀態，本機密碼不受影響。",
             u"Sync is off. Check your connection and Aegis Link sign-in. Local "
             u"passwords are unchanged."));
    status_->SetVisible(true);
    Resize();
  }
  void Check() {
    if (!Valid())
      Shutdown();
  }
  void Locked(bool locked) {
    if (locked)
      Shutdown();
  }
  void WebContentsDestroyed() override { Shutdown(); }
  void PrimaryPageChanged(content::Page&) override { Shutdown(); }
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility != content::Visibility::VISIBLE)
      Shutdown();
  }
  void Shutdown() {
    if (stopped_)
      return;
    Stop();
    if (widget_)
      widget_->Close();
  }
  void Stop() {
    if (stopped_)
      return;
    stopped_ = true;
    weak_.InvalidateWeakPtrs();
    Observe(nullptr);
    guard_.Stop();
    lifetime_.Stop();
    lookup_.reset();
    operation_.reset();
    lease_.RunAndReset();
    offer_.reset();
    status_->SetText(u"");
    status_ = description_ = title_ = nullptr;
    card_ = nullptr;
    if (closed_)
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, std::move(closed_));
  }
  std::unique_ptr<VaultSyncOffer> offer_;
  base::OnceClosure closed_;
  const url::Origin origin_;
  std::string owner_, email_;
  bool stopped_ = false, finished_ = false, busy_ = false;
  raw_ptr<views::Label> title_, description_, status_;
  raw_ptr<views::View> card_;
  base::OneShotTimer lifetime_;
  base::RepeatingTimer guard_;
  base::CallbackListSubscription lock_;
  std::unique_ptr<network::SimpleURLLoader> lookup_;
  std::unique_ptr<VaultOperation> operation_;
  base::ScopedClosureRunner lease_;
  std::unique_ptr<Widget> widget_;
  base::WeakPtrFactory<Consent> weak_{this};
};
}  // namespace

void ShowVaultConsent(content::WebContents& tab,
                      std::unique_ptr<VaultSyncOffer> offer,
                      base::OnceClosure closed) {
  auto* previous = static_cast<Consent*>(tab.GetUserData(kConsent));
  if (!offer || tab.IsBeingDestroyed() || (previous && previous->showing())) {
    if (closed)
      std::move(closed).Run();
    return;
  }
  auto dialog =
      std::make_unique<Consent>(tab, std::move(offer), std::move(closed));
  auto* current = dialog.get();
  tab.SetUserData(kConsent, std::move(dialog));
  current->Show();
}
}  // namespace aegis::link
