// Copyright 2026 GCSA
#include "chrome/browser/aegis/file_preview_navigation_throttle.h"

#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/aegis/aegis_profile_support.h"
#include "chrome/browser/aegis/file_preview.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/web_contents.h"
#include "net/base/filename_util.h"
#include "net/base/net_errors.h"
#include "ui/base/page_transition_types.h"

namespace aegis {
namespace {

class FilePreviewThrottle final : public content::NavigationThrottle {
 public:
  FilePreviewThrottle(content::NavigationThrottleRegistry& registry,
                      base::FilePath path)
      : NavigationThrottle(registry), path_(std::move(path)) {}

  const char* GetNameForLogging() override { return "AegisFilePreview"; }

  ThrottleCheckResult WillProcessResponse() override {
    // 等真实文件请求通过 Chromium 的访问控制。网页提供的 file: 字符串
    // 不能自行创建读文件授权，子框架和重定向也不能借用这条路径。
    // 正常的 Office 文件会被 Chromium 分为下载：此时网络请求已成功，
    // 仅因响应不交给原页面渲染，NavigationRequest 才会报告 ERR_ABORTED。
    const auto error = navigation_handle()->GetNetErrorCode();
    const bool download_response =
        error == net::ERR_ABORTED && navigation_handle()->IsDownload();
    if ((error != net::OK && !download_response) ||
        navigation_handle()->GetRedirectChain().size() != 1) {
      return PROCEED;
    }
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&FilePreviewThrottle::OpenViewer, weak_.GetWeakPtr()));
    return DEFER;
  }

 private:
  void OpenViewer() {
    auto* contents = navigation_handle()->GetWebContents();
    const auto viewer =
        PrepareFilePreview(*contents, path_, path_.BaseName().AsUTF8Unsafe());
    if (!viewer.is_valid()) {
      Resume();
      return;
    }
    // 新导航会销毁当前暂停的导航和本对象。
    content::NavigationController::LoadURLParams params(viewer);
    params.transition_type = ui::PAGE_TRANSITION_AUTO_TOPLEVEL;
    contents->GetController().LoadURLWithParams(params);
  }

  const base::FilePath path_;
  base::WeakPtrFactory<FilePreviewThrottle> weak_{this};
};

}  // namespace

void MaybeAddFilePreviewThrottle(
    content::NavigationThrottleRegistry& registry) {
  auto& handle = registry.GetNavigationHandle();
  const GURL& url = handle.GetURL();
  if (!handle.IsInPrimaryMainFrame() || !url.SchemeIsFile() ||
      (!url.host().empty() && url.host() != "localhost") ||
      (handle.IsRendererInitiated() && !handle.HasUserGesture()) ||
      !IsAegisProfileSupported(Profile::FromBrowserContext(
          handle.GetWebContents()->GetBrowserContext()))) {
    return;
  }
  base::FilePath path;
  if (net::FileURLToFilePath(url, &path) && path.IsAbsolute() &&
      !path.IsNetwork() && !path.ReferencesParent() &&
      IsPreviewFileName(path)) {
    registry.AddThrottle(
        std::make_unique<FilePreviewThrottle>(registry, std::move(path)));
  }
}

}  // namespace aegis
