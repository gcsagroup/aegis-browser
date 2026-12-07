// 在原生 Views 控件树中验证本站状态的位置、文案与隐藏条件，不访问订阅服务。
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"

#include <optional>

#include "base/functional/callback_helpers.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/color/color_id.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/label.h"
#include "ui/views/test/views_test_base.h"
#include "ui/views/view_utils.h"

namespace aegis::link {
namespace {
using AegisProxyMenuTest = views::ViewsTestBase;

TEST_F(AegisProxyMenuTest, SiteRouteAppearsOnlyInHeaderWhenKnown) {
  // 固定模式、内部页和无法确认的连接不显示分流标签。
  constexpr char kHost[] = "ip.example.test";
  const struct {
    const char* mode;
    const char* host;
    std::optional<bool> matched;
    const char* status;
    const char* node;
    std::u16string_view caption;
  } cases[] = {
      {"auto", kHost, false, "ready", "hk", u"直连"},
      {"auto", kHost, true, "ready", "hk", u"代理"},
      {"direct", kHost, false, "ready", "hk", u""},
      {"global", kHost, true, "ready", "hk", u""},
      {"auto", "", false, "ready", "hk", u""},
      {"auto", kHost, std::nullopt, "ready", "hk", u""},
      {"auto", kHost, false, "connecting", "hk", u""},
      {"auto", kHost, true, "error", "hk", u""},
      {"auto", kHost, true, "ready", "missing", u""},
  };
  for (const auto& item : cases) {
    SCOPED_TRACE(::testing::Message() << item.mode << " " << item.host << " "
                                      << item.status << " " << item.node);
    auto state =
        base::DictValue()
            .Set("mode", item.mode)
            .Set("status", item.status)
            .Set("node", item.node)
            .Set("nodes",
                 base::ListValue().Append(
                     base::DictValue().Set("id", "hk").Set("name", "V001HK")));
    if (item.matched)
      state.Set("matched", *item.matched);
    views::View panel;
    AppendProxyMenu(
        &panel, state, item.host, base::DoNothing(),
        [](std::u16string_view zh, std::u16string_view, std::u16string_view) {
          return std::u16string(zh);
        },
        base::DoNothing(), base::DoNothing());

    // 标题、模式、节点标题、节点列表共四行，域名不会额外占据列表底部。
    ASSERT_EQ(panel.children().size(), 4u);
    const auto& header = panel.children()[0]->children();
    ASSERT_EQ(header.size(), item.caption.empty() ? 3u : 4u);
    EXPECT_EQ(header.back()->GetTooltipText(), u"代理设置");
    const auto& modes = panel.children()[1]->children();
    ASSERT_EQ(modes.size(), 3u);
    auto* global = views::AsViewClass<views::MdTextButton>(modes.back());
    ASSERT_TRUE(global);
    EXPECT_EQ(global->GetText(), u"全局");
    if (item.caption.empty())
      continue;
    auto* label = views::AsViewClass<views::Label>(header[2]);
    ASSERT_TRUE(label);
    EXPECT_EQ(label->GetText(), item.caption);
    // 两种状态的前景与底色均有区分。域名供读屏使用，悬停时不弹提示。
    ASSERT_TRUE(label->background());
    EXPECT_EQ(label->background()->color(),
              *item.matched ? ui::kColorSysPrimaryContainer
                            : ui::kColorSysTertiaryContainer);
    EXPECT_EQ(label->GetRequestedEnabledColor(),
              *item.matched ? ui::kColorSysOnPrimaryContainer
                            : ui::kColorSysOnTertiaryContainer);
    EXPECT_FALSE(label->GetHandlesTooltips());
    EXPECT_TRUE(label->GetTooltipText().empty());
    EXPECT_EQ(label->GetViewAccessibility().GetCachedDescription(),
              u"ip.example.test");
  }
}
}  // namespace
}  // namespace aegis::link
