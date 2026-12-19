// 同步邀请的跨设备插画。只用本地矢量图形，按系统缩放绘制，不参与焦点和读屏顺序。
#include "chrome/browser/ui/webui/aegis/link_vault_consent.h"

#include "cc/paint/paint_flags.h"
#include "third_party/skia/include/core/SkPathBuilder.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/gfx/canvas.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/view.h"

namespace aegis::link {
namespace {
class SyncIllustration final : public views::View {
  METADATA_HEADER(SyncIllustration, views::View)
 public:
  SyncIllustration() {
    SetPreferredSize(gfx::Size(224, 94));
    GetViewAccessibility().SetIsIgnored(true);
  }

  void OnPaint(gfx::Canvas* canvas) override {
    cc::PaintFlags paint;
    paint.setAntiAlias(true);
    const int x = width() / 2;
    auto box = [&](int left, int top, int w, int h, int radius, SkColor color) {
      paint.setColor(color);
      canvas->DrawRoundRect(gfx::Rect(x + left, top, w, h), radius, paint);
    };
    auto dot = [&](int left, int top, int radius, SkColor color) {
      paint.setColor(color);
      canvas->DrawCircle(gfx::Point(x + left, top), radius, paint);
    };
    constexpr SkColor blue = 0xff2164da;
    constexpr SkColor mint = 0xff18bfae;
    constexpr SkColor ice = 0xffddedff;
    dot(0, 47, 46, 0x17438bff);
    dot(-55, 50, 33, 0x14438bff);
    dot(54, 50, 32, 0x180ac4b1);
    for (int i : {-1, 1}) {
      box(94 * i - 1, 33, 2, 12, 1, 0xff76afff);
      box(94 * i - 6, 38, 12, 2, 1, 0xff76afff);
      dot(i * 49, 13, 2, mint);
      dot(i * 104, 66, 2, 0xff92c5ff);
      for (int a = 29; a < 45; a += 6)
        dot(i * a, 39, 2, 0xff77aeed);
    }

    // 同一组掩码在电脑和手机上呈现。中间的盾牌承载加密含义。
    box(-87, 32, 57, 38, 5, 0xff508ff0);
    box(-84, 35, 51, 32, 3, ice);
    box(-92, 69, 67, 5, 3, blue);
    box(-77, 45, 37, 12, 6, SK_ColorWHITE);
    box(38, 24, 32, 54, 6, blue);
    box(41, 27, 26, 48, 4, 0xffccf7f3);
    box(49, 28, 10, 2, 1, blue);
    box(43, 45, 22, 12, 6, SK_ColorWHITE);
    for (int i = -1; i <= 1; i++) {
      dot(-58 + i * 7, 51, 2, blue);
      dot(54 + i * 6, 51, 2, blue);
    }

    SkPathBuilder shield;
    shield.moveTo(x, 12)
        .lineTo(x + 28, 23)
        .lineTo(x + 28, 44)
        .cubicTo(x + 28, 62, x + 15, 74, x, 81)
        .cubicTo(x - 15, 74, x - 28, 62, x - 28, 44)
        .lineTo(x - 28, 23)
        .close();
    paint.setColor(blue);
    canvas->DrawPath(shield.detach(), paint);
    SkPathBuilder light;
    light.moveTo(x, 12)
        .lineTo(x + 28, 23)
        .lineTo(x + 28, 44)
        .cubicTo(x + 28, 62, x + 15, 74, x, 81)
        .close();
    paint.setColor(0xff388bfb);
    canvas->DrawPath(light.detach(), paint);
    box(-9, 29, 18, 22, 9, SK_ColorWHITE);
    box(-5, 33, 10, 15, 5, blue);
    box(-14, 41, 28, 21, 5, SK_ColorWHITE);
    dot(0, 49, 3, blue);
    box(-2, 49, 4, 8, 2, blue);
    dot(20, 66, 11, mint);
    paint.setStyle(cc::PaintFlags::kStroke_Style);
    paint.setStrokeCap(cc::PaintFlags::kRound_Cap);
    paint.setStrokeWidth(2.5f);
    paint.setColor(SK_ColorWHITE);
    canvas->DrawLine(gfx::Point(x + 15, 66), gfx::Point(x + 19, 70), paint);
    canvas->DrawLine(gfx::Point(x + 19, 70), gfx::Point(x + 25, 63), paint);
  }
};
BEGIN_METADATA(SyncIllustration)
END_METADATA
}  // namespace

std::unique_ptr<views::View> CreateVaultConsentArt() {
  return std::make_unique<SyncIllustration>();
}
}  // namespace aegis::link
