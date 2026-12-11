package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"syscall"
	"testing"
	"time"

	embeddedcore "aegis.browser/ios/embeddedcore"
)

func TestOwnedLoopbackThroughVLESS(t *testing.T) {
	for name, protocol := range map[string]loopbackProtocol{"HTTP": loopbackHTTP, "SOCKS5": loopbackSOCKS5} {
		t.Run(name, func(t *testing.T) {
			const identity = "12345678-1234-1234-1234-123456789abc"
			const request = "owned loopback request"
			const response = "controlled origin response"

			origin, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer origin.Close()
			originAddr := origin.Addr().(*net.TCPAddr)
			directTarget, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer directTarget.Close()
			directAddr := directTarget.Addr().(*net.TCPAddr)
			node, nodePort := startLoopbackVLESSNode(t, identity, originAddr, directAddr.Port)

			core, listenerAddr := startVLESSLoopback(t, nodePort, identity, protocol)

			// Only the node knows where to deliver this reserved test name.
			target := loopbackTarget{host: "origin.invalid", port: 443}
			clientFirst := dialLoopback(t, listenerAddr)
			clientFirstReader := bufio.NewReader(clientFirst)
			// A client may wait for the local CONNECT reply before sending data.
			openLoopbackTunnel(t, protocol, clientFirst, clientFirstReader, target, "")
			if _, err = io.WriteString(clientFirst, request); err != nil {
				t.Fatal(err)
			}
			clientFirstPeer := acceptLoopbackOrigin(t, origin)
			assertLoopbackPayload(t, clientFirstPeer, request)
			if _, err = io.WriteString(clientFirstPeer, response); err != nil {
				t.Fatal(err)
			}
			assertLoopbackPayload(t, clientFirstReader, response)

			serverFirst := dialLoopback(t, listenerAddr)
			serverFirstReader := bufio.NewReader(serverFirst)
			openLoopbackTunnel(t, protocol, serverFirst, serverFirstReader, target, "")
			serverFirstPeer := acceptLoopbackOrigin(t, origin)
			if _, err = io.WriteString(serverFirstPeer, response); err != nil {
				t.Fatal(err)
			}
			assertLoopbackPayload(t, serverFirstReader, response)
			if _, err = io.WriteString(serverFirst, request); err != nil {
				t.Fatal(err)
			}
			assertLoopbackPayload(t, serverFirstPeer, request)

			assertLoopbackStatus(t, core.revokeLoopback(), statusOK)
			assertLoopbackReset(t, clientFirstReader)
			assertLoopbackReset(t, serverFirstReader)
			assertLoopbackClosed(t, clientFirstPeer)
			assertLoopbackClosed(t, serverFirstPeer)
			assertLoopbackClosed(t, dialLoopback(t, listenerAddr))
			_, secondListenerAddr := startVLESSLoopback(t, nodePort, identity, protocol)
			numericTarget := loopbackTarget{host: directAddr.IP.String(), port: uint16(directAddr.Port)}
			online := dialLoopback(t, secondListenerAddr)
			openLoopbackTunnel(t, protocol, online, bufio.NewReader(online), numericTarget, request)
			onlinePeer := acceptLoopbackOrigin(t, origin)
			assertLoopbackPayload(t, onlinePeer, request)
			assertNoLoopbackConnection(t, directTarget)
			online.Close()
			onlinePeer.Close()
			if err = node.Stop(); err != nil {
				t.Fatal(err)
			}

			// Repeat the same request while the node is offline. The origin
			// still accepts TCP, so a direct dial would reach it.
			offline := dialLoopback(t, secondListenerAddr)
			if err = offline.SetReadDeadline(time.Now().Add(6 * time.Second)); err != nil {
				t.Fatal(err)
			}
			offlineReader := bufio.NewReader(offline)
			sendLoopbackConnect(t, protocol, offline, offlineReader, numericTarget, request)
			if _, err = io.Copy(io.Discard, offlineReader); err != nil && !errors.Is(err, syscall.ECONNRESET) {
				t.Fatalf("local request did not terminate with the node offline: %v", err)
			}
			assertNoLoopbackConnection(t, origin)
			assertNoLoopbackConnection(t, directTarget)
		})
	}
}

func startVLESSLoopback(t *testing.T, nodePort int, identity string, protocol loopbackProtocol) (*coreInstance, string) {
	t.Helper()
	config := fmt.Sprintf(`{
		"outbounds":[{"protocol":"vless","settings":{"vnext":[
			{"address":"127.0.0.1","port":%d,"users":[{"id":%q,"encryption":"none"}]}
		]}}]
	}`, nodePort, identity)
	var registry coreRegistry
	id := registry.create()
	t.Cleanup(func() { registry.close(id) })
	core := registry.lookup(id)
	assertLoopbackStatus(t, core.start([]byte(config)), statusOK)
	port := core.prepareLoopback(protocol, 0)
	if port <= 0 {
		t.Fatalf("could not reserve local listener: %d", port)
	}
	assertLoopbackStatus(t, core.activateLoopback(time.Minute), statusOK)
	return core, net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
}

func assertNoLoopbackConnection(t *testing.T, listener *net.TCPListener) {
	t.Helper()
	if err := listener.SetDeadline(time.Now().Add(100 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if conn, err := listener.AcceptTCP(); err == nil {
		conn.Close()
		t.Fatalf("unexpected connection received by %s", listener.Addr())
	} else if !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("checking for unexpected connections on %s: %v", listener.Addr(), err)
	}
}

func acceptLoopbackOrigin(t *testing.T, origin *net.TCPListener) *net.TCPConn {
	t.Helper()
	if err := origin.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	peer, err := origin.AcceptTCP()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { peer.Close() })
	if err := peer.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	return peer
}

func startLoopbackVLESSNode(t *testing.T, identity string, origin *net.TCPAddr, numericTargetPort int) (*embeddedcore.Runtime, int) {
	t.Helper()
	node := embeddedcore.NewRuntime()
	t.Cleanup(func() { node.Stop() })
	// The pinned Xray TCP listener requires an explicit port. Retry only an
	// intervening bind collision between selecting that port and starting it.
	for attempt := 0; attempt < 3; attempt++ {
		socket, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			t.Fatal(err)
		}
		port := socket.Addr().(*net.TCPAddr).Port
		if err = socket.Close(); err != nil {
			t.Fatal(err)
		}
		config := fmt.Sprintf(`{
			"inbounds":[{"protocol":"vless","listen":"127.0.0.1","port":%d,
				"settings":{"decryption":"none","clients":[{"id":%q}]}}],
			"outbounds":[
				{"tag":"reject","protocol":"blackhole"},
				{"tag":"origin","protocol":"freedom","settings":{"redirect":%q,
					"finalRules":[{"action":"allow","ip":["127.0.0.1/32"]},{"action":"block"}]}}
			],
			"routing":{"domainStrategy":"AsIs","rules":[
				{"type":"field","domain":["full:origin.invalid"],"port":"443","outboundTag":"origin"},
				{"type":"field","ip":["127.0.0.1/32"],"port":%q,"outboundTag":"origin"}
			]},
			"log":{"loglevel":"none","access":"none","error":"none"}
		}`, port, identity, origin.String(), strconv.Itoa(numericTargetPort))
		if err = node.Start(config); err == nil {
			return node, port
		}
		if !errors.Is(err, syscall.EADDRINUSE) {
			t.Fatal(err)
		}
	}
	t.Fatal("could not reserve a port for the VLESS fixture")
	return nil, 0
}

func assertLoopbackPayload(t *testing.T, reader io.Reader, expected string) {
	t.Helper()
	payload := make([]byte, len(expected))
	if _, err := io.ReadFull(reader, payload); err != nil || string(payload) != expected {
		t.Fatalf("received %q, want %q: %v", payload, expected, err)
	}
}
