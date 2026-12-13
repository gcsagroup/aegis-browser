// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/aegis/aegis_file_handler.h"

#include <utility>

#include "base/base64.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/task/thread_pool.h"
#include "build/build_config.h"
#include "chrome/browser/aegis/file_preview.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"

#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/platform_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_commands.h"
#include "components/tabs/public/tab_interface.h"
#endif

namespace {

base::DictValue ReadSource(aegis::FilePreviewSource source) {
  base::DictValue result;
  result.Set("name", std::move(source.name));
  std::string bytes;
  if (!base::ReadFileToStringWithMaxSize(source.path, &bytes,
                                         aegis::kFilePreviewMaxBytes)) {
    result.Set("error", bytes.size() >= aegis::kFilePreviewMaxBytes
                            ? "too-large"
                            : "unreadable");
    return result;
  }
  result.Set("base64", base::Base64Encode(bytes));
  return result;
}

}  // namespace

AegisFileHandler::AegisFileHandler() = default;
AegisFileHandler::~AegisFileHandler() = default;

void AegisFileHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "aegisPickPreviewFile",
      base::BindRepeating(&AegisFileHandler::Pick, base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "aegisTakePreviewFile",
      base::BindRepeating(&AegisFileHandler::Take, base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "aegisOpenPreviewExternally",
      base::BindRepeating(&AegisFileHandler::OpenExternally,
                          base::Unretained(this)));
}

bool AegisFileHandler::IsViewer() {
  auto* contents = web_ui()->GetWebContents();
  return web_ui()->GetRenderFrameHost() == contents->GetPrimaryMainFrame() &&
         contents->GetLastCommittedURL().GetWithoutRef() ==
             GURL(aegis::kFilePreviewPage);
}

void AegisFileHandler::OnJavascriptDisallowed() {
  weak_.InvalidateWeakPtrs();
  document_ = GURL();
  original_.clear();
}

void AegisFileHandler::Pick(const base::ListValue& args) {
  if (!IsViewer() || args.size() != 1 || !args[0].is_string()) {
    return;
  }
  AllowJavascript();
  bool opened = false;
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  auto* contents = web_ui()->GetWebContents();
  auto* tab = tabs::TabInterface::MaybeGetFromContents(contents);
  auto* browser =
      tab && tab->IsActivated() ? tab->GetBrowserWindowInterface() : nullptr;
  if (browser && chrome::IsCommandEnabled(browser, IDC_OPEN_FILE) &&
      contents->GetPrimaryMainFrame()->ConsumeTransientUserActivation()) {
    opened = chrome::ExecuteCommand(browser, IDC_OPEN_FILE);
  }
#endif
  ResolveJavascriptCallback(args[0], base::Value(opened));
}

void AegisFileHandler::Take(const base::ListValue& args) {
  if (!IsViewer() || args.size() != 1 || !args[0].is_string()) {
    return;
  }
  AllowJavascript();
  weak_.InvalidateWeakPtrs();
  auto* contents = web_ui()->GetWebContents();
  auto source = aegis::TakeFilePreview(*contents);
  document_ = contents->GetLastCommittedURL();
  original_.clear();
  if (!source) {
    base::DictValue error;
    error.Set("error", "expired");
    ResolveJavascriptCallback(args[0], error);
    return;
  }
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  original_ = source->path;
#endif
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&ReadSource, std::move(*source)),
      base::BindOnce(&AegisFileHandler::FinishRead, weak_.GetWeakPtr(),
                     args[0].Clone()));
}

void AegisFileHandler::FinishRead(base::Value callback,
                                  base::DictValue result) {
  if (IsJavascriptAllowed() && IsViewer() &&
      web_ui()->GetWebContents()->GetLastCommittedURL() == document_) {
    result.Set("canOpenExternally", !original_.empty());
    ResolveJavascriptCallback(callback, result);
  }
}

void AegisFileHandler::OpenExternally(const base::ListValue& args) {
  if (!IsViewer() || args.size() != 1 || !args[0].is_string()) {
    return;
  }
  AllowJavascript();
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
  auto* contents = web_ui()->GetWebContents();
  if (contents->GetLastCommittedURL() == document_ && !original_.empty() &&
      contents->GetPrimaryMainFrame()->ConsumeTransientUserActivation()) {
    platform_util::OpenItem(
        Profile::FromWebUI(web_ui()), original_, platform_util::OPEN_FILE,
        base::BindOnce(
            [](base::WeakPtr<AegisFileHandler> self, base::Value callback,
               platform_util::OpenOperationResult result) {
              if (self && self->IsJavascriptAllowed() && self->IsViewer()) {
                self->ResolveJavascriptCallback(
                    callback,
                    base::Value(result == platform_util::OPEN_SUCCEEDED));
              }
            },
            weak_.GetWeakPtr(), args[0].Clone()));
    return;
  }
#endif
  ResolveJavascriptCallback(args[0], base::Value(false));
}
