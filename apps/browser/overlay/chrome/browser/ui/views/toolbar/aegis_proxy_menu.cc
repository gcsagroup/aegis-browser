// 此菜单只展示代理模式、节点和设置入口。节点名称是外部文本，单行截断并保留提示。
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "components/vector_icons/vector_icons.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_id.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/label.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/layout/proposed_layout.h"
#include "ui/views/style/typography.h"

namespace aegis::link {
namespace {
std::string Read(const base::DictValue& state, std::string_view key) {
  const auto* value = state.FindString(key);
  return value ? *value : "";
}

constexpr int kRowGap = 6;

views::View* Row(views::View* parent, bool segmented = false) {
  auto* row = parent->AddChildView(std::make_unique<views::View>());
  row->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal,
      gfx::Insets(segmented ? 4 : 0), segmented ? 4 : kRowGap));
  if (segmented)
    row->SetBackground(
        views::CreateRoundedRectBackground(ui::kColorSysSurface2, 12));
  return row;
}

views::Label* Caption(views::View* parent, std::u16string text) {
  auto* label = parent->AddChildView(std::make_unique<views::Label>(text));
  label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  label->SetEnabledColor(ui::kColorLabelForegroundSecondary);
  label->SetTooltipText(text);
  return label;
}

void Flex(views::View* row, views::View* child) {
  static_cast<views::BoxLayout*>(row->GetLayoutManager())
      ->SetFlexForView(child, 1);
}

views::MdTextButton* Action(views::View* row,
                            std::u16string text,
                            base::RepeatingClosure action) {
  auto* button = row->AddChildView(
      std::make_unique<views::MdTextButton>(std::move(action), text));
  button->SetStyle(ui::ButtonStyle::kText);
  button->SetCornerRadius(9);
  button->SetCustomPadding(gfx::Insets::VH(6, 10));
  button->SetElideBehavior(gfx::ELIDE_TAIL);
  button->SetTooltipText(text);
  return button;
}

void SetOption(views::MdTextButton* button, bool checked) {
  button->GetViewAccessibility().SetCheckedState(
      checked ? ax::mojom::CheckedState::kTrue
              : ax::mojom::CheckedState::kFalse);
  if (checked) {
    button->SetImageLabelSpacing(4);
    button->SetImageModel(
        views::Button::STATE_NORMAL,
        ui::ImageModel::FromVectorIcon(vector_icons::kCheckCircleFilledIcon,
                                       ui::kColorSysPrimary, 14));
  }
}

using CopyText = std::u16string (*)(std::u16string,
                                    std::u16string,
                                    std::u16string);

// 延迟是行内只读状态。整行包括右侧数字都可选择，键盘和读屏只聚焦一次。
class NodeButton : public views::MdTextButton {
  METADATA_HEADER(NodeButton, views::MdTextButton)
 public:
  NodeButton(base::RepeatingClosure select,
             const std::u16string& name,
             bool selected,
             const base::Value* value,
             bool testing,
             CopyText copy)
      : views::MdTextButton(std::move(select), name) {
    SetStyle(selected ? ui::ButtonStyle::kTonal : ui::ButtonStyle::kText);
    label()->SetTextStyle(views::style::STYLE_BODY_2_MEDIUM);
    if (!selected)
      SetEnabledTextColors(ui::kColorLabelForeground);
    SetOption(this, selected);
    SetCornerRadius(8);
    SetHorizontalAlignment(gfx::ALIGN_LEFT);
    SetTooltipText(name);
    SetElideBehavior(gfx::ELIDE_TAIL);
    std::u16string result;
    if (value && value->is_int()) {
      result = value->GetInt() == 0
                   ? u"<1 ms"
                   : base::NumberToString16(value->GetInt()) + u" ms";
    } else if (value && value->is_string()) {
      if (value->GetString() == "timeout")
        result = copy(u"超时", u"Timed out", u"逾時");
      else if (value->GetString() == "blocked")
        result = copy(u"不可测", u"Blocked", u"無法測試");
      else
        result = copy(u"连接失败", u"Failed", u"連線失敗");
    } else if (testing)
      result = copy(u"测速中…", u"Testing…", u"測速中…");

    // 勾选与未勾选行使用相同的文字起点，右侧优先保证测试结果可见。
    if (!result.empty()) {
      latency_ = AddChildView(std::make_unique<views::Label>(result));
      latency_->SetHorizontalAlignment(gfx::ALIGN_RIGHT);
      latency_->SetEnabledColor(value && value->is_string() ? ui::kColorSysError
                                : selected
                                    ? ui::kColorSysOnPrimaryContainer
                                    : ui::kColorLabelForegroundSecondary);
      latency_->SetCanProcessEventsWithinSubtree(false);
      GetViewAccessibility().SetDescription(result);
    }
    SetCustomPadding(gfx::Insets::TLBR(6, selected ? 12 : 30, 6,
                                       latency_ ? kResultWidth + 20 : 12));
    SetPreferredSize(gfx::Size(200, 32));
  }

 private:
  views::ProposedLayout CalculateProposedLayout(
      const views::SizeBounds& bounds) const override {
    auto layout = views::MdTextButton::CalculateProposedLayout(bounds);
    if (latency_ && bounds.is_fully_bounded()) {
      int right = std::max(0, layout.host_size.width() - 12);
      int width = std::min(kResultWidth, right);
      layout.child_layouts.emplace_back(
          latency_.get(), true,
          gfx::Rect(right - width, 0, width, layout.host_size.height()),
          views::SizeBounds());
    }
    return layout;
  }
  static constexpr int kResultWidth = 74;
  raw_ptr<views::Label> latency_ = nullptr;
};
BEGIN_METADATA(NodeButton)
END_METADATA

views::Label* Heading(views::View* row, std::u16string text) {
  auto* label = Caption(row, text);
  // 分组标题用较小的常规字重和主题次要色，突出可点击的模式与节点。
  label->SetTextStyle(views::style::STYLE_BODY_4);
  label->SetEnabledColor(ui::kColorMenuItemForegroundSecondary);
  Flex(row, label);
  return label;
}

}  // namespace

std::u16string AppendProxyMenu(
    views::View* panel,
    const base::DictValue& state,
    base::RepeatingCallback<void(std::string)> measure,
    std::u16string (*copy)(std::u16string, std::u16string, std::u16string),
    base::RepeatingCallback<void(std::string, std::string)> select,
    base::RepeatingClosure settings) {
  const auto owner = Read(state, "account");
  const auto mode = Read(state, "mode");
  const auto node = Read(state, "node");
  const auto status = Read(state, "status");
  const auto* nodes = state.FindList("nodes");
  const bool available = nodes && !nodes->empty();
  const auto direct = copy(u"直连", u"Direct", u"直連");

  const auto scope =
      copy(u"适用于所有普通标签页", u"Applies to all regular tabs",
           u"適用於所有一般分頁");
  auto* header = Row(panel);
  Heading(header, copy(u"代理模式", u"Proxy mode", u"代理模式"))
      ->SetTooltipText(scope);
  if (available || mode != "direct") {
    auto* modes = Row(panel, true);
    auto option = [&](std::u16string name, std::string id) {
      auto* button =
          Action(modes, name, base::BindRepeating(select, owner, id));
      if (id == mode)
        button->SetStyle(ui::ButtonStyle::kProminent);
      else {
        button->SetEnabledTextColors(ui::kColorLabelForeground);
        button->SetBgColorIdOverride(ui::kColorSysSurface2);
      }
      SetOption(button, id == mode);
      button->SetCustomPadding(gfx::Insets::VH(5, 4));
      button->SetTooltipText(scope);
      button->GetViewAccessibility().SetName(name);
      button->GetViewAccessibility().SetDescription(scope);
      button->SetPreferredSize(gfx::Size(92, 32));
      Flex(modes, button);
    };
    option(direct, "direct");
    if (available || mode == "auto")
      option(copy(u"自动", u"Auto", u"自動"), "auto");
    if (available || mode == "global")
      option(copy(u"全局代理", u"Global", u"全域代理"), "global");
  } else {
    auto hint =
        owner.empty()
            ? copy(u"登录后可用代理", u"Sign in for proxy", u"登入後可用代理")
        : state.FindBool("loading").value_or(false)
            ? copy(u"正在读取订阅…", u"Loading nodes…", u"正在讀取訂閱…")
        : state.FindBool("failed").value_or(false)
            ? copy(u"订阅核验失败", u"Subscription check failed",
                   u"訂閱核驗失敗")
            : copy(u"暂无可用节点", u"No active nodes", u"目前沒有可用節點");
    Caption(panel, direct + u" · " + hint);
  }
  const auto settings_name = copy(u"代理设置", u"Proxy settings", u"代理設定");
  auto* gear = Action(header, {}, settings);
  gear->SetImageModel(
      views::Button::STATE_NORMAL,
      ui::ImageModel::FromVectorIcon(vector_icons::kSettingsIcon,
                                     ui::kColorIconSecondary, 18));
  gear->SetMinSize(gfx::Size());
  gear->SetPreferredSize(gfx::Size(28, 28));
  gear->SetCustomPadding(gfx::Insets(4));
  gear->SetTooltipText(settings_name);
  gear->GetViewAccessibility().SetName(settings_name);

  bool selected_node = false;
  if (available) {
    auto* bar = Row(panel);
    Heading(bar, mode == "direct"
                     ? copy(u"预选节点", u"Preset nodes", u"預選節點")
                     : copy(u"代理节点", u"Proxy nodes", u"代理節點"));
    const auto* results = state.FindDict("latencies");
    const bool testing = state.FindBool("testing").value_or(false);
    const auto test_name = copy(u"测速", u"Test", u"測速");
    auto* test = Action(bar, test_name, base::BindRepeating(measure, owner));
    test->SetMinSize(gfx::Size());
    test->SetPreferredSize(gfx::Size(52, 28));
    test->SetCustomPadding(gfx::Insets::VH(4, 6));
    const auto tip =
        copy(u"测试所有节点的 TCP 连接延迟", u"Test TCP latency to all nodes",
             u"測試所有節點的 TCP 連線延遲");
    test->SetTooltipText(tip);
    test->GetViewAccessibility().SetName(test_name);
    test->GetViewAccessibility().SetDescription(tip);
    test->SetEnabled(!testing);
    auto* list = panel->AddChildView(std::make_unique<views::View>());
    list->SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical, gfx::Insets(), 2));
    for (const auto& item : *nodes) {
      auto id = Read(item.GetDict(), "id");
      selected_node |= id == node;
      list->AddChildView(std::make_unique<NodeButton>(
          base::BindRepeating(select, owner, id),
          base::UTF8ToUTF16(Read(item.GetDict(), "name")), id == node,
          results ? results->Find(id) : nullptr, testing, copy));
    }
  }

  // 切换中或失败时，匹配结果不能证明连接已生效。
  if (status == "connecting" || status == "error") {
    Caption(panel, status == "connecting"
                       ? copy(u"正在切换连接…", u"Switching connection…",
                              u"正在切換連線…")
                       : copy(u"连接失败，请重试或切换节点",
                              u"Connection failed. Retry or switch nodes.",
                              u"連線失敗，請重試或切換節點"));
    return {};
  }
  if (available && state.FindBool("failed").value_or(false))
    Caption(panel, copy(u"订阅核验失败，请刷新",
                        u"Subscription check failed. Refresh nodes.",
                        u"訂閱核驗失敗，請重新整理"));
  if (!state.FindBool("matched").value_or(false))
    return direct;
  if (status != "ready" || !selected_node)
    return {};
  return copy(u"代理", u"Proxy", u"代理");
}
}  // namespace aegis::link
