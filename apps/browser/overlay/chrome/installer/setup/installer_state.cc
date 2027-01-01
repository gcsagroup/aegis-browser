// Copyright 2012 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// 按安装作用域维护 setup 状态，进度发布失败不影响文件事务。
#include "chrome/installer/setup/installer_state.h"

#include <stddef.h>

#include <algorithm>
#include <string>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/logging.h"
#include "base/win/registry.h"
#include "chrome/install_static/aegis_update.h"
#include "chrome/install_static/install_util.h"
#include "chrome/installer/setup/setup_util.h"
#include "chrome/installer/util/google_update_constants.h"
#include "chrome/installer/util/google_update_settings.h"
#include "chrome/installer/util/helper.h"
#include "chrome/installer/util/initial_preferences.h"
#include "chrome/installer/util/initial_preferences_constants.h"
#include "chrome/installer/util/install_util.h"
#include "chrome/installer/util/installation_state.h"
#include "chrome/installer/util/work_item.h"
#include "chrome/installer/util/work_item_list.h"

namespace installer {

namespace {

// Returns the boolean value of the distribution preference in |prefs| named
// |pref_name|, or |default_value| if not set.
bool GetMasterPreference(const InitialPreferences& prefs,
                         const char* pref_name,
                         bool default_value) {
  bool value;
  return prefs.GetBool(pref_name, &value) ? value : default_value;
}

}  // namespace

InstallerState::InstallerState()
    : operation_(UNINITIALIZED),
      level_(UNKNOWN_LEVEL),
      root_key_(nullptr),
      msi_(false),
      verbose_logging_(false) {}

InstallerState::InstallerState(Level level)
    : operation_(UNINITIALIZED),
      level_(UNKNOWN_LEVEL),
      root_key_(nullptr),
      msi_(false),
      verbose_logging_(false) {
  // Use set_level() so that root_key_ is updated properly.
  set_level(level);
}

InstallerState::~InstallerState() = default;

void InstallerState::Initialize(const base::CommandLine& command_line,
                                const InitialPreferences& prefs,
                                const InstallationState& machine_state) {
  Clear();
  if (command_line.HasSwitch("aegis-interactive-install") &&
      !command_line.HasSwitch(switches::kUninstall)) {
    progress_channel_.Open(
        command_line.GetSwitchValueNative(aegis_installer::kProgressSwitch)
            .c_str());
  }

  set_level(GetMasterPreference(prefs, initial_preferences::kSystemLevel, false)
                ? SYSTEM_LEVEL
                : USER_LEVEL);

  verbose_logging_ =
      GetMasterPreference(prefs, initial_preferences::kVerboseLogging, false);

  msi_ = GetMasterPreference(prefs, initial_preferences::kMsi, false);
  if (!msi_) {
    const ProductState* product_state =
        machine_state.GetProductState(system_install());
    if (product_state != nullptr) {
      msi_ = product_state->is_msi();
    }
  }

  const bool is_uninstall = command_line.HasSwitch(switches::kUninstall);

  target_path_ = GetChromeInstallPathWithPrefs(system_install(), prefs);

  state_key_ = install_static::GetClientStateKeyPath();

  // 未启用 Google Update 的构建中，state_key_ 指向产品自己的兼容键。
  // 只在原生静默升级时打开 Updater 已有的同作用域 ClientState，不创建
  // 注册项，不向另一个安装范围回退。旧安装器缺少进度时页面只显示阶段。
  if (!is_uninstall && command_line.HasSwitch("aegis-update") &&
      command_line.HasSwitch("silent") &&
      !command_line.HasSwitch("aegis-interactive-install")) {
    const LONG result = updater_progress_key_.Open(
        root_key_, aegis::kBrowserUpdateStateKey, KEY_SET_VALUE | KEY_WOW64_32KEY);
    if (result != ERROR_SUCCESS) {
      VLOG(1) << "Aegis installer progress unavailable: " << result;
    }
  }

  VLOG(1) << (is_uninstall ? "Uninstall Chrome" : "Install Chrome");

  operation_ = is_uninstall ? UNINSTALL : SINGLE_INSTALL_OR_UPDATE;

  // Parse --critical-update-version=W.X.Y.Z
  std::string critical_version_value(
      command_line.GetSwitchValueASCII(switches::kCriticalUpdateVersion));
  critical_update_version_ = base::Version(critical_version_value);
}

void InstallerState::set_level(Level level) {
  level_ = level;
  switch (level) {
    case UNKNOWN_LEVEL:
      root_key_ = nullptr;
      return;
    case USER_LEVEL:
      root_key_ = HKEY_CURRENT_USER;
      return;
    case SYSTEM_LEVEL:
      root_key_ = HKEY_LOCAL_MACHINE;
      return;
  }
  NOTREACHED() << level;
}

bool InstallerState::system_install() const {
  DCHECK(level_ == USER_LEVEL || level_ == SYSTEM_LEVEL);
  return level_ == SYSTEM_LEVEL;
}

base::Version InstallerState::GetCurrentVersion(
    const InstallationState& machine_state) const {
  base::Version current_version;
  const ProductState* product_state =
      machine_state.GetProductState(level_ == SYSTEM_LEVEL);

  if (product_state) {
    // Be aware that there might be a pending "new_chrome.exe" already in the
    // installation path.  If so, we use old_version, which holds the version of
    // "chrome.exe" itself.
    if (base::PathExists(target_path().Append(kChromeNewExe)) &&
        product_state->old_version()) {
      current_version = *(product_state->old_version());
    } else {
      current_version = product_state->version();
    }
  }

  return current_version;
}

base::Version InstallerState::DetermineCriticalVersion(
    const base::Version& current_version,
    const base::Version& new_version) const {
  DCHECK(new_version.IsValid());
  if (critical_update_version_.IsValid() &&
      (!current_version.IsValid() ||
       (current_version.CompareTo(critical_update_version_) < 0)) &&
      new_version.CompareTo(critical_update_version_) >= 0) {
    return critical_update_version_;
  }
  return base::Version();
}

base::FilePath InstallerState::GetInstallerDirectory(
    const base::Version& version) const {
  return target_path().AppendASCII(version.GetString()).Append(kInstallerDir);
}

void InstallerState::Clear() {
  updater_progress_key_.Close();
  last_update_percent_ = -1;
  progress_channel_.Close();
  progress_phase_ = aegis_installer::Phase::kPreparing;
  operation_ = UNINITIALIZED;
  target_path_.clear();
  state_key_.clear();
  critical_update_version_ = base::Version();
  level_ = UNKNOWN_LEVEL;
  root_key_ = nullptr;
  msi_ = false;
  verbose_logging_ = false;
}

void InstallerState::ReportBrowserLaunchFailure() const {
  progress_channel_.Write(aegis_installer::Phase::kManualLaunch, -1);
}

void InstallerState::SetStage(InstallerStage stage) const {
  using aegis_installer::Phase;
  switch (stage) {
    case UNCOMPRESSING:
      progress_phase_ = Phase::kDecompressing;
      break;
    case UNPACKING:
      progress_phase_ = Phase::kUnpacking;
      break;
    case EXECUTING:
      progress_phase_ = Phase::kInstalling;
      break;
    case COPYING_PREFERENCES_FILE:
    case CREATING_SHORTCUTS:
    case REGISTERING_CHROME:
      progress_phase_ = Phase::kConfiguring;
      break;
    case REMOVING_OLD_VERSIONS:
    case FINISHING:
      progress_phase_ = Phase::kFinishing;
      break;
    case ROLLINGBACK:
      progress_phase_ = Phase::kRollingBack;
      break;
    default:
      progress_phase_ = Phase::kPreparing;
      break;
  }
  ReportProgress(-1);
  // 兼容键保留上游算法，不将其等权估算值用作 Aegis 原生进度。
  GoogleUpdateSettings::SetProgress(system_install(), state_key_,
                                    progress_calculator_.Calculate(stage));
}

void InstallerState::ReportProgress(int phase_percent) const {
  progress_channel_.Write(progress_phase_, phase_percent);
  if (!updater_progress_key_.Valid()) {
    return;
  }
  if (progress_phase_ == aegis_installer::Phase::kRollingBack) {
    // 回滚后也会经过 FINISHING，不能再向更新器报告正向进展。
    updater_progress_key_.Close();
    return;
  }

  // 只在整百分比前进时写入，避免每个解压块都访问注册表。
  // 没有分母时仅报告阶段起点，完成与否由退出码和已登记版本决定。
  const auto range = aegis_installer::GetPhaseRange(progress_phase_);
  const int offset =
      (range.end - range.begin) * std::max(phase_percent, 0) / 100;
  const int percent = (range.begin + offset) / 100;
  if (percent <= last_update_percent_) {
    return;
  }
  const LONG result = updater_progress_key_.WriteValue(
      google_update::kRegInstallerProgress, static_cast<DWORD>(percent));
  if (result != ERROR_SUCCESS) {
    VLOG(1) << "Cannot publish Aegis installer progress: " << result;
    updater_progress_key_.Close();
    return;
  }
  last_update_percent_ = percent;
}

void InstallerState::ReportUnpackProgress(uint64_t completed,
                                          uint64_t total) const {
  if (progress_phase_ != aegis_installer::Phase::kDecompressing &&
      progress_phase_ != aegis_installer::Phase::kUnpacking)
    return;
  if (!total || completed > total)
    return;
  int percent =
      static_cast<int>(100.0 * static_cast<double>(completed) / total);
  ReportProgress(std::min(percent, 99));
}

void InstallerState::ReportInstallProgress(size_t completed,
                                           size_t total) const {
  if (progress_phase_ != aegis_installer::Phase::kInstalling || !total ||
      completed > total)
    return;
  int percent =
      static_cast<int>(100.0 * static_cast<double>(completed) / total);
  ReportProgress(std::min(percent, 99));
}

void InstallerState::WriteInstallerResult(
    InstallStatus status,
    int string_resource_id,
    const std::wstring* const launch_cmd) const {
  // Use a no-rollback list since this is a best-effort deal.
  std::unique_ptr<WorkItemList> install_list(WorkItem::CreateWorkItemList());
  install_list->set_log_message("Write Installer Result");
  install_list->set_best_effort(true);
  install_list->set_rollback_enabled(false);
  const bool system_install = this->system_install();
  // Write the value for the product upon which we're operating.
  InstallUtil::AddInstallerResultItems(
      system_install, install_static::GetClientStateKeyPath(), status,
      string_resource_id, launch_cmd, install_list.get());
  install_list->Do();
}

bool InstallerState::RequiresActiveSetup() const {
  return system_install();
}

}  // namespace installer
