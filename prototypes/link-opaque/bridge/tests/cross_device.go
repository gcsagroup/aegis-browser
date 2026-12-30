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
	"runtime"
	"strings"
	"time"
)

type device struct {
	proc *exec.Cmd
	in   io.WriteCloser
	out  *bufio.Scanner
}

// 只允许测试机上预置的绝对路径。Windows 必须给出完整 EXE 名，避免隐式查找脚本。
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
	if runtime.GOOS == "windows" && !strings.EqualFold(filepath.Ext(resolved), ".exe") {
		return "", fmt.Errorf("unsupported test executable")
	}
	return exec.LookPath(resolved)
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
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	// 两端工具由受信任的测试机指定，testExecutable 已核验绝对路径和文件类型。
	// 设备命令固定，角色和序列号已分别校验。外部协议消息只能写入 stdin。
	// nosemgrep: go.lang.security.audit.dangerous-exec-cmd.dangerous-exec-cmd
	cmd := &exec.Cmd{Path: executable, Args: append([]string{executable}, args...)}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		stdin.Close()
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	// 任一端超时就结束该轮的子进程，避免管道读取一直等待。回收由启动方统一执行。
	context.AfterFunc(ctx, func() { _ = cmd.Process.Kill() })
	out := bufio.NewScanner(stdout)
	out.Buffer(nil, 256*1024)
	return &device{cmd, stdin, out}, nil
}

// 另一端启动失败或协议提前中断时也要回收已启动的客户端，正常退出后无需再次等待。
func (d *device) cleanup() {
	if d.proc.ProcessState == nil {
		_ = d.proc.Process.Kill()
		_ = d.in.Close()
		_ = d.proc.Wait()
	}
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
	defer writer.cleanup()
	reader, err := launch(ctx, "reader", source == "windows")
	if err != nil {
		return false
	}
	defer reader.cleanup()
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
