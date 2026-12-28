package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"io"
	"math"
	"net"
	"net/http"
	"net/netip"
	"net/textproto"
	"strconv"
	"strings"
)

type loopbackProtocol int

const maxLoopbackHeader = 8192
const maxLoopbackHTTPFields = 256

type loopbackTarget struct {
	host string
	port uint16
}

type loopbackRequest struct {
	target  loopbackTarget
	forward *http.Request
}

func (p loopbackProtocol) validPort(port uint16) bool {
	return p == loopbackHTTP || (p == loopbackSOCKS5 && (port == 0 || port == fixedSOCKS5Port))
}

func (p loopbackProtocol) negotiate(input *bufio.Reader, output io.Writer) (loopbackRequest, bool) {
	return p.negotiateWithAuth(input, output, nil)
}

func (p loopbackProtocol) negotiateWithAuth(input *bufio.Reader, output io.Writer, authorize func(textproto.MIMEHeader) bool) (loopbackRequest, bool) {
	if p == loopbackSOCKS5 {
		if authorize != nil {
			return loopbackRequest{}, false
		}
		target, ok := readSOCKS5Connect(input, output)
		return loopbackRequest{target: target}, ok
	}
	return readLoopbackHTTPWithAuth(input, output, authorize)
}

func (p loopbackProtocol) reply(output io.Writer, connected bool) error {
	if p == loopbackSOCKS5 {
		code := byte(0x01)
		if connected {
			code = 0x00
		}
		return writeSOCKS5Status(output, code)
	}
	if connected {
		_, err := io.WriteString(output, "HTTP/1.1 200 Connection Established\r\n\r\n")
		return err
	}
	_, err := io.WriteString(output, "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
	return err
}

func readLoopbackHTTP(input *bufio.Reader, output io.Writer) (loopbackRequest, bool) {
	return readLoopbackHTTPWithAuth(input, output, nil)
}

func readLoopbackHTTPWithAuth(input *bufio.Reader, output io.Writer, authorize func(textproto.MIMEHeader) bool) (loopbackRequest, bool) {
	limit := maxForwardHTTPRequestHead
	if prefix, err := input.Peek(len("CONNECT ")); err == nil && string(prefix) == "CONNECT " {
		limit = maxLoopbackHeader
	}
	header, err := readLoopbackHTTPHeader(input, limit)
	if err != nil {
		if limit > maxLoopbackHeader {
			switch err {
			case errLoopbackHTTPHeaderTooLarge:
				writeLoopbackHTTPStatus(output, http.StatusRequestHeaderFieldsTooLarge)
			case errLoopbackHTTP:
				writeLoopbackHTTPStatus(output, http.StatusBadRequest)
			}
		}
		return loopbackRequest{}, false
	}
	// MultiReader supplies the bounded header first. Parsing a CONNECT
	// leaves any following tunnel bytes in input.
	request, err := http.ReadRequest(httpMessageReader(header, input))
	if err != nil || request.ProtoMajor != 1 || request.ProtoMinor > 1 {
		writeLoopbackHTTPStatus(output, http.StatusBadRequest)
		return loopbackRequest{}, false
	}
	fields, err := readLoopbackWireFields(header)
	if err != nil || (request.ProtoMinor == 0 && len(fields.Values("Transfer-Encoding")) != 0) ||
		(len(fields.Values("Transfer-Encoding")) != 0 && len(fields.Values("Content-Length")) != 0) {
		writeLoopbackHTTPStatus(output, http.StatusBadRequest)
		return loopbackRequest{}, false
	}
	// For CONNECT, ReadRequest supplies Host from the request target. Check
	// the original field to enforce HTTP/1.x Host syntax and HTTP/1.1 presence.
	if hosts := fields.Values("Host"); len(hosts) > 1 || (request.ProtoMinor == 1 && len(hosts) == 0) ||
		(len(hosts) == 1 && !validHTTPHost(hosts[0])) {
		writeLoopbackHTTPStatus(output, http.StatusBadRequest)
		return loopbackRequest{}, false
	}
	if authorize != nil && !authorize(fields) {
		writeLoopbackHTTPStatus(output, http.StatusProxyAuthRequired)
		return loopbackRequest{}, false
	}
	if request.Method == http.MethodConnect {
		target, ok := httpConnectTarget(request)
		return loopbackRequest{target: target}, ok
	}

	target, status := httpForwardTarget(request)
	if status == 0 {
		status = applyHTTPMaxForwards(request)
	}
	if status != 0 {
		writeLoopbackHTTPStatus(output, status)
		return loopbackRequest{}, false
	}
	return loopbackRequest{target: target, forward: request}, true
}

func readLoopbackHTTPHeader(input *bufio.Reader, limit int) ([]byte, error) {
	var header bytes.Buffer
	lineStart := 0
	fields := 0
	for {
		line, err := input.ReadSlice('\n')
		if header.Len()+len(line) > limit {
			return nil, errLoopbackHTTPHeaderTooLarge
		}
		header.Write(line)
		if err == bufio.ErrBufferFull {
			continue
		}
		if err != nil {
			return nil, err
		}
		if !bytes.HasSuffix(header.Bytes(), []byte("\r\n")) {
			return nil, errLoopbackHTTP
		}
		field := header.Bytes()[lineStart : header.Len()-2]
		for _, char := range field {
			if (char < ' ' && char != '\t') || char == 0x7f {
				return nil, errLoopbackHTTP
			}
		}
		if len(field) == 0 {
			return header.Bytes(), nil
		}
		if lineStart > 0 {
			fields++
			if fields > maxLoopbackHTTPFields {
				return nil, errLoopbackHTTPHeaderTooLarge
			}
			name, _, _ := bytes.Cut(field, []byte(":"))
			if len(name) == len(field) || !validHTTPFieldName(name) {
				return nil, errLoopbackHTTP
			}
		}
		lineStart = header.Len()
	}
}

func validHTTPFieldName(name []byte) bool {
	if len(name) == 0 {
		return false
	}
	for _, char := range name {
		if !(char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z' ||
			char >= '0' && char <= '9' || strings.ContainsRune("!#$%&'*+-.^`_|~", rune(char))) {
			return false
		}
	}
	return true
}

func httpMessageReader(header []byte, input *bufio.Reader) *bufio.Reader {
	return bufio.NewReaderSize(io.MultiReader(bytes.NewReader(header), input), maxLoopbackHeader)
}

func readLoopbackWireFields(header []byte) (textproto.MIMEHeader, error) {
	wire := textproto.NewReader(bufio.NewReader(bytes.NewReader(header)))
	if _, err := wire.ReadLine(); err != nil {
		return nil, err
	}
	return wire.ReadMIMEHeader()
}

func httpConnectTarget(request *http.Request) (loopbackTarget, bool) {
	if len(request.TransferEncoding) != 0 || request.ContentLength != 0 {
		return loopbackTarget{}, false
	}
	host, rawPort, err := net.SplitHostPort(request.RequestURI)
	if err != nil {
		return loopbackTarget{}, false
	}
	port, err := strconv.ParseUint(rawPort, 10, 16)
	if err != nil {
		return loopbackTarget{}, false
	}
	return connectTarget(host, uint16(port))
}

func readSOCKS5Connect(input *bufio.Reader, output io.Writer) (loopbackTarget, bool) {
	var greeting [2]byte
	if _, err := io.ReadFull(input, greeting[:]); err != nil || greeting[0] != 0x05 || greeting[1] == 0 {
		return loopbackTarget{}, false
	}
	var methods [math.MaxUint8]byte
	if _, err := io.ReadFull(input, methods[:greeting[1]]); err != nil {
		return loopbackTarget{}, false
	}
	if !bytes.Contains(methods[:greeting[1]], []byte{0x00}) {
		output.Write([]byte{0x05, 0xff})
		return loopbackTarget{}, false
	}
	if _, err := output.Write([]byte{0x05, 0x00}); err != nil {
		return loopbackTarget{}, false
	}

	var request [4]byte
	if _, err := io.ReadFull(input, request[:]); err != nil || request[0] != 0x05 || request[2] != 0x00 {
		return loopbackTarget{}, false
	}
	if request[1] != 0x01 {
		writeSOCKS5Status(output, 0x07)
		return loopbackTarget{}, false
	}
	host, code := readSOCKS5Host(input, request[3])
	if code != 0 {
		writeSOCKS5Status(output, code)
		return loopbackTarget{}, false
	}
	var port [2]byte
	if _, err := io.ReadFull(input, port[:]); err != nil {
		return loopbackTarget{}, false
	}
	target, ok := connectTarget(host, binary.BigEndian.Uint16(port[:]))
	if !ok {
		writeSOCKS5Status(output, 0x01)
	}
	return target, ok
}

func readSOCKS5Host(input *bufio.Reader, addressType byte) (string, byte) {
	switch addressType {
	case 0x01, 0x04:
		var address [16]byte
		length := 16
		if addressType == 0x01 {
			length = 4
		}
		if _, err := io.ReadFull(input, address[:length]); err != nil {
			return "", 0x01
		}
		host, _ := netip.AddrFromSlice(address[:length])
		return host.String(), 0
	case 0x03:
		length, err := input.ReadByte()
		if err != nil || length == 0 {
			return "", 0x01
		}
		var domain [math.MaxUint8]byte
		if _, err := io.ReadFull(input, domain[:length]); err != nil {
			return "", 0x01
		}
		return string(domain[:length]), 0
	default:
		return "", 0x08
	}
}

func writeSOCKS5Status(output io.Writer, code byte) error {
	_, err := output.Write([]byte{0x05, code, 0x00, 0x01, 0, 0, 0, 0, 0, 0})
	return err
}

func connectTarget(host string, port uint16) (loopbackTarget, bool) {
	name := strings.TrimSuffix(host, ".")
	if port == 0 || name == "" || len(name) > 253 || isReservedXrayDomain(name) {
		return loopbackTarget{}, false
	}
	if address, err := netip.ParseAddr(host); err == nil {
		if address.Zone() != "" {
			return loopbackTarget{}, false
		}
		return loopbackTarget{host: address.String(), port: port}, true
	}
	for label := range strings.SplitSeq(name, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return loopbackTarget{}, false
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
				return loopbackTarget{}, false
			}
		}
	}
	return loopbackTarget{host: host, port: port}, true
}
