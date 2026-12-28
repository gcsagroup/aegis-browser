// Copyright 2026 GCSA

#include "chrome/browser/aegis/aegis_torrent_destination_win.h"

#include <windows.h>

#include "base/files/file_util.h"
#include "base/files/scoped_temp_dir.h"
#include "base/strings/utf_string_conversions.h"
#include "base/test/task_environment.h"
#include "base/win/security_util.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace aegis {
namespace {

TEST(TorrentDestinationWinTest, OnlyGrantsTheNewTaskDirectory) {
  base::test::TaskEnvironment environment;
  base::ScopedTempDir downloads;
  ASSERT_TRUE(downloads.CreateUniqueTempDir());
  auto first = TorrentDestinationWin::Create(downloads.GetPath());
  auto second = TorrentDestinationWin::Create(downloads.GetPath());
  ASSERT_TRUE(first);
  ASSERT_TRUE(second);
  EXPECT_NE(first->id(), second->id());
  EXPECT_NE(first->path(), second->path());
  const auto sid = base::win::Sid::FromNamedCapabilityVector(
      {L"lpacAegisTorrent" + base::ASCIIToWide(first->id())});
  const auto path = first->path();
  const auto data = path.AppendASCII("single.bin");
  ASSERT_TRUE(base::WriteFile(data, "payload"));
  EXPECT_TRUE(base::win::HasAccessToPath(
      path, sid, FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE,
      CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE));
  EXPECT_TRUE(base::win::HasAccessToPath(data, sid, FILE_WRITE_DATA, 0));
  EXPECT_FALSE(base::win::HasAccessToPath(data, sid, FILE_EXECUTE, 0));
  EXPECT_FALSE(base::win::HasAccessToPath(downloads.GetPath(), sid,
                                         FILE_WRITE_DATA, 0));
  EXPECT_FALSE(base::win::HasAccessToPath(second->path(), sid,
                                         FILE_WRITE_DATA, 0));
  first.reset();
  second.reset();
  environment.RunUntilIdle();
  EXPECT_TRUE(base::PathExists(data));
  EXPECT_FALSE(base::win::HasAccessToPath(path, sid, FILE_WRITE_DATA, 0));
}

TEST(TorrentDestinationWinTest, RejectsRelativePathsAndShares) {
  EXPECT_FALSE(TorrentDestinationWin::Create(base::FilePath(L"relative")));
  EXPECT_FALSE(TorrentDestinationWin::Create(
      base::FilePath(LR"(C:\Downloads\..\System)")));
  EXPECT_FALSE(TorrentDestinationWin::Create(
      base::FilePath(LR"(\\server\share\downloads)")));
}

}  // namespace
}  // namespace aegis
