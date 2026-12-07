// 此菜单只展示代理模式、节点和设置入口。节点名称是外部文本，单行截断并保留提示。
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "cc/paint/paint_flags.h"
#include "components/vector_icons/vector_icons.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_id.h"
#include "ui/gfx/canvas.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/focus_ring.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/scroll_view.h"
#include "ui/views/controls/scrollbar/overlay_scroll_bar.h"
#include "ui/views/controls/throbber.h"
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
// 仅在代理子树内查找由本菜单创建的控件。
constexpr int kTestButtonId = 1;
constexpr int kNodeListId = 2;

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

// 原生动画的圆弧会周期性收缩到一点。先画淡色轨道，短请求也能看清进度圈。
class LatencySpinner : public views::Throbber {
  METADATA_HEADER(LatencySpinner, views::Throbber)
 public:
  LatencySpinner() : views::Throbber(16) {
    SetColorId(ui::kColorSysPrimary);
    Start();
  }
  void OnPaint(gfx::Canvas* canvas) override {
    cc::PaintFlags track;
    track.setColor(GetColorProvider()->GetColor(ui::kColorSysPrimary));
    track.setAlphaf(0.24f);
    track.setAntiAlias(true);
    track.setStyle(cc::PaintFlags::kStroke_Style);
    track.setStrokeWidth(2);
    canvas->DrawCircle(GetContentsBounds().CenterPoint(), 6, track);
    views::Throbber::OnPaint(canvas);
  }
};
BEGIN_METADATA(LatencySpinner)
END_METADATA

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
      : views::MdTextButton(std::move(select), name),
        selected_(selected),
        copy_(copy) {
    SetStyle(selected ? ui::ButtonStyle::kTonal : ui::ButtonStyle::kText);
    label()->SetTextStyle(views::style::STYLE_BODY_3_MEDIUM);
    if (!selected)
      SetEnabledTextColors(ui::kColorLabelForeground);
    SetOption(this, selected);
    SetCornerRadius(8);
    // 列表边缘与滚动视口重合，键盘焦点圈内收以免被裁掉。
    if (auto* ring = views::FocusRing::Get(this))
      ring->SetHaloInset(2);
    SetHorizontalAlignment(gfx::ALIGN_LEFT);
    SetTooltipText(name);
    SetElideBehavior(gfx::ELIDE_TAIL);
    SetPreferredSize(gfx::Size(200, 32));
    UpdateResult(value, testing);
  }

  // 只更新发生变化的行；等待中的其他节点保留动画和焦点。
  void UpdateResult(const base::Value* value, bool testing) {
    if (latency_) {
      auto* old = latency_.get();
      latency_ = nullptr;
      RemoveChildViewT(old);
      GetViewAccessibility().RemoveDescription();
    }
    std::u16string result;
    if (value && value->is_int()) {
      result = value->GetInt() == 0
                   ? u"<1 ms"
                   : base::NumberToString16(value->GetInt()) + u" ms";
    } else if (value && value->is_string()) {
      if (value->GetString() == "timeout")
        result = copy_(u"超时", u"Timed out", u"逾時");
      else if (value->GetString() == "blocked")
        result = copy_(u"地址受限", u"Restricted", u"位址受限");
      else if (value->GetString() == "dns")
        result = copy_(u"解析失败", u"DNS error", u"解析失敗");
      else
        result = copy_(u"连接失败", u"Failed", u"連線失敗");
    } else if (testing) {
      // 进度只画在结果列，读屏仍可获知状态，节点在测速期间仍然可选。
      latency_ = AddChildView(std::make_unique<LatencySpinner>());
      GetViewAccessibility().SetDescription(
          copy_(u"正在测速", u"Testing latency", u"正在測速"));
    }
    if (!result.empty()) {
      auto* label = AddChildView(std::make_unique<views::Label>(result));
      label->SetHorizontalAlignment(gfx::ALIGN_RIGHT);
      label->SetTextStyle(views::style::STYLE_BODY_4_MEDIUM);
      label->SetEnabledColor(value->is_string() ? ui::kColorSysError
                             : selected_ ? ui::kColorSysOnPrimaryContainer
                                         : ui::kColorLabelForegroundSecondary);
      latency_ = label;
      GetViewAccessibility().SetDescription(result);
    }
    if (latency_) {
      latency_->SetCanProcessEventsWithinSubtree(false);
      latency_->GetViewAccessibility().SetIsIgnored(true);
    }
    SetCustomPadding(gfx::Insets::TLBR(6, selected_ ? 12 : 30, 6,
                                       latency_ ? kResultWidth + 20 : 12));
    InvalidateLayout();
  }

 private:
  views::ProposedLayout CalculateProposedLayout(
      const views::SizeBounds& bounds) const override {
    auto layout = views::MdTextButton::CalculateProposedLayout(bounds);
    if (latency_ && bounds.is_fully_bounded()) {
      int right = std::max(0, layout.host_size.width() - 12);
      // Throbber 按内容矩形绘制；保持原生直径与行高中线，避免圆弧被拉伸。
      const auto size = latency_->GetPreferredSize();
      int width = std::min({kResultWidth, right, size.width()});
      int height = std::min(layout.host_size.height(), size.height());
      layout.child_layouts.emplace_back(
          latency_.get(), true,
          gfx::Rect(right - width, (layout.host_size.height() - height) / 2,
                    width, height),
          views::SizeBounds());
    }
    return layout;
  }
  const bool selected_;
  const CopyText copy_;
  static constexpr int kResultWidth = 74;
  raw_ptr<views::View> latency_ = nullptr;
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

bool UpdateLatencyOnly(views::View* panel,
                       const base::DictValue& previous,
                       const base::DictValue& current) {
  auto structure = [](const base::DictValue& state) {
    auto copy = state.Clone();
    copy.Remove("latencies");
    copy.Remove("testing");
    return copy;
  };
  if (!panel || structure(previous) != structure(current))
    return false;
  auto* list = panel->GetViewByID(kNodeListId);
  auto* test =
      static_cast<views::MdTextButton*>(panel->GetViewByID(kTestButtonId));
  const auto* nodes = current.FindList("nodes");
  if (!test || !list || !nodes || nodes->size() != list->children().size())
    return false;
  const bool testing = current.FindBool("testing").value_or(false);
  const bool was_testing = previous.FindBool("testing").value_or(false);
  if (testing != was_testing) {
    const auto name = test->GetViewAccessibility().GetCachedName();
    test->SetText(testing ? std::u16string() : name);
    test->GetViewAccessibility().SetName(name);
    test->SetEnabled(!testing);
  }
  const auto* before = previous.FindDict("latencies");
  const auto* after = current.FindDict("latencies");
  // 结构相同保证顺序、账号与节点 ID 一致，list 的直接子项全部为 NodeButton。
  for (size_t i = 0; i < nodes->size(); ++i) {
    auto id = Read((*nodes)[i].GetDict(), "id");
    const auto* old = before ? before->Find(id) : nullptr;
    const auto* value = after ? after->Find(id) : nullptr;
    if ((old && value && *old == *value) ||
        (!old && !value && testing == was_testing))
      continue;
    static_cast<NodeButton*>(list->children()[i])->UpdateResult(value, testing);
  }
  return true;
}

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
      // 分段底色已标出当前模式，避免勾号挤动文字，保留读屏选中态。
      button->GetViewAccessibility().SetCheckedState(
          id == mode ? ax::mojom::CheckedState::kTrue
                     : ax::mojom::CheckedState::kFalse);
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
    auto* test = Action(bar, testing ? std::u16string() : test_name,
                        base::BindRepeating(measure, owner));
    test->SetID(kTestButtonId);
    test->SetImageLabelSpacing(4);
    test->SetImageModel(
        views::Button::STATE_NORMAL,
        ui::ImageModel::FromVectorIcon(vector_icons::kRefreshIcon,
                                       ui::kColorSysPrimary, 14));
    test->SetMinSize(gfx::Size());
    test->SetPreferredSize(gfx::Size(64, 28));
    test->SetCustomPadding(gfx::Insets::VH(4, 6));
    const auto tip = copy(u"通过各节点测量 HTTPS 响应延迟",
                          u"Test HTTPS latency through each node",
                          u"透過各節點測量 HTTPS 回應延遲");
    test->SetTooltipText(tip);
    test->GetViewAccessibility().SetName(test_name);
    test->GetViewAccessibility().SetDescription(tip);
    test->SetEnabled(!testing);
    // 长订阅单独滚动，本站功能不会被几十个节点挤到弹窗底部。
    views::View* list;
    if (nodes->size() > 5) {
      auto* scroll = panel->AddChildView(std::make_unique<views::ScrollView>());
      scroll->SetHorizontalScrollBarMode(
          views::ScrollView::ScrollBarMode::kDisabled);
      scroll->SetVerticalScrollBar(std::make_unique<views::OverlayScrollBar>(
          views::ScrollBar::Orientation::kVertical));
      scroll->ClipHeightTo(0, 5 * 32 + 4 * 2);
      list = scroll->SetContents(std::make_unique<views::View>());
    } else {
      list = panel->AddChildView(std::make_unique<views::View>());
    }
    list->SetID(kNodeListId);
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
    Caption(panel, copy(u"暂时无法核验订阅",
                        u"Subscription verification is unavailable.",
                        u"暫時無法核驗訂閱"));
  // 固定模式已在上方说明。仅自动分流需要逐站展示规则结果。
  if (mode != "auto")
    return {};
  if (!state.FindBool("matched").value_or(false))
    return direct;
  if (status != "ready" || !selected_node)
    return {};
  return copy(u"代理", u"Proxy", u"代理");
}
}  // namespace aegis::link
