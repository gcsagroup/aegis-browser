// Copyright 2026 GCSA
// 用实际原生更新器检查本机签名源；无更新或拒签时退出，不打开用户应用。
#import <AppKit/AppKit.h>
#import <Sparkle/Sparkle.h>

#import "chrome/browser/mac/aegis_update/sparkle_updater.h"

// 取 Sparkle 从签名清单解析的实际条目，调用其对「有新版」及「已是最新」的接口。
void PrintVersions(NSNotification* notification) {
  SUAppcast* feed = notification.userInfo[SUUpdaterAppcastNotificationKey];
  id<SPUStandardUserDriverDelegate> driver = (id)AegisMacUpdater.shared;
  id<SUVersionDisplay> formatter = [driver standardUserDriverRequestsVersionDisplayer];
  NSBundle* app = NSBundle.mainBundle;
  NSString* engine = [app objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
  NSString* build = [app objectForInfoDictionaryKey:@"CFBundleVersion"];
  NSString* current = engine;
  NSString* update = [formatter formatUpdateDisplayVersionFromUpdate:feed.items.firstObject
                                             andBundleDisplayVersion:&current
                                                   withBundleVersion:build];
  NSString* installed = [formatter formatBundleDisplayVersion:engine
                                            withBundleVersion:build
                                               matchingUpdate:nil];
  printf("versions %s %s %s\n", current.UTF8String, update.UTF8String, installed.UTF8String);
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    [NSNotificationCenter.defaultCenter
        addObserverForName:SUUpdaterDidFinishLoadingAppCastNotification
                    object:nil
                     queue:nil
                usingBlock:^(NSNotification* notification) {
                  PrintVersions(notification);
                }];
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
