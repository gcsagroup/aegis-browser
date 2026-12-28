package main

import (
	"bufio"
	"encoding/base64"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func basicProxyAuthHeader(username, password string) string {
	return "Basic " + base64.StdEncoding.EncodeToString([]byte(username+":"+password))
}

func assertProxyAuthRequired(t *testing.T, address, request string) {
	t.Helper()
	conn := dialLoopback(t, address)
	defer conn.Close()
	if _, err := io.WriteString(conn, request); err != nil {
		t.Fatalf("write request: %v", err)
	}
	reader := bufio.NewReader(conn)
	response, err := http.ReadResponse(reader, &http.Request{Method: http.MethodConnect})
	if err != nil {
		t.Fatalf("read 407 response: %v", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusProxyAuthRequired {
		t.Fatalf("status %d, want %d", response.StatusCode, http.StatusProxyAuthRequired)
	}
	if got := response.Header.Get("Proxy-Authenticate"); got != `Basic realm="proxy"` {
		t.Fatalf("Proxy-Authenticate = %q, want %q", got, `Basic realm="proxy"`)
	}
	if !response.Close {
		t.Fatalf("response.Close = false, want true (Connection: close)")
	}
}

func TestAuthenticatedHTTPLoopbackRejectsUnauthorizedCallersWithoutDialing(t *testing.T) {
	upstream := &echoLoopbackRuntime{}
	core := &coreInstance{runtime: upstream}
	t.Cleanup(func() { core.close() })

	const user = "session-user-91a8"
	const pass = "session-pass-7c3e:with:colon"
	port := core.prepareAuthenticatedHTTPLoopback(0, user, pass)
	if port <= 0 {
		t.Fatalf("prepareAuthenticatedHTTPLoopback returned %d", port)
	}
	address := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	assertPreparedLoopbackPaused(t, address)
	if status := core.activateLoopback(time.Minute); status != statusOK {
		t.Fatalf("activateLoopback returned %d", status)
	}

	unauthorizedRequests := []struct {
		name    string
		request string
	}{
		{
			name:    "connect-missing-auth",
			request: "CONNECT origin.example:443 HTTP/1.1\r\nHost: origin.example:443\r\n\r\n",
		},
		{
			name:    "get-missing-auth",
			request: "GET http://origin.example/check HTTP/1.1\r\nHost: origin.example\r\n\r\n",
		},
		{
			name:    "options-max-forwards-zero-missing-auth",
			request: "OPTIONS http://origin.example HTTP/1.1\r\nHost: origin.example\r\nMax-Forwards: 0\r\n\r\n",
		},
		{
			name: "connect-wrong-password",
			request: fmt.Sprintf(
				"CONNECT origin.example:443 HTTP/1.1\r\nHost: origin.example:443\r\nProxy-Authorization: %s\r\n\r\n",
				basicProxyAuthHeader(user, "wrong-secret"),
			),
		},
		{
			name: "connect-wrong-username",
			request: fmt.Sprintf(
				"CONNECT origin.example:443 HTTP/1.1\r\nHost: origin.example:443\r\nProxy-Authorization: %s\r\n\r\n",
				basicProxyAuthHeader("other-app", pass),
			),
		},
		{
			name:    "connect-wrong-scheme",
			request: "CONNECT origin.example:443 HTTP/1.1\r\nHost: origin.example:443\r\nProxy-Authorization: Bearer token\r\n\r\n",
		},
		{
			name:    "connect-malformed-base64",
			request: "CONNECT origin.example:443 HTTP/1.1\r\nHost: origin.example:443\r\nProxy-Authorization: Basic !!!not-base64!!!\r\n\r\n",
		},
		{
			name: "connect-duplicate-proxy-authorization",
			request: fmt.Sprintf(
				"CONNECT origin.example:443 HTTP/1.1\r\nHost: origin.example:443\r\nProxy-Authorization: %s\r\nProxy-Authorization: %s\r\n\r\n",
				basicProxyAuthHeader(user, pass),
				basicProxyAuthHeader(user, pass),
			),
		},
	}

	for _, tc := range unauthorizedRequests {
		t.Run(tc.name, func(t *testing.T) {
			assertProxyAuthRequired(t, address, tc.request)
		})
	}

	upstream.mu.Lock()
	dialCount := len(upstream.dials)
	upstream.mu.Unlock()
	if dialCount != 0 {
		t.Fatalf("unauthorized callers triggered %d upstream dials, want 0", dialCount)
	}
}

func TestAuthenticatedHTTPLoopbackAdmitsValidConnectAndStripsForwardedAuth(t *testing.T) {
	t.Run("connect-case-insensitive-basic-scheme", func(t *testing.T) {
		upstream := &echoLoopbackRuntime{}
		core := &coreInstance{runtime: upstream}
		t.Cleanup(func() { core.close() })

		const user = "aegis-u1"
		const pass = "secret-p1"
		port := core.prepareAuthenticatedHTTPLoopback(0, user, pass)
		if port <= 0 {
			t.Fatalf("prepareAuthenticatedHTTPLoopback returned %d", port)
		}
		if status := core.activateLoopback(time.Minute); status != statusOK {
			t.Fatalf("activateLoopback returned %d", status)
		}
		address := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))

		conn := dialLoopback(t, address)
		defer conn.Close()
		token := base64.StdEncoding.EncodeToString([]byte(user + ":" + pass))
		const payload = "authenticated tunnel bytes"
		req := fmt.Sprintf(
			"CONNECT api.example:443 HTTP/1.1\r\nHost: api.example:443\r\nProxy-Authorization: basic %s\r\n\r\n%s",
			token, payload,
		)
		if _, err := io.WriteString(conn, req); err != nil {
			t.Fatalf("write CONNECT: %v", err)
		}
		reader := bufio.NewReader(conn)
		statusLine, err := reader.ReadString('\n')
		if err != nil || !strings.HasPrefix(statusLine, "HTTP/1.1 200 ") {
			t.Fatalf("CONNECT status = %q, err = %v", statusLine, err)
		}
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				t.Fatalf("read CONNECT response headers: %v", err)
			}
			if line == "\r\n" {
				break
			}
		}
		got := make([]byte, len(payload))
		if _, err := io.ReadFull(reader, got); err != nil || string(got) != payload {
			t.Fatalf("tunnel echoed %q, %v", got, err)
		}
		upstream.mu.Lock()
		dials := append([]loopbackTarget(nil), upstream.dials...)
		upstream.mu.Unlock()
		if len(dials) != 1 || dials[0] != (loopbackTarget{host: "api.example", port: 443}) {
			t.Fatalf("dials = %v, want api.example:443", dials)
		}
	})

	t.Run("forward-http-strips-local-proxy-authorization", func(t *testing.T) {
		var mu sync.Mutex
		var originSeenAuth string
		var originSeenPath string
		runtime := &interceptHTTPRuntime{
			handle: func(peer net.Conn) {
				defer peer.Close()
				req, err := http.ReadRequest(bufio.NewReader(peer))
				if err != nil {
					return
				}
				mu.Lock()
				originSeenAuth = req.Header.Get("Proxy-Authorization")
				originSeenPath = req.URL.RequestURI()
				mu.Unlock()
				io.WriteString(peer, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
			},
		}
		core := &coreInstance{runtime: runtime}
		t.Cleanup(func() { core.close() })

		const user = "aegis-u2"
		const pass = "secret-p2"
		port := core.prepareAuthenticatedHTTPLoopback(0, user, pass)
		if port <= 0 {
			t.Fatalf("prepareAuthenticatedHTTPLoopback returned %d", port)
		}
		if status := core.activateLoopback(time.Minute); status != statusOK {
			t.Fatalf("activateLoopback returned %d", status)
		}
		address := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))

		conn := dialLoopback(t, address)
		defer conn.Close()
		req := fmt.Sprintf(
			"GET http://origin.example/hello?k=1 HTTP/1.1\r\nHost: origin.example\r\nProxy-Authorization: %s\r\n\r\n",
			basicProxyAuthHeader(user, pass),
		)
		if _, err := io.WriteString(conn, req); err != nil {
			t.Fatalf("write GET: %v", err)
		}
		resp, err := http.ReadResponse(bufio.NewReader(conn), &http.Request{Method: http.MethodGet})
		if err != nil {
			t.Fatalf("read GET response: %v", err)
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != http.StatusOK || string(body) != "ok" {
			t.Fatalf("response = %d %q, want 200 ok", resp.StatusCode, body)
		}
		mu.Lock()
		defer mu.Unlock()
		if originSeenAuth != "" {
			t.Fatalf("origin received Proxy-Authorization = %q, want empty", originSeenAuth)
		}
		if originSeenPath != "/hello?k=1" {
			t.Fatalf("origin path = %q, want /hello?k=1", originSeenPath)
		}
	})
}

func TestAuthenticatedHTTPLoopbackValidatesCredentialsAndWipesOnRevoke(t *testing.T) {
	badCases := []struct {
		name string
		user string
		pass string
	}{
		{"empty-user", "", "secret"},
		{"empty-pass", "user", ""},
		{"colon-in-user", "bad:user", "secret"},
		{"cr-in-user", "bad\ruser", "secret"},
		{"lf-in-pass", "user", "bad\npass"},
		{"nul-in-pass", "user", "bad\x00pass"},
		{"del-in-user", "bad\x7fuser", "secret"},
		{"too-long-user", strings.Repeat("a", maxLoopbackBasicAuthComponent+1), "secret"},
		{"too-long-pass", "user", strings.Repeat("b", maxLoopbackBasicAuthComponent+1)},
		{"invalid-utf8-pass", "user", string([]byte{0xff, 0xfe})},
	}
	for _, tc := range badCases {
		t.Run(tc.name, func(t *testing.T) {
			core := &coreInstance{runtime: &echoLoopbackRuntime{}}
			t.Cleanup(func() { core.close() })
			if got := core.prepareAuthenticatedHTTPLoopback(0, tc.user, tc.pass); got != statusInvalid {
				t.Fatalf("prepareAuthenticatedHTTPLoopback(%q) = %d, want %d", tc.name, got, statusInvalid)
			}
		})
	}

	t.Run("socks5-rejects-basic-auth", func(t *testing.T) {
		core := &coreInstance{runtime: &echoLoopbackRuntime{}}
		t.Cleanup(func() { core.close() })
		if got := core.prepareLoopbackWithAuth(loopbackSOCKS5, 0, []byte("user:pass")); got != statusInvalid {
			t.Fatalf("prepareLoopbackWithAuth(SOCKS5) = %d, want %d", got, statusInvalid)
		}
	})

	t.Run("revoke-wipes-credentials-and-blocks-valid-caller", func(t *testing.T) {
		core := &coreInstance{runtime: &echoLoopbackRuntime{}}
		t.Cleanup(func() { core.close() })
		port := core.prepareAuthenticatedHTTPLoopback(0, "u", "p")
		if port <= 0 {
			t.Fatalf("prepare returned %d", port)
		}
		if status := core.activateLoopback(time.Minute); status != statusOK {
			t.Fatalf("activate returned %d", status)
		}
		address := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
		assertLoopbackStatus(t, core.revokeLoopback(), statusOK)
		core.listener.mu.Lock()
		remainingAuth := len(core.listener.basicAuth)
		core.listener.mu.Unlock()
		if remainingAuth != 0 {
			t.Fatalf("basicAuth retained %d bytes after revoke, want 0", remainingAuth)
		}
		assertLoopbackClosed(t, dialLoopback(t, address))
	})
}

type interceptHTTPRuntime struct {
	mu      sync.Mutex
	streams map[int64]net.Conn
	nextID  int64
	handle  func(peer net.Conn)
}

func (*interceptHTTPRuntime) Start(string) error { return nil }
func (*interceptHTTPRuntime) IsRunning() bool    { return true }
func (r *interceptHTTPRuntime) Dial(string, int) (int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.streams == nil {
		r.streams = make(map[int64]net.Conn)
	}
	r.nextID++
	id := r.nextID
	client, peer := net.Pipe()
	r.streams[id] = client
	go r.handle(peer)
	return id, nil
}
func (r *interceptHTTPRuntime) Read(id int64, limit int) ([]byte, error) {
	r.mu.Lock()
	conn := r.streams[id]
	r.mu.Unlock()
	if conn == nil {
		return nil, net.ErrClosed
	}
	buf := make([]byte, limit)
	n, err := conn.Read(buf)
	return buf[:n], err
}
func (r *interceptHTTPRuntime) Write(id int64, data []byte) error {
	r.mu.Lock()
	conn := r.streams[id]
	r.mu.Unlock()
	if conn == nil {
		return net.ErrClosed
	}
	_, err := conn.Write(data)
	return err
}
func (r *interceptHTTPRuntime) CloseStream(id int64) {
	r.mu.Lock()
	conn := r.streams[id]
	delete(r.streams, id)
	r.mu.Unlock()
	if conn != nil {
		conn.Close()
	}
}
func (r *interceptHTTPRuntime) Stop() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, conn := range r.streams {
		conn.Close()
	}
	r.streams = nil
	return nil
}
