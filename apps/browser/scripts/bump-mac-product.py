#!/usr/bin/env python3
"""递增桌面或统一发行的产品版本，同时生成 Chromium 可重放的补丁。"""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess  # nosec B404 - 仅执行 Git，参数分开传递。
import tempfile

from macos_sparkle import (
    MAX_INSTALL_SERIAL, PRODUCT_HEADER as HEADER, install_serial, product_goes_forward, product_label,
    product_parts, read_product, reset_train,
)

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


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"当前版本与文件内容不一致：{old}")
    return source.replace(old, new)


def version_patch(series, platform, before, after, new):
    build = int(new.rsplit(".", 1)[1])
    listed = series.read_text()
    numbers = re.findall(r"^(\d+)-[^/\n]+\.patch$", listed, re.MULTILINE)
    if not numbers or not listed.endswith("\n"):
        raise ValueError("产品补丁序列无效")
    name = f"{max(map(int, numbers)) + 1:04d}-bump-{platform}-build-{build}.patch"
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
        git(root, "commit", "-qam", f"build(browser)：升级到 {product_label(new, legacy=platform == 'android')}")
        mail = git(root, "format-patch", "-1", "--stdout", "--full-index", "--no-signature")
    return {series: (listed.encode(), (listed + name + "\n").encode()), patch: (None, mail)}


def advance(browser, requested=None, *, include_android=False, mac_install_serial=None):
    browser = Path(browser).resolve(strict=True)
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
        old, old_serial = read_product(before)
        source = product_parts(old)
        latest = source
        highest_build = source[-1]
        if include_android:
            metadata = browser / 'args/android-delivery-version.json'
            if metadata.exists() and '"productVersion"' in metadata.read_text():
                raise ValueError("Android 使用独立产品版本，不能与 Mac 同时递增")
            from ci.candidate import contract, read_candidate_pin
            _, patches = read_candidate_pin("android", browser, require_override=True)
            android_before = contract.android_version_header(browser, patches)
            android_version, android_number, android_label, old_code = contract.android_install_version(
                browser, android_before)
            android_parts = product_parts(android_version)
            latest = max(source, android_parts)
            highest_build = max(highest_build, android_number)
        new = requested or ".".join(map(str, (*latest[:3], highest_build + 1)))
        target = product_parts(new)
        if include_android and target[2] != 0:
            raise ValueError("旧 Android 客户端只支持修订号为 0 的联合发行")
        if include_android and (target <= android_parts or not android_number < target[-1] < 10000):
            raise ValueError("Android 的产品版本和四位构建号必须递增")
        maximum_build = MAX_INSTALL_SERIAL if reset_train(target) else 9999
        if max(target[:3]) > 65535 or target[-1] > maximum_build:
            raise ValueError("产品版本超出对应系列范围")
        if not product_goes_forward(new, old):
            raise ValueError("产品版本必须递增")
        if target[:3] != source[:3] and target[-1] != 1:
            raise ValueError("新产品系列首个构建号必须是 1")
        current_serial = install_serial(old, old_serial)
        serial = install_serial(new, current_serial + 1 if mac_install_serial is None else mac_install_serial)
        if serial <= current_serial:
            raise ValueError("Mac 安装序号必须递增")
        after = replace_once(before, f'"{old}"', f'"{new}"')
        old_label = product_label(old, legacy=old_serial is None)
        if f'"{product_label(old)}"' in before:
            old_label = product_label(old)
        after = replace_once(after, f'"{old_label}"', f'"{product_label(new)}"')
        if old_serial is None:
            after = replace_once(after, f'"{new}";', f'"{new}";\ninline constexpr unsigned kMacInstallSerial = {serial};')
        else:
            after, count = re.subn(r'(\bkMacInstallSerial\s*=\s*)[0-9]+;', rf'\g<1>{serial};', after)
            if count != 1:
                raise ValueError("Mac 安装序号定义无效")
        package = browser / "scripts/package.sh"
        package_before = package.read_text()
        package_after = replace_once(package_before, f'${{AEGIS_PACKAGE_VERSION:-{old}}}',
                                     f'${{AEGIS_PACKAGE_VERSION:-{new}}}')
        updated = {header: (before.encode(), after.encode()),
                   package: (package_before.encode(), package_after.encode())}
        updated.update(version_patch(browser / "patches/series", "desktop", before, after, new))
        if include_android:
            new_code = old_code - android_number + target[-1]
            if new_code > 2100000000:
                raise ValueError("Android versionCode 超出发行范围")
            android_after = replace_once(android_before, f'"{android_version}"', f'"{new}"')
            android_new_label = product_label(new, legacy=True)
            android_after = replace_once(android_after, f'"{android_label}"', f'"{android_new_label}"')
            updated.update(version_patch(patches / "series", "android", android_before, android_after, new))
            args_file = browser / "args/aegis-android.gn"
            args_before = args_file.read_text()
            args = replace_once(args_before, f'android_override_version_name = "{android_label}"',
                                f'android_override_version_name = "{android_new_label}"')
            args_after = replace_once(args, f'android_override_version_code = "{old_code}"',
                                      f'android_override_version_code = "{new_code}"')
            updated[args_file] = (args_before.encode(), args_after.encode())

        # 在临时索引中先生成一份产品仓差异，让 git apply 一起验证并落盘。
        with tempfile.TemporaryDirectory(prefix="aegis-product-changes-") as tmp:
            root = Path(tmp)
            git(root, "init", "-q")
            for original, (preimage, _) in updated.items():
                dest = root / original.relative_to(repo)
                dest.parent.mkdir(parents=True, exist_ok=True)
                if preimage is not None:
                    dest.write_bytes(preimage)
                    dest.chmod(original.stat().st_mode & 0o777)
            git(root, "add", ".")
            git(root, "commit", "-qm", "记录原始构建输入")
            for original, (_, content) in updated.items():
                (root / original.relative_to(repo)).write_bytes(content)
            git(root, "add", ".")
            delta = git(root, "diff", "--cached", "--binary", "--full-index")
            git(repo, "apply", "--whitespace=nowarn", "-", data=delta)
        return new


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--product-version", help="显式四段版本，默认只增加构建号")
    parser.add_argument("--mac-install-serial", type=int, help="显式指定已核对的 Mac 安装序号，默认沿源码递增")
    parser.add_argument("--include-android", action="store_true", help="一并递增 Android 安装版本及独立补丁")
    opts = parser.parse_args()
    try:
        print(advance(Path(__file__).resolve().parents[1], opts.product_version,
                      include_android=opts.include_android, mac_install_serial=opts.mac_install_serial))
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"产品版本未更新：{error}\n")
