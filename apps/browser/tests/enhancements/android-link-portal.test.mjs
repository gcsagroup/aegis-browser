// 校验两端原生登录入口的导航边界，重放安卓构建配置和开发门户的请求限制。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {acceptsPortalRequest, startPortal} from '../../scripts/android-link-dev-portal.mjs';
import {patchedResources} from './patch-resources.mjs';

test('安卓开发包必须显式指定私网地址，测试与正式包仍要求 HTTPS 域名', () => {
  const path = 'chrome/browser/ui/webui/aegis/link_environment.py';
  const source = patchedResources('patches-android', [path],
      '0371-backflow-android-access-options-and-account.patch').get(path);
  const args = readFileSync(new URL('../../args/aegis-android.gn', import.meta.url), 'utf8');
  // 两端优先共享开发地址，旧变量只供尚未升级的编译机使用。
  assert.match(args, /getenv\("AEGIS_LINK_PRODUCTION_PORTAL"\)[\s\S]*else \{[\s\S]*getenv\("AEGIS_LINK_DEV_PORTAL"\)[\s\S]*if \(aegis_link_portal == ""\)[\s\S]*getenv\("AEGIS_LINK_ANDROID_DEV_PORTAL"\)/);
  // 与 GN 使用同一份校验代码，覆盖私网边界以及可被浏览器规范化的歧义输入。
  const verify = `
import sys
scope = {"__name__": "android_config"}
exec(sys.stdin.buffer.read(), scope)
origin = scope["portal_origin"]
def reject(env, address):
    try:
        origin(env, address)
    except ValueError:
        return
    raise AssertionError((env, address))
for ip in ("10.0.1.5", "172.16.1.3", "172.31.0.8", "192.168.50.12"):
    url = "https://" + ip + ":5276"
    assert origin("development", url) == url
for bad in ("", "http://192.168.1.20:5276", "https://192.168.1.20:8080", "http://localhost:5276", "http://127.0.0.1", "http://169.254.1.1",
            "http://172.32.1.1", "https://portal.example", "http://192.168.1.4:0",
            "http://192.168.1.4:65536", "http://192.168.1.4/path", "http://10.1",
            "http://user@192.168.1.4", "http://010.0.0.1", "http://10.0.0.1#x"):
    reject("development", bad)
for env in ("testing", "production"):
    assert origin(env, "https://portal.example") == "https://portal.example"
    for bad in ("", "https://192.168.1.4", "https://localhost", "http://portal.example"):
        reject(env, bad)
`;
  execFileSync(process.env.PYTHON || 'python3', ['-B', '-c', verify], {input: source});

  // 重放 GN 的真实入口。即使正式域名包含内网名称也不能编入开发导航逻辑。
  const dir = mkdtempSync(join(tmpdir(), 'aegis-link-gn-'));
  try {
    for (const env of ['development', 'testing', 'production']) {
      const dev = env === 'development';
      const url = dev ? 'https://192.168.1.20:5276' : 'https://dev.example';
      const output = join(dir, 'link_portal_origin.h');
      execFileSync(process.env.PYTHON || 'python3',
          ['-B', '-', '--environment', env, '--portal', url, '--output', output], {input: source});
      const header = readFileSync(output, 'utf8');
      assert.ok(header.includes('#define AEGIS_LINK_PORTAL_ORIGIN "' + url + '"'));
      assert.ok(header.includes('#define AEGIS_LINK_ANDROID_DEV_LAN ' + Number(dev)));
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('局域网登录只识别原生发起的那一次导航，威胁情报和外部跳转仍受拦截', () => {
  // 同一 URL 也可能从地址栏、历史或不可信网页打开。不能按 IP 或路径全局放行。
  const patch = readFileSync(new URL(
      '../../patches-android/0530-android-link-development-entry.patch', import.meta.url), 'utf8');
  const added = patch.split(/\r?\n/).filter(line => /^\+[^+]/.test(line))
      .map(line => line.slice(1)).join('\n');
  assert.match(added, /#if AEGIS_LINK_ANDROID_DEV_LAN[\s\S]*#else\s+return false;/);
  const windows = readFileSync(new URL(
      '../../overlay/chrome/browser/ui/webui/aegis/link_browser_login.cc', import.meta.url), 'utf8');
  assert.match(windows, /#if AEGIS_LINK_DEV_RELAY && BUILDFLAG\(IS_WIN\)[\s\S]*#else\s+return false;/);
  // WillStartRequest 可同步执行。只在 LoadURLWithParams 返回时记下编号会错过第一次检查。
  for (const source of [added, windows]) {
    assert.match(source, /entry_navigation_id_ = kAwaitingEntry;\s+if \(!web_contents\(\)->GetController\(\).LoadURLWithParams\(login\)\)/);
    assert.match(source, /if \(entry_navigation_id_ == kAwaitingEntry\) \{\s+entry_navigation_id_ = nav->GetNavigationId\(\);/);
    assert.match(source, /!navigation.IsInPrimaryMainFrame\(\) \|\| navigation.IsRendererInitiated\(\)/);
    assert.match(source, /navigation.WasServerRedirect\(\) \|\| navigation.IsHistory\(\)/);
    assert.match(source, /navigation.GetURL\(\) != Portal\(\).Resolve\(kEntry\)/);
    assert.match(source, /login && login->IsEntry\(navigation.GetNavigationId\(\)\)/);
    assert.match(source, /id > 0 &&\s+id == entry_navigation_id_/);
  }
  assert.match(added, /IsDevelopmentPortalEntry\(\*handle\) &&\s+!assessment->reasons.empty\(\) &&\s+std::ranges::all_of/);
  assert.deepEqual([...added.matchAll(/reason.code == "([^"]+)"/g)].map(m => m[1]),
      ['insecure_http', 'ip_hostname', 'credential_path']);
  assert.doesNotMatch(added, /AllowNextNavigationOnce|ConsumeOneTimeNavigationBypass/);
});

test('模拟器入口拒绝非本机、错误 Host、跨站、重复来源和缺少来源的写入', () => {
  const ip = '192.168.50.12';
  const host = ip + ':5276';
  const origin = 'https://' + host;
  const req = {
    socket: {remoteAddress: ip, encrypted: true}, method: 'GET', url: '/api/v1/auth/session',
    headers: {host}, headersDistinct: {host: [host]},
  };
  const write = {...req, method: 'POST'};
  const check = (r, origins) => acceptsPortalRequest(
      {...r, headersDistinct: {...r.headersDistinct, origin: origins}}, ip);
  assert.ok(check(req, []));
  // TCP 上的明文和混用 HTTP 来源均不得转交给密码库后端。
  assert.equal(check({...req, socket: {remoteAddress: ip}}, []), false);
  assert.equal(check(write, ['http://' + host]), false);
  assert.ok(check(write, [origin]));
  for (const origins of [[], [origin, origin], ['null'], ['http://other.invalid']]) {
    assert.equal(check(write, origins), false);
  }
  assert.equal(check({...req, socket: {remoteAddress: '192.168.50.13'}}, []), false);
  assert.equal(check({...req, headers: {host: 'other.invalid'}}, []), false);
  assert.equal(check({...req, url: '//other.invalid'}, []), false);
  assert.throws(() => startPortal('0.0.0.0', ''), /局域网/);
});
