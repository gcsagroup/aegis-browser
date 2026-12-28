// Copyright 2026 GCSA

#include "chrome/browser/aegis/aegis_torrent_client.h"

#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/supports_user_data.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/service_process_host.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/page_transition_types.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#if BUILDFLAG(IS_WIN)
#include "base/command_line.h"
#include "base/task/thread_pool.h"
#include "base/unguessable_token.h"
#include "chrome/browser/aegis/aegis_torrent_destination_win.h"
#include "content/public/common/content_switches.h"
#include "sandbox/policy/features.h"
#include "sandbox/policy/switches.h"
#else
#include "sandbox/mac/seatbelt_extension.h"
#endif

namespace aegis {

namespace {
constexpr char kPreviewPage[] = "chrome://downloads/#magnet";
constexpr char kPreviewKey[] = "aegis-magnet-preview";

struct PendingMagnet final : base::SupportsUserData::Data {
  PendingMagnet(int64_t id, std::string value)
      : navigation_id(id), magnet(std::move(value)) {}
  const int64_t navigation_id;
  std::string magnet;
};
}  // namespace

void OpenMagnetPreview(content::WeakDocumentPtr source,
                       base::WeakPtr<content::WebContents> target,
                       std::string magnet) {
  auto* frame = source.AsRenderFrameHostIfValid();
  if (!frame || !frame->IsActive() || !frame->IsInPrimaryMainFrame() ||
      !target || target->GetBrowserContext() != frame->GetBrowserContext()) {
    return;
  }
  auto* opener = content::WebContents::FromRenderFrameHost(frame);
  // 新窗口链接已经分配了空标签。只替换这一次初始导航，不覆盖命名窗口的已有网页。
  bool reuse = target.get() != opener && target->GetController().IsInitialNavigation();
  if (reuse) {
    auto* pending = target->GetController().GetPendingEntry();
    if (pending && pending->GetURL() != GURL(magnet)) {
      return;
    }
  }
  using Disposition = ui::mojom::WindowOpenDisposition;
  auto params = content::OpenURLParams::CreateBrowserInitiated(
      GURL(kPreviewPage),
      reuse ? Disposition::kCurrentTab : Disposition::kNewForegroundTab,
      ui::PAGE_TRANSITION_LINK);
  params.should_replace_current_entry = reuse;
  params.user_gesture = true;
  (reuse ? target.get() : opener)->OpenURL(
      params, base::BindOnce(&AttachMagnetPreview, std::move(magnet)));
}

void AttachMagnetPreview(std::string magnet, content::NavigationHandle& handle) {
  if (handle.IsRendererInitiated() || !handle.IsInPrimaryMainFrame() ||
      handle.GetURL() != GURL(kPreviewPage) ||
      !magnet.starts_with("magnet:") || magnet.size() > kMaxMagnetPreviewBytes) {
    return;
  }
  handle.GetWebContents()->SetUserData(
      kPreviewKey, std::make_unique<PendingMagnet>(handle.GetNavigationId(),
                                                   std::move(magnet)));
}

std::string TakeMagnetPreview(content::WebContents& contents) {
  auto data = contents.TakeUserData(kPreviewKey);
  auto* pending = static_cast<PendingMagnet*>(data.get());
  // 同一个标签里的刷新、后退或另一次导航不能领取之前的链接。
  if (!pending || contents.GetLastCommittedURL() != GURL(kPreviewPage) ||
      contents.GetPrimaryMainFrame()->GetNavigationId() != pending->navigation_id) {
    return {};
  }
  return std::move(pending->magnet);
}

TorrentTaskRegistry::TorrentTaskRegistry() = default;
TorrentTaskRegistry::~TorrentTaskRegistry() = default;

bool TorrentTaskRegistry::BeginStart(const std::string& owner_id) {
  if (owner_id.empty()) {
    return false;
  }
  OwnerState& owner = owners_[owner_id];
  if (!owner.accepting || owner.pending_starts != 0 || !owner.task_id.empty()) {
    return false;
  }
  ++owner.pending_starts;
  return true;
}

bool TorrentTaskRegistry::CanDeliverStart(const std::string& owner_id) const {
  auto owner = owners_.find(owner_id);
  return owner != owners_.end() && owner->second.accepting &&
         owner->second.pending_starts == 1;
}

TorrentTaskRegistry::StartDisposition TorrentTaskRegistry::CompleteStart(
    const std::string& owner_id,
    bool ok,
    const std::string& task_id) {
  auto owner = owners_.find(owner_id);
  if (owner == owners_.end() || owner->second.pending_starts == 0) {
    return StartDisposition::kCancel;
  }
  --owner->second.pending_starts;
  if (!owner->second.accepting) {
    if (owner->second.pending_starts == 0) {
      owners_.erase(owner);
    }
    return StartDisposition::kCancel;
  }
  if (ok && !task_id.empty()) {
    owner->second.task_id = task_id;
  }
  return StartDisposition::kDeliver;
}

std::vector<std::string> TorrentTaskRegistry::RevokeOwner(
    const std::string& owner_id) {
  if (owner_id.empty()) {
    return {};
  }
  auto owner = owners_.find(owner_id);
  if (owner == owners_.end()) {
    return {};
  }
  owner->second.accepting = false;
  std::vector<std::string> tasks;
  if (!owner->second.task_id.empty()) {
    tasks.push_back(std::move(owner->second.task_id));
  }
  if (owner->second.pending_starts == 0) {
    owners_.erase(owner);
  }
  return tasks;
}

bool TorrentTaskRegistry::OwnsTask(const std::string& owner_id,
                                   const std::string& task_id) const {
  auto owner = owners_.find(owner_id);
  return owner != owners_.end() && owner->second.accepting &&
         owner->second.task_id == task_id;
}

std::string TorrentTaskRegistry::CurrentTaskId(
    const std::string& owner_id) const {
  auto owner = owners_.find(owner_id);
  return owner != owners_.end() && owner->second.accepting
             ? owner->second.task_id
             : std::string();
}

void TorrentTaskRegistry::ForgetTask(const std::string& owner_id,
                                     const std::string& task_id) {
  auto owner = owners_.find(owner_id);
  if (owner != owners_.end() && owner->second.task_id == task_id) {
    owner->second.task_id.clear();
  }
}

AegisTorrentClient* AegisTorrentClient::GetInstance() {
  static base::NoDestructor<AegisTorrentClient> instance;
  return instance.get();
}

#if BUILDFLAG(IS_WIN)
struct AegisTorrentClient::Transfer {
  std::unique_ptr<TorrentDestinationWin> directory;
  mojo::Remote<mojom::AegisTorrentService> remote;
};

namespace {

mojo::Remote<mojom::AegisTorrentService> LaunchWindowsTorrentService(
    const std::string& id) {
  return content::ServiceProcessHost::Launch<mojom::AegisTorrentService>(
      content::ServiceProcessHost::Options()
          .WithDisplayName("Aegis Torrent Service")
          .WithExtraCommandLineSwitchKeyValues(
              {{"aegis-torrent-directory-id", id}})
          .Pass());
}

}  // namespace
#endif

bool AegisTorrentClient::IsSupported() {
#if BUILDFLAG(IS_WIN)
  const auto* command = base::CommandLine::ForCurrentProcess();
  return !command->HasSwitch(sandbox::policy::switches::kNoSandbox) &&
         !command->HasSwitch(switches::kSingleProcess) &&
         sandbox::policy::features::IsNetworkSandboxSupported();
#else
  return true;
#endif
}

AegisTorrentClient::AegisTorrentClient() = default;
AegisTorrentClient::~AegisTorrentClient() = default;

mojom::AegisTorrentService* AegisTorrentClient::GetRemote() {
  if (!remote_.is_bound()) {
#if BUILDFLAG(IS_WIN)
    // 预览服务使用独立能力，不分配任何磁盘目录。
    remote_ = LaunchWindowsTorrentService(
        base::UnguessableToken::Create().ToString());
#else
    remote_ = content::ServiceProcessHost::Launch<mojom::AegisTorrentService>(
        content::ServiceProcessHost::Options()
            .WithDisplayName("Aegis Torrent Service")
            .Pass());
#endif
    remote_.reset_on_disconnect();
  }
  return remote_.get();
}

mojom::AegisTorrentService* AegisTorrentClient::TaskRemote(
    const std::string& owner_id) {
#if BUILDFLAG(IS_WIN)
  auto it = transfers_.find(owner_id);
  CHECK(it != transfers_.end());
  return it->second->remote.get();
#else
  return GetRemote();
#endif
}

void AegisTorrentClient::ValidateTorrent(
    std::vector<uint8_t> torrent_data,
    mojom::AegisTorrentService::ValidateTorrentCallback callback) {
  if (!IsSupported()) {
    auto preview = mojom::TorrentPreview::New();
    preview->error = "torrent sandbox unavailable";
    std::move(callback).Run(std::move(preview));
    return;
  }
  // 沙箱服务启动失败或断开时，让界面区分服务不可用和文件格式错误。
  GetRemote()->ValidateTorrent(
      std::move(torrent_data),
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
          std::move(callback), mojom::TorrentPreviewPtr()));
}

void AegisTorrentClient::ValidateMagnet(
    std::string magnet_uri,
    mojom::AegisTorrentService::ValidateMagnetCallback callback) {
  if (!IsSupported()) {
    auto preview = mojom::TorrentPreview::New();
    preview->error = "torrent sandbox unavailable";
    std::move(callback).Run(std::move(preview));
    return;
  }
  GetRemote()->ValidateMagnet(
      std::move(magnet_uri),
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
          std::move(callback), mojom::TorrentPreviewPtr()));
}

void AegisTorrentClient::StartTorrent(
    const std::string& owner_id,
    std::vector<uint8_t> torrent_data,
    std::string magnet_uri,
    const base::FilePath& destination,
    std::vector<uint32_t> selected_files,
    mojom::TorrentOptionsPtr options,
    mojom::AegisTorrentService::StartTorrentCallback callback) {
  if (!task_registry_.BeginStart(owner_id)) {
    std::move(callback).Run(false, "torrent profile is no longer active", "");
    return;
  }
#if BUILDFLAG(IS_WIN)
  if (!IsSupported()) {
    task_registry_.CompleteStart(owner_id, false, {});
    std::move(callback).Run(false, "torrent sandbox unavailable", "");
    return;
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&TorrentDestinationWin::Create, destination),
      base::BindOnce(&AegisTorrentClient::OnDestinationReady,
                     base::Unretained(this), owner_id, std::move(torrent_data),
                     std::move(magnet_uri), std::move(selected_files),
                     std::move(options), std::move(callback)));
}

void AegisTorrentClient::OnDestinationReady(
    std::string owner_id,
    std::vector<uint8_t> torrent_data,
    std::string magnet_uri,
    std::vector<uint32_t> selected_files,
    mojom::TorrentOptionsPtr options,
    mojom::AegisTorrentService::StartTorrentCallback callback,
    std::unique_ptr<TorrentDestinationWin> directory) {
  // 磁盘操作期间可能已关闭原资料或撤销权限，不能继续启动网络请求。
  if (!directory || !task_registry_.CanDeliverStart(owner_id) ||
      !IsSupported()) {
    task_registry_.CompleteStart(owner_id, false, {});
    std::move(callback).Run(false, "download directory permission denied", "");
    return;
  }
  auto transfer = std::make_unique<Transfer>();
  transfer->remote = LaunchWindowsTorrentService(directory->id());
  const base::FilePath destination = directory->path();
  transfer->directory = std::move(directory);
  transfers_.emplace(owner_id, std::move(transfer));
#else
  std::unique_ptr<sandbox::SeatbeltExtensionToken> token =
      sandbox::SeatbeltExtension::Issue(
          sandbox::SeatbeltExtension::FILE_READ_WRITE, destination.value());
  if (!token) {
    task_registry_.CompleteStart(owner_id, false, std::string());
    std::move(callback).Run(false, "download directory permission denied", "");
    return;
  }
#endif
  auto tracked_callback =
      base::BindOnce(&AegisTorrentClient::OnTorrentStarted,
                     base::Unretained(this), owner_id, std::move(callback));
  TaskRemote(owner_id)->StartTorrent(
      std::move(torrent_data), std::move(magnet_uri), destination,
      std::move(selected_files), std::move(options),
#if BUILDFLAG(IS_MAC)
      std::move(*token),
#endif
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
          std::move(tracked_callback), false, "torrent service disconnected",
          ""));
}

void AegisTorrentClient::OnTorrentStarted(
    std::string owner_id,
    mojom::AegisTorrentService::StartTorrentCallback callback,
    bool ok,
    const std::string& error,
    const std::string& task_id) {
  const TorrentTaskRegistry::StartDisposition disposition =
      task_registry_.CompleteStart(owner_id, ok, task_id);
#if BUILDFLAG(IS_WIN)
  if (disposition == TorrentTaskRegistry::StartDisposition::kCancel || !ok ||
      task_id.empty()) {
    transfers_.erase(owner_id);
  }
#endif
  if (disposition == TorrentTaskRegistry::StartDisposition::kCancel) {
#if BUILDFLAG(IS_MAC)
    if (ok && !task_id.empty() && remote_.is_bound()) {
      remote_->Cancel(task_id, false, base::BindOnce([](bool) {}));
    }
#endif
    std::move(callback).Run(false, "torrent profile closed before start", "");
    return;
  }
  std::move(callback).Run(ok, error, task_id);
}

void AegisTorrentClient::GetStatus(
    const std::string& owner_id,
    std::string task_id,
    mojom::AegisTorrentService::GetStatusCallback callback) {
  if (!task_registry_.OwnsTask(owner_id, task_id)) {
    auto status = mojom::TorrentStatus::New();
    status->error = "torrent task is not available in this profile";
    std::move(callback).Run(std::move(status));
    return;
  }
  auto tracked_callback = base::BindOnce(&AegisTorrentClient::OnTorrentStatus,
                                         base::Unretained(this), owner_id,
                                         task_id, std::move(callback));
  TaskRemote(owner_id)->GetStatus(
      std::move(task_id),
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(tracked_callback),
                                                  mojom::TorrentStatus::New()));
}

void AegisTorrentClient::OnTorrentStatus(
    std::string owner_id,
    std::string task_id,
    mojom::AegisTorrentService::GetStatusCallback callback,
    mojom::TorrentStatusPtr status) {
  if (status && task_registry_.OwnsTask(owner_id, task_id) &&
      (!status->found || status->finished)) {
    task_registry_.ForgetTask(owner_id, task_id);
#if BUILDFLAG(IS_WIN)
    // 单独的任务进程随管道关闭，不复用签发给旧任务的目录权限。
    transfers_.erase(owner_id);
#else
    if (status->found && status->finished && remote_.is_bound()) {
      // Completion is terminal: stop the paused seed and release the utility
      // task without deleting the user's completed files. Mojo ordering keeps
      // this cleanup ahead of a subsequent StartTorrent on the same Remote.
      remote_->Cancel(task_id, false, base::BindOnce([](bool) {}));
    }
#endif
  }
  std::move(callback).Run(std::move(status));
}

void AegisTorrentClient::Pause(
    const std::string& owner_id,
    std::string task_id,
    mojom::AegisTorrentService::PauseCallback callback) {
  if (!task_registry_.OwnsTask(owner_id, task_id)) {
    std::move(callback).Run(false);
    return;
  }
  TaskRemote(owner_id)->Pause(
      std::move(task_id),
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(callback), false));
}

void AegisTorrentClient::Resume(
    const std::string& owner_id,
    std::string task_id,
    mojom::AegisTorrentService::ResumeCallback callback) {
  if (!task_registry_.OwnsTask(owner_id, task_id)) {
    std::move(callback).Run(false);
    return;
  }
  TaskRemote(owner_id)->Resume(
      std::move(task_id),
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(callback), false));
}

void AegisTorrentClient::Cancel(
    const std::string& owner_id,
    std::string task_id,
    bool delete_files,
    mojom::AegisTorrentService::CancelCallback callback) {
  if (!task_registry_.OwnsTask(owner_id, task_id)) {
    std::move(callback).Run(false);
    return;
  }
  auto tracked_callback = base::BindOnce(
      &AegisTorrentClient::OnTorrentCancelled, base::Unretained(this), owner_id,
      task_id, std::move(callback));
  TaskRemote(owner_id)->Cancel(std::move(task_id), delete_files,
                      mojo::WrapCallbackWithDefaultInvokeIfNotRun(
                          std::move(tracked_callback), false));
}

void AegisTorrentClient::OnTorrentCancelled(
    std::string owner_id,
    std::string task_id,
    mojom::AegisTorrentService::CancelCallback callback,
    bool ok) {
  if (ok && task_registry_.OwnsTask(owner_id, task_id)) {
    task_registry_.ForgetTask(owner_id, task_id);
#if BUILDFLAG(IS_WIN)
    transfers_.erase(owner_id);
#endif
  }
  std::move(callback).Run(ok);
}

void AegisTorrentClient::RevokeOwnerTasks(const std::string& owner_id) {
  const std::vector<std::string> tasks = task_registry_.RevokeOwner(owner_id);
#if BUILDFLAG(IS_WIN)
  if (!tasks.empty()) {
    transfers_.erase(owner_id);
  }
#else
  if (!remote_.is_bound()) {
    return;
  }
  for (const std::string& task_id : tasks) {
    remote_->Cancel(task_id, false, base::BindOnce([](bool) {}));
  }
#endif
}

std::string AegisTorrentClient::CurrentTaskId(
    const std::string& owner_id) const {
  return task_registry_.CurrentTaskId(owner_id);
}

}  // namespace aegis
