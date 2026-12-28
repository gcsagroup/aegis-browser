// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_NATIVE_CHANNEL_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_NATIVE_CHANNEL_H_

#include <memory>
#include <string>

#include "base/files/file.h"
#include "base/functional/callback.h"
#include "base/process/launch.h"
#include "base/task/sequenced_task_runner.h"
#include "base/threading/sequence_bound.h"
#include "base/time/time.h"
#include "base/values.h"

namespace aegis::assistant {

inline constexpr auto kWorkspaceActionBudget = base::Seconds(15);

// Parent ends are overlapped on Windows. Child ends exist only during Launch;
// all three standard handles must be explicitly inherited by that child alone.
struct AssistantStdioPipes {
  base::File read_file;
  base::File write_file;
  base::File child_stdin;
  base::File child_stdout;
  base::File child_stderr;
};

std::unique_ptr<AssistantStdioPipes> CreateAssistantStdioPipes(
    base::LaunchOptions& options);

// This is only a bounded carrier. It neither owns DSH conversations nor has
// authority to choose a browser window, tab, document, or model terminal state.
// The UI facade binds its FileStream core to BrowserThread::IO. Requests and
// replies cross back to UI explicitly; no pipe I/O runs on the Launch sequence.
class AssistantNativeChannel {
 public:
  using Reply = base::OnceCallback<void(base::DictValue, std::string error)>;
  using RequestHandler = base::RepeatingCallback<void(
      const std::string& id, const std::string& method,
      const base::DictValue& payload, Reply reply)>;
  using CancelHandler = base::RepeatingCallback<void(const std::string&)>;

  AssistantNativeChannel(RequestHandler request_handler,
                         CancelHandler cancel_handler,
                         base::OnceClosure failed);
  ~AssistantNativeChannel();
  void Start(std::unique_ptr<AssistantStdioPipes> pipes);
  void Request(const std::string& method, base::DictValue payload, Reply reply);
  void SendEvent(const std::string& method, base::DictValue payload);
  void Close();

 private:
  class Io;
  const scoped_refptr<base::SequencedTaskRunner> owner_runner_;
  base::SequenceBound<Io> io_;
  bool closed_ = false;
};

}  // namespace aegis::assistant
#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_NATIVE_CHANNEL_H_
