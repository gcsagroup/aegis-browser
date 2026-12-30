// 跨平台密码库互通验收，作为 Aegis Link TestVaultPasswordSignIn 的合成客户端。
// 只在隔离数据库中使用固定夹具。每个设备独立执行登录、授权、加密和解密，禁止输出报文。
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type device struct {
	proc *exec.Cmd
	in   io.WriteCloser
	out  *bufio.Scanner
}

// 只允许测试机上预置的绝对路径，拒绝脚本、目录和相对路径查找。
func testExecutable(path string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("absolute client path required")
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.Mode().IsRegular() {
		return "", fmt.Errorf("invalid test executable")
	}
	switch strings.ToLower(filepath.Ext(resolved)) {
	case ".exe", "":
		return exec.LookPath(resolved)
	default:
		return "", fmt.Errorf("unsupported test executable")
	}
}

var emulatorSerial = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$`)

// 从独立测试程序和已指定的模拟器启动进程，Android 使用无终端管道，避免回显会话数据。
func launch(ctx context.Context, role string, phone bool) (*device, error) {
	// adb 会把设备端参数交给 shell，只接受协议定义的两个角色和固定程序路径。
	if role != "writer" && role != "reader" {
		return nil, fmt.Errorf("invalid test role")
	}
	exe := os.Getenv("AEGIS_TEST_WINDOWS_CLIENT")
	args := []string{role}
	if phone {
		exe = os.Getenv("AEGIS_TEST_ADB")
		serial := os.Getenv("AEGIS_TEST_EMULATOR")
		if !emulatorSerial.MatchString(serial) {
			return nil, fmt.Errorf("invalid emulator serial")
		}
		args = []string{"-s", serial, "shell", "-T", "/data/local/tmp/aegis-vault-check", role}
	}
	executable, err := testExecutable(exe)
	if err != nil {
		return nil, err
	}
	// 仅使用测试机启动环境中的已验证路径和受限参数，协议消息只能经 stdin 传输。
	cmd := exec.CommandContext(ctx, executable, args...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	out := bufio.NewScanner(stdout)
	out.Buffer(nil, 256*1024)
	return &device{cmd, stdin, out}, nil
}

// 只接收当前设备的 JSON 消息。网站密码是否匹配由接收设备在本地判定，绝不传出。
func (d *device) phase(slot int, input *bufio.Scanner) bool {
	if _, err := fmt.Fprintln(d.in, "next"); err != nil {
		return false
	}
	for d.out.Scan() {
		line := d.out.Text()
		if line == "done" {
			return true
		}
		var event struct {
			Slot  *int
			Event int
		}
		if json.Unmarshal(d.out.Bytes(), &event) != nil || event.Slot == nil ||
			*event.Slot != slot || event.Event < 1 || event.Event > 16 {
			return false
		}
		if _, err := fmt.Println(line); err != nil || !input.Scan() {
			return false
		}
		if _, err := fmt.Fprintln(d.in, input.Text()); err != nil {
			return false
		}
	}
	return false
}

// 两端都完成登录后才各自显式开启。写入端新增、更新并尝试过期版本，读取端重启后复核。
func check() bool {
	ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
	defer cancel()
	source := os.Getenv("AEGIS_TEST_WRITER")
	if source != "windows" && source != "android" {
		return false
	}
	writer, err := launch(ctx, "writer", source == "android")
	if err != nil {
		return false
	}
	reader, err := launch(ctx, "reader", source == "windows")
	if err != nil {
		return false
	}
	hosts := []*device{writer, reader}
	input := bufio.NewScanner(os.Stdin)
	input.Buffer(nil, 256*1024)
	for _, slot := range []int{0, 1, 0, 1, 1} {
		if !hosts[slot].phase(slot, input) {
			return false
		}
	}
	for _, h := range hosts {
		h.in.Close()
		if h.proc.Wait() != nil {
			return false
		}
	}
	return true
}

func main() {
	if len(os.Args) != 1 || !check() {
		os.Exit(1)
	}
}
