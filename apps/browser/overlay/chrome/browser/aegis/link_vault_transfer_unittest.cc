// 只使用合成页面、临时 Profile、测试密码存储和受控会话。
// 不读取当前 Windows 用户的资料，不在产品中提供跳过验证的入口。
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"

#include "base/test/bind.h"
#include "chrome/browser/ui/webui/aegis/link_browser_login.h"
#include "chrome/browser/ui/webui/aegis/link_portal_origin.h"
#include "chrome/browser/ui/webui/aegis/link_vault_portal.h"
#include "chrome/browser/ui/webui/aegis/link_vault_recovery.h"
#include "chrome/test/base/chrome_render_view_host_test_harness.h"
#include "components/password_manager/core/browser/password_store/mock_password_store_interface.h"
#include "components/password_manager/core/browser/password_store/password_store_consumer.h"
#include "components/password_manager/core/browser/stub_password_manager_client.h"
#include "content/public/browser/web_contents.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "ui/base/idle/scoped_set_idle_state.h"

namespace aegis::link {
namespace {
namespace pm = password_manager;
using testing::_;
using testing::Return;
using Credential = VaultPasswords::Credential;
GURL Site() {
  return GURL("https://shop.example.test/");
}

// 填充候选尚未归属本地存储。
Credential Synthetic(bool local) {
  Credential item;
  item.url = Site();
  item.signon_realm = Site().spec();
  item.username_value = u"fixture";
  item.password_value = pm::PasswordString(std::u16string(u"fixture-only"));
  if (local)
    item.in_store = pm::PasswordForm::Store::kProfileStore;
  return item;
}

class TestClient final : public pm::StubPasswordManagerClient {
 public:
  explicit TestClient(PrefService* prefs) : prefs_(prefs) {
    ON_CALL(*store, GetError())
        .WillByDefault(Return(pm::ActionableError::kNoError));
  }
  bool IsCommittedMainFrameSecure() const override { return secure; }
  bool secure = true;
  PrefService* GetPrefs() const override { return prefs_; }
  pm::PasswordStoreInterface* GetProfilePasswordStore() const override {
    return store.get();
  }
  url::Origin GetLastCommittedOrigin() const override {
    return url::Origin::Create(Site());
  }
  scoped_refptr<testing::NiceMock<pm::MockPasswordStoreInterface>> store =
      base::MakeRefCounted<testing::NiceMock<pm::MockPasswordStoreInterface>>();

 private:
  raw_ptr<PrefService> prefs_;
};

class LinkVaultTransferTest : public ChromeRenderViewHostTestHarness {
 protected:
  void SetUp() override {
    ChromeRenderViewHostTestHarness::SetUp();
    NavigateAndCommit(Site());
    web_contents()->WasShown();
    BindVaultProfile(profile(), "fixture", "session");
    binding = VaultPasswords::ForAccount(profile(), "fixture", "session");
    ASSERT_TRUE(binding);
    lease = binding->Acquire();
    ASSERT_TRUE(lease);
    ASSERT_FALSE(binding->SyncEnabled());
    binding->SetSyncEnabled(true);
  }
  void TearDown() override {
    lease.RunAndReset();
    ClearVaultProfile(profile());
    ChromeRenderViewHostTestHarness::TearDown();
  }
  // 即使测试所在机器刚刚锁屏，也使用每个测试明确给出的状态。
  ui::ScopedSetIdleState idle{ui::IDLE_STATE_ACTIVE};
  base::WeakPtr<VaultPasswords> binding;
  base::ScopedClosureRunner lease;
};

// 账号菜单必须跳回原门户。普通网页伪造片段、子域、不同路径、查询参数都没有权限。
TEST_F(LinkVaultTransferTest, BrowserSignInIsScopedToPortalEntry) {
  const GURL portal(AEGIS_LINK_PORTAL_ORIGIN);
  const GURL login = portal.Resolve("/login/browser#aegis-sync");
  ASSERT_TRUE(IsVaultLoginURL(login));
  EXPECT_FALSE(IsVaultLoginURL(portal.Resolve("/login/browser#aegis-native")));
  EXPECT_FALSE(IsVaultLoginURL(
      portal.Resolve("/login/browser?next=account#aegis-sync")));
  EXPECT_FALSE(
      IsVaultLoginURL(portal.Resolve("/login/browser/register#aegis-sync")));
  EXPECT_FALSE(IsVaultLoginURL(portal.Resolve("/login#aegis-sync")));
  EXPECT_FALSE(IsVaultLoginURL(Site().Resolve("/login/browser#aegis-sync")));
  NavigateAndCommit(login);
  EXPECT_EQ(GetBrowserLoginState(web_contents()), BrowserLoginState::kInactive);
  EXPECT_FALSE(IsBrowserLoginCredential(web_contents(), login));
  PrepareVaultPortal(web_contents());
  EXPECT_FALSE(IsBrowserLoginCredential(web_contents(), login));
}

// 只有固定账号安全详情地址能获得通道。地址相同但没有经过验证的证书也不能唤起窗口。
TEST_F(LinkVaultTransferTest, RecoveryRequiresExactSecureAccountPage) {
  const GURL portal(AEGIS_LINK_PORTAL_ORIGIN);
  const auto entry = portal.Resolve("/profile/password-sync");
  EXPECT_TRUE(IsRecoveryURL(entry));
  for (const auto* path : {"/profile", "/profile/password-sync/",
                           "/profile/password-sync?backup",
                           "/profile/password-sync#restart", "/login/browser"})
    EXPECT_FALSE(IsRecoveryURL(portal.Resolve(path)));
  EXPECT_FALSE(IsRecoveryURL(Site().Resolve("/profile/password-sync")));
  AttachVaultRecovery(*web_contents());
  NavigateAndCommit(entry);
  EXPECT_FALSE(IsRecoveryPage(*web_contents()));
}

// 只有登录后的明确保存动作可以交给当前会话。替身仅认识合成账号。
class TestLive final : public LiveVault {
 public:
  bool active() const override { return true; }
  VaultMatch Compare(const pm::PasswordForm& form) const override {
    ++comparisons;
    if (!revision || form.signon_realm != Site().spec() ||
        form.username_value != u"fixture") {
      return {};
    }
    return {revision, form.password_value == Synthetic(false).password_value};
  }
  void Save(const pm::PasswordForm&, bool update, uint64_t version) override {
    expected_version = version;
    ++calls;
    updated = update;
  }
  void Fill(std::string_view, std::string_view, Delivery) override {
    ADD_FAILURE();
  }
  void Suggestions(std::string_view, Delivery) override { ADD_FAILURE(); }
  uint64_t revision = 0;
  uint64_t expected_version = 0;
  mutable int comparisons = 0;
  int calls = 0;
  bool updated = false;
};

// 新账号默认关闭。不合格表单不能消耗首次邀请，关闭邀请后不再询问，也不能自动开启。
TEST_F(LinkVaultTransferTest, FirstSaveRequiresExplicitConsent) {
  lease.RunAndReset();
  BindVaultProfile(profile(), "new", "csrf");
  binding = VaultPasswords::ForAccount(profile(), "new", "csrf");
  ASSERT_TRUE(binding);
  EXPECT_FALSE(binding->SyncEnabled());
  lease = binding->Acquire();
  binding->Adopt(std::make_unique<TestLive>());
  EXPECT_FALSE(VaultPasswords::ForAutofill(profile()));
  TestClient client(profile()->GetPrefs());
  pm::PasswordForm form;
  form.url = Site();
  form.signon_realm = Site().spec();
  form.username_value = u"fixture";
  form.password_value = pm::PasswordString(std::u16string(u"fixture-only"));
  form.action = GURL("https://different.example.test/");
  BeginVaultSave(*web_contents(), client, &form, false);
  EXPECT_FALSE(ConfirmVaultSave(*web_contents(), client, form));
  form.action = Site();
  BeginVaultSave(*web_contents(), client, &form, false);
  auto offer = ConfirmVaultSave(*web_contents(), client, form);
  ASSERT_TRUE(offer);
  ASSERT_TRUE(offer->saved);
  EXPECT_EQ(offer->saved->username_value, form.username_value);
  EXPECT_FALSE(offer->signed_out);
  EXPECT_FALSE(binding->SyncEnabled());
  BeginVaultSave(*web_contents(), client, &form, true);
  EXPECT_FALSE(ConfirmVaultSave(*web_contents(), client, form));
  ClearVaultProfile(profile());
  EXPECT_FALSE(offer->session);
  BeginVaultSave(*web_contents(), client, &form, false);
  auto anonymous = ConfirmVaultSave(*web_contents(), client, form);
  ASSERT_TRUE(anonymous);
  EXPECT_TRUE(anonymous->signed_out);
  EXPECT_FALSE(anonymous->saved);
  BeginVaultSave(*web_contents(), client, &form, false);
  EXPECT_FALSE(ConfirmVaultSave(*web_contents(), client, form));
}

// 同一账号重新登录保留开关，不把同意借给其他账号。关闭必须撤销旧会话及未决填充。
TEST_F(LinkVaultTransferTest, ConsentIsAccountBoundAndRevocable) {
  lease.RunAndReset();
  BindVaultProfile(profile(), "other", "two");
  EXPECT_FALSE(
      VaultPasswords::ForAccount(profile(), "other", "two")->SyncEnabled());
  BindVaultProfile(profile(), "fixture", "three");
  binding = VaultPasswords::ForAccount(profile(), "fixture", "three");
  ASSERT_TRUE(binding->SyncEnabled());
  lease = binding->Acquire();
  binding->Adopt(std::make_unique<TestLive>());
  auto active = VaultPasswords::ForAutofill(profile());
  ASSERT_TRUE(active);
  binding->SetSyncEnabled(false);
  EXPECT_FALSE(binding);
  EXPECT_FALSE(active);
  EXPECT_FALSE(VaultPasswords::ForAutofill(profile()));
  BindVaultProfile(profile(), "fixture", "four");
  EXPECT_FALSE(
      VaultPasswords::ForAccount(profile(), "fixture", "four")->SyncEnabled());
}

// 仅有账号会话、锁屏或退出登录时均不能取得自动填充能力。
TEST_F(LinkVaultTransferTest, AutofillNeedsLiveVault) {
  EXPECT_FALSE(VaultPasswords::ForAutofill(profile()));
  binding->Adopt(std::make_unique<TestLive>());
  auto active = VaultPasswords::ForAutofill(profile());
  ASSERT_TRUE(active);
  {
    ui::ScopedSetIdleState locked(ui::IDLE_STATE_LOCKED);
    EXPECT_FALSE(VaultPasswords::ForAutofill(profile()));
    EXPECT_FALSE(active->Current());
  }
  ClearVaultProfile(profile());
  EXPECT_FALSE(active);
  EXPECT_FALSE(VaultPasswords::ForAutofill(profile()));
}

// 原生保存和更新入口共用判定。提交时不依赖是否由自动填充产生，不接受隐式保存。
TEST_F(LinkVaultTransferTest, SyncedLoginOnlyPromptsForChangedPassword) {
  TestClient client(profile()->GetPrefs());
  auto live = std::make_unique<TestLive>();
  auto* current = live.get();
  current->revision = 12;
  binding->Adopt(std::move(live));
  pm::PasswordForm form;
  form.url = Site();
  form.signon_realm = Site().spec();
  form.username_value = u"fixture";
  form.password_value = Synthetic(false).password_value;
  auto begin = [&](bool update) {
    return BeginVaultSave(*web_contents(), client, &form, update);
  };
  for (bool update : {false, true}) {
    EXPECT_EQ(begin(update), VaultSaveDisposition::kUnchanged);
    EXPECT_FALSE(ConfirmVaultSave(*web_contents(), client, form));
  }
  EXPECT_EQ(current->calls, 0);
  form.username_value = u"Fixture";
  EXPECT_EQ(begin(false), VaultSaveDisposition::kNative);
  form.username_value = u"fixture";
  form.password_value = pm::PasswordString(std::u16string(u"changed"));
  EXPECT_EQ(begin(false), VaultSaveDisposition::kUpdate);
  EXPECT_EQ(current->calls, 0);
  ConfirmVaultSave(*web_contents(), client, form);
  ConfirmVaultSave(*web_contents(), client, form);
  EXPECT_EQ(current->calls, 1);
  EXPECT_TRUE(current->updated);
  EXPECT_EQ(current->expected_version, 12u);
}

// 确认不跨账号、版本和解锁会话。编辑回原密码也不应写入。
TEST_F(LinkVaultTransferTest, UpdateCannotFollowReplacedCredential) {
  TestClient client(profile()->GetPrefs());
  auto live = std::make_unique<TestLive>();
  auto* current = live.get();
  current->revision = 3;
  binding->Adopt(std::move(live));
  pm::PasswordForm form;
  form.url = Site();
  form.signon_realm = Site().spec();
  auto begin = [&] {
    form.username_value = u"fixture";
    form.password_value = pm::PasswordString(std::u16string(u"changed"));
    EXPECT_EQ(BeginVaultSave(*web_contents(), client, &form, false),
              VaultSaveDisposition::kUpdate);
  };
  begin();
  form.username_value = u"other";
  ConfirmVaultSave(*web_contents(), client, form);
  begin();
  form.password_value = Synthetic(false).password_value;
  ConfirmVaultSave(*web_contents(), client, form);
  begin();
  ++current->revision;
  ConfirmVaultSave(*web_contents(), client, form);
  EXPECT_EQ(current->calls, 0);
  begin();
  auto next = std::make_unique<TestLive>();
  next->revision = current->revision;
  current = next.get();
  binding->Adopt(std::move(next));
  ConfirmVaultSave(*web_contents(), client, form);
  EXPECT_EQ(current->calls, 0);
}

// 证书、来源、可见性或锁屏条件不满足时，不得查询同步目录或改变原生提示。
TEST_F(LinkVaultTransferTest, UntrustedSubmissionCannotQueryVault) {
  TestClient client(profile()->GetPrefs());
  auto live = std::make_unique<TestLive>();
  auto* current = live.get();
  current->revision = 1;
  binding->Adopt(std::move(live));
  pm::PasswordForm form;
  form.url = Site();
  form.signon_realm = Site().spec();
  form.username_value = u"fixture";
  form.password_value = Synthetic(false).password_value;
  auto reject = [&] {
    EXPECT_EQ(BeginVaultSave(*web_contents(), client, &form, false),
              VaultSaveDisposition::kNative);
    ConfirmVaultSave(*web_contents(), client, form);
  };
  client.secure = false;
  reject();
  client.secure = true;
  form.action = GURL("https://shop.example.test:9443/");
  reject();
  form.action = Site();
  form.blocked_by_user = true;
  reject();
  form.blocked_by_user = false;
  {
    ui::ScopedSetIdleState locked(ui::IDLE_STATE_LOCKED);
    reject();
  }
  web_contents()->WasHidden();
  reject();
  EXPECT_EQ(current->comparisons, 0);
  EXPECT_EQ(current->calls, 0);
}

TEST_F(LinkVaultTransferTest, ExplicitSaveAndSessionIsolation) {
  TestClient client(profile()->GetPrefs());
  pm::PasswordForm form;
  form.url = Site();
  form.signon_realm = Site().spec();
  form.username_value = u"fixture";
  form.password_value = pm::PasswordString(std::u16string(u"fixture-only"));
  // 仅有会话绑定，没有原生口令证明时不能创建待同步任务。
  BeginVaultSave(*web_contents(), client, &form, false);
  auto first = std::make_unique<TestLive>();
  auto* current = first.get();
  binding->Adopt(std::move(first));
  ConfirmVaultSave(*web_contents(), client, form);
  EXPECT_EQ(current->calls, 0);
  BeginVaultSave(*web_contents(), client, &form, true);
  ConfirmVaultSave(*web_contents(), client, form);
  ConfirmVaultSave(*web_contents(), client, form);
  EXPECT_EQ(current->calls, 1);
  EXPECT_TRUE(current->updated);
  BeginVaultSave(*web_contents(), client, &form, false);
  form.action = GURL("https://other.example.test/");
  ConfirmVaultSave(*web_contents(), client, form);
  EXPECT_EQ(current->calls, 1);
  form.action = Site();
  BeginVaultSave(*web_contents(), client, &form, false);
  lease.RunAndReset();
  BindVaultProfile(profile(), "changed", "next");
  EXPECT_FALSE(binding);
  binding = VaultPasswords::ForAccount(profile(), "changed", "next");
  lease = binding->Acquire();
  binding->SetSyncEnabled(true);
  auto second = std::make_unique<TestLive>();
  current = second.get();
  binding->Adopt(std::move(second));
  ConfirmVaultSave(*web_contents(), client, form);
  EXPECT_EQ(current->calls, 0);
}

// 模拟锁屏，不触碰真实桌面。请求前拒绝访问，读取期间则拒绝交付。
TEST_F(LinkVaultTransferTest, LockBeforeAndDuringRead) {
  TestClient client(profile()->GetPrefs());
  base::WeakPtr<pm::PasswordStoreConsumer> reply;
  EXPECT_CALL(*client.store, GetLogins(_, _))
      .WillOnce(testing::SaveArg<1>(&reply));
  int denials = 0;
  auto reject = [&](std::optional<Credential> item) {
    EXPECT_FALSE(item);
    ++denials;
  };
  {
    ui::ScopedSetIdleState locked(ui::IDLE_STATE_LOCKED);
    binding->Match(*web_contents(), client, Synthetic(false),
                   base::BindLambdaForTesting(reject));
    EXPECT_FALSE(reply);
  }
  binding->Match(*web_contents(), client, Synthetic(false),
                 base::BindLambdaForTesting(reject));
  ASSERT_TRUE(reply);
  ui::ScopedSetIdleState locked(ui::IDLE_STATE_LOCKED);
  reply->OnGetPasswordStoreResultsOrErrorFrom(client.store.get(),
                                              std::vector<Credential>());
  EXPECT_EQ(denials, 2);
  lease.RunAndReset();
  EXPECT_FALSE(binding->Acquire());
}

// 新设备可接收单条候选，本地已有同名账号则拒绝覆盖。
TEST_F(LinkVaultTransferTest, MatchWithConflict) {
  TestClient client(profile()->GetPrefs());
  base::WeakPtr<pm::PasswordStoreConsumer> reply;
  EXPECT_CALL(*client.store, GetLogins(_, _))
      .Times(2)
      .WillRepeatedly(testing::SaveArg<1>(&reply));
  int calls = 0;
  auto verify = [&](std::optional<Credential> item) {
    if (++calls == 2) {
      EXPECT_FALSE(item);
      return;
    }
    ASSERT_TRUE(item);
    EXPECT_EQ(item->url, Site());
    EXPECT_EQ(item->username_value, u"fixture");
    EXPECT_FALSE(item->password_value.empty());
    EXPECT_TRUE(item->skip_zero_click);
  };
  for (int round = 0; round < 2; ++round) {
    binding->Match(*web_contents(), client, Synthetic(false),
                   base::BindLambdaForTesting(verify));
    ASSERT_TRUE(reply);
    std::vector<Credential> rows;
    if (round == 1)
      rows.push_back(Synthetic(true));
    reply->OnGetPasswordStoreResultsOrErrorFrom(client.store.get(),
                                                std::move(rows));
  }
  EXPECT_EQ(calls, 2);
}
}  // namespace
}  // namespace aegis::link
