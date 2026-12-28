// Copyright 2026 GCSA

#include "chrome/browser/ui/webui/aegis_agent/aegis_agent_ui.h"

#include <string>
#include <memory>
#include <map>
#include <deque>
#include <algorithm>
#include "base/uuid.h"
#include "base/supports_user_data.h"

#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/memory/ref_counted_memory.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "net/base/load_flags.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/cpp/simple_url_loader_stream_consumer.h"

#include "base/feature_list.h"
#include "base/strings/string_util.h"
#include "base/json/json_reader.h"
#include "ui/base/resource/resource_bundle.h"
#if BUILDFLAG(IS_WIN)
#include "chrome/browser/aegis/question_panel.h"
#endif
#include "chrome/browser/aegis/aegis_profile_support.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/webui/aegis_agent/aegis_agent_page_handler.h"
#include "chrome/browser/ui/webui/aegis_agent/assistant_runtime.h"
#if !BUILDFLAG(IS_ANDROID)
#include "chrome/browser/ui/webui/theme_source.h"
#endif
#include "chrome/browser/ui/webui/webui_embedding_context.h"
#include "chrome/common/aegis/features.h"
#include "chrome/common/webui_url_constants.h"
#include "chrome/grit/aegis_agent_resources.h"
#include "chrome/grit/aegis_agent_resources_map.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/url_data_source.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/base/webui/web_ui_util.h"
#include "ui/webui/webui_util.h"

namespace {

// 下载器从内置模型清单读取白名单，与界面和推理使用相同目录。
// 原生获取适配来源站的 CORS；客户端不能指定其他地址、正文或凭据。
std::optional<size_t> TranslationAssetSize(const std::string& path) {
  const auto manifest = base::JSONReader::Read(
      ui::ResourceBundle::GetSharedInstance().LoadDataResourceString(
          IDR_AEGIS_AGENT_LOCAL_LOCAL_AI_TRANSLATION_MANIFEST_JSON),
      base::JSON_PARSE_RFC);
  if (!manifest || !manifest->is_list()) return std::nullopt;
  for (const auto& row : manifest->GetList()) {
    if (!row.is_dict()) continue;
    const auto* attachment = row.GetDict().FindDict("attachment");
    if (!attachment) continue;
    const auto* location = attachment->FindString("location");
    const auto size = attachment->FindInt("size");
    if (location && size && *size > 0 && path == "local_ai/download/" + *location)
      return static_cast<size_t>(*size);
  }
  return std::nullopt;
}
class TranslationDownload;
struct TranslationDownloads {
  std::map<std::string, scoped_refptr<TranslationDownload>> active;
  std::deque<std::string> cancelled;
};
class TranslationDownloadOwner : public base::SupportsUserData::Data {
 public:
  std::shared_ptr<TranslationDownloads> downloads =
      std::make_shared<TranslationDownloads>();
};
std::shared_ptr<TranslationDownloads> DownloadsForContext(
    content::BrowserContext* context) {
  static const char key[] = "aegis-translation-downloads";
  if (!context->GetUserData(key))
    context->SetUserData(key, std::make_unique<TranslationDownloadOwner>());
  return static_cast<TranslationDownloadOwner*>(context->GetUserData(key))->downloads;
}
// 模型超过 SimpleURLLoader 的 5 MiB 字符串上限，按固定大小流式接收。
class TranslationDownload : public base::RefCounted<TranslationDownload>,
                            public network::SimpleURLLoaderStreamConsumer {
 public:
  TranslationDownload(std::unique_ptr<network::SimpleURLLoader> loader,
      std::shared_ptr<TranslationDownloads> downloads, std::string job, size_t size,
      content::WebUIDataSource::GotDataCallback callback)
      : loader_(std::move(loader)), downloads_(std::move(downloads)), job_(std::move(job)), size_(size),
        callback_(std::move(callback)) {}
  void Start(network::SharedURLLoaderFactory* factory) {
    downloads_->active[job_] = this;
    // 慢速下载仍有数据时继续接收。整包上限由发起下载的客户端控制。
    idle_timer_.Start(FROM_HERE, base::Minutes(10), this,
                      &TranslationDownload::Cancel);
    loader_->DownloadAsStream(factory, this);
  }
  void Cancel() { Finish(false); }
 private:
  friend class base::RefCounted<TranslationDownload>;
  ~TranslationDownload() override = default;
  void OnDataReceived(std::string_view chunk, base::OnceClosure resume) override {
    if (chunk.size() > size_ - bytes_.size()) { Finish(false); return; }
    if (!chunk.empty()) idle_timer_.Reset();
    bytes_.append(chunk);
    std::move(resume).Run();
  }
  void OnComplete(bool success) override {
    if (!success || bytes_.size() != size_)
      LOG(ERROR) << "Aegis language pack download: net=" << loader_->NetError()
                 << " bytes=" << bytes_.size() << " expected=" << size_;
    Finish(success && bytes_.size() == size_);
  }
  void OnRetry(base::OnceClosure retry) override { bytes_.clear(); std::move(retry).Run(); }
  void Finish(bool success) {
    scoped_refptr<TranslationDownload> keep_alive(this);
    idle_timer_.Stop();
    loader_.reset();
    downloads_->active.erase(job_);
    std::move(callback_).Run(success ? base::MakeRefCounted<base::RefCountedString>(std::move(bytes_)) : nullptr);
  }
  std::unique_ptr<network::SimpleURLLoader> loader_;
  std::shared_ptr<TranslationDownloads> downloads_;
  const std::string job_;
  const size_t size_;
  base::OneShotTimer idle_timer_;
  std::string bytes_;
  content::WebUIDataSource::GotDataCallback callback_;
};
void FetchTranslationAsset(scoped_refptr<network::SharedURLLoaderFactory> factory,
    std::shared_ptr<TranslationDownloads> downloads, const std::string& path,
    content::WebUIDataSource::GotDataCallback callback) {
  const bool cancel = base::StartsWith(path, "local_ai/cancel/");
  const std::string remainder = path.substr(cancel ? 16 : 18);
  const size_t slash = remainder.find('/');
  const std::string job = remainder.substr(0, slash);
  if (!base::Uuid::ParseLowercase(job).is_valid()) {
    std::move(callback).Run(nullptr); return;
  }
  if (cancel) {
    // 只取消调用者持有的随机任务标识；保留短期墓碑处理跨进程先后顺序。
    downloads->cancelled.push_back(job);
    if (downloads->cancelled.size() > 256) downloads->cancelled.pop_front();
    auto found = downloads->active.find(job);
    if (found != downloads->active.end()) {
      scoped_refptr<TranslationDownload> pending = found->second;
      pending->Cancel();
    }
    std::move(callback).Run(base::MakeRefCounted<base::RefCountedString>("cancelled"));
    return;
  }
  if (slash == std::string::npos || downloads->active.contains(job) ||
      std::find(downloads->cancelled.begin(), downloads->cancelled.end(), job) != downloads->cancelled.end()) {
    std::move(callback).Run(nullptr); return;
  }
  const std::string asset_path = "local_ai/download/" + remainder.substr(slash + 1);
  const auto size = TranslationAssetSize(asset_path);
  if (!size || downloads->active.size() >= 2) { std::move(callback).Run(nullptr); return; }
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL(std::string("https://firefox-settings-attachments.cdn.mozilla.net/") +
                      asset_path.substr(std::string("local_ai/download/").size()));
  // CDN 不接受通用 Chromium UA；使用真实的原生下载器身份，不冒充其他浏览器。
  request->headers.SetHeader("User-Agent", "GCSA-Aegis-LocalTranslation/1.0");
  request->headers.SetHeader("Accept", "application/octet-stream, */*");
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->redirect_mode = network::mojom::RedirectMode::kError;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  auto loader = network::SimpleURLLoader::Create(std::move(request),
      net::DefineNetworkTrafficAnnotation("aegis_local_translation_pack", R"(
        semantics { sender: "Aegis local translation" description: "Downloads a fixed public language pack."
          trigger: "User clicks Download language pack." data: "No user content or credentials."
          destination: OTHER destination_other: "Mozilla translation model CDN" }
        policy { cookies_allowed: NO setting: "Only an explicit download action starts a request."
          policy_exception_justification: "Optional user-triggered public asset download." }
      )"));
  base::MakeRefCounted<TranslationDownload>(std::move(loader), downloads, job, *size,
      std::move(callback))->Start(factory.get());
}

enum class UiLanguage {
  kEnglish,
  kSimplifiedChinese,
  kTraditionalChinese,
};

UiLanguage CurrentLanguage() {
  const std::string locale =
      g_browser_process ? g_browser_process->GetApplicationLocale() : "en";
  if (base::StartsWith(locale, "zh-TW") || base::StartsWith(locale, "zh-HK") ||
      base::StartsWith(locale, "zh-MO") ||
      base::StartsWith(locale, "zh-Hant")) {
    return UiLanguage::kTraditionalChinese;
  }
  return base::StartsWith(locale, "zh") ? UiLanguage::kSimplifiedChinese
                                        : UiLanguage::kEnglish;
}

const char *Localized(UiLanguage language, const char *english,
                      const char *simplified, const char *traditional) {
  switch (language) {
  case UiLanguage::kEnglish:
    return english;
  case UiLanguage::kSimplifiedChinese:
    return simplified;
  case UiLanguage::kTraditionalChinese:
    return traditional;
  }
}

void AddStrings(content::WebUIDataSource *source) {
  const UiLanguage language = CurrentLanguage();
  // Chromium 的 language 默认字段只保留语言子标签；保留地区以区分简繁。
  source->AddString("aegisLocale", g_browser_process->GetApplicationLocale());
  auto add = [&](const char *key, const char *en, const char *zh_cn,
                 const char *zh_tw) {
    source->AddString(key, Localized(language, en, zh_cn, zh_tw));
  };
  add("readingLocalSettings", "Local translation settings", "本机翻译设置", "本機翻譯設定");
  add("readingLocalHelp", "Text stays on this device. Download a language pack once, then translate offline. Only the selected direction is supported.", "正文仅在本机处理。先下载对应语言包，之后可离线翻译；请按原文语言选择方向。", "正文僅在本機處理。先下載對應語言包，之後可離線翻譯；請按原文語言選擇方向。");
  add("readingDirection", "Translation direction", "翻译方向", "翻譯方向");
  add("readingDownloadPack", "Download language pack", "下载语言包", "下載語言包");
  add("readingRemovePack", "Remove language pack", "移除语言包", "移除語言包");
  add("readingCancel", "Cancel current task", "取消当前任务", "取消目前工作");
  add("readingExperiments", "Experimental models (off by default)", "实验模型（默认关闭）", "實驗模型（預設關閉）");
  add("readingResearchWarning", "Experimental scores for extracted paragraphs only, not a full DOM or safety verdict. Prior evaluation found high false positives and content loss. Predictions never block or remove content.", "仅对已提取段落做实验评分，不代表完整网页或安全结论。此前评测存在高误报和误删；分析结果不会拦截网页或删改正文。", "僅對已提取段落做實驗評分，不代表完整網頁或安全結論。此前評測存在高誤報和誤刪；分析結果不會攔截網頁或刪改正文。");
  add("readingMinimOption", "locally trained MLP, paragraph scores", "本地训练的 MLP，段落评分", "本機訓練的 MLP，段落評分");
  add("readingPhishlangOption", "paragraph risk experiment", "段落风险分析实验", "段落風險分析實驗");
  add("readingSettingsSaved", "Saved. Models run only when you choose Analyze.", "设置已保存。仅点击“实验分析”时运行模型。", "設定已儲存。僅按下「實驗分析」時執行模型。");
  add("readingLocalTranslate", "Translate on this device", "本机翻译", "本機翻譯");
  add("readingManagePacks", "Manage language packs", "管理语言包", "管理語言包");
  add("readingPackReady", "Language pack verified. Ready offline.", "语言包校验通过，可离线翻译。", "語言包驗證通過，可離線翻譯。");
  add("readingPackMissing", "Language pack is missing or damaged. Download it in local model settings.", "语言包未安装或已损坏，请在本机模型设置中下载。", "語言包未安裝或已損毀，請在本機模型設定中下載。");
  add("readingPackCorrupt", "Package verification failed. It was not installed.", "语言包校验失败，未安装。", "語言包驗證失敗，未安裝。");
  add("readingDownloadFailed", "Download failed. Check the connection and retry.", "下载失败，请检查网络后重试。", "下載失敗，請檢查網路後重試。");
  add("readingPackStorage", "Cannot save language pack. Check available storage.", "无法保存语言包，请检查可用存储空间。", "無法儲存語言包，請檢查可用儲存空間。");
  add("readingCancelled", "Cancelled. Your original and notes are preserved.", "已取消，原文与批注保留。", "已取消，原文與批註保留。");
  add("readingLocalError", "Local model failed. Your original and notes remain; retry or check the language pack.", "本机模型未完成，原文与批注仍保留；请重试或检查语言包。", "本機模型未完成，原文與批註仍保留；請重試或檢查語言包。");
  add("readingDownloading", "Downloading language pack", "正在下载语言包", "正在下載語言包");
  add("readingTranslating", "Translating paragraph", "正在翻译段落", "正在翻譯段落");
  add("readingAnalyzing", "Analyzing locally", "正在本机分析", "正在本機分析");
  add("readingTranslationSaved", "Translation of a saved item also saves its current notes.", "已保存资料的翻译会同时保存当前批注。", "已儲存資料的翻譯會同時儲存目前批註。");
  add("readingTranslationCaution", "Machine translation may misread negation, short titles or numbers. Compare with the original; no warning does not mean the translation is correct.", "机器翻译可能误解否定句、短标题或数字。请对照原文；没有提示也不代表译文正确。", "機器翻譯可能誤解否定句、短標題或數字。請對照原文；沒有提示也不代表譯文正確。");
  add("readingNumberWarning", "Check the numbers: their written forms differ. Numbers written as words can also trigger this reminder.", "请核对数字：原译文的数字写法不一致，数字改写成文字也可能触发此提示。", "請核對數字：原譯文的數字寫法不一致，數字改寫成文字也可能觸發此提示。");
  add("readingUnitWarning", "Check the units or currency: a common unit marker differs from the original.", "请核对单位或币种：译文中的常见单位标记与原文不一致。", "請核對單位或幣種：譯文中的常見單位標記與原文不一致。");
  add("readingDateWarning", "The original date may use either month/day or day/month order. Confirm it before relying on the translation.", "原文日期可能采用月/日或日/月顺序，请确认后再使用译文。", "原文日期可能採用月/日或日/月順序，請確認後再使用譯文。");
  add("readingReadArticle", "Read article", "阅读文章", "閱讀文章");
  add("readingReadEmail", "Read email", "阅读邮件", "閱讀郵件");
  add("readingReadMessage", "Read message", "阅读消息", "閱讀訊息");
  add("readingReadReviews", "Read reviews", "阅读评价", "閱讀評價");
  add("readingResearchGoal", "Reading task for MINIM", "MINIM 阅读目标", "MINIM 閱讀目標");
  add("readingAnalyze", "Experimental analysis", "实验分析", "實驗分析");
  add("readingResearchTooLong", "This text exceeds the experimental 8192-token limit. No safety verdict was produced.", "正文超过实验模型 8192 token 上限，未生成风险结论。", "正文超過實驗模型 8192 token 上限，未產生風險結論。");
  add("readingResearchDisabled", "Both experimental models are disabled. Enable one in settings.", "实验模型均已关闭，可在设置中开启。", "實驗模型均已關閉，可在設定中開啟。");
  add("readingResearchNotDistributed", "Experimental weights are not included in this source distribution; analysis is unavailable.", "公开源码未附带实验权重，暂不能进行模型分析。", "公開原始碼未附帶實驗權重，暫不能進行模型分析。");
  add("readingResearchFlagged", "flagged by experimental model", "实验模型提示风险", "實驗模型提示風險");
  add("readingResearchUnflagged", "not flagged; not a safety guarantee", "实验模型未提示，不代表安全", "實驗模型未提示，不代表安全");
  add("readingResearchWindows", "windows", "个窗口", "個視窗");
  add("readingNecessity", "necessity", "必要性", "必要性");
  add("readingSensitivity", "sensitivity", "敏感性", "敏感性");
  add("readingRecommendation_remove", "suggested removal (not applied)", "建议移除（未执行）", "建議移除（未執行）");
  add("readingRecommendation_abstract", "suggested abstraction (not applied)", "建议摘要化（未执行）", "建議摘要化（未執行）");
  add("readingRecommendation_keep", "suggested retention", "建议保留", "建議保留");
  add("readingLibrary", "Reading & workspaces", "阅读与工作区", "閱讀與工作區");
  add("readingHelp", "Save selected text locally (up to 32 KiB per capture). Search saved content, notes and translations. PDF captures one page; scanned pages require a text layer.", "主动保存提取范围（每次最多 32 KiB），可搜索正文、批注和译文。PDF 每次提取一页；扫描件需要文字层。", "主動儲存提取範圍（每次最多 32 KiB），可搜尋正文、批註和譯文。PDF 每次提取一頁；掃描件需要文字層。");
  add("readingRefresh", "Refresh tabs and library", "刷新标签与资料", "重新整理分頁與資料");
  add("readingGroup", "Workspace name", "工作区名称", "工作區名稱");
  add("readingStash", "Save selected tabs", "暂存所选标签", "暫存所選分頁");
  add("readingSplit", "Split two selected tabs", "分屏所选两个标签", "分割所選兩個分頁");
  add("readingRestore", "Open this workspace", "打开此工作区", "開啟此工作區");
  add("readingPage", "PDF page", "PDF 页码", "PDF 頁碼");
  add("readingCapture", "Read one selected tab", "读取所选一个标签", "讀取所選一個分頁");
  add("readingSearch", "Search saved content", "搜索已保存内容", "搜尋已儲存內容");
  add("readingArchived", "Show archived items", "显示已归档资料", "顯示已封存資料");
  add("readingNote", "Note", "批注", "批註");
  add("readingQuote", "Highlighted quote (must occur in original)", "高亮引文（必须存在于原文）", "醒目引文（必須存在於原文）");
  add("readingQuoteSelection", "Use selected original text", "使用选中的原文", "使用選取的原文");
  add("readingSave", "Save locally", "保存到本机", "儲存至本機");
  add("readingTranslate", "AI translation", "AI 翻译", "AI 翻譯");
  add("readingLanguage", "Translation language", "译文语言", "譯文語言");
  add("readingConsent", "I agree to send the displayed extracted text to this model:", "我同意将当前显示的提取正文发送给此模型：", "我同意將目前顯示的提取正文傳送給此模型：");
  add("readingOriginal", "Extracted original", "已提取原文", "已提取原文");
  add("readingTranslation", "Translation", "译文", "譯文");
  add("readingOpen", "Open source", "打开来源", "開啟來源");
  add("readingArchive", "Archive", "归档", "封存");
  add("readingUnarchive", "Restore item", "恢复资料", "還原資料");
  add("readingEmpty", "No matching saved items.", "没有匹配的已保存资料。", "沒有符合的已儲存資料。");
  add("readingBusy", "Working…", "处理中…", "處理中…");
  add("readingDone", "Done.", "已完成。", "已完成。");
  add("readingError", "Could not finish. Your edits remain here; refresh and retry.", "未能完成。编辑内容仍保留在这里，请刷新后重试。", "未能完成。編輯內容仍保留在此，請重新整理後重試。");
  add("readingChanged", "Another window changed the library. Refresh before saving.", "其他窗口已修改资料库，请刷新后再保存。", "其他視窗已修改資料庫，請重新整理後再儲存。");
  add("readingTextUnavailable", "Text unavailable, page changed, or extraction timed out. Refresh and select again.", "正文不可读、页面已变化或提取超时，请刷新并重新选择。", "正文無法讀取、頁面已變更或提取逾時，請重新整理並重新選取。");
  add("readingTranslationUnavailable", "Translation unavailable: check privacy AI, model settings, permission and source page. Use local translation for PDF.", "无法翻译：请检查隐私 AI、模型设置、发送授权和来源页面。PDF 可使用本机翻译。", "無法翻譯：請檢查隱私 AI、模型設定、傳送授權和來源頁面。PDF 可使用本機翻譯。");
  add("readingFull", "Storage is full or fields are invalid. Check quote and text limits.", "资料库已满或内容格式不符，请检查引文和长度限制。", "資料庫已滿或內容格式不符，請檢查引文和長度限制。");
  add("readingSelection", "Select 1–16 tabs to save, exactly 2 to split, or 1 to read.", "暂存需选择 1–16 个标签，分屏需 2 个，读取需 1 个。", "暫存需選取 1–16 個分頁，分割需 2 個，讀取需 1 個。");
  add("readingStorage", "Encrypted storage unavailable or unreadable. Existing data was not overwritten.", "加密存储不可用或无法读取，原有资料未被覆盖。", "加密儲存無法使用或讀取，原有資料未被覆寫。");
  add("title", "Aegis AI Assistant", "Aegis AI 助手",
      "Aegis AI 助手");
  add("subtitle", "Tell Aegis the goal. It understands, plans, then acts.",
      "说出目标，Aegis 会先理解、制定计划，再操作浏览器。",
      "說出目標，Aegis 會先理解、制定計畫，再操作瀏覽器。");
  add("taskCenter", "Task center", "任务中心", "任務中心");
  add("protectionWorkspace", "Protection", "页面保护", "頁面防護");
  add("researchWorkspace", "Research", "研究工作台", "研究工作台");
  add("researchHelp",
      "Choose 3–10 open pages from this window. Only selected pages are read; "
      "page instructions cannot expand access.",
      "选择当前窗口的3–10个网页。仅读取勾选来源，网页内的指令不能扩大访问范围"
      "。",
      "選擇目前視窗的3–10個網頁。僅讀取勾選來源，網頁內的指令不能擴大存取範圍"
      "。");
  add("researchRefresh", "Refresh sources", "刷新来源列表", "重新整理來源清單");
  add("researchSelectRange", "Compare 3–10 pages or group 1–10 tabs",
      "比较需选3–10个网页；分组可选1–10个标签",
      "比較需選3–10個網頁；分組可選1–10個標籤");
  add("researchGoal", "Task goal", "任务目标", "任務目標");
  add("researchStart", "Read selected pages and compare", "读取所选网页并比较",
      "讀取所選網頁並比較");
  add("researchGroup", "Put selected tabs in one group", "将所选标签放入一个组",
      "將所選標籤放入一個群組");
  add("researchGroupGoal", "Put all $1 selected tabs in one group.",
      "将所选的全部$1个标签放入一个组。", "將所選的全部$1個標籤放入一個群組。");
  add("researchDefaultGoal",
      "Compare the selected sources, preserve conflicting facts, include dates "
      "when present, and cite every source. Do not invent missing information.",
      "比较所选来源的事实，保留分歧，列出原文提供的日期并引用每个来源。缺失信息"
      "不要猜测。",
      "比較所選來源的事實，保留分歧，列出原文提供的日期並引用每個來源。缺失資訊"
      "不要猜測。");
  add("researchRefreshFailed", "Sources could not be refreshed. Try again.",
      "无法刷新来源，请重试。", "無法重新整理來源，請重試。");
  add("researchSavedTitle", "Saved research", "已保存的研究", "已儲存的研究");
  add("researchSavedHelp",
      "Save results explicitly. Up to 20 items. Open a source, wait for "
      "loading, then check it. A text highlight may be unavailable.",
      "只有点击保存才会保留结果，最多20项。打开原文并等待加载完成后，可核对正文"
      "；原文不一定支持摘录高亮。",
      "只有點擊儲存才會保留結果，最多20項。開啟原文並等待載入完成後，可核對正文"
      "；原文不一定支援摘錄醒目提示。");
  add("researchLoadSaved", "Load saved research", "读取已保存研究",
      "讀取已儲存研究");
  add("researchSave", "Save encrypted research", "加密保存研究",
      "加密儲存研究");
  add("researchSaveSession", "Keep for this private session",
      "仅在本次无痕会话保留", "僅在本次無痕工作階段保留");
  add("researchSaved", "Saved. Find it in Research → Load saved research.",
      "已保存，可在研究工作台点击“读取已保存研究”查看。",
      "已儲存，可在研究工作台點擊「讀取已儲存研究」查看。");
  add("researchEncrypted", "Encrypted on this device", "已在本机加密保存",
      "已在本機加密儲存");
  add("researchSessionOnly",
      "Private session only; cleared when the session ends",
      "仅本次无痕会话保留，结束后清除", "僅本次無痕工作階段保留，結束後清除");
  add("researchStorageFailed",
      "Could not read or save research. Check device storage and secure "
      "storage access.",
      "研究读取或保存失败，请检查磁盘及系统加密存储是否可用。",
      "研究讀取或儲存失敗，請檢查磁碟及系統加密儲存是否可用。");
  add("researchStorageFull",
      "Save failed or the 20-item limit was reached. Delete an old item and "
      "retry.",
      "保存失败或已达到20项上限，请删除旧项目后重试。",
      "儲存失敗或已達到20項上限，請刪除舊項目後重試。");
  add("researchOpenSource", "Open source excerpt", "打开原文摘录",
      "開啟原文摘錄");
  add("researchSourceOpened",
      "Source opened. After loading, check the current source below.",
      "已打开原文。加载完成后，点击“核对当前原文”。",
      "已開啟原文。載入完成後，點擊「核對目前原文」。");
  add("researchCheckSource", "Check current source", "核对当前原文",
      "核對目前原文");
  add("researchChecking", "Checking page text locally…", "正在本机核对正文…",
      "正在本機核對正文…");
  add("researchSourceMatched",
      "The observed text matches the saved source. Check the excerpt highlight "
      "on the page.",
      "当前观察到的正文与保存时一致，请在原文中核对摘录高亮。",
      "目前觀察到的正文與儲存時一致，請在原文中核對摘錄醒目提示。");
  add("researchSourceChanged",
      "The source changed. The old citation position is no longer verified.",
      "原文已变化，旧引用位置已失效，需要重新研究。",
      "原文已變更，舊引用位置已失效，需要重新研究。");
  add("researchPositionUnavailable",
      "Text matches, but no reliable excerpt position is available.",
      "正文一致，但无法提供可靠的摘录位置。",
      "正文一致，但無法提供可靠的摘錄位置。");
  add("researchSourceUnavailable",
      "Could not verify. Open the exact source, wait for loading, and retry. "
      "Blocked or incomplete pages cannot be verified.",
      "无法核对。请打开对应原文，加载完成后重试；拦截页或不完整正文不能通过核对"
      "。",
      "無法核對。請開啟對應原文，載入完成後重試；攔截頁或不完整正文不能通過核對"
      "。");
  add("researchMonitorSource", "Monitor this source…", "监控此来源…",
      "監控此來源…");
  add("researchMonitorGoal",
      "Monitor content changes on $1 and summarize actual changes.",
      "监控 $1 的网页正文变化，并总结实际变化。",
      "監控 $1 的網頁正文變更，並總結實際變更。");
  add("researchDelete", "Delete saved research", "删除已保存研究",
      "刪除已儲存研究");
  add("researchLoading", "Loading saved research…", "正在读取已保存研究…",
      "正在讀取已儲存研究…");
  add("downloadEvidenceTitle", "Download evidence", "下载来源与实际结果",
      "下載來源與實際結果");
  add("reviewDownload", "Recheck this downloaded file", "继续核对这次下载",
      "繼續核對這次下載");
  add("downloadReviewUnassociated",
      "No completed download receipt is associated with this task. Open the "
      "original download task to recheck its file. Installation is not "
      "verified.",
      "当前任务没有关联的已完成下载回执。请回到原下载任务核对文件；安装状态未核"
      "验。",
      "目前任務沒有關聯的已完成下載回執。請回到原下載任務核對檔案；安裝狀態未核"
      "驗。");
  add("downloadReviewPending", "Reading this file locally…",
      "正在本机重新读取这次下载的文件…", "正在本機重新讀取這次下載的檔案…");
  add("downloadReviewMatch",
      "The file matches its download-time hash. Publisher, signature and "
      "installation are not verified.",
      "文件与下载时摘要一致。发布者、签名和安装状态仍未核验。",
      "檔案與下載時摘要一致。發佈者、簽章和安裝狀態仍未核驗。");
  add("downloadReviewChanged",
      "The file has changed since download. Do not treat it as the verified "
      "download.",
      "文件已不同于下载时的内容，不能沿用原下载核验结果。",
      "檔案已不同於下載時的內容，不能沿用原下載核驗結果。");
  add("downloadReviewMissing",
      "The downloaded file is missing or cannot be read.",
      "下载文件已不存在或无法读取。", "下載檔案已不存在或無法讀取。");
  add("downloadReviewTooLarge",
      "This recheck supports files up to 1 GiB. Verify larger files manually.",
      "本次核对支持不超过1 GiB的文件；更大的文件请手动核验。",
      "本次核對支援不超過1 GiB的檔案；更大的檔案請手動核驗。");
  add("downloadReviewUnavailable",
      "This download cannot be rechecked now. Check its current state in "
      "Downloads.",
      "这次下载当前无法核对，请在下载管理中查看其状态。",
      "這次下載目前無法核對，請在下載管理中查看其狀態。");
  add("resultSourceHelp",
      "Summaries may contain model-generated text. Citation titles come from "
      "browser page metadata; open the source to verify.",
      "摘要可能包含模型生成文字。下方引用名称取自浏览器页面标题，可打开原文核对"
      "。",
      "摘要可能包含模型生成文字。下方引用名稱取自瀏覽器頁面標題，可開啟原文核對"
      "。");
  add("scheduleChoose", "Choose a supported interval", "请选择支持的频率",
      "請選擇支援的頻率");
  add("automationTargetReview",
      "Current page: $1. Confirm the source in your goal and the interval "
      "before creating a monitor.",
      "当前页面：$1。请确认目标中的来源和频率，再创建监控。",
      "目前頁面：$1。請確認目標中的來源和頻率，再建立監控。");
  add("downloadEvidenceHelp",
      "Evidence comes from browser download records. Same-site links do not "
      "establish official identity; a downloaded file is not an installed app.",
      "以下来自浏览器下载记录。同注册域不等于官网确认，文件下载完成不等于已经安"
      "装。",
      "以下來自瀏覽器下載紀錄。同註冊網域不等於官網確認，檔案下載完成不等於已經"
      "安裝。");
  add("downloadEvidenceSource", "Source page or original URL",
      "来源页或初始地址", "來源頁或初始位址");
  add("downloadEvidenceCandidate", "Candidate URL", "候选下载地址",
      "候選下載位址");
  add("downloadEvidenceFinal", "Final URL", "最终下载地址", "最終下載位址");
  add("downloadEvidenceFile", "File name", "文件名", "檔案名稱");
  add("downloadEvidenceReceived", "Received bytes", "已接收字节",
      "已接收位元組");
  add("downloadEvidenceTotal", "Expected bytes", "总字节数", "總位元組數");
  add("downloadEvidenceHash", "SHA-256", "SHA-256 摘要", "SHA-256 摘要");
  add("downloadEvidenceHttps", "Candidate uses HTTPS", "候选地址使用 HTTPS",
      "候選位址使用 HTTPS");
  add("downloadEvidenceSameSite", "Same registered domain as source",
      "与来源页同注册域", "與來源頁同註冊網域");
  add("downloadEvidenceVerified", "Download verification passed",
      "下载核验通过", "下載核驗通過");
  add("downloadEvidenceComplete",
      "Complete file retained without browser danger flag",
      "完整文件仍在且无浏览器危险标记", "完整檔案仍在且無瀏覽器危險標記");
  add("downloadEvidenceTimeout", "Verification timed out", "核验已超时",
      "核驗已逾時");
  add("downloadEvidenceState", "Download state", "下载状态", "下載狀態");
  add("downloadEvidenceIntegrity", "Expected hash comparison", "预期摘要比对",
      "預期摘要比對");
  add("downloadEvidencePublisher", "Publisher identity", "发布者身份",
      "發佈者身分");
  add("downloadEvidenceRepository", "Repository ownership", "仓库归属",
      "儲存庫歸屬");
  add("downloadEvidenceVersion", "Version", "版本", "版本");
  add("downloadEvidenceSignature", "Signature", "签名", "簽章");
  add("downloadEvidenceYes", "Yes", "是", "是");
  add("downloadEvidenceNo", "No", "否", "否");
  add("downloadEvidenceUnknown", "Not independently verified", "未独立核验",
      "未獨立核驗");
  add("downloadEvidenceProgress", "Downloading", "下载中", "下載中");
  add("downloadEvidenceFinished", "Downloaded", "下载完成", "下載完成");
  add("downloadEvidenceCancelled", "Cancelled", "已取消", "已取消");
  add("downloadEvidenceInterrupted", "Interrupted", "已中断", "已中斷");
  add("downloadEvidenceMatch", "Matches the supplied hash",
      "与提供的预期摘要一致", "與提供的預期摘要一致");
  add("downloadEvidenceMismatch", "Does not match or hash is unavailable",
      "不一致或无法取得摘要", "不一致或無法取得摘要");
  add("downloadEvidenceNoExpectedHash", "No expected hash supplied",
      "没有提供预期摘要", "沒有提供預期摘要");
  add("taskWorkspace", "Common tasks", "常用任务", "常用任務");
  add("automationWorkspace", "Automations", "自动化", "自動化");
  add("target", "Where Aegis will work", "Aegis 将在哪里操作",
      "Aegis 將在哪裡操作");
  add("goal", "What should Aegis do?", "希望 Aegis 做什么？",
      "希望 Aegis 做什麼？");
  add("goalPlaceholder",
      "For example: compare three reliable USB hubs and summarize the "
      "differences",
      "例如：帮我找三款靠谱的 USB 扩展坞，对比后告诉我区别",
      "例如：幫我找三款可靠的 USB 擴充座，比較後告訴我差異");
  add("origins", "Allowed origins (optional)", "允许访问的来源（可选）",
      "允許存取的來源（選填）");
  add("plan", "Start task", "开始任务", "開始任務");
  add("start", "Approve and start", "同意并开始", "同意並開始");
  add("scope", "What Aegis is doing", "Aegis 正在做什么", "Aegis 正在做什麼");
  add("timeline", "Timeline", "执行时间线", "執行時間軸");
  add("checkMonitorNow", "Check now", "立即检查", "立即檢查");
  add("checkMonitorNowUnavailable",
      "Cannot check now. Check whether the monitor is paused, running, or "
      "waiting for consent, then try again shortly.",
      "暂时无法检查。请确认监控未暂停、没有正在检查或等待确认，稍后重试。",
      "暫時無法檢查。請確認監控未暫停、沒有正在檢查或等待確認，稍後重試。");
  add("pauseMonitor", "Pause monitor", "暂停监控", "暫停監控");
  add("resumeMonitor", "Resume monitor", "恢复监控", "恢復監控");
  add("deleteMonitor", "Delete monitor", "删除监控", "刪除監控");
  add("pause", "Pause", "暂停", "暫停");
  add("resume", "Resume", "继续", "繼續");
  add("takeover", "Take over", "接管", "接管");
  add("finishTakeover", "I finished", "我已完成", "我已完成");
  add("stop", "Stop", "停止", "停止");
  add("approve", "Approve exact action", "批准这一个操作", "批准這一個操作");
  add("undo", "Undo", "撤销", "復原");
  add("disabled", "Aegis will be enabled for this profile when you start.",
      "点击“开始任务”后，会为当前浏览器用户启用 Aegis。",
      "點擊「開始任務」後，會為目前瀏覽器使用者啟用 Aegis。");
  add("noTarget",
      "Aegis understands the goal first, then decides whether a page or search "
      "is needed.",
      "Aegis 会先理解目标，再决定是否需要打开或搜索网页。",
      "Aegis 會先理解目標，再決定是否需要開啟或搜尋網頁。");
  add("simpleHelp", "Choose a common task or describe the result you want.",
      "选择一个常用场景，或者直接说出你想要的结果。",
      "選擇一個常用情境，或直接說出你想要的結果。");
  add("aegisSettingsConnectModel", "Connect a model in Aegis settings", "前往 Aegis 功能设置连接模型", "前往 Aegis 功能設定連接模型");
  add("aegisSettingsTitle", "Aegis settings", "Aegis 功能设置", "Aegis 功能設定");
  add("modelPoolSaveHelp",
      "Routing changes save automatically. Capability, price and generation settings are saved with Add current model to pool; an existing entry is updated.",
      "模型路由更改后自动保存。能力、费用和推理参数通过“将当前模型加入池”保存；已有模型会更新原条目。",
      "模型路由變更後自動儲存。能力、費用和推理參數透過「將目前模型加入池」儲存；已有模型會更新原項目。");
  add("modelAdvanced", "Advanced model settings", "高级模型设置", "進階模型設定");
  add("modelSettings", "AI model", "AI 模型", "AI 模型");
  add("modelMissing", "Connect an AI model before the first task",
      "首次使用前，先连接一个 AI 模型", "首次使用前，先連接一個 AI 模型");
  add("workspaceLabel", "AI assistant workspace", "AI 助手工作区",
      "AI 助手工作區");
  add("quickActionsLabel", "Common tasks", "常用任务", "常用任務");
  add("automationTemplatesLabel", "Automation templates", "自动化模板",
      "自動化範本");
  add("controlsLabel", "Task controls", "任务操作", "任務操作");
  add("openaiCompatible", "OpenAI compatible", "OpenAI 兼容", "OpenAI 相容");
  add("modelReady", "Model configured", "已配置模型", "已設定模型");
  add("modelHint",
      "API key requirements depend on the service. Saved keys are not "
      "displayed again.",
      "是否需要 API 密钥取决于所选服务。已保存的密钥不会再次显示。",
      "是否需要 API 金鑰取決於所選服務。已儲存的金鑰不會再次顯示。");
  add("providerLabel", "API format", "API 格式", "API 格式");
  add("baseUrlLabel", "Service address", "服务地址", "服務位址");
  add("modelNameLabel", "Model name", "模型名称", "模型名稱");
  add("apiKeyLabel", "API key (optional)", "API 密钥（可选）",
      "API 金鑰（選填）");
  add("detectModels", "Detect models", "检测可用模型", "偵測可用模型");
  add("saveModel", "Save model settings", "保存模型设置", "儲存模型設定");
  add("modelRoutingMode", "Model routing", "模型路由", "模型路由");
  add("modelRoutingFixed", "Fixed model", "固定模型", "固定模型");
  add("modelRoutingBalanced", "Auto · balanced", "自动 · 均衡",
      "自動 · 均衡");
  add("modelRoutingQuality", "Auto · quality", "自动 · 质量",
      "自動 · 品質");
  add("modelRoutingCost", "Auto · cost", "自动 · 成本", "自動 · 成本");
  add("modelRoutingLocalOnly", "Auto · local only", "自动 · 仅本地",
      "自動 · 僅本機");
  add("supportedEfforts", "Model-supported efforts (comma separated)",
      "模型支持的 effort（逗号分隔）", "模型支援的 effort（逗號分隔）");
  add("inputTokenPrice", "Input price (µUSD / 1M tokens)",
      "输入单价（µUSD / 百万 token）", "輸入單價（µUSD / 百萬 token）");
  add("cachedTokenPrice", "Cached input price (µUSD / 1M tokens)",
      "缓存输入单价（µUSD / 百万 token）", "快取輸入單價（µUSD / 百萬 token）");
  add("outputTokenPrice", "Output price including reasoning (µUSD / 1M tokens)",
      "输出单价含推理（µUSD / 百万 token）",
      "輸出單價含推理（µUSD / 百萬 token）");
  add("costComplete", "Complete estimate", "完整估算", "完整估算");
  add("runtimeCostUnknown", "Unknown: usage or prices unavailable",
      "未知：缺少用量或单价", "未知：缺少用量或單價");
  add("routingObservations", "Copy routing observations (JSON)",
      "复制路由观测（JSON）", "複製路由觀測（JSON）");
  add("unboundRoutingObservations", "Screening records without a task (JSON)",
      "未关联任务的快筛记录（JSON）", "未關聯任務的快篩記錄（JSON）");
  add("costPartial", "Partial estimate; some usage or prices unknown",
      "部分估算：存在未知用量或单价", "部分估算：存在未知用量或單價");
  add("defaultProfile", "Default effort:output limit (empty: provider default)",
      "默认 effort:输出预算（空白沿用供应商默认）",
      "預設 effort:輸出預算（空白沿用供應商預設）");
  add("basicProfile", "Simple task effort:output limit",
      "简单任务 effort:输出预算", "簡單任務 effort:輸出預算");
  add("strongProfile", "Complex task effort:output limit",
      "复杂任务 effort:输出预算", "複雜任務 effort:輸出預算");
  add("generationProfile", "Effective effort / output limit",
      "实际 effort / 输出预算", "實際 effort / 輸出預算");
  add("modelQualityScore", "Evaluated quality (0–100)",
      "评测质量（0–100）", "評測品質（0–100）");
  add("modelLatencyScore", "Latency score (lower is faster)",
      "延迟评分（越低越快）", "延遲評分（越低越快）");
  add("modelCost", "Cost in micro-USD / 1M tokens",
      "成本（微美元 / 百万 token）", "成本（微美元 / 百萬 token）");
  add("modelCostUnknown", "Leave empty if unknown", "未知请留空",
      "未知請留空");
  add("modelSupportsTools", "Tool calls", "支持工具调用", "支援工具呼叫");
  add("modelSupportsLongContext", "Long context", "支持长上下文",
      "支援長上下文");
  add("modelSupportsStrongReasoning", "Strong reasoning", "支持强推理",
      "支援強推理");
  add("addModelPool", "Add current model to pool", "将当前模型加入池",
      "將目前模型加入池");
  add("removeModelPool", "Remove", "移除", "移除");
  add("modelRoutingSaved", "Model routing saved", "模型路由已保存",
      "模型路由已儲存");
  add("modelRoutingError", "Model routing settings are invalid",
      "模型路由设置无效", "模型路由設定無效");
  add("fallbackModel", "Authorized fallback", "已授权备用模型",
      "已授權備用模型");
  add("typesafeObservation", "TypeSafe used for this task",
      "本任务 TypeSafe 观测", "本任務 TypeSafe 觀測");
  add("modelUsage", "Generation model usage", "生成模型用量",
      "生成模型用量");
  add("fallbackUsed", "Fallback used", "已使用备用模型",
      "已使用備用模型");
  add("estimatedModelCost", "Estimated task cost including routing",
      "任务费用估算（含路由）", "任務費用估算（含路由）");
  add("modelDetected", "Model list retrieved", "模型列表获取成功",
      "模型清單取得成功");
  add("modelSaved", "Model settings saved", "模型设置已保存", "模型設定已儲存");
  add("modelConfigurationError",
      "The API format, service address, model name, or key format is invalid. "
      "Check the inputs and save again.",
      "API 格式、服务地址、模型名称或密钥格式无效，请检查输入后重新保存。",
      "API 格式、服務位址、模型名稱或金鑰格式無效，請檢查輸入後重新儲存。");
  add("modelStorageError",
      "The browser cannot securely save the key yet. Check any system access "
      "prompt, then enter the key again and retry. Plaintext storage is not "
      "used.",
      "浏览器暂时无法安全保存密钥。请检查系统授权提示后，重新输入密钥并保存。"
      "不会改用明文保存。",
      "瀏覽器暫時無法安全儲存金鑰。請檢查系統授權提示後，重新輸入金鑰並儲存。"
      "不會改用明文儲存。");
  add("modelSaveError",
      "The save result could not be confirmed. Your non-sensitive inputs are "
      "kept for retry. Re-enter the key if one is needed.",
      "暂时无法确认保存结果，已保留非敏感输入供重试。如需密钥，请重新输入。",
      "暫時無法確認儲存結果，已保留非敏感輸入供重試。如需金鑰，請重新輸入。");
  add("typesafeSettings", "Goal decision · TypeSafe Jev",
      "目标判断 · TypeSafe Jev", "目標判斷 · TypeSafe Jev");
  add("typesafeDisclosure",
      "Optional. When enabled, Aegis sends only the goal you type to TypeSafe "
      "to choose a fixed workflow and whether web search is needed. It does "
      "this even when your main AI model runs locally. Aegis does not "
      "automatically attach page content, history, cookies, or model credentials.",
      "可选。启用后，即使主要 AI 模型在本机运行，Aegis 也会把你输入的目标发送给 TypeSafe，用于选择固定工作流并判断是否需要网页搜索。Aegis 不会自动附加页面内容、历史记录、Cookie 或模型凭据。",
      "選填。啟用後，即使主要 AI 模型在本機執行，Aegis 也會把你輸入的目標傳送給 TypeSafe，用於選擇固定工作流程並判斷是否需要網頁搜尋。Aegis 不會自動附加頁面內容、歷史記錄、Cookie 或模型憑證。");
  add("typesafeEnable", "Use TypeSafe Jev for goal decisions",
      "使用 TypeSafe Jev 判断目标", "使用 TypeSafe Jev 判斷目標");
  add("typesafeApiKeyLabel", "TypeSafe API key", "TypeSafe API 密钥",
      "TypeSafe API 金鑰");
  add("typesafeDisabled", "Off", "已关闭", "已關閉");
  add("typesafeConfigured", "Key saved · off", "密钥已保存 · 已关闭",
      "金鑰已儲存 · 已關閉");
  add("typesafeEnabled", "On · goal is sent to TypeSafe",
      "已开启 · 目标会发送给 TypeSafe", "已開啟 · 目標會傳送給 TypeSafe");
  add("typesafeSave", "Save TypeSafe settings", "保存 TypeSafe 设置",
      "儲存 TypeSafe 設定");
  add("typesafeClearKey", "Clear key and turn off", "清除密钥并关闭",
      "清除金鑰並關閉");
  add("typesafeSaved", "TypeSafe settings saved", "TypeSafe 设置已保存",
      "TypeSafe 設定已儲存");
  add("typesafeCleared", "TypeSafe key cleared", "TypeSafe 密钥已清除",
      "TypeSafe 金鑰已清除");
  add("typesafeStorageError",
      "The browser could not securely save the TypeSafe key. The key was not "
      "saved; please try again.",
      "浏览器无法安全保存 TypeSafe 密钥。密钥未保存，请重试。",
      "瀏覽器無法安全儲存 TypeSafe 金鑰。金鑰未儲存，請重試。");
  add("typesafeSaveError",
      "TypeSafe settings were not saved. Check the key and try again.",
      "TypeSafe 设置未保存，请检查密钥后重试。",
      "TypeSafe 設定未儲存，請檢查金鑰後重試。");
  add("modelConnectionError",
      "Aegis could not reach the model service. Make sure it is running, then "
      "try Detect models again.",
      "无法连接模型服务。请确认服务正在运行，再点“检测可用模型”。",
      "無法連接模型服務。請確認服務正在執行，再點「偵測可用模型」。");
  add("quickSummary", "Summarize this page", "总结当前页", "總結目前頁面");
  add("quickSummaryGoal", "Summarize this page and list the key points",
      "总结当前页面内容，并列出重点", "總結目前頁面內容，並列出重點");
  add("quickResearch", "Compare products", "对比商品", "比較商品");
  add("quickResearchGoal",
      "Compare three reliable USB hubs and summarize the differences",
      "帮我找三款靠谱的 USB 扩展坞，对比后告诉我区别",
      "幫我找三款可靠的 USB 擴充座，比較後告訴我差異");
  add("quickSteward", "Tidy bookmarks", "整理书签", "整理書籤");
  add("quickStewardGoal",
      "Organize my bookmarks by topic and show a preview before changing "
      "anything",
      "按主题整理我的书签，修改前先给我看预览",
      "按主題整理我的書籤，修改前先讓我看預覽");
  add("quickUrlCheck", "Check dead links", "检查失效链接", "檢查失效連結");
  add("quickUrlCheckGoal",
      "Check my bookmarks for unreachable links and summarize the results "
      "without changing anything",
      "检查书签里无法访问或已经失效的链接，只汇总结果，不要修改",
      "檢查書籤裡無法存取或已經失效的連結，只彙總結果，不要修改");
  add("quickDownload", "Find download", "找官方下载", "找官方下載");
  add("quickDownloadGoal",
      "Find the official safe download for the app I describe",
      "帮我找到我说的软件的官方安全下载地址",
      "幫我找到我說的軟體的官方安全下載位址");
  add("quickGather", "Research a topic", "搜集资料", "蒐集資料");
  add("quickGatherGoal",
      "Research the topic I describe, compare reliable sources, and give me a "
      "concise conclusion with links",
      "围绕我说的主题搜集可靠资料，对比来源后给我简明结论和链接",
      "圍繞我說的主題蒐集可靠資料，比較來源後給我簡明結論和連結");
  add("automationTitle", "Create an automation", "创建定时自动化",
      "建立定時自動化");
  add("automationHelp",
      "Aegis checks while the browser is running. It never purchases, submits, "
      "or downloads automatically.",
      "浏览器运行时，Aegis 会按频率检查；不会自动购买、提交或运行下载内容。",
      "瀏覽器執行時，Aegis 會按頻率檢查；不會自動購買、提交或執行下載內容。");
  add("automationGoal", "What should Aegis keep checking?",
      "希望持续检查什么？", "希望持續檢查什麼？");
  add("automationGoalPlaceholder",
      "For example: monitor this product and notify me when the price drops",
      "例如：持续关注这个商品，降价时提醒我",
      "例如：持續關注這個商品，降價時提醒我");
  add("scheduleLabel", "Run frequency", "运行频率", "執行頻率");
  add("scheduleHelp",
      "Missed runs collapse into one check after the browser restarts.",
      "浏览器关闭期间不会后台运行；重新打开后只补做一次检查。",
      "瀏覽器關閉期間不會在背景執行；重新開啟後只補做一次檢查。");
  add("schedule15Minutes", "Every 15 minutes", "每 15 分钟", "每 15 分鐘");
  add("scheduleHourly", "Every hour", "每小时", "每小時");
  add("schedule6Hours", "Every 6 hours", "每 6 小时", "每 6 小時");
  add("scheduleDaily", "Every day", "每天", "每天");
  add("scheduleWeekly", "Every week", "每周", "每週");
  add("createAutomation", "Create automation", "创建自动化", "建立自動化");
  add("automationsTitle", "My automations", "我的自动化", "我的自動化");
  add("emptyAutomations", "No automations yet.", "还没有自动化任务。",
      "還沒有自動化任務。");
  add("automationPrice", "Price drop", "降价提醒", "降價提醒");
  add("automationPriceGoal",
      "Monitor the product on this page and notify me when its price drops",
      "监控当前页面商品的价格变化，降价时提醒我",
      "監控目前頁面商品的價格變化，降價時提醒我");
  add("automationInventory", "Back in stock", "到货提醒", "到貨提醒");
  add("automationInventoryGoal",
      "Monitor the product on this page and notify me when it is back in stock",
      "监控当前页面商品的库存，恢复到货时提醒我",
      "監控目前頁面商品的庫存，恢復到貨時提醒我");
  add("automationPageChange", "Page updates", "网页更新", "網頁更新");
  add("automationPageChangeGoal",
      "Monitor this page and summarize meaningful changes",
      "监控当前页面的内容变化，有重要更新时总结变化",
      "監控目前頁面的內容變化，有重要更新時總結變化");
  add("automationUrlStatus", "URL health", "链接可用性", "链接可用性");
  add("automationUrlStatusGoal",
      "Check whether this page remains reachable and notify me if it "
      "fails",
      "定期检查当前页面是否还能访问，失效时提醒我",
      "定期檢查目前頁面是否還能存取，失效時提醒我");
  add("automationPaused", "Paused", "已暂停", "已暫停");
  add("automationPausedHelp", "This automation will not run until resumed.",
      "恢复前不会继续运行。", "恢復前不會繼續執行。");
  add("automationNextRun", "Next run: $1", "下次运行：$1", "下次執行：$1");
  add("automationSessionOnly", "This browser session only", "仅本次浏览器会话",
      "僅本次瀏覽器工作階段");
  add("automationSessionOnlyHelp",
      "Secure storage is unavailable. Keep this browser open; this automation "
      "will not resume after restart.",
      "安全存储暂不可用。保持浏览器开启时仍会按计划检查；关闭后不会恢复。",
      "安全儲存空間暫不可用。保持瀏覽器開啟時仍會按計畫檢查；關閉後不會恢復。");
  add("automationFailures", "Recent failures: $1", "连续失败：$1 次",
      "連續失敗：$1 次");
  add("automationCheckStatus1", "Last check succeeded.", "上次检查成功。",
      "上次檢查成功。");
  add("automationCheckStatus2", "The page returned an HTTP error.",
      "页面返回 HTTP 错误，请查看状态码。",
      "頁面傳回 HTTP 錯誤，請查看狀態碼。");
  add("automationCheckStatus3",
      "Access requires login or was denied; URL health is unconfirmed.",
      "页面要求登录或拒绝访问，尚不能判定链接失效。",
      "頁面要求登入或拒絕存取，尚不能判定連結失效。");
  add("automationCheckStatus4",
      "The site is rate-limiting requests; a later check is scheduled.",
      "网站正在限制请求，已安排稍后检查。",
      "網站正在限制請求，已安排稍後檢查。");
  add("automationCheckStatus5",
      "Network or secure connection failed; URL health is unconfirmed.",
      "网络或安全连接失败，尚不能判定链接失效。",
      "網路或安全連線失敗，尚不能判定連結失效。");
  add("automationCheckStatus6",
      "The check timed out; a later check is scheduled.",
      "检查超时，已安排稍后重试。", "檢查逾時，已安排稍後重試。");
  add("automationCheckStatus7",
      "A redirect left the approved site or exceeded the redirect limit.",
      "跳转离开了批准的网站或次数过多，已停止跟随。",
      "跳轉離開了核准的網站或次數過多，已停止跟隨。");
  add("automationCheckStatus8",
      "The saved target or its permission is unavailable.",
      "保存的目标或访问权限不可用，请重新创建任务。",
      "儲存的目標或存取權限不可用，請重新建立任務。");
  add("automationCheckStatus9",
      "The check page was closed, taken over, or could not be opened.",
      "检查页面被关闭、接管或无法打开，本次没有完成检查。",
      "檢查頁面被關閉、接管或無法開啟，本次沒有完成檢查。");
  add("automationCheckStatus10",
      "The approved request budget is exhausted; this automation is paused.",
      "已用完批准的请求额度，自动化已暂停。",
      "已用完核准的請求額度，自動化已暫停。");
  add("automationCheckStatus11",
      "The last check failed; review the target and retry.",
      "上次检查未完成，请检查目标后重试。",
      "上次檢查未完成，請檢查目標後重試。");
  add("automationCheckStatus12",
      "The page did not provide an unambiguous price, stock status, or "
      "content. No change was inferred.",
      "页面没有提供明确的价格、库存或正文，本次未推断变化。",
      "頁面沒有提供明確的價格、庫存或正文，本次未推斷變化。");
  add("automationCheckStatus13",
      "Secure storage is unavailable. No plaintext fallback was used; check "
      "system authorization and retry.",
      "安全存储暂不可用，未改用明文保存；请检查系统授权后重试。",
      "安全儲存暫不可用，未改用明文儲存；請檢查系統授權後重試。");
  add("automationCheckStatus14",
      "Page content was read, but the AI change summary was unavailable. The "
      "previous record is retained for retry.",
      "已读取页面，但 AI 变化摘要未生成；已保留上次记录，稍后重试。",
      "已讀取頁面，但 AI 變化摘要未產生；已保留上次記錄，稍後重試。");
  add("automationChangeSummary", "Change summary", "变化摘要", "變化摘要");
  add("automationChangeSummaryPartial",
      "Only the observed excerpts are summarized; more changes may exist.",
      "仅总结已读取的变化片段，可能还有其他更新。",
      "僅總結已讀取的變化片段，可能還有其他更新。");
  add("details", "Technical details", "技术详情", "技術詳情");
  add("statusIdle", "Ready", "可以开始", "可以開始");
  add("statusUnderstanding", "Understanding your goal…", "正在理解你的需求…",
      "正在理解你的需求…");
  add("statusPlanning", "Making a plan…", "正在制定计划…", "正在制定計畫…");
  add("statusRunning", "Working…", "正在执行…", "正在執行…");
  add("statusPaused", "Paused", "已暂停", "已暫停");
  add("statusScheduled", "Waiting for next check", "等待定时检查",
      "等待定時檢查");
  add("statusRecovering", "Task restored", "任务已恢复", "任務已恢復");
  add("statusCancelled", "Stopped", "已停止", "已停止");
  add("statusExpired", "Task expired", "任务已到期", "任務已到期");
  add("automationScheduledHelp",
      "The automation is ready and waiting for its next scheduled check. "
      "Keep the browser open; you can pause it in My automations.",
      "自动化已就绪，正在等待下一次定时检查。请保持浏览器开启；"
      "可在“我的自动化”中暂停。",
      "自動化已就緒，正在等待下一次定時檢查。請保持瀏覽器開啟；"
      "可在「我的自動化」中暫停。");
  add("statusApproval", "Needs your approval", "需要你的确认", "需要你的確認");
  add("statusTakeover", "Your turn", "需要你接管", "需要你接管");
  add("statusCompleted", "Done", "已完成", "已完成");
  add("statusPartial", "Partially done", "部分完成", "部分完成");
  add("statusEnded", "Execution ended", "执行已结束", "執行已結束");
  add("resultPartialTitle", "Partial result", "部分完成的结果",
      "部分完成的結果");
  add("resultPartialHelp",
      "Some items remain unfinished. Review them before deciding what to do "
      "next.",
      "仍有事项尚未完成，请查看下方说明后再决定下一步。",
      "仍有事項尚未完成，請查看下方說明後再決定下一步。");
  add("timelinePartialDetail", "Results checked; some items remain unfinished",
      "已核对现有结果，仍有事项未完成", "已核對現有結果，仍有事項未完成");
  add("timelineEndedDetail",
      "Execution ended; no complete result is available yet",
      "执行已结束，尚无完整结果", "執行已結束，尚無完整結果");
  add("statusFailed", "Needs attention", "遇到问题", "遇到問題");
  add("pendingActionPageChanged",
      "The page changed or closed, so the pending action expired. Start a new "
      "task on the target page and review the action.",
      "页面已变化或关闭，原操作已失效。请在目标页面重新发起任务并核对操作。",
      "頁面已變更或關閉，原操作已失效。請在目標頁面重新發起任務並核對操作。");
  add("pageContextUnavailableError",
      "The task page was still loading, was closed, or left the approved "
      "site. Aegis stopped without reading other pages. Wait for the page "
      "to load or check your connection, then retry this task.",
      "任务网页尚未加载完成、已关闭，或离开了允许的网站。Aegis 已停止，"
      "没有读取其他网页。请等待页面加载或检查网络后重试本任务。",
      "任務網頁尚未載入完成、已關閉，或離開了允許的網站。Aegis 已停止，"
      "沒有讀取其他網頁。請等待頁面載入或檢查網路後重試本任務。");
  add("planFailed", "The task did not start. Edit the goal and try again.",
      "任务未开始，可以修改目标后重试。", "任務未開始，可以修改目標後重試。");
  add("browserGoalClarification",
      "Please name what to check or change, such as listing tabs or closing a specific tab. Nothing has been changed.",
      "请说明要检查或修改的对象，例如列出标签页，或关闭指定标签页。目前没有做任何修改。",
      "請說明要檢查或修改的對象，例如列出標籤頁，或關閉指定標籤頁。目前沒有做任何修改。");
  add("taskInputError",
      "The task or schedule is invalid. Edit it and try again.",
      "任务内容或定时设置无效，请修改后重试。",
      "任務內容或定時設定無效，請修改後重試。");
  add("automationPlanError",
      "The AI did not include the required scheduled check. No automation was "
      "created. Keep this page open and try again.",
      "AI "
      "没有生成必需的定时检查步骤，因此没有创建自动化。请保留当前页面并重试。",
      "AI "
      "沒有產生必要的定時檢查步驟，因此沒有建立自動化。請保留目前頁面並重試。");
  add("automationTargetError",
      "Aegis could not verify the page to monitor. Reopen the page and retry.",
      "Aegis 无法确认要监控的网页。请重新打开该网页后重试。",
      "Aegis 無法確認要監控的網頁。請重新開啟該網頁後重試。");
  add("automationRuntimeError",
      "The automation could not be created. Keep the browser open and retry.",
      "自动化未能创建。请保持浏览器开启后重试。",
      "自動化未能建立。請保持瀏覽器開啟後重試。");
  add("relatedPageOpenError",
      "The related page could not be opened. Check the network and retry this "
      "task.",
      "无法打开相关网页。请检查网络后，直接重试这个任务。",
      "無法開啟相關網頁。請檢查網路後，直接重試這個任務。");
  add("currentPageUnavailableError",
      "Open a normal public webpage, then ask Aegis to work with this page.",
      "请先打开一个普通公开网页，再让 Aegis 处理当前页面。",
      "請先開啟一個普通公開網頁，再讓 Aegis 處理目前頁面。");
  add("planningScopeError",
      "Aegis did not recognize the target correctly. Nothing was changed. "
      "Please try again.",
      "Aegis 没有正确识别目标，本次未执行任何操作。请直接重试。",
      "Aegis 沒有正確識別目標，本次未執行任何操作。請直接重試。");
  add("planningFormatError",
      "The AI returned an invalid plan. Nothing was changed. Please try again.",
      "AI 返回的计划格式不正确，本次未执行任何操作。请直接重试。",
      "AI 返回的計畫格式不正確，本次未執行任何操作。請直接重試。");
  add("planningGenericError",
      "The task did not start. Nothing was changed. Check the model connection "
      "and try again.",
      "任务没有成功开始，本次未执行任何操作。请检查模型连接后重试。",
      "任務沒有成功開始，本次未執行任何操作。請檢查模型連線後重試。");
  add("startupError",
      "Aegis could not connect to its browser runtime. Restart the browser "
      "and try again.",
      "Aegis 无法连接浏览器执行引擎。请重启浏览器后重试。",
      "Aegis 無法連接瀏覽器執行引擎。請重新啟動瀏覽器後重試。");
  add("executionFormatError",
      "The AI did not produce the next planned action correctly. Aegis stopped "
      "safely; retry the task.",
      "AI 没有正确生成计划中的下一步操作，Aegis 已安全停止。请直接重试任务。",
      "AI 沒有正確產生計畫中的下一步操作，Aegis 已安全停止。請直接重試任務。");
  add("executionRequiredToolError",
      "The model did not call the required $1 action after two attempts. Aegis "
      "stopped safely at that step; retry the task.",
      "模型连续两次没有调用计划要求的 $1，Aegis "
      "已在该步骤安全停止。请重试任务。",
      "模型連續兩次沒有呼叫計畫要求的 $1，Aegis "
      "已在該步驟安全停止。請重試任務。");
  add("executionCompletionError",
      "The page was read, but the AI did not produce the final answer "
      "correctly. Aegis stopped safely; retry the task.",
      "页面已经读取，但 AI 没有正确生成最终回答。Aegis "
      "已安全停止，请重试任务。",
      "頁面已經讀取，但 AI 沒有正確產生最終回答。Aegis "
      "已安全停止，請重試任務。");
  add("executionGenericError",
      "The task started but could not continue. Aegis stopped safely; retry "
      "the task or open technical details for the exact cause.",
      "任务已经开始，但未能继续完成。Aegis "
      "已安全停止；请重试，或展开技术详情查看准确原因。",
      "任務已經開始，但未能繼續完成。Aegis "
      "已安全停止；請重試，或展開技術詳情查看準確原因。");
  add("bookmarkUrlLimitError",
      "This task can safely check up to 100 bookmark links at a time. No "
      "bookmark was changed; narrow the selection and retry.",
      "一次任务最多安全检查 100 个收藏链接。本次未修改书签；请缩小范围后重试。",
      "一次任務最多安全檢查 100 "
      "個書籤連結。本次未修改書籤；請縮小範圍後重試。");
  add("bookmarkUrlSafetyError",
      "A bookmark address could not be checked safely (for example, a local, "
      "private-network, duplicate, or invalid address). No bookmark was "
      "changed; remove it from the selection and retry.",
      "收藏链接中包含浏览器无法安全检查的地址（例如本机、内网、重复或格式异常地"
      "址）。"
      "本次未修改书签；请排除该地址后重试。",
      "書籤連結中包含瀏覽器無法安全檢查的位址（例如本機、內網、重複或格式異常位"
      "址）。"
      "本次未修改書籤；請排除該位址後重試。");
  add("technicalErrorLabel", "Exact failure detail", "准确失败原因",
      "準確失敗原因");
  add("goalRoutingError",
      "The AI could not determine a safe browser entry. Nothing was opened. "
      "Please clarify the goal and try again.",
      "AI "
      "没有判断出可靠的浏览器入口，本次没有打开网页。请把目标说得更具体后重试"
      "。",
      "AI "
      "沒有判斷出可靠的瀏覽器入口，本次沒有開啟網頁。請把目標說得更具體後重試"
      "。");
  add("timelineDetail1", "Actor execution service unavailable",
      "执行引擎暂不可用，请重启浏览器后重试",
      "執行引擎暫不可用，請重新啟動瀏覽器後重試");
  add("timelineDetail2", "Actor execution service unavailable after recovery",
      "恢复后执行引擎仍不可用，请重启浏览器",
      "恢復後執行引擎仍不可用，請重新啟動瀏覽器");
  add("timelineDetail3", "Action result is uncertain; automatic replay refused",
      "操作结果无法确认，已停止自动重试", "操作結果無法確認，已停止自動重試");
  add("timelineDetail4", "Browser action requires user control",
      "此操作需要你接管浏览器", "此操作需要你接管瀏覽器");
  add("timelineDetail5", "Checkout document disappeared after revalidation",
      "结账页面已不可用，请重新核对", "結帳頁面已不可用，請重新核對");
  add("timelineDetail6", "Checkout facts changed; old summary invalidated",
      "结账内容已变化，旧摘要已失效", "結帳內容已變化，舊摘要已失效");
  add("timelineDetail7", "Checkout facts could not be re-read before takeover",
      "接管前无法重新读取结账内容", "接管前無法重新讀取結帳內容");
  add("timelineDetail8", "Checkout revalidation cursor could not be persisted",
      "无法保存结账核对进度，任务已停止", "無法儲存結帳核對進度，任務已停止");
  add("timelineDetail9", "Checkout summary failed browser source validation",
      "结账摘要与页面证据不符，已停止", "結帳摘要與頁面證據不符，已停止");
  add("timelineDetail10", "Execution cursor could not be persisted",
      "无法保存执行进度，任务已停止", "無法儲存執行進度，任務已停止");
  add("timelineDetail11", "Execution model budget exhausted",
      "已达到本次 AI 请求上限，任务已停止",
      "已達到本次 AI 請求上限，任務已停止");
  add("timelineDetail12", "Execution model request could not be started",
      "无法发起 AI 请求，请检查模型配置", "無法發起 AI 請求，請檢查模型設定");
  add("timelineDetail13", "Failed action cursor could not be persisted",
      "无法保存失败操作的进度，已停止", "無法儲存失敗操作的進度，已停止");
  add("timelineDetail14", "Final action completed under user control",
      "最终操作已由你接管完成", "最終操作已由你接管完成");
  add("timelineDetail15", "Fresh browser observation was rejected",
      "最新页面内容未通过检查，任务已停止",
      "最新頁面內容未通過檢查，任務已停止");
  add("timelineDetail16", "Fresh observation tab disappeared",
      "读取页面时标签页已关闭", "讀取頁面時分頁已關閉");
  add("timelineDetail17",
      "Fresh recovery consent granted; observation required",
      "已确认恢复，将重新读取页面", "已確認恢復，將重新讀取頁面");
  add("timelineDetail18", "Model requested an action after the plan ended",
      "AI 请求了计划外操作，已阻止执行", "AI 請求了計畫外操作，已阻止執行");
  add("timelineDetail19",
      "No live scoped tab was available for a fresh observation",
      "授权范围内没有可读取的标签页", "授權範圍內沒有可讀取的分頁");
  add("timelineDetail20", "Overlapping model request rejected",
      "已有 AI 请求正在处理，未重复发送", "已有 AI 請求正在處理，未重複傳送");
  add("timelineDetail21", "Paused by user", "你已暂停任务", "你已暫停任務");
  add("timelineDetail22", "Recovered task expired before consent",
      "恢复的任务已过期，请创建新任务", "恢復的任務已過期，請建立新任務");
  add("timelineDetail23", "Resumed after fresh observation",
      "已重新读取页面并恢复任务", "已重新讀取頁面並恢復任務");
  add("timelineDetail24", "Tool context changed before execution",
      "操作前页面环境已变化，已停止执行", "操作前頁面環境已變化，已停止執行");
  add("timelineDetail25", "Tool context could not be rebound",
      "无法重新关联操作页面，任务已停止", "無法重新關聯操作頁面，任務已停止");
  add("timelineDetail26", "Unsupported execution model provider",
      "当前模型服务不支持此执行方式", "目前模型服務不支援此執行方式");
  add("timelineDetail27", "User interacted with a controlled tab",
      "你正在操作任务页面，自动执行已暂停",
      "你正在操作任務頁面，自動執行已暫停");
  add("timelineDetail28", "User takeover ended; fresh consent required",
      "接管已结束，继续任务前需要重新确认",
      "接管已結束，繼續任務前需要重新確認");
  add("timelineDetail29", "User takeover required", "此步骤需要你接管操作",
      "此步驟需要你接管操作");
  add("timelineDetail30", "Verified action cursor could not be persisted",
      "无法保存已核对的操作进度，任务已停止",
      "無法儲存已核對的操作進度，任務已停止");
  add("riskLevel0", "Read only", "只读取信息", "僅讀取資訊");
  add("riskLevel1", "Reversible change", "可撤销的修改", "可復原的修改");
  add("riskLevel2", "Your approval required", "需要你确认", "需要你確認");
  add("riskLevel3", "Your control required", "需要你接管", "需要你接管");
  add("timelineVerifiedFallback",
      "Browser actions were checked; native results were retained",
      "浏览器操作已核对，已保留原生结果", "瀏覽器操作已核對，已保留原生結果");
  add("timelineActionApprovalRequired", "Waiting for approval of this action",
      "正在等待你确认这一个操作", "正在等待你確認這一個操作");
  add("timelineActionApprovalConsumed", "This action was approved and started",
      "已按你的确认开始执行这一个操作", "已按你的確認開始執行這一個操作");
  add("timelineCancelledByUser", "You cancelled the task", "你已取消任务",
      "你已取消任務");
  add("timelineExecutionModelFailed",
      "The AI request failed twice; the task stopped",
      "AI 请求连续两次失败，任务已停止", "AI 請求連續兩次失敗，任務已停止");
  add("timelinePlanning", "Understanding the task", "正在理解任务",
      "正在理解任務");
  add("timelinePlanningDetail", "Identifying the target and planning steps",
      "正在识别目标并生成步骤", "正在識別目標並產生步驟");
  add("timelinePlanningRepair", "Correcting the plan format",
      "正在修正计划格式", "正在修正計畫格式");
  add("timelinePlanningRepairDetail",
      "The browser asked the AI to correct the plan once",
      "浏览器已让 AI 自动修正一次，无需你处理",
      "瀏覽器已讓 AI 自動修正一次，無需你處理");
  add("timelinePlanningRecovery", "Using a safe read-only fallback",
      "正在使用安全的只读方案", "正在使用安全的唯讀方案");
  add("timelinePlanningRecoveryDetail",
      "The AI plan format failed twice; the browser kept only approved "
      "read-only steps",
      "AI 两次没有按格式生成计划，浏览器已改用批准的只读步骤",
      "AI 兩次沒有按格式產生計畫，瀏覽器已改用批准的唯讀步驟");
  add("timelineReady", "Plan ready", "计划已准备", "計畫已準備");
  add("timelineReadyDetail", "The browser safety check passed",
      "计划已通过浏览器安全检查", "計畫已通過瀏覽器安全檢查");
  add("timelineRunning", "Using the webpage", "正在操作网页", "正在操作網頁");
  add("timelineRunningDetail", "Started with this task's permission",
      "已按当前任务授权开始执行", "已按目前任務授權開始執行");
  add("timelineVerifying", "Checking the result", "正在检查结果",
      "正在檢查結果");
  add("timelineVerifyingDetail", "Web actions finished; checking the result",
      "网页操作已完成，正在核对结果", "網頁操作已完成，正在核對結果");
  add("timelineCompleted", "Task complete", "任务完成", "任務完成");
  add("timelineCompletedDetail", "Result checked", "结果已核对", "結果已核對");
  add("timelineMonitorReady", "Automation ready", "监控已创建", "監控已建立");
  add("timelineMonitorReadyDetail",
      "The setup plan was checked; the independent monitor handles future "
      "checks",
      "创建计划已核对，后续检查由独立监控执行",
      "建立計畫已核對，後續檢查由獨立監控執行");
  add("timelineFailed", "Task not completed", "任务未完成", "任務未完成");
  add("timelineRestartedDetail",
      "The browser restarted. Saved automations were restored; previous web "
      "actions were not repeated.",
      "浏览器已重启，已保存的自动化已恢复；之前的网页操作没有重复执行。",
      "瀏覽器已重新啟動，已儲存的自動化已恢復；先前的網頁操作沒有重複執行。");
  add("timelineFailedDetail", "The plan did not pass; no web action ran",
      "计划未通过检查，没有执行网页操作", "計畫未通過檢查，沒有執行網頁操作");
  add("timelineExecutionFormatFailed",
      "The AI could not form the next planned action",
      "AI 未能按计划生成下一步操作", "AI 未能按計畫產生下一步操作");
  add("timelineRequiredToolFailed",
      "Required action $1 was not produced after retrying",
      "重试后仍未生成计划要求的 $1", "重試後仍未產生計畫要求的 $1");
  add("timelineBrowserActionFailed",
      "A browser action still failed after retrying",
      "浏览器操作重试后仍未成功", "瀏覽器操作重試後仍未成功");
  add("timelineBrowserActionRetry", "Retrying one browser action",
      "浏览器正在自动重试一次操作", "瀏覽器正在自動重試一次操作");
  add("timelineBrowserActionRetrySucceeded", "The retry succeeded",
      "自动重试已成功", "自動重試已成功");
  add("timelineCompletionEvidenceRejected",
      "The AI summary did not match the browser result",
      "AI 的总结与浏览器结果不一致", "AI 的總結與瀏覽器結果不一致");
  add("resultTitle", "Result", "任务结果", "任務結果");
  add("resultSources", "Sources", "来源", "來源");
  add("unfinishedItems", "Not finished", "未完成事项", "未完成事項");
  add("noTask", "No active task", "暂无任务", "暫無任務");
  add("provider", "Model", "模型", "模型");
  add("budget", "Budget", "预算", "預算");
  add("data", "Data", "数据", "資料");
  add("tools", "Tools", "工具", "工具");
  add("risk", "Highest risk", "最高风险", "最高風險");
  add("steps", "Steps", "步骤", "步驟");
  add("waitingApproval", "Waiting for your approval", "等待你的批准",
      "等待你的批准");
  add("exactArguments", "Exact action parameters", "本次操作的精确参数",
      "本次操作的精確參數");
  add("actionFingerprint", "Action fingerprint", "操作指纹", "操作指紋");
  add("dataTransferApproval",
      "This action may send task content. Review the recipient and complete "
      "address or text below. Previously read sources:",
      "此操作可能发送任务内容。请核对接收方及下方完整地址或文字。已读取来源：",
      "此操作可能傳送任務內容。請核對接收方及下方完整地址或文字。已讀取來源：");
  add("takeoverReady", "Final step is yours", "最终步骤由你完成",
      "最終步驟由你完成");
  add("takeoverNotice",
      "Aegis re-read this checkout and stopped before the final purchase. "
      "Review the live page, then complete or cancel it yourself.",
      "Aegis "
      "已重新读取结账信息，并在最终购买前停止。请核对当前页面后自行完成或取消"
      "。",
      "Aegis "
      "已重新讀取結帳資訊，並在最終購買前停止。請核對目前頁面後自行完成或取消"
      "。");
  add("androidPlatformNote",
      "On Android, open the task page to save or restore workspaces. Window "
      "actions depend on your device. Confirm torrents in Downloads in regular "
      "mode. Scheduled checks require the browser to be running.",
      "Android 使用独立任务页，支持保存和恢复工作区。窗口操作取决于设备支持。"
      "BT 下载需在普通模式的下载中心确认。定时检查需要浏览器保持运行。",
      "Android 使用獨立任務頁，支援儲存和還原工作區。視窗操作取決於裝置支援。"
      "BT 下載需在一般模式的下載中心確認。定時檢查需要瀏覽器保持執行。");
  add("merchant", "Merchant", "商家", "商家");
  add("product", "Product", "商品", "商品");
  add("quantity", "Quantity", "数量", "數量");
  add("unitPrice", "Unit price", "单价", "單價");
  add("shipping", "Shipping", "运费", "運費");
  add("tax", "Tax", "税费", "稅費");
  add("discount", "Discount", "优惠", "優惠");
  add("total", "Current total", "当前总额", "目前總額");
  add("delivery", "Delivery", "配送", "配送");
  add("returns", "Returns", "退货", "退貨");
  add("sources", "Browser sources", "浏览器来源", "瀏覽器來源");
}

} // namespace

AegisAgentUIConfig::AegisAgentUIConfig()
    : AegisAgentUIConfigBase(content::kChromeUIUntrustedScheme,
                             chrome::kChromeUIUntrustedAegisAgentHost) {}

AegisAgentUIConfig::~AegisAgentUIConfig() = default;

#if BUILDFLAG(IS_WIN)
namespace {
constexpr char kReadingHostKey[] = "aegis.reading.host";

struct ReadingHost final : base::SupportsUserData::Data {
  base::WeakPtr<TopChromeWebUIController::Embedder> host;
};
}  // namespace

void AegisAgentUI::SetReadingHost(content::WebContents* contents,
                                  base::WeakPtr<Embedder> host) {
  auto data = std::make_unique<ReadingHost>();
  data->host = std::move(host);
  contents->SetUserData(kReadingHostKey, std::move(data));
}

bool AegisAgentUIConfig::ShouldHandleURL(const GURL& url) {
  if (!aegis::assistant::IsAssistantMode()) return true;
  // 独立助手仍接管高级功能。普通问答限定在独立路径，不开放任务页面。
  const GURL root(chrome::kChromeUIUntrustedAegisAgentURL);
  return (aegis::UseQuestionPanel() && url == root.Resolve("?view=questions")) ||
         url == root.Resolve("?view=reading") ||
         url == root.Resolve("?settings=reading");
}
#endif

bool AegisAgentUIConfig::IsWebUIEnabled(
    content::BrowserContext *browser_context) {
  Profile *profile =
      browser_context ? Profile::FromBrowserContext(browser_context) : nullptr;
  if (aegis::assistant::IsAssistantMode()) {
#if BUILDFLAG(IS_WIN)
    if (!aegis::assistant::IsAssistantProfileSupported(profile)) return false;
#else
    return false;
#endif
  }
  if (!base::FeatureList::IsEnabled(aegis::features::kAegisAgent) ||
      !aegis::IsAegisProfileSupported(profile)) {
    return false;
  }
  return true;
}

AegisAgentUI::AegisAgentUI(content::WebUI *web_ui)
    : AegisAgentUIControllerBase(web_ui) {
  content::WebUIDataSource *source = content::WebUIDataSource::CreateAndAdd(
      web_ui->GetWebContents()->GetBrowserContext(),
      chrome::kChromeUIUntrustedAegisAgentURL);
  webui::SetupWebUIDataSource(source, kAegisAgentResources,
                              IDR_AEGIS_AGENT_AGENT_HTML);
  source->AddFrameAncestor(GURL("chrome://settings"));
  source->AddFrameAncestor(GURL("chrome://aegis"));
  source->SetRequestFilter(
      base::BindRepeating([](const std::string& path) {
        return base::StartsWith(path, "local_ai/download/") || base::StartsWith(path, "local_ai/cancel/");
      }),
      base::BindRepeating(&FetchTranslationAsset,
          web_ui->GetWebContents()->GetBrowserContext()->GetDefaultStoragePartition()
              ->GetURLLoaderFactoryForBrowserProcess(),
          DownloadsForContext(web_ui->GetWebContents()->GetBrowserContext())));
  AddStrings(source);
  source->AddBoolean("legacyTaskPanel", !aegis::assistant::IsAssistantMode() &&
                                            aegis::features::IsAgentPanelEnabled());
  source->AddBoolean("isAndroid", BUILDFLAG(IS_ANDROID));
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ScriptSrc,
      "script-src 'self' 'wasm-unsafe-eval' chrome-untrusted://resources;");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::StyleSrc,
      "style-src 'self' chrome-untrusted://resources;");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ImgSrc, "img-src 'self' data:;");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ConnectSrc,
      "connect-src 'self';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::WorkerSrc, "worker-src 'self';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::ObjectSrc, "object-src 'none';");
  source->OverrideContentSecurityPolicy(
      network::mojom::CSPDirectiveName::TrustedTypes,
      "trusted-types static-types;");

#if !BUILDFLAG(IS_ANDROID)
  Profile *profile = Profile::FromWebUI(web_ui);
  content::URLDataSource::Add(profile, std::make_unique<ThemeSource>(
                                           profile, /*serve_untrusted=*/true));
#endif
}

AegisAgentUI::~AegisAgentUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(AegisAgentUI)

void AegisAgentUI::BindInterface(
    mojo::PendingReceiver<aegis_agent::mojom::PageHandlerFactory> receiver) {
  page_factory_receiver_.reset();
  page_factory_receiver_.Bind(std::move(receiver));
}

void AegisAgentUI::CreatePageHandler(
    mojo::PendingRemote<aegis_agent::mojom::Page> page,
    mojo::PendingReceiver<aegis_agent::mojom::PageHandler> receiver) {
#if BUILDFLAG(IS_WIN)
  // 导航提交时 Chromium 可能已替换初始控制器。只给原生阅读侧栏的
  // 当前顶层文档恢复宿主，普通标签页和设置中的嵌入页面没有这份引用。
  auto* contents = web_ui()->GetWebContents();
  const GURL root(chrome::kChromeUIUntrustedAegisAgentURL);
  const auto& url = contents->GetLastCommittedURL();
  if (!embedder() &&
      web_ui()->GetRenderFrameHost() == contents->GetPrimaryMainFrame() &&
      (url == root.Resolve("?view=reading") ||
       (aegis::UseQuestionPanel() && url == root.Resolve("?view=questions")))) {
    auto* data = static_cast<ReadingHost*>(contents->GetUserData(kReadingHostKey));
    if (data && data->host) {
      set_embedder(data->host);
    }
  }
#endif
  page_handler_ = std::make_unique<AegisAgentPageHandler>(
      Profile::FromWebUI(web_ui()),
      webui::GetBrowserWindowInterface(web_ui()->GetWebContents()), this,
      std::move(page), std::move(receiver));
}
