#pragma once
#include <memory>
#include <optional>
#include "content/common/content_export.h"
#include "base/memory/raw_ptr.h"
#include <string>
#include "base/auto_reset.h"
#include "base/no_destructor.h"
#include "base/functional/callback.h"
#include "base/time/time.h"
namespace content {
class DevToolsAgentHostClient;
class RenderWidgetHost;
namespace workpage_input {
struct Progress {
  int pending=0;
  int clicks=0;
  int releases=0;
  int downAck=0;
  int upAck=0;
  bool imeAck=false;
  base::TimeTicks expires=base::TimeTicks::Now()+base::Seconds(6);
  int expected_clicks = 0;
  bool wrote=false;
  bool revoked=false;
  bool failed=false;
  bool Done() const {return pending==0 && downAck==upAck;}
};
struct Authorization {
  base::TimeTicks expires;
  base::RepeatingCallback<bool(RenderWidgetHost*)> check;
  bool typing;
  int node;
  int count;
  bool right;
  std::string text;
  std::shared_ptr<Progress> progress;
  std::string gesture = {};
};
// One root per private workpage input. Presence and permission are separate:
// losing a proof never turns this into an unrestricted DevTools connection.
class CONTENT_EXPORT Client final {
 public:
  explicit Client(DevToolsAgentHostClient* root);
  ~Client();
  Client(const Client&) = delete;
  Client& operator=(const Client&) = delete;

  bool Arm(std::string proof, Authorization grant);
  const Authorization* Get(const std::string& proof) const;
  void Revoke();
  const std::string& proof() const { return proof_; }

 private:
  const raw_ptr<DevToolsAgentHostClient> root_;
  std::string proof_;
  std::optional<Authorization> grant_;
};

// Only the content component projects the event. The Chrome overlay calls
// Allowed() in content; it never reads a DLL-local copy of the projection.
inline thread_local std::shared_ptr<Progress>* tracking=nullptr;
inline thread_local const void* event=nullptr;
inline thread_local base::RepeatingCallback<bool()>* current=nullptr;
CONTENT_EXPORT bool Allowed(const void* e);
}
}
