//go:build linux && !386 && !s390x

package main

import (
	"runtime"
	"unsafe"

	"golang.org/x/sys/unix"
)

func disconnectLoopbackSocket(fd int) error {
	sa := unix.RawSockaddr{Family: unix.AF_UNSPEC}
	_, _, errno := unix.Syscall(unix.SYS_CONNECT, uintptr(fd), uintptr(unsafe.Pointer(&sa)), unsafe.Sizeof(sa))
	runtime.KeepAlive(&sa)
	if errno != 0 {
		return errno
	}
	return nil
}
