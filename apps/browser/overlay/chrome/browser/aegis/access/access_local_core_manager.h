// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_ACCESS_ACCESS_LOCAL_CORE_MANAGER_H_
#define CHROME_BROWSER_AEGIS_ACCESS_ACCESS_LOCAL_CORE_MANAGER_H_

#include <memory>
#include <optional>
#include <string>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/threading/sequence_bound.h"
#include "base/threading/thread.h"
#include "build/build_config.h"
#if BUILDFLAG(IS_MAC)
#include "base/files/scoped_file.h"
#endif
#include "net/base/auth.h"
#include "chrome/browser/aegis/access/access_core_log_store.h"

namespace aegis::access {
enum class AccessLocalCoreSource { kDevFiles, kPrivateTestBundle };
// Supplied by Browser's private Dev binding or its explicit Alpha build asset.
// Neither a page nor the retry IPC supplies a path, node, URL or credential.
struct AccessLocalCoreInput {
  base::FilePath manifest;
  base::FilePath node_config;
  AccessLocalCoreSource source = AccessLocalCoreSource::kDevFiles;
  scoped_refptr<AccessCoreLogStore> log_store = nullptr;
#if BUILDFLAG(IS_MAC)
  bool (*create_log_pipe_for_testing)(base::ScopedFD*, base::ScopedFD*, bool) = nullptr;
#endif
};
// Resolves paths only. File parsing, pins, process launch and readiness remain
// on the core IO thread. Alpha never takes node paths from command-line flags.
std::optional<AccessLocalCoreInput> ResolveAccessLocalCoreInput();
#if BUILDFLAG(IS_MAC) || BUILDFLAG(IS_WIN)
// Display-only anonymous label. Call on a blocking sequence.
std::string ReadConfiguredAccessNodeId(const AccessLocalCoreInput& input);
#endif

struct AccessLocalCoreReady {
  bool ready = false;
  uint16_t port = 0;
  std::string registration_id;
  std::optional<net::AuthCredentials> local_credentials;
  std::string error;
};

// One independently authenticated child per owning Browser service. File and
// process operations and the TLS canary run on a dedicated IO thread. Ready
// means a certificate-validated HTTPS 204 through the authenticated child, not
// merely a listening socket. NetworkContext publication must still be ACKed.
class AccessLocalCoreManager {
 public:
  explicit AccessLocalCoreManager(AccessLocalCoreInput input);
  // 非空参数仅允许原生账号模块生成的订阅出站；此时不读取外部节点或核心路径。
  AccessLocalCoreManager(AccessLocalCoreInput input, std::string subscription);
  ~AccessLocalCoreManager();
  AccessLocalCoreManager(const AccessLocalCoreManager&) = delete;
  AccessLocalCoreManager& operator=(const AccessLocalCoreManager&) = delete;

  void Prepare(base::OnceCallback<void(AccessLocalCoreReady)> completion);
  // 仅供独立订阅测速实例使用。返回 HTTPS 204 耗时（毫秒），失败为空；
  // 核心和临时配置在回调前释放，不向调用方发布本地端口或认证信息。
  void Measure(base::OnceCallback<void(std::optional<int>)> completion);
  void Verify(base::OnceCallback<void(AccessLocalCoreReady)> completion);
  void Stop(base::OnceClosure completion);
  // Called on the owning Browser sequence before the session-ending rundown
  // wait. Completion runs after child cleanup on core threads, without needing
  // the blocked Browser sequence to pump replies. Pending worker destruction
  // remains covered after its owning service has gone away.
  static void StopAllForSessionEnding(base::OnceClosure completion);
  // Reports an unexpected exit of this manager's prepared child. The private
  // registration ID lets the Browser ignore a late notification after rebind.
  void SetStoppedCallback(base::RepeatingCallback<void(std::string)> callback);

 private:
  class Worker;
  class ShutdownHandle;
  std::unique_ptr<base::Thread> thread_;
  std::shared_ptr<ShutdownHandle> shutdown_;
  base::SequenceBound<Worker> worker_;
};
}  // namespace aegis::access
#endif  // CHROME_BROWSER_AEGIS_ACCESS_ACCESS_LOCAL_CORE_MANAGER_H_
