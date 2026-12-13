// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AEGIS_FILE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AEGIS_FILE_HANDLER_H_

#include "base/files/file_path.h"
#include "base/memory/weak_ptr.h"
#include "base/values.h"
#include "content/public/browser/web_ui_message_handler.h"
#include "url/gurl.h"

class AegisFileHandler final : public content::WebUIMessageHandler {
 public:
  AegisFileHandler();
  ~AegisFileHandler() override;
  void RegisterMessages() override;
  void OnJavascriptDisallowed() override;

 private:
  bool IsViewer();
  void Pick(const base::ListValue& args);
  void Take(const base::ListValue& args);
  void OpenExternally(const base::ListValue& args);
  void FinishRead(base::Value callback, base::DictValue result);

  // 由当前文档持有。页面不能指定打开位置，也不能跨导航复用。
  GURL document_;
  base::FilePath original_;
  base::WeakPtrFactory<AegisFileHandler> weak_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_AEGIS_FILE_HANDLER_H_
