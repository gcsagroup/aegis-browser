#!/usr/bin/env node

// 在 Windows 交互桌面执行 node verify-windows-private-exit.mjs <chrome.exe> normal|private
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {lstatSync, readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const [, , path, mode] = process.argv;
assert(process.platform === 'win32' && typeof WebSocket === 'function',
       '需要 Windows 交互桌面及支持 WebSocket 的 Node.js');
assert(path && ['normal', 'private'].includes(mode), '请指定浏览器路径及 normal 或 private');
const executable = resolve(path);
const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');

function desktop(script, env = {}) {
  return execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; " + script], {
    encoding: 'utf8', windowsHide: true, timeout: 25000, env: {...process.env, ...env},
  }).trim();
}

assert.equal(desktop(`
  $app = Get-Item -LiteralPath $env:QA_BROWSER_PATH
  if ($app -isnot [IO.FileInfo] -or $app.Extension -ne '.exe' -or
      ($app.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid browser executable' }
  [Environment]::UserInteractive -and (Get-Process -Id $PID).SessionId -gt 0
`, {QA_BROWSER_PATH: executable}), 'True', '请在 Windows 交互桌面运行');
const profile = await mkdtemp(join(tmpdir(), 'aegis-exit-'));
const options = ['--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];
function open(args) {
  const child = spawn(executable, [...options, ...args, 'about:blank'], {stdio: 'ignore'});
  child.on('error', error => { child.failure = error; });
  child.unref();
  return child;
}

const started = Date.now();
const browser = open(['--remote-debugging-port=0']);
const report = {mode, pid: browser.pid, commands: [], windows: []};
let socket;

async function waitFor(check, reason) {
  for (let i = 0; i < 200; ++i) {
    if (browser.failure) throw browser.failure;
    if (await check()) return;
    await delay(150);
  }
  assert.fail(reason);
}

// 只在本次独立资料目录中同步读取端口文件。切换目录期间不启动进程或等待异步操作。
function readBrowserPort() {
  const original = process.cwd();
  try {
    process.chdir(profile);
    const entry = lstatSync('DevToolsActivePort', {throwIfNoEntry: false});
    if (!entry) return '';
    assert(entry.isFile() && entry.size <= 1024, '调试端口文件异常');
    return readFileSync('DevToolsActivePort', 'utf8');
  } finally {
    process.chdir(original);
  }
}

function send(method) {
  assert.equal(socket.readyState, WebSocket.OPEN, '调试连接已关闭');
  report.commands.push(method);
  socket.send(JSON.stringify({id: report.commands.length, method}));
}

function closeWindows() {
  // 无痕模式会永久断开本次调试。只向该进程的主窗口发关闭消息，避免全局按键误伤其他窗口。
  const handles = desktop(`
    $p = Get-Process -Id ([int]$env:QA_BROWSER_PID) -ErrorAction SilentlyContinue
    if (!$p) { return }
    if ($p.Path -ne $env:QA_BROWSER_PATH -or $p.SessionId -ne (Get-Process -Id $PID).SessionId -or
        [Math]::Abs(([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() - [long]$env:QA_START) -gt 5000) {
      throw 'Unexpected process'
    }
    $seen = @()
    for ($i = 0; $i -lt 90 -and !$p.HasExited; $i++) {
      $p.Refresh()
      $hwnd = $p.MainWindowHandle.ToInt64()
      if ($hwnd -and $hwnd -notin $seen -and $p.CloseMainWindow()) { $seen += $hwnd }
      Start-Sleep -Milliseconds 200
    }
    $seen
  `, {QA_BROWSER_PID: String(browser.pid), QA_BROWSER_PATH: executable, QA_START: String(started)});
  report.windows = handles.split(/\s+/).filter(Boolean);
}

try {
  let endpoint;
  await waitFor(() => {
    const file = readBrowserPort();
    const [port, target] = file.split(/\r?\n/);
    if (!/^\d+$/.test(port) || !/^\/devtools\/browser\/[\da-f-]{36}$/i.test(target)) return false;
    endpoint = 'ws://127.0.0.1:' + port + target;
    return true;
  }, '未建立本次测试通道');
  socket = new WebSocket(endpoint);
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id === 1) report.version = message.result?.product;
  };
  socket.onclose = event => { report.closed = event.code; };
  await waitFor(() => socket.readyState === WebSocket.OPEN, '调试通道未就绪');
  send('Browser.getVersion');
  await waitFor(() => report.version, '浏览器没有返回版本');
  if (mode === 'private') {
    const second = open(['--incognito', '--new-window']);
    await waitFor(() => second.failure || second.exitCode !== null, '无痕窗口未交给测试进程');
    assert.equal(second.exitCode, 0);
    await waitFor(() => socket.readyState === WebSocket.CLOSED, '无痕模式仍可远程调试');
    closeWindows();
    assert.equal(report.windows.length, 2, '未关闭本次普通和无痕两个窗口');
  } else {
    send('Browser.close');
  }
  await waitFor(() => browser.exitCode !== null, '测试浏览器退出超时');
  assert.equal(browser.exitCode, 0);
  report.exitCode = browser.exitCode;
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.close();
  if (browser.pid && browser.exitCode === null && !report.windows.length) closeWindows();
  if (!browser.pid || browser.exitCode !== null) {
    await rm(profile, {recursive: true, maxRetries: 5, retryDelay: 300});
  }
  console.log(JSON.stringify(report));
}
