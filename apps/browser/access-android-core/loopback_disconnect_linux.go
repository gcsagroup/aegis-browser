//go:build linux

package main

/*
#include <sys/socket.h>

// Linux 以 AF_UNSPEC 撤销绑定套接字上的活动连接，同时保留已经预留的端口。
static int disconnectReservedSocket(int fd) {
    struct sockaddr address = { .sa_family = AF_UNSPEC };
    return connect(fd, &address, sizeof(address));
}
*/
import "C"

func disconnectLoopbackSocket(fd int) error {
	result, err := C.disconnectReservedSocket(C.int(fd))
	if result < 0 {
		return err
	}
	return nil
}
