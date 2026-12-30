// 仅用当前测试程序模拟本机客户端，验证进程边界和取消清理，不接触设备、账号或密码库。
package main

import (
	"context"
	"io"
	"os"
	"testing"
	"time"
)

// 子进程保持管道打开，直到协调端主动关闭或超时终止它。
func TestMain(m *testing.M) {
	if len(os.Args) == 2 && os.Args[1] == "writer" && os.Getenv("AEGIS_TEST_PIPE_FIXTURE") == "1" {
		_, _ = io.Copy(io.Discard, os.Stdin)
		return
	}
	os.Exit(m.Run())
}

func TestRejectUntrustedLaunchInput(t *testing.T) {
	// 相对路径、目录和模拟器参数不能被解释为命令或可执行文件。
	for _, path := range []string{"client.exe", t.TempDir()} {
		if _, err := testExecutable(path); err == nil {
			t.Fatal("accepted invalid client path")
		}
	}
	// 角色和设备参数必须在查找客户端以前拒绝，不得交给 adb 的设备端 shell。
	t.Setenv("AEGIS_TEST_ADB", "")
	for _, role := range []string{"", "admin", "reader;"} {
		if _, err := launch(context.Background(), role, true); err == nil || err.Error() != "invalid test role" {
			t.Fatal("invalid role reached client lookup")
		}
	}
	for _, serial := range []string{"", "-s", "emulator-5554 extra", "emulator-5554;"} {
		t.Setenv("AEGIS_TEST_EMULATOR", serial)
		if _, err := launch(context.Background(), "reader", true); err == nil || err.Error() != "invalid emulator serial" {
			t.Fatal("invalid serial reached client lookup")
		}
	}
	if !emulatorSerial.MatchString("emulator-5554") {
		t.Fatal("valid emulator rejected")
	}
}

func TestClientCancellation(t *testing.T) {
	// 取消后必须终止等待输入的子进程，且提前返回时也能正常回收。
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("AEGIS_TEST_WINDOWS_CLIENT", exe)
	t.Setenv("AEGIS_TEST_PIPE_FIXTURE", "1")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	d, err := launch(ctx, "writer", false)
	if err != nil {
		t.Fatal(err)
	}
	defer d.cleanup()
	cancel()
	done := make(chan bool, 1)
	go func() { done <- d.out.Scan() }()
	select {
	case message := <-done:
		if message {
			t.Fatal("unexpected protocol data")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("client pipe remained open")
	}
	if _, err := launch(ctx, "reader", false); err != context.Canceled {
		t.Fatal("cancelled session launched another client")
	}
}
