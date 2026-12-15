// Copyright 2026 GCSA
#ifndef CHROME_BROWSER_AEGIS_PROXY_CORE_RELAY_PAIR_H_
#define CHROME_BROWSER_AEGIS_PROXY_CORE_RELAY_PAIR_H_
#include <array>
#include <cstddef>
#include <memory>
#include <string_view>
#include "build/build_config.h"
#if BUILDFLAG(IS_WIN)
#include <winsock2.h>
#include "base/scoped_generic.h"
#else
#include <poll.h>
#include "base/files/scoped_file.h"
#endif
#include "net/socket/socket_descriptor.h"
#include "base/time/time.h"
#include "third_party/boringssl/src/include/openssl/ssl.h"
namespace aegis::proxy {
#if BUILDFLAG(IS_WIN)
struct RelaySocketTraits {
  static SOCKET InvalidValue() { return INVALID_SOCKET; }
  static void Free(SOCKET socket) { closesocket(socket); }
};
using ScopedRelaySocket = base::ScopedGeneric<SOCKET, RelaySocketTraits>;
#else
using ScopedRelaySocket = base::ScopedFD;
#endif
// One owner, two bounded directional buffers. A TCP FIN ends only its read
// direction; shutdown(SHUT_WR) follows the corresponding buffer's last byte.
class CoreRelayPair final {
 public:
  CoreRelayPair(ScopedRelaySocket client, ScopedRelaySocket backend);
  CoreRelayPair(ScopedRelaySocket client, ScopedRelaySocket backend, SSL_CTX& front,
                std::string_view backend_der, base::TimeTicks handshake_deadline);
  ~CoreRelayPair();
  void Cancel();
  CoreRelayPair(const CoreRelayPair&) = delete;
  CoreRelayPair& operator=(const CoreRelayPair&) = delete;
  pollfd ClientPoll() const;
  pollfd BackendPoll() const;
  bool Pump(short client_events, short backend_events);
  bool finished() const;
 private:
  struct Direction {
    std::array<char, 16384> bytes{};
    size_t size = 0;
    bool read_eof = false;
    bool write_shutdown = false;
  };
  short Events(const Direction& outgoing, const Direction& incoming) const;
  bool Transfer(net::SocketDescriptor fd, short events, Direction& outgoing, Direction& incoming);
  void HalfClose(net::SocketDescriptor destination, Direction& outgoing);
  ScopedRelaySocket client_, backend_;
  Direction to_backend_, to_client_;
  struct TlsState;
  std::unique_ptr<TlsState> tls_;
  bool failed_ = false;
};
}  // namespace aegis::proxy
#endif
