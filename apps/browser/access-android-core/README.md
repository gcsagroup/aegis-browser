# Android Access embedded runtime

This module exposes the source-pinned Access Go runtime used by iOS through a C ABI for the Android browser. Each native handle owns one core and its streams. Destroying a handle revokes it before draining its core. The ABI accepts a single outbound from the browser's trusted configuration generator and reports status codes without configuration or credential details.

The browser integration must check the trusted channel and Profile before creating a core. The no-auth loopback ABI accepts HTTP CONNECT, absolute-form `http://` requests, and SOCKS5 CONNECT for DEV/Alpha internal test profiles. For managed metered channels where another local app could otherwise connect to `127.0.0.1`, use `AegisAndroidCorePrepareAuthenticatedHTTPLoopback` to require per-session random Basic credentials (realm `"proxy"`, matching Chromium `AccessProxyRoute`) before any upstream dial or forwarding. All listeners bind only `127.0.0.1` and use the instance's configured outbound for all forwarded bytes.

1. Start the core and call `AegisAndroidCorePrepareLoopback` (no-auth DEV/Alpha) or `AegisAndroidCorePrepareAuthenticatedHTTPLoopback` (per-session Basic HTTP CONNECT + HTTP forwarding) with the desired port. Use zero for an OS-assigned port (SOCKS5 admits only zero or port `10806`). The listener returns its actual port and rejects connections while paused.
2. Check the owned upstream and install the exact Network Service registration. Call `AegisAndroidCoreActivateLoopback` with the remaining native authorization lease.
3. Revoke before removing the registration. Revocation and expiry drain live tunnels and retain the bound port. Destroy the handle after the registration is removed, or when the address has never been published.

For HTTP forwarding, each client connection carries one request. The listener uses the absolute URI for the destination, sends the request in origin form, strips hop-by-hop headers and proxy credentials, and closes the connection after the response. It never retries a request or dials the origin directly.

For HTTP CONNECT and SOCKS5 tunnels, the pinned Xray stream dispatches asynchronously and exposes only full stream closure: the listener replies once the stream is registered, resets the client socket if the outbound fails before a clean EOF, and drains the downlink under the half-close idle timer and remaining lease after a client write EOF.

The loopback ABI is source-level integration for [#259](https://github.com/gcsagroup/aegis-browser/issues/259). Browser JNI and Network Service registration are tracked in [#260](https://github.com/gcsagroup/aegis-browser/issues/260) and [#261](https://github.com/gcsagroup/aegis-browser/issues/261).

Run source tests from this directory with Go 1.27.3.

```sh
go test -race -mod=readonly ./...
```

For the native library, point `CC` at the pinned Android NDK clang wrapper for the product's minimum API level.

```sh
GOOS=android GOARCH=arm64 CGO_ENABLED=1 \
  go build -mod=readonly -buildmode=c-shared -o libaegis_android_access_core.so .
```

The build generates a C header alongside the shared library. Use its status enum to distinguish invalid inputs, retired handles and core errors. The native caller owns its buffers and must run blocking calls off the UI thread.

The Android module uses `anet` v0.0.2 to keep interface enumeration independent of Go's private IPv6 zone caches. At startup it selects address-based enumeration on Android 11 and later, where Android restricts app access to interface link information. The Access ABI handles TCP destinations without IPv6 interface zones.
