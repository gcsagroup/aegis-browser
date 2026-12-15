// Copyright 2026 GCSA

#include "chrome/browser/aegis/aegis_torrent_client.h"

#include "base/files/scoped_temp_dir.h"
#include "base/test/test_future.h"
#include "base/threading/thread_restrictions.h"
#include "base/win/access_token.h"
#include "chrome/test/base/in_process_browser_test.h"
#include "content/public/browser/service_process_host.h"
#include "content/public/browser/service_process_info.h"
#include "content/public/test/browser_test.h"

namespace aegis {

namespace {

void ExpectSandboxedProcesses(size_t minimum) {
  size_t count = 0;
  for (const auto& service :
       content::ServiceProcessHost::GetRunningProcessInfo()) {
    if (!service.IsService<mojom::AegisTorrentService>() ||
        !service.GetProcess().IsRunning()) {
      continue;
    }
    const auto token =
        base::win::AccessToken::FromProcess(service.GetProcess().Handle());
    ASSERT_TRUE(token);
    EXPECT_TRUE(token->IsAppContainer());
    ++count;
  }
  EXPECT_GE(count, minimum);
}

}  // namespace

class AegisTorrentWinBrowserTest : public InProcessBrowserTest {};

// 不使用公网、外部 Tracker 或绕过沙箱的测试开关。
IN_PROC_BROWSER_TEST_F(AegisTorrentWinBrowserTest, SandboxedDownloads) {
  base::ScopedAllowBlockingForTesting allow_files;
  base::ScopedTempDir root;
  ASSERT_TRUE(root.CreateUniqueTempDir());
  ASSERT_TRUE(AegisTorrentClient::IsSupported());
  auto* client = AegisTorrentClient::GetInstance();
  const std::string magnet =
      "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";
  const std::string encoded =
      "d4:infod6:lengthi4e4:name8:test.bin12:piece lengthi4e6:pieces20:" +
      std::string(20, 'a') + "ee";
  const std::vector<uint8_t> bytes(encoded.begin(), encoded.end());
  base::test::TestFuture<mojom::TorrentPreviewPtr> preview;
  client->ValidateTorrent(bytes, preview.GetCallback());
  ASSERT_TRUE(preview.Take()->ok);
  client->ValidateMagnet(magnet, preview.GetCallback());
  ASSERT_TRUE(preview.Take()->ok);

  ExpectSandboxedProcesses(1);

  for (bool use_magnet : {false, true}) {
    auto options = mojom::TorrentOptions::New();
    options->enable_dht = false;
    options->enable_pex = false;
    options->download_limit_kib = 64;
    options->upload_limit_kib = 32;
    base::test::TestFuture<bool, std::string, std::string> result;
    client->StartTorrent(
        "regular", use_magnet ? std::vector<uint8_t>() : bytes,
        use_magnet ? magnet : "", root.GetPath(), {}, std::move(options),
        result.GetCallback<bool, const std::string&, const std::string&>());
    auto [success, error, id] = result.Take();
    ASSERT_TRUE(success) << error;
    ASSERT_FALSE(id.empty());
    // 保持预览进程及独立的任务进程，并从浏览器侧核对实际令牌。
    ExpectSandboxedProcesses(2);
    EXPECT_EQ(client->CurrentTaskId("regular"), id);
    base::test::TestFuture<mojom::TorrentStatusPtr> status;
    client->GetStatus("regular", id, status.GetCallback());
    EXPECT_TRUE(status.Take()->found);
    client->GetStatus("private", id, status.GetCallback());
    EXPECT_FALSE(status.Take()->found);

    base::test::TestFuture<bool> result_bool;
    client->Pause("regular", id, result_bool.GetCallback());
    EXPECT_TRUE(result_bool.Take());
    client->Resume("regular", id, result_bool.GetCallback());
    EXPECT_TRUE(result_bool.Take());
    client->Cancel("regular", id, false, result_bool.GetCallback());
    EXPECT_TRUE(result_bool.Take());
    EXPECT_TRUE(client->CurrentTaskId("regular").empty());
  }
}

}  // namespace aegis
