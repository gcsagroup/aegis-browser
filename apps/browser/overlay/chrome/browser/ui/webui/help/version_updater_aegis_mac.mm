// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/help/version_updater.h"

#import "chrome/browser/mac/aegis_update/sparkle_updater.h"

#include "base/strings/escape.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/mac/aegis_update/sparkle_status.h"

namespace {
class VersionUpdaterAegisMac : public VersionUpdater {
 public:
  VersionUpdaterAegisMac() {
    observer_ = [NSNotificationCenter.defaultCenter
        addObserverForName:AegisMacUpdateChanged
                    object:AegisMacUpdater.shared
                     queue:nil
                usingBlock:^(NSNotification*) {
                  Report();
                }];
  }
  ~VersionUpdaterAegisMac() override {
    [NSNotificationCenter.defaultCenter removeObserver:observer_];
  }
  void CheckFromUser() override { [AegisMacUpdater.shared checkFromUser]; }
  void CheckForUpdate(StatusCallback callback, PromoteCallback) override {
    callback_ = std::move(callback);
    Report();
  }
  void PromoteUpdater() override {}

 private:
  void Report() {
    if (!callback_)
      return;
    AegisMacUpdater* updater = AegisMacUpdater.shared;
    Status status = updater.state == AegisMacUpdateFailed     ? FAILED
                    : updater.state == AegisMacUpdateChecking ? CHECKING
                                                              : DISABLED;
    callback_.Run(status, 0, false, false, {}, 0,
                  base::UTF8ToUTF16(base::EscapeForHTML(
                      aegis::GetMacUpdateSummary(
                          g_browser_process->GetApplicationLocale())
                          .message)));
  }
  __strong id observer_;
  StatusCallback callback_;
};
}  // namespace

std::unique_ptr<VersionUpdater> VersionUpdater::Create(content::WebContents*) {
  return std::make_unique<VersionUpdaterAegisMac>();
}
