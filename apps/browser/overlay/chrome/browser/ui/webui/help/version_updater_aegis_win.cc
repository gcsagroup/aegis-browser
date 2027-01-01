// Windows 关于页只向已注册的同作用域 Aegis Updater 发起更新。
// 安装服务持有后台任务，WebUI 销毁只撤销回调，不能切换为任意文件下载。
#include "chrome/browser/ui/webui/help/version_updater.h"

#include <algorithm>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "chrome/browser/ui/webui/help/aegis_github_update.h"
#include "chrome/grit/generated_resources.h"
#include "chrome/install_static/aegis_update.h"
#include "chrome/install_static/install_util.h"
#include "chrome/updater/service_proxy_factory.h"
#include "chrome/updater/update_service.h"
#include "chrome/updater/updater_scope.h"
#include "ui/base/l10n/l10n_util.h"

namespace {
using Service = updater::UpdateService;
using State = Service::UpdateState::State;

class AegisVersionUpdater final : public VersionUpdater {
 public:
  bool UsesAegisUpdateService() const override { return true; }

  // 重新进入页面时回放完整状态，不能因进度去重而漏掉新监听者的首帧。
  void CheckForUpdate(StatusCallback callback, PromoteCallback) override {
    callback_ = std::move(callback);
    if (busy_) {
      SendStatus();
      return;
    }
    error_ = 0;
    busy_ = true;
    Report(CHECKING);
    ReadInstalledVersion(false);
  }

 private:
  void Report(Status status, int progress = 0, int message_id = 0) {
    // 下载回调按字节触发，安装器每秒轮询。只合并同阶段的相同进度，
    // 检查、失败和完成事件必须立即送达。
    if (status == UPDATING && status_ == status && progress_ == progress &&
        message_id_ == message_id) {
      return;
    }
    status_ = status;
    progress_ = progress;
    message_id_ = message_id;
    SendStatus();
  }

  void SendStatus() {
    // 只向页面传递本地化消息及数字错误码，不展示远端文本或路径。
    std::u16string message;
    if (status_ == FAILED) {
      message = l10n_util::GetStringFUTF16(IDS_UPGRADE_ERROR,
                                           base::NumberToString16(error_));
    } else if (message_id_) {
      message = l10n_util::GetStringUTF16(message_id_);
    }
    callback_.Run(status_, progress_, false, false, {}, 0, message);
  }

  void Finish(Status status) {
    busy_ = false;
    Report(status);
  }

  void ReadInstalledVersion(bool after_install) {
    base::ThreadPool::PostTaskAndReplyWithResult(
        FROM_HERE, {base::MayBlock()},
        base::BindOnce(&aegis::InstalledProductVersion, system_),
        base::BindOnce(&AegisVersionUpdater::OnVersion, weak_.GetWeakPtr(),
                       after_install));
  }

  void OnVersion(bool after_install, base::Version installed) {
    const base::Version running(aegis::kProductVersion);
    if (!installed.IsValid() || installed < running) {
      error_ = ERROR_PRODUCT_UNINSTALLED;
      Finish(FAILED);
      return;
    }
    if (installed > running) {
      Finish(NEARLY_UPDATED);
      return;
    }
    if (after_install) {
      // 同内核修复、文件占用或注册未提交均不宣称升级成功。
      error_ = ERROR_INSTALL_FAILURE;
      Finish(FAILED);
      return;
    }
    service_ = updater::CreateUpdateServiceProxyMojo(
        system_ ? updater::UpdaterScope::kSystem : updater::UpdaterScope::kUser,
        base::Seconds(15));
    service_->Update(
        aegis::kBrowserUpdateId, {}, Service::Priority::kForeground,
        Service::PolicySameVersionUpdate::kNotAllowed, {},
        base::BindRepeating(&AegisVersionUpdater::OnState, weak_.GetWeakPtr()),
        base::BindOnce(&AegisVersionUpdater::OnComplete, weak_.GetWeakPtr()));
  }

  void OnState(const Service::UpdateState& state) {
    last_state_ = state.state;
    // 下载和安装有各自的分母。旧安装包返回 -1 时只显示安装阶段，
    // 不把未知值折算成 90%，也不把下载完成当作安装成功。
    switch (state.state) {
      case State::kDownloading: {
        const int percent = state.total_bytes > 0
            ? static_cast<int>(std::clamp(
                  100.0 * state.downloaded_bytes / state.total_bytes, 0.0, 100.0))
            : 0;
        Report(UPDATING, percent, IDS_COMPONENTS_SVC_STATUS_DNL);
        break;
      }
      case State::kDecompressing:
        Report(UPDATING, 0, IDS_COMPONENTS_SVC_STATUS_DECOMPRESSING);
        break;
      case State::kPatching:
        Report(UPDATING, 0, IDS_COMPONENTS_SVC_STATUS_PATCHING);
        break;
      case State::kInstalling:
        Report(UPDATING, std::clamp<int>(state.install_progress, 0, 99),
               IDS_IWA_INSTALLER_INSTALL_PROGRESS);
        break;
      case State::kUpdateAvailable:
        Report(UPDATING);
        break;
      case State::kUpdateError:
        error_ = state.error_code;
        break;
      default:
        break;
    }
  }

  void OnComplete(Service::Result result) {
    const auto state = std::exchange(last_state_, State::kUnknown);
    if (!error_) {
      error_ = result == Service::Result::kSuccess ? ERROR_INSTALL_FAILURE
                                                   : static_cast<int>(result);
    }
    if (result != Service::Result::kSuccess) {
      Finish(FAILED);
    } else if (state == State::kUpdated) {
      ReadInstalledVersion(true);
    } else {
      Finish(state == State::kNoUpdate ? UPDATED : FAILED);
    }
  }

  const bool system_ = install_static::IsSystemInstall();
  bool busy_ = false;
  int progress_ = 0;
  int message_id_ = 0;
  int error_ = 0;
  Status status_ = CHECKING;
  State last_state_ = State::kUnknown;
  StatusCallback callback_;
  scoped_refptr<Service> service_;
  base::WeakPtrFactory<AegisVersionUpdater> weak_{this};
};
}  // namespace

// 与 Chromium WebUI 的生命周期一致，每次创建仅绑定本浏览器安装范围。
std::unique_ptr<VersionUpdater> VersionUpdater::Create(content::WebContents*) {
  return std::make_unique<AegisVersionUpdater>();
}
