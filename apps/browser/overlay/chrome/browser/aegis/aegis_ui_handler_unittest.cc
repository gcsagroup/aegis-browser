// Copyright 2026 GCSA
// 在测试窗口中验证 Aegis 原生 WebUI 的路由、标签归属及服务交互。

#include "chrome/browser/ui/webui/aegis/aegis_ui_handler.h"

#include <algorithm>
#include <atomic>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_util.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_writer.h"
#include "base/test/bind.h"
#include "base/test/test_future.h"
#include "base/test/test_simple_task_runner.h"
#include "base/synchronization/waitable_event.h"
#include "base/threading/thread_restrictions.h"
#include "base/test/run_until.h"
#include "base/uuid.h"
#include "base/values.h"
#include "build/build_config.h"
#if BUILDFLAG(IS_WIN)
#include "base/win/access_token.h"
#include "base/win/security_descriptor.h"
#endif
#include "chrome/browser/aegis/agent/aegis_browser_tools.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "chrome/browser/aegis/aegis_torrent_client.h"
#endif
#include "chrome/browser/aegis/metalink_download_verifier.h"
#include "chrome/browser/chrome_content_browser_client.h"
#include "chrome/browser/tab_list/tab_list_interface.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/webui/aegis/aegis_ui.h"
#include "chrome/browser/ui/webui/aegis/link_account_handler.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "chrome/browser/ui/webui/aegis/link_first_run_choice.h"
#include "chrome/browser/ui/webui/aegis/link_login_tab.h"
#include "chrome/common/aegis/link_account.h"
#include "chrome/common/aegis/pref_names.h"
#include "chrome/test/base/browser_with_test_window_test.h"
#include "chrome/test/base/test_browser_window.h"
#include "chrome/test/base/testing_profile_manager.h"
#include "components/download/public/common/mock_download_item.h"
#include "components/prefs/pref_service.h"
#include "components/tab_groups/tab_group_color.h"
#include "components/tab_groups/tab_group_visual_data.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/web_contents.h"
#include "content/public/test/navigation_simulator.h"
#include "content/public/test/scoped_web_ui_controller_factory_registration.h"
#include "content/public/test/test_renderer_host.h"
#include "content/public/test/test_web_ui.h"
#include "content/public/test/web_contents_tester.h"
#include "net/base/net_errors.h"
#include "net/test/embedded_test_server/embedded_test_server.h"
#include "net/test/embedded_test_server/http_response.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace aegis {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
class AccessAccountRefreshTestPeer {
 public:
  static void ActivateWithoutPlatformNotifications(AegisService& service) {
    service.StopAccessAccountRefresh();
    service.access_account_refresh_.SetActivity(true, true,
                                               base::TimeTicks::Now());
  }

  static void FinishQuery(
      AegisService& service,
      base::RepeatingCallback<base::DictValue()> resolve) {
    service.OnAccessAccountReady(std::move(resolve));
  }

  static void StopTimer(AegisService& service) {
    service.access_account_timer_.Stop();
  }
};
#endif

namespace {

class AegisUIHandlerTest : public BrowserWithTestWindowTest {
 protected:
  void SetUp() override {
    BrowserWithTestWindowTest::SetUp();
    BrowserWindowCreateParams params(profile(), /*from_user_gesture=*/false);
    params.window = CreateBrowserWindow().release();
    browser_ = DeprecatedCreateOwnedBrowserWindowForTesting(std::move(params));
  }

  void TearDown() override {
    // 窗口和标签须先于 Profile 销毁，保持原测试基础类的生命周期。
    browser_->GetTabStripModel()->CloseAllTabs();
    browser_.reset();
    BrowserWithTestWindowTest::TearDown();
  }

  virtual std::unique_ptr<BrowserWindow> CreateBrowserWindow() {
    return std::make_unique<TestBrowserWindow>();
  }

  BrowserWindowInterface* browser() { return browser_.get(); }

  void AddTab(BrowserWindowInterface* target, const GURL& url) {
    // 保留旧辅助方法的真实导航和索引语义，不用模拟列表替代工作区。
    NavigateParams params(target, url, ui::PAGE_TRANSITION_TYPED);
    params.tabstrip_index = 0;
    params.disposition = WindowOpenDisposition::kNewForegroundTab;
    Navigate(&params);
    CommitPendingLoad(&params.navigated_or_inserted_contents->GetController());
  }

 private:
  std::unique_ptr<BrowserWindowInterface> browser_;
};

TEST_F(AegisUIHandlerTest, SettingsKeepLocalPacksWithoutExemptingWebOrigins) {
  ChromeContentBrowserClient client;
  EXPECT_TRUE(client.ShouldUseFirstPartyStorageKey(
      url::Origin::Create(GURL("chrome-untrusted://aegis-agent"))));
  for (const char* url : {"https://aegis-agent", "https://example.com",
                          "chrome-untrusted://other", "chrome://settings"}) {
    EXPECT_FALSE(client.ShouldUseFirstPartyStorageKey(
        url::Origin::Create(GURL(url))));
  }
  EXPECT_FALSE(client.ShouldUseFirstPartyStorageKey(url::Origin()));
}

// 既有账号存储只提供给正确路由下的直接账号文档，其他框架仍使用默认分区。
TEST_F(AegisUIHandlerTest, LinkStorageBelongsToTheNativeAccountView) {
  // 保留真实设置路由，避免构造依赖搜索服务的完整 SettingsUI。
  content::ScopedWebUIConfigRegistration settings{GURL(link::kSettingsPage)};
  ChromeContentBrowserClient client;
  auto contents = content::WebContentsTester::CreateTestWebContents(profile(), nullptr);
  const auto account = url::Origin::Create(GURL("chrome://aegis"));
  auto* tester = content::WebContentsTester::For(contents.get());
  tester->NavigateAndCommit(GURL("chrome://settings/aegisLink#signin"));
  auto* main = contents->GetPrimaryMainFrame();
  auto* child = content::RenderFrameHostTester::For(main)->AppendChild("aegisLinkAccount");
  EXPECT_TRUE(client.ShouldUseFirstPartyStorageKeyForFrame(child, account));
  EXPECT_FALSE(client.ShouldUseFirstPartyStorageKeyForFrame(
      child, url::Origin::Create(GURL("https://example.test"))));
  EXPECT_FALSE(client.ShouldUseFirstPartyStorageKeyForFrame(
      content::RenderFrameHostTester::For(main)->AppendChild("other"), account));
  EXPECT_FALSE(client.ShouldUseFirstPartyStorageKeyForFrame(
      content::RenderFrameHostTester::For(child)->AppendChild("aegisLinkAccount"), account));
  tester->NavigateAndCommit(GURL("chrome://settings/aegisProxy"));
  EXPECT_FALSE(client.ShouldUseFirstPartyStorageKeyForFrame(
      content::RenderFrameHostTester::For(contents->GetPrimaryMainFrame())
          ->AppendChild("aegisLinkAccount"), account));
}

class TestLinkAccountHandler : public LinkAccountHandler {
 public:
  using content::WebUIMessageHandler::set_web_ui;
};

// 模拟账号和代理设置共用的原生消息，验证完整的页面授权及标签选择逻辑。
void RequestLogin(content::WebContents* source) {
  content::TestWebUI web_ui;
  web_ui.set_web_contents(source);
  TestLinkAccountHandler handler;
  handler.set_web_ui(&web_ui);
  handler.RegisterMessages();
  base::ListValue args;
  args.Append("login-test");
  args.Append("login");
  args.Append(base::DictValue());
  web_ui.HandleReceivedMessage("aegisLinkAccount", args);
}

// 仅获准的设置路由能新开登录标签。详情页本身不能导航或取得原生登录状态。
TEST_F(AegisUIHandlerTest, SettingsSignInRequiresAnActionAndKeepsTheDetailPage) {
  content::ScopedWebUIConfigRegistration settings{GURL(link::kSettingsPage)};
  auto* tabs = browser()->GetTabStripModel();
  for (const char* page : {"chrome://settings/aegis", link::kSettingsPage,
                           link::kProxyPage}) {
    SCOPED_TRACE(page);
    AddTab(browser(), GURL(page));
    auto* detail = tabs->GetActiveWebContents();
    const int before = tabs->count();
    ASSERT_FALSE(detail->GetController().GetPendingEntry());
    RequestLogin(detail);
    EXPECT_EQ(GURL(page), detail->GetLastCommittedURL());
    EXPECT_FALSE(detail->GetController().GetPendingEntry());
    EXPECT_EQ(link::BrowserLoginState::kInactive,
              link::GetBrowserLoginState(detail));
    bool supported = GURL(page) == GURL(link::kSettingsPage);
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
    supported |= GURL(page) == GURL(link::kProxyPage);
#endif
    ASSERT_EQ(supported ? before + 1 : before, tabs->count());
    if (supported) {
      auto* login = tabs->GetActiveWebContents();
      ASSERT_NE(detail, login);
      ASSERT_TRUE(login->GetController().GetPendingEntry());
      EXPECT_EQ("/login/browser",
                login->GetController().GetPendingEntry()->GetURL().path());
      EXPECT_EQ(link::BrowserLoginState::kInProgress,
                link::GetBrowserLoginState(login));
      tabs->CloseWebContents(login, TabCloseTypes::CLOSE_NONE);
    }
    EXPECT_EQ(detail, tabs->GetActiveWebContents());
  }
}

// 脱离标签栏的 WebUI 不等于首启窗。只有持有启动回调的窗口能在原处登录。
TEST_F(AegisUIHandlerTest, OnlyWelcomeWindowCanSignInWithoutATabStrip) {
  content::ScopedWebUIConfigRegistration account{GURL(link::kPage)};
  auto welcome =
      content::WebContentsTester::CreateTestWebContents(profile(), nullptr);
  NavigateAndCommit(welcome.get(), GURL(link::kWelcomePage));
  RequestLogin(welcome.get());
  EXPECT_FALSE(welcome->GetController().GetPendingEntry());
  link::FirstRunChoice::Attach(welcome.get(), base::DoNothing());
  RequestLogin(welcome.get());
  ASSERT_TRUE(welcome->GetController().GetPendingEntry());
  EXPECT_EQ("/login/browser",
            welcome->GetController().GetPendingEntry()->GetURL().path());
  EXPECT_EQ(0, browser()->GetTabStripModel()->count());
}

// 未提交的导航也归本窗口所有，切换入口不应打断在途加载或清空表单。
TEST_F(AegisUIHandlerTest, LoginReusesPendingAndCommittedTabsAcrossEntryPoints) {
  content::ScopedWebUIConfigRegistration settings{GURL(link::kSettingsPage)};
  AddTab(browser(), GURL(link::kSettingsPage));
  auto* tabs = browser()->GetTabStripModel();
  auto* account = tabs->GetActiveWebContents();
  const GURL original("https://example.test/");
  AddTab(browser(), original);
  auto* source = tabs->GetActiveWebContents();
  auto* original_entry = source->GetController().GetLastCommittedEntry();
  link::OpenBrowserLoginTab(browser());
  ASSERT_EQ(3, tabs->count());
  auto* login = tabs->GetActiveWebContents();
  ASSERT_NE(source, login);
  EXPECT_EQ(link::BrowserLoginState::kInactive,
            link::GetBrowserLoginState(source));
  EXPECT_FALSE(source->GetController().GetPendingEntry());
  auto& controller = login->GetController();
  ASSERT_TRUE(controller.GetPendingEntry());
  ASSERT_EQ("/login/browser", controller.GetPendingEntry()->GetURL().path());
  const int entry = controller.GetPendingEntry()->GetUniqueID();
  tabs->ActivateTabAt(tabs->GetIndexOfWebContents(account));
  RequestLogin(account);
  EXPECT_EQ(login, tabs->GetActiveWebContents());
  EXPECT_FALSE(account->GetController().GetPendingEntry());
  ASSERT_TRUE(controller.GetPendingEntry());
  EXPECT_EQ(entry, controller.GetPendingEntry()->GetUniqueID());
  content::NavigationSimulator::CreateFromPending(controller)->Commit();
  EXPECT_FALSE(controller.CanGoBack());
  EXPECT_EQ(original_entry, source->GetController().GetLastCommittedEntry());
  EXPECT_EQ(original, source->GetLastCommittedURL());
  const GURL form = login->GetLastCommittedURL();
  ASSERT_TRUE(link::IsBrowserLoginCredential(login, form));
#if BUILDFLAG(IS_WIN) && defined(ARCH_CPU_X86_64)
  NavigateAndCommit(account, GURL(link::kProxyPage));
  tabs->ActivateTabAt(tabs->GetIndexOfWebContents(account));
  RequestLogin(account);
  EXPECT_EQ(login, tabs->GetActiveWebContents());
  EXPECT_FALSE(account->GetController().GetPendingEntry());
#endif
  link::OpenBrowserLoginTab(browser());
  EXPECT_EQ(3, tabs->count());
  EXPECT_FALSE(controller.GetPendingEntry());

  // 离开原生流程后，即使手动访问同一地址也不能接管该标签。
  NavigateAndCommit(login, original);
  NavigateAndCommit(login, form);
  EXPECT_FALSE(link::IsBrowserLoginCredential(login, form));
  tabs->ActivateTabAt(tabs->GetIndexOfWebContents(account));
  link::OpenBrowserLoginTab(browser());
  ASSERT_EQ(4, tabs->count());
  auto* fresh = tabs->GetActiveWebContents();
  EXPECT_NE(login, fresh);
  EXPECT_FALSE(account->GetController().GetPendingEntry());
  ASSERT_TRUE(fresh->GetController().GetPendingEntry());
  EXPECT_EQ(form, fresh->GetController().GetPendingEntry()->GetURL());
}

// 中止初次加载后释放原生标记。再次登录不能接管已取消的标签或当前网页。
TEST_F(AegisUIHandlerTest, CancelledLoginDoesNotCaptureTheNextMenuAction) {
  content::ScopedWebUIConfigRegistration settings{GURL(link::kSettingsPage)};
  AddTab(browser(), GURL(link::kSettingsPage));
  auto* tabs = browser()->GetTabStripModel();
  auto* account = tabs->GetActiveWebContents();
  RequestLogin(account);
  ASSERT_EQ(2, tabs->count());
  auto* cancelled = tabs->GetActiveWebContents();
  content::NavigationSimulator::CreateFromPending(cancelled->GetController())
      ->Fail(net::ERR_ABORTED);
  EXPECT_EQ(link::BrowserLoginState::kInactive,
            link::GetBrowserLoginState(cancelled));
  AddTab(browser(), GURL("https://example.test/"));
  auto* active = tabs->GetActiveWebContents();
  link::OpenBrowserLoginTab(browser());
  ASSERT_EQ(4, tabs->count());
  auto* login = tabs->GetActiveWebContents();
  EXPECT_NE(cancelled, login);
  EXPECT_FALSE(active->GetController().GetPendingEntry());
  ASSERT_TRUE(login->GetController().GetPendingEntry());
  EXPECT_EQ("/login/browser",
            login->GetController().GetPendingEntry()->GetURL().path());
}

// 登录入口被错误的站点自动跳转时，只能在原页重试，不能作为登录成功回执。
TEST_F(AegisUIHandlerTest, LoginHomeRedirectKeepsOneUnprivilegedRetryTab) {
  content::ScopedWebUIConfigRegistration account{GURL(link::kPage)};
  AddTab(browser(), GURL("https://example.test/"));
  auto* tabs = browser()->GetTabStripModel();
  link::OpenBrowserLoginTab(browser());
  auto* login = tabs->GetActiveWebContents();
  auto& controller = login->GetController();
  content::NavigationSimulator::CreateFromPending(controller)->Commit();
  const GURL form = login->GetLastCommittedURL();
  auto redirect = content::NavigationSimulator::CreateRendererInitiated(
      form.Resolve("/"), login->GetPrimaryMainFrame());
  redirect->SetHasUserGesture(false);
  redirect->CommitSameDocument();
  ASSERT_TRUE(controller.GetPendingEntry());
  EXPECT_EQ(GURL(link::kLoginUnavailablePage),
            controller.GetPendingEntry()->GetURL());
  content::NavigationSimulator::CreateFromPending(controller)->Commit();
  EXPECT_FALSE(link::TakeCompletedBrowserLogin(login));
  EXPECT_FALSE(link::IsBrowserLoginCredential(login, form));
  AddTab(browser(), GURL("https://other.test/"));
  link::OpenBrowserLoginTab(browser());
  EXPECT_EQ(3, tabs->count());
  EXPECT_EQ(login, tabs->GetActiveWebContents());
  ASSERT_TRUE(controller.GetPendingEntry());
  EXPECT_EQ(form, controller.GetPendingEntry()->GetURL());
}

// 工作区恢复需要可编辑的标签栏；保留原测试窗口的明确覆盖。
class WorkspaceTestWindow : public TestBrowserWindow {
 public:
  bool IsTabStripEditable() const override { return true; }
};

class AegisWorkspaceHandlerTest
    : public AegisUIHandlerTest,
      public testing::WithParamInterface<tab_groups::TabGroupColorId> {
 protected:
  std::unique_ptr<BrowserWindow> CreateBrowserWindow() override {
    return std::make_unique<WorkspaceTestWindow>();
  }
};

class TestAegisUIHandler : public AegisUIHandler {
 public:
  using content::WebUIMessageHandler::set_web_ui;
};

TEST_F(AegisUIHandlerTest, KeepsCnamePreferenceSeparateFromRuntimeDependency) {
  profile()->GetPrefs()->SetBoolean(prefs::kTrackerBlockingEnabled, false);
  profile()->GetPrefs()->SetBoolean(prefs::kCnameUncloakEnabled, true);
  auto contents = content::WebContents::Create(
      content::WebContents::CreateParams(profile()));
  content::TestWebUI web_ui;
  web_ui.set_web_contents(contents.get());
  TestAegisUIHandler handler;
  handler.set_web_ui(&web_ui);
  handler.RegisterMessages();
  base::ListValue args;
  args.Append("status-test");
  web_ui.HandleReceivedMessage("getStatus", args);
  ASSERT_EQ(1u, web_ui.call_data().size());
  const auto& response = *web_ui.call_data().back();
  ASSERT_TRUE(response.arg3());
  const auto& status = response.arg3()->GetDict();
  EXPECT_TRUE(status.FindBool("cnameUncloakConfigured").value_or(false));
  EXPECT_FALSE(status.FindBool("cnameUncloak").value_or(true));
  EXPECT_TRUE(profile()->GetPrefs()->GetBoolean(prefs::kCnameUncloakEnabled));
}

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
TEST_F(AegisUIHandlerTest, MagnetPreviewIsPrivateToOneNavigation) {
  auto contents = content::WebContents::Create(
      content::WebContents::CreateParams(profile()));
  auto other = content::WebContents::Create(
      content::WebContents::CreateParams(profile()));
  const GURL page("chrome://downloads/#magnet");
  const std::string link =
      "magnet:?xt=urn:btih:1234567890ABCDEF1234567890ABCDEF12345678";
  auto open = [&](const GURL& target, std::string magnet) {
    auto navigation = content::NavigationSimulator::CreateBrowserInitiated(
        target, contents.get());
    navigation->Start();
    AttachMagnetPreview(std::move(magnet), *navigation->GetNavigationHandle());
    navigation->Commit();
  };
  open(page, link);
  EXPECT_TRUE(TakeMagnetPreview(*other).empty());
  EXPECT_EQ(link, TakeMagnetPreview(*contents));
  EXPECT_TRUE(TakeMagnetPreview(*contents).empty());

  NavigateAndCommit(contents.get(), GURL("about:blank"));
  open(page, link);
  NavigateAndCommit(contents.get(), GURL("about:blank"));
  NavigateAndCommit(contents.get(), page);
  EXPECT_TRUE(TakeMagnetPreview(*contents).empty());
  NavigateAndCommit(contents.get(), GURL("about:blank"));
  open(page, link + std::string(kMaxMagnetPreviewBytes, 'x'));
  EXPECT_TRUE(TakeMagnetPreview(*contents).empty());
  NavigateAndCommit(contents.get(), GURL("about:blank"));
  open(page, "https://example.test/");
  EXPECT_TRUE(TakeMagnetPreview(*contents).empty());
}

bool SetAccountBindingPermissions(const base::FilePath& file) {
#if BUILDFLAG(IS_WIN)
  auto token = base::win::AccessToken::FromCurrentProcess();
  if (!token) return false;
  auto descriptor = base::win::SecurityDescriptor::CreateWithEmptyDacl();
  // 仅调整测试资料和绑定文件，满足与实际账户相同的所有者要求。
  descriptor.set_owner(token->User());
  if (!descriptor.WriteToFile(file.DirName(), OWNER_SECURITY_INFORMATION)) {
    return false;
  }
  descriptor.set_dacl_protected(true);
  return descriptor.SetDaclEntry(*token, base::win::SecurityAccessMode::kGrant,
                                 FILE_ALL_ACCESS, 0) &&
         descriptor.WriteToFile(file, OWNER_SECURITY_INFORMATION |
                                          DACL_SECURITY_INFORMATION);
#else
  return base::SetPosixFilePermissions(file, 0600);
#endif
}

class HeldAccountReplyRunner : public base::TestSimpleTaskRunner {
 public:
  bool PostDelayedTask(const base::Location& from, base::OnceClosure task,
                       base::TimeDelta delay) override {
    bool accepted = base::TestSimpleTaskRunner::PostDelayedTask(from, std::move(task), delay);
    posted.Signal();
    return accepted;
  }
  base::WaitableEvent posted;

 protected:
  ~HeldAccountReplyRunner() override = default;
};

TEST_F(AegisUIHandlerTest, OnlyExplicitAccountReadQueriesTheCurrentProfile) {
  std::atomic<int> requests = 0;
  net::EmbeddedTestServer account_server;
  account_server.RegisterRequestHandler(base::BindLambdaForTesting(
      [&](const net::test_server::HttpRequest& request)
          -> std::unique_ptr<net::test_server::HttpResponse> {
        ++requests;
        EXPECT_EQ(request.relative_url, "/v1/me/entitlement");
        const auto auth = request.headers.find("Authorization");
        EXPECT_TRUE(auth != request.headers.end() && auth->second == "Bearer test-A");
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_code(net::HTTP_OK);
        response->set_content_type("application/json");
        response->set_content(R"({"entitlementAccountId":"A","status":"not_subscribed",
          "planId":null,"periodId":null,"periodStart":null,"periodEnd":null,"expiresAt":null,
          "quotaBytes":null,"uploadedBytes":null,"downloadedBytes":null,"usedBytes":null,
          "remainingBytes":null,"measuredAt":null,"receivedAt":null,"snapshotAgeMs":null,
          "freshness":null})");
        return response;
      }));
  ASSERT_TRUE(account_server.Start());
  auto binding = base::DictValue().Set("accountId", "A").Set("token", "test-A")
      .Set("origin", account_server.base_url().spec())
      .Set("generation", "d8b4c46f-c1da-4b62-bf87-2d5376f00826");
  const auto file = profile()->GetPath().AppendASCII("AegisAccessAccount.json");
  ASSERT_TRUE(base::WriteFile(file, base::WriteJson(binding).value()));
  ASSERT_TRUE(SetAccountBindingPermissions(file));
  auto* service = AegisServiceFactory::GetForProfile(profile());
  ASSERT_TRUE(service);
  AccessAccountRefreshTestPeer::ActivateWithoutPlatformNotifications(*service);
  auto contents = content::WebContents::Create(content::WebContents::CreateParams(profile()));
  content::TestWebUI web_ui;
  web_ui.set_web_contents(contents.get());
  TestAegisUIHandler handler;
  handler.set_web_ui(&web_ui);
  handler.RegisterMessages();
  base::ListValue args;
  args.Append("read-test");
  web_ui.HandleReceivedMessage("getStatus", args);
  ASSERT_EQ(web_ui.call_data().size(), 1u);
  EXPECT_FALSE(web_ui.call_data().front()->arg3()->GetDict().contains("accessAccount"));
  EXPECT_EQ(requests.load(), 0);
  auto untrusted_args = args.Clone();
  untrusted_args.Append("other-account");
  web_ui.HandleReceivedMessage("getCurrentAccessAccount", untrusted_args);
  EXPECT_EQ(web_ui.call_data().size(), 1u);
  web_ui.HandleReceivedMessage("getAccessAccountSnapshot", args);
  ASSERT_EQ(web_ui.call_data().size(), 2u);
  EXPECT_EQ(requests.load(), 0);
  web_ui.HandleReceivedMessage("getCurrentAccessAccount", args);
  ASSERT_TRUE(base::test::RunUntil([&] { return web_ui.call_data().size() == 3; }));
  const auto& result = web_ui.call_data().back()->arg3()->GetDict();
  EXPECT_EQ(result.FindString("state") ? *result.FindString("state") : "", "available");
  const auto* account = result.FindStringByDottedPath("entitlement.entitlementAccountId");
  ASSERT_TRUE(account);
  EXPECT_EQ(*account, "A");
  EXPECT_EQ(requests.load(), 1);

  auto install = [&](const char* id) {
    auto next = binding.Clone();
    next.Set("accountId", id);
    next.Set("token", std::string("test-") + id);
    next.Set("generation", base::Uuid::GenerateRandomV4().AsLowercaseString());
    auto temp = file.AddExtensionASCII("new");
    return base::WriteFile(temp, base::WriteJson(next).value()) &&
           SetAccountBindingPermissions(temp) && base::ReplaceFile(temp, file, nullptr);
  };
  for (auto action : {"switch", "switch_back", "sign_out"}) {
    SCOPED_TRACE(action);
    ASSERT_TRUE(install("A"));
    auto held = base::MakeRefCounted<HeldAccountReplyRunner>();
    const size_t prior = web_ui.call_data().size();
    {
      base::SingleThreadTaskRunner::CurrentHandleOverrideForTesting override(held);
      web_ui.HandleReceivedMessage("getCurrentAccessAccount", args);
    }
    {
      // The transport and HTTP server both run independently of the UI thread.
      base::ScopedAllowBaseSyncPrimitivesForTesting allow_wait;
      ASSERT_TRUE(held->posted.TimedWait(base::Seconds(5)));
    }
    ASSERT_EQ(web_ui.call_data().size(), prior);
    base::ListValue second;
    second.Append("read-coalesced");
    web_ui.HandleReceivedMessage("getCurrentAccessAccount", second);
    ASSERT_EQ(web_ui.call_data().size(), prior);
    bool sign_out = std::string_view(action) == "sign_out";
    if (sign_out) {
      ASSERT_TRUE(base::DeleteFile(file));
    } else {
      ASSERT_TRUE(install("B"));
      if (std::string_view(action) == "switch_back") ASSERT_TRUE(install("A"));
    }
    // The reply can schedule an immediate refresh for the replacement
    // identity. TestSimpleTaskRunner drains delayed tasks too; execute only
    // this delivery and stop its timer before starting an independent case.
    held->RunPendingTasks();
    AccessAccountRefreshTestPeer::StopTimer(*service);
    ASSERT_EQ(web_ui.call_data().size(), prior + 2);
    EXPECT_EQ(web_ui.call_data()[prior]->arg3()->GetDict(),
              web_ui.call_data()[prior + 1]->arg3()->GetDict());
    const auto& delivered = web_ui.call_data().back()->arg3()->GetDict();
    const auto* state = delivered.FindString("state");
    EXPECT_EQ(state ? *state : "", sign_out ? "signed_out" : "superseded");
    EXPECT_FALSE(delivered.contains("entitlement"));
  }
  EXPECT_EQ(requests.load(), 4);
}

TEST_F(AegisUIHandlerTest, StaleBalanceIsKeptOnlyForItsOriginalBinding) {
  auto* service = AegisServiceFactory::GetForProfile(profile());
  ASSERT_TRUE(service);
  AccessAccountRefreshTestPeer::ActivateWithoutPlatformNotifications(*service);

  bool original_binding = true;
  const base::ScopedClosureRunner reset_service(base::BindOnce(
      [](AegisService* service) {
        AccessAccountRefreshTestPeer::ActivateWithoutPlatformNotifications(
            *service);
      },
      service));
  AccessAccountRefreshTestPeer::FinishQuery(
      *service, base::BindLambdaForTesting([&] {
        if (!original_binding) {
          return base::DictValue().Set("state", "superseded");
        }
        return base::DictValue()
            .Set("state", "available")
            .Set("entitlement",
                 base::DictValue().Set("remainingBytes", "12345"));
      }));
  EXPECT_FALSE(
      service->CurrentAccessAccountSnapshot().FindBool("stale").value_or(false));

  AccessAccountRefreshTestPeer::FinishQuery(
      *service, base::BindLambdaForTesting([] {
        return base::DictValue().Set("state", "unavailable");
      }));
  const auto prior = service->CurrentAccessAccountSnapshot();
  EXPECT_TRUE(prior.FindBool("stale").value_or(false));
  const auto* remaining =
      prior.FindStringByDottedPath("entitlement.remainingBytes");
  ASSERT_TRUE(remaining);
  EXPECT_EQ(*remaining, "12345");

  original_binding = false;
  auto after_switch = service->CurrentAccessAccountSnapshot();
  ASSERT_TRUE(after_switch.FindString("state"));
  EXPECT_EQ(*after_switch.FindString("state"), "superseded");
  EXPECT_FALSE(after_switch.contains("entitlement"));
  EXPECT_FALSE(service->CurrentAccessAccountSnapshot().contains("entitlement"));
}
#endif

TEST_F(AegisUIHandlerTest, SelectsNearestHttpTabInSameWindow) {
  AddTab(browser(), GURL("https://left.example/"));
  AddTab(browser(), GURL("chrome://aegis/"));
  AddTab(browser(), GURL("https://right.example/"));
  TabStripModel* model = browser()->tab_strip_model();
  content::WebContents* settings = model->GetWebContentsAt(1);

  EXPECT_EQ(
      model->GetWebContentsAt(0),
      FindSummarySourceTabInList(TabListInterface::From(browser()), settings));

  NavigateAndCommit(model->GetWebContentsAt(0), GURL("about:blank"));
  EXPECT_EQ(
      model->GetWebContentsAt(2),
      FindSummarySourceTabInList(TabListInterface::From(browser()), settings));

  NavigateAndCommit(model->GetWebContentsAt(2), GURL("about:blank"));
  EXPECT_EQ(nullptr, FindSummarySourceTabInList(
                         TabListInterface::From(browser()), settings));
}

TEST_F(AegisUIHandlerTest, RejectsTabFromAnotherWindowModel) {
  AddTab(browser(), GURL("https://source.example/"));
  auto foreign = content::WebContents::Create(
      content::WebContents::CreateParams(profile()));

  EXPECT_EQ(nullptr, FindSummarySourceTabInList(
                         TabListInterface::From(browser()), foreign.get()));
}

TEST_F(AegisUIHandlerTest, WindowRevisionIgnoresFocusButTracksContentChanges) {
  using namespace aegis::agent;
  AddTab(browser(), GURL("https://workspace.example/first"));
  TabListInterface* list = TabListInterface::From(browser());
  ASSERT_TRUE(list);
  AgentTaskScope scope;
  scope.allowed_tab_ids = {list->GetTab(0)->GetHandle().raw_value()};
  scope.allowed_tools = {"window.list"};
  scope.allowed_data_classes = {AgentDataClass::kBrowserMetadata};
  scope.model_destination.provider = "aegis-local";
  scope.model_destination.model = "fixture";
  ASSERT_TRUE(scope.IsValid());
  AgentTask task("window-focus", "核对窗口审批期间的结构", AgentMode::kAct,
                 scope);
  AegisBrowserTools tools(profile());
  auto read_state = [&]() {
    AgentToolCall call;
    call.action_id = "window-list";
    call.tool_name = "window.list";
    base::test::TestFuture<AgentToolResult> future;
    tools.Execute(&task, call, future.GetCallback());
    return future.Take();
  };
  auto before = read_state();
  ASSERT_TRUE(before.ok);
  ASSERT_TRUE(before.value.FindString("revision"));
  auto* test_window = static_cast<TestBrowserWindow*>(browser()->GetWindow());
  test_window->set_is_active(true);
  auto focused = read_state();
  ASSERT_TRUE(focused.ok);
  const auto* windows = focused.value.FindList("windows");
  ASSERT_TRUE(windows);
  ASSERT_EQ(windows->size(), 1u);
  EXPECT_EQ(windows->front().GetDict().FindBool("active"), true);
  EXPECT_EQ(*before.value.FindString("revision"),
            *focused.value.FindString("revision"));
  test_window->set_is_active(false);
  auto unfocused = read_state();
  ASSERT_TRUE(unfocused.ok);
  EXPECT_EQ(*before.value.FindString("revision"),
            *unfocused.value.FindString("revision"));
  // URL 或固定状态变化仍使旧审批版本失效。
  NavigateAndCommit(list->GetTab(0)->GetContents(),
                    GURL("https://workspace.example/changed"));
  auto navigated = read_state();
  ASSERT_TRUE(navigated.ok);
  EXPECT_NE(*before.value.FindString("revision"),
            *navigated.value.FindString("revision"));
  browser()->tab_strip_model()->SetTabPinned(0, true);
  auto pinned = read_state();
  ASSERT_TRUE(pinned.ok);
  EXPECT_NE(*navigated.value.FindString("revision"),
            *pinned.value.FindString("revision"));
}

TEST_P(AegisWorkspaceHandlerTest, WorkspaceRoundTripUsesSharedTabInterface) {
  using namespace aegis::agent;
  AddTab(browser(), GURL("https://workspace.example/first?q=books#results"));
  AddTab(browser(), GURL("https://workspace.example/second"));
  TabListInterface* list = TabListInterface::From(browser());
  ASSERT_TRUE(list);
  tabs::TabInterface* first = list->GetTab(0);
  tabs::TabInterface* second = list->GetTab(1);
  const auto group =
      list->CreateTabGroup({first->GetHandle(), second->GetHandle()});
  ASSERT_TRUE(group);
  list->SetTabGroupVisualData(
      *group, tab_groups::TabGroupVisualData(u"研究集合", GetParam()));
  AgentTaskScope scope;
  scope.allowed_origins = {
      url::Origin::Create(GURL("https://workspace.example/"))};
  scope.allowed_tab_ids = {first->GetHandle().raw_value(),
                           second->GetHandle().raw_value()};
  scope.allowed_tools = {"tab.list", "workspace.save", "workspace.restore"};
  scope.allowed_data_classes = {AgentDataClass::kBrowserMetadata};
  scope.model_destination.provider = "aegis-local";
  scope.model_destination.model = "fixture";
  scope.budgets.max_tabs = 8;
  AgentTask task("workspace-round-trip", "保存并恢复研究集合", AgentMode::kAct,
                 scope);
  AegisBrowserTools tools(profile());
  ASSERT_TRUE(tools.CanHandle("workspace.save"));
  ASSERT_TRUE(tools.CanHandle("workspace.restore"));
  auto execute = [&](std::string name, base::DictValue arguments) {
    AgentToolCall call;
    call.action_id = name;
    call.tool_name = name;
    call.arguments = std::move(arguments);
    base::test::TestFuture<AgentToolResult> future;
    tools.Execute(&task, call, future.GetCallback());
    return future.Take();
  };
  auto listed = execute("tab.list", {});
  ASSERT_TRUE(listed.ok);
  auto saved =
      execute("workspace.save",
              base::DictValue()
                  .Set("name", "研究集合")
                  .Set("revision", *listed.value.FindString("revision")));
  ASSERT_TRUE(saved.ok) << saved.message;
  const std::string id = *saved.value.FindString("workspace_id");
  const std::string revision = *saved.value.FindString("workspace_revision");
  const auto* entry =
      profile()->GetPrefs()->GetDict(prefs::kAgentWorkspaces).FindDict(id);
  ASSERT_TRUE(entry);
  ASSERT_EQ(entry->FindList("tabs")->size(), 2u);
  EXPECT_EQ(
      *entry->FindList("tabs")->front().GetDict().FindString("group_title"),
      "研究集合");
  const auto& local_tabs = *entry->FindList("tabs");
  EXPECT_TRUE(std::ranges::any_of(local_tabs, [](const auto& tab) {
    const auto* url = tab.GetDict().FindString("url");
    return url && *url == "https://workspace.example/first?q=books#results";
  }));
  for (const auto& tab : *listed.value.FindList("tabs")) {
    const auto* url = tab.GetDict().FindString("url");
    ASSERT_TRUE(url);
    EXPECT_FALSE(GURL(*url).has_query());
    EXPECT_FALSE(GURL(*url).has_ref());
  }
  const auto stale =
      execute("workspace.restore", base::DictValue()
                                       .Set("workspace_id", id)
                                       .Set("workspace_revision", "stale"));
  EXPECT_FALSE(stale.ok);
  EXPECT_EQ(list->GetTabCount(), 2);
  auto restored =
      execute("workspace.restore", base::DictValue()
                                       .Set("workspace_id", id)
                                       .Set("workspace_revision", revision));
  ASSERT_TRUE(restored.ok) << restored.message;
  ASSERT_EQ(list->GetTabCount(), 4);
  const auto* restored_ids = restored.value.FindList("tab_ids");
  ASSERT_TRUE(restored_ids);
  ASSERT_EQ(restored_ids->size(), 2u);
  auto* restored_first = tabs::TabHandle((*restored_ids)[0].GetInt()).Get();
  auto* restored_second = tabs::TabHandle((*restored_ids)[1].GetInt()).Get();
  ASSERT_TRUE(restored_first && restored_second);
  ASSERT_TRUE(restored_first->GetGroup());
  EXPECT_EQ(restored_first->GetGroup(), restored_second->GetGroup());
  EXPECT_NE(restored_first->GetGroup(), group);
  auto visual = list->GetTabGroupVisualData(*restored_first->GetGroup());
  ASSERT_TRUE(visual);
  EXPECT_EQ(visual->title(), u"研究集合");
  EXPECT_EQ(visual->color(), GetParam());
  EXPECT_TRUE(
      task.owned_tab_ids().contains(restored_first->GetHandle().raw_value()));

  scope.allowed_origins = {url::Origin::Create(GURL("https://other.example/"))};
  AgentTask foreign_task("workspace-other-origin", "恢复另一个来源",
                         AgentMode::kAct, scope);
  AgentToolCall forbidden;
  forbidden.action_id = "restore-foreign";
  forbidden.tool_name = "workspace.restore";
  forbidden.arguments.Set("workspace_id", id);
  forbidden.arguments.Set("workspace_revision", revision);
  base::test::TestFuture<AgentToolResult> rejected;
  tools.Execute(&foreign_task, forbidden, rejected.GetCallback());
  EXPECT_FALSE(rejected.Take().ok);
  EXPECT_EQ(list->GetTabCount(), 4);
}

INSTANTIATE_TEST_SUITE_P(AllGroupColors,
                         AegisWorkspaceHandlerTest,
                         testing::Values(tab_groups::TabGroupColorId::kGrey,
                                         tab_groups::TabGroupColorId::kBlue,
                                         tab_groups::TabGroupColorId::kRed,
                                         tab_groups::TabGroupColorId::kYellow,
                                         tab_groups::TabGroupColorId::kGreen,
                                         tab_groups::TabGroupColorId::kPink,
                                         tab_groups::TabGroupColorId::kPurple,
                                         tab_groups::TabGroupColorId::kCyan,
                                         tab_groups::TabGroupColorId::kOrange));

TEST_F(AegisUIHandlerTest, WorkspaceOriginsStayWithinSelectedNativeTabs) {
  AddTab(browser(), GURL("https://docs.example/first"));
  auto* list = TabListInterface::From(browser());
  const int32_t selected = list->GetTab(0)->GetHandle().raw_value();
  AddTab(browser(), GURL("https://other.example/second"));
  AddTab(browser(), GURL("chrome://aegis/"));
  const auto one =
      agent::WorkspaceRestoreOrigins(profile(), browser(), selected, false);
  ASSERT_EQ(one.size(), 1u);
  EXPECT_EQ(one.front(), url::Origin::Create(GURL("https://docs.example/")));
  const auto window =
      agent::WorkspaceRestoreOrigins(profile(), browser(), selected, true);
  EXPECT_EQ(window.size(), 2u);
  EXPECT_TRUE(
      agent::WorkspaceRestoreOrigins(profile(), browser(), -1, false).empty());
  EXPECT_TRUE(
      agent::WorkspaceRestoreOrigins(profile()->GetPrimaryOTRProfile(true),
                                     browser(), selected, true)
          .empty());
}

TEST_F(AegisUIHandlerTest, InvalidMetalinkCannotReportTaskCreated) {
  AddTab(browser(), GURL("chrome://aegis/"));
  base::test::TestFuture<bool, std::string> result;
  MetalinkParseResult invalid;
  StartVerifiedMetalinkDownload(
      profile(), browser()->tab_strip_model()->GetWebContentsAt(0),
      std::move(invalid), result.GetCallback());
  EXPECT_FALSE(result.Get<0>());
  EXPECT_FALSE(result.Get<1>().empty());
}

TEST_F(AegisUIHandlerTest, MetalinkRequiresSourceInSameProfile) {
  AddTab(browser(), GURL("chrome://aegis/"));
  auto* source = browser()->tab_strip_model()->GetWebContentsAt(0);
  for (Profile* request_profile : {static_cast<Profile*>(profile()),
                                   profile()->GetPrimaryOTRProfile(true)}) {
    base::test::TestFuture<bool, std::string> result;
    MetalinkParseResult parsed;
    parsed.ok = true;
    parsed.mirrors.push_back({GURL("https://downloads.example/file.txt"), 1});
    // 缺少页面或跨资料的调用必须在发起网络请求前失败。
    StartVerifiedMetalinkDownload(
        request_profile, request_profile == profile() ? nullptr : source,
        std::move(parsed), result.GetCallback());
    EXPECT_FALSE(result.Get<0>());
    EXPECT_FALSE(result.Get<1>().empty());
  }
}

TEST_F(AegisUIHandlerTest, MetalinkStatusDoesNotNestObserverUpdates) {
  testing::StrictMock<download::MockDownloadItem> item;
  bool updating = false;
  int updates = 0;
  EXPECT_CALL(item, UpdateObservers()).WillRepeatedly([&] {
    EXPECT_FALSE(updating);
    updating = true;
    if (++updates == 1) {
      SetMetalinkVerificationStatus(item,
                                    MetalinkVerificationStatus::kVerifying);
      EXPECT_EQ(MetalinkVerificationStatus::kVerifying,
                GetMetalinkVerificationStatus(item));
      EXPECT_EQ(1, updates);
    }
    updating = false;
  });
  item.UpdateObservers();
  EXPECT_EQ(1, updates);
  task_environment()->RunUntilIdle();
  EXPECT_EQ(2, updates);
}

TEST_F(AegisUIHandlerTest, MetalinkStatusNotifiesOnlyLatestLiveItem) {
  auto item =
      std::make_unique<testing::StrictMock<download::MockDownloadItem>>();
  SetMetalinkVerificationStatus(*item, MetalinkVerificationStatus::kPending);
  SetMetalinkVerificationStatus(*item, MetalinkVerificationStatus::kVerified);
  EXPECT_CALL(*item, UpdateObservers()).WillOnce([&] {
    EXPECT_EQ(MetalinkVerificationStatus::kVerified,
              GetMetalinkVerificationStatus(*item));
  });
  task_environment()->RunUntilIdle();
  testing::Mock::VerifyAndClearExpectations(item.get());
  EXPECT_CALL(*item, UpdateObservers()).Times(0);
  SetMetalinkVerificationStatus(*item, MetalinkVerificationStatus::kFailed);
  item.reset();
  task_environment()->RunUntilIdle();
}

TEST_F(AegisUIHandlerTest, WebUIConfigAllowsOnlySupportedProfiles) {
  AegisUIConfig config;
  EXPECT_TRUE(config.IsWebUIEnabled(profile()));

  Profile* primary_otr =
      profile()->GetPrimaryOTRProfile(/*create_if_needed=*/true);
  ASSERT_TRUE(primary_otr);
  EXPECT_TRUE(config.IsWebUIEnabled(primary_otr));

  Profile* auxiliary_otr = profile()->GetOffTheRecordProfile(
      Profile::OTRProfileID::CreateUniqueForTesting(),
      /*create_if_needed=*/true);
  ASSERT_TRUE(auxiliary_otr);
  EXPECT_FALSE(config.IsWebUIEnabled(auxiliary_otr));

  TestingProfile* guest = profile_manager()->CreateGuestProfile();
  ASSERT_TRUE(guest);
  EXPECT_FALSE(config.IsWebUIEnabled(guest));

#if !BUILDFLAG(IS_CHROMEOS) && !BUILDFLAG(IS_ANDROID)
  TestingProfile* system = profile_manager()->CreateSystemProfile();
  ASSERT_TRUE(system);
  EXPECT_FALSE(config.IsWebUIEnabled(system));
#endif
}

TEST_F(AegisUIHandlerTest, AdvancedDownloadsRejectUnsupportedProfiles) {
  Profile* auxiliary_otr = profile()->GetOffTheRecordProfile(
      Profile::OTRProfileID::CreateUniqueForTesting(),
      /*create_if_needed=*/true);
  TestingProfile* guest = profile_manager()->CreateGuestProfile();
  ASSERT_TRUE(auxiliary_otr);
  ASSERT_TRUE(guest);
  std::vector<Profile*> unsupported_profiles = {auxiliary_otr, guest};
#if !BUILDFLAG(IS_CHROMEOS) && !BUILDFLAG(IS_ANDROID)
  TestingProfile* system = profile_manager()->CreateSystemProfile();
  ASSERT_TRUE(system);
  unsupported_profiles.push_back(system);
#endif

  for (Profile* unsupported : unsupported_profiles) {
    auto contents = content::WebContents::Create(
        content::WebContents::CreateParams(unsupported));
    content::TestWebUI web_ui;
    web_ui.set_web_contents(contents.get());
    TestAegisUIHandler handler;
    handler.set_web_ui(&web_ui);
    handler.RegisterMessages();

    std::vector<std::pair<std::string, base::ListValue>> messages;
    base::ListValue parse_metalink;
    parse_metalink.Append("parse-metalink");
    parse_metalink.Append("<metalink/>");
    messages.emplace_back("parseMetalink", std::move(parse_metalink));
    base::ListValue start_metalink;
    start_metalink.Append("start-metalink");
    start_metalink.Append("request-id");
    messages.emplace_back("startMetalinkDownload", std::move(start_metalink));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
    base::ListValue parse_torrent;
    parse_torrent.Append("parse-torrent");
    parse_torrent.Append("AA==");
    messages.emplace_back("parseTorrent", std::move(parse_torrent));
    base::ListValue parse_magnet;
    parse_magnet.Append("parse-magnet");
    parse_magnet.Append("magnet:?xt=urn:btih:test");
    messages.emplace_back("parseMagnet", std::move(parse_magnet));
    base::ListValue start_torrent;
    start_torrent.Append("start-torrent");
    start_torrent.Append("request-id");
    start_torrent.Append(base::ListValue());
    start_torrent.Append(base::DictValue());
    start_torrent.Append(true);
    messages.emplace_back("startTorrent", std::move(start_torrent));
    base::ListValue torrent_status;
    torrent_status.Append("torrent-status");
    torrent_status.Append("regular-task-id");
    messages.emplace_back("getTorrentStatus", std::move(torrent_status));
    base::ListValue control_torrent;
    control_torrent.Append("control-torrent");
    control_torrent.Append("regular-task-id");
    control_torrent.Append("pause");
    messages.emplace_back("controlTorrent", std::move(control_torrent));
#endif

    for (const auto& [message, args] : messages) {
      web_ui.ClearTrackedCalls();
      web_ui.HandleReceivedMessage(message, args);
      ASSERT_EQ(1u, web_ui.call_data().size()) << message;
      const content::TestWebUI::CallData& response = *web_ui.call_data().back();
      EXPECT_EQ("cr.webUIResponse", response.function_name()) << message;
      ASSERT_TRUE(response.arg2()) << message;
      EXPECT_TRUE(response.arg2()->GetBool()) << message;
      ASSERT_TRUE(response.arg3()) << message;
      ASSERT_TRUE(response.arg3()->is_dict()) << message;
      const base::DictValue& body = response.arg3()->GetDict();
      EXPECT_FALSE(body.FindBool("ok").value_or(true)) << message;
      EXPECT_FALSE(body.FindBool("found").value_or(true)) << message;
      const std::string* error = body.FindString("error");
      ASSERT_TRUE(error) << message;
      EXPECT_EQ("Aegis is unavailable for this profile", *error) << message;
    }
  }
}

}  // namespace
}  // namespace aegis
