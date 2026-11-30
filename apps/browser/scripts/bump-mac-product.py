#!/usr/bin/env python3
"""递增桌面产品版本，同时生成 Chromium 可重放的补丁。"""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess  # nosec B404 - 仅执行 Git，参数分开传递。
import tempfile

HEADER = Path("chrome/browser/ui/webui/help/aegis_github_update.h")
VERSION = re.compile(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}")
# 相同的版本与源码总是生成相同的补丁，云端可以重新计算并核对候选树。
GIT_ENV = {
    "GIT_AUTHOR_NAME": "GCSA Aegis", "GIT_COMMITTER_NAME": "GCSA Aegis",
    "GIT_AUTHOR_EMAIL": "builds@users.noreply.github.com",
    "GIT_COMMITTER_EMAIL": "builds@users.noreply.github.com",
    "GIT_AUTHOR_DATE": "2000-01-01T00:00:00Z",
    "GIT_COMMITTER_DATE": "2000-01-01T00:00:00Z",
}


def git(directory, *args, data=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    path = shutil.which("git")
    if not path:
        raise ValueError("未找到 Git")
    executable = str(Path(path).resolve(strict=True))
    if not args or args[0] not in {"am", "init", "rev-parse", "add", "commit", "format-patch", "diff", "apply"}:
        raise ValueError("版本工具只允许自身使用的 Git 子命令")
    # 可执行文件取自构建机，版本已检查；保持独立参数，禁止 shell、Git 钩子及全局配置。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
    return subprocess.run([executable, "-C", str(directory), "-c", "core.hooksPath=/dev/null",  # nosec B603
                           "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", *args],
                          input=data, stdout=subprocess.PIPE, check=True, shell=False, timeout=90,
                          env={**env, **GIT_ENV, "GIT_CONFIG_NOSYSTEM": "1",
                               "GIT_CONFIG_GLOBAL": os.devnull}).stdout


def label(version):
    major, minor, _, build = version.split(".")
    return f"Ver {major}.{minor} ({int(build):03d})"


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"当前版本与文件内容不一致：{old}")
    return source.replace(old, new)


def advance(browser, requested=None):
    repo = browser.parent.parent
    git_dir = Path(os.fsdecode(git(repo, "rev-parse", "--absolute-git-dir").strip()))
    with (git_dir / "aegis-product-version.lock").open("a") as lock:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        header = browser / "overlay" / HEADER
        before = header.read_text()
        found = re.findall(r'kProductVersion\[\] = "([^"]+)";', before)
        if len(found) != 1 or not VERSION.fullmatch(found[0]):
            raise ValueError("无法读取唯一的四段产品版本")
        old = found[0]
        new = requested or f"{old.rsplit('.', 1)[0]}.{int(old.rsplit('.', 1)[1]) + 1}"
        if not VERSION.fullmatch(new):
            raise ValueError("产品版本必须是无前导零的四段数字")
        source = tuple(map(int, old.split(".")))
        target = tuple(map(int, new.split(".")))
        if max(target) > 4294967295 or target <= source or target[-1] <= source[-1]:
            raise ValueError("产品版本和构建号均须递增，且每段须在 uint32 范围内")
        after = replace_once(before, f'"{old}"', f'"{new}"')
        after = replace_once(after, f'"{label(old)}"', f'"{label(new)}"')
        package = browser / "scripts/package.sh"
        package_after = replace_once(package.read_text(), f'${{AEGIS_PACKAGE_VERSION:-{old}}}',
                                     f'${{AEGIS_PACKAGE_VERSION:-{new}}}')
        series = browser / "patches/series"
        listed = series.read_text()
        numbers = re.findall(r"^(\d+)-[^/\n]+\.patch$", listed, re.MULTILINE)
        if not numbers or not listed.endswith("\n"):
            raise ValueError("桌面补丁序列无效")
        name = f"{max(map(int, numbers)) + 1:04d}-bump-desktop-build-{target[-1]}.patch"
        patch = series.parent / name
        if patch.exists():
            raise ValueError(f"目标补丁已存在：{name}")

        with tempfile.TemporaryDirectory(prefix="aegis-product-version-") as tmp:
            root = Path(tmp)
            git(root, "init", "-q")
            path = root / HEADER
            path.parent.mkdir(parents=True)
            path.write_text(before)
            git(root, "add", str(HEADER))
            git(root, "commit", "-qm", "记录当前产品版本")
            path.write_text(after)
            git(root, "commit", "-qam", f"build(browser)：升级到 {label(new)}")
            mail = git(root, "format-patch", "-1", "--stdout", "--full-index", "--no-signature")

        # 在临时索引中先生成一份产品仓差异，让 git apply 一起验证并落盘。
        with tempfile.TemporaryDirectory(prefix="aegis-product-changes-") as tmp:
            root = Path(tmp)
            git(root, "init", "-q")
            updated = {header: after.encode(), package: package_after.encode(),
                       series: (listed + name + "\n").encode(), patch: mail}
            for original in updated:
                dest = root / original.relative_to(repo)
                dest.parent.mkdir(parents=True, exist_ok=True)
                if original.exists():
                    dest.write_bytes(original.read_bytes())
                    dest.chmod(original.stat().st_mode & 0o777)
            git(root, "add", ".")
            git(root, "commit", "-qm", "记录原始构建输入")
            for original, content in updated.items():
                (root / original.relative_to(repo)).write_bytes(content)
            git(root, "add", ".")
            delta = git(root, "diff", "--cached", "--binary", "--full-index")
            git(repo, "apply", "--whitespace=nowarn", "-", data=delta)
        return new


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--product-version", help="显式四段版本，默认只增加构建号")
    opts = parser.parse_args()
    try:
        print(advance(Path(__file__).resolve().parents[1], opts.product_version))
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"产品版本未更新：{error}\n")
