// Copyright 2026 The GCSA Aegis Authors
// 安装结果和用户启动意图的契约测试，不写注册表或启动真实浏览器。
#include "chrome/installer/setup/aegis_launch_policy.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace installer {
TEST(AegisLaunchPolicyTest, LaunchesAfterFreshRepairAndUpdate) {
  for (auto status :
       {FIRST_INSTALL_SUCCESS, INSTALL_REPAIRED, NEW_VERSION_UPDATED,
        IN_USE_UPDATED, OLD_VERSION_DOWNGRADE, IN_USE_DOWNGRADE}) {
    EXPECT_TRUE(ShouldLaunchAegisAfterInstall(status, true, false, false));
    EXPECT_FALSE(ShouldLaunchAegisAfterInstall(status, false, false, false));
    EXPECT_FALSE(ShouldLaunchAegisAfterInstall(status, true, true, false));
    EXPECT_FALSE(ShouldLaunchAegisAfterInstall(status, true, false, true));
  }
}

TEST(AegisLaunchPolicyTest, FailureMaintenanceAndExistingLaunchNeverLaunch) {
  for (auto status : {INSTALL_FAILED, SAME_VERSION_REPAIR_FAILED, OS_ERROR,
                      UNINSTALL_SUCCESSFUL, EXISTING_VERSION_LAUNCHED,
                      RENAME_SUCCESSFUL, INVALID_ARCHIVE}) {
    EXPECT_FALSE(ShouldLaunchAegisAfterInstall(status, true, false, false));
  }
}
TEST(AegisLaunchPolicyTest, InteractiveDesktopBoundary) {
  // 标准桌面可由 Explorer 代理；高权限桌面只允许向同一登录用户降权。
  EXPECT_EQ(DesktopLaunch::kExplorer,
            SelectDesktopLaunch(SECURITY_MANDATORY_MEDIUM_RID, true, false));
  EXPECT_EQ(DesktopLaunch::kRestrictedUser,
            SelectDesktopLaunch(SECURITY_MANDATORY_HIGH_RID, true, true));
  EXPECT_EQ(DesktopLaunch::kUnavailable,
            SelectDesktopLaunch(SECURITY_MANDATORY_HIGH_RID, true, false));
  EXPECT_EQ(DesktopLaunch::kUnavailable,
            SelectDesktopLaunch(SECURITY_MANDATORY_MEDIUM_RID, false, true));
  for (DWORD level :
       {DWORD{0}, DWORD{MAXDWORD}, DWORD{SECURITY_MANDATORY_SYSTEM_RID}})
    EXPECT_EQ(DesktopLaunch::kUnavailable,
              SelectDesktopLaunch(level, true, true));
}
}  // namespace installer
