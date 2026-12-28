// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_ACCESS_ACCESS_PRIVATE_FILES_WIN_H_
#define CHROME_BROWSER_AEGIS_ACCESS_ACCESS_PRIVATE_FILES_WIN_H_

#include "base/files/platform_file.h"

namespace base {
class FilePath;
}
namespace aegis::access {

bool CreatePrivateAccessDirectory(const base::FilePath& path);
// 订阅核心备用父目录。允许系统持有的用户主目录，子目录仍必须独占。
bool IsSafeSubscriptionRoot(const base::FilePath& path);
bool IsOwnedAccessDirectory(const base::FilePath& path);
bool IsPrivateAccessDirectory(const base::FilePath& path);
bool IsPrivateAccessFile(base::PlatformFile file);
bool HasPrivateAccessAcl(base::PlatformFile file, bool private_directory);

}  // namespace aegis::access
#endif
