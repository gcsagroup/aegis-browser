//go:build linux && (386 || s390x)

package main

import (
	"runtime"
	"unsafe"

	"golang.org/x/sys/unix"
)

const socketcallConnect = 3

func disconnectLoopbackSocket(fd int) error {
	sa := unix.RawSockaddr{Family: unix.AF_UNSPEC}
	args := [3]uintptr{uintptr(fd), uintptr(unsafe.Pointer(&sa)), unsafe.Sizeof(sa)}
	_, _, errno := unix.Syscall(unix.SYS_SOCKETCALL, socketcallConnect, uintptr(unsafe.Pointer(&args)), 0)
	runtime.KeepAlive(&sa)
	runtime.KeepAlive(&args)
	if errno != 0 {
		return errno
	}
	return nil
}
