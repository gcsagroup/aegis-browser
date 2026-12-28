// 浏览器主动打开的 Aegis Link 登录页与本机认证内核之间的窄接口。
// 页面只能提交用户刚确认的本次账号输入，回执不包含密钥、密码或会话令牌。
#include "chrome/browser/ui/webui/aegis/link_vault_portal.h"

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_session.h"
#include "chrome/browser/ui/webui/aegis/link_vault_dialog.h"
#include "chrome/browser/ui/webui/aegis/link_vault_operation.h"
#include "components/os_crypt/async/browser/os_crypt_async.h"
#include "components/os_crypt/async/common/encryptor.h"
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
#include "crypto/secure_util.h"
#include "net/cert/cert_status_flags.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "third_party/blink/public/common/messaging/web_message_port.h"
#include "ui/base/idle/idle.h"
#include "url/origin.h"

namespace aegis::link {
namespace {
using Port = blink::WebMessagePort;

// URL 片段只协商页面行为。真正的入口资格来自本标签的 LoginReturn 与精确的 HTTPS
// 文档。
class PortalSignIn final : public content::WebContentsObserver,
                           public content::WebContentsUserData<PortalSignIn>,
                           public Port::MessageReceiver {
 public:
  ~PortalSignIn() override { Reset(); }

 private:
  friend class content::WebContentsUserData<PortalSignIn>;
  explicit PortalSignIn(content::WebContents* tab)
      : content::WebContentsObserver(tab),
        content::WebContentsUserData<PortalSignIn>(*tab) {
    lock_ = ui::AddScreenLockCallback(
        base::BindRepeating(&PortalSignIn::Locked, base::Unretained(this)));
  }
  Profile* profile() const {
    return Profile::FromBrowserContext(web_contents()->GetBrowserContext());
  }

  bool Trusted() const {
    auto* tab = web_contents();
    if (!tab || tab->IsBeingDestroyed() || !profile()->IsRegularProfile() ||
        profile()->IsOffTheRecord() || profile()->IsGuestSession() ||
        GetBrowserLoginState(tab) != BrowserLoginState::kInProgress)
      return false;
    auto* entry = tab->GetController().GetLastCommittedEntry();
    const auto& url = tab->GetLastCommittedURL();
    if (!entry || !IsVaultLoginURL(url) ||
        !IsBrowserLoginCredential(tab, url) ||
        tab->GetPrimaryMainFrame()->GetLastCommittedOrigin() !=
            url::Origin::Create(url))
      return false;
    const auto& ssl = entry->GetSSL();
    return ssl.initialized && ssl.certificate &&
           !net::IsCertStatusError(ssl.cert_status) &&
           ssl.content_status == content::SSLStatus::NORMAL_CONTENT;
  }
  bool Current() const {
    return Trusted() &&
           document_.AsRenderFrameHostIfValid() ==
               web_contents()->GetPrimaryMainFrame() &&
           web_contents()->GetVisibility() == content::Visibility::VISIBLE &&
           !ui::CheckIdleStateIsLocked();
  }
  // 只向顶层固定来源发送空的通道邀请。浏览器不读取
  // DOM，也不对其他门户页面注册接口。
  void Offer() {
    if (!Trusted() || port_.IsValid() ||
        !web_contents()->IsDocumentOnLoadCompletedInPrimaryMainFrame())
      return;
    auto pair = Port::CreatePair();
    document_ = web_contents()->GetPrimaryMainFrame()->GetWeakDocumentPtr();
    port_ = std::move(pair.first);
    port_.SetReceiver(this, base::SingleThreadTaskRunner::GetCurrentDefault());
    std::vector<Port> ports;
    ports.push_back(std::move(pair.second));
    const auto sender = url::Origin::Create(GURL("chrome://aegis/"));
    const auto target = url::Origin::Create(GURL(AEGIS_LINK_PORTAL_ORIGIN));
    content::MessagePortProvider::PostMessageToFrame(
        web_contents()->GetPrimaryPage(), &sender, &target,
        u"aegis.link.signin.v1", std::move(ports));
  }
  void DocumentOnLoadCompletedInPrimaryMainFrame() override { Offer(); }
  void DidStartNavigation(content::NavigationHandle* nav) override {
    if (nav->IsInPrimaryMainFrame() &&
        (!nav->IsSameDocument() || !IsVaultLoginURL(nav->GetURL())))
      Reset();
  }
  void DidFinishNavigation(content::NavigationHandle* nav) override {
    if (!nav->IsInPrimaryMainFrame())
      return;
    if (!Trusted()) {
      Reset();
      return;
    }
    if (nav->IsSameDocument())
      Offer();
  }
  void WebContentsDestroyed() override { Reset(); }
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility != content::Visibility::VISIBLE && busy_)
      Finish(u"cancelled");
    if (visibility == content::Visibility::VISIBLE)
      Offer();
  }
  void Locked(bool locked) {
    if (locked && busy_)
      Finish(u"cancelled");
  }
  void OnPipeError() override { Reset(); }

  // 每次提交都要求独立的前台手势。拒绝子端口、嵌入分隔符和过长输入，不能指定操作或网络地址。
  bool OnMessage(Port::Message message) override {
    auto& text = message.data;
    const auto split = text.find(u'\0');
    const bool allowed =
        message.ports.empty() && text.size() <= 833 && split > 0 &&
        split <= 320 && split + 1 < text.size() &&
        text.find(u'\0', split + 1) == text.npos && !busy_ && Current() &&
        web_contents()->GetPrimaryMainFrame()->ConsumeTransientUserActivation();
    if (!allowed) {
      crypto::SecureZeroBuffer(base::as_writable_byte_span(text));
      if (!busy_ && port_.CanPostMessage())
        port_.PostMessage(Port::Message(u"cancelled"));
      return true;
    }
    const auto raw = std::u16string_view(text);
    auto email = base::UTF16ToUTF8(raw.substr(0, split));
    auto password = base::UTF16ToUTF8(raw.substr(split + 1));
    crypto::SecureZeroBuffer(base::as_writable_byte_span(text));
    busy_ = true;
    // 登录启动后立即撤回旧绑定，切号期间打开的保存提示也不能移交给下一个账号。
    ClearVaultProfile(profile());
    operation_ = std::make_unique<VaultOperation>(
        *profile(), nullptr, std::string(),
        base::BindRepeating(&PortalSignIn::Output, weak_.GetWeakPtr()));
    VaultBytes fields[6] = {{}, {}, VaultBytes::From(password),
                            {}, {}, VaultBytes::From(email)};
    operation_->Start(VaultMode::kLogin, fields);
    crypto::SecureZeroBuffer(base::as_writable_byte_span(password));
    lifetime_.Start(
        FROM_HERE, base::Minutes(3),
        base::BindOnce(&PortalSignIn::TimedOut, weak_.GetWeakPtr()));
    return true;
  }

  void Output(VaultEvent event, std::string_view value) {
    if (!Current()) {
      Finish(u"cancelled");
      return;
    }
    if ((event == VaultEvent::kAuthenticated ||
         event == VaultEvent::kAccountOnly) &&
        !lookup_ && !session_) {
      auto binding = base::JSONReader::ReadDict(value, base::JSON_PARSE_RFC);
      const auto* owner = binding ? binding->FindString("id") : nullptr;
      const auto* csrf = binding ? binding->FindString("csrf") : nullptr;
      if (!owner || !csrf || owner->empty() || csrf->empty()) {
        Finish(u"failed");
        return;
      }
      owner_ = *owner;
      csrf_ = *csrf;
      Verify(event == VaultEvent::kAccountOnly);
      return;
    }
    if (!session_) {
      Finish(event == VaultEvent::kFailure ? u"denied" : u"failed");
      return;
    }
    // 同步关闭时预备失败也不能阻断账号登录，更不能将操作移交给自动填充。
    if (preparing_) {
      Finish(u"ok");
      return;
    }
    if (event != VaultEvent::kReady || !value.empty() ||
        !session_->SyncEnabled()) {
      Notice();
      return;
    }
    // 登录仅激活已获同意的密码库，任何密钥材料都不得通过登录回调交付。
    operation_->Activate();
    session_->Adopt(std::move(operation_));
    if (session_->Current())
      Finish(u"ok");
    else
      Notice();
  }
  void Verify(bool account_only) {
    // 认证成功回执与真实的第一方 Cookie 必须指向同一用户和同一会话。
    constexpr auto annotation = net::DefineNetworkTrafficAnnotation(
        "aegis_link_vault_portal_session", R"(
      semantics { sender: "Aegis Link sign-in"
        description: "Confirm the Aegis Link session before unlocking the password vault."
        trigger: "User submits the browser's Aegis Link sign-in form."
        data: "First-party session cookie." destination: OTHER
        destination_other: "Configured Aegis Link HTTPS portal" }
      policy { cookies_allowed: YES cookies_store: "Regular profile"
        setting: "Sign in to Aegis Link."
        policy_exception_justification: "Optional account feature." })");
    lookup_ = network::SimpleURLLoader::Create(
        PortalRequest("/api/v1/auth/session"), annotation);
    lookup_->SetTimeoutDuration(base::Seconds(15));
    lookup_->DownloadToString(profile()
                                  ->GetDefaultStoragePartition()
                                  ->GetURLLoaderFactoryForBrowserProcess()
                                  .get(),
                              base::BindOnce(&PortalSignIn::Verified,
                                             weak_.GetWeakPtr(), account_only),
                              128 * 1024);
  }
  void Verified(bool account_only, std::optional<std::string> body) {
    auto loader = std::move(lookup_);
    const auto* info = loader->ResponseInfo();
    auto json = Current() && body && info &&
                        info->mime_type == "application/json" &&
                        info->headers && info->headers->response_code() == 200
                    ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC)
                    : std::nullopt;
    const auto* data = json ? json->FindDict("data") : nullptr;
    const auto* id =
        data ? data->FindStringByDottedPath("principal.id") : nullptr;
    const auto* csrf = data ? data->FindString("csrf_token") : nullptr;
    if (!id || !csrf || *id != owner_ || *csrf != csrf_ ||
        !AcceptSession(profile(), *data)) {
      Finish(u"failed");
      return;
    }
    // 停迁账号也要核对 Cookie 和 CSRF，之后立即结束，不进入设备或密码库流程。
    if (account_only) {
      Finish(u"ok");
      return;
    }
    session_ = VaultPasswords::ForAccount(profile(), owner_, csrf_);
    // 尚未同意时只做双域证明；不申请目录、读写授权或创建密码库。
    if (!session_) {
      Finish(u"ok");
      return;
    }
    preparing_ = !session_->SyncEnabled();
    auto* service = g_browser_process->os_crypt_async();
    if (!service || !(lease_ = session_->Acquire())) {
      Notice();
      return;
    }
    service->GetInstance(
        base::BindOnce(&PortalSignIn::Prepared, weak_.GetWeakPtr()));
  }
  void Prepared(scoped_refptr<os_crypt_async::Encryptor> encryptor) {
    if (!Current() || !session_) {
      Finish(u"cancelled");
      return;
    }
    if (!encryptor ||
        !session_->WithDevice(
            *encryptor, true,
            base::BindOnce(&PortalSignIn::BindDevice, weak_.GetWeakPtr())))
      Notice();
  }
  void BindDevice(base::span<const uint8_t, 32> seed) {
    operation_->Bind(session_, csrf_, seed);
  }
  // 账号登录成功但开库失败时，保留登录结果并提示本机恢复选项。
  void Notice() {
    operation_.reset();
    lease_.RunAndReset();
    if (preparing_) {
      Finish(u"ok");
      return;
    }
    ShowVaultLocked(web_contents(), base::BindOnce(&PortalSignIn::Acknowledged,
                                                   weak_.GetWeakPtr()));
  }
  void Acknowledged() { Finish(Current() ? u"ok" : u"cancelled"); }
  void TimedOut() { Finish(u"failed"); }
  void Finish(const std::u16string& result) {
    ClearAttempt();
    if (port_.CanPostMessage())
      port_.PostMessage(Port::Message(result));
  }
  void ClearAttempt() {
    weak_.InvalidateWeakPtrs();
    lifetime_.Stop();
    lookup_.reset();
    operation_.reset();
    lease_.RunAndReset();
    session_.reset();
    owner_.clear();
    crypto::SecureZeroBuffer(base::as_writable_byte_span(csrf_));
    csrf_.clear();
    busy_ = false;
    preparing_ = false;
  }
  void Reset() {
    ClearAttempt();
    port_.Close();
    document_ = content::WeakDocumentPtr();
  }

  Port port_;
  content::WeakDocumentPtr document_;
  base::CallbackListSubscription lock_;
  bool busy_ = false;
  bool preparing_ = false;
  std::string owner_, csrf_;
  std::unique_ptr<VaultOperation> operation_;
  std::unique_ptr<network::SimpleURLLoader> lookup_;
  base::WeakPtr<VaultPasswords> session_;
  base::ScopedClosureRunner lease_;
  base::OneShotTimer lifetime_;
  base::WeakPtrFactory<PortalSignIn> weak_{this};
  WEB_CONTENTS_USER_DATA_KEY_DECL();
};
WEB_CONTENTS_USER_DATA_KEY_IMPL(PortalSignIn);
}  // namespace
bool IsVaultLoginURL(const GURL& url) {
  const GURL origin(AEGIS_LINK_PORTAL_ORIGIN);
  return origin.SchemeIs("https") &&
         url == origin.Resolve("/login/browser#aegis-sync");
}
void PrepareVaultPortal(content::WebContents* tab) {
  PortalSignIn::CreateForWebContents(tab);
}
}  // namespace aegis::link
