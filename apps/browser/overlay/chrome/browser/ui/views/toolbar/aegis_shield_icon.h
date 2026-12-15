// 工具栏防护状态与图像，不持有标签或历史记录。
#ifndef CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_SHIELD_ICON_H_
#define CHROME_BROWSER_UI_VIEWS_TOOLBAR_AEGIS_SHIELD_ICON_H_

namespace content {
class WebContents;
}
namespace ui {
class ColorProvider;
class ImageModel;
}  // namespace ui
namespace aegis {
class AegisService;
struct PagePrivacySummary;

// 只描述当前页的防护与告警，不是网站信誉评分。
enum class ShieldStatus {
  kNeutral,
  kActive,
  kLimited,
  kStopped,
  kMiner,
  kWarning
};

// 仅在 UI 序列查询当前文档，安全拦截优先于本站停止或普通防护状态。
ShieldStatus GetShieldStatus(AegisService* service,
                             content::WebContents* tab,
                             const PagePrivacySummary& summary);

// 按工具栏尺寸与当前主题生成盾牌，告警与停止状态各有对应的图形标识。
ui::ImageModel ShieldImage(ShieldStatus status,
                           int count,
                           int size,
                           const ui::ColorProvider& colors,
                           bool panel = false);
}  // namespace aegis
#endif
