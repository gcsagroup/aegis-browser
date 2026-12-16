// 原生盾牌只显示当前文档的风险和汇总，不读取域名历史或网络代理状态。
#include "chrome/browser/ui/views/toolbar/aegis_shield_icon.h"

#include <algorithm>
#include <string>

#include "base/strings/string_number_conversions.h"
#include "cc/paint/paint_flags.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "components/security_interstitials/content/security_interstitial_tab_helper.h"
#include "components/vector_icons/vector_icons.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkPathBuilder.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/color_palette.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/font_list.h"
#include "ui/gfx/image/canvas_image_source.h"
#include "ui/gfx/text_utils.h"
#include "ui/native_theme/native_theme.h"

namespace aegis {
namespace {
// 用与普通图标同大的画布，实心盾牌为数字提供稳定的对比度。
// CanvasImageSource 按屏幕缩放比例栅格化，不缓存低分辨率截图。
class MarkedShield : public gfx::CanvasImageSource {
 public:
  MarkedShield(int size, SkColor color, const std::u16string& mark)
      : CanvasImageSource(gfx::Size(size, size)), color_(color), mark_(mark) {}

  void Draw(gfx::Canvas* canvas) override {
    // 以 20 DIP 为基准，文字中心上移一像素，避开下方收窄的盾尖。
    canvas->Scale(size().width() / 20.f, size().height() / 20.f);
    cc::PaintFlags fill;
    fill.setColor(color_);
    fill.setAntiAlias(true);
    auto shield = SkPathBuilder()
                      .moveTo(10, 1)
                      .lineTo(18.5f, 4)
                      .lineTo(18.5f, 9.5f)
                      .cubicTo(18.5f, 14, 15, 17.5f, 10, 19)
                      .cubicTo(5, 17.5f, 1.5f, 14, 1.5f, 9.5f)
                      .lineTo(1.5f, 4)
                      .close()
                      .detach();
    canvas->DrawPath(shield, fill);
    const SkColor foreground = color_utils::GetColorWithMaxContrast(color_);
    if (mark_ == u"✓") {
      auto check = SkPathBuilder().moveTo(6, 9).lineTo(9, 12).lineTo(14, 7).detach();
      fill.setColor(foreground);
      fill.setStyle(cc::PaintFlags::kStroke_Style);
      fill.setStrokeWidth(2);
      fill.setStrokeCap(cc::PaintFlags::kRound_Cap);
      fill.setStrokeJoin(cc::PaintFlags::kRound_Join);
      canvas->DrawPath(check, fill);
      return;
    }
    // 停止状态使用实心方块，小尺寸和系统强制配色下也能辨认。
    if (mark_ == u"■") {
      canvas->FillRect(gfx::Rect(7, 6, 6, 6), foreground);
      return;
    }
    gfx::FontList normal;
    const int pixels = mark_.size() == 1 ? 12 : mark_.size() == 2 ? 10 : 9;
    const auto font = normal.Derive(pixels - normal.GetFontSize(),
                                    gfx::Font::NORMAL, gfx::Font::Weight::BOLD);
    // “99+”和宽字体按实际字宽压入盾身，保留完整字符和两侧间距。
    const int width = std::max(14, gfx::GetStringWidth(mark_, font));
    canvas->Translate(gfx::Vector2d(3, 0));
    canvas->Scale(14.f / width, 1.f);
    canvas->DrawStringRectWithFlags(
        mark_, font, foreground, gfx::Rect(0, 0, width, 18),
        gfx::Canvas::TEXT_ALIGN_CENTER | gfx::Canvas::NO_SUBPIXEL_RENDERING);
  }

 private:
  const SkColor color_;
  const std::u16string mark_;
};

// 仅正常状态以蓝色区分“已处理”和绿色的“无记录”。不使用任意系统强调色，
// 避免红色主题被误读为告警。系统强制配色时保留原生警示色与图形标记。
SkColor ShieldColor(ShieldStatus state,
                    int count,
                    const ui::ColorProvider& colors) {
  switch (state) {
    case ShieldStatus::kNeutral:
      return colors.GetColor(ui::kColorIcon);
    case ShieldStatus::kActive:
      if (count > 0 &&
          ui::NativeTheme::GetInstanceForNativeUi()->forced_colors() ==
              ui::ColorProviderKey::ForcedColors::kNone) {
        return color_utils::IsDark(colors.GetColor(ui::kColorPrimaryBackground))
                   ? gfx::kGoogleBlue300
                   : gfx::kGoogleBlue700;
      }
      return colors.GetColor(ui::kColorAlertLowSeverity);
    case ShieldStatus::kStopped:
    case ShieldStatus::kLimited:
    case ShieldStatus::kMiner:
      return colors.GetColor(ui::kColorAlertMediumSeverityIcon);
    case ShieldStatus::kWarning:
      return colors.GetColor(ui::kColorAlertHighSeverity);
  }
}
}  // namespace

ShieldStatus GetShieldStatus(AegisService* service,
                             content::WebContents* tab,
                             const PagePrivacySummary& summary) {
  if (!tab || !service)
    return ShieldStatus::kNeutral;
  // 钓鱼拦截发生在文档提交之前，记录可能只有站点身份。直接查询当前
  // 安全警告页，避免把同域旧告警套到新的正常页面。
  const auto* helper =
      security_interstitials::SecurityInterstitialTabHelper::FromWebContents(
          tab);
  if ((helper && helper->IsDisplayingInterstitial()) || summary.phishing > 0)
    return ShieldStatus::kWarning;
  const auto* entry = tab->GetController().GetLastCommittedEntry();
  if (!entry || entry->GetPageType() != content::PAGE_TYPE_NORMAL ||
      !tab->GetLastCommittedURL().SchemeIsHTTPOrHTTPS())
    return ShieldStatus::kNeutral;
  if (summary.miner_alerts > 0)
    return ShieldStatus::kMiner;
  if (summary.paused)
    return ShieldStatus::kStopped;
  if (!service->IsTrackerBlockingEnabled() ||
      !service->IsPhishInterstitialEnabled())
    return ShieldStatus::kLimited;
  return ShieldStatus::kActive;
}

ui::ImageModel ShieldImage(ShieldStatus status,
                           int count,
                           int size,
                           const ui::ColorProvider& colors,
                           bool panel) {
  const SkColor color = ShieldColor(status, count, colors);
  std::u16string mark;
  if (status == ShieldStatus::kStopped)
    mark = u"■";
  else if (status == ShieldStatus::kWarning || status == ShieldStatus::kMiner)
    mark = u"!";
  else if (count > 0)
    mark = count > 99 ? u"99+" : base::NumberToString16(count);
  else if (status == ShieldStatus::kLimited)
    mark = u"!";
  else if (panel && status == ShieldStatus::kActive)
    mark = u"✓";
  if (mark.empty())
    return ui::ImageModel::FromVectorIcon(vector_icons::kShieldIcon, color,
                                          size);
  return ui::ImageModel::FromImageSkia(
      gfx::CanvasImageSource::MakeImageSkia<MarkedShield>(size, color, mark));
}
}  // namespace aegis
