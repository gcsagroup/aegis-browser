// Copyright 2026 GCSA
#include "chrome/browser/aegis/file_preview.h"

#include <memory>
#include <utility>

#include "base/strings/string_util.h"
#include "base/supports_user_data.h"
#include "base/time/time.h"
#include "base/unguessable_token.h"
#include "build/build_config.h"
#include "content/public/browser/web_contents.h"

namespace aegis {
namespace {

const char kPendingFileKey = 0;

struct PendingFile final : base::SupportsUserData::Data {
  FilePreviewSource source;
  GURL viewer;
  base::TimeTicks expires;
};

}  // namespace

bool IsPreviewFileName(const base::FilePath& name) {
  const auto extension = base::ToLowerASCII(name.FinalExtension());
#if BUILDFLAG(IS_ANDROID)
  // 桌面仍使用原有 Markdown 阅读器。Android 系统授权由共享查看页接收。
  if (extension == FILE_PATH_LITERAL(".md") ||
      extension == FILE_PATH_LITERAL(".markdown")) {
    return true;
  }
#endif
  // 旧版 Word 和演示文稿到达查看页后，用户可改用系统应用。
  return extension == FILE_PATH_LITERAL(".ppt") ||
         extension == FILE_PATH_LITERAL(".pptx") ||
         extension == FILE_PATH_LITERAL(".doc") ||
         extension == FILE_PATH_LITERAL(".txt") ||
         extension == FILE_PATH_LITERAL(".log") ||
         extension == FILE_PATH_LITERAL(".json") ||
         extension == FILE_PATH_LITERAL(".csv") ||
         extension == FILE_PATH_LITERAL(".docx") ||
         extension == FILE_PATH_LITERAL(".xlsx") ||
         extension == FILE_PATH_LITERAL(".xls");
}

GURL PrepareFilePreview(content::WebContents& contents,
                        const base::FilePath& path,
                        const std::string& display_name) {
  bool local =
      path.IsAbsolute() && !path.IsNetwork() && !path.ReferencesParent();
#if BUILDFLAG(IS_ANDROID)
  local = local || path.IsContentUri();
#endif
  if (!local) {
    return GURL();
  }
  const auto name = base::FilePath::FromUTF8Unsafe(display_name);
  if (path.empty() || display_name.empty() ||
      !base::IsStringUTF8(display_name) || name != name.BaseName() ||
      display_name.find_first_of("/\\") != std::string::npos ||
      !IsPreviewFileName(name)) {
    return GURL();
  }
  auto pending = std::make_unique<PendingFile>();
  pending->source = {path, display_name};
  const GURL viewer(std::string(kFilePreviewPage) + "#" +
                    base::UnguessableToken::Create().ToString());
  pending->viewer = viewer;
  pending->expires = base::TimeTicks::Now() + base::Minutes(1);
  contents.SetUserData(&kPendingFileKey, std::move(pending));
  return viewer;
}

std::optional<FilePreviewSource> TakeFilePreview(
    content::WebContents& contents) {
  auto* pending =
      static_cast<PendingFile*>(contents.GetUserData(&kPendingFileKey));
  if (!pending || contents.GetLastCommittedURL() != pending->viewer) {
    return std::nullopt;
  }
  std::optional<FilePreviewSource> result;
  if (base::TimeTicks::Now() < pending->expires) {
    result = std::move(pending->source);
  }
  contents.RemoveUserData(&kPendingFileKey);
  return result;
}

}  // namespace aegis
