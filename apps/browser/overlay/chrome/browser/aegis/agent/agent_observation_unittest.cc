// Copyright 2026 GCSA
#include "chrome/browser/aegis/agent/agent_observation.h"

#include <string>
#include <optional>
#include <limits>

#include "base/json/json_writer.h"
#include "base/strings/string_util.h"
#include "components/optimization_guide/proto/features/common_quality_data.pb.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace aegis::agent {
namespace {
namespace proto = optimization_guide::proto;

proto::ContentNode* AddText(proto::ContentNode* parent,
                            int id,
                            const std::string& text) {
  auto* node = parent->add_children_nodes();
  auto* attributes = node->mutable_content_attributes();
  attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_TEXT);
  attributes->set_common_ancestor_dom_node_id(id);
  attributes->mutable_text_data()->set_text_content(text);
  return node;
}

std::string Serialize(const AgentObservationNodes& observation) {
  return base::WriteJson(observation.nodes).value();
}

proto::ContentNode* AddControl(proto::ContentNode* parent, int id,
                              proto::FormControlType type) {
  auto* node = parent->add_children_nodes();
  auto* a = node->mutable_content_attributes();
  a->set_attribute_type(proto::CONTENT_ATTRIBUTE_FORM_CONTROL);
  a->set_common_ancestor_dom_node_id(id);
  a->mutable_form_control_data()->set_form_control_type(type);
  return node;
}

void SetViewportVisibility(proto::ContentNode* node, bool visible) {
  auto* rect = node->mutable_content_attributes()
                   ->mutable_geometry()
                   ->mutable_visible_bounding_box();
  rect->set_width(visible ? 100 : 0);
  rect->set_height(visible ? 20 : 0);
}

const base::DictValue* FindObservationNode(const AgentObservationNodes& result,
                                         int id) {
  for (const auto& item : result.nodes) {
    if (item.GetDict().FindInt("node_id") == id)
      return &item.GetDict();
  }
  return nullptr;
}

TEST(AgentViewportObservationTest, ScrollContainersAreExplicitTypedMainFrameFacts) {
  proto::ContentNode root;
  root.mutable_content_attributes()->set_attribute_type(proto::CONTENT_ATTRIBUTE_ROOT);
  auto* pane = root.add_children_nodes();
  auto* attributes = pane->mutable_content_attributes();
  attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_CONTAINER);
  attributes->set_common_ancestor_dom_node_id(7);
  SetViewportVisibility(pane, true);
  auto* scroller = attributes->mutable_interaction_info()->mutable_scroller_info();
  scroller->mutable_visible_area()->set_x(-15);  // RTL is not a screen position.
  scroller->mutable_visible_area()->set_y(300);
  scroller->mutable_visible_area()->set_width(400);
  scroller->mutable_visible_area()->set_height(240);
  scroller->mutable_scrolling_bounds()->set_width(900);
  scroller->mutable_scrolling_bounds()->set_height(2200);
  scroller->set_user_scrollable_horizontal(true);
  scroller->set_user_scrollable_vertical(true);
  const auto legacy = BuildAgentViewportObservationNodes(root);
  ASSERT_TRUE(FindObservationNode(legacy, 7));
  EXPECT_FALSE(FindObservationNode(legacy, 7)->Find("scroll_container"));
  const auto current = BuildAgentViewportObservationNodes(root, false, false, true);
  ASSERT_TRUE(FindObservationNode(current, 7));
  const auto* value = FindObservationNode(current, 7)->FindDict("scroll_container");
  ASSERT_TRUE(value);
  EXPECT_EQ(8u, value->size());
  EXPECT_EQ(-15, value->FindInt("x"));
  EXPECT_EQ(300, value->FindInt("y"));
  EXPECT_EQ(2200, value->FindInt("scrollHeight"));
  EXPECT_EQ(true, value->FindBool("userScrollableX"));
  EXPECT_EQ(true, value->FindBool("userScrollableY"));
  EXPECT_FALSE(current.truncated);
}

TEST(AgentViewportObservationTest, ScrollCandidatesExcludeUnavailableAndFormTargets) {
  proto::ContentNode root;
  root.mutable_content_attributes()->set_attribute_type(proto::CONTENT_ATTRIBUTE_ROOT);
  for (int id = 1; id <= 7; ++id) {
    auto* pane = root.add_children_nodes();
    auto* attributes = pane->mutable_content_attributes();
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_CONTAINER);
    attributes->set_common_ancestor_dom_node_id(id);
    if (id != 3) SetViewportVisibility(pane, id != 2);
    auto* scroller = attributes->mutable_interaction_info()->mutable_scroller_info();
    scroller->mutable_visible_area()->set_width(400);
    scroller->mutable_visible_area()->set_height(240);
    scroller->mutable_scrolling_bounds()->set_width(400);
    scroller->mutable_scrolling_bounds()->set_height(2200);
    scroller->set_user_scrollable_vertical(id != 4);
    if (id == 5) attributes->mutable_interaction_info()->set_is_disabled(true);
    if (id == 6) attributes->mutable_form_control_data()->set_form_control_type(
        proto::FORM_CONTROL_TYPE_INPUT_TEXT);
    if (id == 7) attributes->mutable_iframe_data();
  }
  const auto result = BuildAgentViewportObservationNodes(root, false, false, true);
  ASSERT_TRUE(FindObservationNode(result, 1));
  EXPECT_TRUE(FindObservationNode(result, 1)->FindDict("scroll_container"));
  for (int id = 2; id <= 7; ++id) {
    const auto* node = FindObservationNode(result, id);
    EXPECT_TRUE(!node || !node->Find("scroll_container")) << id;
  }
}

TEST(AgentViewportObservationTest, CheckedStateDoesNotInventFalseForOtherControls) {
  proto::ContentNode root;
  root.mutable_content_attributes()->set_attribute_type(proto::CONTENT_ATTRIBUTE_ROOT);
  const proto::FormControlType types[] = {
      proto::FORM_CONTROL_TYPE_BUTTON_BUTTON,
      proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT,
      proto::FORM_CONTROL_TYPE_INPUT_TEXT,
      proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX,
      proto::FORM_CONTROL_TYPE_INPUT_RADIO};
  int id = 1;
  for (auto type : types) {
    auto* control = AddControl(&root, id++, type);
    SetViewportVisibility(control, true);
    control->mutable_content_attributes()->mutable_form_control_data()
        ->set_is_checked(false);
  }
  const auto result = BuildAgentViewportObservationNodes(root);
  for (int non_checkable : {1, 2, 3}) {
    ASSERT_TRUE(FindObservationNode(result, non_checkable));
    EXPECT_FALSE(FindObservationNode(result, non_checkable)->Find("is_checked"));
  }
  for (int checkable : {4, 5}) {
    ASSERT_TRUE(FindObservationNode(result, checkable));
    EXPECT_EQ(FindObservationNode(result, checkable)->FindBool("is_checked"), false);
  }
}

TEST(AgentViewportObservationTest, VisibleButtonAfterOffscreenPrefixGetsBudget) {
  proto::ContentNode root;
  for (int id = 1; id <= 600; ++id)
    SetViewportVisibility(AddText(&root, id, "offscreen-prefix"), false);
  auto* button = AddControl(&root, 700, proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  button->mutable_content_attributes()->set_label("Next page");
  SetViewportVisibility(button, true);
  SetViewportVisibility(AddText(button, 701, "Next page"), true);

  const auto legacy = BuildAgentObservationNodes(root, true);
  EXPECT_EQ(legacy.nodes.size(), 512u);
  EXPECT_TRUE(legacy.truncated);
  EXPECT_FALSE(FindObservationNode(legacy, 700));
  const auto viewport = BuildAgentViewportObservationNodes(root);
  ASSERT_EQ(viewport.nodes.size(), 2u);
  EXPECT_FALSE(viewport.truncated)
      << "offscreen omission is the declared scope";
  const auto* target = FindObservationNode(viewport, 700);
  ASSERT_TRUE(target);
  EXPECT_EQ(target->FindBool("in_viewport"), true);
  const auto* text = FindObservationNode(viewport, 701);
  ASSERT_TRUE(text);
  EXPECT_EQ(text->FindInt("click_target_node_id"), 700);
  EXPECT_EQ(Serialize(viewport).find("offscreen-prefix"), std::string::npos);
}

TEST(AgentViewportObservationTest, VisibleDialogControlsSurviveVisiblePrefix) {
  for (const auto kind : {proto::CONTENT_ATTRIBUTE_DIALOG_MODAL,
                          proto::CONTENT_ATTRIBUTE_DIALOG_MODELESS}) {
    SCOPED_TRACE(static_cast<int>(kind));
    proto::ContentNode root;
    for (int id = 1; id <= 700; ++id)
      SetViewportVisibility(AddText(&root, id, "visible background"), true);
    auto* dialog = root.add_children_nodes();
    dialog->mutable_content_attributes()->set_attribute_type(kind);
    dialog->mutable_content_attributes()->set_common_ancestor_dom_node_id(800);
    SetViewportVisibility(dialog, true);
    SetViewportVisibility(AddText(dialog, 801, "Review this change"), true);
    auto* cancel = AddControl(dialog, 802, proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
    SetViewportVisibility(cancel, true);
    SetViewportVisibility(AddText(cancel, 803, "Cancel fixture"), true);
    auto* confirm = AddControl(dialog, 804, proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
    SetViewportVisibility(confirm, true);
    SetViewportVisibility(AddText(confirm, 805, "Confirm fixture"), true);
    const auto result = BuildAgentViewportObservationNodes(root);
    EXPECT_LE(result.nodes.size(), 512u);
    EXPECT_TRUE(result.truncated);
    EXPECT_TRUE(FindObservationNode(result, 800));
    EXPECT_TRUE(FindObservationNode(result, 802));
    EXPECT_TRUE(FindObservationNode(result, 804));
    const auto* text = FindObservationNode(result, 805);
    ASSERT_TRUE(text);
    EXPECT_EQ(text->FindInt("click_target_node_id"), 804);
  }
}

TEST(AgentViewportObservationTest, DialogPriorityCannotRecoverPrivateOrOffscreenContent) {
  proto::ContentNode root;
  auto* safe = root.add_children_nodes();
  safe->mutable_content_attributes()->set_attribute_type(proto::CONTENT_ATTRIBUTE_DIALOG_MODELESS);
  safe->mutable_content_attributes()->set_common_ancestor_dom_node_id(900);
  SetViewportVisibility(safe, true);
  SetViewportVisibility(AddControl(safe, 901,
      proto::FORM_CONTROL_TYPE_BUTTON_BUTTON), true);
  for (int scenario = 0; scenario < 4; ++scenario) {
    auto* dialog = root.add_children_nodes();
    auto* a = dialog->mutable_content_attributes();
    a->set_attribute_type(proto::CONTENT_ATTRIBUTE_DIALOG_MODELESS);
    a->set_common_ancestor_dom_node_id(800 + scenario * 10);
    SetViewportVisibility(dialog, scenario != 3);
    if (scenario == 0)
      a->add_annotated_roles(proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
    if (scenario == 1)
      a->set_redaction_decision(proto::REDACTION_DECISION_REDACTED_IS_OTP);
    if (scenario == 2)
      a->mutable_form_control_data()->set_form_control_type(
          proto::FORM_CONTROL_TYPE_INPUT_PASSWORD);
    auto* child = AddText(dialog, 801 + scenario * 10, "dialog-private-canary");
    SetViewportVisibility(child, scenario != 3);
  }
  const auto result = BuildAgentViewportObservationNodes(root);
  EXPECT_LE(result.nodes.size(), 512u);
  EXPECT_FALSE(result.truncated);
  EXPECT_TRUE(FindObservationNode(result, 901));
  EXPECT_EQ(Serialize(result).find("dialog-private-canary"), std::string::npos);
  for (int scenario = 0; scenario < 4; ++scenario)
    EXPECT_FALSE(FindObservationNode(result, 801 + scenario * 10));
}

TEST(AgentViewportObservationTest, UnknownPrefixCannotStarveKnownVisibleButton) {
  proto::ContentNode root;
  for (int id = 1; id <= 600; ++id)
    AddText(&root, id, "Unknown geometry");
  auto* button = AddControl(&root, 700, proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  button->mutable_content_attributes()->set_label("Visible last control");
  SetViewportVisibility(button, true);
  const auto result = BuildAgentViewportObservationNodes(root);
  ASSERT_EQ(result.nodes.size(), 512u);
  EXPECT_EQ(result.nodes.front().GetDict().FindInt("node_id"), 700);
  EXPECT_TRUE(result.truncated)
      << "unknown fallback exceeded the output budget";
}

TEST(AgentObservationTest, HtmlLabelTextBindsToItsActualControlAndState) {
  proto::ContentNode root;
  auto* first = AddControl(&root, 20, proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX);
  first->mutable_content_attributes()->mutable_form_control_data()
      ->set_is_checked(true);
  // An explicit label may precede or follow an unrelated control. Never bind
  // by traversal order, text similarity, or the checkbox's current value.
  auto* label = root.add_children_nodes();
  label->mutable_content_attributes()->set_common_ancestor_dom_node_id(30);
  label->mutable_content_attributes()->set_label_for_dom_node_id(40);
  AddText(label, 31, "Default checkbox");
  auto* target = AddControl(&root, 40, proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX);
  target->mutable_content_attributes()->mutable_form_control_data()
      ->set_is_checked(false);
  // A wrapping label supplies the same Blink relationship.
  auto* wrapping = root.add_children_nodes();
  wrapping->mutable_content_attributes()->set_common_ancestor_dom_node_id(50);
  wrapping->mutable_content_attributes()->set_label_for_dom_node_id(51);
  AddControl(wrapping, 51, proto::FORM_CONTROL_TYPE_INPUT_RADIO);
  AddText(wrapping, 52, "Default radio");
  for (const auto& result : {BuildAgentObservationNodes(root, true),
                            BuildAgentViewportObservationNodes(root)}) {
    ASSERT_TRUE(FindObservationNode(result, 30));
    EXPECT_EQ(FindObservationNode(result, 30)->FindInt("click_target_node_id"), 40);
    ASSERT_TRUE(FindObservationNode(result, 31));
    EXPECT_EQ(FindObservationNode(result, 31)->FindInt("click_target_node_id"), 40);
    ASSERT_TRUE(FindObservationNode(result, 52));
    EXPECT_EQ(FindObservationNode(result, 52)->FindInt("click_target_node_id"), 51);
    EXPECT_FALSE(FindObservationNode(result, 51)->Find("click_target_node_id"));
  }
  const auto viewport = BuildAgentViewportObservationNodes(root);
  EXPECT_EQ(FindObservationNode(viewport, 20)->FindBool("is_checked"), true);
  EXPECT_EQ(FindObservationNode(viewport, 40)->FindBool("is_checked"), false);
  for (const auto& value : BuildAgentObservationNodes(root, false).nodes)
    EXPECT_FALSE(value.GetDict().Find("click_target_node_id"));
}

TEST(AgentObservationTest, LabelAliasesCannotRestorePrivateOrOmittedControls) {
  for (bool private_control : {false, true}) {
    proto::ContentNode root;
    auto* label = root.add_children_nodes();
    label->mutable_content_attributes()->set_common_ancestor_dom_node_id(1);
    label->mutable_content_attributes()->set_label_for_dom_node_id(3);
    SetViewportVisibility(label, true);
    SetViewportVisibility(AddText(label, 2, "Visible label"), true);
    auto* control = AddControl(&root, 3,
        private_control ? proto::FORM_CONTROL_TYPE_INPUT_PASSWORD
                        : proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX);
    SetViewportVisibility(control, false);
    const auto result = BuildAgentViewportObservationNodes(root);
    ASSERT_TRUE(FindObservationNode(result, 2));
    EXPECT_FALSE(FindObservationNode(result, 2)->Find("click_target_node_id"));
    EXPECT_FALSE(FindObservationNode(result, 3));
    if (private_control) {
      const auto full = BuildAgentObservationNodes(root, true);
      ASSERT_TRUE(FindObservationNode(full, 3));
      EXPECT_FALSE(FindObservationNode(full, 2)->Find("click_target_node_id"));
    }
  }
}

TEST(AgentViewportObservationTest, RequiredAncestorsDoNotKeepOffscreenSiblings) {
  proto::ContentNode root;
  auto* heading = root.add_children_nodes();
  auto* attributes = heading->mutable_content_attributes();
  attributes->set_common_ancestor_dom_node_id(10);
  attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_HEADING);
  attributes->set_label("Section context");
  SetViewportVisibility(heading, false);
  SetViewportVisibility(AddText(heading, 11, "Visible content"), true);
  SetViewportVisibility(AddText(heading, 12, "offscreen sibling"), false);
  auto* other = root.add_children_nodes();
  SetViewportVisibility(other, false);
  SetViewportVisibility(AddText(other, 13, "offscreen other subtree"), false);

  const auto result = BuildAgentViewportObservationNodes(root);
  ASSERT_EQ(result.nodes.size(), 2u);
  const auto* context = FindObservationNode(result, 10);
  ASSERT_TRUE(context);
  ASSERT_TRUE(context->FindString("label"));
  EXPECT_EQ(context->FindBool("in_viewport"), false);
  EXPECT_EQ(*context->FindString("label"), "Section context");
  const auto* content = FindObservationNode(result, 11);
  ASSERT_TRUE(content);
  EXPECT_EQ(content->FindBool("text_is_heading"), true);
  EXPECT_EQ(content->FindInt("text_block_kind"),
            proto::CONTENT_ATTRIBUTE_HEADING);
  EXPECT_FALSE(FindObservationNode(result, 12));
  EXPECT_FALSE(FindObservationNode(result, 13));
  EXPECT_FALSE(result.truncated);
}

TEST(AgentViewportObservationTest, PrunedLabelTargetRetainsBrowserOnlyClickDenial) {
  for (const auto type : {proto::FORM_CONTROL_TYPE_INPUT_SUBMIT,
                          proto::FORM_CONTROL_TYPE_INPUT_PASSWORD}) {
    proto::ContentNode root;
    auto* label = root.add_children_nodes();
    label->mutable_content_attributes()->set_common_ancestor_dom_node_id(1);
    label->mutable_content_attributes()->set_label_for_dom_node_id(3);
    SetViewportVisibility(label, true);
    SetViewportVisibility(AddText(label, 2, "Neutral caption"), true);
    SetViewportVisibility(AddControl(&root, 3, type), false);
    const auto result = BuildAgentViewportObservationNodes(root);
    ASSERT_TRUE(FindObservationNode(result, 2));
    EXPECT_FALSE(FindObservationNode(result, 2)->Find("click_target_node_id"));
    EXPECT_TRUE(result.text_target_relations_complete);
    ASSERT_TRUE(result.click_restrictions.contains(2));
    EXPECT_EQ(result.click_restrictions.at(2),
        type == proto::FORM_CONTROL_TYPE_INPUT_SUBMIT
            ? ObservedClickRestriction::kSubmitControl
            : ObservedClickRestriction::kSensitiveControl);
    EXPECT_EQ(Serialize(result).find("click_restrictions"), std::string::npos);
  }
}

TEST(AgentViewportObservationTest, LabelCannotActivateControlUnderPrivateAncestor) {
  proto::ContentNode root;
  auto* label = root.add_children_nodes();
  label->mutable_content_attributes()->set_common_ancestor_dom_node_id(1);
  label->mutable_content_attributes()->set_label_for_dom_node_id(4);
  SetViewportVisibility(label, true);
  SetViewportVisibility(AddText(label, 2, "Neutral caption"), true);
  auto* private_container = root.add_children_nodes();
  private_container->mutable_content_attributes()->set_common_ancestor_dom_node_id(3);
  private_container->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
  AddControl(private_container, 4, proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX);
  const auto result = BuildAgentViewportObservationNodes(root);
  ASSERT_TRUE(FindObservationNode(result, 2));
  EXPECT_FALSE(FindObservationNode(result, 2)->Find("click_target_node_id"));
  EXPECT_TRUE(result.text_target_relations_complete);
  ASSERT_TRUE(result.click_restrictions.contains(2));
  EXPECT_EQ(result.click_restrictions.at(2),
            ObservedClickRestriction::kSensitiveControl);
}

TEST(AgentViewportObservationTest, UnknownLabelRelationCannotEnableTextTargets) {
  proto::ContentNode root;
  auto* label = root.add_children_nodes();
  label->mutable_content_attributes()->set_common_ancestor_dom_node_id(1);
  label->mutable_content_attributes()->set_label_for_dom_node_id(99);
  SetViewportVisibility(label, true);
  SetViewportVisibility(AddText(label, 2, "Unknown control"), true);
  const auto result = BuildAgentViewportObservationNodes(root);
  EXPECT_FALSE(result.text_target_relations_complete);
  EXPECT_FALSE(FindObservationNode(result, 2)->Find("click_target_node_id"));
}

TEST(AgentViewportObservationTest, MissingGeometryRemainsUnknownAndIncluded) {
  proto::ContentNode root;
  AddText(&root, 1, "No geometry");
  auto* unknown_box = AddText(&root, 2, "No visible bounding box");
  unknown_box->mutable_content_attributes()->mutable_geometry();
  auto* parent = root.add_children_nodes();
  parent->mutable_content_attributes()->set_common_ancestor_dom_node_id(3);
  SetViewportVisibility(parent, false);
  AddText(parent, 4, "Unknown descendant of offscreen ancestor");
  SetViewportVisibility(AddText(parent, 5, "known offscreen"), false);
  const auto result = BuildAgentViewportObservationNodes(root);
  for (int id : {1, 2, 4}) {
    const auto* node = FindObservationNode(result, id);
    ASSERT_TRUE(node);
    EXPECT_FALSE(node->Find("in_viewport"));
  }
  ASSERT_TRUE(FindObservationNode(result, 3));
  EXPECT_FALSE(FindObservationNode(result, 5));
  EXPECT_FALSE(result.truncated);
}

TEST(AgentViewportObservationTest, ValuesAndControlStatesStayOnSelectedNodes) {
  proto::ContentNode root;
  for (int id : {1, 2, 3}) {
    auto* node = AddControl(&root, id, proto::FORM_CONTROL_TYPE_INPUT_TEXT);
    SetViewportVisibility(node, true);
    if (id != 3)
      node->mutable_content_attributes()->mutable_form_control_data()
          ->set_field_value(id == 1 ? "" : "已有值\nsecond line");
  }
  auto* checkbox = AddControl(&root, 4, proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX);
  SetViewportVisibility(checkbox, true);
  checkbox->mutable_content_attributes()->mutable_form_control_data()
      ->set_is_checked(false);
  for (int id : {5, 6}) {
    auto* node = AddControl(&root, id, proto::FORM_CONTROL_TYPE_INPUT_TEXT);
    SetViewportVisibility(node, true);
    node->mutable_content_attributes()->mutable_interaction_info()
        ->set_is_disabled(id == 5);
  }
  SetViewportVisibility(AddText(&root, 7, "2"), true);
  const auto result = BuildAgentViewportObservationNodes(root);
  for (int id = 1; id <= 7; ++id)
    ASSERT_TRUE(FindObservationNode(result, id));
  ASSERT_TRUE(FindObservationNode(result, 1)->FindString("field_value"));
  ASSERT_TRUE(FindObservationNode(result, 2)->FindString("field_value"));
  EXPECT_EQ(*FindObservationNode(result, 1)->FindString("field_value"), "");
  EXPECT_EQ(*FindObservationNode(result, 2)->FindString("field_value"),
            "已有值\nsecond line");
  EXPECT_FALSE(FindObservationNode(result, 3)->Find("field_value"));
  EXPECT_EQ(FindObservationNode(result, 4)->FindBool("is_checked"), false);
  EXPECT_FALSE(FindObservationNode(result, 4)->Find("field_value"));
  EXPECT_EQ(FindObservationNode(result, 5)->FindBool("is_disabled"), true);
  EXPECT_EQ(FindObservationNode(result, 6)->FindBool("is_disabled"), false);
  EXPECT_FALSE(FindObservationNode(result, 7)->Find("field_value"));
  const auto legacy = BuildAgentObservationNodes(root, true);
  for (int id : {1, 4, 5})
    ASSERT_TRUE(FindObservationNode(legacy, id));
  EXPECT_FALSE(FindObservationNode(legacy, 4)->Find("is_checked"));
  EXPECT_FALSE(FindObservationNode(legacy, 5)->Find("is_disabled"));
  EXPECT_FALSE(FindObservationNode(legacy, 1)->Find("in_viewport"));
}

TEST(AgentViewportObservationTest, RangeConstraintsAreBoundAndValidated) {
  proto::ContentNode root;
  for (int id = 1; id <= 8; ++id) {
    auto* node = AddControl(&root, id, id == 7
        ? proto::FORM_CONTROL_TYPE_INPUT_TEXT
        : proto::FORM_CONTROL_TYPE_INPUT_RANGE);
    SetViewportVisibility(node, true);
    auto* range = node->mutable_content_attributes()
                      ->mutable_form_control_data()->mutable_range_constraints();
    range->set_minimum(-10);
    range->set_maximum(225);
    range->set_step_base(-10);
    range->set_step_any(id == 2);
    if (id != 2)
      range->set_step(0.5);
    if (id == 3)
      range->clear_step_base();
    if (id == 4)
      range->set_maximum(std::numeric_limits<double>::infinity());
    if (id == 5)
      range->set_step(0);
    if (id == 6)
      range->set_minimum(226);
    if (id == 8)
      range->set_step_any(true);  // Conflicting any and concrete step.
  }
  const auto result = BuildAgentViewportObservationNodes(root);
  const auto* constrained = FindObservationNode(result, 1);
  ASSERT_TRUE(constrained);
  const auto* bounds = constrained->FindDict("range_constraints");
  ASSERT_TRUE(bounds);
  EXPECT_EQ(bounds->FindDouble("min"), -10);
  EXPECT_EQ(bounds->FindDouble("max"), 225);
  EXPECT_EQ(bounds->FindDouble("step_base"), -10);
  EXPECT_EQ(bounds->FindDouble("step"), 0.5);
  ASSERT_TRUE(FindObservationNode(result, 2));
  const auto* any = FindObservationNode(result, 2)->FindDict("range_constraints");
  ASSERT_TRUE(any);
  ASSERT_TRUE(any->Find("step"));
  EXPECT_TRUE(any->Find("step")->is_none());
  for (int id = 3; id <= 8; ++id) {
    ASSERT_TRUE(FindObservationNode(result, id));
    EXPECT_FALSE(FindObservationNode(result, id)->Find("range_constraints"));
  }
}

TEST(AgentViewportObservationTest, RangeConstraintsRespectAncestorPrivacyAndReadScope) {
  proto::ContentNode root;
  for (int scenario = 0; scenario < 3; ++scenario) {
    auto* parent = scenario == 2
        ? AddControl(&root, 20 + scenario, proto::FORM_CONTROL_TYPE_INPUT_PASSWORD)
        : root.add_children_nodes();
    auto* a = parent->mutable_content_attributes();
    if (scenario == 0)
      a->set_redaction_decision(proto::REDACTION_DECISION_REDACTED_HAS_BEEN_PASSWORD);
    if (scenario == 1)
      a->add_annotated_roles(proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
    auto* child = AddControl(parent, 30 + scenario,
                             proto::FORM_CONTROL_TYPE_INPUT_RANGE);
    SetViewportVisibility(child, true);
    auto* range = child->mutable_content_attributes()
                      ->mutable_form_control_data()->mutable_range_constraints();
    range->set_minimum(0);
    range->set_maximum(32767);
    range->set_step_base(0);
    range->set_step_any(false);
    range->set_step(1);
  }
  const auto observed = BuildAgentViewportObservationNodes(root);
  EXPECT_EQ(Serialize(observed).find("range_constraints"), std::string::npos);
  const auto read = BuildAgentObservationNodes(root, false);
  EXPECT_EQ(Serialize(read).find("range_constraints"), std::string::npos);
}

TEST(AgentViewportObservationTest, PrivacyAndSensitiveAncestorGatesPrecedeScan) {
  proto::ContentNode root;
  for (int scenario = 0; scenario < 6; ++scenario) {
    auto* parent = root.add_children_nodes();
    auto* a = parent->mutable_content_attributes();
    a->set_common_ancestor_dom_node_id(scenario + 1);
    a->set_label("private-canary-label");
    if (scenario == 0) a->mutable_iframe_data();
    if (scenario == 1)
      a->add_annotated_roles(proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
    if (scenario == 2)
      a->set_redaction_decision(proto::REDACTION_DECISION_REDACTED_IS_OTP);
    if (scenario >= 3) {
      auto* control = a->mutable_form_control_data();
      control->set_form_control_type(scenario == 3
          ? proto::FORM_CONTROL_TYPE_INPUT_PASSWORD
          : proto::FORM_CONTROL_TYPE_INPUT_TEXT);
      control->set_field_value("private-canary-value");
      control->set_placeholder("private-canary-placeholder");
      control->set_is_checked(true);
      a->mutable_interaction_info()->set_is_disabled(true);
      if (scenario > 3)
        control->add_coarse_autofill_field_type(scenario == 4
            ? proto::COARSE_AUTOFILL_FIELD_TYPE_OTP
            : proto::COARSE_AUTOFILL_FIELD_TYPE_CREDIT_CARD);
    }
    SetViewportVisibility(parent, true);
    SetViewportVisibility(AddText(parent, scenario + 20, "private-canary-child"), true);
  }
  SetViewportVisibility(AddText(&root, 99, "Safe body"), true);
  const auto result = BuildAgentViewportObservationNodes(root);
  ASSERT_EQ(result.nodes.size(), 4u);
  EXPECT_EQ(Serialize(result).find("private-canary"), std::string::npos);
  for (int id : {4, 5, 6}) {
    const auto* item = FindObservationNode(result, id);
    ASSERT_TRUE(item);
    EXPECT_EQ(item->FindBool("is_sensitive_control"), true);
    EXPECT_EQ(item->FindBool("in_viewport"), true);
    EXPECT_FALSE(item->Find("is_checked"));
    EXPECT_FALSE(item->Find("is_disabled"));
    EXPECT_FALSE(item->Find("field_value"));
  }
}

TEST(AgentViewportObservationTest, ExistingOutputNodeAndTextBudgetsStillApply) {
  proto::ContentNode root;
  for (int id = 1; id <= 600; ++id)
    SetViewportVisibility(AddText(&root, id, "visible"), true);
  auto result = BuildAgentViewportObservationNodes(root);
  EXPECT_EQ(result.nodes.size(), 512u);
  EXPECT_TRUE(result.truncated);
  root.clear_children_nodes();
  for (int id = 1; id <= 100; ++id) {
    auto* node = AddControl(&root, id, proto::FORM_CONTROL_TYPE_TEXT_AREA);
    SetViewportVisibility(node, true);
    node->mutable_content_attributes()->mutable_form_control_data()
        ->set_field_value("中文" + std::string(3000, 'x'));
  }
  result = BuildAgentViewportObservationNodes(root);
  EXPECT_TRUE(result.truncated);
  EXPECT_LT(result.nodes.size(), 100u);
  size_t bytes = 0;
  for (const auto& item : result.nodes) {
    const auto* value = item.GetDict().FindString("field_value");
    ASSERT_TRUE(value);
    EXPECT_LE(value->size(), 2048u);
    EXPECT_TRUE(base::IsStringUTF8(*value));
    EXPECT_EQ(item.GetDict().FindBool("field_value_incomplete"), true);
    bytes += value->size();
  }
  EXPECT_LE(bytes, 128u * 1024u);
}

TEST(AgentViewportObservationTest, OffscreenBranchDoesNotStarveVisibleSibling) {
  proto::ContentNode root;
  auto* previous = root.add_children_nodes();
  SetViewportVisibility(previous, false);
  for (size_t i = 0; i < kMaxViewportObservationScanNodes; ++i)
    SetViewportVisibility(AddText(previous, static_cast<int>(i + 100), "past"), false);
  SetViewportVisibility(AddText(&root, 42, "now"), true);
  const auto result = BuildAgentViewportObservationNodes(root);
  EXPECT_TRUE(result.truncated);
  EXPECT_TRUE(FindObservationNode(result, 42));
  EXPECT_FALSE(result.text_target_relations_complete);
  EXPECT_EQ(Serialize(result).find("past"), std::string::npos);
}

TEST(AgentViewportObservationTest, DeferredBranchRespectsOrderPrivacyAndVisibleChildren) {
  proto::ContentNode root;
  auto* ancestor = root.add_children_nodes();
  SetViewportVisibility(ancestor, false);
  auto* nested = ancestor->add_children_nodes();
  SetViewportVisibility(nested, false);
  SetViewportVisibility(AddText(nested, 41, "first-visible"), true);
  SetViewportVisibility(AddText(ancestor, 42, "second-visible"), true);
  auto* sensitive = AddControl(ancestor, 43, proto::FORM_CONTROL_TYPE_INPUT_PASSWORD);
  SetViewportVisibility(sensitive, false);
  SetViewportVisibility(AddText(sensitive, 44, "private-descendant"), true);
  SetViewportVisibility(AddText(&root, 45, "third-visible"), true);
  const auto result = BuildAgentViewportObservationNodes(root);
  const auto payload = Serialize(result);
  EXPECT_FALSE(result.truncated);
  EXPECT_NE(payload.find("third-visible"), std::string::npos);
  EXPECT_LT(payload.find("first-visible"), payload.find("second-visible"));
  EXPECT_LT(payload.find("second-visible"), payload.find("third-visible"));
  EXPECT_EQ(payload.find("private-descendant"), std::string::npos);
  EXPECT_FALSE(FindObservationNode(result, 44));
}

TEST(AgentViewportObservationTest, ScanBudgetDoesNotSilentlyClaimCompletion) {
  proto::ContentNode root;
  SetViewportVisibility(AddText(&root, 1, "early visible"), true);
  for (size_t i = 0; i < kMaxViewportObservationScanNodes; ++i)
    SetViewportVisibility(AddText(&root, static_cast<int>(i + 2), "offscreen"), false);
  const int last_id = static_cast<int>(kMaxViewportObservationScanNodes + 100);
  SetViewportVisibility(AddText(&root, last_id, "outside scan budget"), true);
  const auto result = BuildAgentViewportObservationNodes(root);
  ASSERT_EQ(result.nodes.size(), 1u);
  EXPECT_TRUE(FindObservationNode(result, 1));
  EXPECT_FALSE(FindObservationNode(result, last_id));
  EXPECT_TRUE(result.truncated);
}

TEST(AgentViewportObservationTest, DepthBudgetSkipsBranchButKeepsLaterSibling) {
  proto::ContentNode root;
  auto* parent = &root;
  for (size_t i = 0; i < kMaxViewportObservationDepth + 4; ++i) {
    parent = parent->add_children_nodes();
    SetViewportVisibility(parent, false);
  }
  SetViewportVisibility(AddText(parent, 1, "too deep"), true);
  SetViewportVisibility(AddText(&root, 2, "later visible sibling"), true);
  const auto result = BuildAgentViewportObservationNodes(root);
  ASSERT_EQ(result.nodes.size(), 1u);
  EXPECT_FALSE(FindObservationNode(result, 1));
  EXPECT_TRUE(FindObservationNode(result, 2));
  EXPECT_TRUE(result.truncated);
}

TEST(AgentViewportObservationTest, DownloadBindingOnlyUsesSelectedSafeLinks) {
  proto::ContentNode root;
  for (int id : {17, 18}) {
    auto* link = root.add_children_nodes();
    auto* a = link->mutable_content_attributes();
    a->set_common_ancestor_dom_node_id(id);
    a->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
    a->mutable_anchor_data()->set_url("https://fixture.example/file?token=canary#fragment");
    SetViewportVisibility(link, id == 17);
  }
  const auto result = BuildAgentViewportObservationNodes(root, true);
  ASSERT_EQ(result.download_links.size(), 1u);
  EXPECT_TRUE(result.download_links.contains(17));
  EXPECT_FALSE(result.download_links.contains(18));
  EXPECT_EQ(Serialize(result).find("canary"), std::string::npos);
  EXPECT_EQ(Serialize(result).find("fragment"), std::string::npos);
}

TEST(AgentViewportObservationTest, OffscreenNewTabLinksHaveNoActionTarget) {
  proto::ContentNode root;
  auto* root_attributes = root.mutable_content_attributes();
  root_attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_ROOT);
  auto* viewport = root_attributes->mutable_geometry()->mutable_visible_bounding_box();
  viewport->set_width(1036);
  viewport->set_height(840);
  auto* scroller = root_attributes->mutable_interaction_info()->mutable_scroller_info();
  scroller->set_user_scrollable_vertical(true);
  scroller->mutable_visible_area()->set_y(60);
  scroller->mutable_visible_area()->set_height(840);
  scroller->mutable_scrolling_bounds()->set_height(1100);

  const auto add_link = [&](proto::ContentNode* parent, int id, int y,
                            const std::string& label) {
    auto* link = parent->add_children_nodes();
    auto* attributes = link->mutable_content_attributes();
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
    attributes->set_common_ancestor_dom_node_id(id);
    attributes->mutable_anchor_data()->set_url("https://fixture.example/child?key=private");
    attributes->mutable_anchor_data()->set_target_blank(true);
    attributes->mutable_interaction_info()->set_is_focusable(true);
    attributes->mutable_interaction_info()->set_is_disabled(false);
    auto* box = attributes->mutable_geometry()->mutable_outer_bounding_box();
    box->set_x(176);
    box->set_y(y);
    box->set_width(76);
    box->set_height(25);
    SetViewportVisibility(link, false);
    SetViewportVisibility(AddText(link, id + 100, label), false);
    return attributes;
  };
  auto* horizontal_clip = root.add_children_nodes();
  auto* clip = horizontal_clip->mutable_content_attributes();
  clip->mutable_geometry()->mutable_outer_bounding_box()->set_x(160);
  clip->mutable_geometry()->mutable_outer_bounding_box()->set_width(653);
  auto* horizontal_range = clip->mutable_interaction_info()->mutable_scroller_info();
  horizontal_range->mutable_visible_area()->set_width(651);
  horizontal_range->mutable_visible_area()->set_height(194);
  horizontal_range->mutable_scrolling_bounds()->set_width(681);
  horizontal_range->mutable_scrolling_bounds()->set_height(194);
  add_link(horizontal_clip, 11, 923, "Open lower link");
  add_link(horizontal_clip, 20, 923, "Outside horizontal clip")
      ->mutable_geometry()->mutable_outer_bounding_box()->set_x(900);
  add_link(&root, 12, -50, "Open upper link");
  add_link(&root, 13, 923, "Regular link")->mutable_anchor_data()->set_target_blank(false);
  add_link(&root, 14, 923, "Redacted link")->add_annotated_roles(proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
  add_link(&root, 15, 923, "Disabled link")->mutable_interaction_info()->set_is_disabled(true);
  add_link(&root, 16, 923, "Fixed link")->mutable_geometry()->set_css_position(proto::CSS_POSITION_FIXED);
  auto* nested = root.add_children_nodes();
  nested->mutable_content_attributes()->mutable_interaction_info()->mutable_scroller_info();
  add_link(nested, 17, 923, "Nested link");
  add_link(&root, 18, 923, "Duplicate first");
  add_link(nested, 18, 924, "Duplicate second");
  add_link(&root, 19, 150, "Clipped inside viewport");
  add_link(&root, 21, 923, "Unknown interaction")->clear_interaction_info();
  add_link(&root, 22, 923, "Bearer");
  SetViewportVisibility(AddText(root.mutable_children_nodes(root.children_nodes_size() - 1),
                                 123, "splitcanary12345"), false);

  EXPECT_TRUE(BuildAgentViewportObservationNodes(root).offscreen_new_tab_links.empty());
  const auto result = BuildAgentViewportObservationNodes(root, false, true);
  ASSERT_EQ(result.offscreen_new_tab_links.size(), 3u);
  const auto& lower = result.offscreen_new_tab_links[0].GetDict();
  const auto& upper = result.offscreen_new_tab_links[1].GetDict();
  EXPECT_EQ(lower, base::DictValue().Set("text", "Open lower link").Set("direction", "down"));
  EXPECT_EQ(upper, base::DictValue().Set("text", "Open upper link").Set("direction", "up"));
  EXPECT_EQ(base::WriteJson(result.offscreen_new_tab_links)->find("splitcanary12345"),
            std::string::npos);
  for (int id : {11, 12, 111, 112})
    EXPECT_FALSE(FindObservationNode(result, id));

  scroller->set_user_scrollable_vertical(false);
  EXPECT_TRUE(BuildAgentViewportObservationNodes(root, false, true).offscreen_new_tab_links.empty());
}

TEST(AgentObservationTest, ValuesBelongToControlsAndDistinguishEmptyFromUnknown) {
  proto::ContentNode root;
  for (int id : {1, 2, 3}) {
    auto* a = AddControl(&root, id, proto::FORM_CONTROL_TYPE_INPUT_TEXT)
                  ->mutable_content_attributes();
    a->set_label("相似标签");
    if (id != 3)
      a->mutable_form_control_data()->set_field_value(id == 1 ? "" : "已有值");
  }
  AddText(&root, 4, "2");  // An output elsewhere cannot become an input value.
  const auto result = BuildAgentObservationNodes(root, true);
  ASSERT_EQ(result.nodes.size(), 4u);
  ASSERT_TRUE(result.nodes[0].GetDict().FindString("field_value"));
  ASSERT_TRUE(result.nodes[1].GetDict().FindString("field_value"));
  EXPECT_EQ(*result.nodes[0].GetDict().FindString("field_value"), "");
  EXPECT_EQ(*result.nodes[1].GetDict().FindString("field_value"), "已有值");
  EXPECT_EQ(result.nodes[1].GetDict().FindInt("node_id"), 2);
  EXPECT_FALSE(result.nodes[0].GetDict().Find("field_value_incomplete"));
  EXPECT_FALSE(result.nodes[1].GetDict().Find("field_value_incomplete"));
  EXPECT_FALSE(result.nodes[2].GetDict().Find("field_value"));
  EXPECT_FALSE(result.nodes[3].GetDict().Find("field_value"));
  const auto read_only = BuildAgentObservationNodes(root, false);
  ASSERT_EQ(read_only.nodes.size(), 1u);
  EXPECT_EQ(*read_only.nodes[0].GetDict().FindString("text"), "2");
}

TEST(AgentObservationTest, OnlyTextControlsExposePresentValues) {
  proto::ContentNode root;
  for (auto type : {proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE,
                    proto::FORM_CONTROL_TYPE_INPUT_EMAIL,
                    proto::FORM_CONTROL_TYPE_INPUT_NUMBER,
                    proto::FORM_CONTROL_TYPE_INPUT_SEARCH,
                    proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE,
                    proto::FORM_CONTROL_TYPE_INPUT_TEXT,
                    proto::FORM_CONTROL_TYPE_INPUT_URL,
                    proto::FORM_CONTROL_TYPE_TEXT_AREA,
                    proto::FORM_CONTROL_TYPE_INPUT_CHECKBOX,
                    proto::FORM_CONTROL_TYPE_INPUT_RADIO,
                    proto::FORM_CONTROL_TYPE_INPUT_FILE,
                    proto::FORM_CONTROL_TYPE_BUTTON_BUTTON}) {
    auto* control = AddControl(&root, static_cast<int>(type), type)
                        ->mutable_content_attributes()->mutable_form_control_data();
    control->set_field_value("on");
  }
  const auto result = BuildAgentObservationNodes(root, true);
  ASSERT_EQ(result.nodes.size(), 12u);
  for (size_t i = 0; i < result.nodes.size(); ++i)
    EXPECT_EQ(result.nodes[i].GetDict().FindString("field_value") != nullptr,
              i < 8u);
}

TEST(AgentObservationTest, FieldValuesRespectAllAncestorPrivacyGates) {
  proto::ContentNode root;
  for (int scenario = 0; scenario < 6; ++scenario) {
    auto* parent = root.add_children_nodes();
    auto* a = parent->mutable_content_attributes();
    if (scenario == 0) a->mutable_iframe_data();
    if (scenario == 1) a->add_annotated_roles(proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
    if (scenario == 2) a->set_redaction_decision(proto::REDACTION_DECISION_REDACTED_IS_OTP);
    auto* c = AddControl(parent, scenario + 1, scenario == 3
                     ? proto::FORM_CONTROL_TYPE_INPUT_PASSWORD
                     : proto::FORM_CONTROL_TYPE_INPUT_TEXT)
                     ->mutable_content_attributes()->mutable_form_control_data();
    c->set_field_value("value-canary-never-expose");
    if (scenario > 3) c->add_coarse_autofill_field_type(scenario == 4
        ? proto::COARSE_AUTOFILL_FIELD_TYPE_OTP
        : proto::COARSE_AUTOFILL_FIELD_TYPE_CREDIT_CARD);
  }
  const auto result = BuildAgentObservationNodes(root, true);
  EXPECT_EQ(Serialize(result).find("value-canary"), std::string::npos);
  for (const auto& node : result.nodes)
    EXPECT_FALSE(node.GetDict().Find("field_value"));
}

TEST(AgentObservationTest, IncompleteValuesAreExplicitAndShareTextBudget) {
  proto::ContentNode root;
  for (int id = 1; id <= 80; ++id) {
    auto* a = AddControl(&root, id, proto::FORM_CONTROL_TYPE_TEXT_AREA)
                  ->mutable_content_attributes();
    a->mutable_form_control_data()->set_field_value(id == 1
        ? "api_key=fixture-canary-secret123"  // gitleaks:allow -- synthetic redaction canary
        : "中文" + std::string(3000, 'x'));
  }
  const auto result = BuildAgentObservationNodes(root, true);
  EXPECT_TRUE(result.truncated);
  EXPECT_LT(result.nodes.size(), 80u);
  EXPECT_EQ(Serialize(result).find("fixture-canary-secret123"), std::string::npos);
  size_t bytes = 0;
  for (const auto& item : result.nodes) {
    const auto& node = item.GetDict();
    const auto* value = node.FindString("field_value");
    ASSERT_TRUE(value);
    EXPECT_LE(value->size(), 2048u);
    EXPECT_TRUE(base::IsStringUTF8(*value));
    EXPECT_EQ(node.FindBool("field_value_incomplete"), true);
    bytes += value->size();
  }
  EXPECT_LE(bytes, 128u * 1024u);
}

TEST(AgentObservationTest, CompleteDownloadLinksStayOutsideModelObservation) {
  proto::ContentNode root;
  auto* node = root.add_children_nodes();
  auto* attributes = node->mutable_content_attributes();
  attributes->set_common_ancestor_dom_node_id(17);
  attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
  attributes->mutable_anchor_data()->set_url(
      "https://fixture.example/file?token=synthetic#fragment");
  const auto ordinary = BuildAgentObservationNodes(root, true);
  EXPECT_TRUE(ordinary.download_links.empty());
  const auto download = BuildAgentObservationNodes(root, true, true);
  ASSERT_EQ(download.download_links.size(), 1u);
  EXPECT_EQ(download.download_links.at(17).spec(),
            "https://fixture.example/file?token=synthetic#fragment");
  EXPECT_EQ(Serialize(download).find("synthetic"), std::string::npos);
  EXPECT_EQ(Serialize(download).find("fragment"), std::string::npos);
  EXPECT_NE(Serialize(download).find("https://fixture.example/file"),
            std::string::npos);
}

TEST(AgentObservationTest,
     HiddenAndCredentialLinksCannotBecomeDownloadCapabilities) {
  proto::ContentNode root;
  for (int id : {17, 18, 19}) {
    auto* node = root.add_children_nodes();
    auto* a = node->mutable_content_attributes();
    a->set_common_ancestor_dom_node_id(id);
    a->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
    a->mutable_anchor_data()->set_url(
        id == 17   ? "https://fixture.example/file?hidden=1"
        : id == 18 ? "https://user:secret@fixture.example/file"
                   : "file:///private/file");
    if (id == 17) {
      a->add_annotated_roles(proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
    }
  }
  EXPECT_TRUE(
      BuildAgentObservationNodes(root, true, true).download_links.empty());
}

TEST(AgentObservationTest, ReadOnlyKeepsBodyAndTableWithoutNavigationOrForms) {
  proto::ContentNode root;
  root.mutable_content_attributes()->set_attribute_type(
      proto::CONTENT_ATTRIBUTE_ROOT);
  auto* article = root.add_children_nodes();
  article->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_ARTICLE);
  AddText(article, 1, "正文指标42");
  auto* table = article->add_children_nodes();
  table->mutable_content_attributes()->set_attribute_type(
      proto::CONTENT_ATTRIBUTE_TABLE);
  AddText(table, 2, "实验数据：42");
  for (auto role : {proto::ANNOTATED_ROLE_NAV, proto::ANNOTATED_ROLE_HEADER,
                    proto::ANNOTATED_ROLE_FOOTER, proto::ANNOTATED_ROLE_ASIDE,
                    proto::ANNOTATED_ROLE_SEARCH}) {
    auto* extra = root.add_children_nodes();
    extra->mutable_content_attributes()->add_annotated_roles(role);
    AddText(extra, 100 + static_cast<int>(role),
            "无关导航" + std::string(300, 'x'));
  }
  auto* form = root.add_children_nodes();
  form->mutable_content_attributes()->mutable_form_data();
  AddText(form, 90, "表单标签不属于正文");
  const auto read_only = BuildAgentObservationNodes(root, false);
  const auto interactive = BuildAgentObservationNodes(root, true);
  const auto text = Serialize(read_only);
  EXPECT_NE(text.find("正文指标42"), std::string::npos);
  EXPECT_NE(text.find("实验数据：42"), std::string::npos);
  EXPECT_EQ(text.find("无关导航"), std::string::npos);
  EXPECT_EQ(text.find("表单标签"), std::string::npos);
  EXPECT_FALSE(read_only.truncated);
  // 合成同页对照仅验证裁剪实际发生，不代替完整任务集的输入收益指标。
  EXPECT_LT(text.size() * 10, Serialize(interactive).size() * 7);
}

TEST(AgentObservationTest, ButtonTextRetainsItsActualControlTarget) {
  proto::ContentNode root;
  for (int id : {15, 25}) {
    auto* button = root.add_children_nodes();
    auto* attributes = button->mutable_content_attributes();
    attributes->set_common_ancestor_dom_node_id(id);
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_FORM_CONTROL);
    attributes->mutable_form_control_data()->set_form_control_type(
        proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
    auto* nested = button->add_children_nodes();
    AddText(nested, id + 1, "执行操作");
    auto* hidden = AddText(button, id + 2, "秘密不能成为按钮标签");
    hidden->mutable_content_attributes()->add_annotated_roles(
        proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
  }
  AddText(&root, 99, "执行操作");
  const auto result = BuildAgentObservationNodes(root, true);
  int verified = 0;
  for (const auto& item : result.nodes) {
    const auto& node = item.GetDict();
    const auto id = node.FindInt("node_id");
    if (!id) {
      continue;
    }
    if (*id == 99) {
      EXPECT_FALSE(node.Find("click_target_node_id"));
    } else {
      EXPECT_EQ(node.FindInt("click_target_node_id"), *id < 20 ? 15 : 25);
      ++verified;
    }
  }
  EXPECT_EQ(verified, 4);
  EXPECT_EQ(Serialize(result).find("秘密"), std::string::npos);
  const auto read_only = BuildAgentObservationNodes(root, false);
  ASSERT_EQ(read_only.nodes.size(), 1u);
  EXPECT_EQ(read_only.nodes[0].GetDict().FindInt("node_id"), 99);
}

TEST(AgentObservationTest, LinkTextRetainsActualTargetWithoutTextMatching) {
  proto::ContentNode root;
  for (int id : {20, 40}) {
    auto* link = root.add_children_nodes();
    auto* attributes = link->mutable_content_attributes();
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
    attributes->set_common_ancestor_dom_node_id(id);
    attributes->mutable_anchor_data()->set_url(
        "https://fixture.example/travel?private=canary#fragment");
    SetViewportVisibility(link, true);
    auto* wrapper = link->add_children_nodes();
    SetViewportVisibility(AddText(wrapper, id + 1, "Travel"), true);
    auto* hidden = AddText(link, id + 2, "hidden-link-label");
    hidden->mutable_content_attributes()->add_annotated_roles(
        proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
    // A separate nested control must not inherit the enclosing link target.
    auto* input = AddControl(link, id + 3,
                             proto::FORM_CONTROL_TYPE_INPUT_TEXT);
    SetViewportVisibility(AddText(input, id + 4, "Travel"), true);
  }
  SetViewportVisibility(AddText(&root, 99, "Travel"), true);
  for (const auto& result : {BuildAgentObservationNodes(root, true),
                              BuildAgentViewportObservationNodes(root)}) {
    for (int id : {20, 40}) {
      const auto* text = FindObservationNode(result, id + 1);
      ASSERT_TRUE(text);
      EXPECT_EQ(text->FindInt("click_target_node_id"), id);
      const auto* input_text = FindObservationNode(result, id + 4);
      ASSERT_TRUE(input_text);
      EXPECT_FALSE(input_text->Find("click_target_node_id"));
      EXPECT_FALSE(FindObservationNode(result, id + 2));
    }
    const auto* unrelated = FindObservationNode(result, 99);
    ASSERT_TRUE(unrelated);
    EXPECT_FALSE(unrelated->Find("click_target_node_id"));
    EXPECT_EQ(Serialize(result).find("canary"), std::string::npos);
  }
  const auto read_only = BuildAgentObservationNodes(root, false);
  for (const auto& node : read_only.nodes)
    EXPECT_FALSE(node.GetDict().Find("click_target_node_id"));
}

TEST(AgentObservationTest, InvalidOrExternalProtocolLinkDoesNotBindText) {
  proto::ContentNode root;
  int id = 100;
  for (const auto* url : {"javascript:void(0)", "mailto:test@example.invalid",
                           "https://user:private@fixture.example/path"}) {
    auto* link = root.add_children_nodes();
    auto* attributes = link->mutable_content_attributes();
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
    attributes->set_common_ancestor_dom_node_id(id);
    attributes->mutable_anchor_data()->set_url(url);
    AddText(link, id + 1, "same label");
    id += 2;
  }
  for (const auto& result : {BuildAgentObservationNodes(root, true),
                              BuildAgentViewportObservationNodes(root)}) {
    for (int text_id : {101, 103, 105}) {
      const auto* text = FindObservationNode(result, text_id);
      ASSERT_TRUE(text);
      EXPECT_FALSE(text->Find("click_target_node_id"));
    }
  }
}

TEST(AgentObservationTest, PreservesArticleMetadataWithoutSiteChromeOrSecrets) {
  proto::ContentNode root;
  auto* site = root.add_children_nodes();
  site->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_HEADER);
  AddText(site, 1, "站点菜单");
  auto* article = root.add_children_nodes();
  article->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_ARTICLE);
  auto* header = article->add_children_nodes();
  header->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_HEADER);
  AddText(header, 2, "作者：测试作者；日期：2026-09-16");
  AddText(article, 3, "指标42");
  auto* footer = article->add_children_nodes();
  footer->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_FOOTER);
  AddText(footer, 4, "方法注脚：三次测量取中位数");
  auto* form = footer->add_children_nodes();
  form->mutable_content_attributes()
      ->mutable_form_control_data()
      ->set_form_control_type(proto::FORM_CONTROL_TYPE_INPUT_PASSWORD);
  AddText(form, 5, "合成密码不能保留");
  auto* aside = article->add_children_nodes();
  aside->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_ASIDE);
  AddText(aside, 6, "推广旁注");
  const auto text = Serialize(BuildAgentObservationNodes(root, false));
  EXPECT_NE(text.find("测试作者"), std::string::npos);
  EXPECT_NE(text.find("2026-09-16"), std::string::npos);
  EXPECT_NE(text.find("三次测量取中位数"), std::string::npos);
  EXPECT_NE(text.find("指标42"), std::string::npos);
  EXPECT_EQ(text.find("站点菜单"), std::string::npos);
  EXPECT_EQ(text.find("合成密码"), std::string::npos);
  EXPECT_EQ(text.find("推广旁注"), std::string::npos);
}

TEST(AgentObservationTest, KeepsTextWhenThePageHasNoMainRole) {
  proto::ContentNode root;
  AddText(&root, 1, "没有main角色的普通正文");
  auto result = BuildAgentObservationNodes(root, false);
  ASSERT_EQ(result.nodes.size(), 1u);
  EXPECT_EQ(*result.nodes[0].GetDict().FindString("text"),
            "没有main角色的普通正文");
}

TEST(AgentObservationTest, SensitiveControlsRetainOnlyBlockingMetadata) {
  for (int scenario = 0; scenario < 3; ++scenario) {
    SCOPED_TRACE(scenario);
    proto::ContentNode root;
    auto* node = root.add_children_nodes();
    auto* attributes = node->mutable_content_attributes();
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_FORM_CONTROL);
    attributes->set_common_ancestor_dom_node_id(7);
    attributes->set_label("秘密标签canary-label");
    auto* control = attributes->mutable_form_control_data();
    control->set_placeholder("秘密占位canary-placeholder");
    control->set_form_control_type(scenario == 0
                                       ? proto::FORM_CONTROL_TYPE_INPUT_PASSWORD
                                       : proto::FORM_CONTROL_TYPE_INPUT_TEXT);
    if (scenario > 0) {
      control->add_coarse_autofill_field_type(
          scenario == 1 ? proto::COARSE_AUTOFILL_FIELD_TYPE_OTP
                        : proto::COARSE_AUTOFILL_FIELD_TYPE_CREDIT_CARD);
    }
    AddText(node, 8, "子树秘密canary-child");
    auto interactive = BuildAgentObservationNodes(root, true);
    ASSERT_EQ(interactive.nodes.size(), 1u);
    const auto& metadata = interactive.nodes[0].GetDict();
    EXPECT_EQ(metadata.FindInt("node_id"), 7);
    EXPECT_EQ(metadata.FindBool("is_sensitive_control"), true);
    EXPECT_FALSE(metadata.Find("text"));
    EXPECT_FALSE(metadata.Find("label"));
    EXPECT_EQ(Serialize(interactive).find("canary"), std::string::npos);
    EXPECT_TRUE(BuildAgentObservationNodes(root, false).nodes.empty());
  }
}

TEST(AgentObservationTest, OmitsFramesHiddenAndRedactedSubtrees) {
  proto::ContentNode root;
  auto* frame = root.add_children_nodes();
  frame->mutable_content_attributes()->mutable_iframe_data();
  AddText(frame, 1, "其他框架秘密");
  auto* hidden = root.add_children_nodes();
  hidden->mutable_content_attributes()->add_annotated_roles(
      proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
  AddText(hidden, 2, "隐藏秘密");
  auto* redacted = root.add_children_nodes();
  redacted->mutable_content_attributes()->set_redaction_decision(
      proto::REDACTION_DECISION_REDACTED_IS_OTP);
  AddText(redacted, 3, "遮挡子树秘密");
  AddText(&root, 4, "可见正文");
  for (bool interactive : {false, true}) {
    auto result = BuildAgentObservationNodes(root, interactive);
    ASSERT_EQ(result.nodes.size(), 1u);
    EXPECT_EQ(Serialize(result).find("秘密"), std::string::npos);
    EXPECT_NE(Serialize(result).find("可见正文"), std::string::npos);
  }
}

TEST(AgentObservationTest, ReusesSecretRedactionAndPreservesByteLimits) {
  const std::string secret = "api_key=fixture-canary-secret123";
  auto text = BoundedAgentObservationText(secret, 2048);
  EXPECT_EQ(text.find("fixture-canary-secret123"), std::string::npos);
  EXPECT_NE(text.find("[REDACTED]"), std::string::npos);
  proto::ContentNode root;
  auto* node = AddText(&root, 1, secret);
  node->mutable_content_attributes()->set_label(secret);
  EXPECT_EQ(Serialize(BuildAgentObservationNodes(root, true))
                .find("fixture-canary-secret123"),
            std::string::npos);
  for (size_t remaining : {0u, 1u, 5u, 9u, 2048u}) {
    auto bounded = BoundedAgentObservationText(
        "中文内容" + std::string(3000, 'x'), remaining);
    EXPECT_LE(bounded.size(), remaining);
    EXPECT_TRUE(base::IsStringUTF8(bounded));
  }
}

TEST(AgentObservationTest, StopsAtNodeAndTextBudgets) {
  proto::ContentNode root;
  for (int i = 1; i <= 600; ++i)
    AddText(&root, i, "正文");
  auto result = BuildAgentObservationNodes(root, false);
  EXPECT_EQ(result.nodes.size(), 512u);
  EXPECT_TRUE(result.truncated);
  root.clear_children_nodes();
  for (int i = 1; i <= 100; ++i)
    AddText(&root, i, std::string(3000, 'x'));
  result = BuildAgentObservationNodes(root, false);
  EXPECT_TRUE(result.truncated);
  size_t bytes = 0;
  for (const auto& node : result.nodes) {
    const auto* text = node.GetDict().FindString("text");
    ASSERT_TRUE(text);
    EXPECT_LE(text->size(), 2048u);
    bytes += text->size();
  }
  EXPECT_LE(bytes, 128u * 1024u);
}

TEST(AgentViewportObservationTest, SelectOptionsKeepPresenceOnTheirOwnControl) {
  proto::ContentNode root;
  auto* one = AddControl(&root, 7, proto::FORM_CONTROL_TYPE_SELECT_ONE);
  auto* control = one->mutable_content_attributes()->mutable_form_control_data();
  auto* empty = control->add_select_options();
  empty->set_value("");
  empty->set_text("Empty option");
  empty->set_is_selected(false);
  empty->set_is_disabled(false);
  auto* unknown = control->add_select_options();
  unknown->set_text("Unknown value");
  auto* other = AddControl(&root, 8, proto::FORM_CONTROL_TYPE_SELECT_ONE)
                    ->mutable_content_attributes()->mutable_form_control_data()
                    ->add_select_options();
  other->set_value("different");
  other->set_is_selected(true);
  other->set_is_disabled(true);
  const auto result = BuildAgentViewportObservationNodes(root);
  const auto* first = FindObservationNode(result, 7);
  const auto* second = FindObservationNode(result, 8);
  ASSERT_TRUE(first);
  ASSERT_TRUE(second);
  ASSERT_TRUE(first->FindList("select_options"));
  const auto& options = *first->FindList("select_options");
  ASSERT_EQ(options.size(), 2u);
  EXPECT_EQ(*options[0].GetDict().FindString("value"), "");
  EXPECT_EQ(options[0].GetDict().FindBool("is_selected"), false);
  EXPECT_EQ(options[0].GetDict().FindBool("is_disabled"), false);
  EXPECT_FALSE(options[1].GetDict().FindString("value"));
  EXPECT_FALSE(options[1].GetDict().FindBool("is_disabled").has_value());
  EXPECT_EQ(first->FindBool("options_incomplete"), false);
  EXPECT_EQ(*second->FindList("select_options")->front().GetDict()
                 .FindString("value"), "different");
  EXPECT_FALSE(FindObservationNode(BuildAgentObservationNodes(root, false), 7));
}

TEST(AgentViewportObservationTest, SelectOptionsAreBoundedAndAlteredValuesMarked) {
  proto::ContentNode root;
  auto* control = AddControl(&root, 7, proto::FORM_CONTROL_TYPE_SELECT_ONE)
                      ->mutable_content_attributes()->mutable_form_control_data();
  auto* option = control->add_select_options();
  option->set_value("api_key=fixture-select-secret123");
  const auto redacted = BuildAgentViewportObservationNodes(root);
  const auto* redacted_node = FindObservationNode(redacted, 7);
  ASSERT_TRUE(redacted_node);
  EXPECT_EQ(redacted_node->FindList("select_options")->front().GetDict()
                .FindBool("value_incomplete"), true);
  EXPECT_EQ(Serialize(redacted).find("fixture-select-secret123"), std::string::npos);
  option->set_value(std::string(3000, 'v'));
  option->set_text(std::string(3000, 't'));
  const auto changed = BuildAgentViewportObservationNodes(root);
  const auto* node = FindObservationNode(changed, 7);
  ASSERT_TRUE(node);
  const auto& altered = node->FindList("select_options")->front().GetDict();
  EXPECT_EQ(altered.FindString("value")->size(), 2048u);
  EXPECT_EQ(altered.FindBool("value_incomplete"), true);
  EXPECT_EQ(altered.FindBool("text_incomplete"), true);
  for (size_t i = 1; i <= kMaxObservationSelectOptions; ++i)
    control->add_select_options()->set_value(std::to_string(i));
  const auto capped = BuildAgentViewportObservationNodes(root);
  node = FindObservationNode(capped, 7);
  ASSERT_TRUE(node);
  EXPECT_EQ(node->FindList("select_options")->size(),
            kMaxObservationSelectOptions);
  EXPECT_EQ(node->FindBool("options_incomplete"), true);
  EXPECT_TRUE(capped.truncated);

  control->clear_select_options();
  for (size_t i = 0; i < kMaxObservationSelectOptions; ++i) {
    auto* large = control->add_select_options();
    large->set_value(std::string(2048, 'v'));
    large->set_text(std::string(2048, 't'));
  }
  const auto bytes = BuildAgentViewportObservationNodes(root);
  EXPECT_TRUE(bytes.truncated);
  node = FindObservationNode(bytes, 7);
  ASSERT_TRUE(node);
  EXPECT_LT(node->FindList("select_options")->size(),
            kMaxObservationSelectOptions);
  EXPECT_EQ(node->FindBool("options_incomplete"), true);
  EXPECT_LT(Serialize(bytes).size(), 150000u);
}

TEST(AgentViewportObservationTest, SelectValuesStayBehindAncestorAndSensitiveGates) {
  for (int scenario = 0; scenario < 4; ++scenario) {
    SCOPED_TRACE(scenario);
    proto::ContentNode root;
    auto* parent = root.add_children_nodes();
    auto* control = AddControl(parent, 7, proto::FORM_CONTROL_TYPE_SELECT_ONE)
                        ->mutable_content_attributes()->mutable_form_control_data();
    auto* option = control->add_select_options();
    option->set_value("select-secret-canary");
    option->set_text("private option");
    if (scenario == 0)
      parent->mutable_content_attributes()->set_redaction_decision(
          proto::REDACTION_DECISION_REDACTED_HAS_BEEN_PASSWORD);
    else if (scenario == 1)
      parent->mutable_content_attributes()->add_annotated_roles(
          proto::ANNOTATED_ROLE_CONTENT_HIDDEN);
    else
      control->add_coarse_autofill_field_type(scenario == 2
          ? proto::COARSE_AUTOFILL_FIELD_TYPE_OTP
          : proto::COARSE_AUTOFILL_FIELD_TYPE_CREDIT_CARD);
    const auto serialized = Serialize(BuildAgentViewportObservationNodes(root));
    EXPECT_EQ(serialized.find("select-secret-canary"), std::string::npos);
    EXPECT_EQ(serialized.find("select_options"), std::string::npos);
    EXPECT_EQ(Serialize(BuildAgentObservationNodes(root, false))
                  .find("select-secret-canary"), std::string::npos);
  }
}

TEST(AgentViewportObservationTest, LocalOptionCapDoesNotHideLaterControls) {
  proto::ContentNode root;
  auto* select = AddControl(&root, 7, proto::FORM_CONTROL_TYPE_SELECT_ONE);
  SetViewportVisibility(select, true);
  auto* control = select->mutable_content_attributes()->mutable_form_control_data();
  for (size_t i = 0; i <= kMaxObservationSelectOptions; ++i)
    control->add_select_options()->set_value(std::to_string(i));
  auto* field = AddControl(&root, 8, proto::FORM_CONTROL_TYPE_INPUT_TEXT);
  field->mutable_content_attributes()->mutable_form_control_data()
      ->set_field_value("following field");
  SetViewportVisibility(field, true);
  auto* save = AddControl(&root, 9, proto::FORM_CONTROL_TYPE_BUTTON_BUTTON);
  save->mutable_content_attributes()->set_label("Save after select");
  SetViewportVisibility(save, true);
  for (bool viewport : {false, true}) {
    SCOPED_TRACE(viewport);
    const auto result = viewport ? BuildAgentViewportObservationNodes(root)
                                : BuildAgentObservationNodes(root, true);
    EXPECT_TRUE(result.truncated) << "aggregate partial, not global stop";
    const auto* choice = FindObservationNode(result, 7);
    ASSERT_TRUE(choice);
    EXPECT_EQ(choice->FindBool("options_incomplete"), true);
    ASSERT_TRUE(FindObservationNode(result, 8));
    EXPECT_EQ(*FindObservationNode(result, 8)->FindString("field_value"),
              "following field");
    ASSERT_TRUE(FindObservationNode(result, 9));
    EXPECT_EQ(*FindObservationNode(result, 9)->FindString("label"),
              "Save after select");
    EXPECT_EQ(result.nodes.size(), 3u);
  }
}

TEST(AgentViewportObservationTest, FormOwnerPreservesUnknownFalseAndTrue) {
  for (int state : {-1, 0, 1}) {
    proto::ContentNode root;
    auto* control = AddControl(&root, 7, proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT)
        ->mutable_content_attributes()->mutable_form_control_data();
    if (state >= 0) control->set_has_form_owner(state == 1);
    const auto result = BuildAgentViewportObservationNodes(root);
    const auto* node = FindObservationNode(result, 7);
    ASSERT_TRUE(node);
    EXPECT_EQ(node->FindBool("has_form_owner"), state < 0
        ? std::optional<bool>() : std::optional<bool>(state == 1));
    EXPECT_EQ(result.click_restrictions.contains(7), state != 0);
  }
}

TEST(AgentViewportObservationTest, IncompleteOrConflictingOwnerNeverPublishesFalse) {
  for (int scenario : {0, 1, 2}) {
    proto::ContentNode root;
    auto* control = AddControl(&root, 7, proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT)
        ->mutable_content_attributes()->mutable_form_control_data();
    control->set_has_form_owner(false);
    if (scenario < 2) {
      auto* duplicate = AddControl(&root, 7, proto::FORM_CONTROL_TYPE_BUTTON_SUBMIT)
          ->mutable_content_attributes()->mutable_form_control_data();
      if (scenario == 0) duplicate->set_has_form_owner(true);
    } else {
      AddText(&root, 9, "Unresolved label")->mutable_content_attributes()
          ->set_label_for_dom_node_id(999);
    }
    const auto result = BuildAgentViewportObservationNodes(root);
    EXPECT_FALSE(result.text_target_relations_complete);
    for (const auto& item : result.nodes)
      EXPECT_FALSE(item.GetDict().Find("has_form_owner"));
  }
}

TEST(AgentViewportObservationTest, NativeDateAndRangeExposeOnlyTheirActualValues) {
  for (const auto type : {proto::FORM_CONTROL_TYPE_INPUT_DATE,
                          proto::FORM_CONTROL_TYPE_INPUT_RANGE}) {
    proto::ContentNode root;
    auto* control = AddControl(&root, 7, type)
        ->mutable_content_attributes()->mutable_form_control_data();
    control->set_field_value(type == proto::FORM_CONTROL_TYPE_INPUT_DATE
        ? "2024-02-29" : "37.5");
    const auto result = BuildAgentViewportObservationNodes(root);
    const auto* node = FindObservationNode(result, 7);
    ASSERT_TRUE(node);
    ASSERT_TRUE(node->FindString("field_value"));
    EXPECT_EQ(*node->FindString("field_value"), control->field_value());
    control->add_coarse_autofill_field_type(proto::COARSE_AUTOFILL_FIELD_TYPE_OTP);
    EXPECT_EQ(Serialize(BuildAgentViewportObservationNodes(root)).find(control->field_value()),
              std::string::npos);
  }
}



TEST(AgentObservationTest, LinkUrlCompletenessCertifiesOnlyUnchangedOutput) {
  proto::ContentNode root;
  const auto add_link = [&](int id, const std::string& url) {
    auto* link = root.add_children_nodes();
    auto* attributes = link->mutable_content_attributes();
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
    attributes->set_common_ancestor_dom_node_id(id);
    attributes->mutable_anchor_data()->set_url(url);
    attributes->mutable_anchor_data()->set_target_blank(true);
    SetViewportVisibility(link, true);
  };
  add_link(20, "https://fixture.example/reading");
  add_link(21, "https://fixture.example/reading?token=secret_canary");
  add_link(22, "https://fixture.example/reading#fragment_canary");
  add_link(23, "https://user:password_canary@fixture.example/reading");
  add_link(24, "https://fixture.example/" + std::string(3000, 'x'));
  add_link(25, "https://fixture.example/person@example.com");
  for (const auto& result : {BuildAgentObservationNodes(root, true),
                             BuildAgentViewportObservationNodes(root)}) {
    const auto* complete = FindObservationNode(result, 20);
    ASSERT_TRUE(complete);
    EXPECT_EQ(complete->FindBool("link_url_complete"), true);
    EXPECT_EQ(*complete->FindString("text"), "https://fixture.example/reading");
    for (int id : {21, 22, 23, 24, 25}) {
      const auto* altered = FindObservationNode(result, id);
      ASSERT_TRUE(altered);
      EXPECT_NE(altered->FindBool("link_url_complete"), true);
    }
    const auto wire = Serialize(result);
    EXPECT_EQ(wire.find("secret_canary"), std::string::npos);
    EXPECT_EQ(wire.find("fragment_canary"), std::string::npos);
    EXPECT_EQ(wire.find("password_canary"), std::string::npos);
    EXPECT_EQ(wire.find("person@example.com"), std::string::npos);
  }
}

TEST(AgentViewportObservationTest, LinkUrlCompletenessSharesExistingTextBudget) {
  proto::ContentNode root;
  for (int id = 1; id <= 100; ++id) {
    auto* link = root.add_children_nodes();
    auto* attributes = link->mutable_content_attributes();
    attributes->set_attribute_type(proto::CONTENT_ATTRIBUTE_ANCHOR);
    attributes->set_common_ancestor_dom_node_id(id);
    attributes->mutable_anchor_data()->set_url(
        "https://fixture.example/" + std::string(1800, 'x') + std::to_string(id));
    attributes->mutable_anchor_data()->set_target_blank(true);
    SetViewportVisibility(link, true);
  }
  const auto result = BuildAgentViewportObservationNodes(root);
  EXPECT_TRUE(result.truncated);
  size_t bytes = 0;
  size_t certified = 0;
  for (const auto& item : result.nodes) {
    const auto& node = item.GetDict();
    const auto* text = node.FindString("text");
    ASSERT_TRUE(text);
    bytes += text->size();
    if (node.FindBool("link_target_blank") == true)
      bytes += sizeof(",\"link_target_blank\":true") - 1;
    if (node.FindBool("link_url_complete") == true) {
      bytes += sizeof(",\"link_url_complete\":true") - 1;
      ++certified;
      const auto id = node.FindInt("node_id");
      ASSERT_TRUE(id);
      EXPECT_EQ(*text, "https://fixture.example/" + std::string(1800, 'x') +
                           std::to_string(*id));
    }
  }
  EXPECT_GT(certified, 0u);
  EXPECT_LE(bytes, 128u * 1024u);
}

}  // namespace
}  // namespace aegis::agent
