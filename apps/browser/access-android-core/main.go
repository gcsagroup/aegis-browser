package main

/*
#include <stdint.h>
#include <string.h>

// 两侧的缓冲区由调用方持有，只在本次调用内复制已校验的字节数。
static inline void copyCoreInput(unsigned char *dest, const char *src, size_t length) {
    memcpy(dest, src, length);
}
static inline void copyCoreOutput(char *dest, const unsigned char *src, size_t length) {
    memcpy(dest, src, length);
}

enum AegisAndroidCoreStatus {
  AEGIS_ANDROID_CORE_OK = 0,
  AEGIS_ANDROID_CORE_INVALID_ARGUMENT = -1,
  AEGIS_ANDROID_CORE_UNAVAILABLE = -2,
  AEGIS_ANDROID_CORE_ERROR = -3,
};

enum AegisAndroidLoopbackProtocol {
  AEGIS_ANDROID_LOOPBACK_HTTP_CONNECT = 1,
  AEGIS_ANDROID_LOOPBACK_SOCKS5 = 2,
};
*/
import "C"

import (
	"bytes"
	"time"
	"unicode/utf8"
)

const (
	statusOK          = int(C.AEGIS_ANDROID_CORE_OK)
	statusInvalid     = int(C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT)
	statusUnavailable = int(C.AEGIS_ANDROID_CORE_UNAVAILABLE)
	statusCoreError   = int(C.AEGIS_ANDROID_CORE_ERROR)
)

var cores coreRegistry

// 调用者已按 ABI 限制校验长度。生成独立副本，避免 C 缓冲区存活期影响 Go。
func coreInput(src *C.char, size C.int) []byte {
	data := make([]byte, int(size))
	if len(data) > 0 {
		C.copyCoreInput((*C.uchar)(&data[0]), src, C.size_t(size))
	}
	return data
}

const (
	loopbackHTTP   = loopbackProtocol(C.AEGIS_ANDROID_LOOPBACK_HTTP_CONNECT)
	loopbackSOCKS5 = loopbackProtocol(C.AEGIS_ANDROID_LOOPBACK_SOCKS5)
)

// AegisAndroidCoreCreate returns a new isolated, stopped core. Zero indicates
// failure.
//
//export AegisAndroidCoreCreate
func AegisAndroidCoreCreate() C.uint64_t {
	return C.uint64_t(cores.create())
}

// AegisAndroidCoreStart starts the core from a trusted, UTF-8 configuration.
//
//export AegisAndroidCoreStart
func AegisAndroidCoreStart(id C.uint64_t, config *C.char, size C.int) C.int {
	if config == nil || size <= 0 || size > maxTransfer {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	raw := coreInput(config, size)
	if !utf8.Valid(raw) {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	return C.int(instance.start(raw))
}

// AegisAndroidCoreIsRunning returns 1 for a running core, 0 for a stopped
// core, or a negative status for an unavailable handle.
//
//export AegisAndroidCoreIsRunning
func AegisAndroidCoreIsRunning(id C.uint64_t) C.int {
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	if instance.runtime.IsRunning() {
		return 1
	}
	return 0
}

// AegisAndroidCoreDial returns a positive stream ID or a negative status.
// Host names must come from the trusted request owner.
//
//export AegisAndroidCoreDial
func AegisAndroidCoreDial(id C.uint64_t, host *C.char, length C.int, port C.uint16_t) C.int64_t {
	if host == nil || length <= 0 || length > 253 || port == 0 {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	destination := coreInput(host, length)
	if !utf8.Valid(destination) || bytes.IndexByte(destination, 0) >= 0 || !validDialHost(string(destination)) {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	stream, err := instance.dial(string(destination), int(port))
	if err != nil {
		return C.AEGIS_ANDROID_CORE_ERROR
	}
	return C.int64_t(stream)
}

// AegisAndroidCoreRead returns the byte count, zero at EOF, or a negative
// status. The caller provides a writable buffer for the duration of the call.
//
//export AegisAndroidCoreRead
func AegisAndroidCoreRead(id C.uint64_t, stream C.int64_t, output *C.char, capacity C.int) C.int {
	if stream <= 0 || output == nil || capacity <= 0 || capacity > maxTransfer {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	data, err := instance.read(int64(stream), int(capacity))
	if err != nil {
		return C.AEGIS_ANDROID_CORE_ERROR
	}
	if len(data) > int(capacity) {
		return C.AEGIS_ANDROID_CORE_ERROR
	}
	if len(data) > 0 {
		C.copyCoreOutput(output, (*C.uchar)(&data[0]), C.size_t(len(data)))
	}
	return C.int(len(data))
}

// AegisAndroidCoreWrite sends a chunk through a stream owned by the supplied core.
//
//export AegisAndroidCoreWrite
func AegisAndroidCoreWrite(id C.uint64_t, stream C.int64_t, input *C.char, size C.int) C.int {
	if stream <= 0 || input == nil || size <= 0 || size > maxTransfer {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	if err := instance.write(int64(stream), coreInput(input, size)); err != nil {
		return C.AEGIS_ANDROID_CORE_ERROR
	}
	return C.AEGIS_ANDROID_CORE_OK
}

// AegisAndroidCoreCloseStream retires a stream. Closing an already closed
// stream in a live core succeeds.
//
//export AegisAndroidCoreCloseStream
func AegisAndroidCoreCloseStream(id C.uint64_t, stream C.int64_t) C.int {
	if stream <= 0 {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	instance.closeStream(int64(stream))
	return C.AEGIS_ANDROID_CORE_OK
}

// AegisAndroidCorePrepareLoopback reserves one paused 127.0.0.1 listener on
// a running core. Zero selects an OS-assigned port; SOCKS5 admits only zero
// or port 10806. The return is the actual positive port or a negative status.
//
//export AegisAndroidCorePrepareLoopback
func AegisAndroidCorePrepareLoopback(id C.uint64_t, protocol C.int, requestedPort C.uint16_t) C.int {
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	return C.int(instance.prepareLoopback(loopbackProtocol(protocol), uint16(requestedPort)))
}

// AegisAndroidCorePrepareAuthenticatedHTTPLoopback reserves one paused 127.0.0.1
// HTTP loopback listener that requires RFC 7617 Basic Proxy-Authorization matching
// the supplied per-session username and password (fixed realm "proxy") before
// dialing or forwarding any request. Returns the actual positive port or a negative status.
//
//export AegisAndroidCorePrepareAuthenticatedHTTPLoopback
func AegisAndroidCorePrepareAuthenticatedHTTPLoopback(
	id C.uint64_t,
	requestedPort C.uint16_t,
	username *C.char,
	usernameLength C.int,
	password *C.char,
	passwordLength C.int,
) C.int {
	if username == nil || password == nil ||
		usernameLength <= 0 || usernameLength > maxLoopbackBasicAuthComponent ||
		passwordLength <= 0 || passwordLength > maxLoopbackBasicAuthComponent {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	userBytes := coreInput(username, usernameLength)
	passBytes := coreInput(password, passwordLength)
	defer clear(userBytes)
	defer clear(passBytes)
	if !utf8.Valid(userBytes) || !utf8.Valid(passBytes) {
		return C.AEGIS_ANDROID_CORE_INVALID_ARGUMENT
	}
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	return C.int(instance.prepareAuthenticatedHTTPLoopback(
		uint16(requestedPort), string(userBytes), string(passBytes)))
}

// AegisAndroidCoreActivateLoopback begins accepting tunnels for the remaining
// native authorization lease. The owner calls it after checking the upstream
// and installing the exact listener registration.
//
//export AegisAndroidCoreActivateLoopback
func AegisAndroidCoreActivateLoopback(id C.uint64_t, remainingMilliseconds C.uint32_t) C.int {
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	return C.int(instance.activateLoopback(time.Duration(remainingMilliseconds) * time.Millisecond))
}

// AegisAndroidCoreRevokeLoopback drains tunnels and permanently stops
// forwarding. The native owner retains the port until it destroys the core
// after the listener registration is removed or if it has never published it.
//
//export AegisAndroidCoreRevokeLoopback
func AegisAndroidCoreRevokeLoopback(id C.uint64_t) C.int {
	instance := cores.lookup(uint64(id))
	if instance == nil {
		return C.AEGIS_ANDROID_CORE_UNAVAILABLE
	}
	return C.int(instance.revokeLoopback())
}

// AegisAndroidCoreDestroy withdraws the handle and stops the runtime and streams.
//
//export AegisAndroidCoreDestroy
func AegisAndroidCoreDestroy(id C.uint64_t) C.int {
	return C.int(cores.close(uint64(id)))
}

func main() {}
