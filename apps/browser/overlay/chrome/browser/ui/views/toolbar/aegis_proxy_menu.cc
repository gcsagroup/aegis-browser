// 订阅选择和当前网站详情分层显示。节点名称是外部文本，单行截断并保留提示。
#include "chrome/browser/ui/views/toolbar/aegis_proxy_menu.h"

#include <memory>
#include <utility>
#include "base/functional/bind.h"
#include "base/strings/utf_string_conversions.h"
#include "components/vector_icons/vector_icons.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_id.h"
#include "ui/views/controls/button/md_text_button.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/separator.h"
#include "ui/views/layout/box_layout.h"
#include "url/gurl.h"

namespace aegis::link {
namespace {
std::string Read(const base::DictValue& state, std::string_view key) {
  const auto* value = state.FindString(key);
  return value ? *value : "";
}

void Row(views::View* list,
         const gfx::VectorIcon& icon,
         std::u16string text,
         base::RepeatingClosure action,
         bool selected = false) {
  auto* row = list->AddChildView(
      std::make_unique<views::MdTextButton>(std::move(action), text));
  row->SetStyle(selected ? ui::ButtonStyle::kProminent
                         : ui::ButtonStyle::kText);
  row->SetCornerRadius(7);
  row->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  row->SetImageLabelSpacing(12);
  row->SetElideBehavior(gfx::ELIDE_TAIL);
  row->SetCustomPadding(gfx::Insets::VH(7, 12));
  row->SetTooltipText(text);
  row->SetImageModel(views::Button::STATE_NORMAL,
                     ui::ImageModel::FromVectorIcon(
                         selected ? vector_icons::kCheckCircleFilledIcon : icon,
                         selected ? ui::kColorButtonForegroundProminent
                                  : ui::kColorIconSecondary,
                         16));
}
}  // namespace

void AppendProxyMenu(
    views::View* panel,
    const base::DictValue& state,
    const GURL& page,
    bool regular,
    bool chinese,
    base::RepeatingCallback<void(std::string, std::string)> select,
    base::RepeatingClosure website,
    base::RepeatingClosure account) {
  const auto owner = Read(state, "account");
  const auto mode = Read(state, "mode");
  const auto node = Read(state, "node");
  const auto status = Read(state, "status");
  const auto* nodes = state.FindList("nodes");
  const bool available = nodes && !nodes->empty();
  const std::u16string direct = chinese ? u"直连" : u"Direct";
  auto* list = panel->AddChildView(std::make_unique<views::View>());
  list->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kVertical, gfx::Insets(), 3));
  auto heading = [&](std::u16string title) {
    auto* label = list->AddChildView(std::make_unique<views::Label>(title));
    label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
    label->SetEnabledColor(ui::kColorLabelForegroundSecondary);
  };
  auto option = [&](const gfx::VectorIcon& icon, std::u16string label,
                    const std::string& id, bool selected) {
    Row(list, icon, std::move(label), base::BindRepeating(select, owner, id),
        selected);
  };
  heading(chinese ? u"代理模式" : u"Proxy mode");
  option(vector_icons::kGlobeIcon, direct, "direct", mode == "direct");
  if (available || mode == "auto")
    option(vector_icons::kSyncIcon,
           chinese ? u"自动 · 按规则分流" : u"Auto · By rule", "auto",
           mode == "auto");
  if (available || mode == "global")
    option(vector_icons::kLinkIcon, chinese ? u"全局代理" : u"Global proxy",
           "global", mode == "global");

  std::u16string exit;
  if (available) {
    list->AddChildView(std::make_unique<views::Separator>());
    // 直连时允许预选，但明确提示该节点尚未承载流量。
    heading(mode == "direct" ? (chinese ? u"预选节点 · 直连时不使用"
                                        : u"Node · Inactive in Direct")
                             : (chinese ? u"代理节点" : u"Proxy node"));
    for (const auto& item : *nodes) {
      const auto id = Read(item.GetDict(), "id");
      const auto name = base::UTF8ToUTF16(Read(item.GetDict(), "name"));
      if (id == node)
        exit = name;
      option(vector_icons::kLinkIcon, name, id, id == node);
    }
  }
  std::u16string hint;
  if (!regular)
    hint = chinese ? u"私密窗口不使用账号节点"
                   : u"Private windows do not use account nodes";
  else if (owner.empty())
    hint = chinese ? u"登录后可使用订阅节点"
                   : u"Sign in to use subscription nodes";
  else if (state.FindBool("failed").value_or(false))
    hint = chinese ? u"订阅核验失败，请刷新"
                   : u"Subscription check failed. Refresh nodes.";
  else if (status == "connecting")
    hint = chinese ? u"正在切换连接…" : u"Switching connection…";
  else if (status == "error")
    hint = chinese ? u"连接失败，请重试或切换节点"
                   : u"Connection failed. Retry or switch nodes.";
  else if (!available)
    hint = state.FindBool("loading").value_or(false)
               ? (chinese ? u"正在读取订阅…" : u"Loading nodes…")
               : (chinese ? u"当前无可用订阅节点"
                          : u"No active subscription nodes");
  else if (page.SchemeIsHTTPOrHTTPS())
    // 先显示路由，长域名截断时也能看出是直连还是走哪个节点。
    hint = (state.FindBool("matched").value_or(false) ? exit : direct) +
           u"  ·  " + base::UTF8ToUTF16(page.host());
  if (!hint.empty()) {
    auto* label = panel->AddChildView(std::make_unique<views::Label>(hint));
    label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
    label->SetTooltipText(hint);
  }
  panel->AddChildView(std::make_unique<views::Separator>());
  Row(panel, vector_icons::kShieldIcon,
      chinese ? u"隐私保护与网站设置" : u"Protection and site settings",
      website);
  if (regular) {
    Row(panel, vector_icons::kSettingsIcon,
        owner.empty() ? (chinese ? u"登录账号" : u"Sign in")
                      : (chinese ? u"账号与订阅" : u"Account and subscription"),
        account);
  }
}

}  // namespace aegis::link
