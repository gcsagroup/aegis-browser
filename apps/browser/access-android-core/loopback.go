package main

import (
	"bufio"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"io"
	"net"
	"net/textproto"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const (
	maxLoopbackConnections = 128
	maxForwardOriginDrains = 16
	loopbackHandshakeLimit = 15 * time.Second
	loopbackHalfCloseIdle  = 30 * time.Second
	fixedSOCKS5Port        = 10806
	minAcceptBackoff              = 5 * time.Millisecond
	maxAcceptBackoff              = time.Second
	maxLoopbackBasicAuthComponent = 256
)

type listenerState uint8

const (
	listenerPaused listenerState = iota
	listenerActive
	listenerRevoked
)

// One listener owns its protocol, socket and streams for one registration.
// Revoking forwarding keeps the socket leased until the native owner destroys
// the core after the Network Service registration has been retired.
type loopback struct {
	core         *coreInstance
	protocol     loopbackProtocol
	reservation  *os.File
	socket       *net.TCPListener
	done         chan struct{}
	closing      chan struct{}
	sessions     sync.WaitGroup
	originDrains atomic.Int32

	mu           sync.Mutex
	state        listenerState
	connections  map[*net.TCPConn]int64
	deadline     loopbackDeadline
	stopExpiry   func()
	requiresAuth bool
	basicAuth    []byte
}

func encodeLoopbackBasicAuth(username, password string) ([]byte, bool) {
	if len(username) == 0 || len(username) > maxLoopbackBasicAuthComponent ||
		len(password) == 0 || len(password) > maxLoopbackBasicAuthComponent ||
		!utf8.ValidString(username) || !utf8.ValidString(password) {
		return nil, false
	}
	for i := 0; i < len(username); i++ {
		if username[i] < 0x20 || username[i] == 0x7f || username[i] == ':' {
			return nil, false
		}
	}
	for i := 0; i < len(password); i++ {
		if password[i] < 0x20 || password[i] == 0x7f {
			return nil, false
		}
	}
	combined := make([]byte, 0, len(username)+1+len(password))
	combined = append(combined, username...)
	combined = append(combined, ':')
	combined = append(combined, password...)
	return combined, true
}

func (c *coreInstance) prepareLoopback(protocol loopbackProtocol, requested uint16) int {
	return c.prepareLoopbackWithAuth(protocol, requested, nil)
}

func (c *coreInstance) prepareAuthenticatedHTTPLoopback(requested uint16, username, password string) int {
	creds, ok := encodeLoopbackBasicAuth(username, password)
	if !ok {
		return statusInvalid
	}
	port := c.prepareLoopbackWithAuth(loopbackHTTP, requested, creds)
	clear(creds)
	return port
}

func (c *coreInstance) prepareLoopbackWithAuth(protocol loopbackProtocol, requested uint16, basicAuth []byte) int {
	if !protocol.validPort(requested) || (len(basicAuth) > 0 && protocol != loopbackHTTP) {
		return statusInvalid
	}
	c.lifecycle.Lock()
	defer c.lifecycle.Unlock()
	if c.retired.Load() || !c.runtime.IsRunning() || c.listener != nil {
		return statusUnavailable
	}
	reservation, port, err := reserveLoopbackTCP(requested)
	if err != nil {
		return statusCoreError
	}
	if port == 0 || (protocol == loopbackSOCKS5 && port == 1080) {
		reservation.Close()
		return statusCoreError
	}
	var authCopy []byte
	if len(basicAuth) > 0 {
		authCopy = append([]byte(nil), basicAuth...)
	}
	c.listener = &loopback{
		core: c, protocol: protocol, reservation: reservation,
		done: make(chan struct{}), closing: make(chan struct{}),
		connections:  make(map[*net.TCPConn]int64),
		requiresAuth: len(authCopy) > 0,
		basicAuth:    authCopy,
	}
	return port
}

func (l *loopback) authorizeHTTP(fields textproto.MIMEHeader) bool {
	values := fields.Values("Proxy-Authorization")
	if len(values) != 1 {
		return false
	}
	raw := strings.Trim(values[0], " \t")
	space := strings.IndexAny(raw, " \t")
	if space <= 0 {
		return false
	}
	scheme := raw[:space]
	if !strings.EqualFold(scheme, "Basic") {
		return false
	}
	token := strings.TrimLeft(raw[space+1:], " \t")
	if len(token) == 0 || strings.ContainsAny(token, " \t\r\n") {
		return false
	}
	decoded, err := base64.StdEncoding.DecodeString(token)
	if err != nil {
		return false
	}
	defer clear(decoded)
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.allowedLocked() && l.requiresAuth && len(l.basicAuth) > 0 &&
		subtle.ConstantTimeCompare(decoded, l.basicAuth) == 1
}

// Hold the address before authorization without admitting client connections.
func reserveLoopbackTCP(port uint16) (*os.File, int, error) {
	fd, err := newLoopbackSocket()
	if err != nil {
		return nil, 0, err
	}
	reservation := os.NewFile(uintptr(fd), "Access loopback")
	ready := false
	defer func() {
		if !ready {
			reservation.Close()
		}
	}()
	address := &unix.SockaddrInet4{Port: int(port), Addr: [4]byte{127, 0, 0, 1}}
	if err := bindLoopbackSocket(fd, address); err != nil {
		return nil, 0, err
	}
	bound, err := unix.Getsockname(fd)
	if err != nil {
		return nil, 0, err
	}
	ready = true
	return reservation, bound.(*unix.SockaddrInet4).Port, nil
}

func (c *coreInstance) activateLoopback(remaining time.Duration) int {
	if remaining <= 0 {
		return statusInvalid
	}
	deadline, err := newLoopbackDeadline(remaining)
	if err != nil {
		return statusCoreError
	}
	c.lifecycle.Lock()
	defer c.lifecycle.Unlock()
	if c.retired.Load() || c.listener == nil || !c.runtime.IsRunning() || !c.listener.activate(deadline) {
		return statusUnavailable
	}
	return statusOK
}

func (c *coreInstance) revokeLoopback() int {
	c.lifecycle.Lock()
	defer c.lifecycle.Unlock()
	if c.retired.Load() || c.listener == nil {
		return statusUnavailable
	}
	c.listener.revoke()
	return statusOK
}

func (l *loopback) activate(deadline loopbackDeadline) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.state != listenerPaused || !deadline.active() {
		return false
	}
	stop, err := deadline.startTimer(l.revoke)
	if err != nil {
		return false
	}
	// A failed activation can leave the reservation listening. Keep the
	// address owned and unavailable for any further activation attempt.
	l.state = listenerRevoked
	if err := enableLoopbackSocket(int(l.reservation.Fd())); err != nil {
		stop()
		return false
	}
	socket, err := net.FileListener(l.reservation)
	if err != nil {
		stop()
		return false
	}
	l.reservation.Close()
	l.reservation = nil
	l.socket = socket.(*net.TCPListener)
	l.state = listenerActive
	l.deadline = deadline
	l.stopExpiry = stop
	go l.accept()
	return true
}

func (l *loopback) allowedLocked() bool {
	return l.state == listenerActive && l.deadline.active()
}

func (l *loopback) allowsForwarding() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.allowedLocked()
}

func (l *loopback) acquireOriginDrain() bool {
	for {
		current := l.originDrains.Load()
		if current >= maxForwardOriginDrains {
			return false
		}
		if l.originDrains.CompareAndSwap(current, current+1) {
			return true
		}
	}
}

func (l *loopback) releaseOriginDrain() {
	l.originDrains.Add(-1)
}

func (l *loopback) accept() {
	defer close(l.done)
	defer l.revoke()
	var backoff time.Duration
	for {
		conn, err := l.socket.AcceptTCP()
		if err != nil {
			backoff = nextAcceptBackoff(err, backoff)
			if backoff == 0 {
				return
			}
			timer := time.NewTimer(backoff)
			select {
			case <-l.closing:
				timer.Stop()
				return
			case <-timer.C:
			}
			continue
		}
		backoff = 0
		l.mu.Lock()
		admitted := l.allowedLocked() && len(l.connections) < maxLoopbackConnections
		if admitted {
			l.connections[conn] = 0
			l.sessions.Add(1)
		}
		l.mu.Unlock()
		if !admitted {
			conn.Close()
			continue
		}
		go l.serve(conn)
	}
}

func nextAcceptBackoff(err error, previous time.Duration) time.Duration {
	var networkErr net.Error
	temporary := errors.As(err, &networkErr) && networkErr.Temporary()
	if !temporary && !errors.Is(err, syscall.ENOBUFS) && !errors.Is(err, syscall.ENOMEM) {
		return 0
	}
	return min(maxAcceptBackoff, max(minAcceptBackoff, 2*previous))
}

func (l *loopback) release() {
	l.mu.Lock()
	if len(l.basicAuth) > 0 {
		clear(l.basicAuth)
		l.basicAuth = nil
	}
	l.mu.Unlock()
	if l.reservation != nil {
		l.reservation.Close()
		return
	}
	close(l.closing)
	l.socket.Close()
	<-l.done
}

func (l *loopback) serve(conn *net.TCPConn) {
	defer l.sessions.Done()
	defer func() {
		l.mu.Lock()
		delete(l.connections, conn)
		l.mu.Unlock()
		conn.Close()
	}()
	if err := conn.SetDeadline(time.Now().Add(loopbackHandshakeLimit)); err != nil {
		return
	}
	input := bufio.NewReaderSize(conn, maxLoopbackHeader)
	var authorize func(textproto.MIMEHeader) bool
	if l.requiresAuth {
		authorize = l.authorizeHTTP
	}
	request, accepted := l.protocol.negotiateWithAuth(input, conn, authorize)
	if !accepted {
		if l.protocol == loopbackHTTP {
			finishForwardHTTP(conn, false)
		}
		return
	}
	if !l.allowsForwarding() {
		return
	}
	stream, err := l.core.dial(request.target.host, int(request.target.port))
	if err != nil {
		if l.protocol.reply(conn, false) == nil && l.protocol == loopbackHTTP {
			finishForwardHTTP(conn, false)
		}
		return
	}
	defer l.core.closeStream(stream)
	// Once a stream is registered, revocation must interrupt an unfinished
	// download with a reset. The relay restores orderly close on clean EOF.
	if err := conn.SetLinger(0); err != nil {
		return
	}

	l.mu.Lock()
	allowed := l.allowedLocked()
	if allowed {
		l.connections[conn] = stream
	}
	l.mu.Unlock()
	if !allowed {
		return
	}
	if request.forward != nil {
		l.forwardHTTP(conn, request, stream, loopbackForwardUploadIdle, loopbackForwardExchangeIdle)
		return
	}
	if l.protocol.reply(conn, true) != nil || conn.SetDeadline(time.Time{}) != nil {
		return
	}
	l.relay(conn, input, stream, loopbackHalfCloseIdle)
}

func (l *loopback) relay(conn *net.TCPConn, input *bufio.Reader, stream int64, drainIdle time.Duration) {
	var closeOnce sync.Once
	closeTunnel := func(reset bool) {
		closeOnce.Do(func() {
			if reset {
				conn.SetLinger(0)
			}
			conn.Close()
			l.core.closeStream(stream)
		})
	}
	drain := loopbackIdleTimer{interval: drainIdle, abort: func() { closeTunnel(true) }}
	uploadDone := make(chan struct{})
	go func() {
		defer close(uploadDone)
		if l.upload(input, stream, drain.progress) {
			drain.start()
		} else {
			closeTunnel(l.allowsForwarding())
		}
	}()
	defer func() {
		closeTunnel(false)
		<-uploadDone
		drain.stop()
	}()

	for l.allowsForwarding() {
		data, err := l.core.read(stream, 16*1024)
		if !l.allowsForwarding() {
			return
		}
		if err != nil && !errors.Is(err, io.EOF) {
			closeTunnel(true)
			return
		}
		if len(data) > 0 {
			if n, err := conn.Write(data); err != nil || n != len(data) {
				closeTunnel(true)
				return
			}
			drain.progress()
		}
		if len(data) == 0 || err != nil {
			// A clean upstream EOF ends only the client download.
			drain.start()
			if conn.SetLinger(-1) == nil && conn.CloseWrite() == nil {
				<-uploadDone
			}
			return
		}
	}
}

// The pinned Xray stream exposes a full close. A clean client write EOF
// ends local upload and leaves the response readable until it completes
// or the drain or listener lease expires.
func (l *loopback) upload(input io.Reader, stream int64, progress func()) bool {
	data := make([]byte, 16*1024)
	for l.allowsForwarding() {
		n, err := input.Read(data)
		if n > 0 {
			if !l.allowsForwarding() || l.core.write(stream, data[:n]) != nil {
				return false
			}
			progress()
		}
		if err != nil {
			return errors.Is(err, io.EOF)
		}
	}
	return false
}

// Close both sides once a transfer stops making progress.
type loopbackIdleTimer struct {
	mu       sync.Mutex
	interval time.Duration
	abort    func()
	deadline time.Time
	timer    *time.Timer
}

func (d *loopbackIdleTimer) start() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.timer != nil {
		return
	}
	d.deadline = time.Now().Add(d.interval)
	d.timer = time.AfterFunc(d.interval, d.check)
}

func (d *loopbackIdleTimer) progress() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.timer == nil {
		return
	}
	if now := time.Now(); now.Before(d.deadline) {
		d.deadline = now.Add(d.interval)
	}
}

func (d *loopbackIdleTimer) check() {
	d.mu.Lock()
	if d.timer == nil {
		d.mu.Unlock()
		return
	}
	if remaining := time.Until(d.deadline); remaining > 0 {
		d.timer.Reset(remaining)
		d.mu.Unlock()
		return
	}
	d.timer = nil
	d.mu.Unlock()
	d.abort()
}

func (d *loopbackIdleTimer) stop() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.timer != nil {
		d.timer.Stop()
		d.timer = nil
	}
}

func (l *loopback) revoke() {
	l.mu.Lock()
	l.state = listenerRevoked
	if len(l.basicAuth) > 0 {
		clear(l.basicAuth)
		l.basicAuth = nil
	}
	if l.stopExpiry != nil {
		l.stopExpiry()
		l.stopExpiry = nil
	}
	// No one can add to the WaitGroup after the state change. Closing local
	// sockets and virtual streams interrupts blocked reads and writes.
	connections := l.connections
	l.connections = nil
	l.mu.Unlock()
	for conn, stream := range connections {
		conn.Close()
		if stream != 0 {
			l.core.closeStream(stream)
		}
	}
	l.sessions.Wait()
}
