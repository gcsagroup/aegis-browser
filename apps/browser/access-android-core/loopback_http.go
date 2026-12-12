package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

const (
	maxInformationalResponses   = 8
	maxForwardHTTPRequestHead   = 256 << 10
	maxForwardHTTPResponseHead  = 256 << 10
	loopbackForwardUploadIdle   = 30 * time.Second
	loopbackForwardExchangeIdle = 2 * time.Minute
	loopbackForwardOriginDrain  = 10 * time.Second
	loopbackForwardCloseGrace   = 250 * time.Millisecond
	maxForwardDiscard           = 256 << 10
)

var errLoopbackHTTP = errors.New("invalid loopback HTTP message")
var errLoopbackHTTPHeaderTooLarge = errors.New("loopback HTTP header too large")

func applyHTTPMaxForwards(request *http.Request) int {
	if request.Method != http.MethodOptions && request.Method != http.MethodTrace {
		return 0
	}
	values := request.Header.Values("Max-Forwards")
	if len(values) == 0 {
		return 0
	}
	if len(values) != 1 {
		return http.StatusBadRequest
	}
	hops, err := strconv.ParseUint(values[0], 10, 64)
	if err != nil {
		return http.StatusBadRequest
	}
	if hops == 0 {
		if request.Method == http.MethodOptions {
			return http.StatusOK
		}
		// This listener does not reflect requests back to the client.
		return http.StatusMethodNotAllowed
	}
	request.Header.Set("Max-Forwards", strconv.FormatUint(hops-1, 10))
	return 0
}

func httpForwardTarget(request *http.Request) (loopbackTarget, int) {
	uri := request.URL
	if uri.Scheme != "http" || uri.Opaque != "" || uri.User != nil || strings.Contains(request.RequestURI, "#") {
		return loopbackTarget{}, http.StatusBadRequest
	}
	target, ok := httpAuthorityTarget(uri)
	if !ok {
		return loopbackTarget{}, http.StatusBadRequest
	}
	if len(request.Header.Values("Upgrade")) != 0 {
		return loopbackTarget{}, http.StatusBadRequest
	}
	if values := request.Header.Values("Expect"); len(values) > 0 &&
		(len(values) != 1 || !strings.EqualFold(values[0], "100-continue")) {
		return loopbackTarget{}, http.StatusExpectationFailed
	}
	return target, 0
}

func httpAuthorityTarget(uri *url.URL) (loopbackTarget, bool) {
	if strings.HasSuffix(uri.Host, ":") {
		return loopbackTarget{}, false
	}
	port := uint64(80)
	if rawPort := uri.Port(); rawPort != "" {
		var err error
		port, err = strconv.ParseUint(rawPort, 10, 16)
		if err != nil {
			return loopbackTarget{}, false
		}
	}
	return connectTarget(uri.Hostname(), uint16(port))
}

func validHTTPHost(value string) bool {
	uri, err := url.Parse("http://" + value)
	if err != nil || uri.Host != value {
		return false
	}
	_, ok := httpAuthorityTarget(uri)
	return ok
}

// Serve one absolute-form request on the stream already owned by this
// registration. Only the upstream response produces a successful reply.
func (l *loopback) forwardHTTP(client *net.TCPConn, inbound loopbackRequest, stream int64, uploadLimit, exchangeLimit time.Duration) {
	if !l.allowsForwarding() || client.SetDeadline(time.Time{}) != nil || client.SetLinger(0) != nil {
		return
	}
	request := inbound.forward.Clone(context.Background())
	request.RequestURI = ""
	request.Close = true
	request.Trailer = nil
	explicitZeroLength := request.ContentLength == 0 && len(request.Header.Values("Content-Length")) != 0
	if request.Method == http.MethodOptions && request.URL.Path == "" && request.URL.RawQuery == "" && !request.URL.ForceQuery {
		request.URL.Path = "*"
	}
	localContinue := request.ProtoMinor != 0 && request.Header.Get("Expect") != "" && request.Body != http.NoBody
	if localContinue {
		if _, err := io.WriteString(client, "HTTP/1.1 100 Continue\r\n\r\n"); err != nil {
			return
		}
	}
	request.Header.Del("Expect")
	removeHTTPHopHeaders(request.Header, request.Header.Values("Connection"))
	addLoopbackVia(request.Header, request.ProtoMinor)
	if _, ok := request.Header["User-Agent"]; !ok {
		request.Header.Set("User-Agent", "")
	}

	abort := func() {
		client.Close()
		l.core.closeStream(stream)
	}
	uploadIdle := loopbackIdleTimer{interval: uploadLimit, abort: abort}
	exchangeIdle := loopbackIdleTimer{interval: exchangeLimit, abort: abort}
	var body *httpForwardBody
	if request.Body != http.NoBody {
		// The client socket owns cancellation. Closing the HTTP reader can
		// drain unread input when the upstream answers early.
		body = &httpForwardBody{Reader: request.Body, progress: func() {
			uploadIdle.progress()
			exchangeIdle.progress()
		}}
		request.Body = body
	}
	uploadIdle.start()
	exchangeIdle.start()
	finalHead := make(chan struct{})
	stopUpload := make(chan struct{})
	uploadDone := make(chan struct{})
	var draining atomic.Bool
	upstream := httpForwardStream{
		l: l, id: stream, stopUpload: stopUpload, draining: &draining,
		uploadIdle: &uploadIdle, exchangeIdle: &exchangeIdle,
	}
	var malformedBody atomic.Bool
	uploadSucceeded := false
	go func() {
		defer close(uploadDone)
		err := request.Write(&httpHeadWriter{destination: upstream, explicitZeroLength: explicitZeroLength})
		uploadIdle.stop()
		if err == nil {
			uploadSucceeded = true
			return
		}
		select {
		case <-stopUpload:
			return
		default:
		}
		if body != nil && body.readErr != nil {
			if errors.Is(body.readErr, io.ErrUnexpectedEOF) {
				select {
				case <-finalHead:
					return
				default:
				}
			}
			malformedBody.Store(true)
			l.core.closeStream(stream)
			return
		}
		// A final response may still be readable when the origin rejects
		// part of the upload. Bound this wait after a failed write.
		timer := time.NewTimer(loopbackHandshakeLimit)
		defer timer.Stop()
		select {
		case <-finalHead:
		case <-timer.C:
			l.core.closeStream(stream)
		}
	}()
	complete := false
	downlinkClosed := false
	defer func() {
		exchangeIdle.stop()
		uploadIdle.stop()
		client.SetReadDeadline(time.Now())
		l.core.closeStream(stream)
		<-uploadDone
		if complete {
			finishForwardHTTP(client, downlinkClosed)
		}
	}()

	origin := bufio.NewReaderSize(upstream, maxLoopbackHeader)
	response, err := readForwardHTTPResponse(origin, request, client, localContinue)
	close(finalHead)
	uploadIdle.stop()
	if err != nil || response.StatusCode == http.StatusSwitchingProtocols || response.StatusCode == http.StatusProxyAuthRequired {
		close(stopUpload)
		client.SetReadDeadline(time.Now())
	}
	if err != nil {
		if l.allowsForwarding() {
			status := http.StatusBadGateway
			if malformedBody.Load() {
				status = http.StatusBadRequest
			}
			complete = writeLoopbackHTTPStatus(client, status) == nil
		}
		return
	}
	if !l.allowsForwarding() {
		return
	}
	if response.StatusCode == http.StatusSwitchingProtocols || response.StatusCode == http.StatusProxyAuthRequired {
		complete = writeLoopbackHTTPStatus(client, http.StatusBadGateway) == nil
		return
	}
	outbound := *response
	outbound.Close = true
	outbound.Trailer = nil
	if request.ProtoMinor == 0 {
		outbound.ProtoMinor = 0
		outbound.TransferEncoding = nil
	} else if request.Method != http.MethodHead && response.ContentLength < 0 && response.Body != http.NoBody {
		outbound.ProtoMinor = 1
		outbound.TransferEncoding = []string{"chunked"}
	}
	if outbound.Body != http.NoBody {
		outbound.Body = io.NopCloser(outbound.Body)
	}
	complete = writeForwardHTTPResponse(client, &outbound) == nil
	if complete && response.StatusCode >= 200 && response.StatusCode < 300 {
		// A successful download can finish before the origin consumes the
		// upload. Complete the client read side while the upload stays live.
		downlinkClosed = client.CloseWrite() == nil
		if downlinkClosed {
			uploadIdle.start()
			<-uploadDone
			uploadIdle.stop()
			exchangeIdle.stop()
			if body != nil && uploadSucceeded && l.acquireOriginDrain() {
				defer l.releaseOriginDrain()
				// Xray can still be forwarding the queued upload. Bound post-response
				// origin drain without refreshing idle timers or starving connection slots.
				draining.Store(true)
				drainTimer := time.AfterFunc(min(exchangeLimit, loopbackForwardOriginDrain), func() {
					l.core.closeStream(stream)
				})
				defer drainTimer.Stop()
				io.CopyN(io.Discard, origin, maxForwardDiscard)
			}
		}
	}
}

func finishForwardHTTP(client *net.TCPConn, downlinkClosed bool) {
	// An abort leaves SO_LINGER at zero, so a truncated close-delimited
	// response ends with an error. After a complete response, send FIN
	// before discarding a bounded amount of any outstanding request data.
	if client.SetLinger(-1) != nil || (!downlinkClosed && client.CloseWrite() != nil) ||
		client.SetReadDeadline(time.Now().Add(loopbackForwardCloseGrace)) != nil {
		return
	}
	io.CopyN(io.Discard, client, maxForwardDiscard)
}

func writeForwardHTTPResponse(client io.Writer, response *http.Response) error {
	head := &httpHeadWriter{destination: client}
	if response.StatusCode >= 200 && response.StatusCode != http.StatusNoContent &&
		response.StatusCode != http.StatusNotModified {
		return response.Write(head)
	}
	// Response.Write can synthesize Content-Length: 0 for these statuses
	// using the original request method, even though they forbid it.
	if _, err := fmt.Fprintf(head, "HTTP/%d.%d %03d %s\r\n", response.ProtoMajor, response.ProtoMinor,
		response.StatusCode, http.StatusText(response.StatusCode)); err != nil {
		return err
	}
	if response.StatusCode != http.StatusNotModified {
		response.Header.Del("Content-Length")
	}
	if response.Close {
		response.Header.Set("Connection", "close")
	}
	if err := response.Header.Write(head); err != nil {
		return err
	}
	_, err := io.WriteString(head, "\r\n")
	return err
}

func readForwardHTTPResponse(input *bufio.Reader, request *http.Request, client io.Writer, localContinue bool) (*http.Response, error) {
	for count := 0; count <= maxInformationalResponses; count++ {
		header, err := readLoopbackHTTPHeader(input, maxForwardHTTPResponseHead)
		if err != nil {
			return nil, err
		}
		// net/http can discard Connection when it sees "close". Capture its
		// options first so fields named by the origin are still stripped.
		fields, err := readLoopbackWireFields(header)
		if err != nil {
			return nil, err
		}
		response, err := http.ReadResponse(httpMessageReader(header, input), request)
		if err != nil {
			return nil, err
		}
		if response.ProtoMajor != 1 || response.ProtoMinor > 1 || response.StatusCode < 100 || response.StatusCode > 599 ||
			(response.ProtoMinor == 0 && len(fields.Values("Transfer-Encoding")) != 0) ||
			(len(fields.Values("Transfer-Encoding")) != 0 && len(fields.Values("Content-Length")) != 0) {
			return nil, errLoopbackHTTP
		}
		removeHTTPHopHeaders(response.Header, fields.Values("Connection"))
		addLoopbackVia(response.Header, response.ProtoMinor)
		if response.StatusCode >= 200 || response.StatusCode == http.StatusSwitchingProtocols {
			return response, nil
		}
		if count == maxInformationalResponses {
			break
		}
		if request.ProtoMinor != 0 && !(localContinue && response.StatusCode == http.StatusContinue) {
			response.Close = false
			if err := writeForwardHTTPResponse(client, response); err != nil {
				return nil, err
			}
		}
	}
	return nil, errLoopbackHTTP
}

type httpForwardBody struct {
	io.Reader
	progress func()
	readErr  error
}

func (body *httpForwardBody) Read(p []byte) (int, error) {
	n, err := body.Reader.Read(p)
	if n > 0 {
		body.progress()
	}
	if err != nil && !errors.Is(err, io.EOF) {
		body.readErr = err
	}
	return n, err
}

func (*httpForwardBody) Close() error { return nil }

type httpForwardStream struct {
	l            *loopback
	id           int64
	stopUpload   <-chan struct{}
	draining     *atomic.Bool
	uploadIdle   *loopbackIdleTimer
	exchangeIdle *loopbackIdleTimer
}

func (upstream httpForwardStream) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if !upstream.l.allowsForwarding() {
		return 0, errStream
	}
	data, err := upstream.l.core.read(upstream.id, min(len(p), maxTransfer))
	if !upstream.l.allowsForwarding() {
		return 0, errStream
	}
	if len(data) == 0 && err == nil {
		err = io.EOF
	}
	if len(data) > 0 && !upstream.draining.Load() {
		upstream.exchangeIdle.progress()
	}
	return copy(p, data), err
}

func (upstream httpForwardStream) Write(p []byte) (int, error) {
	select {
	case <-upstream.stopUpload:
		return 0, errStream
	default:
	}
	if !upstream.l.allowsForwarding() {
		return 0, errStream
	}
	if err := upstream.l.core.write(upstream.id, p); err != nil {
		return 0, err
	}
	upstream.uploadIdle.progress()
	upstream.exchangeIdle.progress()
	return len(p), nil
}

// Batch the HTTP head, then send each body fragment immediately. The
// ByteWriter method keeps Request.Write from wrapping this in a second buffer.
type httpHeadWriter struct {
	destination        io.Writer
	head               bytes.Buffer
	headSent           bool
	explicitZeroLength bool
}

func (writer *httpHeadWriter) Write(p []byte) (int, error) {
	if writer.headSent {
		return writer.destination.Write(p)
	}
	scanStart := max(0, writer.head.Len()-3)
	writer.head.Write(p)
	if offset := bytes.Index(writer.head.Bytes()[scanStart:], []byte("\r\n\r\n")); offset >= 0 {
		head := writer.head.Bytes()
		boundary := scanStart + offset + 2
		if writer.explicitZeroLength && !bytes.Contains(head[:boundary], []byte("\r\nContent-Length:")) {
			// Request.Write omits an explicit zero on some methods.
			head = bytes.Join([][]byte{head[:boundary], []byte("Content-Length: 0\r\n"), head[boundary:]}, nil)
		}
		if n, err := writer.destination.Write(head); err != nil {
			return 0, err
		} else if n != len(head) {
			return 0, io.ErrShortWrite
		}
		writer.head = bytes.Buffer{}
		writer.headSent = true
	}
	return len(p), nil
}

func (writer *httpHeadWriter) WriteByte(b byte) error {
	_, err := writer.Write([]byte{b})
	return err
}

func removeHTTPHopHeaders(header http.Header, connectionOptions []string) {
	for _, value := range connectionOptions {
		for field := range strings.SplitSeq(value, ",") {
			header.Del(strings.TrimSpace(field))
		}
	}
	for _, field := range []string{
		"Connection", "Keep-Alive", "Proxy-Authenticate", "Proxy-Authentication-Info",
		"Proxy-Authorization", "Proxy-Connection", "Te", "Trailer", "Transfer-Encoding", "Upgrade",
	} {
		header.Del(field)
	}
}

func addLoopbackVia(header http.Header, receivedMinorVersion int) {
	// A pseudonym identifies this hop without exposing a device name.
	header.Add("Via", "1."+strconv.Itoa(receivedMinorVersion)+" aegis-loopback")
}

func writeLoopbackHTTPStatus(output io.Writer, status int) error {
	extra := ""
	if status == http.StatusOK || status == http.StatusMethodNotAllowed {
		extra = "Allow: OPTIONS\r\n"
	} else if status == http.StatusProxyAuthRequired {
		// Matches Chromium AccessProxyRoute's fixed Basic realm ("proxy").
		extra = "Proxy-Authenticate: Basic realm=\"proxy\"\r\n"
	}
	_, err := fmt.Fprintf(output, "HTTP/1.1 %d %s\r\n%sConnection: close\r\nContent-Length: 0\r\n\r\n",
		status, http.StatusText(status), extra)
	return err
}
