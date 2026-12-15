// Copyright 2026 GCSA

#import <Cocoa/Cocoa.h>

#include "chrome/browser/ui/views/side_panel/aegis_agent/assistant_side_panel_view.h"

#include "ui/events/event.h"
#include "ui/views/cocoa/native_widget_mac_event_monitor.h"
#include "ui/views/cocoa/native_widget_mac_ns_window_host.h"
#include "ui/views/widget/widget.h"

namespace aegis::assistant {

// Mac 窗口没有 Aura 的预分发处理器。与原生菜单使用相同的窗口监听机制，
// 只把目标窗口尚未处理的退出键交给助手。析构时自动解除监听。
class AssistantSidePanelView::KeyHandler final
    : public ui::EventHandler,
      public views::NativeWidgetMacEventMonitor::Client {
 public:
  KeyHandler(views::NativeWidgetMacNSWindowHost* host,
             base::WeakPtr<AssistantSidePanelView> owner)
      : owner_(owner), monitor_(host->AddEventMonitor(this)) {}

  void NativeWidgetMacEventMonitorOnEvent(ui::Event* event,
                                          bool targets_window,
                                          bool* handled) override {
    if (*handled || !targets_window || !owner_ || !event->IsKeyEvent() ||
        event->AsKeyEvent()->key_code() != ui::VKEY_ESCAPE) {
      return;
    }
    owner_->HandleEscape(event->AsKeyEvent());
    *handled = event->handled();
  }

 private:
  base::WeakPtr<AssistantSidePanelView> owner_;
  std::unique_ptr<views::NativeWidgetMacEventMonitor> monitor_;
};

void AssistantSidePanelView::StartWatchingKeys() {
  auto* host = views::NativeWidgetMacNSWindowHost::GetFromNativeWindow(
      GetWidget()->GetNativeWindow());
  if (host) {
    key_handler_ = std::make_unique<KeyHandler>(host, weak_factory_.GetWeakPtr());
  }
}

}  // namespace aegis::assistant
