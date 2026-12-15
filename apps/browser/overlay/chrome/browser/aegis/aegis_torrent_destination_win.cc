// Copyright 2026 GCSA

#include "chrome/browser/aegis/aegis_torrent_destination_win.h"

#include <windows.h>

#include <utility>

#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/unguessable_token.h"
#include "base/win/security_descriptor.h"
#include "base/win/sid.h"

namespace aegis {
namespace {

bool UpdatePermission(HANDLE directory, const std::string& id, bool grant) {
  using base::win::SecurityAccessMode;
  using base::win::SecurityObjectType;
  auto descriptor = base::win::SecurityDescriptor::FromHandle(
      directory, SecurityObjectType::kFile, DACL_SECURITY_INFORMATION);
  const auto sid = base::win::Sid::FromNamedCapability(
      L"lpacAegisTorrent" + base::ASCIIToWide(id));
  return descriptor &&
         descriptor->SetDaclEntry(
             sid,
             grant ? SecurityAccessMode::kGrant : SecurityAccessMode::kRevoke,
             grant ? FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE : 0,
             grant ? CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE : 0) &&
         descriptor->WriteToHandle(directory, SecurityObjectType::kFile,
                                   DACL_SECURITY_INFORMATION);
}

}  // namespace

std::unique_ptr<TorrentDestinationWin> TorrentDestinationWin::Create(
    const base::FilePath& parent) {
  if (!parent.IsAbsolute() || parent.ReferencesParent() ||
      parent.IsNetwork() || parent.value().size() < 3 ||
      parent.value()[1] != L':' ||
      ::GetDriveTypeW(parent.value().substr(0, 3).c_str()) != DRIVE_FIXED) {
    return nullptr;
  }
  // 拒绝联接点及重定向目录，不向其他卷或网络共享写入。
  for (base::FilePath current = parent;; current = current.DirName()) {
    DWORD attrs = ::GetFileAttributesW(current.value().c_str());
    if (attrs == INVALID_FILE_ATTRIBUTES || !(attrs & FILE_ATTRIBUTE_DIRECTORY) ||
        (attrs & FILE_ATTRIBUTE_REPARSE_POINT)) {
      return nullptr;
    }
    if (current == current.DirName()) {
      break;
    }
  }

  base::FilePath path;
  if (!base::CreateTemporaryDirInDir(parent, L"Aegis BT ", &path)) {
    return nullptr;
  }
  base::win::ScopedHandle handle(::CreateFileW(
      path.value().c_str(), READ_CONTROL | WRITE_DAC | FILE_READ_ATTRIBUTES,
      FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING,
      FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
  const std::string id = base::UnguessableToken::Create().ToString();
  BY_HANDLE_FILE_INFORMATION info{};
  if (!handle.is_valid() ||
      !::GetFileInformationByHandle(handle.get(), &info) ||
      !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
      (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
      !UpdatePermission(handle.get(), id, true)) {
    handle.Close();
    // 只清理本次创建的空目录。
    ::RemoveDirectoryW(path.value().c_str());
    return nullptr;
  }
  return std::unique_ptr<TorrentDestinationWin>(
      new TorrentDestinationWin(std::move(path), id, std::move(handle)));
}

TorrentDestinationWin::TorrentDestinationWin(base::FilePath path,
                                             std::string id,
                                             base::win::ScopedHandle directory)
    : path_(std::move(path)),
      id_(std::move(id)),
      directory_(std::move(directory)) {}

TorrentDestinationWin::~TorrentDestinationWin() {
  // 不按路径重新打开，也不删除用户已收到的字节。关闭任务的沙箱进程后，
  // 即使此时系统正退出，本次随机能力也不会再分配给后续进程。
  base::ThreadPool::PostTask(
      FROM_HERE, {base::MayBlock(), base::TaskShutdownBehavior::CONTINUE_ON_SHUTDOWN},
      base::BindOnce(
          [](base::win::ScopedHandle handle, const std::string& id) {
            UpdatePermission(handle.get(), id, false);
          },
          std::move(directory_), id_));
}

}  // namespace aegis
