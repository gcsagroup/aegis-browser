// Copyright 2026 GCSA
#import "chrome/browser/mac/aegis_update/sparkle_updater.h"

#include "chrome/browser/mac/aegis_update/sparkle_status.h"

NSNotificationName const AegisMacUpdateChanged = @"AegisMacUpdateChanged";

// 框架随正式安装包签名并嵌入。开发构建可不携带框架，无需更改 Chromium 工具链。
@protocol AegisSparkleEngine <NSObject>
- (BOOL)startUpdater:(NSError* __autoreleasing*)error;
@end

@protocol AegisSparkleItem <NSObject>
@property(nonatomic, readonly) NSString* displayVersionString;
@end

@protocol AegisSparkleController <NSObject>
- (instancetype)initWithStartingUpdater:(BOOL)start
                        updaterDelegate:(id)updaterDelegate
                     userDriverDelegate:(id)userDriverDelegate;
@property(nonatomic, readonly) id<AegisSparkleEngine> updater;
- (void)checkForUpdates:(id)sender;
@end

@interface AegisMacUpdater ()
@property(nonatomic) AegisMacUpdateState state;
@property(nonatomic, copy) NSString* failure;
@property(nonatomic, strong) id<AegisSparkleController> controller;
@end

@implementation AegisMacUpdater

@synthesize state = _state;
@synthesize failure = _failure;
@synthesize controller = _controller;

+ (AegisMacUpdater*)shared {
  static AegisMacUpdater* instance;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    instance = [[AegisMacUpdater alloc] init];
  });
  return instance;
}

- (void)setState:(AegisMacUpdateState)state {
  _state = state;
  [NSNotificationCenter.defaultCenter postNotificationName:AegisMacUpdateChanged
                                                    object:self];
}

- (void)failed:(NSString*)reason {
  self.failure = reason ?: @"";
  self.state = AegisMacUpdateFailed;
}

- (void)start {
  if (self.controller) {
    return;
  }
  NSBundle* app = NSBundle.mainBundle;
  if (![app objectForInfoDictionaryKey:@"SUPublicEDKey"]) {
    self.state = AegisMacUpdateUnavailable;
    return;
  }
  NSNumber* readOnly = nil;
  [app.bundleURL getResourceValue:&readOnly
                           forKey:NSURLVolumeIsReadOnlyKey
                            error:nil];
  if (readOnly.boolValue) {
    self.state = AegisMacUpdateReadOnly;
    return;
  }
  NSURL* url = [app.privateFrameworksURL
      URLByAppendingPathComponent:@"Sparkle.framework"];
  NSBundle* framework = [NSBundle bundleWithURL:url];
  NSError* error = nil;
  if (![framework loadAndReturnError:&error]) {
    [self failed:error.localizedDescription];
    return;
  }
  Class type = [framework classNamed:@"SPUStandardUpdaterController"];
  id<AegisSparkleController> instance = [type alloc];
  self.controller = [instance initWithStartingUpdater:NO
                                      updaterDelegate:self
                                   userDriverDelegate:self];
  if (![self.controller.updater startUpdater:&error]) {
    self.controller = nil;
    [self failed:error.localizedDescription];
    return;
  }
  self.state = AegisMacUpdateScheduled;
}

- (void)checkFromUser {
  [self start];
  [self.controller checkForUpdates:nil];
}

// 始终取已签名 App 的配置，忽略同名用户偏好中的地址。
- (NSString*)feedURLStringForUpdater:(id)updater {
  return [NSBundle.mainBundle objectForInfoDictionaryKey:@"SUFeedURL"];
}

// Chromium 使用自己的短版本。原生更新窗口两侧都显示 Aegis 产品版本。
- (id)standardUserDriverRequestsVersionDisplayer {
  return self;
}

- (NSString*)formatBundleDisplayVersion:(NSString*)displayVersion
                      withBundleVersion:(NSString*)bundleVersion
                         matchingUpdate:(id)item {
  return [NSBundle.mainBundle objectForInfoDictionaryKey:@"AegisProductVersion"]
             ?: displayVersion;
}

- (NSString*)formatUpdateDisplayVersionFromUpdate:(id<AegisSparkleItem>)update
                          andBundleDisplayVersion:(NSString* __autoreleasing*)current
                                withBundleVersion:(NSString*)bundleVersion {
  *current = [self formatBundleDisplayVersion:*current
                            withBundleVersion:bundleVersion
                               matchingUpdate:nil];
  return update.displayVersionString;
}

// 这些回调由 Sparkle 2 在主线程上发送，安装与重启由其原生窗口管理。
- (BOOL)updater:(id)updater
    mayPerformUpdateCheck:(NSInteger)check
                    error:(NSError**)error {
  self.state = AegisMacUpdateChecking;
  return YES;
}

- (void)updater:(id)updater didFindValidUpdate:(id)item {
  self.state = AegisMacUpdateAvailable;
}

- (void)updaterDidNotFindUpdate:(id)updater error:(NSError*)error {
  self.state = AegisMacUpdateCurrent;
}

- (void)updater:(id)updater
    willDownloadUpdate:(id)item
           withRequest:(NSMutableURLRequest*)request {
  self.state = AegisMacUpdateDownloading;
}

- (void)updater:(id)updater didDownloadUpdate:(id)item {
  self.state = AegisMacUpdateDownloaded;
}

- (void)updater:(id)updater didAbortWithError:(NSError*)error {
  // Sparkle 的「无新版」和用户取消均属于正常终态。
  if ([error.domain isEqualToString:@"SUSparkleErrorDomain"] &&
      error.code == 1001) {
    self.state = AegisMacUpdateCurrent;
  } else if ([error.domain isEqualToString:@"SUSparkleErrorDomain"] &&
             error.code == 4007) {
    self.state = AegisMacUpdateScheduled;
  } else {
    [self failed:error.localizedDescription];
  }
}
@end

namespace {
NSString* Message(AegisMacUpdater* updater, std::string_view locale) {
  auto text = [&locale](NSString* english, NSString* chinese,
                        NSString* traditional) {
    return locale.starts_with("zh-TW") || locale.starts_with("zh-HK")
               ? traditional
           : locale.starts_with("zh") ? chinese
                                      : english;
  };
  switch (updater.state) {
    case AegisMacUpdateUnavailable:
      return text(@"This build is not configured for automatic updates.",
                  @"此构建未配置自动更新。", @"此組建未設定自動更新。");
    case AegisMacUpdateReadOnly:
      return text(@"Move the app to Applications and open it there to update.",
                  @"请将浏览器拖入“应用程序”，再从那里打开以更新。",
                  @"請將瀏覽器拖入「應用程式」，再從那裡打開以更新。");
    case AegisMacUpdateScheduled:
      return text(@"The browser checks for updates in the background.",
                  @"浏览器会在后台检查更新。", @"瀏覽器會在背景檢查更新。");
    case AegisMacUpdateChecking:
      return text(@"Checking for updates…", @"正在检查更新…", @"正在檢查更新…");
    case AegisMacUpdateCurrent:
      return text(@"No update is available for this Mac.",
                  @"暂时没有适合此 Mac 的更新。",
                  @"目前沒有適合此 Mac 的更新。");
    case AegisMacUpdateAvailable:
      return text(@"A browser update is available.", @"有可用的浏览器更新。",
                  @"有可用的瀏覽器更新。");
    case AegisMacUpdateDownloading:
      return text(@"Downloading the update…", @"正在下载更新…",
                  @"正在下載更新…");
    case AegisMacUpdateDownloaded:
      return text(
          @"Update downloaded. The updater will verify it before installation.",
          @"更新已下载，安装前将验证签名。", @"更新已下載，安裝前將驗證簽章。");
    case AegisMacUpdateFailed:
      return [text(@"Update failed. ", @"更新失败。", @"更新失敗。")
          stringByAppendingString:updater.failure ?: @""];
  }
}

}  // namespace

namespace aegis {
MacUpdateSummary GetMacUpdateSummary(std::string_view locale) {
  AegisMacUpdater* updater = AegisMacUpdater.shared;
  return {Message(updater, locale).UTF8String,
          updater.state == AegisMacUpdateCurrent};
}
}  // namespace aegis
