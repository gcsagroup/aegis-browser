// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_SELECTION_INTENTS_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_SELECTION_INTENTS_H_

#include <memory>
#include <string>
#include <vector>
#include "base/callback_list.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/values.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/browser/web_contents_user_data.h"

class BrowserWindowInterface;
namespace aegis::assistant {
// Short-lived, explicitly requested editor deliveries. No conversation store,
// page grant or model submission. A Host restart cannot erase a menu capture.
class AssistantSelectionIntents
    : public content::WebContentsUserData<AssistantSelectionIntents> {
 public:
  static bool CanCapture(base::WeakPtr<BrowserWindowInterface> window,
                         content::WeakDocumentPtr document);
  static bool Capture(base::WeakPtr<BrowserWindowInterface> window,
                      content::WeakDocumentPtr document,
                      const std::u16string& expected_text,
                      base::OnceClosure show_sidebar);
  ~AssistantSelectionIntents() override;
  void BindFirstSession(const std::string& session);
  base::ListValue Pending(BrowserWindowInterface* window,
                          const std::string& session);
  base::DictValue Read(const std::string& id, BrowserWindowInterface* window,
                       const std::string& session, std::string& error);
  bool Acknowledge(const std::string& id, BrowserWindowInterface* window,
                   const std::string& session);
  // Sharing is a one-time part of the original gesture, independent of text
  // delivery and ACK. These checks/commits never notify or invoke callbacks.
  bool CheckSharing(const std::string& id, BrowserWindowInterface* window,
                    const std::string& session, std::string& error);
  bool SpendSharing(const std::string& id, BrowserWindowInterface* window,
                    const std::string& session, std::string& error);
  void DenySharing(BrowserWindowInterface* window, const std::string& session);
  base::CallbackListSubscription Observe(base::RepeatingClosure callback);
 private:
  friend content::WebContentsUserData<AssistantSelectionIntents>;
  struct Intent;
  explicit AssistantSelectionIntents(content::WebContents* contents);
  void Prune();
  bool Current(const Intent& intent);
  void Finish(const std::string& id, const std::string& text, bool too_large);
  std::vector<std::unique_ptr<Intent>> intents_;
  base::RepeatingClosureList changed_;
  base::WeakPtrFactory<AssistantSelectionIntents> weak_factory_{this};
  WEB_CONTENTS_USER_DATA_KEY_DECL();
};
}  // namespace aegis::assistant
#endif
