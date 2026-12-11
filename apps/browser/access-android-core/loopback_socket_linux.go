package main

import (
	"errors"

	"golang.org/x/sys/unix"
)

func newLoopbackSocket() (int, error) {
	// The native browser can fork independently of Go's fork lock.
	return unix.Socket(unix.AF_INET, unix.SOCK_STREAM|unix.SOCK_CLOEXEC, unix.IPPROTO_TCP)
}

func bindLoopbackSocket(fd int, address *unix.SockaddrInet4) error {
	// Binding without SO_REUSEADDR keeps the port exclusive while TCP_CLOSE
	// refuses preauthorization handshakes without CAP_NET_ADMIN socket filters.
	err := unix.Bind(fd, address)
	if err == nil || address.Port == 0 || !errors.Is(err, unix.EADDRINUSE) {
		return err
	}
	// Reclaim a fixed port that only has lingering TIME_WAIT state, clear
	// fastreuse on its bind buckets, and return the reservation to TCP_CLOSE.
	if err := unix.SetsockoptInt(fd, unix.SOL_SOCKET, unix.SO_REUSEADDR, 1); err != nil {
		return err
	}
	if err := unix.Bind(fd, address); err != nil {
		return err
	}
	if err := unix.Listen(fd, 0); err != nil {
		return err
	}
	if err := unix.SetsockoptInt(fd, unix.SOL_SOCKET, unix.SO_REUSEADDR, 0); err != nil {
		return err
	}
	return disconnectLoopbackSocket(fd)
}

func enableLoopbackSocket(fd int) error {
	if err := unix.SetsockoptInt(fd, unix.SOL_SOCKET, unix.SO_REUSEADDR, 1); err != nil {
		return err
	}
	return unix.Listen(fd, unix.SOMAXCONN)
}
