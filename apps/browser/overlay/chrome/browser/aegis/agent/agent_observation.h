// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_AGENT_AGENT_OBSERVATION_H_
#define CHROME_BROWSER_AEGIS_AGENT_AGENT_OBSERVATION_H_

#include <cstddef>
#include <map>
#include <string>
#include <string_view>

#include "base/values.h"
#include "url/gurl.h"
namespace optimization_guide::proto {
class ContentNode;
}
namespace aegis::agent {
enum class ObservedClickRestriction { kSubmitControl, kSensitiveControl };
struct AgentObservationNodes {
  base::ListValue nodes;
  // Advisory text and direction only. These links have no action targets.
  base::ListValue offscreen_new_tab_links;
  bool truncated = false;
  // 仅供浏览器绑定动作；完整链接不放入发往模型的nodes。
  std::map<int, GURL> download_links;
  // Browser-only denial facts. Never restore hidden controls as model targets.
  std::map<int, ObservedClickRestriction> click_restrictions;
  bool text_target_relations_complete = false;
};
// 原生授权范围决定是否需要交互控件；只读任务保留正文、表格与来源节点。
AgentObservationNodes BuildAgentObservationNodes(
    const optimization_guide::proto::ContentNode& root,
    bool interactive,
    bool capture_download_links = false);
// CU-only projection over the existing authorized APC. Known-visible dialog
// branches and required ancestors precede other known-visible page content;
// unknown-only geometry remains the final fallback. No input right follows.
// Known offscreen nodes only survive as ancestors of retained nodes.
// Limits bound the scan independently from the existing model-output budgets.
inline constexpr size_t kMaxViewportObservationScanNodes = 16 * 1024;
inline constexpr size_t kMaxViewportObservationDepth = 128;
// An incomplete or altered option value is display-only, never selectable.
inline constexpr size_t kMaxObservationSelectOptions = 64;
// truncated reports scan/depth/output limits, not the intentional offscreen
// omission. Callers must label this viewport+unknown+ancestors scope explicitly;
// no whole-page completeness or occlusion guarantee follows from it.
// Optional container metadata uses the retained node's own APC identity and
// scroll offsets. It is not an input permission or live occlusion guarantee.
AgentObservationNodes BuildAgentViewportObservationNodes(
    const optimization_guide::proto::ContentNode& root,
    bool capture_download_links = false,
    bool capture_offscreen_new_tab_links = false,
    bool capture_scroll_containers = false);
// 对有界副本复用摘要脱敏，最终结果仍受UTF-8字节上限约束。
std::string BoundedAgentObservationText(std::string_view text,
                                        size_t remaining);
}  // namespace aegis::agent
#endif
