//go:build !linux

package main

import "time"

type loopbackDeadline time.Time

func newLoopbackDeadline(remaining time.Duration) (loopbackDeadline, error) {
	return loopbackDeadline(time.Now().Add(remaining)), nil
}

func (d loopbackDeadline) active() bool {
	now, deadline := time.Now(), time.Time(d)
	// The host's monotonic clock may pause during system sleep.
	return now.Before(deadline) && now.Round(0).Before(deadline.Round(0))
}

func (d loopbackDeadline) startTimer(expired func()) (func(), error) {
	timer := time.AfterFunc(time.Until(time.Time(d)), expired)
	return func() { timer.Stop() }, nil
}
