// Copyright 2026 GCSA
// Read-only native submission preview and content binding.
#ifndef CHROME_RENDERER_ACTOR_AEGIS_SUBMISSION_PREVIEW_H_
#define CHROME_RENDERER_ACTOR_AEGIS_SUBMISSION_PREVIEW_H_

#include <set>
#include <optional>
#include <string>
#include <vector>

#include "base/json/json_writer.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/string_split.h"
#include "base/values.h"
#include "chrome/common/actor.mojom.h"
#include "crypto/hash.h"
#include "third_party/blink/public/mojom/forms/form_control_type.mojom-shared.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_element.h"
#include "third_party/blink/public/web/web_element_collection.h"
#include "third_party/blink/public/web/web_form_control_element.h"
#include "third_party/blink/public/web/web_form_element.h"
#include "third_party/blink/public/web/web_input_element.h"
#include "third_party/blink/public/web/web_label_element.h"
#include "third_party/blink/public/web/web_node.h"
#include "third_party/blink/public/web/web_option_element.h"
#include "third_party/blink/public/web/web_select_element.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace actor {
namespace aegis_submission {
inline std::string Attribute(const blink::WebElement& element,
                             const char* name) {
  return element.GetAttribute(blink::WebString::FromUtf8(name)).Utf8();
}

struct NameFacts {
  base::DictValue state;
  std::vector<std::string> policy;
  std::string display;
};

// Read the same direct ARIA references used by APC AddLabel, plus Blink's real
// label/control associations. Unsupported nested name semantics fail closed;
// this is not an independent accessible-name algorithm or an AX tree.
inline std::optional<NameFacts> Names(const blink::WebElement& element,
                                     const blink::WebDocument& document,
                                     bool include_own_text = true,
                                     bool allow_hidden_button_icon = false) {
  NameFacts result;
  const auto aria_label = Attribute(element, "aria-label");
  const auto labelledby = Attribute(element, "aria-labelledby");
  const auto title = Attribute(element, "title");
  if (aria_label.size() > 512 || labelledby.size() > 1024 || title.size() > 512)
    return std::nullopt;
  result.state.Set("ariaLabel", aria_label);
  result.state.Set("ariaLabelledby", labelledby);
  result.state.Set("title", title);
  const auto append_text = [&](const std::string& text) {
    if (text.empty()) return;
    result.policy.push_back(text);
    if (!result.display.empty()) result.display += " ";
    result.display += text;
  };
  append_text(aria_label);
  append_text(title);
  base::ListValue decorative_icons;
  const auto decorative_icon = [&](const blink::WebElement& icon) {
    const bool auxiliary_button = Attribute(element, "type") == "button";
    const bool non_focusable = Attribute(icon, "focusable") == "false" ||
        (auxiliary_button &&
         !icon.HasAttribute(blink::WebString::FromUtf8("focusable")));
    if (!allow_hidden_button_icon || aria_label.empty() ||
        !element.HasHTMLTagName(blink::WebString::FromUtf8("button")) ||
        icon.TagName().Utf8() != "svg" ||
        Attribute(icon, "aria-hidden") != "true" ||
        !non_focusable ||
        !icon.TextContentAbridged(1).IsEmpty())
      return false;
    // Reject unhandled names, focus and input handlers in the markup. Script
    // listeners, as for other buttons, can still run after approved input.
    constexpr const char* kBlockedAttributes[] = {
        "aria-label", "aria-labelledby", "alt", "title", "href", "xlink:href",
        "tabindex", "role", "contenteditable", "onclick", "ondblclick",
        "onauxclick", "onmousedown", "onmouseup", "onmousemove", "onmouseover",
        "onmouseenter", "onmouseleave", "onmouseout", "onpointerdown",
        "onpointerup", "onpointercancel", "onpointermove", "onpointerover",
        "onpointerenter", "onpointerout", "onpointerleave", "onfocus",
        "onfocusin", "onfocusout", "onblur", "onkeydown", "onkeypress",
        "onkeyup", "ontouchstart", "ontouchend", "oncontextmenu"};
    const auto has_blocked_attribute = [&](const blink::WebElement& node) {
      for (const auto* name : kBlockedAttributes) {
        if (node.HasAttribute(blink::WebString::FromUtf8(name))) return true;
      }
      return false;
    };
    // This exact button type does not participate in native form submission.
    // A decorative mask on an adjacent button must not hide the form's fields.
    const char* drawing = auxiliary_button
        ? ":not(g,path,circle,ellipse,line,polyline,polygon,rect,mask)"
        : ":not(g,path,circle,ellipse,line,polyline,polygon,rect)";
    if (has_blocked_attribute(icon) ||
        !icon.QuerySelectorAll(blink::WebString::FromUtf8(
            drawing)).empty())
      return false;
    for (const auto& shape : icon.QuerySelectorAll(
             blink::WebString::FromUtf8("*"))) {
      if (has_blocked_attribute(shape) ||
          shape.HasAttribute(blink::WebString::FromUtf8("focusable")))
        return false;
    }
    const auto markup = icon.InnerHTML().Utf8();
    if (markup.size() > 4096 || decorative_icons.size() >= 8) return false;
    decorative_icons.Append(base::DictValue()
        .Set("id", icon.GetDomNodeId()).Set("geometry", markup));
    return true;
  };
  auto nested_semantics = [&](const blink::WebElement& owner,
                              bool allow_control_name = false) {
    for (const auto& nested : owner.QuerySelectorAll(blink::WebString::FromUtf8(
             "[aria-label],[aria-labelledby],[alt],img,svg"))) {
      if (owner == element && decorative_icon(nested)) continue;
      // The associated control's own ARIA name is already read above and its
      // references are validated below. This exception is only for HTML labels;
      // it never ignores other descendants or unhandled alt/image semantics.
      if (!allow_control_name || nested != element ||
          nested.HasAttribute(blink::WebString::FromUtf8("alt")) ||
          nested.HasHTMLTagName(blink::WebString::FromUtf8("img")) ||
          nested.HasHTMLTagName(blink::WebString::FromUtf8("svg")))
        return true;
    }
    return false;
  };
  auto unsupported_source = [&](const blink::WebElement& source) {
    return source.IsAutonomousCustomElement() || !source.ShadowRoot().IsNull() ||
        source.HasAttribute(blink::WebString::FromUtf8("aria-label")) ||
        source.HasAttribute(blink::WebString::FromUtf8("aria-labelledby")) ||
        !source.AriaLabelledByElements().empty() ||
        source.HasAttribute(blink::WebString::FromUtf8("alt"));
  };
  base::ListValue sources;
  const auto references = element.AriaLabelledByElements();
  const auto labels = element.Labels();
  if (references.size() > 16 || labels.size() > 16) return std::nullopt;
  const auto tokens = base::SplitStringPiece(labelledby, base::kWhitespaceASCII,
      base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY);
  // A dangling/partially resolved relation is not evidence of a safe name.
  if (!tokens.empty() && tokens.size() != references.size()) return std::nullopt;
  for (size_t index = 0; index < references.size(); ++index) {
    const auto& source = references[index];
    if (source.IsNull() || !source.IsConnected() || source.GetDocument() != document ||
        !source.OwnerShadowHost().IsNull() || unsupported_source(source) || nested_semantics(source) ||
        (!tokens.empty() && source.GetIdAttribute().Utf8() != tokens[index]))
      return std::nullopt;
    const auto text = source.TextContentAbridged(513).Utf8();
    if (text.size() > 512) return std::nullopt;
    sources.Append(base::DictValue().Set("relation", "aria-labelledby")
        .Set("id", source.GetDomNodeId()).Set("text", text));
    append_text(text);
  }
  for (auto source : labels) {
    if (source.IsNull() || !source.IsConnected() || source.GetDocument() != document ||
        !source.OwnerShadowHost().IsNull() || unsupported_source(source) ||
        source.CorrespondingControl() != element || nested_semantics(source, true))
      return std::nullopt;
    const auto text = source.TextContentAbridged(513).Utf8();
    if (text.size() > 512) return std::nullopt;
    sources.Append(base::DictValue().Set("relation", "html-label")
        .Set("id", source.GetDomNodeId()).Set("for", Attribute(source, "for"))
        .Set("text", text));
    append_text(text);
  }
  if (include_own_text) {
    if (nested_semantics(element)) return std::nullopt;
    const auto text = element.TextContentAbridged(513).Utf8();
    if (text.size() > 512) return std::nullopt;
    result.state.Set("ownText", text);
    append_text(text);
  }
  result.state.Set("sources", std::move(sources));
  if (!decorative_icons.empty())
    result.state.Set("decorativeIcons", std::move(decorative_icons));
  if (result.display.size() > 512) return std::nullopt;
  return result;
}

// First scope: ordinary native controls in light-DOM forms. An incomplete or
// unsupported preview denies approval; it never silently omits a field.
inline mojom::AegisSubmissionPreviewPtr Read(
    const blink::WebDocument& document, int submitter_id,
    const std::string& expected_document_token,
    bool submit_without_button = false) {
  using Type = blink::mojom::FormControlType;
  if (document.IsNull() || !document.IsActive() ||
      document.Token().ToString() != expected_document_token)
    return nullptr;
  const auto submitter = blink::WebNode::FromDomNodeId(submitter_id)
                             .DynamicTo<blink::WebFormControlElement>();
  if (submitter.IsNull() || !submitter.IsConnected() ||
      submitter.GetDocument() != document || !submitter.IsEnabled() ||
      !submitter.OwnerShadowHost().IsNull())
    return nullptr;
  const auto type = submitter.FormControlType();
  if (!submit_without_button && type != Type::kButtonSubmit &&
      type != Type::kInputSubmit)
    return nullptr;  // Image coordinates, JS buttons and custom elements unsupported.
  const auto form = submitter.Form();
  if (form.IsNull() || !form.IsConnected() || form.GetDocument() != document ||
      !form.OwnerShadowHost().IsNull())
    return nullptr;

  // GetFormControlElements() is an Autofill superset; reject unsupported form
  // contexts and later retain only controls with this actual native owner.
  const auto all = document.All();
  if (all.length() > 16384)
    return nullptr;
  for (auto element = all.FirstItem(); !element.IsNull(); element = all.NextItem()) {
    bool under_form = false;
    size_t depth = 0;
    for (blink::WebNode parent = element; !parent.IsNull(); parent = parent.ParentNode()) {
      if (++depth > 128)
        return nullptr;
      if (parent == form) {
        under_form = true;
        break;
      }
    }
    const bool external = !form.GetIdAttribute().IsEmpty() &&
        Attribute(element, "form") == form.GetIdAttribute().Utf8();
    if ((under_form || external) &&
        (element.TagName().Utf8().find('-') != std::string::npos ||
         !element.ShadowRoot().IsNull()))
      return nullptr;
  }

  auto effective = [&](const char* override_name, const char* form_name) {
    return !submit_without_button &&
                   submitter.HasAttribute(blink::WebString::FromUtf8(override_name))
        ? Attribute(submitter, override_name) : Attribute(form, form_name);
  };
  std::string method = base::ToUpperASCII(effective("formmethod", "method"));
  if (method.empty()) method = "GET";
  if (method != "GET" && method != "POST") return nullptr;
  const std::string raw_action = effective("formaction", "action");
  const GURL destination = raw_action.empty()
      ? GURL(document.Url())
      : GURL(document.CompleteURL(blink::WebString::FromUtf8(raw_action)));
  if (!destination.is_valid() || !destination.SchemeIsHTTPOrHTTPS() ||
      destination.has_username() || destination.has_password() ||
      destination.spec().size() > 2048)
    return nullptr;
  // Do not open a different browsing context during the approved click.
  const auto target = effective("formtarget", "target");
  if (!target.empty() && target != "_self") return nullptr;
  const bool same_origin_get = method == "GET" &&
      url::IsSameOriginWith(destination, GURL(document.Url()));

  auto result = mojom::AegisSubmissionPreview::New();
  result->submitter_node_id = submitter_id;
  result->form_node_id = form.GetDomNodeId();
  result->document_token = expected_document_token;
  result->destination = destination.spec();
  result->method = method;
  auto submitter_names = Names(submitter, document, /*include_own_text=*/true,
                               same_origin_get);
  auto form_names = Names(form, document, false);
  if (!submitter_names || !form_names) return nullptr;
  // Native submitter value remains a policy fact even when a safe ARIA name
  // takes precedence in presentation. Never infer payment safety from a name.
  const auto native_submitter_value = submitter.Value();
  if ((type == Type::kInputSubmit && native_submitter_value.length() > 512) ||
      native_submitter_value.length() > 4096)
    return nullptr;
  const std::string submitter_value = native_submitter_value.Utf8();
  if (submitter_value.size() > 4096) return nullptr;
  result->submitter_label = submitter_names->display;
  // A native input without a value attribute renders Blink's default label.
  // With no control name, that label contributes no entry to the request.
  const bool uses_default_label = result->submitter_label.empty() &&
      type == Type::kInputSubmit && native_submitter_value.IsNull() &&
      submitter.FormControlName().IsEmpty() && same_origin_get;
  if (result->submitter_label.empty() && type == Type::kInputSubmit)
    result->submitter_label = uses_default_label ? "Submit" : submitter_value;
  if (result->submitter_label.empty() && submit_without_button)
    result->submitter_label = "Enter";
  if (result->submitter_label.empty() || result->submitter_label.size() > 512)
    return nullptr;
  const std::string form_text = form.TextContentAbridged(16385).Utf8();
  if (form_text.size() > 16384) return nullptr;
  result->policy_texts = {result->submitter_label, submitter_value, form_text};
  for (const auto& text : submitter_names->policy) result->policy_texts.push_back(text);
  for (const auto& text : form_names->policy) result->policy_texts.push_back(text);

  base::DictValue state;
  state.Set("document", expected_document_token);
  state.Set("url", GURL(document.Url()).spec());
  state.Set("base", GURL(document.BaseURL()).spec());
  state.Set("submitter", submitter_id);
  state.Set("form", result->form_node_id);
  state.Set("destination", result->destination);
  state.Set("method", method);
  state.Set("submitterLabel", result->submitter_label);
  state.Set("submitterValue", submitter_value);
  state.Set("formText", form_text);
  state.Set("submitterNames", std::move(submitter_names->state));
  state.Set("formNames", std::move(form_names->state));
  for (const char* name : {"action", "method", "enctype", "target", "novalidate"})
    state.Set(std::string("form:") + name, Attribute(form, name));
  for (const char* name : {"formaction", "formmethod", "formenctype", "formtarget", "formnovalidate"}) {
    state.Set(std::string("submitter:") + name, Attribute(submitter, name));
    state.Set(std::string("has:") + name,
              submitter.HasAttribute(blink::WebString::FromUtf8(name)));
  }
  // <base target> also changes native submission semantics.
  auto bases = document.QuerySelectorAll(blink::WebString::FromUtf8("base"));
  base::ListValue base_attributes;
  for (const auto& base : bases)
    base_attributes.Append(base::DictValue().Set("href", Attribute(base, "href"))
                           .Set("target", Attribute(base, "target")));
  state.Set("baseAttributes", std::move(base_attributes));
  // A non-self base target is unsupported even when form target is absent.
  if (target.empty()) {
    for (const auto& base : bases) {
      const auto base_target = Attribute(base, "target");
      if (!base_target.empty() && base_target != "_self") return nullptr;
    }
  }

  base::ListValue fields;
  std::set<int> seen;
  size_t display_bytes = 0;
  const auto controls = form.GetFormControlElements();
  if (controls.size() > 128) return nullptr;
  for (const auto& control : controls) {
    if (control.Form() != form) continue;
    if (!control.IsConnected() || control.GetDocument() != document ||
        !control.OwnerShadowHost().IsNull() ||
        !seen.insert(control.GetDomNodeId()).second)
      return nullptr;
    result->control_node_ids.push_back(control.GetDomNodeId());
    const Type control_type = control.FormControlType();
    // Hard native-sensitive facts never become an approvable form, even if
    // disabled or absent from the viewport/APC projection.
    const std::string autocomplete = base::ToLowerASCII(Attribute(control, "autocomplete"));
    if (control_type == Type::kInputPassword || control_type == Type::kInputFile ||
        control.FormControlTypeForAutofill() == Type::kInputPassword ||
        autocomplete.find("cc-") != std::string::npos ||
        autocomplete.find("one-time-code") != std::string::npos)
      return nullptr;
    switch (control_type) {
      case Type::kButtonSubmit: case Type::kButtonButton: case Type::kButtonReset:
      case Type::kFieldset: case Type::kOutput:
      case Type::kInputSubmit: case Type::kInputReset: case Type::kInputButton:
      case Type::kInputText: case Type::kInputEmail: case Type::kInputTelephone:
      case Type::kInputUrl: case Type::kInputNumber: case Type::kInputSearch:
      case Type::kInputHidden: case Type::kInputCheckbox: case Type::kInputRadio:
      case Type::kInputDate: case Type::kInputRange: case Type::kTextArea:
      case Type::kSelectOne: case Type::kSelectMultiple:
        break;
      default: return nullptr;
    }
    if (control.FormControlName().length() > 512 || control.Value().length() > 4096)
      return nullptr;
    const std::string name = control.FormControlName().Utf8();
    const std::string value = control.Value().Utf8();
    if (name.size() > 512 || value.size() > 4096) return nullptr;
    const auto input = control.DynamicTo<blink::WebInputElement>();
    const bool checked = !input.IsNull() && input.IsChecked();
    base::DictValue field;
    field.Set("id", control.GetDomNodeId());
    field.Set("type", static_cast<int>(control_type));
    field.Set("name", name);
    field.Set("value", value);
    field.Set("checked", checked);
    field.Set("enabled", control.IsEnabled());
    field.Set("readonly", control.IsReadOnly());
    field.Set("autocomplete", autocomplete);
    field.Set("formAttribute", Attribute(control, "form"));
    field.Set("ariaLabel", Attribute(control, "aria-label"));
    auto names = Names(control, document, /*include_own_text=*/true,
                       same_origin_get &&
                           (control == submitter || control_type == Type::kButtonButton));
    if (!names) return nullptr;
    for (const auto& text : names->policy) result->policy_texts.push_back(text);
    field.Set("nameSources", std::move(names->state));
    std::string display_value = value;
    const auto select = control.DynamicTo<blink::WebSelectElement>();
    if (!select.IsNull()) {
      const auto items = select.GetListItems();
      if (items.size() > 256) return nullptr;
      base::ListValue options;
      base::ListValue selected_values;
      for (const auto& item : items) {
        const auto option = item.DynamicTo<blink::WebOptionElement>();
        if (!option.IsNull()) {
          if (option.Value().length() > 4096) return nullptr;
          if (option.IsSelected()) selected_values.Append(option.Value().Utf8());
          options.Append(base::DictValue().Set("id", option.GetDomNodeId())
              .Set("value", option.Value().Utf8()).Set("selected", option.IsSelected())
              .Set("enabled", option.IsEnabled()));
        }
      }
      field.Set("options", std::move(options));
      if (control_type == Type::kSelectMultiple) {
        const auto selected_json = base::WriteJson(selected_values);
        if (!selected_json) return nullptr;
        display_value = *selected_json;
      }
    }
    fields.Append(std::move(field));
    // Exact values are shown only for non-sensitive native visible field types;
    // hidden values remain local inputs to the fingerprint, never UI/log data.
    if ((uses_default_label && control == submitter) ||
        control_type == Type::kButtonButton || control_type == Type::kButtonReset ||
        control_type == Type::kFieldset || control_type == Type::kOutput ||
        control_type == Type::kInputButton || control_type == Type::kInputReset ||
        ((control_type == Type::kButtonSubmit || control_type == Type::kInputSubmit) &&
         control.GetDomNodeId() != submitter_id))
      continue;
    auto display = mojom::AegisSubmissionField::New();
    display->label = names->display;
    if (display->label.empty()) display->label = name;
    if (display->label.empty()) display->label = control.GetIdAttribute().Utf8();
    if (display->label.empty()) display->label = control.TagName().Utf8();
    display->value = control_type == Type::kInputHidden ? "[hidden value not displayed]"
        : control_type == Type::kInputCheckbox || control_type == Type::kInputRadio
            ? checked ? "true" : "false" : display_value;
    display_bytes += display->label.size() + display->value.size();
    if (display->label.size() > 512 || display->value.size() > 4096 || display_bytes > 32768 || result->fields.size() >= 64)
      return nullptr;
    result->fields.push_back(std::move(display));
  }
  if (!seen.contains(submitter_id)) return nullptr;
  state.Set("fields", std::move(fields));
  const auto serialized = base::WriteJson(state);
  if (!serialized || serialized->size() > 131072) return nullptr;
  result->fingerprint = base::HexEncode(crypto::hash::Sha256(*serialized));
  return result;
}

// Build the facts for a deliberate, one-shot keyboard action. If Blink has an
// actual form, bind the same full preview that an approved click would bind.
inline mojom::AegisSubmissionPreviewPtr ReadEnter(
    const blink::WebDocument& document, int node_id,
    const std::string& document_token) {
  using Type = blink::mojom::FormControlType;
  if (document.IsNull() || !document.IsActive() ||
      document.Token().ToString() != document_token)
    return nullptr;
  const auto input = blink::WebNode::FromDomNodeId(node_id)
                         .DynamicTo<blink::WebInputElement>();
  if (input.IsNull() || !input.IsConnected() || input.GetDocument() != document ||
      !input.IsEnabled() || input.IsReadOnly() || !input.OwnerShadowHost().IsNull() ||
      document.FocusedElement() != input || input.HasCustomPasswordHistory())
    return nullptr;
  const auto type = input.FormControlType();
  const auto autocomplete = base::ToLowerASCII(Attribute(input, "autocomplete"));
  if ((type != Type::kInputText && type != Type::kInputSearch) ||
      input.FormControlTypeForAutofill() != type ||
      autocomplete.find("cc-") != std::string::npos ||
      autocomplete.find("one-time-code") != std::string::npos ||
      input.Value().length() > 4096)
    return nullptr;
  const std::string value = input.Value().Utf8();
  const auto page_url = GURL(document.Url());
  if (value.size() > 4096 || !page_url.is_valid() ||
      !page_url.SchemeIsHTTPOrHTTPS() || page_url.has_username() ||
      page_url.has_password() || page_url.spec().size() > 2048)
    return nullptr;
  auto names = Names(input, document);
  if (!names) return nullptr;
  const auto form = input.Form();
  mojom::AegisSubmissionPreviewPtr result;
  if (!form.IsNull()) {
    const auto controls = form.GetFormControlElements();
    if (controls.size() > 128) return nullptr;
    int submitter = 0;
    for (const auto& control : controls) {
      if (control.Form() != form) continue;
      const auto control_type = control.FormControlType();
      if (control_type == Type::kInputImage) return nullptr;
      if (control_type == Type::kButtonSubmit || control_type == Type::kInputSubmit) {
        if (!control.IsEnabled()) return nullptr;
        submitter = control.GetDomNodeId();
        break;
      }
    }
    result = Read(document, submitter ? submitter : node_id, document_token,
                  /*submit_without_button=*/!submitter);
    if (!result) return nullptr;
  } else {
    result = mojom::AegisSubmissionPreview::New();
    result->submitter_node_id = node_id;
    result->form_node_id = 0;
    result->document_token = document_token;
    result->destination = page_url.spec();
    result->method = "ENTER";
    result->submitter_label = names->display.empty() ? "Enter" : names->display;
    result->control_node_ids.push_back(node_id);
    auto field = mojom::AegisSubmissionField::New();
    field->label = result->submitter_label;
    field->value = value;
    result->fields.push_back(std::move(field));
  }
  for (const auto& text : names->policy) result->policy_texts.push_back(text);
  for (const auto* attribute : {"placeholder", "name", "id", "autocomplete"}) {
    auto text = Attribute(input, attribute);
    if (text.size() > 512) return nullptr;
    names->state.Set(attribute, text);
    result->policy_texts.push_back(std::move(text));
  }
  const auto state = base::WriteJson(base::DictValue()
      .Set("formFingerprint", result->fingerprint)
      .Set("document", document_token).Set("url", page_url.spec())
      .Set("node", node_id).Set("type", static_cast<int>(type))
      .Set("value", value).Set("names", std::move(names->state)));
  if (!state) return nullptr;
  result->fingerprint = base::HexEncode(crypto::hash::Sha256(*state));
  return result;
}
}  // namespace aegis_submission
}  // namespace actor
#endif
