// Copyright 2026 GCSA

#include "chrome/browser/ui/webui/aegis_agent/aegis_agent_page_handler.h"

#include "chrome/browser/ui/webui/aegis_agent/reading_workspace.h"

#include <algorithm>
#include <optional>
#include <utility>

#include "base/containers/flat_set.h"
#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/json/json_writer.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/notreached.h"
#include "base/numerics/safe_math.h"
#include "base/strings/escape.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "build/build_config.h"
#if !BUILDFLAG(IS_ANDROID)
#include "chrome/browser/aegis/reading_translation.h"
#endif
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#include "chrome/browser/aegis/agent/aegis_agent_service.h"
#include "chrome/browser/aegis/agent/aegis_agent_service_factory.h"
#include "chrome/browser/aegis/agent/agent_monitor_summary.h"
#include "chrome/browser/aegis/agent/agent_policy_broker.h"
#include "chrome/browser/aegis/agent/agent_task_store.h"
#include "chrome/browser/aegis/agent/aegis_browser_tools.h"
#include "chrome/browser/aegis/agent/agent_observation.h"
#include "chrome/browser/aegis/agent/agent_workflow.h"
#include "chrome/browser/aegis/model_provider_policy.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "chrome/browser/tab_list/tab_list_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.h"
#if BUILDFLAG(IS_WIN)
#include "chrome/browser/ui/webui/aegis_agent/aegis_agent.mojom-shared-message-ids.h"
#include "chrome/browser/aegis/question_panel.h"
#include "chrome/browser/ui/side_panel/side_panel_ui.h"
#include "chrome/common/webui_url_constants.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "mojo/public/cpp/bindings/message.h"
#endif
#include "chrome/common/aegis/features.h"
#include "chrome/common/aegis/pref_names.h"
#include "components/prefs/pref_service.h"
#include "components/search_engines/template_url_service.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/common/referrer.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "ui/base/page_transition_types.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace {

#if BUILDFLAG(IS_WIN)
// 阅读页面只需初始化、显示与阅读命令，不能通过共用接口启动旧任务。
class ReadingMessageFilter final : public mojo::MessageFilter {
 public:
  bool WillDispatch(mojo::Message* message) override {
    using Method = aegis_agent::mojom::messages::PageHandler;
    const auto method = static_cast<Method>(message->name());
    return method == Method::kShowUI || method == Method::kGetSnapshot ||
           method == Method::kReadingCommand;
  }
  void DidDispatchOrReject(mojo::Message*, bool) override {}
};
#endif

bool ParseOptionalPrice(const std::string& text,
                        std::optional<int64_t>* price) {
  if (text.empty()) {
    return true;
  }
  int64_t parsed = 0;
  if (!base::StringToInt64(text, &parsed) || parsed < 0) {
    return false;
  }
  *price = parsed;
  return true;
}

std::string FormatOptionalPrice(const std::optional<int64_t>& price) {
  return price ? base::NumberToString(*price) : std::string();
}

std::optional<aegis::agent::AgentModelCatalogEntry> ReadModelPoolEntry(
    const aegis_agent::mojom::ModelPoolEntryPtr& item) {
  int64_t cost = 0;
  if (!item ||
      (!item->cost_microusd_per_million_tokens.empty() &&
       (!base::StringToInt64(item->cost_microusd_per_million_tokens, &cost) ||
        cost < 0))) {
    return std::nullopt;
  }
  aegis::agent::AgentModelCatalogEntry entry{
      .id = item->id,
      .destination = {.provider = item->provider,
                      .endpoint = item->base_url,
                      .model = item->model},
      .enabled = item->enabled,
      .authorized = true,
      .supports_tool_calls = item->supports_tool_calls,
      .supports_long_context = item->supports_long_context,
      .supports_strong_reasoning = item->supports_strong_reasoning,
      .quality_score = item->quality_score,
      .latency_score = item->latency_score,
      .priority = item->priority};
  if (!item->cost_microusd_per_million_tokens.empty()) {
    entry.cost_microusd_per_million_tokens = cost;
  }
  if (!item->default_profile || !item->basic_profile || !item->strong_profile) {
    return std::nullopt;
  }
  entry.generation_policy.supported_efforts = item->supported_efforts;
  entry.generation_policy.default_profile = {
      item->default_profile->effort, item->default_profile->max_output_tokens};
  entry.generation_policy.basic_profile = {
      item->basic_profile->effort, item->basic_profile->max_output_tokens};
  entry.generation_policy.strong_profile = {
      item->strong_profile->effort, item->strong_profile->max_output_tokens};
  if (!ParseOptionalPrice(item->input_price, &entry.token_prices.input) ||
      !ParseOptionalPrice(item->cached_input_price,
                          &entry.token_prices.cached_input) ||
      !ParseOptionalPrice(item->output_price, &entry.token_prices.output)) {
    return std::nullopt;
  }
  return entry;
}

aegis_agent::mojom::ModelPoolEntryPtr BuildModelPoolEntry(
    const aegis::agent::AgentModelCatalogEntry& entry) {
  auto value = aegis_agent::mojom::ModelPoolEntry::New();
  value->id = entry.id;
  value->provider = entry.destination.provider;
  value->base_url = entry.destination.endpoint;
  value->model = entry.destination.model;
  value->enabled = entry.enabled;
  value->supports_tool_calls = entry.supports_tool_calls;
  value->supports_long_context = entry.supports_long_context;
  value->supports_strong_reasoning = entry.supports_strong_reasoning;
  value->quality_score = entry.quality_score;
  value->latency_score = entry.latency_score;
  value->cost_microusd_per_million_tokens =
      entry.cost_microusd_per_million_tokens
          ? base::NumberToString(*entry.cost_microusd_per_million_tokens)
          : std::string();
  value->priority = entry.priority;
  value->input_price = FormatOptionalPrice(entry.token_prices.input);
  value->cached_input_price =
      FormatOptionalPrice(entry.token_prices.cached_input);
  value->output_price = FormatOptionalPrice(entry.token_prices.output);
  value->supported_efforts = entry.generation_policy.supported_efforts;
  value->default_profile = aegis_agent::mojom::GenerationProfile::New(
      entry.generation_policy.default_profile.effort,
      entry.generation_policy.default_profile.max_output_tokens);
  value->basic_profile = aegis_agent::mojom::GenerationProfile::New(
      entry.generation_policy.basic_profile.effort,
      entry.generation_policy.basic_profile.max_output_tokens);
  value->strong_profile = aegis_agent::mojom::GenerationProfile::New(
      entry.generation_policy.strong_profile.effort,
      entry.generation_policy.strong_profile.max_output_tokens);
  return value;
}

void FillRoutingCost(const aegis::agent::AgentTask* task,
                     const aegis::agent::AgentModelRoutingMetrics& metrics,
                     aegis_agent::mojom::PlanSummary* value) {
  long double known_cost = 0;
  bool any_known_cost = false;
  value->estimated_cost_complete = metrics.attempts_complete;
  size_t recorded_task_calls = 0;
  for (const auto& attempt : metrics.attempts) {
    recorded_task_calls += attempt.phase == "task";
    const auto cost = aegis::agent::EstimateAgentAttemptMicrousd(attempt);
    value->estimated_cost_complete &= cost.has_value();
    any_known_cost |= cost.has_value();
    known_cost += cost.value_or(0);
  }
  value->estimated_cost_complete &=
      recorded_task_calls == static_cast<size_t>(task->model_calls_used());
  if (any_known_cost) {
    value->estimated_model_cost_microusd =
        base::NumberToString(static_cast<double>(known_cost));
  }
}

std::string ExportRoutingObservations(const aegis::agent::AgentTask& task) {
  auto metrics = task.model_routing_metrics();
  const size_t recorded_task_calls = std::ranges::count_if(
      metrics.attempts, [](const auto& attempt) { return attempt.phase == "task"; });
  metrics.attempts_complete &= std::ranges::all_of(
      metrics.attempts, [](const auto& attempt) { return attempt.completed; });
  metrics.attempts_complete &=
      recorded_task_calls == static_cast<size_t>(task.model_calls_used());
  return aegis::agent::AgentTaskStore::SerializeModelRoutingMetrics(metrics);
}

using aegis::agent::AgentDataClass;
using aegis::agent::AgentMode;
using aegis::agent::AgentContextNeed;
using aegis::agent::AgentModelRequirements;
using aegis::agent::AgentOutputNeed;
using aegis::agent::AgentReasoningNeed;
using aegis::agent::AgentRiskLevel;
using aegis::agent::AgentTask;
using aegis::agent::AgentTaskState;
using aegis::agent::AgentWorkflowKind;

std::optional<aegis::agent::AgentModelSelectionMode>
ConvertModelSelectionMode(aegis_agent::mojom::ModelSelectionMode mode) {
  switch (mode) {
    case aegis_agent::mojom::ModelSelectionMode::kFixed:
      return aegis::agent::AgentModelSelectionMode::kFixed;
    case aegis_agent::mojom::ModelSelectionMode::kBalanced:
      return aegis::agent::AgentModelSelectionMode::kBalanced;
    case aegis_agent::mojom::ModelSelectionMode::kQuality:
      return aegis::agent::AgentModelSelectionMode::kQuality;
    case aegis_agent::mojom::ModelSelectionMode::kCost:
      return aegis::agent::AgentModelSelectionMode::kCost;
    case aegis_agent::mojom::ModelSelectionMode::kLocalOnly:
      return aegis::agent::AgentModelSelectionMode::kLocalOnly;
  }
  return std::nullopt;
}

aegis_agent::mojom::ModelSelectionMode ConvertModelSelectionMode(
    aegis::agent::AgentModelSelectionMode mode) {
  switch (mode) {
    case aegis::agent::AgentModelSelectionMode::kFixed:
      return aegis_agent::mojom::ModelSelectionMode::kFixed;
    case aegis::agent::AgentModelSelectionMode::kBalanced:
      return aegis_agent::mojom::ModelSelectionMode::kBalanced;
    case aegis::agent::AgentModelSelectionMode::kQuality:
      return aegis_agent::mojom::ModelSelectionMode::kQuality;
    case aegis::agent::AgentModelSelectionMode::kCost:
      return aegis_agent::mojom::ModelSelectionMode::kCost;
    case aegis::agent::AgentModelSelectionMode::kLocalOnly:
      return aegis_agent::mojom::ModelSelectionMode::kLocalOnly;
  }
  NOTREACHED();
}

aegis_agent::mojom::TypeSafeSettingsError ConvertTypeSafeSettingsError(
    aegis::TypeSafeSettingsError error) {
  switch (error) {
    case aegis::TypeSafeSettingsError::kNone:
      return aegis_agent::mojom::TypeSafeSettingsError::kNone;
    case aegis::TypeSafeSettingsError::kValidation:
      return aegis_agent::mojom::TypeSafeSettingsError::kValidation;
    case aegis::TypeSafeSettingsError::kStorage:
      return aegis_agent::mojom::TypeSafeSettingsError::kStorage;
    case aegis::TypeSafeSettingsError::kSuperseded:
      return aegis_agent::mojom::TypeSafeSettingsError::kSuperseded;
  }
  NOTREACHED();
}

const char* ModeName(AgentMode mode) {
  switch (mode) {
    case AgentMode::kAsk:
      return "ask";
    case AgentMode::kAct:
      return "act";
    case AgentMode::kAutomate:
      return "automate";
  }
}

const char* RiskName(AgentRiskLevel risk) {
  switch (risk) {
    case AgentRiskLevel::kR0ReadOnly:
      return "R0 · read only";
    case AgentRiskLevel::kR1Reversible:
      return "R1 · reversible";
    case AgentRiskLevel::kR2ExternalSideEffect:
      return "R2 · approval required";
    case AgentRiskLevel::kR3UserTakeover:
      return "R3 · user takeover";
    case AgentRiskLevel::kBlocked:
      return "blocked";
  }
}

const char* DataClassName(AgentDataClass data_class) {
  switch (data_class) {
    case AgentDataClass::kPublicPage:
      return "public_page";
    case AgentDataClass::kBrowserMetadata:
      return "browser_metadata";
    case AgentDataClass::kBookmarks:
      return "bookmarks";
    case AgentDataClass::kHistory:
      return "history";
    case AgentDataClass::kDownloads:
      return "downloads";
    case AgentDataClass::kFormData:
      return "form_data";
    case AgentDataClass::kSecret:
      return "secret";
  }
}

std::optional<AgentMode> ConvertMode(aegis_agent::mojom::AgentMode mode) {
  switch (mode) {
    case aegis_agent::mojom::AgentMode::kAsk:
      return AgentMode::kAsk;
    case aegis_agent::mojom::AgentMode::kAct:
      return AgentMode::kAct;
    case aegis_agent::mojom::AgentMode::kAutomate:
      return AgentMode::kAutomate;
  }
}

std::optional<AgentWorkflowKind> ConvertWorkflow(
    aegis_agent::mojom::Workflow workflow) {
  switch (workflow) {
    case aegis_agent::mojom::Workflow::kResearch:
      return AgentWorkflowKind::kResearch;
    case aegis_agent::mojom::Workflow::kBrowserSteward:
      return AgentWorkflowKind::kBrowserSteward;
    case aegis_agent::mojom::Workflow::kSafeDownload:
      return AgentWorkflowKind::kSafeDownload;
    case aegis_agent::mojom::Workflow::kShopping:
      return AgentWorkflowKind::kShopping;
  }
}

std::string MonitorKindName(aegis::agent::AgentMonitorKind kind) {
  switch (kind) {
    case aegis::agent::AgentMonitorKind::kPrice:
      return "price";
    case aegis::agent::AgentMonitorKind::kInventory:
      return "inventory";
    case aegis::agent::AgentMonitorKind::kPageChange:
      return "page_change";
    case aegis::agent::AgentMonitorKind::kUrlStatus:
      return "url_status";
  }
}

tabs::TabInterface* ContentTab(BrowserWindowInterface* browser) {
  TabListInterface* tabs = browser ? TabListInterface::From(browser) : nullptr;
  if (!tabs) {
    return nullptr;
  }
  tabs::TabInterface* active = tabs->GetActiveTab();
  if (active && active->GetURL().SchemeIsHTTPOrHTTPS()) {
    return active;
  }
  // 全页 Agent 只沿浏览器保存的直接来源标签读取内容，不能按排列位置猜测。
  // 普通内部页和空白页保持当前目标，使正文任务明确拒绝、书签任务仍可运行。
  if (active && active->GetURL().SchemeIs("chrome-untrusted") &&
      active->GetURL().host() == "aegis-agent") {
    tabs::TabInterface* opener = tabs->GetOpenerForTab(active->GetHandle());
    if (opener && opener->GetURL().SchemeIsHTTPOrHTTPS()) {
      for (tabs::TabInterface* tab : tabs->GetAllTabs()) {
        if (tab == opener) {
          return opener;
        }
      }
    }
  }
  return active;
}

bool WorkflowNeedsWebTarget(AgentWorkflowKind workflow) {
  return workflow != AgentWorkflowKind::kBrowserSteward;
}

bool IsValidSchedule(AgentMode mode, int schedule_interval_minutes) {
  if (mode != AgentMode::kAutomate) {
    return schedule_interval_minutes == 0;
  }
  return schedule_interval_minutes >= 15 && schedule_interval_minutes <= 10080;
}

std::string BindScheduleToGoal(std::string goal,
                               int schedule_interval_minutes) {
  if (schedule_interval_minutes == 0) {
    return goal;
  }
  goal.append(
      "\n\nBrowser-owned schedule: monitor.create must use "
      "interval_minutes=");
  goal.append(base::NumberToString(schedule_interval_minutes));
  goal.append(
      ". The user selected this frequency; do not change it. "
      "[AEGIS_SCHEDULE_INTERVAL_MINUTES=");
  goal.append(base::NumberToString(schedule_interval_minutes));
  goal.push_back(']');
  return goal;
}

std::optional<GURL> ExplicitUrlFromGoal(std::string_view goal) {
  const std::string lower_goal = base::ToLowerASCII(goal);
  const size_t https = lower_goal.find("https://");
  const size_t http = lower_goal.find("http://");
  const size_t www = lower_goal.find("www.");
  const size_t start = std::min({https, http, www});
  if (start == std::string_view::npos) {
    return std::nullopt;
  }
  size_t end = goal.size();
  for (size_t index = start; index < goal.size(); ++index) {
    if (static_cast<unsigned char>(goal[index]) >= 0x80) {
      end = index;
      break;
    }
  }
  const bool bare_domain = start == www && www < https && www < http;
  if (bare_domain) {
    constexpr std::string_view kBareUrlCharacters = "-._~:/?#[]@!$&'()*+,;=%";
    for (size_t index = start; index < goal.size(); ++index) {
      const unsigned char character = goal[index];
      if (!base::IsAsciiAlphaNumeric(character) &&
          kBareUrlCharacters.find(character) == std::string_view::npos) {
        end = std::min(end, index);
        break;
      }
    }
  }
  constexpr std::string_view kUrlDelimiters[] = {
      " ",  "\t", "\r", "\n", ",",  ";",  "!",  "?",  ")",  "]",  "}", "'",
      "\"", "，", "。", "；", "：", "！", "？", "）", "】", "》", "、"};
  for (std::string_view delimiter : kUrlDelimiters) {
    const size_t position = goal.find(delimiter, start);
    if (position != std::string_view::npos) {
      end = std::min(end, position);
    }
  }
  std::string candidate(goal.substr(start, end - start));
  constexpr std::string_view kTrailingPunctuation[] = {
      ".",  ",",  ";",  ":",  "!",  "?",  ")",  "]",  "}",  "'",
      "\"", "，", "。", "；", "：", "！", "？", "）", "】", "》"};
  bool trimmed = true;
  while (trimmed && !candidate.empty()) {
    trimmed = false;
    for (std::string_view punctuation : kTrailingPunctuation) {
      if (base::EndsWith(candidate, punctuation)) {
        candidate.resize(candidate.size() - punctuation.size());
        trimmed = true;
        break;
      }
    }
  }
  const std::string lower_candidate = base::ToLowerASCII(candidate);
  const bool has_scheme = base::StartsWith(lower_candidate, "https://") ||
                          base::StartsWith(lower_candidate, "http://");
  const GURL url(has_scheme ? candidate : "https://" + candidate);
  return url.is_valid() && url.SchemeIsHTTPOrHTTPS() &&
                 url.username().empty() && url.password().empty()
             ? std::make_optional(url)
             : std::nullopt;
}

std::vector<url::Origin> AutomaticTaskOrigins(const GURL& task_url) {
  std::vector<url::Origin> origins{url::Origin::Create(task_url)};
  const std::string registrable =
      net::registry_controlled_domains::GetDomainAndRegistry(
          task_url,
          net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
  if (registrable.empty()) {
    return origins;
  }
  const std::string host(task_url.host());
  std::string sibling;
  if (host == registrable) {
    sibling = "www." + registrable;
  } else if (host == "www." + registrable) {
    sibling = registrable;
  } else {
    return origins;
  }
  GURL::Replacements replacements;
  replacements.SetHostStr(sibling);
  const GURL sibling_url =
      url::Origin::Create(task_url).GetURL().ReplaceComponents(replacements);
  const url::Origin sibling_origin = url::Origin::Create(sibling_url);
  if (sibling_url.is_valid() && !sibling_origin.opaque()) {
    origins.push_back(sibling_origin);
  }
  return origins;
}

std::optional<GURL> SearchUrlForQuery(Profile* profile,
                                      std::string_view query) {
  TemplateURLService* search =
      profile ? TemplateURLServiceFactory::GetForProfile(profile) : nullptr;
  if (!search || query.empty()) {
    return std::nullopt;
  }
  const GURL url = search->GenerateSearchURLForDefaultSearchProvider(
      base::UTF8ToUTF16(query));
  return url.is_valid() && url.SchemeIsHTTPOrHTTPS() ? std::make_optional(url)
                                                     : std::nullopt;
}

tabs::TabInterface* OpenAutomaticTaskTab(BrowserWindowInterface* browser,
                                         const GURL& url) {
  TabListInterface* tabs = browser ? TabListInterface::From(browser) : nullptr;
  if (!tabs || !url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    return nullptr;
  }
  return tabs->OpenTab(url, tabs->GetTabCount(), /*foreground=*/true);
}

std::optional<std::vector<url::Origin>> ParseApprovedOrigins(
    const std::vector<std::string>& values) {
  constexpr size_t kMaxApprovedOrigins = 20;
  constexpr size_t kMaxOriginBytes = 2048;
  if (values.empty() || values.size() > kMaxApprovedOrigins) {
    return std::nullopt;
  }

  base::flat_set<std::string> seen;
  std::vector<url::Origin> origins;
  origins.reserve(values.size());
  for (const std::string& value : values) {
    if (value.empty() || value.size() > kMaxOriginBytes) {
      return std::nullopt;
    }
    const GURL url(value);
    const url::Origin origin = url::Origin::Create(url);
    if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS() || origin.opaque() ||
        url != origin.GetURL()) {
      return std::nullopt;
    }
    const std::string serialized = origin.Serialize();
    if (!seen.insert(serialized).second) {
      return std::nullopt;
    }
    origins.push_back(origin);
  }
  return origins;
}

bool IncludesOrigin(const std::vector<url::Origin>& origins, const GURL& url) {
  if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  const url::Origin active_origin = url::Origin::Create(url);
  return std::ranges::any_of(origins, [&](const url::Origin& origin) {
    return origin == active_origin;
  });
}

AgentModelRequirements ModelRequirementsForWorkflow(
    AgentWorkflowKind workflow) {
  return {.reasoning = workflow == AgentWorkflowKind::kResearch ||
                               workflow == AgentWorkflowKind::kShopping
                           ? AgentReasoningNeed::kStrong
                           : AgentReasoningNeed::kBasic,
          .context = AgentContextNeed::kUnknown,
          .output = AgentOutputNeed::kMultiStep,
          .requires_tool_calls = true};
}

bool HasUserSetting(PrefService* prefs, const char* name) {
  const PrefService::Preference* preference =
      prefs ? prefs->FindPreference(name) : nullptr;
  return preference && preference->HasUserSetting();
}

aegis::AegisService* CoreServiceForProfile(Profile* profile) {
  return aegis::AegisServiceFactory::GetForProfile(profile);
}

}  // namespace

class AegisAgentCoreServiceObserver final
    : public aegis::AegisServiceObserver {
 public:
  AegisAgentCoreServiceObserver(aegis::AegisService* service,
                                base::RepeatingClosure on_changed)
      : on_changed_(std::move(on_changed)), observation_(this) {
    observation_.Observe(service);
  }

  void OnAegisStateChanged() override { on_changed_.Run(); }

 private:
  base::RepeatingClosure on_changed_;
  base::ScopedObservation<aegis::AegisService, aegis::AegisServiceObserver>
      observation_;
};

AegisAgentPageHandler::AegisAgentPageHandler(
    Profile* profile,
    BrowserWindowInterface* browser,
    AegisAgentUI* ui,
    mojo::PendingRemote<aegis_agent::mojom::Page> page,
    mojo::PendingReceiver<aegis_agent::mojom::PageHandler> receiver)
    : profile_(profile),
      browser_(browser && browser->GetProfile() == profile ? browser : nullptr),
      ui_(ui),
      page_(std::move(page)),
      receiver_(this, std::move(receiver)) {
#if BUILDFLAG(IS_WIN)
  if (aegis::assistant::IsAssistantMode()) {
    receiver_.SetFilter(std::make_unique<ReadingMessageFilter>());
  }
#endif
  if (profile_ && profile_->GetPrefs()) {
    pref_change_registrar_.Init(profile_->GetPrefs());
    pref_change_registrar_.Add(
        aegis::prefs::kAgentEnabled,
        base::BindRepeating(&AegisAgentPageHandler::OnAgentEnabledChanged,
                            weak_ptr_factory_.GetWeakPtr()));
  }
  if (browser_) {
#if !BUILDFLAG(IS_ANDROID)
    active_tab_subscription_ = browser_->RegisterActiveTabDidChange(
        base::BindRepeating(&AegisAgentPageHandler::OnActiveTabDidChange,
                            weak_ptr_factory_.GetWeakPtr()));
#endif
  }
  service_ =
      profile && profile->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled)
          ? aegis::agent::AegisAgentServiceFactory::GetForProfile(profile)
          : aegis::agent::AegisAgentServiceFactory::GetForProfileIfExists(
                profile);
  ObserveService(service_);
  if (service_) {
    ObserveTask(service_->MostRecentTask());
  }
  if (aegis::AegisService* core_service = CoreServiceForProfile(profile_)) {
    core_service_observer_ = std::make_unique<AegisAgentCoreServiceObserver>(
        core_service,
        base::BindRepeating(&AegisAgentPageHandler::PushSnapshot,
                            weak_ptr_factory_.GetWeakPtr()));
  }
}

void AegisAgentPageHandler::ReadingCommand(
    const std::string& request, ReadingCommandCallback callback) {
  // 问答只使用临时预览，不进入任务规划器，也不复用阅读批注和网页翻译的授权。
  if (request.starts_with("question:")) {
#if !BUILDFLAG(IS_ANDROID)
    if (!ui_ || !ui_->embedder()) {
      std::move(callback).Run("{}", "question_unavailable");
      return;
    }
#endif
#if BUILDFLAG(IS_WIN)
    if (aegis::assistant::IsAssistantMode()) {
      const auto& url = ui_->web_ui()->GetWebContents()->GetLastCommittedURL();
      if (!browser_ || !aegis::UseQuestionPanel() ||
          url != GURL(chrome::kChromeUIUntrustedAegisAgentURL).Resolve("?view=questions")) {
        std::move(callback).Run("{}", "question_unavailable");
        return;
      }
      if (request == "question:advanced") {
        auto* panel = SidePanelUI::From(browser_);
        question_.reset();
        std::move(callback).Run("{}", panel ? "" : "question_unavailable");
        if (panel) panel->Show(SidePanelEntryId::kAegisAgent);
        return;
      }
    }
#endif
    if (request == "question:cancel") {
      question_.reset();
      std::move(callback).Run("{}", "");
      return;
    }
    if (BUILDFLAG(IS_ANDROID) || !service_ || !service_->IsEnabled() ||
        !profile_ || !browser_ ||
        !profile_->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled)) {
      std::move(callback).Run("{}", "assistant_disabled");
      return;
    }
    if (!question_) {
      question_ = std::make_unique<AegisReadingWorkspace>(profile_, browser_);
    }
    auto reply = base::BindOnce(
        [](ReadingCommandCallback done, std::string result, std::string error) {
          std::move(done).Run(result, error);
        }, std::move(callback));
    question_->Question(
        request.substr(9), mojo::WrapCallbackWithDefaultInvokeIfNotRun(
                               std::move(reply), "{}", "tabs_changed"));
    return;
  }
  if (request.starts_with("page:")) {
    if (!page_translation_) {
      std::move(callback).Run("{}", "tabs_changed");
      return;
    }
    auto reply = base::BindOnce(
        [](ReadingCommandCallback done, std::string result, std::string error) {
          std::move(done).Run(result, error);
        }, std::move(callback));
    page_translation_->Run(
        request.substr(5), mojo::WrapCallbackWithDefaultInvokeIfNotRun(
                               std::move(reply), "{}", "tabs_changed"));
    return;
  }
  if (!reading_workspace_) {
    reading_workspace_ = std::make_unique<AegisReadingWorkspace>(profile_, browser_);
  }
  reading_workspace_->Run(request, base::BindOnce(
      [](ReadingCommandCallback done, std::string result, std::string error) {
        std::move(done).Run(result, error);
      }, std::move(callback)));
}

void AegisAgentPageHandler::StartPageTranslation(BrowserWindowInterface* window) {
#if !BUILDFLAG(IS_ANDROID)
  if (!window || browser_ != window || !ui_ || !ui_->embedder()) return;
  auto* tab = TabListInterface::From(window)->GetActiveTab();
  auto* contents = tab ? tab->GetContents() : nullptr;
  if (!aegis::CanTranslateInReading(contents)) return;
  auto data = contents->TakeUserData(&aegis::PageTranslationRequests());
  auto* request = static_cast<aegis::ReadingTranslationRequest*>(data.get());
  if (!request || request->expires < base::TimeTicks::Now() ||
      request->url != contents->GetLastCommittedURL() ||
      request->document.AsRenderFrameHostIfValid() != contents->GetPrimaryMainFrame()) {
    return;
  }
  // 新菜单操作取代旧任务，旧请求的回调仍需结束，不能占住新卡片。
  if (request->action == aegis::PageAction::kAsk) {
    page_translation_.reset();
    page_->OnPageTranslation(false);
    page_->OnAskCurrentPage(tab->GetHandle().raw_value());
    return;
  }
  page_translation_ = std::make_unique<AegisReadingWorkspace>(profile_, window);
  page_translation_->BindPage(request->document, request->url,
                              request->action == aegis::PageAction::kRead);
  page_->OnPageTranslation(true);
#endif
}

void AegisAgentPageHandler::ShowUI() {
#if !BUILDFLAG(IS_ANDROID)
  VLOG(1) << "Aegis reading: host=" << bool(ui_ && ui_->embedder())
          << " window=" << bool(browser_);
  if (ui_ && ui_->embedder()) {
    ui_->embedder()->ShowUI();
#if BUILDFLAG(IS_WIN)
    // 测试时可同时启用旧任务侧栏，只有阅读侧栏应消费当前文档的请求。
    const auto query = ui_->web_ui()->GetWebContents()->GetLastCommittedURL().query();
    if (query != "view=reading" && query != "view=questions") {
      return;
    }
#endif
    translation_subscription_ = aegis::PageTranslationRequests().Add(
        base::BindRepeating(&AegisAgentPageHandler::StartPageTranslation,
                            weak_ptr_factory_.GetWeakPtr()));
    StartPageTranslation(browser_);
    VLOG(1) << "Aegis reading: bound=" << bool(page_translation_);
  }
#endif
}

AegisAgentPageHandler::~AegisAgentPageHandler() = default;

void AegisAgentPageHandler::OnAgentEnabledChanged() {
  question_.reset();
  if (!profile_) {
    return;
  }
  if (profile_->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled)) {
    service_ = aegis::agent::AegisAgentServiceFactory::GetForProfile(profile_);
  } else {
    service_ =
        aegis::agent::AegisAgentServiceFactory::GetForProfileIfExists(profile_);
  }
  ObserveService(service_);
  ObserveTask(service_ ? service_->MostRecentTask() : nullptr);
  PushSnapshot();
}

void AegisAgentPageHandler::OnActiveTabDidChange(
    BrowserWindowInterface* browser) {
  if (browser == browser_) {
    question_.reset();
    if (page_translation_) {
      page_->OnPageTranslation(page_translation_->ResumeAfterSettings());
    }
    PushSnapshot();
  }
}

void AegisAgentPageHandler::ListResearchTabs(
    ListResearchTabsCallback callback) {
  std::vector<aegis_agent::mojom::ResearchTabPtr> result;
  research_selection_urls_.clear();
  auto* list = browser_ ? TabListInterface::From(browser_) : nullptr;
  if (!list || browser_->GetProfile() != profile_) {
    std::move(callback).Run(std::move(result), "当前窗口不可用");
    return;
  }
  for (auto* tab : list->GetAllTabs()) {
    if (result.size() >= 100u) {
      break;
    }
    const GURL& url = tab->GetURL();
    if (tab->GetProfile() != profile_ || !url.SchemeIsHTTPOrHTTPS() ||
        url.has_username() || url.has_password()) {
      continue;
    }
    auto item = aegis_agent::mojom::ResearchTab::New();
    item->tab_id = tab->GetHandle().raw_value();
    item->url = url.spec();
    item->title = aegis::agent::BoundedAgentObservationText(
        base::UTF16ToUTF8(tab->GetTitle()), 256);
    research_selection_urls_[item->tab_id] = url;
    result.push_back(std::move(item));
  }
  std::move(callback).Run(std::move(result), std::string());
}

void AegisAgentPageHandler::CreateResearchTask(
    const std::string& goal,
    const std::vector<int32_t>& tab_ids,
    CreateResearchTaskCallback callback) {
  CreateSelectedTask(goal, tab_ids, false, std::move(callback));
}

void AegisAgentPageHandler::CreateTabGroupTask(
    const std::string& goal,
    const std::vector<int32_t>& tab_ids,
    CreateTabGroupTaskCallback callback) {
  CreateSelectedTask(goal, tab_ids, true, std::move(callback));
}

void AegisAgentPageHandler::CreateSelectedTask(
    const std::string& goal,
    const std::vector<int32_t>& tab_ids,
    bool group_tabs,
    CreateResearchTaskCallback callback) {
  last_error_.clear();
  auto* list = browser_ ? TabListInterface::From(browser_) : nullptr;
  if (!list || browser_->GetProfile() != profile_ ||
      tab_ids.size() < (group_tabs ? 1u : 3u) || tab_ids.size() > 10u) {
    last_error_ = group_tabs ? "请选择当前窗口的1–10个标签"
                             : "请选择当前窗口的3–10个网页";
  } else {
    for (int32_t id : tab_ids) {
      auto* tab = tabs::TabHandle(id).Get();
      auto selected = research_selection_urls_.find(id);
      if (!tab || selected == research_selection_urls_.end() ||
          list->GetIndexOfTab(tab->GetHandle()) < 0 ||
          tab->GetProfile() != profile_ || tab->GetURL() != selected->second) {
        last_error_ = "所选网页已改变，请刷新来源列表后重新选择";
        break;
      }
    }
    if (last_error_.empty() &&
        (!profile_ || !profile_->GetPrefs() ||
         !profile_->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled))) {
      last_error_ = "Browser Agent is disabled";
    }
    if (last_error_.empty()) {
      service_ =
          aegis::agent::AegisAgentServiceFactory::GetForProfile(profile_);
      ObserveService(service_);
      auto* task = !service_ ? nullptr
                   : group_tabs
                       ? service_->CreateSelectedTabGroupTask(goal, tab_ids)
                       : service_->CreateSelectedResearchTask(goal, tab_ids);
      if (!task) {
        last_error_ = "无法创建所选标签任务，请核对网页、目标及模型配置";
      } else {
        active_task_id_ = task->id();
        ObserveTask(task);
      }
    }
  }
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::ShowProtection() {
#if BUILDFLAG(IS_ANDROID)
  // 只导航发起调用的助手页，避免返回设置时反复增加标签或替换其他标签。
  auto* contents = ui_ ? ui_->web_ui()->GetWebContents() : nullptr;
  if (contents && contents->GetBrowserContext() == profile_) {
    contents->GetController().LoadURL(
        GURL("chrome://aegis/"), content::Referrer(),
        ui::PAGE_TRANSITION_AUTO_TOPLEVEL, std::string());
  }
#else
  auto* list = browser_ ? TabListInterface::From(browser_) : nullptr;
  if (list && browser_->GetProfile() == profile_) {
    list->OpenTab(GURL("chrome://settings/aegisPrivacy"),
                  list->GetTabCount(), true);
  }
#endif
}

void AegisAgentPageHandler::OpenResearchSource(
    const std::string& id,
    uint32_t source_index,
    OpenResearchSourceCallback callback) {
  const auto* record = service_ && service_->IsEnabled()
                           ? service_->GetResearchRecord(id)
                           : nullptr;
  const auto* sources = record ? record->FindList("sources") : nullptr;
  if (!sources || source_index >= sources->size() || !browser_ ||
      browser_->GetProfile() != profile_) {
    std::move(callback).Run(false);
    return;
  }
  const auto& source = (*sources)[source_index].GetDict();
  GURL url(*source.FindString("url"));
  const auto& excerpt = *source.FindString("excerpt");
  if (!excerpt.empty()) {
    // 文本片段保留在浏览器内，不把摘录加入发往站点的查询参数。
    const std::string fragment =
        ":~:text=" + base::EscapeQueryParamValue(excerpt, false);
    GURL::Replacements replacement;
    replacement.SetRefStr(fragment);
    url = url.ReplaceComponents(replacement);
  }
  const bool allowed =
      url.SchemeIsHTTPOrHTTPS() && !url.has_username() && !url.has_password();
  std::move(callback).Run(allowed && OpenAutomaticTaskTab(browser_, url));
}

void AegisAgentPageHandler::ReviewResearchSource(
    const std::string& id,
    uint32_t source_index,
    ReviewResearchSourceCallback callback) {
  auto* tab = ContentTab(browser_);
  if (!service_ || !tab || tab->GetProfile() != profile_ ||
      !tab->GetContents() || tab->GetContents()->IsLoading()) {
    std::move(callback).Run("unavailable");
    return;
  }
  service_->ReviewResearchSource(
      id, source_index, tab->GetHandle().raw_value(),
      base::BindOnce([](ReviewResearchSourceCallback done,
                        std::string status) { std::move(done).Run(status); },
                     std::move(callback)));
}

void AegisAgentPageHandler::SaveResearch(const std::string& task_id,
                                         SaveResearchCallback callback) {
  if (!service_) {
    std::move(callback).Run("research_unavailable");
    return;
  }
  service_->SaveResearch(
      task_id,
      base::BindOnce([](SaveResearchCallback done,
                        std::string error) { std::move(done).Run(error); },
                     std::move(callback)));
}

void AegisAgentPageHandler::ListSavedResearch(
    ListSavedResearchCallback callback) {
  if (!service_ || !profile_) {
    std::move(callback).Run({}, false, "research_unavailable");
    return;
  }
  service_->LoadSavedResearch(base::BindOnce(
      [](bool session_only, ListSavedResearchCallback done,
         base::ListValue values, std::string error) {
        std::vector<aegis_agent::mojom::SavedResearchPtr> records;
        for (const auto& value : values) {
          const auto& record = value.GetDict();
          auto item = aegis_agent::mojom::SavedResearch::New();
          item->id = *record.FindString("id");
          item->goal = *record.FindString("goal");
          item->summary = *record.FindString("summary");
          item->outcome = *record.FindString("outcome");
          item->created_ms = *record.FindString("created_ms");
          for (const auto& entry : *record.FindList("sources")) {
            const auto& source = entry.GetDict();
            auto converted = aegis_agent::mojom::ResearchSource::New();
            converted->url = *source.FindString("url");
            converted->title = *source.FindString("title");
            converted->excerpt = *source.FindString("excerpt");
            converted->captured_ms = *source.FindString("captured_ms");
            converted->available = *source.FindBool("available");
            item->sources.push_back(std::move(converted));
          }
          for (const auto& unfinished : *record.FindList("unfinished")) {
            item->unfinished.push_back(unfinished.GetString());
          }
          records.push_back(std::move(item));
        }
        std::move(done).Run(std::move(records), session_only, std::move(error));
      },
      profile_->IsOffTheRecord(), std::move(callback)));
}

void AegisAgentPageHandler::DeleteSavedResearch(
    const std::string& id,
    DeleteSavedResearchCallback callback) {
  if (!service_) {
    std::move(callback).Run("research_unavailable");
    return;
  }
  service_->DeleteSavedResearch(
      id, base::BindOnce([](DeleteSavedResearchCallback done,
                            std::string error) { std::move(done).Run(error); },
                         std::move(callback)));
}

void AegisAgentPageHandler::OpenVerifiedSource(
    const std::string& task_id,
    uint32_t source_index,
    OpenVerifiedSourceCallback callback) {
  const auto* result =
      service_ ? service_->GetCompletionSummary(task_id) : nullptr;
  const auto* task = service_ ? service_->GetTask(task_id) : nullptr;
  if (!result || !task || source_index >= result->source_urls.size() ||
      !browser_ || browser_->GetProfile() != profile_) {
    std::move(callback).Run(false);
    return;
  }
  const GURL url(result->source_urls[source_index]);
  const bool allowed = url.SchemeIsHTTPOrHTTPS() && !url.has_username() &&
                       !url.has_password() && task->scope().AllowsOrigin(url);
  std::move(callback).Run(allowed && OpenAutomaticTaskTab(browser_, url));
}

void AegisAgentPageHandler::ReviewDownload(const std::string& task_id,
                                           ReviewDownloadCallback callback) {
  if (!service_ || task_id != active_task_id_ || !browser_ ||
      browser_->GetProfile() != profile_) {
    std::move(callback).Run("unavailable", std::string());
    return;
  }
  service_->ReviewDownload(
      task_id, base::BindOnce(
                   [](ReviewDownloadCallback done, base::DictValue result) {
                     const auto* status = result.FindString("status");
                     const auto* hash = result.FindString("sha256");
                     std::move(done).Run(status ? *status : "unavailable",
                                         hash ? *hash : std::string());
                   },
                   std::move(callback)));
}

void AegisAgentPageHandler::GetSnapshot(GetSnapshotCallback callback) {
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::ConfigureModel(const std::string& provider,
                                           const std::string& base_url,
                                           const std::string& model,
                                           const std::string& api_key,
                                           bool clear_api_key,
                                           const std::string& expected_connection,
                                           ConfigureModelCallback callback) {
  last_error_.clear();
  aegis::AegisService* core_service = CoreServiceForProfile(profile_);
  if (!core_service) {
    last_error_ = "Model settings are unavailable for this profile";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  const auto expected = base::JSONReader::Read(expected_connection, base::JSON_PARSE_RFC);
  base::ListValue current;
  current.Append(core_service->ConfiguredModelProvider());
  current.Append(core_service->ConfiguredModelBaseUrl());
  current.Append(core_service->ConfiguredModelName());
  current.Append(base::NumberToString(core_service->ModelSettingsRevision()));
  if (!expected || !expected->is_list() || expected->GetList() != current) {
    last_error_ = "settings_changed";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  core_service->SetModelSettings(
      provider, base_url, model, api_key, clear_api_key,
      base::BindOnce(&AegisAgentPageHandler::OnModelConfigured,
                     weak_ptr_factory_.GetWeakPtr(), std::move(callback)));
}

void AegisAgentPageHandler::ConfigureTypeSafe(
    bool enabled,
    const std::string& api_key,
    bool clear_api_key,
    ConfigureTypeSafeCallback callback) {
  last_error_.clear();
  typesafe_settings_error_ =
      aegis_agent::mojom::TypeSafeSettingsError::kNone;
  aegis::AegisService* core_service = CoreServiceForProfile(profile_);
  if (!core_service) {
    last_error_ = "TypeSafe settings are unavailable for this profile";
    typesafe_settings_error_ =
        aegis_agent::mojom::TypeSafeSettingsError::kValidation;
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  // Replacing or disabling the independent credential immediately revokes any
  // in-flight routing request before OSCrypt work completes.
  if (service_) {
    service_->CancelPendingGoalRouting();
  }
  core_service->SetTypeSafeGoalRoutingSettings(
      enabled, api_key, clear_api_key,
      base::BindOnce(&AegisAgentPageHandler::OnTypeSafeConfigured,
                     weak_ptr_factory_.GetWeakPtr(), std::move(callback)));
}

void AegisAgentPageHandler::ConfigureModelRouting(
    aegis_agent::mojom::ModelSelectionMode mode,
    std::vector<aegis_agent::mojom::ModelPoolEntryPtr> model_pool,
    int32_t expected_revision,
    ConfigureModelRoutingCallback callback) {
  last_error_.clear();
  aegis::AegisService* core_service = CoreServiceForProfile(profile_);
  const auto converted_mode = ConvertModelSelectionMode(mode);
  if (!core_service || !converted_mode || model_pool.size() > 8u) {
    last_error_ = "Agent model routing settings are invalid";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  if (expected_revision != core_service->AgentModelCatalogRevision()) {
    last_error_ = "settings_changed";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  std::vector<aegis::agent::AgentModelCatalogEntry> catalog;
  catalog.reserve(model_pool.size());
  for (const auto& item : model_pool) {
    auto entry = ReadModelPoolEntry(item);
    if (!entry) {
      last_error_ = "Agent model routing settings are invalid";
      std::move(callback).Run(BuildSnapshot());
      return;
    }
    catalog.push_back(std::move(*entry));
  }
  if (!core_service->SetAgentModelRoutingSettings(
          *converted_mode, std::move(catalog), &last_error_)) {
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  PushSnapshot();
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::ListModels(const std::string& provider,
                                       const std::string& base_url,
                                       const std::string& api_key,
                                       ListModelsCallback callback) {
  aegis::AegisService* core_service = CoreServiceForProfile(profile_);
  if (!core_service) {
    std::move(callback).Run(
        false, "Model discovery is unavailable for this profile", {});
    return;
  }
  core_service->ListModels(
      provider, base_url, api_key,
      base::BindOnce(&AegisAgentPageHandler::OnModelsListed,
                     weak_ptr_factory_.GetWeakPtr(), std::move(callback)));
}

void AegisAgentPageHandler::CreateTask(
    const std::string& goal,
    aegis_agent::mojom::AgentMode mode,
    aegis_agent::mojom::Workflow workflow,
    const std::vector<std::string>& approved_origins,
    int32_t schedule_interval_minutes,
    CreateTaskCallback callback) {
  last_error_.clear();
  // 运行任务不能代替用户在设置中对助手的明确授权。
  if (!profile_ || !profile_->GetPrefs() ||
      !profile_->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled)) {
    last_error_ = "Browser Agent is disabled";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  service_ =
      profile_ ? aegis::agent::AegisAgentServiceFactory::GetForProfile(profile_)
               : nullptr;
  ObserveService(service_);
  const std::optional<AgentMode> converted_mode = ConvertMode(mode);
  const std::optional<AgentWorkflowKind> converted_workflow =
      ConvertWorkflow(workflow);
  std::optional<std::vector<url::Origin>> requested_origins;
  if (!approved_origins.empty()) {
    requested_origins = ParseApprovedOrigins(approved_origins);
  }
  const bool invalid_explicit_origins =
      !approved_origins.empty() && !requested_origins;
  std::string resolved_goal =
      converted_mode ? BindScheduleToGoal(goal, schedule_interval_minutes)
                     : goal;
  if (!service_ || !service_->IsEnabled()) {
    last_error_ = "Browser Agent is disabled";
  } else if (!converted_mode || !converted_workflow || goal.empty() ||
             resolved_goal.size() > 4096u || invalid_explicit_origins ||
             !IsValidSchedule(*converted_mode, schedule_interval_minutes)) {
    last_error_ = "Task input is invalid";
  } else {
    const AgentWorkflowKind resolved_workflow =
        aegis::agent::ConstrainWorkflowToUserIntent(resolved_goal,
                                                    *converted_workflow);
    const std::optional<GURL> explicit_url = ExplicitUrlFromGoal(resolved_goal);
    const bool use_current_page =
        !requested_origins && !explicit_url &&
        (aegis::agent::AgentGoalRefersToCurrentPage(resolved_goal) ||
         resolved_workflow == AgentWorkflowKind::kPageInteraction);
    const bool browser_only = !requested_origins && !explicit_url &&
                              !use_current_page &&
                              !WorkflowNeedsWebTarget(resolved_workflow);
    if (!requested_origins && !explicit_url && !use_current_page &&
        !browser_only) {
      service_->RouteGoal(
          resolved_goal, resolved_workflow,
          base::BindOnce(&AegisAgentPageHandler::OnGoalRouted,
                         weak_ptr_factory_.GetWeakPtr(), resolved_goal,
                         *converted_mode, std::move(requested_origins),
                         std::move(callback)));
      return;
    }
    CreateResolvedTask(std::move(resolved_goal), *converted_mode,
                       resolved_workflow, std::move(requested_origins),
                       explicit_url, browser_only, use_current_page,
                       ModelRequirementsForWorkflow(resolved_workflow),
                       /*route_was_required=*/false,
                       std::move(callback));
    return;
  }
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::OnGoalRouted(
    std::string goal,
    AgentMode mode,
    std::optional<std::vector<url::Origin>> requested_origins,
    CreateTaskCallback callback,
    bool ok,
    std::string error,
    std::optional<aegis::agent::AgentGoalRoute> route) {
  if (!ok || !route) {
    last_error_ = !error.empty() ? std::move(error)
                                 : "AI could not understand the browser goal";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  *route =
      aegis::agent::ConstrainGoalRouteToUserIntent(goal, std::move(*route));
  std::optional<GURL> routed_url;
  bool browser_only = false;
  bool use_current_page = false;
  switch (route->entry_kind) {
    case aegis::agent::AgentGoalEntryKind::kBrowserOnly:
      // browser_only means no new navigation. Native browser-data workflows
      // need no page origin; all other workflows bind the public content tab
      // that was active when the user opened Agent.
      browser_only = route->workflow == AgentWorkflowKind::kBrowserSteward;
      use_current_page = !browser_only;
      break;
    case aegis::agent::AgentGoalEntryKind::kOpenUrl:
      routed_url = GURL(route->target);
      break;
    case aegis::agent::AgentGoalEntryKind::kWebSearch:
      routed_url = SearchUrlForQuery(profile_, route->target);
      break;
  }
  if (!browser_only && !use_current_page && !routed_url) {
    last_error_ = "AI selected a browser target that could not be opened";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  CreateResolvedTask(std::move(goal), mode, route->workflow,
                     std::move(requested_origins), std::move(routed_url),
                     browser_only, use_current_page,
                     service_->LastGoalModelRequirements(),
                     /*route_was_required=*/true,
                     std::move(callback));
}

void AegisAgentPageHandler::CreateResolvedTask(
    std::string goal,
    AgentMode mode,
    AgentWorkflowKind workflow,
    std::optional<std::vector<url::Origin>> requested_origins,
    std::optional<GURL> routed_url,
    bool browser_only,
    bool use_current_page,
    AgentModelRequirements model_requirements,
    bool route_was_required,
    CreateTaskCallback callback) {
  if (aegis::agent::AgentBrowserGoalNeedsClarification(goal, workflow)) {
    last_error_ = "browser goal needs an explicit target";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  std::string model_route_error;
  const std::optional<aegis::agent::AgentModelRoutePlan> model_route =
      service_ ? service_->SelectModelRoute(model_requirements,
                                            &model_route_error)
               : std::nullopt;
  if (!model_route) {
    last_error_ = model_route_error.empty()
                      ? "No authorized Agent model is available"
                      : std::move(model_route_error);
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  tabs::TabInterface* tab = ContentTab(browser_);
  GURL task_url = tab ? tab->GetURL() : GURL();
  std::optional<std::vector<url::Origin>> origins;
  if (use_current_page) {
    if (!tab || !task_url.is_valid() || !task_url.SchemeIsHTTPOrHTTPS()) {
      last_error_ = "The current public page is unavailable for this task";
      std::move(callback).Run(BuildSnapshot());
      return;
    }
    origins = AutomaticTaskOrigins(task_url);
  } else if (browser_only) {
    origins.emplace();
    if (tab && aegis::agent::AgentGoalRequestsWorkspaceRestore(goal)) {
      // 恢复会重新导航；范围来自浏览器已有标签，不接受模型发明来源。
      *origins = aegis::agent::WorkspaceRestoreOrigins(
          profile_, browser_, tab->GetHandle().raw_value(),
          aegis::agent::AgentGoalRequestsWindowTabMetadata(goal) &&
              !profile_->IsOffTheRecord());
    }
  } else {
    const bool use_approved_current_page =
        tab && requested_origins &&
        IncludesOrigin(*requested_origins, tab->GetURL());
    if (!use_approved_current_page) {
      std::optional<GURL> target =
          requested_origins
              ? std::make_optional(requested_origins->front().GetURL())
              : std::move(routed_url);
      tab = target ? OpenAutomaticTaskTab(browser_, *target) : nullptr;
      if (tab) {
        task_url = *target;
      }
    }
    if (requested_origins) {
      origins = std::move(requested_origins);
    } else if (tab && task_url.is_valid() && task_url.SchemeIsHTTPOrHTTPS()) {
      origins = AutomaticTaskOrigins(task_url);
    }
  }
  if (!tab || !origins) {
    last_error_ = "A related page could not be opened for this task";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  std::optional<aegis::agent::AgentTaskScope> scope =
      mode == AgentMode::kAutomate
          ? aegis::agent::BuildAgentAutomationScope(
                workflow, std::move(*origins), {tab->GetHandle().raw_value()},
                model_route->primary)
          : aegis::agent::BuildAgentWorkflowScope(
                workflow, std::move(*origins), {tab->GetHandle().raw_value()},
                model_route->primary);
  if (scope) {
    scope->model_fallback_destination = model_route->fallback;
    scope->model_selection_mode = model_route->mode;
    scope->model_catalog_revision = model_route->catalog_revision;
    scope->model_generation_profile = model_route->primary_profile;
    scope->fallback_generation_profile = model_route->fallback_profile;
    scope->model_token_prices = model_route->primary_token_prices;
    scope->fallback_token_prices = model_route->fallback_token_prices;
  }
  if (scope && workflow == AgentWorkflowKind::kSafeDownload &&
      !aegis::agent::AgentGoalRequestsDownloadTransfer(goal)) {
    // 找链接与核对来源不授权下载、打开文件或点击网页。
    scope->allowed_tools = {"page.observe", "page.extract", "page.wait",
                            "download.find_official", "download.list"};
  }
  if (scope && browser_only &&
      aegis::agent::AgentGoalRequestsWindowTabMetadata(goal) && browser_ &&
      browser_->GetProfile() == profile_ && !profile_->IsOffTheRecord() &&
      browser_->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
      !browser_->IsDeleteScheduled()) {
    scope->tab_metadata_window_id = browser_->GetSessionID().id();
  }
  aegis::agent::AgentModelRoutingMetrics routing_metrics =
      service_->CurrentGoalRoutingMetrics(route_was_required);
  routing_metrics.primary_model_cost_microusd_per_million_tokens =
      model_route->primary_cost_microusd_per_million_tokens;
  routing_metrics.fallback_model_cost_microusd_per_million_tokens =
      model_route->fallback_cost_microusd_per_million_tokens;
  AgentTask* task =
      scope ? service_->CreateTask(std::move(goal), mode, std::move(*scope),
                                   std::move(routing_metrics),
                                   route_was_required)
            : nullptr;
  if (!task) {
    last_error_ = "Task scope could not be created";
  } else {
    service_->ClearPendingInvocationContext();
    active_task_id_ = task->id();
    ObserveTask(task);
  }
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::RequestPlan(const std::string& task_id,
                                        RequestPlanCallback callback) {
  last_error_.clear();
  AgentTask* task = service_ ? service_->GetTask(task_id) : nullptr;
  if (!task) {
    last_error_ = "Task is unavailable";
  } else {
    active_task_id_ = task_id;
    ObserveTask(task);
    service_->RequestPlan(
        task_id, base::BindOnce(&AegisAgentPageHandler::OnPlanReady,
                                weak_ptr_factory_.GetWeakPtr(), task_id));
  }
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::ConsentAndRun(const std::string& task_id,
                                          ConsentAndRunCallback callback) {
  last_error_.clear();
  AgentTask* task = service_ ? service_->GetTask(task_id) : nullptr;
  bool ready = false;
  if (task && task->state() == AgentTaskState::kAwaitingTaskConsent) {
    ready = service_->GrantTaskConsent(task_id);
  } else if (task && task->state() == AgentTaskState::kRecovering) {
    ready = service_->GrantRecoveryConsent(task_id);
  } else if (task && task->state() == AgentTaskState::kRunning) {
    ready = true;
  }
  if (!ready) {
    last_error_ = "Task is not ready to run";
  } else {
    active_task_id_ = task_id;
    ObserveTask(task);
    service_->RunTask(task_id,
                      base::BindOnce(&AegisAgentPageHandler::OnRunFinished,
                                     weak_ptr_factory_.GetWeakPtr(), task_id));
  }
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::Pause(const std::string& task_id,
                                  PauseCallback callback) {
  last_error_ = service_ && service_->PauseTask(task_id)
                    ? std::string()
                    : "Task could not be paused";
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::Resume(const std::string& task_id,
                                   ResumeCallback callback) {
  last_error_ = service_ && service_->ResumeTask(task_id)
                    ? std::string()
                    : "Task could not be resumed";
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::TakeOver(const std::string& task_id,
                                     TakeOverCallback callback) {
  last_error_ = service_ && service_->BeginUserTakeover(task_id)
                    ? std::string()
                    : "User takeover could not begin";
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::FinishTakeOver(const std::string& task_id,
                                           bool completed,
                                           FinishTakeOverCallback callback) {
  const AgentTask* task = service_ ? service_->GetTask(task_id) : nullptr;
  bool ok = false;
  if (task && task->state() == AgentTaskState::kUserTakeover) {
    ok = service_->CompleteFinalUserTakeover(task_id, completed);
    if (!ok && !completed) {
      ok = service_->CancelTask(task_id);
    } else if (!ok) {
      ok = service_->FinishUserTakeover(task_id);
    }
  }
  last_error_ = ok ? std::string() : "User takeover could not be finished";
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::Stop(const std::string& task_id,
                                 StopCallback callback) {
  last_error_ = service_ && service_->CancelTask(task_id)
                    ? std::string()
                    : "Task could not be stopped";
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::Approve(const std::string& task_id,
                                    const std::string& action_id,
                                    ApproveCallback callback) {
  const aegis::agent::AgentToolCall* pending =
      service_ ? service_->PendingAction(task_id) : nullptr;
  const bool exact = pending && pending->action_id == action_id;
  last_error_ = exact && service_->ApprovePendingAction(task_id)
                    ? std::string()
                    : "Exact action approval was rejected";
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::Undo(const std::string& task_id,
                                 UndoCallback callback) {
  if (!service_ || !service_->CanUndoLastBookmarkAction(task_id)) {
    last_error_ = "No browser-verified undo receipt is available";
    std::move(callback).Run(BuildSnapshot());
    return;
  }
  service_->UndoLastBookmarkAction(
      task_id, base::BindOnce(&AegisAgentPageHandler::OnUndoFinished,
                              weak_ptr_factory_.GetWeakPtr(), task_id,
                              std::move(callback)));
}

void AegisAgentPageHandler::SetMonitorPaused(
    const std::string& task_id,
    const std::string& monitor_id,
    bool paused,
    SetMonitorPausedCallback callback) {
  AgentTask* task = service_ ? service_->GetTask(task_id) : nullptr;
  const bool ok = task && task->mode() == AgentMode::kAutomate &&
                  service_->SetMonitorPaused(task_id, monitor_id, paused);
  last_error_ =
      ok ? std::string() : "Task-owned monitor state could not be changed";
  // Global monitor controls do not change the selected task subscription.
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::CheckMonitorNow(const std::string& task_id,
                                            const std::string& monitor_id,
                                            CheckMonitorNowCallback callback) {
  AgentTask* task = service_ ? service_->GetTask(task_id) : nullptr;
  const bool ok = task && service_->CheckMonitorNow(task_id, monitor_id);
  last_error_ = ok ? std::string() : "monitor immediate check unavailable";
  // Global monitor controls do not change the selected task subscription.
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::DeleteMonitor(const std::string& task_id,
                                          const std::string& monitor_id,
                                          DeleteMonitorCallback callback) {
  AgentTask* task = service_ ? service_->GetTask(task_id) : nullptr;
  const bool ok = task && task->mode() == AgentMode::kAutomate &&
                  service_->RemoveMonitor(task_id, monitor_id);
  last_error_ = ok ? std::string() : "Task-owned monitor could not be deleted";
  // Global monitor controls do not change the selected task subscription.
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::OnAgentTaskStateChanged(
    const std::string& task_id,
    const aegis::agent::AgentTaskEvent& event) {
  if (task_id == active_task_id_) {
    PushSnapshot();
  }
}

void AegisAgentPageHandler::OnPlanReady(const std::string& task_id,
                                        bool ok,
                                        std::string error) {
  if (task_id != active_task_id_) {
    return;
  }
  last_error_ = ok ? std::string() : std::move(error);
  PushSnapshot();
}

void AegisAgentPageHandler::OnModelConfigured(ConfigureModelCallback callback,
                                              bool ok,
                                              std::string error) {
  last_error_ = ok ? std::string() : std::move(error);
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::OnTypeSafeConfigured(
    ConfigureTypeSafeCallback callback,
    bool ok,
    std::string error,
    aegis::TypeSafeSettingsError error_type) {
  last_error_ = ok ? std::string() : std::move(error);
  typesafe_settings_error_ = ConvertTypeSafeSettingsError(error_type);
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::OnModelsListed(ListModelsCallback callback,
                                           bool ok,
                                           std::string error,
                                           std::vector<std::string> models) {
  std::move(callback).Run(ok, std::move(error), std::move(models));
}

void AegisAgentPageHandler::OnRunFinished(
    const std::string& task_id,
    bool ok,
    std::string error,
    std::optional<aegis::agent::AgentCompletionSummary> completion) {
  if (task_id != active_task_id_) {
    return;
  }
  last_error_ = ok ? std::string() : std::move(error);
  PushSnapshot();
}

void AegisAgentPageHandler::OnUndoFinished(
    const std::string& task_id,
    UndoCallback callback,
    aegis::agent::AgentToolResult result) {
  if (task_id == active_task_id_) {
    last_error_ = result.ok ? std::string() : std::move(result.message);
  }
  std::move(callback).Run(BuildSnapshot());
}

void AegisAgentPageHandler::OnAgentServiceSnapshotChanged() {
  PushSnapshot();
}

void AegisAgentPageHandler::ObserveService(
    aegis::agent::AegisAgentService* service) {
  if (service_observation_.GetSource() == service) {
    return;
  }
  service_observation_.Reset();
  if (service) {
    service_observation_.Observe(service);
  }
}

void AegisAgentPageHandler::ObserveTask(AgentTask* task) {
  if (task_observation_.GetSource() == task) {
    if (!task) {
      active_task_id_.clear();
    }
    return;
  }
  task_observation_.Reset();
  if (task) {
    task_observation_.Observe(task);
    active_task_id_ = task->id();
  } else {
    active_task_id_.clear();
  }
}

void AegisAgentPageHandler::PushSnapshot() {
  if (page_.is_bound()) {
    page_->OnSnapshotChanged(BuildSnapshot());
  }
}

aegis_agent::mojom::TaskSnapshotPtr AegisAgentPageHandler::BuildSnapshot() {
  auto snapshot = aegis_agent::mojom::TaskSnapshot::New();
  snapshot->research_session_only = profile_ && profile_->IsOffTheRecord();
  snapshot->feature_enabled =
      base::FeatureList::IsEnabled(aegis::features::kAegisAgent);
  snapshot->agent_enabled =
      profile_ && profile_->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled);
  aegis::AegisService* core_service = CoreServiceForProfile(profile_);
  if (core_service) {
    snapshot->model_provider = core_service->ConfiguredModelProvider();
    snapshot->model_base_url = core_service->ConfiguredModelBaseUrl();
    snapshot->model_name = core_service->ConfiguredModelName();
    snapshot->model_connection_revision = base::NumberToString(core_service->ModelSettingsRevision());
    snapshot->model_key_configured = core_service->HasModelApiKey(
        snapshot->model_provider, snapshot->model_base_url);
    snapshot->model_selection_mode = ConvertModelSelectionMode(
        core_service->ConfiguredAgentModelSelectionMode());
    snapshot->model_catalog_revision =
        core_service->AgentModelCatalogRevision();
    for (const auto& entry : core_service->AgentModelCatalog()) {
      snapshot->model_pool.push_back(BuildModelPoolEntry(entry));
    }
    snapshot->typesafe_enabled =
        core_service->IsTypeSafeGoalRoutingEnabled();
    snapshot->typesafe_key_configured = core_service->HasTypeSafeApiKey();
    PrefService* prefs = profile_->GetPrefs();
    const std::optional<aegis::ModelProvider> provider =
        aegis::ParseModelProvider(snapshot->model_provider);
    const bool fixed_model_configured =
        HasUserSetting(prefs, aegis::prefs::kModelProvider) &&
        HasUserSetting(prefs, aegis::prefs::kModelBaseUrl) &&
        HasUserSetting(prefs, aegis::prefs::kModelName) && provider &&
        core_service
            ->ResolveModelBaseUrl(snapshot->model_provider,
                                  snapshot->model_base_url)
            .has_value() &&
        aegis::IsValidModelName(*provider, snapshot->model_name);
    const bool automatic_model_configured =
        core_service->ConfiguredAgentModelSelectionMode() !=
            aegis::agent::AgentModelSelectionMode::kFixed &&
        std::ranges::any_of(
            core_service->AgentModelCatalog(),
            [core_service](const aegis::agent::AgentModelCatalogEntry& entry) {
              const bool local_only =
                  core_service->ConfiguredAgentModelSelectionMode() ==
                  aegis::agent::AgentModelSelectionMode::kLocalOnly;
              return entry.enabled && entry.authorized &&
                     entry.supports_tool_calls &&
                     (!local_only ||
                      entry.destination.kind !=
                          aegis::agent::AgentModelDestination::Kind::kCloud);
            });
    snapshot->model_configured =
        fixed_model_configured || automatic_model_configured;
  }
  snapshot->typesafe_settings_error = typesafe_settings_error_;
  tabs::TabInterface* tab = ContentTab(browser_);
  if (tab) {
    snapshot->active_tab_id = tab->GetHandle().raw_value();
  }
  if (tab && tab->GetURL().is_valid() && tab->GetURL().SchemeIsHTTPOrHTTPS()) {
    snapshot->active_origin = url::Origin::Create(tab->GetURL()).Serialize();
    if (service_) {
      const aegis::agent::AgentInvocationContext* invocation =
          service_->PendingInvocationContext();
      if (invocation && invocation->tab_id == snapshot->active_tab_id) {
        snapshot->invocation_context = invocation->display;
        snapshot->suggested_goal = invocation->suggested_goal;
      }
    }
  }
  snapshot->state = "idle";
  snapshot->last_error = last_error_;
  if (service_) {
    snapshot->goal_route_observations_json =
        service_->UnboundGoalRouteObservationsJson();
    for (const aegis::agent::AgentMonitorDefinition& monitor :
         service_->GetAllMonitors()) {
      auto value = aegis_agent::mojom::MonitorSummary::New();
      value->monitor_id = monitor.monitor_id;
      value->task_id = monitor.task_id;
      value->kind = MonitorKindName(monitor.kind);
      value->origin = monitor.origin.Serialize();
      value->target_hash = monitor.target_hash;
      value->interval =
          base::NumberToString(monitor.interval.InMinutes()) + " min";
      value->next_run = base::NumberToString(
          monitor.next_run.InMillisecondsFSinceUnixEpoch());
      value->paused = !monitor.enabled;
      value->session_only = monitor.session_only;
      value->failures = monitor.consecutive_failures;
      value->last_check_status = static_cast<int>(monitor.last_check_status);
      value->last_http_status = monitor.last_http_status;
      value->change_summary =
          aegis::agent::ReadAgentMonitorSummary(monitor.last_observation);
      value->change_summary_partial =
          aegis::agent::IsPartialAgentMonitorSummary(monitor.last_observation);
      snapshot->monitors.push_back(std::move(value));
    }
  }

  AgentTask* task = service_ && !active_task_id_.empty()
                        ? service_->GetTask(active_task_id_)
                        : nullptr;
  if (!task && service_) {
    task = service_->MostRecentTask();
    ObserveTask(task);
  }
  snapshot->research_save_available =
      task && service_->GetResearchRecord(task->id());
  if (!task) {
    return snapshot;
  }
  snapshot->task_id = task->id();
  snapshot->routing_observations_json = ExportRoutingObservations(*task);
  snapshot->state = aegis::agent::AgentTaskStateToString(task->state());
  snapshot->mode = ModeName(task->mode());
  snapshot->goal = task->goal();
  for (const auto [name, value] : service_->GetDownloadEvidence(task->id())) {
    auto field = aegis_agent::mojom::DownloadEvidenceField::New();
    field->name = name;
    field->value = value.GetString();
    snapshot->download_evidence.push_back(std::move(field));
  }
  snapshot->undo_available = service_->CanUndoLastBookmarkAction(task->id());

  if (const aegis::agent::AgentTaskPlan* plan = service_->GetPlan(task->id())) {
    auto plan_value = aegis_agent::mojom::PlanSummary::New();
    plan_value->summary = plan->summary;
    AgentRiskLevel max_risk = service_->TaskMaxRisk(task->id());
    for (const url::Origin& origin : plan->scope.allowed_origins) {
      plan_value->origins.push_back(origin.Serialize());
    }
    for (AgentDataClass data_class : plan->scope.allowed_data_classes) {
      plan_value->data_classes.push_back(DataClassName(data_class));
    }
    for (const std::string& tool : plan->scope.allowed_tools) {
      plan_value->tools.push_back(tool);
    }
    for (const aegis::agent::AgentPlanStep& step : plan->steps) {
      auto step_value = aegis_agent::mojom::PlanStep::New();
      step_value->step_id = step.step_id;
      step_value->title = step.title;
      step_value->tool_name = step.tool_name;
      step_value->risk = RiskName(step.risk);
      max_risk = std::max(max_risk, step.risk);
      plan_value->steps.push_back(std::move(step_value));
    }
    plan_value->max_tabs = plan->scope.budgets.max_tabs;
    plan_value->max_tool_calls = plan->scope.budgets.max_tool_calls;
    plan_value->max_model_calls = plan->scope.budgets.max_model_calls;
    plan_value->max_network_requests = plan->scope.budgets.max_network_requests;
    plan_value->max_duration =
        base::NumberToString(plan->scope.budgets.max_duration.InMinutes()) +
        " min";
    plan_value->provider = plan->scope.model_destination.provider;
    plan_value->model = plan->scope.model_destination.model;
    plan_value->destination =
        plan->scope.model_destination.kind ==
                aegis::agent::AgentModelDestination::Kind::kLoopback
            ? "loopback"
            : "cloud";
    plan_value->model_selection_mode =
        ConvertModelSelectionMode(plan->scope.model_selection_mode);
    if (plan->scope.model_fallback_destination) {
      plan_value->fallback_provider =
          plan->scope.model_fallback_destination->provider;
      plan_value->fallback_model =
          plan->scope.model_fallback_destination->model;
      plan_value->fallback_destination =
          plan->scope.model_fallback_destination->kind ==
                  aegis::agent::AgentModelDestination::Kind::kLoopback
              ? "loopback"
              : "cloud";
    }
    const auto& metrics = task->model_routing_metrics();
    const auto& effective_profile =
        metrics.fallback_used ? plan->scope.fallback_generation_profile
                              : plan->scope.model_generation_profile;
    plan_value->reasoning_effort = effective_profile.effort;
    plan_value->max_output_tokens = effective_profile.max_output_tokens;
    plan_value->typesafe_outcome = metrics.typesafe_outcome;
    plan_value->typesafe_model = metrics.typesafe_model;
    plan_value->typesafe_decisions = metrics.typesafe_decisions;
    plan_value->typesafe_input_tokens = metrics.typesafe_input_tokens;
    plan_value->typesafe_output_tokens = metrics.typesafe_output_tokens;
    plan_value->typesafe_latency_ms =
        base::NumberToString(metrics.typesafe_latency_ms);
    plan_value->fallback_used = metrics.fallback_used;
    plan_value->model_input_tokens =
        base::NumberToString(metrics.model_input_tokens);
    plan_value->model_output_tokens =
        base::NumberToString(metrics.model_output_tokens);
    plan_value->model_latency_ms =
        base::NumberToString(metrics.model_latency_ms);
    FillRoutingCost(task, metrics, plan_value.get());
    plan_value->routing_observations_json = snapshot->routing_observations_json;
    plan_value->max_risk = RiskName(max_risk);
    snapshot->plan = std::move(plan_value);
  }

  if (const aegis::agent::AgentCompletionSummary* completion =
          service_->GetCompletionSummary(task->id())) {
    snapshot->result_summary = completion->summary;
    snapshot->result_outcome = completion->outcome;
    snapshot->result_sources = completion->source_urls;
    auto* list = browser_ && browser_->GetProfile() == profile_
                     ? TabListInterface::From(browser_)
                     : nullptr;
    for (const auto& source : completion->source_urls) {
      std::string title;
      if (list) {
        for (auto* source_tab : list->GetAllTabs()) {
          if (source_tab->GetProfile() == profile_ &&
              task->AllowsTab(source_tab->GetHandle().raw_value()) &&
              source_tab->GetURL() == GURL(source)) {
            title = aegis::agent::BoundedAgentObservationText(
                base::UTF16ToUTF8(source_tab->GetTitle()), 256);
            break;
          }
        }
      }
      snapshot->result_source_titles.push_back(std::move(title));
    }
    snapshot->unfinished_items = completion->unfinished_items;
  }

  if (const aegis::agent::AgentToolCall* pending =
          service_->PendingAction(task->id())) {
    auto approval = aegis_agent::mojom::PendingApproval::New();
    approval->action_id = pending->action_id;
    approval->tool_name = pending->tool_name;
    approval->origin =
        pending->committed_url.is_valid()
            ? url::Origin::Create(pending->committed_url).Serialize()
            : std::string();
    const aegis::agent::AgentToolDescriptor* descriptor =
        service_->tool_registry().Find(pending->tool_name);
    const auto risk = service_->ToolCallRisk(task->id(), *pending);
    approval->risk = RiskName(risk);
    approval->data_source_origins = service_->ObservedSourceOrigins(task->id());
    if (const auto* target = pending->arguments.FindString("url")) {
      approval->target_url = GURL(*target).spec();
      approval->origin = url::Origin::Create(GURL(*target)).Serialize();
    }
    approval->target_description =
        service_->DescribeClickTarget(task->id(), *pending);
    approval->is_data_transfer =
        risk == aegis::agent::AgentRiskLevel::kR2ExternalSideEffect &&
        (!approval->target_url.empty() || pending->tool_name == "page.click" ||
         pending->tool_name == "page.type" ||
         pending->tool_name == "page.select" ||
         pending->tool_name == "page.webmcp.invoke" ||
         pending->tool_name == "form.fill");
    if (!base::JSONWriter::Write(pending->arguments,
                                 &approval->argument_summary)) {
      approval->argument_summary = "{}";
    }
    approval->action_fingerprint =
        aegis::agent::AgentPolicyBroker::ActionHash(*pending);
    approval->requires_user_takeover =
        descriptor &&
        descriptor->risk == aegis::agent::AgentRiskLevel::kR3UserTakeover;
    if (pending->tool_name == "shopping.prepare_checkout") {
      auto checkout = aegis_agent::mojom::CheckoutSummary::New();
      const auto string_argument = [&](std::string_view key) {
        const std::string* value = pending->arguments.FindString(key);
        return value ? *value : std::string();
      };
      const auto integer_argument = [&](std::string_view key) {
        return pending->arguments.FindInt(key).value_or(0);
      };
      checkout->merchant = string_argument("merchant");
      checkout->product = string_argument("product");
      checkout->quantity = integer_argument("quantity");
      checkout->unit_price_minor_units =
          base::NumberToString(integer_argument("unit_price_minor_units"));
      checkout->shipping_minor_units =
          base::NumberToString(integer_argument("shipping_minor_units"));
      checkout->tax_minor_units =
          base::NumberToString(integer_argument("tax_minor_units"));
      checkout->discount_minor_units =
          base::NumberToString(integer_argument("discount_minor_units"));
      checkout->total_minor_units =
          base::NumberToString(integer_argument("total_minor_units"));
      checkout->currency = string_argument("currency");
      checkout->delivery_summary = string_argument("delivery_summary");
      checkout->return_summary = string_argument("return_summary");
      const base::ListValue* source_nodes =
          pending->arguments.FindList("source_node_ids");
      checkout->source_node_count =
          source_nodes ? static_cast<int32_t>(source_nodes->size()) : 0;
      checkout->observation_fingerprint =
          string_argument("observation_fingerprint");
      approval->checkout = std::move(checkout);
    }
    snapshot->pending_approval = std::move(approval);
  }

  const auto& events = task->events();
  const size_t first = events.size() > 50u ? events.size() - 50u : 0u;
  for (size_t index = first; index < events.size(); ++index) {
    const aegis::agent::AgentTaskEvent& event = events[index];
    auto event_value = aegis_agent::mojom::TimelineEvent::New();
    event_value->title = event.title.empty()
                             ? aegis::agent::AgentTaskStateToString(event.to)
                             : event.title;
    event_value->detail = event.reason;
    event_value->timestamp =
        base::NumberToString(event.timestamp.InMillisecondsFSinceUnixEpoch());
    event_value->status =
        aegis::agent::IsTerminalState(event.to) ? "terminal" : "active";
    snapshot->timeline.push_back(std::move(event_value));
  }

  return snapshot;
}
