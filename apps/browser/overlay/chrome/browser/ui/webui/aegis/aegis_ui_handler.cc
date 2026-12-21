// Copyright 2026 GCSA
// Intended path: chrome/browser/ui/webui/aegis/aegis_ui_handler.cc

#include "chrome/browser/ui/webui/aegis/aegis_ui_handler.h"

#include "content/public/browser/navigation_handle.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>

#include "base/base64.h"
#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "base/unguessable_token.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/aegis_download_prefs.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/aegis_service_factory.h"
#if BUILDFLAG(IS_MAC)
// Access 选项桥仅在 macOS 构建，依赖在 BUILD.gn 的 is_mac 分支声明。
#include "chrome/browser/aegis/access/access_build_channel.h"  // nogncheck
#include "chrome/browser/aegis/access/access_options_service.h"  // nogncheck
#include "chrome/browser/aegis/access/access_site_proxy_bubble_controller.h"
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "chrome/browser/aegis/aegis_torrent_client.h"
#endif
#include "chrome/browser/aegis/agent/aegis_agent_service.h"
#include "chrome/browser/aegis/agent/aegis_agent_service_factory.h"
#include "chrome/browser/aegis/metalink_download_verifier.h"
#include "chrome/browser/aegis/metalink_parser.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/download/download_prefs.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis/aegis_capture_handler.h"
#include "chrome/browser/tab_list/tab_list_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/profile_browser_collection.h"
#include "chrome/common/aegis/pref_names.h"
#include "chrome/common/webui_url_constants.h"
#if !BUILDFLAG(IS_ANDROID)
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
// GN 不解析上方的平台条件；此桌面头文件不会参与 Android 编译。
#include "chrome/browser/ui/side_panel/side_panel_entry.h"  // nogncheck
#include "chrome/browser/ui/side_panel/side_panel_ui.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#endif
#include "chrome/common/aegis/features.h"
#include "chrome/common/chrome_render_frame.mojom.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/common/referrer.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_provider.h"
#include "ui/base/page_transition_types.h"
#include "url/gurl.h"
#include "url/origin.h"
#if !BUILDFLAG(IS_ANDROID)
#include "base/timer/timer.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/weak_document_ptr.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#endif

namespace {

constexpr base::TimeDelta kSummaryRequestTtl = base::Minutes(1);
constexpr base::TimeDelta kMetalinkRequestTtl = base::Minutes(1);
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
constexpr base::TimeDelta kTorrentRequestTtl = base::Minutes(1);
constexpr size_t kMaxTorrentBytes = 4 * 1024 * 1024;
constexpr size_t kMaxTorrentFiles = 2048;

#endif
#if BUILDFLAG(IS_MAC)
const char* AccessTestNodePreviewState(
    aegis::access::TestNodePreviewStatus status) {
  using Status = aegis::access::TestNodePreviewStatus;
  switch (status) {
    case Status::kPreview:
      return "preview";
    case Status::kNotAdmitted:
      return "notAdmitted";
    case Status::kInvalidShare:
      return "invalidShare";
    case Status::kUnsupportedOutbound:
      return "unsupportedOutbound";
    case Status::kInvalidImage:
      return "invalidImage";
    case Status::kNoQrCode:
      return "noQrCode";
    case Status::kMultipleQrCodes:
      return "multipleQrCodes";
    case Status::kCanceled:
      return "canceled";
    case Status::kBusy:
      return "busy";
    case Status::kSecureStorageUnavailable:
      return "secureStorageUnavailable";
  }
}

#endif
constexpr size_t kMaxCaptureUrlBytes = 8192;
constexpr size_t kMaxCaptureTitleBytes = 4096;
constexpr size_t kMaxCaptureTextBytes = 64 * 1024;
constexpr int32_t kMaxCaptureFieldCount = 1'000'000;
constexpr char kProfileUnavailableError[] =
    "Aegis is unavailable for this profile";

bool IsAegisWebUIProfileSupported(const Profile* profile) {
  return aegis::IsAegisProfileSupported(profile);
}

std::optional<int> ReadInteger(const base::DictValue& dict, const char* key) {
  if (std::optional<int> value = dict.FindInt(key)) {
    return *value >= 0 && *value <= 1000000 ? value : std::nullopt;
  }
  const std::optional<double> value = dict.FindDouble(key);
  if (!value || !std::isfinite(*value) || std::trunc(*value) != *value ||
      *value < 0 || *value > 1000000) {
    return std::nullopt;
  }
  return static_cast<int>(*value);
}

bool ReadStringList(const base::DictValue& dict,
                    const char* key,
                    size_t max_items,
                    std::vector<std::string>* out) {
  const base::ListValue* values = dict.FindList(key);
  if (!values || values->size() > max_items) {
    return false;
  }
  for (const base::Value& value : *values) {
    if (!value.is_string()) {
      return false;
    }
    out->push_back(value.GetString());
  }
  return true;
}

std::optional<aegis::PreparedSummary> ParsePreparedSummary(
    const base::Value& value) {
  if (!value.is_dict()) {
    return std::nullopt;
  }
  const base::DictValue& root = value.GetDict();
  if (root.size() != 3 || root.contains("system") || root.contains("user") ||
      root.contains("prompt")) {
    return std::nullopt;
  }
  const std::optional<int> version = ReadInteger(root, "schemaVersion");
  const base::DictValue* snapshot = root.FindDict("sanitizedSnapshot");
  const base::DictValue* heuristic = root.FindDict("heuristic");
  if (!version || !snapshot || !heuristic || snapshot->size() != 5 ||
      heuristic->size() != 3) {
    return std::nullopt;
  }
  const std::string* url = snapshot->FindString("url");
  const std::string* title = snapshot->FindString("title");
  const std::string* text = snapshot->FindString("textSample");
  const std::optional<int> password_fields =
      ReadInteger(*snapshot, "passwordFields");
  const std::optional<int> forms = ReadInteger(*snapshot, "forms");
  const std::string* summary = heuristic->FindString("summary");
  if (!url || !title || !text || !password_fields || !forms || !summary) {
    return std::nullopt;
  }

  aegis::PreparedSummary prepared;
  prepared.schema_version = *version;
  prepared.snapshot.url = *url;
  prepared.snapshot.title = *title;
  prepared.snapshot.text_sample = *text;
  prepared.snapshot.password_fields = *password_fields;
  prepared.snapshot.forms = *forms;
  prepared.summary = *summary;
  if (!ReadStringList(*heuristic, "bullets", 3, &prepared.bullets) ||
      !ReadStringList(*heuristic, "risks", 8, &prepared.risks)) {
    return std::nullopt;
  }
  return prepared;
}

}  // namespace

#if !BUILDFLAG(IS_ANDROID)
struct AegisUIHandler::PendingAssistantSettings {
  std::string callback;
  content::WeakDocumentPtr document;
  base::RepeatingCallback<bool()> service_current;
  std::unique_ptr<network::SimpleURLLoader> loader;
  base::OneShotTimer timer;
};

bool AegisUIHandler::IsAssistantSettingsDocument(bool require_ai_page) {
  auto* contents = web_ui() ? web_ui()->GetWebContents() : nullptr;
  auto* frame = contents ? contents->GetPrimaryMainFrame() : nullptr;
  auto* profile = web_ui() ? Profile::FromWebUI(web_ui()) : nullptr;
  const GURL url = frame ? frame->GetLastCommittedURL() : GURL();
  return profile && profile->IsRegularProfile() && frame &&
         frame->IsRenderFrameLive() && frame->GetWebUI() == web_ui() &&
         url.SchemeIs("chrome") && url.host() == "settings" &&
         (!require_ai_page || url.path() == "/aegisAi");
}

void AegisUIHandler::OnJavascriptDisallowed() {
  // Dropping loaders cancels HTTP and thus the isolated probe/discovery.
  // A config write already handed to the official editor may still commit.
  assistant_settings_.clear();
  weak_factory_.InvalidateWeakPtrs();
#if BUILDFLAG(IS_MAC)
  ++access_test_node_preview_generation_;
  CloseAccessTestNodeEditor();
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  access_usage_visibility_.RunAndReset();
  account_weak_factory_.InvalidateWeakPtrs();
#endif
}

void AegisUIHandler::FailAssistantSettings(const std::string& id,
                                          const std::string& error) {
  auto entry = assistant_settings_.find(id);
  if (entry == assistant_settings_.end()) return;
  auto pending = std::move(entry->second);
  assistant_settings_.erase(entry);
  if (IsJavascriptAllowed() && IsAssistantSettingsDocument(false) &&
      pending->document.AsRenderFrameHostIfValid() == web_ui()->GetWebContents()->GetPrimaryMainFrame()) {
    ResolveJavascriptCallback(base::Value(pending->callback),
        base::DictValue().Set("ok", false).Set("code", "UNCONFIRMED")
            .Set("error", error));
  }
}

void AegisUIHandler::HandleAssistantModels(const base::ListValue& args) {
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_dict()) return;
  AllowJavascript();
  const auto callback = args[0].GetString();
  const auto& envelope = args[1].GetDict();
  const auto* id = envelope.FindString("id");
  const auto* request = envelope.FindDict("request");
  const auto* op = request ? request->FindString("op") : nullptr;
  if (!id || id->empty() || id->size() > 80 ||
      envelope.size() != 2) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("ok", false)
        .Set("error", "当前页面不能管理助手模型。"));
    return;
  }
  if (envelope.FindBool("cancel").value_or(false)) {
    const auto found = assistant_settings_.find(*id);
    if (IsAssistantSettingsDocument(false) && found != assistant_settings_.end() &&
        found->second->document.AsRenderFrameHostIfValid() == web_ui()->GetWebContents()->GetPrimaryMainFrame())
      FailAssistantSettings(*id, "操作已取消。若取消的是保存，请重新读取以确认结果；草稿仍保留。");
    ResolveJavascriptCallback(args[0], base::DictValue().Set("ok", true));
    return;
  }
  if (!IsAssistantSettingsDocument() || !op || (*op != "state" && *op != "save" && *op != "discover" &&
              *op != "test" && *op != "default" && *op != "remove" &&
              *op != "vision-state" && *op != "vision-download" &&
              *op != "vision-cancel" && *op != "vision-enable") ||
      assistant_settings_.contains(*id) || assistant_settings_.size() >= 4) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("ok", false)
        .Set("error", "模型设置请求无效或已有操作正在进行。"));
    return;
  }
  auto body = base::WriteJson(*request);
  if (!body || body->size() > 128 * 1024) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("ok", false)
        .Set("error", "模型配置过大，请减少模型数量。"));
    return;
  }
  auto pending = std::make_unique<PendingAssistantSettings>();
  pending->callback = callback;
  pending->document = web_ui()->GetWebContents()->GetPrimaryMainFrame()->GetWeakDocumentPtr();
  pending->timer.Start(FROM_HERE, base::Seconds(30), base::BindOnce(
      &AegisUIHandler::FailAssistantSettings, weak_factory_.GetWeakPtr(), *id,
      "操作结果尚未确认。请重试；若刚才保存过，请重新读取设置，草稿仍保留。"));
  assistant_settings_.emplace(*id, std::move(pending));
  auto* runtime = aegis::assistant::AssistantRuntime::Get(Profile::FromWebUI(web_ui()));
  if (!runtime) { FailAssistantSettings(*id, "助手服务尚未配置，请检查浏览器安装或开发启动配置。"); return; }
  runtime->GetBootstrap(
      base::BindOnce(&AegisUIHandler::OnAssistantSettingsReady,
                    weak_factory_.GetWeakPtr(), *id, std::move(*body)));
}

void AegisUIHandler::OnAssistantSettingsReady(std::string id, std::string body,
                                             std::string url, std::string error) {
  const auto entry = assistant_settings_.find(id);
  if (entry == assistant_settings_.end()) return;
  if (!IsAssistantSettingsDocument() || entry->second->document.AsRenderFrameHostIfValid() != web_ui()->GetWebContents()->GetPrimaryMainFrame()) {
    FailAssistantSettings(id, "已离开助手设置，操作已取消。"); return;
  }
  auto* runtime = aegis::assistant::AssistantRuntime::Get(Profile::FromWebUI(web_ui()));
  const GURL bootstrap(url);
  if (!runtime || !error.empty() || !bootstrap.is_valid() || bootstrap.ref().size() != 64 ||
      bootstrap.GetWithoutRef().spec() != runtime->ready_origin() + "/") {
    FailAssistantSettings(id, "助手服务尚未就绪，请重试。"); return;
  }
  entry->second->service_current = runtime->GetCurrentServiceGuard();
  if (entry->second->service_current.is_null() || !entry->second->service_current.Run()) {
    FailAssistantSettings(id, "助手服务已变化，请重试。"); return;
  }
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = bootstrap.GetWithoutRef().Resolve("settings/models");
  request->method = "POST";
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->redirect_mode = network::mojom::RedirectMode::kError;
  request->headers.SetHeader("Authorization", std::string("Bearer ") + std::string(bootstrap.ref()));
  request->headers.SetHeader("Origin", "chrome://settings");
  constexpr auto annotation = net::DefineNetworkTrafficAnnotation(
      "aegis_assistant_model_settings", R"(
      semantics { sender: "Aegis AI settings" description:
        "Manages the current browser Profile's assistant model connection and local visual assistance settings."
        trigger: "User opens settings, saves, lists models or tests a connection."
        data: "Model endpoint, model identifiers, an optional user supplied API key, or local vision options and package job status."
        destination: LOCAL }
      policy { cookies_allowed: NO setting: "Only on explicit settings page actions."
        policy_exception_justification: "Local Profile settings transport." })");
  auto loader = network::SimpleURLLoader::Create(std::move(request), annotation);
  loader->AttachStringForUpload(body, "application/json");
  auto* raw = loader.get(); entry->second->loader = std::move(loader);
  raw->DownloadToString(Profile::FromWebUI(web_ui())->GetDefaultStoragePartition()
      ->GetURLLoaderFactoryForBrowserProcess().get(),
      base::BindOnce(&AegisUIHandler::FinishAssistantSettings,
                     weak_factory_.GetWeakPtr(), id), 256 * 1024);
}

void AegisUIHandler::FinishAssistantSettings(std::string id,
                                            std::optional<std::string> body) {
  const auto entry = assistant_settings_.find(id);
  if (entry == assistant_settings_.end()) return;
  if (!IsAssistantSettingsDocument() || entry->second->document.AsRenderFrameHostIfValid() != web_ui()->GetWebContents()->GetPrimaryMainFrame()) {
    FailAssistantSettings(id, "已离开助手设置，操作已取消。若刚才保存过，请重新读取以确认结果。"); return;
  }
  auto parsed = body ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC) : std::nullopt;
  if (!parsed || entry->second->service_current.is_null() ||
      !entry->second->service_current.Run()) {
    FailAssistantSettings(id, "操作结果尚未确认，请重新读取设置；草稿仍保留。"); return;
  }
  auto pending = std::move(entry->second); assistant_settings_.erase(entry);
  if (IsJavascriptAllowed() && IsAssistantSettingsDocument() &&
      pending->document.AsRenderFrameHostIfValid() == web_ui()->GetWebContents()->GetPrimaryMainFrame()) ResolveJavascriptCallback(base::Value(pending->callback), *parsed);
}
#endif

namespace aegis {

content::WebContents* FindSummarySourceTabInList(
    TabListInterface* list,
    content::WebContents* settings_tab) {
  if (!list || !settings_tab) {
    return nullptr;
  }
  int settings_index = -1;
  for (int index = 0; index < list->GetTabCount(); ++index) {
    tabs::TabInterface* tab = list->GetTab(index);
    if (tab && tab->GetContents() == settings_tab) {
      settings_index = index;
      break;
    }
  }
  if (settings_index < 0) {
    return nullptr;
  }
  auto candidate_at = [list, settings_tab](int index) {
    tabs::TabInterface* tab = list->GetTab(index);
    content::WebContents* contents = tab ? tab->GetContents() : nullptr;
    if (!contents || contents == settings_tab ||
        contents->GetBrowserContext() != settings_tab->GetBrowserContext()) {
      return static_cast<content::WebContents*>(nullptr);
    }
    return contents->GetLastCommittedURL().SchemeIsHTTPOrHTTPS() ? contents
                                                                 : nullptr;
  };
  for (int distance = 1; distance < list->GetTabCount(); ++distance) {
    const int left = settings_index - distance;
    if (left >= 0) {
      if (content::WebContents* candidate = candidate_at(left)) {
        return candidate;
      }
    }
    const int right = settings_index + distance;
    if (right < list->GetTabCount()) {
      if (content::WebContents* candidate = candidate_at(right)) {
        return candidate;
      }
    }
  }
  return nullptr;
}

}  // namespace aegis

namespace {

content::WebContents* FindHttpTab(content::WebContents* skip) {
  if (!skip) {
    return nullptr;
  }
  Profile* profile = Profile::FromBrowserContext(skip->GetBrowserContext());
  content::WebContents* found = nullptr;
  ProfileBrowserCollection::GetForProfile(profile)->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (!browser || browser->GetProfile() != profile ||
            browser->IsDeleteScheduled()) {
          return true;
        }
        found = aegis::FindSummarySourceTabInList(
            TabListInterface::From(browser), skip);
        return !found;
      });
  return found;
}

#if !BUILDFLAG(IS_ANDROID)
BrowserWindowInterface* FindOwningBrowser(content::WebContents* contents) {
  if (!contents) {
    return nullptr;
  }
  BrowserWindowInterface* found = nullptr;
  GlobalBrowserCollection* collection = GlobalBrowserCollection::GetInstance();
  if (!collection) {
    return nullptr;
  }
  collection->ForEach(
      [&](BrowserWindowInterface* browser) {
        TabStripModel* model = browser->GetTabStripModel();
        if (model &&
            model->GetIndexOfWebContents(contents) != TabStripModel::kNoTab) {
          found = browser;
          return false;
        }
        return true;
      },
      BrowserCollection::Order::kActivation);
  return found;
}
#endif

base::DictValue SummarizeToDict(const aegis::SummarizeResult& result) {
  base::DictValue dict;
  dict.Set("ok", result.ok);
  dict.Set("error", result.error);
  dict.Set("url", result.url);
  dict.Set("summary", result.summary);
  dict.Set("backend", result.backend);
  dict.Set("modelReady", result.model_ready);
  dict.Set("workerReady", result.worker_ready);
  dict.Set("charsIn", result.chars_in);
  dict.Set("charsSent", result.chars_sent);
  dict.Set("stayedOnDevice", result.stayed_on_device);
  dict.Set("destination", result.destination);
  base::ListValue bullets;
  for (const std::string& item : result.bullets) {
    bullets.Append(item);
  }
  dict.Set("bullets", std::move(bullets));
  base::ListValue risks;
  for (const std::string& item : result.risks) {
    risks.Append(item);
  }
  dict.Set("risks", std::move(risks));
  return dict;
}

base::DictValue MetalinkToPreview(const aegis::MetalinkParseResult& result) {
  base::DictValue dict;
  dict.Set("ok", result.ok);
  dict.Set("error", result.error);
  if (!result.ok) {
    return dict;
  }
  dict.Set("fileName", result.file_name);
  dict.Set("fileSize", static_cast<double>(result.file_size));
  dict.Set("hashAlgorithm", result.hash_algorithm);
  dict.Set("hashHex", result.hash_hex);
  base::ListValue mirrors;
  for (const aegis::MetalinkMirror& mirror : result.mirrors) {
    // Only expose origins to the settings renderer. Paths, queries, and
    // fragments can contain credentials or signed download tokens.
    mirrors.Append(url::Origin::Create(mirror.url).Serialize());
  }
  dict.Set("mirrorOrigins", std::move(mirrors));
  return dict;
}

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
base::DictValue TorrentToPreview(const aegis::mojom::TorrentPreview& preview) {
  base::DictValue dict;
  dict.Set("ok", preview.ok);
  dict.Set("error", preview.error);
  if (!preview.ok) {
    return dict;
  }
  dict.Set("name", preview.name);
  dict.Set("totalSize", static_cast<double>(preview.total_size));
  dict.Set("hasV1", preview.has_v1);
  dict.Set("hasV2", preview.has_v2);
  dict.Set("trackerCount", static_cast<int>(preview.tracker_count));
  base::ListValue files;
  for (const auto& source : preview.files) {
    base::DictValue file;
    file.Set("index", static_cast<int>(source->index));
    file.Set("path", source->path);
    file.Set("size", static_cast<double>(source->size));
    files.Append(std::move(file));
  }
  dict.Set("files", std::move(files));
  return dict;
}

base::DictValue TorrentStatusToDict(const aegis::mojom::TorrentStatus& status) {
  base::DictValue dict;
  dict.Set("found", status.found);
  dict.Set("error", status.error);
  dict.Set("name", status.name);
  dict.Set("state", status.state);
  dict.Set("totalBytes", static_cast<double>(status.total_bytes));
  dict.Set("completedBytes", static_cast<double>(status.completed_bytes));
  dict.Set("progressPpm", static_cast<int>(status.progress_ppm));
  dict.Set("downloadRate", static_cast<double>(status.download_rate));
  dict.Set("uploadRate", static_cast<double>(status.upload_rate));
  dict.Set("peers", static_cast<int>(status.peers));
  dict.Set("seeds", static_cast<int>(status.seeds));
  dict.Set("paused", status.paused);
  dict.Set("finished", status.finished);
  return dict;
}
#endif

}  // namespace

AegisUIHandler::AegisUIHandler() = default;
AegisUIHandler::~AegisUIHandler() {
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  OnJavascriptDisallowed();
#endif
  if (active_model_request_id_) {
    if (aegis::AegisService* service = ServiceForWebUI()) {
      service->CancelModelSummaryRequest(*active_model_request_id_);
    }
  }
}

void AegisUIHandler::RegisterMessages() {
#if !BUILDFLAG(IS_ANDROID)
  web_ui()->RegisterMessageCallback("aegisAssistantModels", base::BindRepeating(
      &AegisUIHandler::HandleAssistantModels, base::Unretained(this)));
#endif
  if (aegis::AegisService* service = ServiceForWebUI()) {
    service_observation_.Observe(service);
  }
  web_ui()->RegisterMessageCallback(
      "getStatus", base::BindRepeating(&AegisUIHandler::HandleGetStatus,
                                       base::Unretained(this)));
#if BUILDFLAG(IS_MAC)
  Observe(web_ui()->GetWebContents());
  web_ui()->RegisterMessageCallback("getAccessOptionsCapabilities",
      base::BindRepeating(&AegisUIHandler::HandleGetAccessOptionsCapabilities, base::Unretained(this)));
  web_ui()->RegisterMessageCallback("readAccessOptions",
      base::BindRepeating(&AegisUIHandler::HandleReadAccessOptions, base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "previewAccessTestNode",
      base::BindRepeating(&AegisUIHandler::HandlePreviewAccessTestNode,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "cancelAccessTestNodePreview",
      base::BindRepeating(&AegisUIHandler::HandleCancelAccessTestNodePreview,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "discardAccessTestNodeDraft",
      base::BindRepeating(&AegisUIHandler::HandleDiscardAccessTestNodeDraft,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback("applyAccessTestNode",
      base::BindRepeating(&AegisUIHandler::HandleApplyAccessTestNode,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback("applyAccessTestNodePreferences",
      base::BindRepeating(&AegisUIHandler::HandleApplyAccessTestNodePreferences,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback("queryAccessTestNodeApply",
      base::BindRepeating(&AegisUIHandler::HandleQueryAccessTestNodeApply,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback("revokeAccessTestNode",
      base::BindRepeating(&AegisUIHandler::HandleRevokeAccessTestNode,
                          base::Unretained(this)));

#endif

  web_ui()->RegisterMessageCallback(
      "getImageOcrSettings",
      base::BindRepeating(&AegisUIHandler::HandleGetImageOcrSettings,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "saveImageOcrSettings",
      base::BindRepeating(&AegisUIHandler::HandleSaveImageOcrSettings,
                          base::Unretained(this)));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  web_ui()->RegisterMessageCallback(
      "getAccessAccountSnapshot",
      base::BindRepeating(&AegisUIHandler::HandleGetAccessAccountSnapshot,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "setAccessAccountUsageVisible",
      base::BindRepeating(&AegisUIHandler::HandleSetAccessAccountUsageVisible,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "getCurrentAccessAccount", base::BindRepeating(&AegisUIHandler::HandleGetCurrentAccessAccount,
                                                     base::Unretained(this)));
#endif
  web_ui()->RegisterMessageCallback(
      "setModuleEnabled",
      base::BindRepeating(&AegisUIHandler::HandleSetModuleEnabled,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "openBrowserAgent",
      base::BindRepeating(&AegisUIHandler::HandleOpenBrowserAgent,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "updateFilterLists",
      base::BindRepeating(&AegisUIHandler::HandleUpdateFilterLists,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "summarizeActiveTab",
      base::BindRepeating(&AegisUIHandler::HandleSummarizeActiveTab,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "completePreparedSummary",
      base::BindRepeating(&AegisUIHandler::HandleCompletePreparedSummary,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "cancelPreparedSummary",
      base::BindRepeating(&AegisUIHandler::HandleCancelPreparedSummary,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "setModelSettings",
      base::BindRepeating(&AegisUIHandler::HandleSetModelSettings,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "listModels", base::BindRepeating(&AegisUIHandler::HandleListModels,
                                        base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "parseMetalink", base::BindRepeating(&AegisUIHandler::HandleParseMetalink,
                                           base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "startMetalinkDownload",
      base::BindRepeating(&AegisUIHandler::HandleStartMetalinkDownload,
                          base::Unretained(this)));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  web_ui()->RegisterMessageCallback(
      "parseTorrent", base::BindRepeating(&AegisUIHandler::HandleParseTorrent,
                                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "parseMagnet", base::BindRepeating(&AegisUIHandler::HandleParseMagnet,
                                         base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "startTorrent", base::BindRepeating(&AegisUIHandler::HandleStartTorrent,
                                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "getTorrentStatus",
      base::BindRepeating(&AegisUIHandler::HandleGetTorrentStatus,
                          base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "controlTorrent",
      base::BindRepeating(&AegisUIHandler::HandleControlTorrent,
                          base::Unretained(this)));
#endif
}

aegis::AegisService* AegisUIHandler::ServiceForWebUI() {
  if (!web_ui()) {
    return nullptr;
  }
  Profile* profile = Profile::FromWebUI(web_ui());
  return aegis::AegisServiceFactory::GetForProfile(profile);
}

bool AegisUIHandler::RequireSupportedProfile(const base::Value& callback_id) {
  Profile* profile = web_ui() ? Profile::FromWebUI(web_ui()) : nullptr;
  const bool supported = IsAegisWebUIProfileSupported(profile);
  if (supported && ServiceForWebUI()) {
    return true;
  }

  pending_metalink_.reset();
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  pending_torrent_.reset();
#endif
  base::DictValue response;
  response.Set("ok", false);
  response.Set("found", false);
  response.Set("error", kProfileUnavailableError);
  ResolveJavascriptCallback(callback_id, response);
  return false;
}

base::DictValue AegisUIHandler::BuildStatus() {
  Profile* profile = Profile::FromWebUI(web_ui());
  const bool supported_profile = IsAegisWebUIProfileSupported(profile);
  aegis::AegisService* service =
      supported_profile ? ServiceForWebUI() : nullptr;
  base::DictValue status;
  status.Set("profileAvailable", supported_profile && service != nullptr);
  status.Set("enabled", service && service->IsEnabled());
  status.Set("trackerBlocking", service && service->IsTrackerBlockingEnabled());
  status.Set("phishInterstitial",
             service && service->IsPhishInterstitialEnabled());
  status.Set("fingerprintGuard",
             service && service->IsFingerprintGuardEnabled());
  status.Set("minerGuard", service && service->IsMinerGuardEnabled());
  status.Set("filterListAutoUpdate",
             service && service->IsFilterListAutoUpdateEnabled());
  status.Set("filterListUpdating", service && service->IsFilterListUpdating());
  status.Set("filterListHostCount",
             service ? service->FilterListHostCount() : 0);
  status.Set(
      "filterListLastUpdated",
      service ? static_cast<double>(service->FilterListLastUpdated()) : 0.0);
  status.Set("filterListLastError",
             service ? service->FilterListLastError() : std::string());
  status.Set("linkSanitize", service && service->IsLinkSanitizeEnabled());
  status.Set("cookieJanitor", service && service->IsCookieJanitorEnabled());
  status.Set("cnameUncloak", service && service->IsCnameUncloakEnabled());
  status.Set("cnameUncloakConfigured",
             supported_profile && profile && profile->GetPrefs()->GetBoolean(
                 aegis::prefs::kCnameUncloakEnabled));
  status.Set("bounceTracking", service && service->IsBounceTrackingEnabled());
  status.Set("policyWorker", service && service->IsPolicyWorkerEnabled());
  // Runtime readiness belongs to this chrome://aegis renderer and is filled
  // from an aegisEvaluate("ping") result in aegis.ts.
  status.Set("policyWorkerReady", false);
  status.Set("policyWorkerError", "");
  status.Set("privacyAi", service && service->IsPrivacyAiEnabled());
  status.Set("isAndroid", BUILDFLAG(IS_ANDROID));
  const bool browser_agent_available =
      supported_profile &&
      base::FeatureList::IsEnabled(aegis::features::kAegisAgent);
  status.Set("browserAgentAvailable", browser_agent_available);
  status.Set("browserAgentEnabled",
             browser_agent_available &&
                 profile->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled));
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  status.Set("torrentSupported",
             service && aegis::AegisTorrentClient::IsSupported());
  status.Set("torrentTaskId",
             service ? aegis::AegisTorrentClient::GetInstance()->CurrentTaskId(
                           service->torrent_owner_id())
                     : std::string());
#else
  status.Set("torrentSupported", false);
  status.Set("torrentTaskId", std::string());
#endif
  status.Set("torrentDisclosureAcknowledged",
             supported_profile && profile &&
                 profile->GetPrefs()->GetBoolean(
                     aegis::prefs::kTorrentDisclosureAcknowledged));
  status.Set("aiControl", service && service->IsAiControlEnabled());
  status.Set("aiControlAvailable", service && service->IsAiControlAvailable());
  status.Set("aiControlRunning", service && service->AiControlRunning());
  status.Set("aiControlPort", service ? service->AiControlPort() : 0);
  status.Set("aiControlAddress",
             service ? service->AiControlAddress() : std::string());
  status.Set("aiControlLoopbackOnly",
             service && service->AiControlLoopbackOnly());
  status.Set(
      "aiControlClients",
      service ? static_cast<double>(service->CdpWebSocketClientCount()) : 0.0);
  const std::string model_provider =
      service ? service->ConfiguredModelProvider() : std::string();
  const std::string model_base_url =
      service ? service->ConfiguredModelBaseUrl() : std::string();
  status.Set("modelProvider", model_provider);
  status.Set("modelBaseUrl", model_base_url);
  status.Set("modelName",
             service ? service->ConfiguredModelName() : std::string());
  status.Set(
      "modelApiKeyConfigured",
      service && service->HasModelApiKey(model_provider, model_base_url));
  status.Set("modelCredentialState",
             service
                 ? service->ModelCredentialState(model_provider, model_base_url)
                 : std::string());
  base::ListValue events;
  if (service) {
    for (const auto& event : service->RecentPrivacyEvents()) {
      base::DictValue row;
      row.Set("kind", event.kind);
      row.Set("reason", event.reason);
      row.Set("site", event.site_key);
      row.Set("domain", event.display_domain);
      row.Set("count", event.count);
      row.Set("firstTime", static_cast<double>(event.first_unix_seconds));
      row.Set("lastTime", static_cast<double>(event.last_unix_seconds));
      base::ListValue details;
      for (const std::string& detail : event.details) {
        if (!detail.empty()) {
          details.Append(detail);
        }
      }
      row.Set("details", std::move(details));
      events.Append(std::move(row));
    }
  }
  status.Set("recentEvents", std::move(events));
  if (!service) {
    status.Set("error", kProfileUnavailableError);
  }
  return status;
}

void AegisUIHandler::OnAegisStateChanged() {
  if (IsJavascriptAllowed()) {
    FireWebUIListener("aegis-status-changed", BuildStatus());
  }
}

void AegisUIHandler::HandleGetStatus(const base::ListValue& args) {
  AllowJavascript();
  const base::Value& callback_id = args[0];
  auto status = BuildStatus();
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  if (status.FindBool("torrentSupported").value_or(false)) {
    auto magnet = aegis::TakeMagnetPreview(*web_ui()->GetWebContents());
    if (!magnet.empty()) {
      status.Set("magnetPreview", std::move(magnet));
    }
  }
#endif
  ResolveJavascriptCallback(callback_id, status);
}

#if BUILDFLAG(IS_MAC)
namespace {
// Activation launches the DEV-only internal core; saving is a separate grant.
bool CanActivateAccessTestNode() {
  const auto identity = aegis::access::AccessBuildIdentityForCurrentBuild();
  return identity.product == aegis_access::AccessProductChannel::kDebug &&
      aegis_access::CanUseAccessOptions(identity, aegis_access::AccessOptionsOperation::kActivate);
}
}  // namespace

void AegisUIHandler::HandleGetAccessOptionsCapabilities(const base::ListValue& args) {
  if (args.size() != 1 || !args[0].is_string()) return;
  AllowJavascript();
  const auto identity = aegis::access::AccessBuildIdentityForCurrentBuild();
  base::DictValue result;
  result.Set("enabled", aegis_access::CanUseAccessOptions(identity, aegis_access::AccessOptionsOperation::kPage));
  result.Set("identityConflict", identity.conflict);
  result.Set("private", Profile::FromWebUI(web_ui())->IsOffTheRecord());
  result.Set("testExtendedVless", IsAccessOptionsDocument() &&
      !Profile::FromWebUI(web_ui())->IsOffTheRecord() &&
      identity.product == aegis_access::AccessProductChannel::kDebug &&
      aegis_access::CanUseAccessOptions(
          identity, aegis_access::AccessOptionsOperation::kImport));
  result.Set("testApply", IsAccessOptionsDocument() &&
      !Profile::FromWebUI(web_ui())->IsOffTheRecord() &&
      aegis_access::CanUseAccessOptions(identity, aegis_access::AccessOptionsOperation::kWrite));
  const bool can_activate = IsAccessOptionsDocument() &&
      !Profile::FromWebUI(web_ui())->IsOffTheRecord() && CanActivateAccessTestNode();
  result.Set("testActivate", can_activate);
  result.Set("testAutoProtocol", can_activate &&
      aegis::access::AccessOptionsService::SupportsTestNodeActivationProtocol(
          aegis_access::AccessInboundProtocolPreference::kAuto));
  ResolveJavascriptCallback(args[0], result);
}

void AegisUIHandler::HandleReadAccessOptions(const base::ListValue& args) {
  if (args.size() != 1 || !args[0].is_string()) return;
  AllowJavascript();
  auto* service = aegis::access::AccessOptionsService::GetOrCreate(Profile::FromWebUI(web_ui()));
  if (!service) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", "channelNotAdmitted"));
    return;
  }
  if (IsAccessOptionsDocument() && service->HasUncertainTestNodeApply()) {
    service->ReconcileUncertainTestNodeApply(base::BindOnce(
        [](base::WeakPtr<AegisUIHandler> self,
           base::WeakPtr<aegis::access::AccessOptionsService> service,
           content::WeakDocumentPtr document, std::string callback) {
          if (!self || !service || !self->IsJavascriptAllowed() ||
              !document.AsRenderFrameHostIfValid() ||
              document.AsRenderFrameHostIfValid() !=
                  self->access_options_document_.AsRenderFrameHostIfValid()) {
            return;
          }
          service->Read(base::BindOnce(&AegisUIHandler::OnAccessOptionsRead,
                                      self, document, std::move(callback)));
        }, account_weak_factory_.GetWeakPtr(), service->GetWeakPtr(),
        access_options_document_, args[0].GetString()));
    return;
  }
  auto* frame = web_ui()->GetWebContents()->GetPrimaryMainFrame();
  service->Read(base::BindOnce(&AegisUIHandler::OnAccessOptionsRead,
      account_weak_factory_.GetWeakPtr(), frame->GetWeakDocumentPtr(), args[0].GetString()));
}
void AegisUIHandler::OnAccessOptionsRead(
    content::WeakDocumentPtr document, std::string callback_id,
    aegis::access::StoreResult<aegis::access::AccessOptionsSnapshot> result) {
  if (!IsJavascriptAllowed() ||
      document.AsRenderFrameHostIfValid() != web_ui()->GetWebContents()->GetPrimaryMainFrame()) {
    return;
  }
  base::DictValue response;
  response.Set("state", result.status == aegis::access::StoreStatus::kValid ? "ready" : "unavailable");
  response.Set("storeStatus", static_cast<int>(result.status));
  if (result.value) {
    response.Set("formatVersion", result.value->schema_version);
    response.Set("revision", std::to_string(result.value->revision));
    if (IsAccessOptionsDocument()) {
      auto* options = aegis::access::AccessOptionsService::GetOrCreate(
          Profile::FromWebUI(web_ui()));
      if (options && options->HasUncertainTestNodeApply())
        response.Set("pendingApplyRecovery", true);
    }
    if (IsAccessOptionsDocument() && result.value->test_profile) {
      const auto& profile = *result.value->test_profile;
      const auto& inbound = profile.configuration.inbound;
      using Protocol = aegis_access::AccessInboundProtocolPreference;
      using PortMode = aegis_access::AccessInboundPortMode;
      const char* protocol = inbound.protocol == Protocol::kAuto
                                 ? "auto"
                                 : inbound.protocol == Protocol::kHttp ? "http"
                                                                      : "socks5";
      response.Set("testProfile", base::DictValue()
          .Set("version", std::to_string(profile.version))
          .Set("protocol", protocol)
          .Set("portMode", inbound.port_mode == PortMode::kSystemAllocated
                               ? "random" : "fixed")
          .Set("requestedPort", static_cast<int>(inbound.requested_port)));
      auto* browser_profile = Profile::FromWebUI(web_ui());
      auto* options = aegis::access::AccessOptionsService::GetOrCreate(browser_profile);
      if (options) {
        auto* controller = aegis::access::AccessSiteProxyBubbleController::Get(browser_profile);
        const auto revoke_token = options->TestNodeRevocationTokenAtRevision(result.value->revision);
        const auto active = !revoke_token.empty() && controller
            ? controller->AcknowledgedTestProfileListener() : std::nullopt;
        const auto prepared = options->PreparedTestNode();
        const auto* listener = active ? &*active
            : prepared && prepared->first == result.value->revision ? &prepared->second : nullptr;
        using Runtime = aegis::access::AccessTestProfileRuntimeState;
        const auto runtime = options->test_profile_runtime_state();
        base::DictValue connection;
        if (!revoke_token.empty()) {
          connection.Set("revision", std::to_string(result.value->revision));
          connection.Set("revokeToken", revoke_token);
        }
        connection.Set("state", active ? "active" : listener ? "prepared"
            : runtime == Runtime::kUncertain ? "uncertain"
            : runtime == Runtime::kRevoking ? "revoking"
            : runtime == Runtime::kPublishing ? "publishing"
            : runtime == Runtime::kPreparing ? "pending"
            : runtime == Runtime::kActive || runtime == Runtime::kUnavailable
                  ? "unavailable" : "inactive");
        if (listener) {
          connection.Set("port", static_cast<int>(listener->port));
          connection.Set("protocol",
              listener->transport == aegis_access::RegisteredProxyTransport::kSocks5
                  ? "SOCKS5" : "HTTP");
        }
        response.Set("connection", std::move(connection));
      }
    }
  }
  ResolveJavascriptCallback(base::Value(callback_id), response);
}
void AegisUIHandler::DidFinishNavigation(content::NavigationHandle* navigation) {
  if (!navigation->HasCommitted() || !navigation->IsInPrimaryMainFrame() ||
      navigation->IsSameDocument()) {
    return;
  }
  access_options_document_ = content::WeakDocumentPtr();
  CloseAccessTestNodeEditor();
  ++access_test_node_preview_generation_;
  if (!navigation->IsErrorPage() &&
      !navigation->IsServedFromBackForwardCache() &&
      navigation->GetURL() == GURL("chrome://aegis/access-options")) {
    access_options_document_ =
        navigation->GetRenderFrameHost()->GetWeakDocumentPtr();
  }
}

bool AegisUIHandler::IsAccessOptionsDocument() const {
  auto* frame = access_options_document_.AsRenderFrameHostIfValid();
  return frame && web_contents() && frame == web_contents()->GetPrimaryMainFrame();
}

aegis::access::AccessOptionsService* AegisUIHandler::EnsureAccessTestNodeEditor() {
  if (!IsAccessOptionsDocument()) return nullptr;
  if (access_test_node_service_ && !access_test_node_editor_.empty())
    return access_test_node_service_.get();
  auto* service = aegis::access::AccessOptionsService::GetOrCreate(
      Profile::FromWebUI(web_ui()));
  if (!service) return nullptr;
  auto editor = service->BeginTestNodeEditor();
  if (!editor) return nullptr;
  access_test_node_editor_ = std::move(*editor);
  access_test_node_service_ = service->GetWeakPtr();
  return service;
}

void AegisUIHandler::CloseAccessTestNodeEditor() {
  if (access_test_node_service_ && !access_test_node_editor_.empty())
    access_test_node_service_->EndTestNodeEditor(access_test_node_editor_);
  access_test_node_editor_.clear();
  access_test_node_service_.reset();
  access_test_node_draft_.reset();
}

void AegisUIHandler::HandlePreviewAccessTestNode(const base::ListValue& args) {
  if (args.size() != 3 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_string()) {
    return;
  }
  AllowJavascript();
  const uint64_t generation = ++access_test_node_preview_generation_;
  access_test_node_draft_.reset();
  const std::string& callback_id = args[0].GetString();
  if (!IsAccessOptionsDocument()) {
    OnAccessTestNodePreview(callback_id, generation, {},
                            {aegis::access::TestNodePreviewStatus::kNotAdmitted});
    return;
  }
  auto* service = EnsureAccessTestNodeEditor();
  if (!service) {
    OnAccessTestNodePreview(callback_id, generation, {},
                            {aegis::access::TestNodePreviewStatus::kNotAdmitted});
    return;
  }
  const auto& input = args[2].GetString();
  const auto& source = args[1].GetString();
  const auto editor = access_test_node_editor_;
  auto completion = base::BindOnce(&AegisUIHandler::OnAccessTestNodePreview,
      account_weak_factory_.GetWeakPtr(), callback_id, generation, editor);
  if (source == "text") {
    service->PreviewTestNodeText(editor, input, std::move(completion));
    return;
  }
  if (source == "image") {
    service->PreviewTestNodeQr(editor, input, std::move(completion));
    return;
  }
  service->CancelTestNodePreview(editor);
  OnAccessTestNodePreview(callback_id, generation, editor,
                          {aegis::access::TestNodePreviewStatus::kInvalidShare});
}

void AegisUIHandler::HandleCancelAccessTestNodePreview(
    const base::ListValue& args) {
  if (args.empty()) {
    ++access_test_node_preview_generation_;
    if (access_test_node_service_)
      access_test_node_service_->CancelTestNodePreview(access_test_node_editor_);
    access_test_node_draft_.reset();
  }
}

void AegisUIHandler::OnAccessTestNodePreview(
    std::string callback_id,
    uint64_t generation,
    std::string editor,
    aegis::access::TestNodePreviewResult preview) {
  if (!IsJavascriptAllowed()) {
    if (preview.reference && access_test_node_service_)
      access_test_node_service_->DiscardTestNodeReference(editor, *preview.reference);
    return;
  }
  auto status = preview.status;
  if (!IsAccessOptionsDocument()) {
    status = aegis::access::TestNodePreviewStatus::kNotAdmitted;
  }
  if (generation != access_test_node_preview_generation_ ||
      editor != access_test_node_editor_) {
    status = aegis::access::TestNodePreviewStatus::kCanceled;
  } else if (status == aegis::access::TestNodePreviewStatus::kPreview &&
             !preview.reference) {
    status = aegis::access::TestNodePreviewStatus::kSecureStorageUnavailable;
  }
  if (status == aegis::access::TestNodePreviewStatus::kPreview) {
    access_test_node_draft_ =
        std::make_unique<aegis::access::AccessTestNodeSecretReference>(
            std::move(*preview.reference));
  } else if (preview.reference && access_test_node_service_) {
    access_test_node_service_->DiscardTestNodeReference(editor, *preview.reference);
  }
  base::DictValue result;
  result.Set("state", AccessTestNodePreviewState(status));
  if (status == aegis::access::TestNodePreviewStatus::kPreview) {
    using Protocol = aegis::access::TestNodePreviewProtocol;
    switch (preview.protocol) {
      case Protocol::kTcpRealityVision:
        result.Set("protocol", "VLESS · TCP · REALITY · Vision");
        break;
      case Protocol::kWebSocketTls:
        result.Set("protocol", "VLESS · WebSocket · TLS");
        break;
      case Protocol::kTcpTlsVision:
        result.Set("protocol", "VLESS · TCP · TLS · Vision");
        break;
      case Protocol::kGrpcReality:
        result.Set("protocol", "VLESS · gRPC · REALITY");
        break;
    }
  }
  ResolveJavascriptCallback(base::Value(callback_id), result);
}

void AegisUIHandler::HandleDiscardAccessTestNodeDraft(const base::ListValue& args) {
  if (args.size() != 1 || !args[0].is_string()) return;
  AllowJavascript();
  const auto generation = ++access_test_node_preview_generation_;
  access_test_node_draft_.reset();
  const auto editor = access_test_node_editor_;
  const auto* profile = Profile::FromWebUI(web_ui());
  if (!IsAccessOptionsDocument() || profile->IsOffTheRecord() ||
      !aegis::access::CanUseAccessOptionsForCurrentBuild(
          aegis_access::AccessOptionsOperation::kImport)) {
    OnAccessTestNodeDiscarded(args[0].GetString(), generation, editor,
                              aegis::access::TestNodePreviewStatus::kNotAdmitted);
    return;
  }
  if (!access_test_node_service_ || editor.empty()) {
    OnAccessTestNodeDiscarded(args[0].GetString(), generation, editor,
                              aegis::access::TestNodePreviewStatus::kCanceled);
    return;
  }
  access_test_node_service_->DiscardTestNodeDraft(editor, base::BindOnce(
      &AegisUIHandler::OnAccessTestNodeDiscarded,
      account_weak_factory_.GetWeakPtr(), args[0].GetString(), generation, editor));
}

void AegisUIHandler::OnAccessTestNodeDiscarded(std::string callback_id,
    uint64_t generation, std::string editor,
    aegis::access::TestNodePreviewStatus status) {
  OnAccessTestNodePreview(std::move(callback_id), generation, std::move(editor),
                          {status});
}

namespace {
std::optional<aegis_access::AccessInboundPreferences> ParseAccessTestNodeInbound(
    const base::ListValue& args) {
  using Mode = aegis_access::AccessInboundPortMode;
  const auto protocol = aegis_access::ParseAccessInboundProtocolPreference(args[3].GetString());
  const auto mode = aegis_access::ParseAccessInboundPortMode(args[4].GetString());
  const auto port = mode == Mode::kSystemAllocated && args[5].GetString().empty()
      ? std::optional<uint16_t>(0)
      : aegis_access::ParseAccessInboundFixedPort(args[5].GetString());
  if (!port) return std::nullopt;
  const aegis_access::AccessInboundPreferences inbound{protocol, mode, *port};
  if (aegis_access::ValidateAccessInboundPreferences(inbound) !=
      aegis_access::AccessInboundPreferenceError::kNone) {
    return std::nullopt;
  }
  return inbound;
}
}  // namespace

void AegisUIHandler::HandleApplyAccessTestNode(const base::ListValue& args) {
  if (args.size() != 6 ||
      !std::ranges::all_of(args, [](const auto& value) { return value.is_string(); })) {
    return;
  }
  AllowJavascript();
  auto reject = [&](std::string_view state) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", state));
  };
  auto* service = access_test_node_service_.get();
  if (!IsAccessOptionsDocument() || !service ||
      !service->Admitted(aegis_access::AccessOptionsOperation::kWrite)) {
    reject("notAdmitted");
    return;
  }
  if (!access_test_node_draft_) {
    reject("noPreview");
    return;
  }
  const auto revision = aegis::access::ParseAccessOptionsRevision(args[1].GetString());
  const auto inbound = ParseAccessTestNodeInbound(args);
  if (!revision || !inbound) {
    reject("invalidPreferences");
    return;
  }
  if (CanActivateAccessTestNode() &&
      !aegis::access::AccessOptionsService::SupportsTestNodeActivationProtocol(
          inbound->protocol)) {
    reject("automaticProtocolNotAdmitted");
    return;
  }
  service->SaveTestNodeProfile(access_test_node_editor_, *revision, args[2].GetString(),
      "Test node", *inbound, base::BindOnce(&AegisUIHandler::OnAccessTestNodeSaved,
          account_weak_factory_.GetWeakPtr(), access_options_document_,
          args[0].GetString(), access_test_node_editor_,
          access_test_node_preview_generation_));
}

void AegisUIHandler::HandleApplyAccessTestNodePreferences(const base::ListValue& args) {
  if (args.size() != 6 ||
      !std::ranges::all_of(args, [](const auto& value) { return value.is_string(); })) {
    return;
  }
  AllowJavascript();
  auto reject = [&](std::string_view state) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", state));
  };
  auto* service = EnsureAccessTestNodeEditor();
  if (!service || !service->Admitted(aegis_access::AccessOptionsOperation::kWrite)) {
    reject("notAdmitted");
    return;
  }
  if (access_test_node_draft_) {
    reject("previewPending");
    return;
  }
  const auto revision = aegis::access::ParseAccessOptionsRevision(args[1].GetString());
  const auto inbound = ParseAccessTestNodeInbound(args);
  if (!revision || !inbound) {
    reject("invalidPreferences");
    return;
  }
  if (CanActivateAccessTestNode() &&
      !aegis::access::AccessOptionsService::SupportsTestNodeActivationProtocol(
          inbound->protocol)) {
    reject("automaticProtocolNotAdmitted");
    return;
  }
  service->SaveTestNodePreferences(access_test_node_editor_, *revision, args[2].GetString(),
      *inbound, base::BindOnce(&AegisUIHandler::OnAccessTestNodeSaved,
          account_weak_factory_.GetWeakPtr(), access_options_document_,
          args[0].GetString(), access_test_node_editor_,
          access_test_node_preview_generation_));
}

void AegisUIHandler::HandleQueryAccessTestNodeApply(const base::ListValue& args) {
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) return;
  AllowJavascript();
  auto* service = EnsureAccessTestNodeEditor();
  if (!service) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", "notAdmitted"));
    return;
  }
  service->QueryTestNodeProfileOperation(args[1].GetString(), base::BindOnce(
      &AegisUIHandler::OnAccessTestNodeSaved, account_weak_factory_.GetWeakPtr(),
      access_options_document_, args[0].GetString(), std::string(), uint64_t{0}));
}

void AegisUIHandler::OnAccessTestNodeSaved(
    content::WeakDocumentPtr document, std::string callback_id,
    std::string editor, uint64_t generation,
    aegis::access::AccessTestProfileSaveResult result) {
  if (!IsJavascriptAllowed() || !IsAccessOptionsDocument() ||
      !document.AsRenderFrameHostIfValid() ||
      document.AsRenderFrameHostIfValid() != access_options_document_.AsRenderFrameHostIfValid()) {
    return;
  }
  using Outcome = aegis::access::AccessOptionsCommitOutcome;
  const bool committed = result.outcome == Outcome::kCommitted && result.snapshot;
  const bool same_draft = !editor.empty() && editor == access_test_node_editor_ &&
      generation == access_test_node_preview_generation_;
  base::DictValue response;
  if (result.snapshot)
    response.Set("revision", std::to_string(result.snapshot->revision));
  if (!committed) {
    response.Set("state", result.outcome == Outcome::kUnknown ? "uncertain" : "notSaved");
    response.Set("reason", result.detail);
  } else if (same_draft && access_test_node_service_ && !CanActivateAccessTestNode()) {
    // Saving is admitted separately from launching a core in this build.
    access_test_node_draft_.reset();
    response.Set("state", "savedUnavailable");
    response.Set("reason", "Connections are not available in this build.");
  } else if (same_draft && access_test_node_service_) {
    access_test_node_draft_.reset();
    access_test_node_service_->PrepareTestNodeProfile(result.snapshot->revision,
        base::BindOnce(&AegisUIHandler::OnAccessTestNodePrepared,
            account_weak_factory_.GetWeakPtr(), std::move(document), std::move(callback_id),
            std::to_string(result.snapshot->revision)));
    return;
  } else {
    // An operation query never prepares a listener. The receipt identifies the
    // draft consumed by that operation even after another editor saves.
    if (editor.empty() && access_test_node_draft_ && result.operation &&
        result.operation->secret_reference == access_test_node_draft_->id) {
      access_test_node_draft_.reset();
    }
    response.Set("state", "saved");
  }
  ResolveJavascriptCallback(base::Value(callback_id), response);
}

void AegisUIHandler::OnAccessTestNodePrepared(
    content::WeakDocumentPtr document, std::string callback_id,
    std::string revision, aegis::access::AccessLocalCoreReady result) {
  if (!IsJavascriptAllowed() || !IsAccessOptionsDocument() ||
      !document.AsRenderFrameHostIfValid() ||
      document.AsRenderFrameHostIfValid() != access_options_document_.AsRenderFrameHostIfValid()) {
    return;
  }
  base::DictValue response;
  response.Set("revision", revision);
  response.Set("state", result.ready ? "prepared" : "savedUnavailable");
  if (result.ready) {
    const auto revision_number = aegis::access::ParseAccessOptionsRevision(revision);
    if (revision_number && access_test_node_service_) {
      response.Set("revokeToken",
          access_test_node_service_->TestNodeRevocationTokenAtRevision(*revision_number));
    }
    response.Set("port", static_cast<int>(result.port));
    response.Set("protocol", result.transport == aegis_access::RegisteredProxyTransport::kSocks5
                                 ? "SOCKS5" : "HTTP");
  } else {
    response.Set("reason", std::move(result.error));
  }
  ResolveJavascriptCallback(base::Value(callback_id), response);
}

void AegisUIHandler::HandleRevokeAccessTestNode(const base::ListValue& args) {
  if (args.size() != 3 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_string()) return;
  AllowJavascript();
  auto* profile = Profile::FromWebUI(web_ui());
  auto* service = IsAccessOptionsDocument() && profile && !profile->IsOffTheRecord()
      ? aegis::access::AccessOptionsService::GetOrCreate(profile) : nullptr;
  if (!service || !service->Admitted(aegis_access::AccessOptionsOperation::kImport) ||
      !service->Admitted(aegis_access::AccessOptionsOperation::kActivate)) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", "notAdmitted"));
    return;
  }
  const auto revision = aegis::access::ParseAccessOptionsRevision(args[1].GetString());
  if (!revision || !*revision) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", "invalidRevision"));
    return;
  }
  const bool requested = service->RevokeTestNodeProfileAtRevision(
      *revision, args[2].GetString(), base::BindOnce(
      [](base::WeakPtr<AegisUIHandler> self, content::WeakDocumentPtr document,
         std::string callback_id, bool confirmed) {
        if (self && self->IsJavascriptAllowed() && self->IsAccessOptionsDocument() &&
            document.AsRenderFrameHostIfValid() &&
            document.AsRenderFrameHostIfValid() ==
                self->access_options_document_.AsRenderFrameHostIfValid()) {
          self->ResolveJavascriptCallback(base::Value(callback_id),
              base::DictValue().Set("state", confirmed ? "revoked" : "uncertain"));
        }
      }, account_weak_factory_.GetWeakPtr(), access_options_document_, args[0].GetString()));
  if (!requested) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", "connectionChanged"));
  }
}
#endif

void AegisUIHandler::HandleGetImageOcrSettings(const base::ListValue& args) {
  if (args.size() != 1 || !args[0].is_string()) {
    return;
  }
  AllowJavascript();
  const auto* profile = Profile::FromWebUI(web_ui());
  if (!IsAegisWebUIProfileSupported(profile)) {
    RejectJavascriptCallback(args[0], base::Value("unavailable"));
    return;
  }
  ResolveJavascriptCallback(args[0],
                            aegis::ReadImageOcrSettings(*profile->GetPrefs()));
}

void AegisUIHandler::HandleSaveImageOcrSettings(const base::ListValue& args) {
  if (args.size() != 3 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_string()) {
    return;
  }
  AllowJavascript();
  auto* profile = Profile::FromWebUI(web_ui());
  if (!IsAegisWebUIProfileSupported(profile)) {
    RejectJavascriptCallback(args[0], base::Value("unavailable"));
    return;
  }
  if (!aegis::SaveImageOcrSettings(*profile->GetPrefs(), args[1].GetString(),
                                  args[2].GetString())) {
    RejectJavascriptCallback(args[0], base::Value("invalidEndpoint"));
    return;
  }
  ResolveJavascriptCallback(args[0],
                            aegis::ReadImageOcrSettings(*profile->GetPrefs()));
}

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
void AegisUIHandler::HandleGetCurrentAccessAccount(const base::ListValue& args) {
  if (args.size() != 1 || !args[0].is_string()) return;
  AllowJavascript();
  auto* service = ServiceForWebUI();
  if (!service) {
    ResolveJavascriptCallback(args[0], base::DictValue().Set("state", "unavailable"));
    return;
  }
  service->QueryCurrentAccessAccount(base::BindOnce(
      &AegisUIHandler::OnAccessAccountStatus, account_weak_factory_.GetWeakPtr(),
      args[0].GetString()));
}

void AegisUIHandler::HandleGetAccessAccountSnapshot(const base::ListValue& args) {
  if (args.size() != 1 || !args[0].is_string()) return;
  AllowJavascript();
  auto* service = ServiceForWebUI();
  ResolveJavascriptCallback(args[0], service ? service->CurrentAccessAccountSnapshot()
      : base::DictValue().Set("state", "unavailable"));
}

void AegisUIHandler::HandleSetAccessAccountUsageVisible(const base::ListValue& args) {
  if (args.size() != 1 || !args[0].is_bool()) return;
  auto* service = ServiceForWebUI();
  if (!service) return;
  AllowJavascript();
  if (args[0].GetBool()) {
    if (!access_usage_visibility_) {
      access_usage_visibility_ = service->ObserveAccessAccountUsage();
    }
  } else {
    access_usage_visibility_.RunAndReset();
  }
}

void AegisUIHandler::OnAccessAccountStatus(std::string callback_id, base::DictValue account) {
  if (IsJavascriptAllowed())
    ResolveJavascriptCallback(base::Value(callback_id), account);
}

#endif

void AegisUIHandler::HandleSetModuleEnabled(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() < 3 || !args[1].is_string() || !args[2].is_bool()) {
    return;
  }
  const base::Value& callback_id = args[0];
  const std::string& module = args[1].GetString();
  const bool enabled = args[2].GetBool();

  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    base::DictValue status = BuildStatus();
    status.Set("ok", false);
    ResolveJavascriptCallback(callback_id, status);
    return;
  }
  if (module == "trackerBlocking") {
    service->SetTrackerBlockingEnabled(enabled);
  } else if (module == "phishInterstitial") {
    service->SetPhishInterstitialEnabled(enabled);
  } else if (module == "fingerprintGuard") {
    service->SetFingerprintGuardEnabled(enabled);
  } else if (module == "minerGuard") {
    service->SetMinerGuardEnabled(enabled);
  } else if (module == "filterListAutoUpdate") {
    service->SetFilterListAutoUpdateEnabled(enabled);
  } else if (module == "linkSanitize") {
    service->SetLinkSanitizeEnabled(enabled);
  } else if (module == "cookieJanitor") {
    service->SetCookieJanitorEnabled(enabled);
  } else if (module == "cnameUncloak") {
    service->SetCnameUncloakEnabled(enabled);
  } else if (module == "bounceTracking") {
    service->SetBounceTrackingEnabled(enabled);
  } else if (module == "policyWorker") {
    service->SetPolicyWorkerEnabled(enabled);
  } else if (module == "privacyAi") {
    service->SetPrivacyAiEnabled(enabled);
  } else if (module == "aiControl") {
    if (enabled && !service->IsAiControlAvailable()) {
      base::DictValue status = BuildStatus();
      status.Set("ok", false);
      status.Set("error",
                 "AI control is unavailable while Incognito is active");
      ResolveJavascriptCallback(args[0], status);
      return;
    }
    service->SetAiControlEnabled(enabled);
  } else if (module == "browserAgent") {
    Profile* profile = Profile::FromWebUI(web_ui());
    const bool agent_profile_supported =
        aegis::IsAegisProfileSupported(profile);
    if (!agent_profile_supported ||
        !base::FeatureList::IsEnabled(aegis::features::kAegisAgent)) {
      base::DictValue status = BuildStatus();
      status.Set("ok", false);
      status.Set("error", "Browser Agent feature is unavailable");
      ResolveJavascriptCallback(callback_id, status);
      return;
    }
    aegis::agent::AegisAgentService* agent_service =
        aegis::agent::AegisAgentServiceFactory::GetForProfileIfExists(profile);
    profile->GetPrefs()->SetBoolean(aegis::prefs::kAgentEnabled, enabled);
    if (!enabled && agent_service) {
      agent_service->CancelAllForDisable();
    } else if (enabled && agent_service) {
      agent_service->ResumeMonitorsAfterEnable();
    } else if (enabled) {
      // Creating the service restores and schedules persisted monitors.
      aegis::agent::AegisAgentServiceFactory::GetForProfile(profile);
    }
  }

  ResolveJavascriptCallback(callback_id, BuildStatus());
}

void AegisUIHandler::HandleOpenBrowserAgent(const base::ListValue& args) {
  AllowJavascript();
  if (args.empty()) {
    return;
  }
  const base::Value& callback_id = args[0];
  base::DictValue status = BuildStatus();
#if BUILDFLAG(IS_ANDROID)
  const std::string section = args.size() > 1 && args[1].is_string()
      ? args[1].GetString() : std::string();
  const bool reading_settings = section == "reading" || section == "experiments" ||
                                section == "workspace";
  const char* suffix = section == "reading" ? "?mobileSettings=reading" :
      section == "experiments" ? "?mobileSettings=experiments" :
      section == "workspace" ? "?view=reading" : "";
  Profile* profile = Profile::FromWebUI(web_ui());
  if (!aegis::IsAegisProfileSupported(profile) ||
      !base::FeatureList::IsEnabled(aegis::features::kAegisAgent) ||
      (!reading_settings &&
       !profile->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled))) {
    status.Set("ok", false);
    status.Set("error", "Enable Browser Agent before opening it");
  } else {
    web_ui()->GetWebContents()->GetController().LoadURL(
        GURL(std::string(chrome::kChromeUIUntrustedAegisAgentURL) + suffix), content::Referrer(),
        ui::PAGE_TRANSITION_AUTO_TOPLEVEL, std::string());
    status.Set("ok", true);
  }
#else
  Profile* profile = Profile::FromWebUI(web_ui());
  BrowserWindowInterface* browser =
      FindOwningBrowser(web_ui()->GetWebContents());
  SidePanelUI* side_panel =
      browser ? SidePanelUI::From(browser) : nullptr;
  if (!aegis::IsAegisProfileSupported(profile) || !browser || !side_panel ||
      !base::FeatureList::IsEnabled(aegis::features::kAegisAgent) ||
      !profile->GetPrefs()->GetBoolean(aegis::prefs::kAgentEnabled)) {
    status.Set("ok", false);
    status.Set("error", "Enable Browser Agent before opening it");
  } else {
    side_panel->Show(SidePanelEntry::Id::kAegisAgent,
                     SidePanelOpenTrigger::kAegisAgent);
    status.Set("ok", true);
  }
#endif
  ResolveJavascriptCallback(callback_id, status);
}

void AegisUIHandler::HandleUpdateFilterLists(const base::ListValue& args) {
  AllowJavascript();
  if (args.empty() || !args[0].is_string()) {
    return;
  }
  const std::string callback_id = args[0].GetString();
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    OnFilterListsUpdated(callback_id, false);
    return;
  }
  service->UpdateFilterLists(
      base::BindOnce(&AegisUIHandler::OnFilterListsUpdated,
                     weak_factory_.GetWeakPtr(), callback_id));
}

void AegisUIHandler::OnFilterListsUpdated(std::string callback_id, bool ok) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  if (!ServiceForWebUI()) {
    ok = false;
  }
  base::DictValue status = BuildStatus();
  status.Set("ok", ok);
  ResolveJavascriptCallback(base::Value(callback_id), status);
}

void AegisUIHandler::HandleSummarizeActiveTab(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 1 || !args[0].is_string()) {
    return;
  }
  const std::string callback_id = args[0].GetString();
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    aegis::SummarizeResult result;
    result.error = kProfileUnavailableError;
    OnSummarized(callback_id, std::move(result));
    return;
  }
  content::WebContents* skip = web_ui()->GetWebContents();
  content::WebContents* target = FindHttpTab(skip);
  if (!service->IsPrivacyAiEnabled() || !service->IsPolicyWorkerEnabled()) {
    aegis::SummarizeResult result;
    result.error = "privacy summary or policy worker disabled";
    OnSummarized(callback_id, std::move(result));
    return;
  }
  if (!target) {
    aegis::SummarizeResult result;
    result.error = "no http(s) tab";
    OnSummarized(callback_id, std::move(result));
    return;
  }
  Profile* target_profile =
      Profile::FromBrowserContext(target->GetBrowserContext());
  if (!service->IsInitializedForProfile(target_profile)) {
    aegis::SummarizeResult result;
    result.error = "summary source profile is unavailable";
    OnSummarized(callback_id, std::move(result));
    return;
  }
  content::RenderFrameHost* rfh = target->GetPrimaryMainFrame();
  if (!rfh) {
    aegis::SummarizeResult result;
    result.error = "no render frame";
    OnSummarized(callback_id, std::move(result));
    return;
  }
  const content::NavigationEntry* entry =
      target->GetController().GetLastCommittedEntry();
  if (!entry) {
    aegis::SummarizeResult result;
    result.error = "no committed document";
    OnSummarized(callback_id, std::move(result));
    return;
  }
  const std::string url(target->GetLastCommittedURL().spec());
  const content::GlobalRenderFrameHostId frame_id = rfh->GetGlobalId();
  const int64_t document_sequence = entry->GetMainFrameDocumentSequenceNumber();
  auto client = std::make_unique<
      mojo::AssociatedRemote<chrome::mojom::ChromeRenderFrame>>();
  rfh->GetRemoteAssociatedInterfaces()->GetInterface(client.get());
  if (!client->is_bound()) {
    aegis::SummarizeResult result;
    result.error = "renderer unavailable";
    OnSummarized(callback_id, std::move(result));
    return;
  }
  chrome::mojom::ChromeRenderFrame* raw = client->get();
  raw->CollectAegisPageSignals(
      /*include_text=*/true,
      base::BindOnce(
          [](std::unique_ptr<mojo::AssociatedRemote<
                 chrome::mojom::ChromeRenderFrame>> keep_alive,
             base::WeakPtr<AegisUIHandler> self, std::string callback_id,
             content::GlobalRenderFrameHostId frame_id,
             int64_t document_sequence, std::string url,
             int32_t password_fields, int32_t forms,
             const std::vector<std::string>& form_actions,
             const std::string& title, const std::string& text_sample) {
            if (!self) {
              return;
            }
            self->OnPageSignals(std::move(callback_id), frame_id,
                                document_sequence, std::move(url),
                                password_fields, forms, title, text_sample);
          },
          std::move(client), weak_factory_.GetWeakPtr(), callback_id, frame_id,
          document_sequence, url));
}

void AegisUIHandler::OnPageSignals(std::string callback_id,
                                   content::GlobalRenderFrameHostId frame_id,
                                   int64_t document_sequence,
                                   std::string url,
                                   int32_t password_fields,
                                   int32_t forms,
                                   const std::string& title,
                                   const std::string& text_sample) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  content::RenderFrameHost* rfh = content::RenderFrameHost::FromID(frame_id);
  content::WebContents* target =
      rfh ? content::WebContents::FromRenderFrameHost(rfh) : nullptr;
  aegis::AegisService* service = ServiceForWebUI();
  Profile* target_profile =
      target ? Profile::FromBrowserContext(target->GetBrowserContext())
             : nullptr;
  if (!service || !service->IsInitializedForProfile(target_profile)) {
    aegis::SummarizeResult result;
    result.error = "summary source profile changed during capture";
    OnSummarized(std::move(callback_id), std::move(result));
    return;
  }
  const content::NavigationEntry* entry =
      target ? target->GetController().GetLastCommittedEntry() : nullptr;
  const GURL parsed_url(url);
  if (!target || target->GetPrimaryMainFrame() != rfh || !entry ||
      entry->GetMainFrameDocumentSequenceNumber() != document_sequence ||
      target->GetLastCommittedURL().spec() != url ||
      !parsed_url.SchemeIsHTTPOrHTTPS() || url.size() > kMaxCaptureUrlBytes ||
      !base::IsStringUTF8(title) || !base::IsStringUTF8(text_sample) ||
      text_sample.size() > kMaxCaptureTextBytes || password_fields < 0 ||
      password_fields > kMaxCaptureFieldCount || forms < 0 ||
      forms > kMaxCaptureFieldCount) {
    aegis::SummarizeResult result;
    result.error = "page navigated during summary capture";
    OnSummarized(std::move(callback_id), std::move(result));
    return;
  }

  aegis::PageSnapshot snapshot;
  snapshot.url = std::move(url);
  snapshot.title = base::TruncateUTF8ToByteSize(title, kMaxCaptureTitleBytes);
  snapshot.text_sample = text_sample;
  snapshot.password_fields = password_fields;
  snapshot.forms = forms;

  PendingSummary pending;
  pending.request_id = base::UnguessableToken::Create().ToString();
  pending.original = snapshot;
  pending.frame_id = frame_id;
  pending.document_sequence = document_sequence;
  pending.model_provider = service->ConfiguredModelProvider();
  pending.model_base_url = service->ConfiguredModelBaseUrl();
  pending.model_name = service->ConfiguredModelName();
  pending.created = base::TimeTicks::Now();
  pending_summary_ = pending;

  base::DictValue response;
  response.Set("ok", true);
  response.Set("requestId", pending.request_id);
  response.Set("modelProvider", pending.model_provider);
  response.Set("modelBaseUrl", pending.model_base_url);
  response.Set("modelName", pending.model_name);
  base::DictValue snapshot_value;
  snapshot_value.Set("url", snapshot.url);
  snapshot_value.Set("title", snapshot.title);
  snapshot_value.Set("textSample", snapshot.text_sample);
  snapshot_value.Set("passwordFields", snapshot.password_fields);
  snapshot_value.Set("forms", snapshot.forms);
  response.Set("snapshot", std::move(snapshot_value));
  ResolveJavascriptCallback(base::Value(callback_id), response);
}

void AegisUIHandler::HandleCompletePreparedSummary(
    const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 3 || !args[0].is_string() || !args[1].is_string()) {
    return;
  }
  const std::string callback_id = args[0].GetString();
  const std::string request_id = args[1].GetString();
  auto reject = [this, &callback_id](std::string error) {
    aegis::SummarizeResult result;
    result.error = std::move(error);
    OnSummarized(callback_id, std::move(result));
  };

  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    pending_summary_.reset();
    reject(kProfileUnavailableError);
    return;
  }

  if (!pending_summary_ || pending_summary_->request_id != request_id) {
    reject("invalid or replayed summary request");
    return;
  }
  PendingSummary pending = std::move(*pending_summary_);
  pending_summary_.reset();
  if (base::TimeTicks::Now() - pending.created > kSummaryRequestTtl) {
    reject("summary request expired");
    return;
  }

  content::RenderFrameHost* rfh =
      content::RenderFrameHost::FromID(pending.frame_id);
  content::WebContents* target =
      rfh ? content::WebContents::FromRenderFrameHost(rfh) : nullptr;
  Profile* target_profile =
      target ? Profile::FromBrowserContext(target->GetBrowserContext())
             : nullptr;
  const content::NavigationEntry* entry =
      target ? target->GetController().GetLastCommittedEntry() : nullptr;
  if (!service->IsInitializedForProfile(target_profile)) {
    reject("summary source profile changed before completion");
    return;
  }
  if (!target || target->GetPrimaryMainFrame() != rfh || !entry ||
      entry->GetMainFrameDocumentSequenceNumber() !=
          pending.document_sequence ||
      target->GetLastCommittedURL().spec() != pending.original.url) {
    reject("page navigated before summary completion");
    return;
  }

  std::optional<aegis::PreparedSummary> prepared =
      ParsePreparedSummary(args[2]);
  if (!prepared) {
    reject("invalid prepared summary payload");
    return;
  }
  const std::string locale = g_browser_process->GetApplicationLocale();
  if (active_model_request_id_) {
    aegis::SummarizeResult result;
    result.error = "model request already in progress";
    ResolveJavascriptCallback(base::Value(callback_id),
                              SummarizeToDict(result));
    return;
  }
  active_model_request_id_ = service->SummarizePreparedPage(
      std::move(pending.original), std::move(*prepared), locale,
      pending.model_provider, pending.model_base_url, pending.model_name,
      base::BindOnce(&AegisUIHandler::OnSummarized, weak_factory_.GetWeakPtr(),
                     std::move(callback_id)));
}

void AegisUIHandler::HandleCancelPreparedSummary(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) {
    return;
  }
  const base::Value& callback_id = args[0];
  const std::string& request_id = args[1].GetString();
  const bool cancelled =
      pending_summary_ && pending_summary_->request_id == request_id;
  if (cancelled) {
    pending_summary_.reset();
  }
  base::DictValue result;
  result.Set("ok", cancelled);
  ResolveJavascriptCallback(callback_id, result);
}

void AegisUIHandler::OnSummarized(std::string callback_id,
                                  aegis::SummarizeResult result) {
  active_model_request_id_.reset();
  if (!IsJavascriptAllowed()) {
    return;
  }
  if (!ServiceForWebUI()) {
    result = aegis::SummarizeResult();
    result.error = kProfileUnavailableError;
  }
  ResolveJavascriptCallback(base::Value(callback_id), SummarizeToDict(result));
}

void AegisUIHandler::HandleSetModelSettings(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 6 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_string() || !args[3].is_string() || !args[4].is_string() ||
      !args[5].is_bool()) {
    return;
  }
  const std::string callback_id = args[0].GetString();
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    OnModelSettingsSaved(callback_id, false, kProfileUnavailableError);
    return;
  }
  service->SetModelSettings(
      args[1].GetString(), args[2].GetString(), args[3].GetString(),
      args[4].GetString(), args[5].GetBool(),
      base::BindOnce(&AegisUIHandler::OnModelSettingsSaved,
                     weak_factory_.GetWeakPtr(), callback_id));
}

void AegisUIHandler::OnModelSettingsSaved(std::string callback_id,
                                          bool ok,
                                          std::string error) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  if (!ServiceForWebUI()) {
    ok = false;
    error = kProfileUnavailableError;
  }
  base::DictValue status = BuildStatus();
  status.Set("ok", ok);
  if (!ok) {
    status.Set("error", std::move(error));
  }
  ResolveJavascriptCallback(base::Value(callback_id), status);
}

void AegisUIHandler::HandleListModels(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 4 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_string() || !args[3].is_string()) {
    return;
  }
  const std::string callback_id = args[0].GetString();
  const std::string provider = args[1].GetString();
  const std::string requested_base_url = args[2].GetString();
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    OnModelsListed(callback_id, provider, std::string(), false,
                   kProfileUnavailableError, {});
    return;
  }
  const std::optional<std::string> normalized_base_url =
      service->ResolveModelBaseUrl(provider, requested_base_url);
  const std::string reported_base_url =
      normalized_base_url.value_or(std::string(
          base::TrimWhitespaceASCII(requested_base_url, base::TRIM_ALL)));
  service->ListModels(provider, requested_base_url, args[3].GetString(),
                      base::BindOnce(&AegisUIHandler::OnModelsListed,
                                     weak_factory_.GetWeakPtr(), callback_id,
                                     provider, reported_base_url));
}

void AegisUIHandler::OnModelsListed(std::string callback_id,
                                    std::string provider,
                                    std::string base_url,
                                    bool ok,
                                    std::string error,
                                    std::vector<std::string> models) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  base::DictValue dict;
  dict.Set("ok", ok);
  dict.Set("error", std::move(error));
  dict.Set("modelProvider", provider);
  dict.Set("modelBaseUrl", base_url);
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    dict.Set("ok", false);
    dict.Set("error", kProfileUnavailableError);
    dict.Set("modelApiKeyConfigured", false);
    dict.Set("modelCredentialState", "");
    models.clear();
  } else {
    dict.Set("modelApiKeyConfigured",
             service->HasModelApiKey(provider, base_url));
    dict.Set("modelCredentialState",
             service->ModelCredentialState(provider, base_url));
  }
  base::ListValue list;
  for (const std::string& name : models) {
    list.Append(name);
  }
  dict.Set("models", std::move(list));
  ResolveJavascriptCallback(base::Value(callback_id), dict);
}

void AegisUIHandler::HandleParseMetalink(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) {
    return;
  }
  if (!RequireSupportedProfile(args[0])) {
    return;
  }
  pending_metalink_.reset();
  aegis::ParseMetalink(
      args[1].GetString(),
      base::BindOnce(&AegisUIHandler::OnMetalinkParsed,
                     weak_factory_.GetWeakPtr(), args[0].GetString()));
}

void AegisUIHandler::OnMetalinkParsed(std::string callback_id,
                                      aegis::MetalinkParseResult result) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  base::DictValue response = MetalinkToPreview(result);
  if (result.ok) {
    PendingMetalink pending;
    pending.request_id = base::UnguessableToken::Create().ToString();
    pending.result = std::move(result);
    pending.created = base::TimeTicks::Now();
    response.Set("requestId", pending.request_id);
    pending_metalink_ = std::move(pending);
  }
  ResolveJavascriptCallback(base::Value(callback_id), response);
}

void AegisUIHandler::HandleStartMetalinkDownload(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) {
    return;
  }
  const base::Value& callback_id = args[0];
  if (!RequireSupportedProfile(callback_id)) {
    return;
  }
  const std::string& request_id = args[1].GetString();
  base::DictValue response;
  if (!pending_metalink_ || pending_metalink_->request_id != request_id) {
    response.Set("ok", false);
    response.Set("error", "invalid or replayed Metalink request");
    ResolveJavascriptCallback(callback_id, response);
    return;
  }
  PendingMetalink pending = std::move(*pending_metalink_);
  pending_metalink_.reset();
  if (base::TimeTicks::Now() - pending.created > kMetalinkRequestTtl) {
    response.Set("ok", false);
    response.Set("error", "Metalink request expired");
    ResolveJavascriptCallback(callback_id, response);
    return;
  }
  aegis::StartVerifiedMetalinkDownload(
      Profile::FromWebUI(web_ui()), web_ui()->GetWebContents(),
      std::move(pending.result),
      base::BindOnce(&AegisUIHandler::OnMetalinkStarted,
                     weak_factory_.GetWeakPtr(), callback_id.GetString()));
}

void AegisUIHandler::OnMetalinkStarted(std::string callback_id,
                                       bool ok,
                                       std::string error) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  base::DictValue response;
  response.Set("ok", ok);
  response.Set("error", std::move(error));
  ResolveJavascriptCallback(base::Value(callback_id), response);
}

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
void AegisUIHandler::HandleParseTorrent(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) {
    return;
  }
  if (!RequireSupportedProfile(args[0])) {
    return;
  }
  pending_torrent_.reset();
  const std::string& encoded = args[1].GetString();
  base::DictValue failure;
  if (encoded.size() > ((kMaxTorrentBytes + 2) / 3) * 4 + 4) {
    failure.Set("ok", false);
    failure.Set("error", "torrent metadata exceeds the 4 MiB limit");
    ResolveJavascriptCallback(args[0], failure);
    return;
  }
  std::optional<std::vector<uint8_t>> decoded = base::Base64Decode(encoded);
  if (!decoded || decoded->empty() || decoded->size() > kMaxTorrentBytes) {
    failure.Set("ok", false);
    failure.Set("error", "torrent metadata is not valid base64");
    ResolveJavascriptCallback(args[0], failure);
    return;
  }
  std::vector<uint8_t> pending_bytes = *decoded;
  aegis::AegisTorrentClient::GetInstance()->ValidateTorrent(
      std::move(*decoded),
      base::BindOnce(&AegisUIHandler::OnTorrentValidated,
                     weak_factory_.GetWeakPtr(), args[0].GetString(),
                     std::move(pending_bytes), std::string()));
}

void AegisUIHandler::HandleParseMagnet(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) {
    return;
  }
  if (!RequireSupportedProfile(args[0])) {
    return;
  }
  pending_torrent_.reset();
  const std::string& magnet_uri = args[1].GetString();
  base::DictValue failure;
  if (magnet_uri.empty() || magnet_uri.size() > aegis::kMaxMagnetPreviewBytes) {
    failure.Set("ok", false);
    failure.Set("error", "magnet link is invalid or too large");
    ResolveJavascriptCallback(args[0], failure);
    return;
  }
  aegis::AegisTorrentClient::GetInstance()->ValidateMagnet(
      magnet_uri,
      base::BindOnce(&AegisUIHandler::OnTorrentValidated,
                     weak_factory_.GetWeakPtr(), args[0].GetString(),
                     std::vector<uint8_t>(), magnet_uri));
}

void AegisUIHandler::OnTorrentValidated(
    std::string callback_id,
    std::vector<uint8_t> torrent_data,
    std::string magnet_uri,
    aegis::mojom::TorrentPreviewPtr preview) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  if (!preview) {
    preview = aegis::mojom::TorrentPreview::New();
    preview->error = "torrent service disconnected";
  }
  base::DictValue response = TorrentToPreview(*preview);
  if (preview->ok) {
    // 每次预览读取当前全局默认值，避免设置页打开后保存的新参数被旧值覆盖。
    const aegis::DownloadSettings settings =
        aegis::ReadDownloadSettings(*g_browser_process->local_state());
    response.Set("defaultDhtEnabled", settings.torrent_dht_enabled);
    response.Set("defaultPexEnabled", settings.torrent_pex_enabled);
    response.Set("defaultDownloadLimitKib", settings.torrent_download_limit_kib);
    response.Set("defaultUploadLimitKib", settings.torrent_upload_limit_kib);
    PendingTorrent pending;
    pending.request_id = base::UnguessableToken::Create().ToString();
    pending.torrent_data = std::move(torrent_data);
    pending.magnet_uri = std::move(magnet_uri);
    pending.created = base::TimeTicks::Now();
    response.Set("requestId", pending.request_id);
    pending_torrent_ = std::move(pending);
  }
  ResolveJavascriptCallback(base::Value(callback_id), response);
}

void AegisUIHandler::HandleStartTorrent(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 5 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_list() || !args[3].is_dict() || !args[4].is_bool()) {
    return;
  }
  const std::string callback_id = args[0].GetString();
  if (!RequireSupportedProfile(args[0])) {
    return;
  }
  const std::string& request_id = args[1].GetString();
  auto fail = [this, &callback_id](std::string error) {
    base::DictValue response;
    response.Set("ok", false);
    response.Set("error", std::move(error));
    ResolveJavascriptCallback(base::Value(callback_id), response);
  };
  if (!pending_torrent_ || pending_torrent_->request_id != request_id) {
    fail("invalid or replayed torrent request");
    return;
  }
  PendingTorrent pending = std::move(*pending_torrent_);
  pending_torrent_.reset();
  if (base::TimeTicks::Now() - pending.created > kTorrentRequestTtl) {
    fail("torrent request expired");
    return;
  }

  std::vector<uint32_t> selected_files;
  if (args[2].GetList().size() > kMaxTorrentFiles) {
    fail("too many selected torrent files");
    return;
  }
  for (const base::Value& value : args[2].GetList()) {
    if (!value.is_int() || value.GetInt() < 0) {
      fail("selected torrent file index is invalid");
      return;
    }
    selected_files.push_back(static_cast<uint32_t>(value.GetInt()));
  }
  std::ranges::sort(selected_files);
  selected_files.erase(
      std::unique(selected_files.begin(), selected_files.end()),
      selected_files.end());

  const base::DictValue& source_options = args[3].GetDict();
  const std::optional<bool> enable_dht = source_options.FindBool("enableDht");
  const std::optional<bool> enable_pex = source_options.FindBool("enablePex");
  const std::optional<int> download_limit =
      ReadInteger(source_options, "downloadLimitKib");
  const std::optional<int> upload_limit =
      ReadInteger(source_options, "uploadLimitKib");
  if (!enable_dht || !enable_pex || !download_limit || !upload_limit ||
      !aegis::IsValidTorrentRateLimit(*download_limit) ||
      !aegis::IsValidTorrentRateLimit(*upload_limit)) {
    fail("torrent options are invalid");
    return;
  }

  Profile* profile = Profile::FromWebUI(web_ui());
  PrefService* prefs = profile->GetPrefs();
  if (!prefs->GetBoolean(aegis::prefs::kTorrentDisclosureAcknowledged)) {
    if (!args[4].GetBool()) {
      fail("torrent privacy disclosure must be acknowledged");
      return;
    }
    prefs->SetBoolean(aegis::prefs::kTorrentDisclosureAcknowledged, true);
  }
  DownloadPrefs* download_prefs = DownloadPrefs::FromBrowserContext(profile);
  const base::FilePath destination = download_prefs->DownloadPath();
  if (destination.empty()) {
    fail("download directory is unavailable");
    return;
  }

  auto options = aegis::mojom::TorrentOptions::New();
  options->enable_dht = *enable_dht;
  options->enable_pex = *enable_pex;
  options->download_limit_kib = static_cast<uint32_t>(*download_limit);
  options->upload_limit_kib = static_cast<uint32_t>(*upload_limit);
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    fail(kProfileUnavailableError);
    return;
  }
  aegis::AegisTorrentClient::GetInstance()->StartTorrent(
      service->torrent_owner_id(), std::move(pending.torrent_data),
      std::move(pending.magnet_uri), destination, std::move(selected_files),
      std::move(options),
      base::BindOnce(&AegisUIHandler::OnTorrentStarted,
                     weak_factory_.GetWeakPtr(), std::move(callback_id)));
}

void AegisUIHandler::OnTorrentStarted(std::string callback_id,
                                      bool ok,
                                      const std::string& error,
                                      const std::string& task_id) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  if (ok) {
    Profile::FromWebUI(web_ui())->GetPrefs()->SetString(
        aegis::prefs::kLastTorrentTaskId, task_id);
  }
  base::DictValue response;
  response.Set("ok", ok);
  response.Set("error", error);
  response.Set("taskId", task_id);
  ResolveJavascriptCallback(base::Value(callback_id), response);
}

void AegisUIHandler::HandleGetTorrentStatus(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) {
    return;
  }
  if (!RequireSupportedProfile(args[0])) {
    return;
  }
  const std::string& task_id = args[1].GetString();
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    base::DictValue response;
    response.Set("found", false);
    response.Set("error", kProfileUnavailableError);
    ResolveJavascriptCallback(args[0], response);
    return;
  }
  const std::string expected =
      aegis::AegisTorrentClient::GetInstance()->CurrentTaskId(
          service->torrent_owner_id());
  if (task_id.empty() || task_id != expected) {
    base::DictValue response;
    response.Set("found", false);
    response.Set("error", "torrent task is not available in this profile");
    ResolveJavascriptCallback(args[0], response);
    return;
  }
  aegis::AegisTorrentClient::GetInstance()->GetStatus(
      service->torrent_owner_id(), task_id,
      base::BindOnce(&AegisUIHandler::OnTorrentStatus,
                     weak_factory_.GetWeakPtr(), args[0].GetString()));
}

void AegisUIHandler::OnTorrentStatus(std::string callback_id,
                                     aegis::mojom::TorrentStatusPtr status) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  if (!status) {
    status = aegis::mojom::TorrentStatus::New();
    status->error = "torrent service disconnected";
  }
  ResolveJavascriptCallback(base::Value(callback_id),
                            TorrentStatusToDict(*status));
}

void AegisUIHandler::HandleControlTorrent(const base::ListValue& args) {
  AllowJavascript();
  if (args.size() != 3 || !args[0].is_string() || !args[1].is_string() ||
      !args[2].is_string()) {
    return;
  }
  if (!RequireSupportedProfile(args[0])) {
    return;
  }
  const std::string task_id = args[1].GetString();
  const std::string& action = args[2].GetString();
  aegis::AegisService* service = ServiceForWebUI();
  if (!service) {
    OnTorrentControlled(args[0].GetString(), action, task_id, false);
    return;
  }
  const std::string expected =
      aegis::AegisTorrentClient::GetInstance()->CurrentTaskId(
          service->torrent_owner_id());
  if (task_id.empty() || task_id != expected) {
    OnTorrentControlled(args[0].GetString(), action, task_id, false);
    return;
  }
  auto callback = base::BindOnce(&AegisUIHandler::OnTorrentControlled,
                                 weak_factory_.GetWeakPtr(),
                                 args[0].GetString(), action, task_id);
  if (action == "pause") {
    aegis::AegisTorrentClient::GetInstance()->Pause(
        service->torrent_owner_id(), task_id, std::move(callback));
  } else if (action == "resume") {
    aegis::AegisTorrentClient::GetInstance()->Resume(
        service->torrent_owner_id(), task_id, std::move(callback));
  } else if (action == "cancel") {
    aegis::AegisTorrentClient::GetInstance()->Cancel(
        service->torrent_owner_id(), task_id, false, std::move(callback));
  } else {
    OnTorrentControlled(args[0].GetString(), action, task_id, false);
  }
}

void AegisUIHandler::OnTorrentControlled(std::string callback_id,
                                         std::string action,
                                         std::string task_id,
                                         bool ok) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  if (action == "cancel" && ok) {
    PrefService* prefs = Profile::FromWebUI(web_ui())->GetPrefs();
    if (prefs->GetString(aegis::prefs::kLastTorrentTaskId) == task_id) {
      prefs->ClearPref(aegis::prefs::kLastTorrentTaskId);
    }
  }
  base::DictValue response;
  response.Set("ok", ok);
  ResolveJavascriptCallback(base::Value(callback_id), response);
}
#endif
