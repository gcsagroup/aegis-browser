// 用户中心仅能请求打开三种原生窗口。网页提供的账号标识只用于拒绝错配，
// 授权来自浏览器资料中的会话和第一方接口，不向网页交付密钥、口令或结果。
#include "chrome/browser/ui/webui/aegis/link_vault_recovery.h"

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "chrome/browser/ui/webui/aegis/link_vault_dialog.h"
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"
#include "content/public/browser/message_port_provider.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/ssl_status.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "net/cert/cert_status_flags.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "third_party/blink/public/common/messaging/web_message_port.h"
#include "ui/base/idle/idle.h"
#include "url/origin.h"

namespace aegis::link {
bool IsRecoveryURL(const GURL& url) {
  if (url.path() != "/profile/password-sync") {
    return false;
  }
  const GURL portal(AEGIS_LINK_PORTAL_ORIGIN);
  return portal.SchemeIs("https") &&
         url == portal.Resolve("/profile/password-sync");
}

bool IsRecoveryPage(content::WebContents& tab) {
  if (tab.IsBeingDestroyed() || !IsRecoveryURL(tab.GetLastCommittedURL())) {
    return false;
  }
  auto* profile = Profile::FromBrowserContext(tab.GetBrowserContext());
  auto* entry = tab.GetController().GetLastCommittedEntry();
  if (!profile->IsRegularProfile() || profile->IsGuestSession() ||
      profile->IsOffTheRecord() || !entry ||
      tab.GetPrimaryMainFrame()->GetLastCommittedOrigin() !=
          url::Origin::Create(tab.GetLastCommittedURL())) {
    return false;
  }
  const auto& ssl = entry->GetSSL();
  return ssl.initialized && ssl.certificate &&
         !net::IsCertStatusError(ssl.cert_status) &&
         ssl.content_status == content::SSLStatus::NORMAL_CONTENT;
}

namespace {
using Port = blink::WebMessagePort;

// 未识别的操作绝不回退到重建。网页不能指定网络地址或提供认证材料。
std::optional<VaultSetting> Setting(std::u16string_view action) {
  if (action == u"backup") {
    return VaultSetting::kBackup;
  }
  if (action == u"recover") {
    return VaultSetting::kRecover;
  }
  if (action == u"restart") {
    return VaultSetting::kRestart;
  }
  return std::nullopt;
}

class RecoveryPage final : public content::WebContentsObserver,
                           public content::WebContentsUserData<RecoveryPage>,
                           public Port::MessageReceiver {
 public:
  ~RecoveryPage() override { Reset(); }

 private:
  friend class content::WebContentsUserData<RecoveryPage>;
  explicit RecoveryPage(content::WebContents* tab)
      : content::WebContentsObserver(tab),
        content::WebContentsUserData<RecoveryPage>(*tab) {}

  // 单页路由和直接加载都要等到顶层文档就绪，只向该来源发送一次端口。
  void Offer() {
    auto* tab = web_contents();
    if (!tab || port_.IsValid() || !IsRecoveryPage(*tab) ||
        !tab->IsDocumentOnLoadCompletedInPrimaryMainFrame()) {
      return;
    }
    auto pair = Port::CreatePair();
    document_ = tab->GetPrimaryMainFrame()->GetWeakDocumentPtr();
    port_ = std::move(pair.first);
    port_.SetReceiver(this, base::SingleThreadTaskRunner::GetCurrentDefault());
    std::vector<Port> ports;
    ports.push_back(std::move(pair.second));
    const auto sender = url::Origin::Create(GURL("chrome://aegis/"));
    const auto target = url::Origin::Create(GURL(AEGIS_LINK_PORTAL_ORIGIN));
    content::MessagePortProvider::PostMessageToFrame(
        tab->GetPrimaryPage(), &sender, &target, u"aegis.link.recovery.v1",
        std::move(ports));
  }
  bool Current() const {
    auto* tab = web_contents();
    return tab &&
           document_.AsRenderFrameHostIfValid() == tab->GetPrimaryMainFrame() &&
           IsRecoveryPage(*tab) &&
           tab->GetVisibility() == content::Visibility::VISIBLE &&
           !ui::CheckIdleStateIsLocked();
  }
  void DocumentOnLoadCompletedInPrimaryMainFrame() override { Offer(); }
  void DidFinishNavigation(content::NavigationHandle* nav) override {
    if (!nav->IsInPrimaryMainFrame() || !nav->HasCommitted()) {
      return;
    }
    if (!nav->IsSameDocument() || !IsRecoveryURL(nav->GetURL())) {
      Reset();
    }
    Offer();
  }
  void WebContentsDestroyed() override { Reset(); }
  void OnPipeError() override { Reset(); }
  void CancelLookup() {
    if (lookup_) {
      lookup_.reset();
      Finish(u"unavailable");
    }
  }
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility != content::Visibility::VISIBLE) {
      CancelLookup();
    }
  }
  void Locked(bool locked) {
    if (locked) {
      CancelLookup();
    }
  }
  void Reset() {
    lock_ = {};
    weak_.InvalidateWeakPtrs();
    lookup_.reset();
    busy_ = false;
    port_.Close();
    document_ = content::WeakDocumentPtr();
  }
  void Finish(const std::u16string& reply) {
    lock_ = {};
    busy_ = false;
    if (port_.CanPostMessage()) {
      port_.PostMessage(Port::Message(reply));
    }
  }

  // 每个请求必须消费新的真实点击，拒绝子端口、多余字段以及排队重放。
  bool OnMessage(Port::Message message) override {
    if (busy_) {
      return true;
    }
    std::u16string_view value(message.data);
    const auto split = value.find(u'\0');
    const auto setting =
        split <= 7 ? Setting(value.substr(0, split)) : std::nullopt;
    if (!setting || !message.ports.empty() || value.size() > 136 ||
        split + 1 >= value.size() ||
        value.find(u'\0', split + 1) != value.npos || !Current() ||
        !web_contents()
             ->GetPrimaryMainFrame()
             ->ConsumeTransientUserActivation()) {
      Finish(u"unavailable");
      return true;
    }
    busy_ = true;
    lock_ = ui::AddScreenLockCallback(
        base::BindRepeating(&RecoveryPage::Locked, weak_.GetWeakPtr()));
    // 先取得原生会话快照。窗口开放输入前独立复核同一账号和 CSRF，
    // 不能从普通网页登录态创建资料绑定，也不能跨重新登录复用本次点击。
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("aegis_link_recovery_session", R"(
      semantics { sender: "Aegis Link account security"
        description: "Check the signed-in user before opening a native recovery dialog."
        trigger: "The user chooses a recovery action in the account center."
        data: "First-party session cookie." destination: OTHER
        destination_other: "Configured Aegis Link HTTPS portal" }
      policy { cookies_allowed: YES cookies_store: "Regular profile"
        setting: "User selects a password recovery action."
        policy_exception_justification: "Optional account feature." })");
    lookup_ = network::SimpleURLLoader::Create(
        PortalRequest("/api/v1/auth/session"), annotation);
    lookup_->SetTimeoutDuration(base::Seconds(15));
    lookup_->DownloadToString(
        web_contents()
            ->GetBrowserContext()
            ->GetDefaultStoragePartition()
            ->GetURLLoaderFactoryForBrowserProcess()
            .get(),
        base::BindOnce(&RecoveryPage::Verified, weak_.GetWeakPtr(), *setting,
                       base::UTF16ToUTF8(value.substr(split + 1))),
        128 * 1024);
    return true;
  }

  void Verified(VaultSetting setting,
                std::string account,
                std::optional<std::string> body) {
    auto loader = std::move(lookup_);
    const auto* info = loader->ResponseInfo();
    auto json = Current() && body && info &&
                        info->mime_type == "application/json" &&
                        info->headers && info->headers->response_code() == 200
                    ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                    : std::nullopt;
    const auto* data = json ? json->FindDict("data") : nullptr;
    const auto* kind =
        data ? data->FindStringByDottedPath("principal.kind") : nullptr;
    const auto* id =
        data ? data->FindStringByDottedPath("principal.id") : nullptr;
    const auto* csrf = data ? data->FindString("csrf_token") : nullptr;
    if (!kind || *kind != "user" || !id || *id != account || !csrf ||
        csrf->empty()) {
      Finish(u"unavailable");
      return;
    }
    auto* profile =
        Profile::FromBrowserContext(web_contents()->GetBrowserContext());
    auto session = VaultPasswords::ForAccount(profile, *id, *csrf);
    if (!session ||
        (setting == VaultSetting::kBackup && !session->SyncEnabled())) {
      Finish(u"unavailable");
      return;
    }
    ShowVaultSetting(*web_contents(), setting, *id, *csrf,
                     base::BindOnce(&RecoveryPage::Finish, weak_.GetWeakPtr(),
                                    std::u16string(u"closed")));
  }

  base::CallbackListSubscription lock_;
  Port port_;
  content::WeakDocumentPtr document_;
  bool busy_ = false;
  std::unique_ptr<network::SimpleURLLoader> lookup_;
  base::WeakPtrFactory<RecoveryPage> weak_{this};
  WEB_CONTENTS_USER_DATA_KEY_DECL();
};
WEB_CONTENTS_USER_DATA_KEY_IMPL(RecoveryPage);
}  // namespace

void AttachVaultRecovery(content::WebContents& tab) {
  auto* profile = Profile::FromBrowserContext(tab.GetBrowserContext());
  if (profile->IsRegularProfile() && !profile->IsGuestSession() &&
      !profile->IsOffTheRecord()) {
    RecoveryPage::CreateForWebContents(&tab);
  }
}
}  // namespace aegis::link
