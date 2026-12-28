package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

type echoLoopbackRuntime struct {
	mu      sync.Mutex
	streams map[int64]net.Conn
	dials   []loopbackTarget
}

func (*echoLoopbackRuntime) Start(string) error { return nil }
func (*echoLoopbackRuntime) IsRunning() bool    { return true }
func (r *echoLoopbackRuntime) Dial(host string, port int) (int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.streams == nil {
		r.streams = make(map[int64]net.Conn)
	}
	r.dials = append(r.dials, loopbackTarget{host: host, port: uint16(port)})
	id := int64(len(r.dials))
	client, peer := net.Pipe()
	r.streams[id] = client
	go func() {
		defer peer.Close()
		io.Copy(peer, peer)
	}()
	return id, nil
}

func (r *echoLoopbackRuntime) stream(id int64) net.Conn {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.streams[id]
}

func (r *echoLoopbackRuntime) Read(id int64, limit int) ([]byte, error) {
	conn := r.stream(id)
	if conn == nil {
		return nil, net.ErrClosed
	}
	data := make([]byte, limit)
	n, err := conn.Read(data)
	return data[:n], err
}

func (r *echoLoopbackRuntime) Write(id int64, data []byte) error {
	conn := r.stream(id)
	if conn == nil {
		return net.ErrClosed
	}
	_, err := conn.Write(data)
	return err
}

func (r *echoLoopbackRuntime) CloseStream(id int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if conn := r.streams[id]; conn != nil {
		conn.Close()
		delete(r.streams, id)
	}
}

func (r *echoLoopbackRuntime) Stop() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, conn := range r.streams {
		conn.Close()
	}
	r.streams = nil
	return nil
}

func TestReserveLoopbackTCP(t *testing.T) {
	reservation, port, err := reserveLoopbackTCP(0)
	if err != nil {
		t.Fatalf("reserveLoopbackTCP(0): %v", err)
	}
	reservation.Close()
	if port <= 0 {
		t.Fatalf("reserveLoopbackTCP(0) port: %d", port)
	}
}

func TestLoopbackRelaysAndKeepsRevokedPortLeased(t *testing.T) {
	for name, protocol := range map[string]loopbackProtocol{"HTTP": loopbackHTTP, "SOCKS5": loopbackSOCKS5} {
		t.Run(name, func(t *testing.T) {
			upstream := &echoLoopbackRuntime{}
			core := &coreInstance{runtime: upstream}
			t.Cleanup(func() { core.close() })
			port := core.prepareLoopback(protocol, 0)
			if port <= 0 {
				t.Fatalf("prepare loopback returned %d", port)
			}
			address := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
			assertPreparedLoopbackPaused(t, address)

			if status := core.activateLoopback(time.Minute); status != statusOK {
				t.Fatalf("activate returned %d", status)
			}
			if listenAddress := core.listener.socket.Addr().String(); listenAddress != address {
				t.Fatalf("active listener address %s, want %s", listenAddress, address)
			}
			conn := dialLoopback(t, address)
			reader := bufio.NewReader(conn)
			const payload = "coalesced payload"
			target := loopbackTarget{host: "build_cache.example", port: 443}
			openLoopbackTunnel(t, protocol, conn, reader, target, payload)
			got := make([]byte, len(payload))
			if _, err := io.ReadFull(reader, got); err != nil || string(got) != payload {
				t.Fatalf("relay returned %q, %v", got, err)
			}
			assertLoopbackStatus(t, core.revokeLoopback(), statusOK)
			assertLoopbackReset(t, conn)
			assertLoopbackClosed(t, dialLoopback(t, address))
			assertLoopbackStatus(t, core.activateLoopback(time.Minute), statusUnavailable)
			assertLoopbackStatus(t, core.prepareLoopback(protocol, 0), statusUnavailable)

			upstream.mu.Lock()
			dials := append([]loopbackTarget(nil), upstream.dials...)
			active := len(upstream.streams)
			upstream.mu.Unlock()
			if len(dials) != 1 || dials[0] != target || active != 0 {
				t.Fatalf("after revocation, dials %v and %d live streams", dials, active)
			}

			if other, err := net.Listen("tcp4", address); err == nil {
				other.Close()
				t.Fatal("revocation released the registered address")
			}
			core.close()
			other, err := net.Listen("tcp4", address)
			if err != nil {
				t.Fatalf("destroy did not release the address: %v", err)
			}
			other.Close()
		})
	}
}

func TestLoopbackReservesRetiredFixedPortAfterOrderlyClose(t *testing.T) {
	first := &coreInstance{runtime: &echoLoopbackRuntime{}}
	t.Cleanup(func() { first.close() })
	next := &coreInstance{runtime: &echoLoopbackRuntime{}}
	t.Cleanup(func() { next.close() })

	port := first.prepareLoopback(loopbackHTTP, 0)
	if port <= 0 {
		t.Fatalf("prepare loopback returned %d", port)
	}
	address := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	assertLoopbackStatus(t, next.prepareLoopback(loopbackHTTP, uint16(port)), statusCoreError)
	assertLoopbackStatus(t, first.activateLoopback(time.Minute), statusOK)

	client := dialLoopback(t, address).(*net.TCPConn)
	writeHTTPFixture(t, client, "OPTIONS http://origin.invalid HTTP/1.1\r\nHost: origin.invalid\r\nMax-Forwards: 0\r\n\r\n")
	reader := bufio.NewReader(client)
	readHTTPFixtureResponse(t, reader, 200)
	if n, err := reader.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("expected orderly closure, read %d and %v", n, err)
	}
	if err := client.CloseWrite(); err != nil {
		t.Fatal(err)
	}
	waitLoopbackIdle(t, first.listener)
	assertLoopbackStatus(t, first.revokeLoopback(), statusOK)
	assertLoopbackStatus(t, next.prepareLoopback(loopbackHTTP, uint16(port)), statusCoreError)
	assertLoopbackStatus(t, first.close(), statusOK)
	assertLoopbackStatus(t, next.prepareLoopback(loopbackHTTP, uint16(port)), port)
	assertPreparedLoopbackPaused(t, address)
	assertLoopbackStatus(t, next.activateLoopback(time.Minute), statusOK)

	reclaimed := dialLoopback(t, address)
	writeHTTPFixture(t, reclaimed, "OPTIONS http://origin.invalid HTTP/1.1\r\nHost: origin.invalid\r\nMax-Forwards: 0\r\n\r\n")
	reclaimedReader := bufio.NewReader(reclaimed)
	readHTTPFixtureResponse(t, reclaimedReader, 200)
	if n, err := reclaimedReader.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("expected orderly closure on reclaimed port, read %d and %v", n, err)
	}
}

func TestLoopbackReclaimsClientTimeWaitPortExclusively(t *testing.T) {
	peerListener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peerListener.Close()

	clientFD, err := newLoopbackSocket()
	if err != nil {
		t.Fatal(err)
	}
	if err := unix.SetsockoptInt(clientFD, unix.SOL_SOCKET, unix.SO_REUSEADDR, 1); err != nil {
		unix.Close(clientFD)
		t.Fatal(err)
	}
	if err := unix.Bind(clientFD, &unix.SockaddrInet4{Addr: [4]byte{127, 0, 0, 1}}); err != nil {
		unix.Close(clientFD)
		t.Fatal(err)
	}
	bound, err := unix.Getsockname(clientFD)
	if err != nil {
		unix.Close(clientFD)
		t.Fatal(err)
	}
	port := bound.(*unix.SockaddrInet4).Port
	peerPort := peerListener.Addr().(*net.TCPAddr).Port
	if err := unix.Connect(clientFD, &unix.SockaddrInet4{Port: peerPort, Addr: [4]byte{127, 0, 0, 1}}); err != nil {
		unix.Close(clientFD)
		t.Fatal(err)
	}
	accepted := acceptLoopbackOrigin(t, peerListener)
	unix.Close(clientFD)
	if _, err := io.Copy(io.Discard, accepted); err != nil {
		t.Fatal(err)
	}
	if err := accepted.Close(); err != nil {
		t.Fatal(err)
	}

	core := &coreInstance{runtime: &echoLoopbackRuntime{}}
	t.Cleanup(func() { core.close() })
	assertLoopbackStatus(t, core.prepareLoopback(loopbackHTTP, uint16(port)), port)
	assertPreparedLoopbackPaused(t, net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))

	competingFD, err := newLoopbackSocket()
	if err != nil {
		t.Fatal(err)
	}
	defer unix.Close(competingFD)
	if err := unix.SetsockoptInt(competingFD, unix.SOL_SOCKET, unix.SO_REUSEADDR, 1); err != nil {
		t.Fatal(err)
	}
	if err := unix.Bind(competingFD, &unix.SockaddrInet4{Port: port, Addr: [4]byte{127, 0, 0, 1}}); !errors.Is(err, unix.EADDRINUSE) {
		t.Fatalf("competing SO_REUSEADDR bind got %v, want EADDRINUSE", err)
	}
}

func assertPreparedLoopbackPaused(t *testing.T, address string) {
	t.Helper()
	if other, err := net.Listen("tcp4", address); err == nil {
		other.Close()
		t.Fatal("preparation did not reserve the address")
	} else if !errors.Is(err, syscall.EADDRINUSE) {
		t.Fatalf("expected the address to be reserved: %v", err)
	}
	var dialError net.Error
	if early, err := net.DialTimeout("tcp4", address, 100*time.Millisecond); err == nil {
		early.Close()
		t.Fatal("prepared socket accepted a connection before activation")
	} else if !errors.Is(err, syscall.ECONNREFUSED) && !(errors.As(err, &dialError) && dialError.Timeout()) {
		t.Fatalf("unexpected connection result during preparation: %v", err)
	}
}

func waitLoopbackIdle(t *testing.T, listener *loopback) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		listener.mu.Lock()
		active := len(listener.connections)
		listener.mu.Unlock()
		if active == 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("listener still held %d active connections", active)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

type failingDialRuntime struct {
	echoLoopbackRuntime
}

func (*failingDialRuntime) Dial(string, int) (int64, error) {
	return 0, errors.New("dial failed")
}

func TestLoopbackHTTPDialFailureCompletes502WithUnreadBody(t *testing.T) {
	core := &coreInstance{runtime: &failingDialRuntime{}}
	t.Cleanup(func() { core.close() })
	port := core.prepareLoopback(loopbackHTTP, 0)
	if port <= 0 {
		t.Fatalf("prepare loopback returned %d", port)
	}
	assertLoopbackStatus(t, core.activateLoopback(time.Minute), statusOK)
	client := dialLoopback(t, net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	writeHTTPFixture(t, client, "POST http://example.test/ HTTP/1.1\r\nHost: example.test\r\nContent-Length: 4\r\n\r\nbody")
	reader := bufio.NewReader(client)
	readHTTPFixtureResponse(t, reader, 502)
	if n, err := reader.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("expected orderly closure after 502, read %d and %v", n, err)
	}
}

func TestLoopbackExpiryAndBindFailure(t *testing.T) {
	core := &coreInstance{runtime: &echoLoopbackRuntime{}}
	t.Cleanup(func() { core.close() })
	assertLoopbackStatus(t, core.prepareLoopback(loopbackSOCKS5, 1080), statusInvalid)
	assertLoopbackStatus(t, core.activateLoopback(0), statusInvalid)
	collision, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { collision.Close() })
	port := collision.Addr().(*net.TCPAddr).Port
	assertLoopbackStatus(t, core.prepareLoopback(loopbackHTTP, uint16(port)), statusCoreError)
	collision.Close()
	assertLoopbackStatus(t, core.prepareLoopback(loopbackHTTP, uint16(port)), port)
	assertLoopbackStatus(t, core.activateLoopback(500*time.Millisecond), statusOK)
	conn := dialLoopback(t, collision.Addr().String())
	reader := bufio.NewReader(conn)
	const partialResponse = "partial reply before expiry"
	openLoopbackTunnel(t, loopbackHTTP, conn, reader, loopbackTarget{host: "example.test", port: 443}, partialResponse)
	assertLoopbackPayload(t, reader, partialResponse)
	assertLoopbackReset(t, reader)
	assertLoopbackClosed(t, dialLoopback(t, collision.Addr().String()))
	assertLoopbackStatus(t, core.activateLoopback(time.Minute), statusUnavailable)
}

func TestLoopbackRejectsUnsupportedRequests(t *testing.T) {
	for name, fixture := range map[string]struct {
		protocol loopbackProtocol
		request  string
		reply    string
	}{
		"HTTP origin form":                   {loopbackHTTP, "GET / HTTP/1.1\r\nHost: example.test\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP HTTPS scheme":                  {loopbackHTTP, "GET https://example.test/ HTTP/1.1\r\nHost: example.test\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP userinfo":                      {loopbackHTTP, "GET http://user@example.test/ HTTP/1.1\r\nHost: example.test\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP empty port":                    {loopbackHTTP, "GET http://example.test:/ HTTP/1.1\r\nHost: example.test\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP reserved Xray mux target":      {loopbackHTTP, "GET http://v1.mux.cool/ HTTP/1.1\r\nHost: v1.mux.cool\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP reserved Xray rvs target":      {loopbackHTTP, "GET http://V1.RVS.COOL./ HTTP/1.1\r\nHost: V1.RVS.COOL.\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP fragment":                      {loopbackHTTP, "GET http://example.test/path#fragment HTTP/1.1\r\nHost: example.test\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP upgrade":                       {loopbackHTTP, "GET http://example.test/ HTTP/1.1\r\nHost: example.test\r\nUpgrade: websocket\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP unknown expectation":           {loopbackHTTP, "POST http://example.test/ HTTP/1.1\r\nHost: example.test\r\nExpect: other\r\n\r\n", "HTTP/1.1 417 "},
		"HTTP missing Host":                  {loopbackHTTP, "GET http://example.test/ HTTP/1.1\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP invalid Host":                  {loopbackHTTP, "GET http://example.test/ HTTP/1.1\r\nHost: bad host\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP/1.0 transfer coding":           {loopbackHTTP, "POST http://example.test/ HTTP/1.0\r\nTransfer-Encoding: chunked\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP/1.0 invalid Host":              {loopbackHTTP, "GET http://example.test/ HTTP/1.0\r\nHost: bad host\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP/1.0 duplicate Host":            {loopbackHTTP, "GET http://example.test/ HTTP/1.0\r\nHost: example.test\r\nHost: other.test\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP transfer coding with length":   {loopbackHTTP, "POST http://example.test/ HTTP/1.1\r\nHost: example.test\r\nTransfer-Encoding: chunked\r\nContent-Length: 4\r\n\r\n0\r\n\r\n", "HTTP/1.1 400 "},
		"HTTP whitespace before field colon": {loopbackHTTP, "POST http://example.test/ HTTP/1.1\r\nContent-Length : 4\r\n\r\nbody", "HTTP/1.1 400 "},
		"HTTP conflicting content lengths":   {loopbackHTTP, "POST http://example.test/ HTTP/1.1\r\nContent-Length: 4\r\nContent-Length: 5\r\n\r\n", "HTTP/1.1 400 "},
		"oversized HTTP forwarding header": {loopbackHTTP, "GET http://example.test/ HTTP/1.1\r\nCookie: " +
			strings.Repeat("x", maxForwardHTTPRequestHead) + "\r\n\r\n", "HTTP/1.1 431 "},
		"HTTP too many fields": {loopbackHTTP, "GET http://example.test/ HTTP/1.1\r\nHost: example.test\r\n" +
			strings.Repeat("X-Field: x\r\n", maxLoopbackHTTPFields) + "\r\n", "HTTP/1.1 431 "},
		"CONNECT missing Host":   {loopbackHTTP, "CONNECT example.test:443 HTTP/1.1\r\n\r\n", "HTTP/1.1 400 "},
		"CONNECT invalid Host":   {loopbackHTTP, "CONNECT example.test:443 HTTP/1.1\r\nHost: bad host\r\n\r\n", "HTTP/1.1 400 "},
		"CONNECT duplicate Host": {loopbackHTTP, "CONNECT example.test:443 HTTP/1.1\r\nHost: example.test:443\r\nHost: other.test:443\r\n\r\n", "HTTP/1.1 400 "},
		"CONNECT reserved Xray mux target": {loopbackHTTP,
			"CONNECT v1.mux.cool:443 HTTP/1.1\r\nHost: example.test:443\r\n\r\n", ""},
		"HTTP body": {loopbackHTTP,
			"CONNECT example.test:443 HTTP/1.1\r\nHost: example.test\r\nContent-Length: 1\r\n\r\nx", ""},
		"oversized HTTP header": {loopbackHTTP, "CONNECT example.test:443 HTTP/1.1\r\nX-Large: " +
			strings.Repeat("x", maxLoopbackHeader) + "\r\n\r\n", ""},
		"SOCKS5 authentication":           {loopbackSOCKS5, "\x05\x01\x02", "\x05\xff"},
		"SOCKS5 UDP":                      {loopbackSOCKS5, "\x05\x01\x00\x05\x03\x00\x01", "\x05\x00\x05\x07"},
		"SOCKS5 unknown type":             {loopbackSOCKS5, "\x05\x01\x00\x05\x01\x00\x02", "\x05\x00\x05\x08"},
		"SOCKS5 reserved Xray mux target": {loopbackSOCKS5, "\x05\x01\x00\x05\x01\x00\x03\x0bv1.mux.cool\x01\xbb", "\x05\x00\x05\x01"},
	} {
		t.Run(name, func(t *testing.T) {
			input := bufio.NewReaderSize(strings.NewReader(fixture.request), maxLoopbackHeader)
			var reply bytes.Buffer
			if _, ok := fixture.protocol.negotiate(input, &reply); ok || !strings.HasPrefix(reply.String(), fixture.reply) {
				t.Fatalf("invalid request admitted or unexpected reply %q", reply.String())
			}
		})
	}
}

func TestLoopbackTargetDNSRootDotLength(t *testing.T) {
	label := strings.Repeat("a", 63)
	maximum := strings.Join([]string{label, label, label, strings.Repeat("b", 61)}, ".")
	for _, host := range []string{maximum, maximum + "."} {
		target, ok := connectTarget(host, 443)
		if !ok || target.host != host {
			t.Fatalf("valid maximum-length hostname was rejected or changed: %q", host)
		}
	}
	for _, host := range []string{maximum + "b", maximum + "b.", maximum + ".."} {
		if _, ok := connectTarget(host, 443); ok {
			t.Fatalf("invalid hostname was accepted: %q", host)
		}
	}
}

func TestLoopbackRetriesTransientAcceptErrors(t *testing.T) {
	for _, cause := range []error{syscall.EMFILE, syscall.ENOBUFS, syscall.ENOMEM} {
		transient := &net.OpError{Op: "accept", Net: "tcp4", Err: cause}
		for previous, want := range map[time.Duration]time.Duration{
			0:                minAcceptBackoff,
			minAcceptBackoff: 2 * minAcceptBackoff,
			maxAcceptBackoff: maxAcceptBackoff,
		} {
			if got := nextAcceptBackoff(transient, previous); got != want {
				t.Errorf("retry %v after %v: got %v, want %v", cause, previous, got, want)
			}
		}
	}
	if got := nextAcceptBackoff(net.ErrClosed, minAcceptBackoff); got != 0 {
		t.Errorf("retry delay after listener closure: %v", got)
	}
}

func TestLoopbackRelayAfterClientCloseWrite(t *testing.T) {
	t.Run("late reply remains readable", func(t *testing.T) {
		client, remote, _ := halfClosedLoopbackRelay(t, 2*time.Second)
		if err := client.SetReadDeadline(time.Now().Add(100 * time.Millisecond)); err != nil {
			t.Fatal(err)
		}
		if _, err := client.Read(make([]byte, 1)); !errors.Is(err, os.ErrDeadlineExceeded) {
			t.Fatalf("client read side closed before the response: %v", err)
		}
		if err := client.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
			t.Fatal(err)
		}
		const response = "delayed reply"
		if _, err := io.WriteString(remote, response); err != nil {
			t.Fatal(err)
		}
		data := make([]byte, len(response))
		if _, err := io.ReadFull(client, data); err != nil || string(data) != response {
			t.Fatalf("half-closed tunnel returned %q, %v", data, err)
		}
	})

	t.Run("silent upstream is retired", func(t *testing.T) {
		client, _, done := halfClosedLoopbackRelay(t, 50*time.Millisecond)
		assertLoopbackReset(t, client)
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("idle drain did not retire the relay")
		}
	})
}

func TestLoopbackRelayAfterUpstreamCloseWrite(t *testing.T) {
	t.Run("upload remains writable", func(t *testing.T) {
		upstream, remote := loopbackTCPPair(t)
		client, done := startLoopbackRelayFixture(t, upstream, time.Second)
		if err := remote.CloseWrite(); err != nil {
			t.Fatal(err)
		}
		assertLoopbackClosed(t, client)

		const request = "upload after response EOF"
		if _, err := io.WriteString(client, request); err != nil {
			t.Fatal(err)
		}
		assertLoopbackPayload(t, remote, request)
		if err := client.CloseWrite(); err != nil {
			t.Fatal(err)
		}
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("relay did not exit after both directions closed")
		}
	})

	t.Run("idle upload is retired", func(t *testing.T) {
		upstream, remote := loopbackTCPPair(t)
		client, done := startLoopbackRelayFixture(t, upstream, 50*time.Millisecond)
		if err := remote.CloseWrite(); err != nil {
			t.Fatal(err)
		}
		assertLoopbackClosed(t, client)
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Fatal("idle upload did not retire the relay")
		}
	})
}

func TestLoopbackRelayResetsAfterUpstreamReadFailure(t *testing.T) {
	upstream, remote := loopbackTCPPair(t)
	client, _ := startLoopbackRelayFixture(t, upstream, time.Second)
	const response = "partial response"
	if _, err := io.WriteString(remote, response); err != nil {
		t.Fatal(err)
	}
	assertLoopbackPayload(t, client, response)
	if err := remote.SetLinger(0); err != nil {
		t.Fatal(err)
	}
	if err := remote.Close(); err != nil {
		t.Fatal(err)
	}
	assertLoopbackReset(t, client)
}

func halfClosedLoopbackRelay(t *testing.T, idle time.Duration) (*net.TCPConn, net.Conn, <-chan struct{}) {
	t.Helper()
	upstream, remote := net.Pipe()
	t.Cleanup(func() { remote.Close() })
	if err := remote.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	client, done := startLoopbackRelayFixture(t, upstream, idle)
	const request = "last bytes"
	if _, err := io.WriteString(client, request); err != nil {
		t.Fatal(err)
	}
	if err := client.CloseWrite(); err != nil {
		t.Fatal(err)
	}
	assertLoopbackPayload(t, remote, request)
	return client, remote, done
}

func startLoopbackRelayFixture(t *testing.T, upstreamConn net.Conn, idle time.Duration) (*net.TCPConn, <-chan struct{}) {
	t.Helper()
	client, server := loopbackTCPPair(t)
	upstream := &echoLoopbackRuntime{streams: map[int64]net.Conn{1: upstreamConn}}
	core := &coreInstance{runtime: upstream, streams: map[int64]*coreStream{1: {}}}
	deadline, err := newLoopbackDeadline(time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	listener := &loopback{core: core, state: listenerActive, deadline: deadline}
	done := make(chan struct{})
	go func() {
		defer close(done)
		listener.relay(server, bufio.NewReader(server), 1, idle)
	}()
	t.Cleanup(func() {
		server.Close()
		core.closeStream(1)
		<-done
	})
	return client, done
}

func loopbackTCPPair(t *testing.T) (*net.TCPConn, *net.TCPConn) {
	t.Helper()
	socket, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer socket.Close()
	client := dialLoopback(t, socket.Addr().String()).(*net.TCPConn)
	server := acceptLoopbackOrigin(t, socket)
	return client, server
}

func dialLoopback(t *testing.T, address string) net.Conn {
	t.Helper()
	conn, err := net.DialTimeout("tcp4", address, 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := conn.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	return conn
}

func assertLoopbackClosed(t *testing.T, conn net.Conn) {
	t.Helper()
	if err := conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if n, err := conn.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("expected closed listener connection, read %d and %v", n, err)
	}
}

func assertLoopbackReset(t *testing.T, conn io.Reader) {
	t.Helper()
	if n, err := conn.Read(make([]byte, 1)); n != 0 || !errors.Is(err, syscall.ECONNRESET) {
		t.Fatalf("expected loopback reset, read %d and %v", n, err)
	}
}

func assertLoopbackStatus(t *testing.T, got, want int) {
	t.Helper()
	if got != want {
		t.Fatalf("loopback status got %d, want %d", got, want)
	}
}

func openLoopbackTunnel(t *testing.T, protocol loopbackProtocol, conn net.Conn, reader *bufio.Reader, target loopbackTarget, payload string) {
	t.Helper()
	sendLoopbackConnect(t, protocol, conn, reader, target, payload)
	if protocol == loopbackHTTP {
		header, err := reader.ReadString('\n')
		if err != nil || !strings.HasPrefix(header, "HTTP/1.1 200 ") {
			t.Fatalf("HTTP tunnel response %q, %v", header, err)
		}
		if line, err := reader.ReadString('\n'); err != nil || line != "\r\n" {
			t.Fatalf("HTTP tunnel response terminator %q, %v", line, err)
		}
		return
	}
	reply := make([]byte, 10)
	if _, err := io.ReadFull(reader, reply); err != nil || string(reply) != "\x05\x00\x00\x01\x00\x00\x00\x00\x00\x00" {
		t.Fatalf("SOCKS5 tunnel response %x, %v", reply, err)
	}
}

func sendLoopbackConnect(t *testing.T, protocol loopbackProtocol, conn net.Conn, reader *bufio.Reader, target loopbackTarget, payload string) {
	t.Helper()
	if protocol == loopbackHTTP {
		authority := net.JoinHostPort(target.host, strconv.Itoa(int(target.port)))
		if _, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n%s", authority, authority, payload); err != nil {
			t.Fatal(err)
		}
		return
	}
	if _, err := conn.Write([]byte{5, 1, 0}); err != nil {
		t.Fatal(err)
	}
	method := make([]byte, 2)
	if _, err := io.ReadFull(reader, method); err != nil || string(method) != "\x05\x00" {
		t.Fatalf("SOCKS5 method %x, %v", method, err)
	}
	request := []byte{5, 1, 0}
	if ip := net.ParseIP(target.host).To4(); ip != nil {
		request = append(request, 1)
		request = append(request, ip...)
	} else {
		request = append(request, 3, byte(len(target.host)))
		request = append(request, target.host...)
	}
	request = binary.BigEndian.AppendUint16(request, target.port)
	if _, err := conn.Write(append(request, payload...)); err != nil {
		t.Fatal(err)
	}
}
