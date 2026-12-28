//go:build !linux

package main

import (
	"syscall"

	"golang.org/x/sys/unix"
)

func newLoopbackSocket() (int, error) {
	// Darwin has no SOCK_CLOEXEC option.
	syscall.ForkLock.RLock()
	defer syscall.ForkLock.RUnlock()
	fd, err := unix.Socket(unix.AF_INET, unix.SOCK_STREAM, unix.IPPROTO_TCP)
	if err == nil {
		unix.CloseOnExec(fd)
	}
	return fd, err
}

func bindLoopbackSocket(fd int, address *unix.SockaddrInet4) error {
	if err := unix.SetsockoptInt(fd, unix.SOL_SOCKET, unix.SO_REUSEADDR, 1); err != nil {
		return err
	}
	return unix.Bind(fd, address)
}

func enableLoopbackSocket(fd int) error { return unix.Listen(fd, unix.SOMAXCONN) }
