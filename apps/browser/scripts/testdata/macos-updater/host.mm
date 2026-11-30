// Copyright 2026 GCSA
// 用实际原生更新器检查本机签名源；无更新或拒签时退出，不打开用户应用。
#import <AppKit/AppKit.h>

#import "chrome/browser/mac/aegis_update/sparkle_updater.h"

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    [NSNotificationCenter.defaultCenter
        addObserverForName:AegisMacUpdateChanged
                    object:nil
                     queue:nil
                usingBlock:^(NSNotification* notification) {
                  AegisMacUpdater* updater = notification.object;
                  if (updater.state == AegisMacUpdateCurrent) {
                    puts("current");
                    exit(0);
                  }
                  if (updater.state == AegisMacUpdateFailed) {
                    printf("failed: %s\n", updater.failure.UTF8String);
                    exit(2);
                  }
                }];
    [AegisMacUpdater.shared start];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC),
                   dispatch_get_main_queue(), ^{ exit(3); });
    [NSApp run];
  }
}
