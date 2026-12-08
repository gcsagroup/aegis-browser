// 在原生 Views 控件树中验证本站状态的位置、文案与隐藏条件，不访问订阅服务。
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"

#include <optional>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/color/color_id.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/label.h"
#include "ui/views/test/button_test_api.h"
#include "ui/views/test/views_test_base.h"
#include "ui/views/view_utils.h"
#include "ui/views/widget/widget.h"

namespace aegis::link {
namespace {
using AegisProxyMenuTest = views::ViewsTestBase;

std::u16string Chinese(std::u16string_view zh,
                       std::u16string_view,
                       std::u16string_view) {
  return std::u16string(zh);
}

// 打开访客菜单只展示直连及说明；唯一的按钮须在点击后才打开登录。
TEST_F(AegisProxyMenuTest, SignedOutShowsOnlyExplicitLoginAction) {
  views::View panel;
  int settings = 0;
  int sign_ins = 0;
  auto count = [](int* value) { ++*value; };
  AppendProxyMenu(&panel, base::DictValue().Set("mode", "direct"), "",
                  base::DoNothing(), &Chinese, base::DoNothing(),
                  base::BindRepeating(count, &settings),
                  base::BindRepeating(count, &sign_ins));
  ASSERT_EQ(panel.children().size(), 1u);
  const auto& row = panel.children().front()->children();
  ASSERT_EQ(row.size(), 3u);
  const auto& details = row[1]->children();
  ASSERT_EQ(details.size(), 2u);
  const auto* status = views::AsViewClass<views::Label>(details.front());
  ASSERT_TRUE(status);
  EXPECT_EQ(status->GetText(), u"当前直连");
  const auto* hint = views::AsViewClass<views::Label>(details.back());
  ASSERT_TRUE(hint);
  EXPECT_EQ(hint->GetText(), u"登录后可选择订阅节点");
  auto* login = views::AsViewClass<views::MdTextButton>(row.back());
  ASSERT_TRUE(login);
  EXPECT_EQ(login->GetText(), u"登录 Aegis Link");
  EXPECT_EQ(settings, 0);
  EXPECT_EQ(sign_ins, 0);
  views::test::ButtonTestApi(login).NotifyDefaultMouseClick();
  EXPECT_EQ(settings, 0);
  EXPECT_EQ(sign_ins, 1);
}

// 英文按钮较长，在标准弹窗及更窄的内容区都完整显示，说明文字在剩余宽度内换行。
TEST_F(AegisProxyMenuTest, SignedOutTextFitsBesideLogin) {
  auto widget = CreateTestWidget(views::Widget::InitParams::CLIENT_OWNS_WIDGET);
  auto* panel = widget->SetContentsView(std::make_unique<views::View>());
  panel->SetUseDefaultFillLayout(true);
  AppendProxyMenu(panel, base::DictValue(), "", base::DoNothing(),
                  [](std::u16string_view, std::u16string_view en,
                     std::u16string_view) { return std::u16string(en); },
                  base::DoNothing(), base::DoNothing(), base::DoNothing());
  auto* row = panel->children().front().get();
  const auto* details = row->children()[1].get();
  const auto* hint = details->children().back().get();
  const auto* login = row->children().back().get();
  for (int width : {336, 304}) {
    widget->SetBounds(gfx::Rect(0, 0, width, row->GetHeightForWidth(width)));
    widget->LayoutRootViewIfNecessary();
    EXPECT_LE(details->bounds().right(), login->x());
    EXPECT_EQ(login->GetPreferredSize().width(), login->width());
    EXPECT_LE(login->bounds().right(), width);
    EXPECT_GE(hint->height(), hint->GetHeightForWidth(hint->width()));
  }
}

// 已登录但尚无节点时，加载、订阅错误与空列表都保留订阅状态。
TEST_F(AegisProxyMenuTest, AccountWithoutNodesKeepsSubscriptionStatus) {
  for (const auto& [flag, text] :
       {std::pair{"loading", u"直连 · 正在读取订阅…"},
        std::pair{"failed", u"直连 · 订阅核验失败"},
        std::pair{"", u"直连 · 暂无可用节点"}}) {
    views::View panel;
    auto state = base::DictValue().Set("account", "user").Set("mode", "direct");
    if (*flag)
      state.Set(flag, true);
    AppendProxyMenu(&panel, state, "", base::DoNothing(), &Chinese,
                    base::DoNothing(), base::DoNothing(), base::DoNothing());
    ASSERT_EQ(panel.children().size(), 1u);
    const auto& header = panel.children().front()->children();
    ASSERT_EQ(header.size(), 4u);
    EXPECT_EQ(header.back()->GetTooltipText(), u"代理设置");
    auto* status = views::AsViewClass<views::Label>(header[2]);
    ASSERT_TRUE(status);
    EXPECT_EQ(status->GetText(), text);
  }
}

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
            .Set("account", "user")
            .Set("mode", item.mode)
            .Set("status", item.status)
            .Set("node", item.node)
            .Set("nodes",
                 base::ListValue().Append(
                     base::DictValue().Set("id", "hk").Set("name", "V001HK")));
    if (item.matched)
      state.Set("matched", *item.matched);
    views::View panel;
    AppendProxyMenu(&panel, state, item.host, base::DoNothing(), &Chinese,
                    base::DoNothing(), base::DoNothing(), base::DoNothing());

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
