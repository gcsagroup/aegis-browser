// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_AEGIS_AEGIS_TORRENT_DESTINATION_WIN_H_
#define CHROME_BROWSER_AEGIS_AEGIS_TORRENT_DESTINATION_WIN_H_

#include <memory>
#include <string>

#include "base/files/file_path.h"
#include "base/win/scoped_handle.h"

namespace aegis {

// 每个任务使用新建子目录，句柄在传输期间阻止目录被改名或替换。
// 能力只用于一次进程启动，不对用户整个下载目录授权。
class TorrentDestinationWin {
 public:
  static std::unique_ptr<TorrentDestinationWin> Create(
      const base::FilePath& parent);
  TorrentDestinationWin(const TorrentDestinationWin&) = delete;
  TorrentDestinationWin& operator=(const TorrentDestinationWin&) = delete;
  ~TorrentDestinationWin();

  const base::FilePath& path() const { return path_; }
  const std::string& id() const { return id_; }

 private:
  TorrentDestinationWin(base::FilePath path,
                        std::string id,
                        base::win::ScopedHandle directory);

  const base::FilePath path_;
  const std::string id_;
  base::win::ScopedHandle directory_;
};

}  // namespace aegis

#endif  // CHROME_BROWSER_AEGIS_AEGIS_TORRENT_DESTINATION_WIN_H_
