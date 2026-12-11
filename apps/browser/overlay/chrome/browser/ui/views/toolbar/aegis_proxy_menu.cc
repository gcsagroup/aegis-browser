// 普通窗口的代理菜单显示模式、本站分流状态和节点。域名仅用于读屏说明。
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/raw_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "cc/paint/paint_flags.h"
#include "chrome/app/vector_icons/vector_icons.h"
#include "chrome/browser/ui/views/toolbar/aegis_shield_layout.h"
#include "components/vector_icons/vector_icons.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_id.h"
#include "ui/gfx/animation/animation.h"
#include "ui/gfx/animation/tween.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/paint_throbber.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/focus_ring.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/scroll_view.h"
#include "ui/views/controls/scrollbar/overlay_scroll_bar.h"
#include "ui/views/controls/throbber.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/layout/proposed_layout.h"
#include "ui/views/style/typography.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/view_utils.h"

namespace aegis::link {
namespace {
std::string Read(const base::DictValue& state, std::string_view key) {
  const auto* value = state.FindString(key);
  return value ? *value : "";
}

constexpr int kHeadingGap = 8;
constexpr int kIconButtonSize = 28;
constexpr int kNodeIndicatorSize = 14;
constexpr int kNodeIndicatorSpacing = 4;
constexpr int kNodeHeight = 32;
constexpr int kNodeSpacing = 4;
constexpr int kVisibleNodes = 5;
// 仅在代理子树内查找由本菜单创建的控件。
constexpr int kTestButtonId = 1;
constexpr int kNodeListId = 2;

views::View* Row(views::View* parent, bool segmented = false) {
  auto* row = parent->AddChildView(std::make_unique<views::View>());
  row->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal,
      gfx::Insets(segmented ? 4 : 0), segmented ? 4 : kHeadingGap));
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

// 图标操作共用点击区域。名称用于悬停提示和读屏，不占用面板的文字空间。
views::MdTextButton* IconAction(views::View* row,
                                const std::u16string& name,
                                const ui::ImageModel& icon,
                                base::RepeatingClosure action) {
  auto* button = Action(row, {}, std::move(action));
  button->SetImageModel(views::Button::STATE_NORMAL, icon);
  button->SetMinSize(gfx::Size());
  button->SetPreferredSize(gfx::Size(kIconButtonSize, kIconButtonSize));
  button->SetCustomPadding(gfx::Insets(4));
  button->SetTooltipText(name);
  button->GetViewAccessibility().SetName(name);
  return button;
}

// 节点左侧显示连接切换，右侧显示独立的测速进度。减少动态效果时
// 使用固定相位，读屏状态由节点按钮统一提供。
class ProxyActivityIndicator : public views::Throbber {
  METADATA_HEADER(ProxyActivityIndicator, views::Throbber)
 public:
  enum class Kind { kSwitching, kMeasuring };
  explicit ProxyActivityIndicator(Kind kind)
      : views::Throbber(kNodeIndicatorSize), kind_(kind) {
    GetViewAccessibility().SetIsIgnored(true);
    if (!gfx::Animation::PrefersReducedMotion()) Start();
  }

  void OnPaint(gfx::Canvas* canvas) override {
    const auto elapsed = IsRunning() ? base::TimeTicks::Now().since_origin()
                                     : base::Milliseconds(400);
    const auto bounds = GetContentsBounds();
    cc::PaintFlags paint;
    paint.setAntiAlias(true);
    if (kind_ == Kind::kSwitching) {
      const double phase = (elapsed.InMilliseconds() % 1500) / 1500.0;
      const float spread = static_cast<float>(
          gfx::Tween::CalculateValue(gfx::Tween::EASE_OUT, phase));
      paint.setColor(GetColorProvider()->GetColor(ui::kColorSysPrimary));
      const gfx::PointF center(bounds.CenterPoint());
      canvas->DrawCircle(center, 2.25f, paint);
      paint.setStyle(cc::PaintFlags::kStroke_Style);
      paint.setStrokeWidth(1.15f);
      paint.setAlphaf(0.75f * (1.0f - spread));
      canvas->DrawCircle(center, 3.0f + 3.25f * spread, paint);
      return;
    }
    const auto ink = GetColorProvider()->GetColor(ui::kColorSysOnSurfaceSubtle);
    constexpr float kStroke = 1.25f;
    paint.setColor(ink);
    paint.setAlphaf(0.14f);
    paint.setStyle(cc::PaintFlags::kStroke_Style);
    paint.setStrokeWidth(kStroke);
    canvas->DrawCircle(bounds.CenterPoint(), bounds.width() / 2 - 1, paint);
    gfx::PaintThrobberSpinning(canvas, bounds, SkColorSetA(ink, 0xc4),
                               elapsed, kStroke);
  }
 private:
  const Kind kind_;
};
BEGIN_METADATA(ProxyActivityIndicator)
END_METADATA

// 延迟是行内只读状态。整行包括右侧数字都可选择，键盘和读屏只聚焦一次。
class NodeButton : public views::MdTextButton {
  METADATA_HEADER(NodeButton, views::MdTextButton)
 public:
  NodeButton(base::RepeatingClosure select,
             const std::u16string& name,
             bool selected,
             bool connecting,
             const base::Value* value,
             bool testing,
             CopyText copy)
      : views::MdTextButton(std::move(select), name, views::style::CONTEXT_BUTTON_MD,
                            /*use_text_color_for_icon=*/false),
        selected_(selected),
        switching_hint_(selected && connecting
                            ? copy(u"切换中", u"Switching", u"切換中")
                            : std::u16string()),
        copy_(copy) {
    // 所有节点使用同一种圆角行；当前节点保留强调底色，其他行使用淡底色。
    SetStyle(ui::ButtonStyle::kTonal);
    label()->SetTextStyle(views::style::STYLE_BODY_3_MEDIUM);
    UpdateAccessibleCheckedState();
    SetImageLabelSpacing(kNodeIndicatorSpacing);
    if (!selected) {
      SetBgColorIdOverride(ui::kColorSysSurface2);
      SetEnabledTextColors(ui::kColorLabelForeground);
    } else if (switching_hint_.empty()) {
      SetImageModel(views::Button::STATE_NORMAL, ui::ImageModel::FromVectorIcon(
          vector_icons::kCheckCircleFilledIcon, ui::kColorSysPrimary, kNodeIndicatorSize));
    } else {
      auto* slot = image_container_view();
      slot->SetPreferredSize(gfx::Size(kNodeIndicatorSize, kNodeIndicatorSize));
      slot->SetUseDefaultFillLayout(true);
      slot->AddChildView(std::make_unique<ProxyActivityIndicator>(
          ProxyActivityIndicator::Kind::kSwitching));
    }
    SetCornerRadius(8);
    // 列表边缘与滚动视口重合，键盘焦点圈内收以免被裁掉。
    if (auto* ring = views::FocusRing::Get(this))
      ring->SetHaloInset(2);
    SetHorizontalAlignment(gfx::ALIGN_LEFT);
    SetTooltipText(switching_hint_.empty() ? name : name + u" · " + switching_hint_);
    GetViewAccessibility().SetName(name);
    SetElideBehavior(gfx::ELIDE_TAIL);
    SetPreferredSize(gfx::Size(200, kNodeHeight));
    UpdateResult(value, testing);
  }

  // 只更新发生变化的行；等待中的其他节点保留动画和焦点。
  void UpdateResult(const base::Value* value, bool testing) {
    if (latency_) {
      auto* old = latency_.get();
      latency_ = nullptr;
      RemoveChildViewT(old);
    }
    std::u16string result;
    std::u16string description = switching_hint_;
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
      latency_ = AddChildView(std::make_unique<ProxyActivityIndicator>(
          ProxyActivityIndicator::Kind::kMeasuring));
    }
    if (!result.empty()) {
      auto* label = AddChildView(std::make_unique<views::Label>(result));
      label->SetHorizontalAlignment(gfx::ALIGN_RIGHT);
      label->SetTextStyle(views::style::STYLE_BODY_4_MEDIUM);
      label->SetEnabledColor(value->is_string() ? ui::kColorSysError
                             : selected_ ? ui::kColorSysOnPrimaryContainer
                                         : ui::kColorLabelForegroundSecondary);
      latency_ = label;
    }
    if (latency_) {
      if (!description.empty()) description += u" · ";
      description += result.empty() ? copy_(u"正在测速", u"Testing latency", u"正在測速")
                                    : result;
      latency_->SetCanProcessEventsWithinSubtree(false);
      latency_->GetViewAccessibility().SetIsIgnored(true);
    }
    if (description.empty())
      GetViewAccessibility().RemoveDescription();
    else
      GetViewAccessibility().SetDescription(description);
    // 未选中行留出勾号及间距的位置，切换节点时两行的名称都不会平移。
    const int leading = 12 + (selected_ ? 0 : kNodeIndicatorSize + kNodeIndicatorSpacing);
    SetCustomPadding(gfx::Insets::TLBR(6, leading, 6, latency_ ? kResultWidth + 20 : 12));
    InvalidateLayout();
  }

 private:
  // Views 会在悬停、按下和松开时刷新读屏状态；选中标记始终跟随当前节点。
  void UpdateAccessibleCheckedState() override {
    GetViewAccessibility().SetCheckedState(
        selected_ ? ax::mojom::CheckedState::kTrue
                  : ax::mojom::CheckedState::kFalse);
  }

  views::ProposedLayout CalculateProposedLayout(
      const views::SizeBounds& bounds) const override {
    auto layout = views::MdTextButton::CalculateProposedLayout(bounds);
    if (latency_ && bounds.is_fully_bounded()) {
      // 测速圈的圆心与上方闪电按钮的中心共线，数值仍按行末对齐。
      const int inset = views::IsViewClass<ProxyActivityIndicator>(latency_)
                            ? (kIconButtonSize - kNodeIndicatorSize) / 2
                            : 12;
      int right = std::max(0, layout.host_size.width() - inset);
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
  const std::u16string switching_hint_;
  const CopyText copy_;
  static constexpr int kResultWidth = 74;
  raw_ptr<views::View> latency_ = nullptr;
};
BEGIN_METADATA(NodeButton)
END_METADATA

// 代理分区沿用本站防护和网站增强的标题样式，右侧空间留给状态与操作。
views::Label* Heading(views::View* row, std::u16string text,
                      const gfx::VectorIcon& symbol) {
  auto* icon = row->AddChildView(std::make_unique<views::ImageView>());
  icon->SetImage(ui::ImageModel::FromVectorIcon(symbol, ui::kColorIconSecondary,
                                                20));
  auto* label = Caption(row, text);
  label->SetTextStyle(views::style::STYLE_BODY_2_BOLD);
  label->SetEnabledColor(ui::kColorLabelForeground);
  return label;
}

// 访客只看到当前连接及一个登录操作。说明列可随窗口宽度换行，按钮保留自然宽度。
void AppendSignedOutProxyRow(views::View* panel,
                             CopyText copy,
                             base::RepeatingClosure sign_in) {
  auto* row = Row(panel);
  auto* layout = static_cast<views::BoxLayout*>(row->GetLayoutManager());
  layout->set_cross_axis_alignment(views::BoxLayout::CrossAxisAlignment::kCenter);
  layout->set_between_child_spacing(12);
  layout->set_inside_border_insets(gfx::Insets::VH(4, 0));

  auto* globe = row->AddChildView(std::make_unique<views::ImageView>(
      ui::ImageModel::FromVectorIcon(vector_icons::kGlobeIcon,
                                     ui::kColorIconSecondary, 20)));
  globe->SetPreferredSize(gfx::Size(36, 36));
  globe->SetBackground(views::CreateRoundedRectBackground(ui::kColorSysSurface2, 18));
  globe->GetViewAccessibility().SetIsIgnored(true);

  auto* details = row->AddChildView(std::make_unique<views::View>());
  details->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kVertical, gfx::Insets(), 2));
  Flex(row, details);
  auto* status = Caption(details, copy(u"当前直连", u"Direct connection", u"目前直連"));
  status->SetTextStyle(views::style::STYLE_BODY_2_BOLD);
  status->SetEnabledColor(ui::kColorLabelForeground);
  auto* hint = Caption(details, copy(u"登录后可选择订阅节点", u"Sign in to choose proxy nodes",
                                    u"登入後可選擇訂閱節點"));
  hint->SetTextStyle(views::style::STYLE_BODY_4);
  hint->SetMultiLine(true);

  auto* login = Action(row, copy(u"登录 Aegis Link", u"Sign in to Aegis Link",
                                u"登入 Aegis Link"), std::move(sign_in));
  login->SetStyle(ui::ButtonStyle::kProminent);
  login->SetCornerRadius(16);
  login->SetCustomPadding(gfx::Insets::VH(7, 12));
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
  auto* test = panel->GetViewByID(kTestButtonId);
  const auto* nodes = current.FindList("nodes");
  if (!test || !list || !nodes || nodes->size() != list->children().size())
    return false;
  const bool testing = current.FindBool("testing").value_or(false);
  const bool was_testing = previous.FindBool("testing").value_or(false);
  if (testing != was_testing)
    test->SetEnabled(!testing);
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

void AppendProxyMenu(
    views::View* panel,
    const base::DictValue& state,
    std::string_view site_host,
    base::RepeatingCallback<void(std::string)> measure,
    CopyText copy,
    base::RepeatingCallback<void(std::string, std::string)> select,
    base::RepeatingClosure settings,
    base::RepeatingClosure sign_in) {
  const auto owner = Read(state, "account");
  if (owner.empty()) {
    AppendSignedOutProxyRow(panel, copy, std::move(sign_in));
    return;
  }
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
  static_cast<views::BoxLayout*>(header->GetLayoutManager())
      ->set_cross_axis_alignment(views::BoxLayout::CrossAxisAlignment::kCenter);
  const auto title = copy(u"代理模式", u"Proxy mode", u"代理模式");
  auto* heading = Heading(header, title, vector_icons::kGlobeIcon);
  heading->SetTooltipText(scope);
  if (available || mode != "direct") {
    Flex(header, heading);
    auto* modes = Row(panel, true);
    modes->GetViewAccessibility().SetRole(ax::mojom::Role::kGroup);
    modes->GetViewAccessibility().SetName(title);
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
      option(copy(u"全局", u"Global", u"全域"), "global");
  } else {
    auto hint =
        state.FindBool("loading").value_or(false)
            ? copy(u"正在读取订阅…", u"Loading nodes…", u"正在讀取訂閱…")
        : state.FindBool("failed").value_or(false)
            ? copy(u"订阅核验失败", u"Subscription check failed",
                   u"訂閱核驗失敗")
            : copy(u"暂无可用节点", u"No active nodes", u"目前沒有可用節點");
    // 无可选节点时把状态收在标题行，给下方的本站设置让出空间。
    auto* status_label = Caption(header, direct + u" · " + hint);
    status_label->SetHorizontalAlignment(gfx::ALIGN_RIGHT);
    status_label->SetTextStyle(views::style::STYLE_BODY_4);
    status_label->SetElideBehavior(gfx::ELIDE_TAIL);
    Flex(header, status_label);
  }
  bool selected_node = false;
  const bool switching = status == "connecting";
  const bool failed = status == "error";
  auto* bar = available || failed ? Row(panel) : nullptr;
  if (available) {
    // 模式和节点共用代理面板；补足已有的控件间距，使节点段与下方各段等距。
    bar->SetProperty(views::kMarginsKey,
                     gfx::Insets::TLBR(shield::kSectionSpacing -
                                           shield::kControlSpacing,
                                       0, 0, 0));
    const auto nodes_title = mode == "direct"
                                 ? copy(u"预选节点", u"Preset nodes", u"預選節點")
                                 : copy(u"代理节点", u"Proxy nodes", u"代理節點");
    Flex(bar, Heading(bar, nodes_title, vector_icons::kRouterIcon));
  }
  if (failed) {
    auto* state_label = Caption(bar, copy(u"连接失败", u"Connection failed", u"連線失敗"));
    state_label->SetTextStyle(views::style::STYLE_BODY_4);
    const auto hint = copy(u"请重试或切换节点", u"Retry or switch nodes",
                           u"請重試或切換節點");
    state_label->SetTooltipText(hint);
    state_label->GetViewAccessibility().SetDescription(hint);
  }
  if (available) {
    const auto* results = state.FindDict("latencies");
    const bool testing = state.FindBool("testing").value_or(false);
    const auto test_name = copy(u"测速", u"Test", u"測速");
    auto* test = IconAction(
        bar, test_name,
        ui::ImageModel::FromVectorIcon(kBoltIcon, ui::kColorSysPrimary, 16),
        base::BindRepeating(measure, owner));
    test->SetID(kTestButtonId);
    const auto tip = copy(u"通过各节点测量 HTTPS 响应延迟",
                          u"Test HTTPS latency through each node",
                          u"透過各節點測量 HTTPS 回應延遲");
    test->GetViewAccessibility().SetDescription(tip);
    test->SetEnabled(!testing);
    // 长订阅单独滚动，本站功能不会被几十个节点挤到弹窗底部。
    views::View* list;
    if (nodes->size() > kVisibleNodes) {
      auto* scroll = panel->AddChildView(std::make_unique<views::ScrollView>());
      scroll->SetHorizontalScrollBarMode(
          views::ScrollView::ScrollBarMode::kDisabled);
      scroll->SetVerticalScrollBar(std::make_unique<views::OverlayScrollBar>(
          views::ScrollBar::Orientation::kVertical,
          views::OverlayScrollBar::RevealOn::kScroll));
      scroll->ClipHeightTo(0, kVisibleNodes * kNodeHeight +
                                  (kVisibleNodes - 1) * kNodeSpacing);
      list = scroll->SetContents(std::make_unique<views::View>());
    } else {
      list = panel->AddChildView(std::make_unique<views::View>());
    }
    list->SetID(kNodeListId);
    list->SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical, gfx::Insets(), kNodeSpacing));
    for (const auto& item : *nodes) {
      auto id = Read(item.GetDict(), "id");
      selected_node |= id == node;
      list->AddChildView(std::make_unique<NodeButton>(
          base::BindRepeating(select, owner, id),
          base::UTF8ToUTF16(Read(item.GetDict(), "name")), id == node,
          mode != "direct" && switching,
          results ? results->Find(id) : nullptr, testing, copy));
    }
  }

  if (!switching && !failed && available &&
      state.FindBool("failed").value_or(false)) {
    Caption(panel, copy(u"暂时无法核验订阅",
                        u"Subscription verification is unavailable.",
                        u"暫時無法核驗訂閱"));
  }
  // 标题只显示本站的规则结果。命中代理规则时，还需确认选中的节点已就绪。
  const auto matched = state.FindBool("matched");
  if (mode == "auto" && !site_host.empty() && !switching && !failed &&
      matched && (!*matched || (selected_node && status == "ready"))) {
    auto* badge = header->AddChildView(std::make_unique<views::Label>(
        *matched ? copy(u"代理", u"Proxy", u"代理") : direct));
    // 文字和底色成对跟随主题；保留两字状态，色觉差异不影响辨认。
    const auto fill = *matched ? ui::kColorSysPrimaryContainer
                               : ui::kColorSysTertiaryContainer;
    badge->SetTextStyle(views::style::STYLE_BODY_4_MEDIUM);
    badge->SetEnabledColor(*matched ? ui::kColorSysOnPrimaryContainer
                                    : ui::kColorSysOnTertiaryContainer);
    badge->SetBackgroundColor(fill);
    badge->SetBackground(views::CreateRoundedRectBackground(fill, 8));
    badge->SetBorder(views::CreateEmptyBorder(gfx::Insets::VH(1, 6)));
    badge->SetHandlesTooltips(false);
    badge->GetViewAccessibility().SetDescription(base::UTF8ToUTF16(site_host));
  }
  IconAction(header, copy(u"代理设置", u"Proxy settings", u"代理設定"),
             ui::ImageModel::FromVectorIcon(vector_icons::kSettingsIcon,
                                            ui::kColorIconSecondary, 18),
             settings);
}
}  // namespace aegis::link
