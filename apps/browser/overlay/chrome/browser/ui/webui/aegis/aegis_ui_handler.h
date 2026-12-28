// Copyright 2026 GCSA
// Intended path: chrome/browser/ui/webui/aegis/aegis_ui_handler.h

#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AEGIS_UI_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AEGIS_UI_HANDLER_H_

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/aegis_service.h"
#include "chrome/browser/aegis/metalink_parser.h"
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "chrome/services/aegis_torrent/public/mojom/aegis_torrent_service.mojom.h"
#endif
#if BUILDFLAG(IS_MAC)
namespace aegis::access {
struct AccessOptionsSnapshot;
struct AccessLocalCoreReady;
struct AccessTestProfileSaveResult;
enum class TestNodePreviewStatus;
struct TestNodePreviewResult;
struct AccessTestNodeSecretReference;
class AccessOptionsService;
template <typename T> struct StoreResult;
}
#endif
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_ui_message_handler.h"
#include "content/public/browser/weak_document_ptr.h"

class TabListInterface;

namespace content {
class WebContents;
}

namespace aegis {

// 只在设置页所在窗口内选择最近的 HTTP(S) 标签，避免跨窗口、Profile 或
// 无痕会话读取页面。三端共用同一选择规则。
content::WebContents* FindSummarySourceTabInList(
    TabListInterface* list,
    content::WebContents* settings_tab);

}  // namespace aegis

class AegisUIHandler : public content::WebUIMessageHandler,
                       public content::WebContentsObserver,
                       public aegis::AegisServiceObserver {
 public:
  AegisUIHandler();
  AegisUIHandler(const AegisUIHandler&) = delete;
  AegisUIHandler& operator=(const AegisUIHandler&) = delete;
  ~AegisUIHandler() override;

  // content::WebUIMessageHandler:
  void RegisterMessages() override;
#if !BUILDFLAG(IS_ANDROID)
  void OnJavascriptDisallowed() override;
#endif

  // aegis::AegisServiceObserver:
  void OnAegisStateChanged() override;

 private:
  aegis::AegisService* ServiceForWebUI();
  bool RequireSupportedProfile(const base::Value& callback_id);
  base::DictValue BuildStatus();
  void HandleGetStatus(const base::ListValue& args);
  void HandleGetImageOcrSettings(const base::ListValue& args);
  void HandleSaveImageOcrSettings(const base::ListValue& args);
  void HandleSetModuleEnabled(const base::ListValue& args);
  void HandleOpenBrowserAgent(const base::ListValue& args);
  void HandleUpdateFilterLists(const base::ListValue& args);
  void HandleSummarizeActiveTab(const base::ListValue& args);
  void HandleCompletePreparedSummary(const base::ListValue& args);
  void HandleCancelPreparedSummary(const base::ListValue& args);
  void HandleSetModelSettings(const base::ListValue& args);
  void HandleListModels(const base::ListValue& args);
#if !BUILDFLAG(IS_ANDROID)
  struct PendingAssistantSettings;
  void HandleAssistantModels(const base::ListValue& args);
  bool IsAssistantSettingsDocument(bool require_ai_page = true);
  void OnAssistantSettingsReady(std::string id, std::string body,
                                std::string url, std::string error);
  void FinishAssistantSettings(std::string id,
                               std::optional<std::string> body);
  void FailAssistantSettings(const std::string& id, const std::string& error);
  std::map<std::string, std::unique_ptr<PendingAssistantSettings>> assistant_settings_;
#endif
  void HandleParseMetalink(const base::ListValue& args);
  void HandleStartMetalinkDownload(const base::ListValue& args);
#if BUILDFLAG(IS_MAC)
  void DidFinishNavigation(content::NavigationHandle* navigation) override;
  bool IsAccessOptionsDocument() const;
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  void HandleParseTorrent(const base::ListValue& args);
  void HandleParseMagnet(const base::ListValue& args);
  void HandleStartTorrent(const base::ListValue& args);
  void HandleGetTorrentStatus(const base::ListValue& args);
  void HandleControlTorrent(const base::ListValue& args);
#endif
  void OnFilterListsUpdated(std::string callback_id, bool ok);
  void OnPageSignals(std::string callback_id,
                     content::GlobalRenderFrameHostId frame_id,
                     int64_t document_sequence,
                     std::string url,
                     int32_t password_fields,
                     int32_t forms,
                     const std::string& title,
                     const std::string& text_sample);
  void OnSummarized(std::string callback_id, aegis::SummarizeResult result);
  void OnModelSettingsSaved(std::string callback_id,
                            bool ok,
                            std::string error);
  void OnModelsListed(std::string callback_id,
                      std::string provider,
                      std::string base_url,
                      bool ok,
                      std::string error,
                      std::vector<std::string> models);
  void OnMetalinkStarted(std::string callback_id, bool ok, std::string error);
  void OnMetalinkParsed(std::string callback_id,
                        aegis::MetalinkParseResult result);
#if BUILDFLAG(IS_MAC)
  void HandleGetAccessOptionsCapabilities(const base::ListValue& args);
  void HandleReadAccessOptions(const base::ListValue& args);
  void HandlePreviewAccessTestNode(const base::ListValue& args);
  void HandleCancelAccessTestNodePreview(const base::ListValue& args);
  void HandleDiscardAccessTestNodeDraft(const base::ListValue& args);
  void HandleApplyAccessTestNode(const base::ListValue& args);
  void HandleApplyAccessTestNodePreferences(const base::ListValue& args);
  void HandleQueryAccessTestNodeApply(const base::ListValue& args);
  void HandleRevokeAccessTestNode(const base::ListValue& args);
  void OnAccessTestNodeSaved(content::WeakDocumentPtr document,
      std::string callback_id, std::string editor, uint64_t generation,
      aegis::access::AccessTestProfileSaveResult result);
  void OnAccessTestNodePrepared(content::WeakDocumentPtr document,
      std::string callback_id, std::string revision,
      aegis::access::AccessLocalCoreReady result);
  void OnAccessTestNodeDiscarded(std::string callback_id, uint64_t generation,
      std::string editor, aegis::access::TestNodePreviewStatus status);
  aegis::access::AccessOptionsService* EnsureAccessTestNodeEditor();
  void CloseAccessTestNodeEditor();
  void OnAccessTestNodePreview(std::string callback_id,
                               uint64_t generation,
                               std::string editor,
                               aegis::access::TestNodePreviewResult preview);

  void OnAccessOptionsRead(content::WeakDocumentPtr document,
      std::string callback_id,
      aegis::access::StoreResult<aegis::access::AccessOptionsSnapshot> result);
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  void HandleGetCurrentAccessAccount(const base::ListValue& args);
  void HandleGetAccessAccountSnapshot(const base::ListValue& args);
  void HandleSetAccessAccountUsageVisible(const base::ListValue& args);
  void OnAccessAccountStatus(std::string callback_id, base::DictValue account);
#endif
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  void OnTorrentValidated(std::string callback_id,
                          std::vector<uint8_t> torrent_data,
                          std::string magnet_uri,
                          aegis::mojom::TorrentPreviewPtr preview);
  void OnTorrentStarted(std::string callback_id,
                        bool ok,
                        const std::string& error,
                        const std::string& task_id);
  void OnTorrentStatus(std::string callback_id,
                       aegis::mojom::TorrentStatusPtr status);
  void OnTorrentControlled(std::string callback_id,
                           std::string action,
                           std::string task_id,
                           bool ok);
#endif

  struct PendingSummary {
    std::string request_id;
    aegis::PageSnapshot original;
    content::GlobalRenderFrameHostId frame_id;
    int64_t document_sequence = 0;
    std::string model_provider;
    std::string model_base_url;
    std::string model_name;
    base::TimeTicks created;
  };

  struct PendingMetalink {
    std::string request_id;
    aegis::MetalinkParseResult result;
    base::TimeTicks created;
  };

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  struct PendingTorrent {
    std::string request_id;
    std::vector<uint8_t> torrent_data;
    std::string magnet_uri;
    base::TimeTicks created;
  };
#endif

  std::optional<PendingSummary> pending_summary_;
  std::optional<std::string> active_model_request_id_;
  std::optional<PendingMetalink> pending_metalink_;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  std::optional<PendingTorrent> pending_torrent_;
#endif
#if BUILDFLAG(IS_MAC)
  content::WeakDocumentPtr access_options_document_;
  base::WeakPtr<aegis::access::AccessOptionsService> access_test_node_service_;
  std::string access_test_node_editor_;
  std::unique_ptr<aegis::access::AccessTestNodeSecretReference>
      access_test_node_draft_;
  uint64_t access_test_node_preview_generation_ = 0;
#endif
  base::ScopedObservation<aegis::AegisService, aegis::AegisServiceObserver>
      service_observation_{this};

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  base::ScopedClosureRunner access_usage_visibility_;
  base::WeakPtrFactory<AegisUIHandler> account_weak_factory_{this};
#endif
  base::WeakPtrFactory<AegisUIHandler> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_AEGIS_UI_HANDLER_H_
