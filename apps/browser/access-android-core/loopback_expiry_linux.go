package main

import (
	"io"
	"os"
	"time"

	"golang.org/x/sys/unix"
)

// The deadline and its timer share Linux's boot-time clock, which keeps
// counting while the Android device is suspended.
type loopbackDeadline int64

func newLoopbackDeadline(remaining time.Duration) (loopbackDeadline, error) {
	var now unix.Timespec
	if err := unix.ClockGettime(unix.CLOCK_BOOTTIME, &now); err != nil {
		return 0, err
	}
	return loopbackDeadline(now.Nano() + remaining.Nanoseconds()), nil
}

func (d loopbackDeadline) active() bool {
	var now unix.Timespec
	return unix.ClockGettime(unix.CLOCK_BOOTTIME, &now) == nil && now.Nano() < int64(d)
}

func (d loopbackDeadline) startTimer(expired func()) (func(), error) {
	fd, err := unix.TimerfdCreate(unix.CLOCK_BOOTTIME, unix.TFD_CLOEXEC|unix.TFD_NONBLOCK)
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(fd), "Access lease timer")
	// A nonblocking descriptor must be attached to the runtime poller so
	// revocation can interrupt an idle timer read.
	if err := file.SetReadDeadline(time.Time{}); err != nil {
		file.Close()
		return nil, err
	}
	value := unix.ItimerSpec{Value: unix.NsecToTimespec(int64(d))}
	if err := unix.TimerfdSettime(fd, unix.TFD_TIMER_ABSTIME, &value, nil); err != nil {
		file.Close()
		return nil, err
	}
	go func() {
		defer file.Close()
		var events [8]byte
		// Expiry and an unexpected read failure both revoke forwarding.
		// Closing the descriptor during explicit revocation is idempotent.
		_, _ = io.ReadFull(file, events[:])
		expired()
	}()
	return func() { file.Close() }, nil
}
