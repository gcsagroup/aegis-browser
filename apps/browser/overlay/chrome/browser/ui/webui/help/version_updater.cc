// Copyright 2026 GCSA
#include "chrome/browser/ui/webui/help/version_updater.h"

base::FilePath VersionUpdater::GetDownloadedUpdatePath() const {
  return {};
}

// 旧版和非 Windows 更新方式保留原有下载与安装提示。
bool VersionUpdater::UsesAegisUpdateService() const {
  return false;
}
