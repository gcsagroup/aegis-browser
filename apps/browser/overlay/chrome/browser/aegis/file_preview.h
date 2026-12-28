// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_FILE_PREVIEW_H_
#define CHROME_BROWSER_AEGIS_FILE_PREVIEW_H_

#include <cstddef>
#include <optional>
#include <string>

#include "base/files/file_path.h"
#include "url/gurl.h"

namespace content {
class WebContents;
}

namespace aegis {

inline constexpr char kFilePreviewPage[] = "chrome://aegis/files.html";
inline constexpr size_t kFilePreviewMaxBytes = 20 * 1024 * 1024;

struct FilePreviewSource {
  base::FilePath path;
  std::string name;
};

bool IsPreviewFileName(const base::FilePath& name);

// 仅由浏览器在取得本地选择、拖放或系统读取授权后调用。地址不含文件路径。
GURL PrepareFilePreview(content::WebContents& contents,
                        const base::FilePath& path,
                        const std::string& display_name);

// 仅向同一标签中已提交的准确查看页交付一次。调用方负责核对调用框架。
std::optional<FilePreviewSource> TakeFilePreview(
    content::WebContents& contents);

}  // namespace aegis
#endif  // CHROME_BROWSER_AEGIS_FILE_PREVIEW_H_
