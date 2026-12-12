package main

import (
	"bufio"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestHTTPForwardThroughVLESS(t *testing.T) {
	core, address, origin, directTarget, stopNode := startHTTPForwardFixture(t)
	const target = "http://origin.invalid:443/path%2Fsegment?q=1"
	client := dialLoopback(t, address)
	clientReader := bufio.NewReader(client)
	writeHTTPFixture(t, client, "POST "+target+" HTTP/1.1\r\n"+
		"Host: wrong.invalid\r\nConnection: keep-alive, X-Client-Hop\r\nX-Client-Hop: discard\r\n"+
		"Proxy-Authorization: synthetic\r\nProxy-Connection: keep-alive\r\n"+
		"Via: 1.0 client-hop\r\n"+
		"Expect: 100-continue\r\nTransfer-Encoding: chunked\r\nTrailer: X-Client-Trailer\r\n\r\n")
	readHTTPFixtureResponse(t, clientReader, http.StatusContinue)
	writeHTTPFixture(t, client, "5\r\nhello\r\n0\r\nX-Client-Trailer: discard\r\n\r\n"+
		"GET http://origin.invalid:443/pipelined HTTP/1.1\r\nHost: origin.invalid:443\r\n\r\n")

	peer := acceptLoopbackOrigin(t, origin)
	originReader := bufio.NewReader(peer)
	request := readHTTPFixtureRequest(t, originReader, http.MethodPost, "origin.invalid:443", "/path%2Fsegment?q=1", "hello")
	for _, name := range []string{"X-Client-Hop", "Proxy-Authorization", "Proxy-Connection", "Expect", "User-Agent"} {
		if request.Header.Get(name) != "" {
			t.Errorf("origin received %s", name)
		}
	}
	if len(request.Trailer) != 0 {
		t.Errorf("origin received trailers: %v", request.Trailer)
	}
	if got := strings.Join(request.Header.Values("Via"), ", "); got != "1.0 client-hop, 1.1 aegis-loopback" {
		t.Errorf("origin Via %q", got)
	}
	writeHTTPFixture(t, peer, "HTTP/1.1 103 Early Hints\r\nLink: </hint>\r\n\r\n"+
		"HTTP/1.1 201 Created\r\nConnection: close, X-Origin-Hop\r\nX-Origin-Hop: discard\r\n"+
		"Proxy-Authenticate: synthetic\r\nProxy-Authentication-Info: synthetic\r\nVia: 1.0 origin-hop\r\nX-End-To-End: retain\r\n"+
		"Transfer-Encoding: chunked\r\nTrailer: X-Origin-Trailer\r\n\r\n"+
		"5\r\nworld\r\n0\r\nX-Origin-Trailer: discard\r\n\r\n")
	hints := readBodylessHTTPFixtureResponse(t, clientReader, http.StatusEarlyHints)
	if hints.Header.Get("Link") != "</hint>" {
		t.Fatalf("early hints lost Link: %v", hints.Header)
	}
	response := readHTTPFixtureResponse(t, clientReader, http.StatusCreated)
	assertLoopbackPayload(t, response.Body, "world")
	if rest, err := io.ReadAll(response.Body); len(rest) != 0 || err != nil {
		t.Fatalf("response tail %q, %v", rest, err)
	}
	if !response.Close || response.Header.Get("X-End-To-End") != "retain" ||
		response.Header.Get("X-Origin-Hop") != "" || response.Header.Get("Proxy-Authenticate") != "" ||
		response.Header.Get("Proxy-Authentication-Info") != "" || len(response.Trailer) != 0 {
		t.Fatalf("unexpected forwarded response metadata: headers %v trailers %v close %v", response.Header, response.Trailer, response.Close)
	}
	if got := strings.Join(response.Header.Values("Via"), ", "); got != "1.0 origin-hop, 1.1 aegis-loopback" {
		t.Errorf("client Via %q", got)
	}
	if err := peer.SetReadDeadline(time.Now().Add(100 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if _, err := originReader.Peek(1); err != io.EOF && !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("unexpected data after the first exchange: %v", err)
	}
	if err := peer.Close(); err != nil {
		t.Fatal(err)
	}

	// A different listening socket is the direct destination. Only the node
	// can deliver its requests to origin, which closes before a final response.
	authority := directTarget.Addr().String()
	raw := "PATCH http://" + authority + "/once HTTP/1.1\r\nHost: " + authority + "\r\nContent-Length: 4\r\n\r\nonce"
	client = dialLoopback(t, address)
	writeHTTPFixture(t, client, raw)
	peer = acceptLoopbackOrigin(t, origin)
	readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodPatch, authority, "/once", "once")
	if err := peer.Close(); err != nil {
		t.Fatal(err)
	}
	readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusBadGateway)
	assertNoLoopbackConnection(t, origin)
	assertNoLoopbackConnection(t, directTarget)

	stopNode()
	client = dialLoopback(t, address)
	writeHTTPFixture(t, client, raw)
	readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusBadGateway)
	assertNoLoopbackConnection(t, origin)
	assertNoLoopbackConnection(t, directTarget)
	assertLoopbackStatus(t, core.revokeLoopback(), statusOK)
	assertLoopbackClosed(t, dialLoopback(t, address))
}

func TestHTTPForwardReturnsEarlyFinalResponse(t *testing.T) {
	_, address, origin, _, _ := startHTTPForwardFixture(t)
	client := dialLoopback(t, address)
	writeHTTPFixture(t, client, "POST http://origin.invalid:443/reject HTTP/1.1\r\nHost: origin.invalid:443\r\nContent-Length: 1048576\r\n\r\n"+strings.Repeat("a", 4096))
	peer := acceptLoopbackOrigin(t, origin)
	originReader := bufio.NewReader(peer)
	request, err := http.ReadRequest(originReader)
	if err != nil || request.ContentLength != 1048576 {
		t.Fatalf("origin could not read headers before upload: %v", err)
	}
	upload := make(chan struct{})
	go func() {
		io.WriteString(client, strings.Repeat("a", 128<<10))
		close(upload)
	}()
	t.Cleanup(func() { client.Close(); <-upload })
	writeHTTPFixture(t, peer, "HTTP/1.1 413 Content Too Large\r\nContent-Length: 6\r\n\r\ndenied")
	response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusRequestEntityTooLarge)
	assertLoopbackPayload(t, response.Body, "denied")
	assertLoopbackClosed(t, client)
	// The origin can still receive body bytes that were already in flight.
	if n, err := io.Copy(io.Discard, originReader); n >= request.ContentLength || err != nil {
		t.Fatalf("origin received %d bytes after early response, %v", n, err)
	}
}

func TestHTTPForwardReframesLargeResponseForHTTP10(t *testing.T) {
	_, address, origin, _, _ := startHTTPForwardFixture(t)
	client := dialLoopback(t, address)
	cookie := strings.Repeat("b", 12<<10)
	writeHTTPFixture(t, client, "POST http://origin.invalid:443/legacy HTTP/1.0\r\nCookie: "+cookie+
		"\r\nExpect: 100-continue\r\nContent-Length: 4\r\n\r\nbody")
	peer := acceptLoopbackOrigin(t, origin)
	request := readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodPost, "origin.invalid:443", "/legacy", "body")
	if request.Header.Get("Cookie") != cookie || request.Header.Get("Expect") != "" {
		t.Fatal("forwarded HTTP/1.0 request lost its cookie or retained Expect")
	}
	longField := strings.Repeat("a", 12<<10)
	writeHTTPFixture(t, peer, "HTTP/1.1 103 Early Hints\r\nLink: </hint>\r\n\r\n"+
		"HTTP/1.1 200 OK\r\nX-Large: "+longField+"\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n")
	response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusOK)
	if response.Proto != "HTTP/1.0" || len(response.TransferEncoding) != 0 || response.Header.Get("X-Large") != longField {
		t.Fatalf("HTTP/1.0 response framing %s, transfer encoding %v, large field length %d",
			response.Proto, response.TransferEncoding, len(response.Header.Get("X-Large")))
	}
	body, err := io.ReadAll(response.Body)
	if err != nil || string(body) != "hello" {
		t.Fatalf("HTTP/1.0 response body %q, %v", body, err)
	}
}

func TestHTTPForwardStreamsSuccessfulResponseDuringUpload(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 500*time.Millisecond, 3*time.Second)
	writeHTTPFixture(t, client, "POST http://origin.invalid/duplex HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 4\r\n\r\nda")
	request, err := http.ReadRequest(bufio.NewReader(peer))
	if err != nil {
		t.Fatal(err)
	}
	assertLoopbackPayload(t, request.Body, "da")
	writeHTTPFixture(t, peer, "HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nre")
	response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusOK)
	assertLoopbackPayload(t, response.Body, "re")
	time.Sleep(750 * time.Millisecond)
	writeHTTPFixture(t, peer, "ad")
	assertLoopbackPayload(t, response.Body, "ad")
	writeHTTPFixture(t, client, "ta")
	assertLoopbackPayload(t, request.Body, "ta")
	writeHTTPFixture(t, peer, "er")
	assertLoopbackPayload(t, response.Body, "er")
}

func TestHTTPForwardFinishesUploadAfterEarlySuccess(t *testing.T) {
	core, address, origin, _, _ := startHTTPForwardFixture(t)
	client := dialLoopback(t, address)
	writeHTTPFixture(t, client, "POST http://origin.invalid:443/accepted HTTP/1.1\r\nHost: origin.invalid:443\r\nContent-Length: 131074\r\n\r\nda")
	peer := acceptLoopbackOrigin(t, origin)
	if err := peer.SetReadDeadline(time.Now().Add(6 * time.Second)); err != nil {
		t.Fatal(err)
	}
	request, err := http.ReadRequest(bufio.NewReader(peer))
	if err != nil {
		t.Fatal(err)
	}
	assertLoopbackPayload(t, request.Body, "da")
	writeHTTPFixture(t, peer, "HTTP/1.1 202 Accepted\r\nContent-Length: 2\r\n\r\nok")
	reader := bufio.NewReader(client)
	response := readHTTPFixtureResponse(t, reader, http.StatusAccepted)
	assertLoopbackPayload(t, response.Body, "ok")
	if _, err := reader.Peek(1); err != io.EOF {
		t.Fatalf("client response direction remained open: %v", err)
	}
	rest := strings.Repeat("b", 128<<10)
	writeHTTPFixture(t, client, rest)
	// Keep the origin open longer than the former fixed drain deadline.
	time.Sleep(2200 * time.Millisecond)
	core.streamsMu.Lock()
	activeStreams := len(core.streams)
	core.streamsMu.Unlock()
	if activeStreams != 1 {
		t.Fatalf("Access closed the stream before the origin drained the upload: %d active streams", activeStreams)
	}
	body, err := io.ReadAll(request.Body)
	if err != nil || string(body) != rest {
		t.Fatalf("origin received %d remaining upload bytes, %v", len(body), err)
	}
	if err := peer.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestHTTPForwardBoundsOriginDrain(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 3*time.Second, 500*time.Millisecond)
	writeHTTPFixture(t, client, "POST http://origin.invalid/accepted HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 4\r\n\r\ndata")
	origin := bufio.NewReader(peer)
	readHTTPFixtureRequest(t, origin, http.MethodPost, "origin.invalid", "/accepted", "data")
	writeHTTPFixture(t, peer, "HTTP/1.1 204 No Content\r\n\r\n")
	readBodylessHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusNoContent)
	if err := peer.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	assertForwardPipeClosed(t, peer)
}

func TestHTTPForwardOriginDrainIgnoresTrickleAndCapsSlots(t *testing.T) {
	t.Run("trailing origin trickle does not extend drain", func(t *testing.T) {
		client, peer := startTimedHTTPForward(t, 3*time.Second, 300*time.Millisecond)
		writeHTTPFixture(t, client, "POST http://origin.invalid/accepted HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 4\r\n\r\ndata")
		origin := bufio.NewReader(peer)
		readHTTPFixtureRequest(t, origin, http.MethodPost, "origin.invalid", "/accepted", "data")
		writeHTTPFixture(t, peer, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
		response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusOK)
		assertLoopbackPayload(t, response.Body, "ok")

		started := time.Now()
		for {
			time.Sleep(80 * time.Millisecond)
			if _, err := peer.Write([]byte("x")); err != nil {
				break
			}
			if time.Since(started) > 2*time.Second {
				t.Fatal("trailing origin trickle extended post-response drain")
			}
		}
	})

	t.Run("concurrent origin drains are capped below listener capacity", func(t *testing.T) {
		var listener loopback
		for range maxForwardOriginDrains {
			if !listener.acquireOriginDrain() {
				t.Fatal("expected origin drain slot within budget")
			}
		}
		if listener.acquireOriginDrain() {
			t.Fatal("origin drain budget exceeded maxForwardOriginDrains")
		}
		listener.releaseOriginDrain()
		if !listener.acquireOriginDrain() {
			t.Fatal("released origin drain slot was not reusable")
		}
	})
}

func TestHTTPForwardKeepsUploadingDuringAnErrorResponse(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 3*time.Second, 3*time.Second)
	writeHTTPFixture(t, client, "POST http://origin.invalid/diagnosis HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 4\r\n\r\nda")
	request, err := http.ReadRequest(bufio.NewReader(peer))
	if err != nil {
		t.Fatal(err)
	}
	assertLoopbackPayload(t, request.Body, "da")
	writeHTTPFixture(t, peer, "HTTP/1.1 422 Unprocessable Content\r\nContent-Length: 4\r\n\r\n")
	response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusUnprocessableEntity)
	writeHTTPFixture(t, client, "ta")
	assertLoopbackPayload(t, request.Body, "ta")
	writeHTTPFixture(t, peer, "diag")
	assertLoopbackPayload(t, response.Body, "diag")
}

func TestHTTPForwardPreservesExplicitZeroLength(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 3*time.Second, 3*time.Second)
	writeHTTPFixture(t, client, "PROPFIND http://build_cache.example/dav HTTP/1.1\r\nHost: build_cache.example\r\nContent-Length: 0\r\n\r\n")
	request := readHTTPFixtureRequest(t, bufio.NewReader(peer), "PROPFIND", "build_cache.example", "/dav", "")
	if lengths := request.Header.Values("Content-Length"); len(lengths) != 1 || lengths[0] != "0" {
		t.Fatalf("origin Content-Length: %v", lengths)
	}
	writeHTTPFixture(t, peer, "HTTP/1.1 204 No Content\r\n\r\n")
	readBodylessHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusNoContent)
}

func TestHTTPForwardKeepsDownloadingWhenUploadStopsAfterSuccess(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 3*time.Second, 3*time.Second)
	writeHTTPFixture(t, client, "POST http://origin.invalid/accepted HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 4\r\n\r\nda")
	request, err := http.ReadRequest(bufio.NewReader(peer))
	if err != nil {
		t.Fatal(err)
	}
	assertLoopbackPayload(t, request.Body, "da")
	writeHTTPFixture(t, peer, "HTTP/1.1 202 Accepted\r\nContent-Length: 4\r\n\r\nok")
	response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusAccepted)
	assertLoopbackPayload(t, response.Body, "ok")
	if err := client.(*net.TCPConn).CloseWrite(); err != nil {
		t.Fatal(err)
	}
	// Let the upload goroutine observe EOF before sending the rest of the response.
	time.Sleep(50 * time.Millisecond)
	writeHTTPFixture(t, peer, "ay")
	assertLoopbackPayload(t, response.Body, "ay")
}

func TestHTTPForwardBoundsIdleUploadAfterEarlySuccess(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 500*time.Millisecond, 3*time.Second)
	writeHTTPFixture(t, client, "POST http://origin.invalid/accepted HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 4\r\n\r\nda")
	request, err := http.ReadRequest(bufio.NewReader(peer))
	if err != nil {
		t.Fatal(err)
	}
	assertLoopbackPayload(t, request.Body, "da")
	writeHTTPFixture(t, peer, "HTTP/1.1 204 No Content\r\n\r\n")
	readBodylessHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusNoContent)
	if err := peer.SetReadDeadline(time.Now().Add(1500 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	assertForwardPipeClosed(t, peer)
}

func TestHTTPForwardRejectsInvalidOriginHead(t *testing.T) {
	for name, header := range map[string]string{
		"HTTP/1.0 transfer coding":    "HTTP/1.0 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n",
		"transfer coding with length": "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 0\r\n\r\n0\r\n\r\n",
		"invalid status":              "HTTP/1.1 700 Invalid\r\nContent-Length: 0\r\n\r\n",
	} {
		t.Run(name, func(t *testing.T) {
			client, peer := startTimedHTTPForward(t, 3*time.Second, 3*time.Second)
			writeHTTPFixture(t, client, "GET http://origin.invalid/bad HTTP/1.1\r\nHost: origin.invalid\r\n\r\n")
			readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodGet, "origin.invalid", "/bad", "")
			writeHTTPFixture(t, peer, header)
			readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusBadGateway)
		})
	}
}

type recordedHTTPWrites []string

func (writes *recordedHTTPWrites) Write(p []byte) (int, error) {
	*writes = append(*writes, string(p))
	return len(p), nil
}

func TestHTTPForwardBatchesOnlyRequestHeaders(t *testing.T) {
	var upstream recordedHTTPWrites
	writer := &httpHeadWriter{destination: &upstream}
	for _, part := range []string{"POST / HTTP/1.1\r\n", "Content-Length: 4\r\n\r", "\n", "da", "ta"} {
		writeHTTPFixture(t, writer, part)
	}
	want := []string{"POST / HTTP/1.1\r\nContent-Length: 4\r\n\r\n", "da", "ta"}
	if len(upstream) != len(want) {
		t.Fatalf("origin received writes %q", upstream)
	}
	for index := range want {
		if upstream[index] != want[index] {
			t.Fatalf("origin write %d = %q, want %q", index, upstream[index], want[index])
		}
	}
}

func TestHTTPForwardRejectsMalformedClientBody(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 3*time.Second, 3*time.Second)
	writeHTTPFixture(t, client, "POST http://origin.invalid/bad HTTP/1.1\r\nHost: origin.invalid\r\nTransfer-Encoding: chunked\r\n\r\n")
	if _, err := http.ReadRequest(bufio.NewReader(peer)); err != nil {
		t.Fatal(err)
	}
	writeHTTPFixture(t, client, "z\r\n")
	readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusBadRequest)
	assertForwardPipeClosed(t, peer)
}

func TestHTTPForwardIdlePhases(t *testing.T) {
	t.Run("incomplete upload", func(t *testing.T) {
		client, peer := startTimedHTTPForward(t, 500*time.Millisecond, 3*time.Second)
		writeHTTPFixture(t, client, "POST http://origin.invalid/slow HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 10\r\n\r\n")
		if _, err := http.ReadRequest(bufio.NewReader(peer)); err != nil {
			t.Fatal(err)
		}
		if n, err := client.Read(make([]byte, 1)); n != 0 || !errors.Is(err, syscall.ECONNRESET) {
			t.Fatalf("stalled upload read %d bytes and %v", n, err)
		}
		assertForwardPipeClosed(t, peer)
	})
	t.Run("completed upload", func(t *testing.T) {
		client, peer := startTimedHTTPForward(t, 500*time.Millisecond, 3*time.Second)
		writeHTTPFixture(t, client, "PUT http://origin.invalid/wait HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 3\r\n\r\nput")
		readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodPut, "origin.invalid", "/wait", "put")
		time.Sleep(750 * time.Millisecond)
		writeHTTPFixture(t, peer, "HTTP/1.1 204 No Content\r\n\r\n")
		readBodylessHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusNoContent)
	})
	t.Run("upload progress extends the idle budget", func(t *testing.T) {
		client, peer := startTimedHTTPForward(t, 600*time.Millisecond, 3*time.Second)
		writeHTTPFixture(t, client, "POST http://origin.invalid/progress HTTP/1.1\r\nHost: origin.invalid\r\nContent-Length: 4\r\n\r\n")
		request, err := http.ReadRequest(bufio.NewReader(peer))
		if err != nil {
			t.Fatal(err)
		}
		for _, part := range []string{"p", "a", "s", "s"} {
			time.Sleep(250 * time.Millisecond)
			writeHTTPFixture(t, client, part)
			assertLoopbackPayload(t, request.Body, part)
		}
		writeHTTPFixture(t, peer, "HTTP/1.1 204 No Content\r\n\r\n")
		readBodylessHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusNoContent)
	})
	t.Run("abandoned download", func(t *testing.T) {
		client, peer := startTimedHTTPForward(t, 3*time.Second, 500*time.Millisecond)
		writeHTTPFixture(t, client, "GET http://origin.invalid/stall HTTP/1.1\r\nHost: origin.invalid\r\n\r\n")
		readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodGet, "origin.invalid", "/stall", "")
		writeHTTPFixture(t, peer, "HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nok")
		response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusOK)
		assertLoopbackPayload(t, response.Body, "ok")
		client.Close()
		assertForwardPipeClosed(t, peer)
	})
}

func TestHTTPForwardSignalsTruncatedChunkedBody(t *testing.T) {
	for _, version := range []string{"HTTP/1.0", "HTTP/1.1"} {
		t.Run(version, func(t *testing.T) {
			client, peer := startTimedHTTPForward(t, 3*time.Second, 3*time.Second)
			writeHTTPFixture(t, client, "GET http://origin.invalid/partial "+version+"\r\nHost: origin.invalid\r\n\r\n")
			readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodGet, "origin.invalid", "/partial", "")
			writeHTTPFixture(t, peer, "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n")
			response := readHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusOK)
			assertLoopbackPayload(t, response.Body, "ok")
			peer.Close()
			if _, err := io.ReadAll(response.Body); err == nil {
				t.Fatal("truncated response ended as a successful body")
			}
		})
	}
}

func TestHTTPForwardHonorsMaxForwards(t *testing.T) {
	_, address, origin, _, _ := startHTTPForwardFixture(t)
	for _, method := range []string{http.MethodOptions, http.MethodTrace} {
		client := dialLoopback(t, address)
		writeHTTPFixture(t, client, method+" http://origin.invalid:443 HTTP/1.1\r\nHost: origin.invalid:443\r\nMax-Forwards: 0\r\n\r\n")
		status := http.StatusOK
		if method == http.MethodTrace {
			status = http.StatusMethodNotAllowed
		}
		readHTTPFixtureResponse(t, bufio.NewReader(client), status)
	}
	assertNoLoopbackConnection(t, origin)

	client := dialLoopback(t, address)
	writeHTTPFixture(t, client, "OPTIONS http://origin.invalid:443 HTTP/1.1\r\nHost: origin.invalid:443\r\nMax-Forwards: 3\r\n\r\n")
	peer := acceptLoopbackOrigin(t, origin)
	request := readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodOptions, "origin.invalid:443", "*", "")
	if request.Header.Get("Max-Forwards") != "2" {
		t.Fatalf("origin Max-Forwards %q", request.Header.Get("Max-Forwards"))
	}
	writeHTTPFixture(t, peer, "HTTP/1.1 204 No Content\r\n\r\n")
	readBodylessHTTPFixtureResponse(t, bufio.NewReader(client), http.StatusNoContent)
}

func TestHTTPForwardTerminates304AtTheHeaders(t *testing.T) {
	client, peer := startTimedHTTPForward(t, 3*time.Second, 3*time.Second)
	writeHTTPFixture(t, client, "GET http://origin.invalid/cache HTTP/1.1\r\nHost: origin.invalid\r\nIf-None-Match: \"tag\"\r\n\r\n")
	readHTTPFixtureRequest(t, bufio.NewReader(peer), http.MethodGet, "origin.invalid", "/cache", "")
	writeHTTPFixture(t, peer, "HTTP/1.1 304 Not Modified\r\nTransfer-Encoding: chunked\r\nETag: \"tag\"\r\n\r\n")
	reader := bufio.NewReader(client)
	response := readHTTPFixtureResponse(t, reader, http.StatusNotModified)
	if response.Header.Get("ETag") != "\"tag\"" {
		t.Fatalf("304 lost its ETag: %v", response.Header)
	}
	if _, err := reader.Peek(1); err != io.EOF {
		t.Fatalf("304 did not end after headers: %v", err)
	}
}

func assertForwardPipeClosed(t *testing.T, peer net.Conn) {
	t.Helper()
	if n, err := peer.Read(make([]byte, 1)); n != 0 || err != io.EOF {
		t.Fatalf("expected the forwarded stream to close, got %d bytes and %v", n, err)
	}
}

func startTimedHTTPForward(t *testing.T, uploadIdle, exchangeIdle time.Duration) (net.Conn, net.Conn) {
	t.Helper()
	socket, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer socket.Close()
	client := dialLoopback(t, socket.Addr().String())
	server, err := socket.AcceptTCP()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Close() })
	stream, peer := net.Pipe()
	t.Cleanup(func() { stream.Close(); peer.Close() })
	if err := peer.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	runtime := &echoLoopbackRuntime{streams: map[int64]net.Conn{1: stream}}
	core := &coreInstance{runtime: runtime, streams: map[int64]*coreStream{1: {}}}
	deadline, err := newLoopbackDeadline(time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	listener := &loopback{core: core, state: listenerActive, deadline: deadline}
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer server.Close()
		input := bufio.NewReaderSize(server, maxLoopbackHeader)
		if request, ok := readLoopbackHTTP(input, server); ok {
			listener.forwardHTTP(server, request, 1, uploadIdle, exchangeIdle)
		}
	}()
	t.Cleanup(func() {
		server.Close()
		core.closeStream(1)
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("HTTP forwarding did not terminate")
		}
	})
	return client, peer
}

func startHTTPForwardFixture(t *testing.T) (*coreInstance, string, *net.TCPListener, *net.TCPListener, func()) {
	t.Helper()
	const identity = "12345678-1234-1234-1234-123456789abc"
	origin, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { origin.Close() })
	direct, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { direct.Close() })
	node, port := startLoopbackVLESSNode(t, identity, origin.Addr().(*net.TCPAddr), direct.Addr().(*net.TCPAddr).Port)
	core, address := startVLESSLoopback(t, port, identity, loopbackHTTP)
	return core, address, origin, direct, func() {
		if err := node.Stop(); err != nil {
			t.Fatal(err)
		}
	}
}

func writeHTTPFixture(t *testing.T, writer io.Writer, message string) {
	t.Helper()
	if _, err := io.WriteString(writer, message); err != nil {
		t.Fatal(err)
	}
}

func readHTTPFixtureRequest(t *testing.T, reader *bufio.Reader, method, authority, target, payload string) *http.Request {
	t.Helper()
	request, err := http.ReadRequest(reader)
	if err != nil {
		t.Fatal(err)
	}
	if request.Method != method || request.Host != authority || request.RequestURI != target {
		t.Fatalf("unexpected origin request %s %s %s", request.Method, request.Host, request.RequestURI)
	}
	body, err := io.ReadAll(request.Body)
	if err != nil || string(body) != payload {
		t.Fatalf("origin body %q, %v", body, err)
	}
	return request
}

func readHTTPFixtureResponse(t *testing.T, reader *bufio.Reader, status int) *http.Response {
	t.Helper()
	response, err := http.ReadResponse(reader, nil)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != status {
		t.Fatalf("HTTP status %d, want %d", response.StatusCode, status)
	}
	return response
}

func readBodylessHTTPFixtureResponse(t *testing.T, reader *bufio.Reader, status int) *http.Response {
	t.Helper()
	header, err := readLoopbackHTTPHeader(reader, maxForwardHTTPResponseHead)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(strings.ToLower(string(header)), "\r\ncontent-length:") {
		t.Fatalf("response %d included Content-Length: %q", status, header)
	}
	return readHTTPFixtureResponse(t, httpMessageReader(header, reader), status)
}
