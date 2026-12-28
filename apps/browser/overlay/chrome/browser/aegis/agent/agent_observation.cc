// Copyright 2026 GCSA
#include "chrome/browser/aegis/agent/agent_observation.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <optional>
#include <set>
#include <utility>
#include <vector>
#include "base/memory/raw_ptr.h"
#include "base/json/json_writer.h"
#include "base/strings/string_util.h"
#include "chrome/browser/aegis/summary_policy.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "url/gurl.h"
namespace aegis::agent {
namespace {
constexpr size_t kMaxObservationBytes = 128 * 1024;
constexpr size_t kMaxObservationNodes = 512;
constexpr size_t kMaxNodeTextBytes = 2048;
using ContentAttributes = optimization_guide::proto::ContentAttributes;

bool IsObservable(const ContentAttributes& attributes) {
  return !attributes.has_iframe_data() &&
         attributes.redaction_decision() ==
             optimization_guide::proto::
                 REDACTION_DECISION_NO_REDACTION_NECESSARY &&
         std::ranges::find(
             attributes.annotated_roles(),
             optimization_guide::proto::ANNOTATED_ROLE_CONTENT_HIDDEN) ==
             attributes.annotated_roles().end();
}

bool IsSensitiveControl(const ContentAttributes& attributes) {
  if (!attributes.has_form_control_data())
    return false;
  const auto& control = attributes.form_control_data();
  if (control.form_control_type() ==
      optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_PASSWORD) {
    return true;
  }
  for (auto type : control.coarse_autofill_field_type()) {
    if (type == optimization_guide::proto::COARSE_AUTOFILL_FIELD_TYPE_OTP ||
        type ==
            optimization_guide::proto::COARSE_AUTOFILL_FIELD_TYPE_CREDIT_CARD) {
      return true;
    }
  }
  return false;
}

int DescendantClickTarget(const ContentAttributes& attributes, int inherited) {
  if (attributes.has_anchor_data()) {
    const GURL url(attributes.anchor_data().url());
    // Actor targets elements, whereas APC text nodes have their own DOM ids.
    // Preserve the actual HTTP(S) link ancestry; never infer it from text.
    return url.is_valid() && url.SchemeIsHTTPOrHTTPS() &&
                   !url.has_username() && !url.has_password()
               ? attributes.common_ancestor_dom_node_id()
               : 0;
  }
  if (!attributes.has_form_control_data()) {
    // Blink resolves both explicit `for` labels and wrapping labels to the
    // actual control. Preserve that relation; text/order cannot identify one.
    return attributes.has_label_for_dom_node_id() &&
                   attributes.label_for_dom_node_id() > 0
               ? attributes.label_for_dom_node_id()
               : inherited;
  }
  switch (attributes.form_control_data().form_control_type()) {
    case optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_BUTTON:
    case optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT:
    case optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_RESET:
    case optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_POPOVER:
    case optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_BUTTON:
    case optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_SUBMIT:
    case optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_IMAGE:
      return attributes.common_ancestor_dom_node_id();
    default:
      return 0;
  }
}

void CollectClickRestrictions(
    const optimization_guide::proto::ContentNode& root,
    AgentObservationNodes& result) {
  using Node = optimization_guide::proto::ContentNode;
  constexpr size_t kNoParent = std::numeric_limits<size_t>::max();
  struct Entry {
    raw_ptr<const Node> node;
    size_t parent;
    size_t depth;
    bool private_ancestor;
  };
  std::vector<Entry> entries{{&root, kNoParent, 0, false}};
  struct ControlFacts {
    int type;
    std::optional<bool> owner;
    bool operator==(const ControlFacts&) const = default;
  };
  std::map<int, ControlFacts> controls_by_id;
  std::map<int, ObservedClickRestriction> controls;
  // Metadata only: ids, types and actual label associations, never field values
  // or redacted text. Missing layout/control relations are not proof of safety.
  for (size_t i = 0; i < entries.size(); ++i) {
    const auto entry = entries[i];
    const auto& a = entry.node->content_attributes();
    const int id = a.common_ancestor_dom_node_id();
    if (id > 0 && a.has_form_control_data()) {
      const auto& control = a.form_control_data();
      const int type = control.form_control_type();
      const ControlFacts facts{type, control.has_has_form_owner()
          ? std::optional<bool>(control.has_form_owner()) : std::nullopt};
      auto [old, added] = controls_by_id.emplace(id, facts);
      if (!added && old->second != facts) return;
      if (entry.private_ancestor || !IsObservable(a) || IsSensitiveControl(a))
        controls[id] = ObservedClickRestriction::kSensitiveControl;
      else if ((type == optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT &&
                facts.owner != false) ||
               type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_SUBMIT ||
               type == optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_IMAGE)
        controls.try_emplace(id, ObservedClickRestriction::kSubmitControl);
    }
    if (a.has_iframe_data()) continue;
    if (entry.depth >= kMaxViewportObservationDepth &&
        entry.node->children_nodes_size() > 0) return;
    for (const auto& child : entry.node->children_nodes()) {
      if (entries.size() >= kMaxViewportObservationScanNodes) return;
      entries.push_back({&child, i, entry.depth + 1,
                         entry.private_ancestor || !IsObservable(a) ||
                             IsSensitiveControl(a)});
    }
  }
  std::map<int, int> labels;
  for (const auto& entry : entries) {
    const auto& a = entry.node->content_attributes();
    if (!a.has_label_for_dom_node_id()) continue;
    const int target = a.label_for_dom_node_id();
    const auto control = controls_by_id.find(target);
    if (target <= 0 || control == controls_by_id.end() || control->second.type == 0)
      return;
    auto [old, added] = labels.emplace(a.common_ancestor_dom_node_id(), target);
    if (!added && old->second != target) return;
  }
  // Only a complete, consistent raw scan can publish the false that exempts
  // a native default button. Never infer safety from an absent restriction.
  // Keep facts in the existing observation, with its existing ref lifetime.
  for (auto& value : result.nodes) {
    auto& node = value.GetDict();
    const int id = node.FindInt("node_id").value_or(0);
    const auto facts = controls_by_id.find(id);
    const auto restriction = controls.find(id);
    if (facts != controls_by_id.end() && facts->second.type ==
            optimization_guide::proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT &&
        facts->second.owner.has_value() &&
        !node.FindBool("is_sensitive_control").value_or(false) &&
        (restriction == controls.end() ||
         restriction->second != ObservedClickRestriction::kSensitiveControl)) {
      node.Set("has_form_owner", *facts->second.owner);
    }
  }
  std::vector<std::optional<ObservedClickRestriction>> inherited(entries.size());
  for (size_t i = 0; i < entries.size(); ++i) {
    const auto& entry = entries[i];
    const auto& a = entry.node->content_attributes();
    auto reason = entry.parent == kNoParent ? std::nullopt : inherited[entry.parent];
    if (const auto own = controls.find(a.common_ancestor_dom_node_id()); own != controls.end())
      reason = own->second;
    if (a.has_label_for_dom_node_id()) {
      if (const auto bound = controls.find(a.label_for_dom_node_id()); bound != controls.end())
        reason = bound->second;
    }
    inherited[i] = reason;
    if (reason && a.common_ancestor_dom_node_id() > 0)
      result.click_restrictions.emplace(a.common_ancestor_dom_node_id(), *reason);
  }
  result.text_target_relations_complete = true;
}

void PruneUnavailableClickTargets(base::ListValue& nodes) {
  std::set<int> available;
  for (const auto& value : nodes) {
    const auto& node = value.GetDict();
    const int id = node.FindInt("node_id").value_or(0);
    if (id > 0 && !node.FindBool("is_sensitive_control").value_or(false))
      available.insert(id);
  }
  // A label can refer outside the selected viewport or to a private subtree.
  // Such an alias must not reintroduce an unobserved or redacted target.
  for (auto& value : nodes) {
    auto& node = value.GetDict();
    if (const auto target = node.FindInt("click_target_node_id");
        target && !available.contains(*target)) {
      node.Remove("click_target_node_id");
    }
  }
}

int DescendantTextKind(const ContentAttributes& attributes, int inherited) {
  const auto type = attributes.attribute_type();
  return type == optimization_guide::proto::CONTENT_ATTRIBUTE_HEADING ||
                 type == optimization_guide::proto::CONTENT_ATTRIBUTE_PARAGRAPH
             ? static_cast<int>(type)
             : inherited;
}

// Match the existing APC facts; missing geometry must remain unknown.
void AddSelectedControlState(const ContentAttributes& attributes,
                             base::DictValue& item) {
  if (attributes.common_ancestor_dom_node_id() <= 0)
    return;
  if (attributes.has_geometry() &&
      attributes.geometry().has_visible_bounding_box()) {
    const auto& rect = attributes.geometry().visible_bounding_box();
    item.Set("in_viewport", rect.width() > 0 && rect.height() > 0);
  }
  if (item.FindBool("is_sensitive_control").value_or(false))
    return;
  if (attributes.has_form_control_data()) {
    const auto& control = attributes.form_control_data();
    // Mojo's default false on ordinary buttons/text/fieldsets is not a checked
    // state. Native and explicitly represented ARIA checkable controls share
    // the existing checkbox/radio APC types.
    if ((control.form_control_type() ==
             optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX ||
         control.form_control_type() ==
             optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_RADIO) &&
        control.has_is_checked()) {
      item.Set("is_checked", control.is_checked());
    }
  }
  if (attributes.has_interaction_info() &&
      attributes.interaction_info().has_is_disabled()) {
    item.Set("is_disabled", attributes.interaction_info().is_disabled());
  }
}

bool IsVisibleOrUnknown(const ContentAttributes& attributes) {
  if (!attributes.has_geometry() ||
      !attributes.geometry().has_visible_bounding_box()) {
    return true;
  }
  const auto& rect = attributes.geometry().visible_bounding_box();
  return rect.width() > 0 && rect.height() > 0;
}

bool IsKnownVisible(const ContentAttributes& attributes) {
  return attributes.has_geometry() &&
         attributes.geometry().has_visible_bounding_box() &&
         IsVisibleOrUnknown(attributes);
}

// These are APC content offsets and user-scrollable axes, not screen positions.
// Only a retained main-frame node can acquire this optional action metadata.
void AddScrollContainerState(const ContentAttributes& attributes,
                             base::DictValue& item,
                             size_t* used_bytes,
                             bool* truncated) {
  if (attributes.common_ancestor_dom_node_id() <= 0 ||
      attributes.attribute_type() ==
          optimization_guide::proto::CONTENT_ATTRIBUTE_ROOT ||
      attributes.has_form_control_data() || attributes.has_form_data() ||
      item.FindBool("in_viewport") != true ||
      item.FindBool("is_sensitive_control") == true ||
      item.FindBool("is_disabled") == true ||
      !attributes.interaction_info().has_scroller_info())
    return;
  const auto& scroller = attributes.interaction_info().scroller_info();
  if (!scroller.has_visible_area() || !scroller.has_scrolling_bounds())
    return;
  const auto& area = scroller.visible_area();
  const auto& bounds = scroller.scrolling_bounds();
  if (area.width() <= 0 || area.height() <= 0 ||
      bounds.width() < 0 || bounds.height() < 0 ||
      (!(scroller.user_scrollable_horizontal() && bounds.width() > area.width()) &&
       !(scroller.user_scrollable_vertical() && bounds.height() > area.height())))
    return;
  auto value = base::DictValue()
      .Set("x", area.x()).Set("y", area.y())
      .Set("width", area.width()).Set("height", area.height())
      .Set("scrollWidth", bounds.width()).Set("scrollHeight", bounds.height())
      .Set("userScrollableX", scroller.user_scrollable_horizontal())
      .Set("userScrollableY", scroller.user_scrollable_vertical());
  const auto serialized = base::WriteJson(value);
  constexpr size_t kKeyBytes = sizeof(",\"scroll_container\":") - 1;
  if (!serialized || serialized->size() + kKeyBytes >
                         kMaxObservationBytes - *used_bytes) {
    *truncated = true;
    return;
  }
  *used_bytes += serialized->size() + kKeyBytes;
  item.Set("scroll_container", std::move(value));
}

// A horizontal-only container does not prevent a vertical root scroll from
// searching its content. Unknown or separately clipped vertical ranges do.
bool AllowsRootScrollHint(const ContentAttributes& attributes) {
  using namespace optimization_guide::proto;
  const auto position = attributes.geometry().css_position();
  if (position == CSS_POSITION_FIXED || position == CSS_POSITION_STICKY ||
      attributes.is_ad_related()) {
    return false;
  }
  const auto& interaction = attributes.interaction_info();
  if (!interaction.has_scroller_info())
    return true;
  const auto& scroller = interaction.scroller_info();
  return scroller.has_visible_area() && scroller.has_scrolling_bounds() &&
         !scroller.user_scrollable_vertical() && scroller.visible_area().y() == 0 &&
         scroller.visible_area().height() > 0 &&
         scroller.visible_area().height() == scroller.scrolling_bounds().height();
}

const char* OffscreenLinkDirection(const ContentAttributes& root,
                                  const ContentAttributes& anchor) {
  const auto& root_geometry = root.geometry();
  const auto& geometry = anchor.geometry();
  const auto& scroller = root.interaction_info().scroller_info();
  if (!root_geometry.has_visible_bounding_box() ||
      !geometry.has_outer_bounding_box() || IsVisibleOrUnknown(anchor) ||
      !scroller.has_visible_area() || !scroller.has_scrolling_bounds() ||
      !scroller.user_scrollable_vertical()) {
    return nullptr;
  }
  const auto& viewport = root_geometry.visible_bounding_box();
  const auto& bounds = geometry.outer_bounding_box();
  const auto& area = scroller.visible_area();
  if (viewport.width() <= 0 || viewport.height() <= 0 ||
      viewport.is_screenshot_relative() || bounds.is_screenshot_relative() ||
      bounds.width() <= 0 || bounds.height() <= 0 || area.height() <= 0 ||
      area.y() < 0 || bounds.x() >= int64_t{viewport.x()} + viewport.width() ||
      int64_t{bounds.x()} + bounds.width() <= viewport.x()) {
    return nullptr;
  }
  if (bounds.y() >= int64_t{viewport.y()} + viewport.height() &&
      int64_t{area.y()} + area.height() < scroller.scrolling_bounds().height()) {
    return "down";
  }
  if (int64_t{bounds.y()} + bounds.height() <= viewport.y() && area.y() > 0) {
    return "up";
  }
  return nullptr;
}

bool IsTextControl(optimization_guide::proto::FormControlType type) {
  using namespace optimization_guide::proto;
  switch (type) {
    case FORM_CONTROL_TYPE_CONTENT_EDITABLE:
    case FORM_CONTROL_TYPE_INPUT_EMAIL:
    case FORM_CONTROL_TYPE_INPUT_DATE:
    case FORM_CONTROL_TYPE_INPUT_RANGE:
    case FORM_CONTROL_TYPE_INPUT_NUMBER:
    case FORM_CONTROL_TYPE_INPUT_SEARCH:
    case FORM_CONTROL_TYPE_INPUT_TELEPHONE:
    case FORM_CONTROL_TYPE_INPUT_TEXT:
    case FORM_CONTROL_TYPE_INPUT_URL:
    case FORM_CONTROL_TYPE_TEXT_AREA:
      return true;
    default:
      return false;
  }
}

void AddSelectOptions(const optimization_guide::proto::FormControlData& control,
                      base::DictValue& item,
                      size_t* used_bytes) {
  using namespace optimization_guide::proto;
  if (control.form_control_type() != FORM_CONTROL_TYPE_SELECT_ONE &&
      control.form_control_type() != FORM_CONTROL_TYPE_SELECT_MULTIPLE) {
    return;
  }
  base::ListValue options;
  bool incomplete = false;
  // Charge the complete option JSON, not only its strings. Bound the loop even
  // for a select with thousands of short or empty options.
  constexpr size_t kContainerBytes = 48;
  if (kMaxObservationBytes - *used_bytes < kContainerBytes) {
    incomplete = true;
  } else {
    *used_bytes += kContainerBytes;
    for (const auto& option : control.select_options()) {
      if (options.size() >= kMaxObservationSelectOptions) {
        incomplete = true;
        break;
      }
      base::DictValue value;
      if (option.has_value()) {
        auto text = BoundedAgentObservationText(option.value(), kMaxNodeTextBytes);
        if (text != option.value())
          value.Set("value_incomplete", true);
        value.Set("value", std::move(text));
      }
      if (option.has_text()) {
        auto text = BoundedAgentObservationText(option.text(), kMaxNodeTextBytes);
        if (text != option.text())
          value.Set("text_incomplete", true);
        value.Set("text", std::move(text));
      }
      if (option.has_is_selected())
        value.Set("is_selected", option.is_selected());
      if (option.has_is_disabled())
        value.Set("is_disabled", option.is_disabled());
      const auto json = base::WriteJson(value);
      if (!json || json->size() + 1 > kMaxObservationBytes - *used_bytes) {
        incomplete = true;
        break;
      }
      *used_bytes += json->size() + 1;
      options.Append(std::move(value));
    }
  }
  item.Set("select_options", std::move(options));
  item.Set("options_incomplete", incomplete);
}
bool HasIncompleteOptions(const base::ListValue& nodes) {
  return std::ranges::any_of(nodes, [](const base::Value& node) {
    return node.GetDict().FindBool("options_incomplete").value_or(false);
  });
}
std::string SafeObservationUrl(std::string_view value) {
  const GURL url(value);
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    return {};
  }
  GURL::Replacements replacements;
  replacements.ClearUsername();
  replacements.ClearPassword();
  replacements.ClearQuery();
  replacements.ClearRef();
  return url.ReplaceComponents(replacements).spec();
}

void AppendMainFrameNodes(
    const optimization_guide::proto::ContentNode& node,
    bool interactive,
    base::ListValue* nodes,
    size_t* used_bytes,
    bool* truncated,
    std::map<int, GURL>* download_links,
    int text_block_kind = optimization_guide::proto::CONTENT_ATTRIBUTE_ROOT,
    int click_target_node_id = 0,
    bool in_article = false,
    bool append_children = true) {
  if (*used_bytes >= kMaxObservationBytes ||
      nodes->size() >= kMaxObservationNodes) {
    *truncated = true;
    return;
  }

  const auto& attributes = node.content_attributes();
  // 跨框架、隐藏节点及已判定需遮挡的整个子树都不进入模型上下文。
  if (!IsObservable(attributes)) {
    return;
  }
  in_article |=
      std::ranges::find(attributes.annotated_roles(),
                        optimization_guide::proto::ANNOTATED_ROLE_ARTICLE) !=
      attributes.annotated_roles().end();
  if (!interactive) {
    if (attributes.has_form_control_data() || attributes.has_form_data()) {
      return;
    }
    for (auto role : attributes.annotated_roles()) {
      if (role == optimization_guide::proto::ANNOTATED_ROLE_NAV ||
          (!in_article &&
           (role == optimization_guide::proto::ANNOTATED_ROLE_HEADER ||
            role == optimization_guide::proto::ANNOTATED_ROLE_FOOTER)) ||
          role == optimization_guide::proto::ANNOTATED_ROLE_ASIDE ||
          role == optimization_guide::proto::ANNOTATED_ROLE_SEARCH) {
        return;
      }
    }
  }
  if (attributes.has_form_control_data()) {
    const auto& control = attributes.form_control_data();
    if (IsSensitiveControl(attributes)) {
      base::DictValue item;
      if (attributes.common_ancestor_dom_node_id() > 0) {
        item.Set("node_id", attributes.common_ancestor_dom_node_id());
      }
      item.Set("kind", static_cast<int>(attributes.attribute_type()));
      item.Set("form_control_type",
               static_cast<int>(control.form_control_type()));
      item.Set("is_sensitive_control", true);
      nodes->Append(std::move(item));
      return;
    }
  }
  // Preserve real button/link ancestry instead of dispatching a text DOM node
  // to Actor. A nested unrelated form control resets the inherited target.
  click_target_node_id =
      DescendantClickTarget(attributes, click_target_node_id);
  text_block_kind = DescendantTextKind(attributes, text_block_kind);
  if (attributes.redaction_decision() ==
      optimization_guide::proto::REDACTION_DECISION_NO_REDACTION_NECESSARY) {
    base::DictValue item;
    if (attributes.common_ancestor_dom_node_id() > 0) {
      item.Set("node_id", attributes.common_ancestor_dom_node_id());
      if (interactive && click_target_node_id > 0) {
        item.Set("click_target_node_id", click_target_node_id);
      }
    }
    item.Set("kind", static_cast<int>(attributes.attribute_type()));

    const size_t remaining = kMaxObservationBytes - *used_bytes;
    std::string text;
    if (attributes.has_text_data()) {
      text = BoundedAgentObservationText(attributes.text_data().text_content(),
                                         remaining);
    } else if (attributes.has_anchor_data()) {
      const GURL raw(attributes.anchor_data().url());
      const int id = attributes.common_ancestor_dom_node_id();
      if (download_links && id > 0 && raw.SchemeIsHTTPOrHTTPS() &&
          !raw.has_username() && !raw.has_password() &&
          raw.spec().size() <= 4096u) {
        auto [it, inserted] = download_links->emplace(id, raw);
        if (!inserted && it->second != raw) {
          it->second = GURL();
        }
      }
      text = BoundedAgentObservationText(
          SafeObservationUrl(attributes.anchor_data().url()), remaining);
      size_t link_metadata_bytes = 0;
      constexpr size_t kTargetMetadataBytes =
          sizeof(",\"link_target_blank\":true") - 1;
      if (interactive && id > 0 && click_target_node_id == id &&
          attributes.anchor_data().target_blank() &&
          !text.empty() && kTargetMetadataBytes <= remaining - text.size()) {
        item.Set("link_target_blank", true);
        *used_bytes += kTargetMetadataBytes;
        link_metadata_bytes += kTargetMetadataBytes;
      }
      constexpr size_t kUrlCompletenessBytes =
          sizeof(",\"link_url_complete\":true") - 1;
      // Certify only the exact text that will be sent, after redaction and
      // per-node truncation. No raw URL is added to the model observation.
      if (interactive && id > 0 && click_target_node_id == id &&
          raw.is_valid() && raw.SchemeIsHTTPOrHTTPS() && !text.empty() &&
          text == raw.spec() &&
          kUrlCompletenessBytes <= remaining - text.size() - link_metadata_bytes) {
        item.Set("link_url_complete", true);
        *used_bytes += kUrlCompletenessBytes;
      }
    } else if (attributes.has_form_control_data()) {
      text = BoundedAgentObservationText(
          attributes.form_control_data().placeholder(), remaining);
    }
    if (!text.empty()) {
      *used_bytes += text.size();
      item.Set("text", std::move(text));
      if (attributes.has_text_data()) {
        item.Set("text_block_kind", text_block_kind);
        item.Set("text_is_heading",
                 text_block_kind ==
                     optimization_guide::proto::CONTENT_ATTRIBUTE_HEADING);
        // 只保留已授权、已脱敏 APC 的相对字号，不冒充 HTML 标题等级。
        if (attributes.text_data().has_text_style() &&
            attributes.text_data().text_style().has_text_size()) {
          const char* size = nullptr;
          switch (attributes.text_data().text_style().text_size()) {
            case optimization_guide::proto::TEXT_SIZE_XS:
              size = "XS";
              break;
            case optimization_guide::proto::TEXT_SIZE_S:
              size = "S";
              break;
            case optimization_guide::proto::TEXT_SIZE_M_DEFAULT:
              size = "M";
              break;
            case optimization_guide::proto::TEXT_SIZE_L:
              size = "L";
              break;
            case optimization_guide::proto::TEXT_SIZE_XL:
              size = "XL";
              break;
            default:
              break;
          }
          if (size) {
            item.Set("text_size", size);
          }
        }
      }
    }

    std::string label = BoundedAgentObservationText(
        attributes.label(), kMaxObservationBytes - *used_bytes);
    if (!label.empty()) {
      *used_bytes += label.size();
      item.Set("label", std::move(label));
    }
    if (attributes.has_form_control_data()) {
      const auto& form_control = attributes.form_control_data();
      item.Set("form_control_type",
               static_cast<int>(form_control.form_control_type()));
      // APC presence distinguishes a known empty value from an unavailable one.
      // Keep the value on its control, behind the same privacy and byte gates.
      if (interactive && attributes.common_ancestor_dom_node_id() > 0 &&
          IsTextControl(form_control.form_control_type()) &&
          form_control.has_field_value()) {
        std::string value = BoundedAgentObservationText(
            form_control.field_value(), kMaxObservationBytes - *used_bytes);
        *used_bytes += value.size();
        if (value != form_control.field_value()) {
          item.Set("field_value_incomplete", true);
        }
        item.Set("field_value", std::move(value));
      }
      if (interactive && attributes.common_ancestor_dom_node_id() > 0)
        AddSelectOptions(form_control, item, used_bytes);
      if (interactive && attributes.common_ancestor_dom_node_id() > 0 &&
          !IsSensitiveControl(attributes) &&
          form_control.form_control_type() == optimization_guide::proto::
                                                 FORM_CONTROL_TYPE_INPUT_RANGE &&
          form_control.has_range_constraints()) {
        const auto& range = form_control.range_constraints();
        const bool valid_step = range.has_step_any() &&
            (range.step_any() ? !range.has_step()
                              : range.has_step() && std::isfinite(range.step()) &&
                                    range.step() > 0);
        if (range.has_minimum() && range.has_maximum() &&
            range.has_step_base() && std::isfinite(range.minimum()) &&
            std::isfinite(range.maximum()) &&
            std::isfinite(range.step_base()) &&
            range.minimum() <= range.maximum() && valid_step) {
          base::DictValue constraints;
          constraints.Set("min", range.minimum());
          constraints.Set("max", range.maximum());
          constraints.Set("step_base", range.step_base());
          if (range.step_any())
            constraints.Set("step", base::Value());
          else
            constraints.Set("step", range.step());
          const auto serialized = base::WriteJson(constraints);
          if (serialized && serialized->size() <=
                                kMaxObservationBytes - *used_bytes) {
            *used_bytes += serialized->size();
            item.Set("range_constraints", std::move(constraints));
          } else {
            *truncated = true;
          }
        }
      }
    }
    if (item.size() > 1u) {
      nodes->Append(std::move(item));
    }
  }

  if (!append_children)
    return;
  for (const auto& child : node.children_nodes()) {
    AppendMainFrameNodes(child, interactive, nodes, used_bytes, truncated,
                         download_links, text_block_kind, click_target_node_id,
                         in_article);
    if (*truncated) {
      return;
    }
  }
}

}  // namespace
std::string BoundedAgentObservationText(std::string_view text,
                                        size_t remaining) {
  const size_t limit = std::min(remaining, kMaxNodeTextBytes);
  return std::string(base::TruncateUTF8ToByteSize(
      SanitizeModelContextText(base::TruncateUTF8ToByteSize(text, limit)),
      limit));
}
AgentObservationNodes BuildAgentObservationNodes(
    const optimization_guide::proto::ContentNode& root,
    bool interactive,
    bool capture_download_links) {
  AgentObservationNodes result;
  size_t used_bytes = 0;
  AppendMainFrameNodes(
      root, interactive, &result.nodes, &used_bytes, &result.truncated,
      capture_download_links ? &result.download_links : nullptr);
  PruneUnavailableClickTargets(result.nodes);
  result.truncated |= HasIncompleteOptions(result.nodes);
  return result;
}

AgentObservationNodes BuildAgentViewportObservationNodes(
    const optimization_guide::proto::ContentNode& root,
    bool capture_download_links,
    bool capture_offscreen_new_tab_links,
    bool capture_scroll_containers) {
  using optimization_guide::proto::ContentNode;
  constexpr size_t kNoParent = std::numeric_limits<size_t>::max();
  struct Entry {
    raw_ptr<const ContentNode> node;
    size_t parent;
    int inherited_text_kind;
    int inherited_click_target;
    bool keep;
    bool primary;
    bool can_hint;
    size_t next_in_document = kNoParent;
  };
  struct Frame {
    size_t entry;
    size_t depth = 1;
    int next_child = 0;
  };

  AgentObservationNodes result;
  if (!IsObservable(root.content_attributes()))
    return result;
  const bool capture_scroll_hints = capture_offscreen_new_tab_links &&
      root.content_attributes().interaction_info().scroller_info().user_scrollable_vertical();
  std::vector<Entry> entries;
  entries.push_back({&root, kNoParent,
                     optimization_guide::proto::CONTENT_ATTRIBUTE_ROOT, 0,
                     IsVisibleOrUnknown(root.content_attributes()),
                     IsKnownVisible(root.content_attributes()),
                     capture_scroll_hints});
  std::vector<Frame> stack{{0}};
  size_t scanned = 1;
  bool scan_truncated = false;
  // Spend the existing scan budget on the current viewport first. An
  // offscreen parent can still have a visible child (e.g. positioned content),
  // so defer its descendants without dropping them or resetting their depth.
  std::vector<Frame> deferred;
  size_t resume = 0;
  size_t previous = 0;
  while (!stack.empty() || resume < deferred.size()) {
    if (stack.empty()) {
      stack.push_back(deferred[resume++]);
      previous = stack.back().entry;
    }
    auto& frame = stack.back();
    const auto& entry = entries[frame.entry];
    const auto& attributes = entry.node->content_attributes();
    // The same sensitive-control rule also blocks traversal of its descendants.
    if (IsSensitiveControl(attributes) ||
        frame.next_child == entry.node->children_nodes_size()) {
      stack.pop_back();
      continue;
    }
    if (frame.depth >= kMaxViewportObservationDepth) {
      scan_truncated = true;
      stack.pop_back();
      continue;
    }
    if (scanned >= kMaxViewportObservationScanNodes) {
      scan_truncated = true;
      break;
    }
    const auto* child = &entry.node->children_nodes(frame.next_child++);
    ++scanned;
    if (!IsObservable(child->content_attributes()))
      continue;
    const size_t parent = frame.entry;
    const int text_kind =
        DescendantTextKind(attributes, entry.inherited_text_kind);
    const int click_target =
        DescendantClickTarget(attributes, entry.inherited_click_target);
    entries.push_back({child, parent, text_kind, click_target,
                       IsVisibleOrUnknown(child->content_attributes()),
                       IsKnownVisible(child->content_attributes()),
                       entry.can_hint &&
                           AllowsRootScrollHint(child->content_attributes())});
    // Splice delayed branches after their parent, preserving document order
    // for both output and offscreen link text, independent of scan order.
    const size_t index = entries.size() - 1;
    entries[index].next_in_document = entries[previous].next_in_document;
    entries[previous].next_in_document = index;
    previous = index;
    if (!child->children_nodes_size())
      continue;
    const Frame next{index, frame.depth + 1};
    if (entries[index].keep)
      stack.push_back(next);
    else
      deferred.push_back(next);
  }
  // Post-order propagation retains only the ancestors required by a selected
  // descendant. It never selects an offscreen ancestor's other descendants.
  for (size_t i = entries.size(); i > 0; --i) {
    const auto& entry = entries[i - 1];
    if (entry.keep && entry.parent != kNoParent)
      entries[entry.parent].keep = true;
    if (entry.primary && entry.parent != kNoParent)
      entries[entry.parent].primary = true;
  }

  // A visible dialog can be appended after a large visible page. Reserve
  // output priority for its visible branch before ordinary page scaffolding.
  // These bits select existing authorized nodes; they confer no input right.
  std::vector<bool> dialog_branch(entries.size(), false);
  std::vector<bool> dialog_priority(entries.size(), false);
  for (size_t i = 0; i < entries.size(); ++i) {
    const auto& entry = entries[i];
    const auto& a = entry.node->content_attributes();
    const bool dialog = a.attribute_type() ==
                            optimization_guide::proto::CONTENT_ATTRIBUTE_DIALOG_MODAL ||
                        a.attribute_type() ==
                            optimization_guide::proto::CONTENT_ATTRIBUTE_DIALOG_MODELESS;
    dialog_branch[i] = (dialog && entry.primary && !IsSensitiveControl(a)) ||
        (entry.parent != kNoParent && dialog_branch[entry.parent]);
    dialog_priority[i] = entry.keep && entry.primary && dialog_branch[i];
  }
  // Propagate only to required ancestors, never to their other descendants.
  for (size_t i = entries.size(); i > 0; --i)
    if (dialog_priority[i - 1] && entries[i - 1].parent != kNoParent)
      dialog_priority[entries[i - 1].parent] = true;

  size_t used_bytes = 0;
  bool output_truncated = false;
  // Preserve DOM order within each phase: visible dialogs, other known-visible
  // nodes, then the existing unknown-geometry fallback. All caps stay intact.
  for (int phase = 0; phase < 3; ++phase) {
    for (size_t i = 0; i != kNoParent; i = entries[i].next_in_document) {
      const auto& entry = entries[i];
      const int priority = dialog_priority[i] ? 0 : entry.primary ? 1 : 2;
      if (!entry.keep || priority != phase)
        continue;
      const size_t before = result.nodes.size();
      // Single-node mode shares all legacy sanitization and output limits, but
      // never recursively scans or clones a subtree in this new path.
      AppendMainFrameNodes(*entry.node, true, &result.nodes, &used_bytes,
                           &output_truncated,
                           capture_download_links ? &result.download_links
                                                  : nullptr,
                           entry.inherited_text_kind,
                           entry.inherited_click_target, false, false);
      if (result.nodes.size() != before) {
        AddSelectedControlState(entry.node->content_attributes(),
                                result.nodes.back().GetDict());
        if (capture_scroll_containers)
          AddScrollContainerState(entry.node->content_attributes(),
                                  result.nodes.back().GetDict(), &used_bytes,
                                  &output_truncated);
      }
      if (output_truncated)
        break;
    }
    if (output_truncated)
      break;
  }
  result.truncated = scan_truncated || output_truncated ||
                     HasIncompleteOptions(result.nodes);
  PruneUnavailableClickTargets(result.nodes);
  CollectClickRestrictions(root, result);
  if (capture_scroll_hints && !scan_truncated) {
    // Walk the same redaction-filtered, bounded tree. The IDs are only used
    // here to associate text with the anchor and never leave this projection.
    struct Hint {
      const char* direction;
      std::string text;
    };
    constexpr size_t kMaxHints = 6;
    constexpr size_t kMaxHintTextBytes = 192;
    std::map<int, Hint> hints;
    std::vector<int> order;
    std::set<int> known_links;
    const auto inside_horizontal_clips = [&](const Entry& entry) {
      const auto& bounds = entry.node->content_attributes().geometry().outer_bounding_box();
      for (size_t index = entry.parent; index != kNoParent && index != 0;
           index = entries[index].parent) {
        const auto& ancestor = entries[index].node->content_attributes();
        if (!ancestor.interaction_info().has_scroller_info())
          continue;
        const auto& clip = ancestor.geometry().outer_bounding_box();
        if (clip.width() <= 0 || clip.is_screenshot_relative() ||
            bounds.x() < clip.x() || int64_t{bounds.x()} + bounds.width() >
                                        int64_t{clip.x()} + clip.width()) {
          return false;
        }
      }
      return true;
    };
    for (size_t i = 0; i != kNoParent; i = entries[i].next_in_document) {
      const auto& entry = entries[i];
      const auto& a = entry.node->content_attributes();
      if (a.has_anchor_data()) {
        const int id = a.common_ancestor_dom_node_id();
        if (id <= 0)
          continue;
        if (!known_links.insert(id).second) {
          hints.erase(id);
          continue;
        }
        if (entry.can_hint && DescendantClickTarget(a, 0) == id &&
            a.anchor_data().target_blank() &&
            a.has_interaction_info() && a.interaction_info().is_focusable() &&
            a.interaction_info().has_is_disabled() &&
            !a.interaction_info().is_disabled()) {
          const auto* direction = OffscreenLinkDirection(root.content_attributes(), a);
          if (direction && inside_horizontal_clips(entry)) {
            hints.emplace(id, Hint{direction, {}});
            order.push_back(id);
          }
        }
      } else if (entry.can_hint && a.has_text_data()) {
        const auto hint = hints.find(entry.inherited_click_target);
        if (hint == hints.end() || hint->second.text.size() >= kMaxHintTextBytes)
          continue;
        std::string& text = hint->second.text;
        const size_t remaining = kMaxHintTextBytes - text.size();
        const std::string piece = base::CollapseWhitespaceASCII(
            BoundedAgentObservationText(a.text_data().text_content(),
                                        text.empty() ? remaining : remaining - 1),
            false);
        if (!piece.empty()) {
          if (!text.empty())
            text.push_back(' ');
          text.append(piece);
        }
      }
    }
    for (int id : order) {
      const auto hint = hints.find(id);
      if (hint == hints.end() || hint->second.text.empty())
        continue;
      // Several rendered text nodes can form one secret across boundaries.
      const auto text = BoundedAgentObservationText(hint->second.text,
                                                    kMaxHintTextBytes);
      if (text.empty())
        continue;
      result.offscreen_new_tab_links.Append(base::DictValue()
          .Set("direction", hint->second.direction)
          .Set("text", text));
      if (result.offscreen_new_tab_links.size() == kMaxHints)
        break;
    }
  }
  return result;
}
}  // namespace aegis::agent
