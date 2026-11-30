// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_MAC_AEGIS_UPDATE_SPARKLE_UPDATER_H_
#define CHROME_BROWSER_MAC_AEGIS_UPDATE_SPARKLE_UPDATER_H_

#import <Foundation/Foundation.h>

FOUNDATION_EXPORT NSNotificationName const AegisMacUpdateChanged;

typedef NS_ENUM(NSInteger, AegisMacUpdateState) {
  AegisMacUpdateUnavailable,
  AegisMacUpdateReadOnly,
  AegisMacUpdateScheduled,
  AegisMacUpdateChecking,
  AegisMacUpdateCurrent,
  AegisMacUpdateAvailable,
  AegisMacUpdateDownloading,
  AegisMacUpdateDownloaded,
  AegisMacUpdateFailed,
};

// 整个浏览器共用一个实例，关闭关于页不会中断检查或安装。
@interface AegisMacUpdater : NSObject
@property(class, readonly) AegisMacUpdater* shared;
@property(nonatomic, readonly) AegisMacUpdateState state;
@property(nonatomic, readonly, copy) NSString* failure;
- (void)start;
- (void)checkFromUser;
@end

#endif  // CHROME_BROWSER_MAC_AEGIS_UPDATE_SPARKLE_UPDATER_H_
