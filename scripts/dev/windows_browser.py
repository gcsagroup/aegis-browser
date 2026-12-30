"""Windows 一键开发启动器。整次同步和 Ninja 编译共享源码锁，只有成功生成可执行文件才交给桌面。"""

import argparse
import json
import os
import re
import runpy
from pathlib import Path
# 本地开发工具仅通过参数数组调用，浏览器启动另行校验绝对可执行路径。
import subprocess  # nosec B404
import sys
import tempfile

from chromium_access_gtests import acquire_lock, command_argv, read_pin, run_process, write_json
from windows_browser_sync import (
    PatchTree, apply_changes, git, identities, overlay_files, overlay_id, plan, publish,
)

PROJECT = Path(__file__).resolve().parents[2]
GN_ARGS = "apps/browser/args/aegis-windows.gn"


def vault_args(project, content, production=False, lan=False):
    """正式包使用发行预设，开发版使用同一个局域网 HTTPS 站点，独立验收包仍保留回环站点。"""
    root = (project / "prototypes/link-opaque").resolve(strict=True)
    # GN 字符串允许变量展开和转义，拒绝引号、换行和插值，避免路径变成构建代码。
    if not re.fullmatch(r"[A-Za-z]:/[A-Za-z0-9_./ -]+", root.as_posix()):
        raise ValueError("密码库构建需要本机 Windows 绝对路径")
    if not (root / "Cargo.lock").is_file() or not (root / "bridge/Cargo.toml").is_file():
        raise ValueError("缺少锁定的原生密码库工程")
    expected = (b'aegis_link_portal = getenv("AEGIS_LINK_PRODUCTION_PORTAL")' if production
                else b'aegis_link_portal = ""')
    environment = (b'aegis_link_environment = "production"' if production
                   else b'aegis_link_environment = "development"')
    if content.splitlines().count(expected) != 1 or content.splitlines().count(environment) != 1:
        raise ValueError("无法确认正式门户配置" if production else "无法确认开发门户配置")
    if production:
        # 预检和 GN 生成头文件共用同一套来源校验。保留 getenv，避免把变量内容拼成 GN 代码。
        validator = PROJECT / "apps/browser/overlay/chrome/browser/ui/webui/aegis/link_environment.py"
        portal_origin = runpy.run_path(str(validator))["portal_origin"]
        try:
            portal_origin("production", os.environ.get("AEGIS_LINK_PRODUCTION_PORTAL", ""))
        except ValueError as error:
            raise ValueError("仓库变量 AEGIS_LINK_PRODUCTION_PORTAL 必须是有效的 HTTPS 域名来源") from error
    elif lan:
        content = development_portal(content)
    else:
        content = content.replace(expected, b'aegis_link_portal = "https://localhost:15276"')
    content += f'\naegis_link_vault_root = "{root.as_posix()}"\n'.encode()
    # 使用既有预览包缓存时，仍由 Chromium 的 prepare_link_installer.py 检查两个固定摘要。
    # 只选择本仓库的固定路径，残缺的离线缓存直接报错，不自动下载替代文件。
    offline = project / ".artifacts/browser-preview/AegisLink"
    if not lan and offline.is_dir():
        if offline.resolve() != offline or not all((offline / name).is_file() for name in ("LICENSE", "xray.exe")):
            raise ValueError("本机安装资源路径异常或缓存不完整")
        content += f'aegis_link_windows_core_dir = "{offline.as_posix()}"\n'.encode()
    return content


def development_portal(content):
    """两端开发包共用显式局域网配置。先校验再写入 GN，拒绝路径、插值和多行输入。"""
    address = os.environ.get("AEGIS_LINK_DEV_PORTAL") or os.environ.get("AEGIS_LINK_ANDROID_DEV_PORTAL")
    if not address:
        raise ValueError("请设置 AEGIS_LINK_DEV_PORTAL 为本机局域网中继地址")
    validator = PROJECT / "apps/browser/overlay/chrome/browser/ui/webui/aegis/link_environment.py"
    if not runpy.run_path(str(validator))["is_local_relay"](address):
        raise ValueError("AEGIS_LINK_DEV_PORTAL 需要本机私有 IPv4，端口 5276")
    field = b'aegis_link_portal = ""'
    if content.splitlines().count(field) != 1:
        raise ValueError("无法确认开发门户配置")
    content = content.replace(field, f'aegis_link_portal = "{address}"'.encode())
    # 编译机只读公开证书。具备系统信任的 HTTPS 站点无需额外配置。
    certificate = os.environ.get("AEGIS_LINK_DEV_CERTIFICATE")
    if certificate:
        public = Path(certificate).resolve(strict=True)
        if not re.fullmatch(r"[A-Za-z]:/[A-Za-z0-9_./ -]+/site\.der", public.as_posix()):
            raise ValueError("开发站点应使用公开的 site.der")
        content += f'\naegis_link_dev_certificate = "{public.as_posix()}"\n'.encode()
    return content


def synchronize(project, src, cache, state_file, check_only, vault_package=False, production=False):
    """两棵源码树和 GN 参数全部预检成功后才发布。先记录恢复信息，允许断电后重新运行。"""
    browser = project / "apps/browser"
    base = read_pin(browser / "CHROMIUM_COMMIT")
    v8_base = git(src, "rev-parse", base + ":v8").decode().strip()
    files = overlay_files(project)
    plans = []
    state = json.loads(state_file.read_text("utf-8")) if state_file.is_file() else {}
    stable, intent, active = {}, {}, {}
    for key, directory, pin, patches in [
        ("chromium", src, base, browser / "patches"),
        ("v8", src / "v8", v8_base, browser / "patches/v8"),
    ]:
        subset = ({k[3:]: v for k, v in files.items() if k.startswith("v8/")} if key == "v8"
                  else {k: v for k, v in files.items() if not k.startswith("v8/")})
        tree = PatchTree(directory, pin, patches, cache / key)
        active[key], wanted, changes = plan(
            tree, subset, state.get("stable", {}).get(key, {}), state.get("intent", {}).get(key, {}))
        # 记录本轮真实观察到的旧值，包括从上一次中断恢复的文件。
        stable[key] = dict(wanted)
        stable[key].update({path.relative_to(directory).as_posix(): old for path, old, _, _ in changes})
        intent[key] = wanted
        plans.append((tree, changes))
        print(f"{key} 需要同步 {len(changes)} 个文件。", flush=True)

    args = src / "out/AegisRelease/args.gn"
    content = (project / GN_ARGS).read_bytes()
    if production and not vault_package:
        raise ValueError("正式门户只允许用于构建验收包")
    if not production:
        # 开发启动器复用 Windows 编译参数，但固定使用本机门户，与发行域名隔离。
        content = content.replace(b'aegis_link_environment = "production"',
                                  b'aegis_link_environment = "development"')
        content = content.replace(b'aegis_link_portal = getenv("AEGIS_LINK_PRODUCTION_PORTAL")',
                                  b'aegis_link_portal = ""')
    if vault_package:
        content = vault_args(project, content, production)
    elif b'aegis_link_environment = "development"' in content:
        content = vault_args(project, content, lan=True)
    wanted_args = overlay_id(content)
    current = identities(args)
    args_changed = wanted_args not in current
    # 初次接管允许仓库 HEAD 的 Windows 参数；保留编译树中开发者自行设定的 GN 参数。
    if args_changed and current[0] is not None:
        previous = state.get("args", [overlay_id(git(project, "show", "HEAD:" + GN_ARGS))])
        if not any(value in current for value in previous):
            raise ValueError(f"编译目录有独立 GN 参数，请先合并：{args}")
    if check_only:
        print(f"GN 参数{'需要更新' if args_changed else '已一致'}。预检完成。", flush=True)
        return args_changed
    write_json(state_file, {"stable": stable, "intent": intent, "args": [current[0], wanted_args]})
    for tree, changes in plans:
        if changes:
            apply_changes(tree, changes)
    if args_changed:
        publish(args, current[0], content)
    write_json(state_file, {"stable": active, "args": [wanted_args]})
    return args_changed


def run(project, checkout, jobs, check_only, preview=False, vault_package=False, production=False):
    """共用 Windows 增量输出，成功后以所选资料目录启动；编译失败时将错误传回 PowerShell。"""
    src = checkout.resolve(strict=True) / "src"
    out = src / "out/AegisRelease"
    cache = src / "out/.aegis-dev-sync"
    for path in (src, src / "v8", src / "out", out, cache):
        if path.resolve() != path:
            raise ValueError(f"源码或构建目录经过链接：{path}")
    # 旧预览机可能还保有另一版 Chromium。先核对工作树版本，再加锁和按提交校验、重放补丁。
    expected = read_pin(project / "apps/browser/CHROMIUM_VERSION")
    version = dict(line.split("=", 1) for line in (src / "chrome/VERSION").read_text().splitlines() if "=" in line)
    actual = ".".join(version.get(key, "?") for key in ("MAJOR", "MINOR", "BUILD", "PATCH"))
    if actual != expected:
        raise ValueError(f"{src} 是 Chromium {actual}，当前工作区需要 {expected}。请用 -ChromiumRoot 指定匹配的源码目录。")
    state = cache / "state.json"
    ninja = src / "third_party/ninja/ninja.exe"
    gn = src / "buildtools/win/gn.exe"
    for tool in (ninja, gn):
        if not tool.is_file():
            raise ValueError(f"Chromium 工具链不完整：{tool}")
    if check_only:
        # 预检仅使用临时 Git 对象，允许在只读的实际编译目录上检查同一套输入。
        with tempfile.TemporaryDirectory(prefix="aegis-dev-check-") as directory:
            synchronize(project, src, Path(directory), state, True, vault_package, production)
        return
    lock = acquire_lock(src)
    try:
        args_changed = synchronize(project, src, cache, state, False, vault_package, production)
        if args_changed or vault_package or not (out / "build.ninja").is_file():
            # 正式包即使 args.gn 未变也要重新生成，让仓库变量的变化进入原生门户头文件。
            run_process([str(gn), "gen", "out/AegisRelease", "--check"], cwd=src, output=None)
        targets = ["chrome", "mini_installer"] if vault_package else ["chrome"]
        run_process([str(ninja), "-C", "out/AegisRelease", "-j", str(jobs), *targets], cwd=src, output=None)
        if vault_package:
            # 构建不启动、不安装，不将验收端点带进已有开发资料。
            for filename in ("chrome.exe", "chrome.dll", "mini_installer.exe"):
                if not (out / filename).is_file():
                    raise ValueError(f"缺少验收产物 {filename}")
            site = "正式站" if production else "本机"
            print(f"{site}密码库验收包 {out / 'mini_installer.exe'}", flush=True)
            return
        binary = out / "chrome.exe"
        # 预览沿用原预览包的登录和设置，开发入口继续使用自己的资料目录。
        profile = Path(os.environ["LOCALAPPDATA"]) / ("AegisBrowserTest/ShieldLinksPreview" if preview else "Aegis-Dev")
        arguments = [str(binary), "--user-data-dir=" + str(profile)]
        if preview:
            arguments.extend(["--no-first-run", "--no-default-browser-check", "--lang=zh-CN"])
        command = command_argv(arguments)
        # 路径来自开发者明确选择的本地源码树；校验绝对可执行文件和无 NUL 参数，
        # 禁用 shell，使资料目录中的空格及元字符保持字面值，不接受网页或远程工具选择。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
        subprocess.Popen(command, cwd=out, shell=False)  # nosec B603
        print(f"已启动 {binary}", flush=True)
    finally:
        lock.rmdir()


def main():
    """PowerShell 传入本地工具链、构建和预览选项，失败统一返回非零退出码。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("--jobs", type=int, choices=range(1, 257), default=4, metavar="N")
    parser.add_argument("--check-only", action="store_true")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--preview", action="store_true", help="使用独立的中文预览资料目录")
    mode.add_argument("--vault-package", action="store_true", help="只构建本机 HTTPS 密码库验收包")
    mode.add_argument("--production-vault-package", action="store_true", help="只构建连接正式 Aegis Link 的分支验收包")
    args = parser.parse_args()
    try:
        run(PROJECT, args.checkout, args.jobs, args.check_only, args.preview,
            args.vault_package or args.production_vault_package, args.production_vault_package)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Aegis 启动失败：{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
