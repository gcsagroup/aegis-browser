// Copyright 2026 GCSA

#ifndef CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_RUNTIME_H_
#define CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_RUNTIME_H_

#include <memory>
#include <cstdint>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/memory/raw_ptr.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"

class Profile;
class BrowserWindowInterface;

namespace aegis::assistant {

class AssistantBrowserBroker;
class AssistantNativeChannel;
class AssistantReloadTestAccess;

// Development opt-in. A missing/invalid companion switch is an error, never a
// reason to fall back to the legacy Agent execution path.
bool IsAssistantMode();
bool IsAssistantProfileSupported(const Profile* profile);

// All diagnostics are fixed categories. No renderer-supplied text, URLs,
// credentials or user content may cross this API.
enum class StartupStage {
  kDocumentCreated,
  kDocumentCommitted,
  kNativeViewCreated,
  kNativeNavigationStarted,
  kNativeNavigationCommitted,
  kNativeNavigationError,
  kNativeNavigationFailed,
  kNativeDocumentLoaded,
  kNativeServiceLost,
  kChildNavigationStarted,
  kChildNavigationSucceeded,
  kChildNavigationError,
  kChildNavigationFailed,
  kChildOriginExpected,
  kChildOriginOpaque,
  kChildOriginOther,
  kHostStart,
  kProcessCreated,
  kStartupExtended,
  kReadyVerified,
  kHostFailed,
  kBootstrapRequest,
  kBootstrapReply,
  kReloadRequired,
  kNativeRefreshRequested,
  kWrapperLoaded,
  kBootstrapReceived,
  kFrameRequested,
  kFrameLoaded,
  kSurfaceReady,
  kClientReady,
  kStartupFailed,
  kShowUI,
  kShowUINoEmbedder,
  kConsoleCSP,
  kConsoleTrustedTypes,
  kConsoleReferenceError,
  kConsoleTypeError,
  kConsoleModule,
  kConsoleNetwork,
  kConsoleOther,
};

enum class StartupScript { kUnknown, kWrapper, kMojo, kClientApp, kBoot, kSharedMojo };
enum class CaptureStage { kBegin, kSelected, kSurfaceError, kEncodeError, kReady, kCanceled };

// The normal Profile owns the process, independently of any sidebar document.
class AssistantRuntime : public base::SupportsUserData::Data {
 public:
  using BootstrapCallback =
      base::OnceCallback<void(std::string url, std::string error)>;

  static AssistantRuntime* Get(Profile* profile);
  static base::TimeDelta SurfaceBootstrapTimeout();
  explicit AssistantRuntime(Profile* profile);
  ~AssistantRuntime() override;

  // Empty until the child identity and ready receipt have been verified.
  const std::string& ready_origin() const { return ready_origin_; }
  // These values identify the verified current child instance. The id is
  // suitable for an in-memory partition name, never diagnostics or UI text.
  std::string service_instance_id() const;
  base::RepeatingCallback<bool()> GetCurrentServiceGuard();
  void GetBootstrap(BootstrapCallback callback);
  // Native capability registration is performed only after the process/ready
  // identity checks. A closed or superseded View cannot register a late token.
  void GetSurfaceBootstrap(
      const std::string& surface_id,
      base::WeakPtr<BrowserWindowInterface> window,
      base::RepeatingCallback<bool()> surface_current,
      BootstrapCallback callback);
  void CloseSurface(const std::string& surface_id);
  void SetSurfaceVisible(const std::string& surface_id, bool visible);
  bool InterruptActions(BrowserWindowInterface& window);
  base::WeakPtr<AssistantRuntime> GetWeakPtr() {
    return weak_factory_.GetWeakPtr();
  }
  uint32_t NewViewId();
  void RecordStartup(StartupStage stage,
                     uint32_t view_id = 0,
                     StartupScript script = StartupScript::kUnknown,
                     int32_t line = 0,
                     int32_t net_error = 0,
                     int32_t http_status = 0);
  // Fixed categories and bounded numbers only: no URL, text, pixels or tokens.
  void RecordCapture(CaptureStage stage, int width, int height, int code);

 private:
  friend class AssistantReloadTestAccess;
  struct Child;
  struct Ready;
  enum class State { kIdle, kStarting, kReady, kFailed };

  static std::unique_ptr<Child> Launch(
      scoped_refptr<base::SequencedTaskRunner> io_runner,
      std::shared_ptr<bool> can_launch,
      const base::FilePath& data_root,
      const base::FilePath& ready_path,
      const std::string& token,
      const std::string& playwright_endpoint,
      const std::string& ui_locale,
      bool native_channel);
  static Ready ReadReady(const base::FilePath& path,
                        int child_pid,
                        const std::string& token_digest);
  void Start();
  void LaunchChild(const base::FilePath& ready_path,
                   std::string playwright_endpoint);
  void OnLaunched(size_t generation, std::unique_ptr<Child> child);
  void Poll();
  void OnReady(size_t generation, Ready ready);
  void Fail(const std::string& error);
  void ResolvePending();
  void OnSurfaceServiceReady(
      std::string surface_id, base::WeakPtr<BrowserWindowInterface> window,
      base::RepeatingCallback<bool()> surface_current,
      BootstrapCallback callback, std::string url, std::string error);
  void OnSurfaceOpened(size_t generation, std::string surface_id,
                       std::string capability,
                       base::RepeatingCallback<bool()> surface_current,
                       BootstrapCallback callback, base::DictValue result,
                       std::string error);
  void OnNativeRequest(size_t generation, const std::string& id,
                       const std::string& method,
                       const base::DictValue& payload,
                       base::OnceCallback<void(base::DictValue, std::string)> reply);
  void OnNativeCancel(size_t generation, const std::string& id);
  void OnBrowserContextChanged(const std::string& context_id, int revision);
  void OnBrowserContextClosed(const std::string& context_id);
  void OnActionInterrupted(const std::string& context_id, const std::string& session, const std::string& request);
  void OnActionContextChanged(base::DictValue change);
  void OnNativeFailed(size_t generation);

  const base::FilePath data_root_;
  const raw_ptr<Profile> profile_;
  const scoped_refptr<base::SequencedTaskRunner> io_runner_;
  const scoped_refptr<base::SequencedTaskRunner> diagnostic_runner_;
  // Read/written only on io_runner_; a failed exit wait must not start another
  // writer for the same Profile data root.
  const std::shared_ptr<bool> can_launch_ = std::make_shared<bool>(true);
  State state_ = State::kIdle;
  size_t generation_ = 0;
  bool poll_pending_ = false;
  bool launch_pending_ = false;
  base::FilePath pending_ready_path_;
  std::unique_ptr<Child> child_;
  std::unique_ptr<AssistantBrowserBroker> browser_broker_;
  std::unique_ptr<AssistantNativeChannel> native_channel_;
  bool native_channel_enabled_ = false;
  bool native_channel_valid_ = true;
  std::string token_;
  std::string token_digest_;
  std::string ready_origin_;
  std::string error_;
  base::TimeTicks deadline_;
  std::vector<BootstrapCallback> pending_;
  uint32_t view_sequence_ = 0;
  size_t diagnostic_count_ = 0;
  base::RepeatingTimer timer_;
  base::WeakPtrFactory<AssistantRuntime> weak_factory_{this};
};

}  // namespace aegis::assistant

#endif  // CHROME_BROWSER_UI_WEBUI_AEGIS_AGENT_ASSISTANT_RUNTIME_H_
