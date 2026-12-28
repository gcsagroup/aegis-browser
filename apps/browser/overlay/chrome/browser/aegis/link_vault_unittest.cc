// 两个独立测试 Profile 和测试加密服务。不得加载真实凭据或操作用户的系统密钥。
#include "chrome/browser/ui/webui/aegis/link_vault_passwords.h"

#include <array>
#include "base/test/bind.h"
#include "chrome/common/aegis/link_vault_buildflags.h"
#include "chrome/test/base/testing_profile.h"
#include "components/os_crypt/async/browser/test_utils.h"
#include "content/public/test/browser_task_environment.h"
#include "crypto/hash.h"
#include "testing/gtest/include/gtest/gtest.h"
#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
#include "chrome/browser/ui/webui/aegis/link_vault_autofill.h"
#include "chrome/browser/ui/webui/aegis/link_vault_fill.h"
#include "components/password_manager/core/browser/password_form.h"
#endif

namespace aegis::link {
namespace {
class LinkVaultTest : public testing::Test {
 protected:
  content::BrowserTaskEnvironment environment_;
  TestingProfile profile_;
};

// 同一账号轮换会话也要取消旧操作。另一个 Profile 即使使用相同账号也不共享授权。
TEST_F(LinkVaultTest, SessionAndProfileIsolation) {
  TestingProfile other;
  BindVaultProfile(&profile_, "a", "one");
  EXPECT_FALSE(VaultPasswords::ForAccount(&profile_, "a", "stale"));
  auto original = VaultPasswords::ForAccount(&profile_, "a", "one");
  ASSERT_TRUE(original);
  EXPECT_FALSE(VaultPasswords::ForAccount(&other, "a", "one"));
  BindVaultProfile(&profile_, "a", "one");
  EXPECT_TRUE(original);
  BindVaultProfile(&profile_, "a", "two");
  EXPECT_FALSE(original);
  EXPECT_FALSE(VaultPasswords::ForAccount(&profile_, "a", "one"));
  auto current = VaultPasswords::ForAccount(&profile_, "a", "two");
  ASSERT_TRUE(current);
  BindVaultProfile(&profile_, "b", "three");
  EXPECT_FALSE(current);
  EXPECT_FALSE(VaultPasswords::ForAccount(&profile_, "a", "three"));
  auto switched = VaultPasswords::ForAccount(&profile_, "b", "three");
  ASSERT_TRUE(switched);
  ClearVaultProfile(&profile_);
  EXPECT_FALSE(switched);
}

#if BUILDFLAG(AEGIS_LINK_NATIVE_VAULT)
// 同站同名只使用本机记录。用户名区分大小写、空白，其他端口或子域不能遮蔽云端账号。
TEST(LinkVaultCandidates, SameOriginAndUsername) {
  using namespace std::literals;
  const GURL site("https://site.test/");
  password_manager::StoredCredential local;
  local.match_type = affiliations::MatchType::kExact;
  local.signon_realm = site.spec();
  local.url = GURL("https://site.test/login");
  local.username_value = u"alice";
  auto merge = [&] {
    return AdditionalVaultUsernames(
        site, base::span_from_ref(local),
        "alice\0test111\0Alice\0alice \0test111\0"sv);
  };
  auto extra = merge();
  ASSERT_TRUE(extra);
  EXPECT_EQ(*extra,
            (std::vector<std::u16string>{u"test111", u"Alice", u"alice "}));
  local.url = GURL("https://site.test:444/");
  EXPECT_EQ(merge()->size(), 4u);
  local.url = GURL("https://sub.site.test/");
  EXPECT_EQ(merge()->size(), 4u);
  local.url = site;
  local.signon_realm = "https://other.test/";
  EXPECT_EQ(merge()->size(), 4u);
}

// 拒绝残缺、无效和越界列表，防止截断到仅剩一个账号后误触自动填充。
TEST(LinkVaultCandidates, RejectPartialAndInvalidLists) {
  using namespace std::literals;
  const GURL site("https://site.test/");
  EXPECT_FALSE(
      AdditionalVaultUsernames(GURL("http://site.test/"), {}, "x\0"sv));
  EXPECT_FALSE(AdditionalVaultUsernames(site, {}, "a\0b"sv));
  EXPECT_FALSE(AdditionalVaultUsernames(site, {}, "a\0\0"sv));
  EXPECT_FALSE(AdditionalVaultUsernames(site, {}, "a\0\xff\0"sv));
  EXPECT_FALSE(
      AdditionalVaultUsernames(site, {}, std::string(1025, 'x') + '\0'));
  std::string names;
  for (int i = 0; i < 19; ++i)
    names += std::to_string(i) + '\0';
  auto result = AdditionalVaultUsernames(site, {}, names);
  ASSERT_TRUE(result);
  EXPECT_EQ(result->size(), 19u);
}

// 仅同源、可编辑的登录表单允许填充。验证期间字段被替换必须产生不同的目标。
TEST_F(LinkVaultTest, ExactLoginFormOnly) {
  const GURL origin("https://shop.example.test/");
  password_manager::PasswordForm form;
  form.url = origin.Resolve("/login");
  form.signon_realm = origin.spec();
  form.action = origin.Resolve("/submit");
  autofill::FormFieldData user, pass;
  user.set_renderer_id(autofill::FieldRendererId(1));
  pass.set_renderer_id(autofill::FieldRendererId(2));
  user.set_form_control_type(autofill::FormControlType::kInputText);
  pass.set_form_control_type(autofill::FormControlType::kInputPassword);
  for (auto* field : {&user, &pass}) {
    field->set_is_enabled(true);
    field->set_is_focusable(true);
    field->set_is_readonly(false);
  }
  form.username_element_renderer_id = user.renderer_id();
  form.password_element_renderer_id = pass.renderer_id();
  form.form_data.set_fields({user, pass});
  auto target = VaultFillTarget::FromForm(form, origin);
  ASSERT_TRUE(target);
  pass.set_renderer_id(autofill::FieldRendererId(3));
  form.password_element_renderer_id = pass.renderer_id();
  form.form_data.set_fields({user, pass});
  EXPECT_NE(VaultFillTarget::FromForm(form, origin), target);
  form.new_password_element_renderer_id = autofill::FieldRendererId(4);
  EXPECT_FALSE(VaultFillTarget::FromForm(form, origin));
  form.new_password_element_renderer_id = {};
  form.action = GURL("https://other.example.test/");
  EXPECT_FALSE(VaultFillTarget::FromForm(form, origin));
  form.action = origin;
  // 原生解析标记为仅手动回退的字段、含用户信息的 URL 不能成为自动填充目标。
  form.only_for_fallback = true;
  EXPECT_FALSE(VaultFillTarget::FromForm(form, origin));
  form.only_for_fallback = false;
  form.action = GURL("https://fixture@" + std::string(origin.host()) + "/");
  EXPECT_FALSE(VaultFillTarget::FromForm(form, origin));
  form.action = origin;
  pass.set_is_focusable(false);
  form.form_data.set_fields({user, pass});
  EXPECT_FALSE(VaultFillTarget::FromForm(form, origin));
}
#endif

// 错误会话、任意 URL 和账号原密码字段在联网前失败。
TEST_F(LinkVaultTest, RejectWrongSessionAndProtocol) {
  BindVaultProfile(&profile_, "a", "token");
  auto binding = VaultPasswords::ForAccount(&profile_, "a", "token");
  ASSERT_TRUE(binding);
  auto lease = binding->Acquire();
  EXPECT_TRUE(lease);
  EXPECT_FALSE(binding->Acquire());
  int denied = 0;
  auto result = [&denied](int code, std::string body) {
    EXPECT_EQ(0, code);
    EXPECT_TRUE(body.empty());
    ++denied;
  };
  constexpr char path[] = "/api/v1/me/password-vault/begin";
  constexpr char frame[] = R"({"operation":"get","device":"fixture","ke1":""})";
  binding->Post("other", path, frame, base::BindLambdaForTesting(result));
  binding->Post("token", "https://invalid.example", frame,
                base::BindLambdaForTesting(result));
  binding->Post("token", path, R"({"password":"fixture"})",
                base::BindLambdaForTesting(result));
  EXPECT_EQ(denied, 3);
}

// 系统服务丢钥或不可用时不重新生成，恢复后仍能读原设备。只比较公用测试摘要。
TEST_F(LinkVaultTest, DenyReplacementOnKeyFailure) {
  auto os = os_crypt_async::GetTestEncryptorForTesting();
  auto other = os_crypt_async::GetTestEncryptorForTesting();
  std::array<uint8_t, 32> digest{};
  auto use = [&](auto& encryptor, std::string_view account, bool enroll) {
    return UseVaultDevice(
        profile_, account, encryptor, enroll,
        base::BindLambdaForTesting([&](base::span<const uint8_t, 32> seed) {
          digest = crypto::hash::Sha256(seed);
        }));
  };
  EXPECT_FALSE(use(*os, "a", false));
  ASSERT_TRUE(use(*os, "a", true));
  const auto first = digest;
  EXPECT_FALSE(use(*other, "a", true));
  os->set_encryption_available_for_testing(false);
  EXPECT_FALSE(use(*os, "a", true));
  os->set_encryption_available_for_testing(true);
  ASSERT_TRUE(use(*os, "b", true));
  EXPECT_NE(digest, first);
  ASSERT_TRUE(use(*os, "a", false));
  EXPECT_EQ(digest, first);
}
}  // namespace
}  // namespace aegis::link
