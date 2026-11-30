#!/usr/bin/env python3
"""在 CI 专属固定目录准备 Chromium、V8、依赖及项目补丁。"""
import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
# 只使用本机 Git、bash 与登记的 depot_tools。
import subprocess  # nosec B404

import candidate

CHROMIUM = "https://chromium.googlesource.com/chromium/src.git"


def run(program, arguments, cwd, env=None):
    # git/bash 取自可信运行机；gclient 来自工作流配置的固定 depot_tools 目录。
    if not program.is_absolute() or program.name not in {"git", "git.exe", "bash", "gclient"}:
        raise ValueError("不支持的源码准备工具")
    argv = [str(program.resolve(strict=True)), *map(str, arguments)]
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
    subprocess.run(argv, cwd=cwd, env=env, check=True, shell=False)  # nosec B603


def patch_identity(patches):
    digest = hashlib.sha256()
    for directory in (patches, patches / "v8"):
        for name in candidate.series(directory):
            digest.update(name.encode() + b"\0")
            digest.update(hashlib.sha256((directory / name).read_bytes()).digest())
    return digest.hexdigest()


def clean_checkout(src):
    if candidate.git(src, "status", "--porcelain", "--ignore-submodules=all"):
        raise ValueError(f"源码或补丁冲突尚未保存，检查 {src}")
    if any(Path(candidate.git(src, "rev-parse", "--path-format=absolute", "--git-path", item)).exists()
           for item in ("rebase-apply", "rebase-merge", "MERGE_HEAD", "CHERRY_PICK_HEAD")):
        raise ValueError(f"Git 操作尚未完成，检查 {src}")


@contextlib.contextmanager
def source_lock(root):
    import fcntl  # macOS 构建主机的进程锁。
    with (root / ".aegis-source.lock").open("a") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def register_seed(src, seed):
    # 只借 Git 按哈希读取的对象，索引、refs、hooks 和输出均属于新 checkout。
    donor = seed / "src"
    if (not seed.is_absolute() or seed != seed.resolve() or donor == src
            or src.is_relative_to(donor) or donor.is_relative_to(src)):
        raise ValueError("Git 对象种子必须是独立的绝对路径")
    if Path(candidate.git(donor, "rev-parse", "--show-toplevel")).resolve() != donor:
        raise ValueError("种子不是独立的 Chromium checkout")
    if candidate.git(donor, "remote", "get-url", "origin").removesuffix(".git") not in {
            CHROMIUM.removesuffix(".git"), "https://github.com/chromium/chromium"}:
        raise ValueError("种子的 Chromium origin 不符")
    objects = Path(candidate.git(donor, "rev-parse", "--path-format=absolute", "--git-path", "objects")).resolve(strict=True)
    if not objects.is_dir() or any(c in str(objects) for c in "\r\n"):
        raise ValueError("种子的 Git 对象路径无效")
    alternates = src / ".git/objects/info/alternates"
    line = str(objects) + "\n"
    if alternates.exists() and alternates.read_text() != line:
        raise ValueError("既有 CI Git 对象来源已变更")
    if not alternates.exists():
        alternates.write_text(line)


def prepare(root, depot, browser, seed=None):
    pin, patches = candidate.read_candidate_pin("mac", browser)
    version, base = pin["version"], pin["commit"]
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", version) or not re.fullmatch("[0-9a-f]{40}", base):
        raise ValueError("Mac Chromium 版本或提交无效")
    if not root.is_absolute() or root != root.resolve() or not (depot / "gclient").is_file():
        raise ValueError("需要 CI 专属绝对源码路径和已安装的 depot_tools")
    root.mkdir(parents=True, exist_ok=True)
    src = root / "src"
    cfg = root / ".gclient"
    state = root / ".aegis-upstream.json"
    env = dict(os.environ, PATH=str(depot.resolve()) + os.pathsep + os.environ["PATH"],
               DEPOT_TOOLS_UPDATE="0", CHROMIUM_ROOT=str(root), PYTHONDONTWRITEBYTECODE="1")
    config_text = "solutions = " + repr([{"name": "src", "url": CHROMIUM, "managed": False,
                                         "custom_deps": {}, "custom_vars": {}}]) + "\n"
    if not state.exists() and any(item.name != ".aegis-source.lock" for item in root.iterdir()):
        raise ValueError("首次接入需要空的 CI 专用目录，请保留已有工作区")
    with source_lock(root):
        # 仅接管由本工具在空目录创建的 checkout；不能强制重置开发者的源码。
        if not state.exists():
            if any(item.name != ".aegis-source.lock" for item in root.iterdir()):
                raise ValueError("首次接入需要空的 CI 专用目录，请保留已有工作区")
            candidate.write_json(state, {"schema": 1})
        previous = json.loads(state.read_text())
        if previous.get("schema") != 1 or src.is_symlink() or cfg.is_symlink():
            raise ValueError("CI 源码目录身份无效")
        if not cfg.exists():
            cfg.write_text(config_text)
        if cfg.read_text() != config_text:
            raise ValueError("CI 的 .gclient 与已登记配置不符")
        if (root / ".aegis-ci-lock").exists() or (src / "out/AegisRelease/.aegis/build.lock").exists():
            raise ValueError("构建机正在使用此源码")
        identity = patch_identity(patches)
        if (src / ".git").exists():
            if candidate.git(src, "remote", "get-url", "origin") != CHROMIUM:
                raise ValueError("Chromium 的 origin 不符")
            clean_checkout(src)
            if (src / "v8/.git").exists():
                clean_checkout(src / "v8")
            if previous.get("commit") == base and previous.get("patches") == identity:
                for path, key in ((src, "chromiumHead"), (src / "v8", "v8Head")):
                    if candidate.git(path, "rev-parse", "HEAD") != previous[key]:
                        raise ValueError(f"准备完成后源码被改动，检查 {path}")
                return
            # detached HEAD 有人工提交时保留；重放失败的部分提交也必须人工检查。
            for path, key, allowed in ((src, "chromiumHead", base), (src / "v8", "v8Head", previous.get("targetV8"))):
                # Git 可执行文件由可信主机解析；路径为本次专用 src 或 v8。
                # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
                if (path / ".git").exists() and subprocess.run(  # nosec B603
                        [candidate.git_executable(), "-C", str(path), "rev-parse", "--verify", "--quiet", "HEAD"],
                        shell=False, timeout=30, stdout=subprocess.DEVNULL).returncode == 0:
                    old_head = candidate.git(path, "rev-parse", "HEAD")
                    if old_head not in {previous.get(key), previous.get("pending" + key), allowed}:
                        raise ValueError(f"检测到未登记的源码提交，保留现场 {path}")
        else:
            run(Path(candidate.git_executable()), ["init", src], root)
            candidate.git(src, "remote", "add", "origin", CHROMIUM)
        if seed:
            register_seed(src, seed)
        candidate.git(src, "fetch", "--depth=1", "--no-tags", "origin", "refs/tags/" + version)
        if candidate.git(src, "rev-parse", "FETCH_HEAD^{commit}") != base:
            raise ValueError("官方标签已变化，停止同步")
        candidate.git(src, "checkout", "--detach", base)
        v8_base = candidate.git(src, "rev-parse", base + ":v8")
        previous.update(pendingchromiumHead=base, pendingv8Head=v8_base, targetV8=v8_base)
        candidate.write_json(state, previous)
        if (src / "v8/.git").exists():
            # gclient 需要从原始、无项目补丁的 V8 检出更新依赖。
            old_v8_base = previous.get("v8Base")
            if old_v8_base:
                candidate.git(src / "v8", "checkout", "--detach", old_v8_base)
                previous["pendingv8Head"] = old_v8_base
                candidate.write_json(state, previous)
        run(depot / "gclient", ["sync", "--nohooks", "--revision", "src@" + base], root, env)
        if candidate.git(src / "v8", "rev-parse", "HEAD") != v8_base:
            raise ValueError("gclient 未检出固定的 V8 提交")
        previous["pendingv8Head"] = v8_base
        candidate.write_json(state, previous)
        for path, sha, directory, key in ((src, base, patches, "chromiumHead"),
                                          (src / "v8", v8_base, patches / "v8", "v8Head")):
            if candidate.git(path, "rev-parse", "HEAD") != sha:
                raise ValueError(f"重放前基线不符 {path}")
            log = root / (key + "-patches.log")
            try:
                candidate.apply_if_base(path, sha, directory, log)
                candidate.verify_tree(path, sha, directory)
            except Exception:
                if log.exists():
                    print(log.read_bytes()[-4096:].decode(errors="replace"), flush=True)
                raise
            previous["pending" + key] = candidate.git(path, "rev-parse", "HEAD")
            candidate.write_json(state, previous)
        run(depot / "gclient", ["runhooks"], root, env)
        run(Path("/bin/bash"), [browser / "scripts/bootstrap-libtorrent.sh"], browser, env)
        candidate.write_json(state, {"schema": 1, "commit": base, "patches": identity,
                                    "v8Base": v8_base, "chromiumHead": previous["pendingchromiumHead"],
                                    "v8Head": previous["pendingv8Head"]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--depot-tools", required=True, type=Path)
    parser.add_argument("--browser", required=True, type=Path)
    args = parser.parse_args()
    seed = os.environ.get("AEGIS_MACOS_STABLE_SEED_ROOT")
    prepare(args.root, args.depot_tools.resolve(), args.browser.resolve(), Path(seed) if seed else None)
