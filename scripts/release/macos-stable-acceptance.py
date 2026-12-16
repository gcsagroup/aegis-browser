#!/usr/bin/env python3
"""验证本次正式构建的原生测试，以及最终 DMG 内浏览器的真实启动。"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import signal
# 系统工具、已编译的具名测试及实际待验收的浏览器均以独立 argv 启动。
import subprocess  # nosec B404
import tempfile

ROOT = Path(__file__).resolve().parents[2]
BROWSER = ROOT / "apps/browser"
SUITES = ("aegis_agent_core_unittests", "aegis_github_update_unittests")
APP = "Aegis Browser.app"
LAUNCHER = Path("Contents/MacOS/Aegis Browser")
FRAMEWORK = Path("Contents/Frameworks/Aegis Browser Framework.framework/Versions/Current/Aegis Browser Framework")
HEX = re.compile("[0-9a-f]{64}")
spec = importlib.util.spec_from_file_location("macos_sparkle", BROWSER / "scripts/macos_sparkle.py")
sparkle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sparkle)


def require(value, message):
    if not value:
        raise ValueError(message)


def system(tool, *args, timeout=60):
    if tool not in {"lipo", "otool", "codesign", "hdiutil", "xcrun", "spctl"}:
        raise ValueError("未登记的系统验收工具")
    program = Path("/usr/bin") / tool
    # 固定系统目录和工具名，DMG 及文件路径是独立参数。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    return subprocess.check_output([str(program), *map(str, args)], shell=False, timeout=timeout)  # nosec B603


def digest(path, offset=0, size=None):
    value = hashlib.sha256()
    with path.open("rb") as src:
        src.seek(offset)
        while size != 0:
            block = src.read(1024**2 if size is None else min(1024**2, size))
            if not block:
                require(size is None, "可执行文件的代码段不完整")
                break
            value.update(block)
            if size is not None:
                size -= len(block)
    return value.hexdigest()


def product_identity():
    return sparkle.read_product((BROWSER / "overlay" / sparkle.PRODUCT_HEADER).read_text())


def app_code(app):
    # Developer ID 签名改变签名区；两份真实 Mach-O 的指令字节应完全一致。
    hashes = {}
    for name, relative in (("launcher", LAUNCHER), ("framework", FRAMEWORK)):
        binary = (app / relative).resolve(strict=True)
        require(binary.is_relative_to(app.resolve()) and system("lipo", "-archs", binary).strip() == b"arm64",
                "需要包内的单架构 arm64 可执行文件")
        commands = system("otool", "-l", binary).decode()
        sections = re.findall(r"sectname __text\s+segname __TEXT\s+addr 0x[0-9a-fA-F]+\s+"
                              r"size (0x[0-9a-fA-F]+)\s+offset ([0-9]+)\s", commands)
        require(len(sections) == 1, "无法定位唯一的 Mach-O 指令段")
        size, offset = int(sections[0][0], 16), int(sections[0][1])
        require(size > 0 and offset > 0 and offset + size <= binary.stat().st_size, "无效的 Mach-O 指令段")
        hashes[name] = digest(binary, offset, size)
    return hashes


def run_suites(out, evidence):
    results = {}
    for suite in SUITES:
        binary = (out / suite).resolve(strict=True)
        require(binary.parent == out.resolve() and binary.name == suite, "测试程序必须属于当前编译目录")
        summary = evidence / (suite + ".json")
        # 两个测试目标来自固定列表及已核对的本次编译输出，绝不接受远端命令。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
        subprocess.run([str(binary), "--test-launcher-jobs=2", "--test-launcher-retry-limit=0",  # nosec B603
                        "--test-launcher-summary-output=" + str(summary)],
                       cwd=evidence, check=True, shell=False, timeout=900)
        data = json.loads(summary.read_text())
        runs = data.get("per_iteration_data")
        require(isinstance(runs, list) and len(runs) == 1 and runs[0], "原生测试没有实际用例")
        executed = runs[0]
        require(all(isinstance(samples, list) and samples and all(x.get("status") == "SUCCESS" for x in samples)
                    for samples in executed.values()), "原生回归包含跳过或失败的用例")
        results[suite] = {"passed": len(executed), "binarySha256": digest(binary), "summarySha256": digest(summary)}
    return results


def native(src, out, receipt):
    require(src.is_absolute() and out == src / "out/AegisRelease", "需要固定正式构建目录")
    app = out / APP
    sha = os.environ["GITHUB_SHA"]
    depot = Path(os.environ["DEPOT_TOOLS_DIR"])
    spec = importlib.util.spec_from_file_location("macos_dmg", Path(__file__).with_name("macos-dmg.py"))
    packager = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(packager)
    env = dict(os.environ, MACOS_EXPECTED_SOURCE_SHA=sha, MACOS_PRODUCT_CHECKOUT=str(ROOT), DEPOT_TOOLS_UPDATE="0",
               PATH=str(depot) + os.pathsep + os.environ["PATH"])
    with packager.app_build_lock(app, env):
        before = packager.verify_app_identity(app, env)
        require(depot.is_absolute() and depot == depot.resolve() and (depot / "autoninja").is_file(),
                "需要预先配置的 depot_tools")
        # 使用该 CI 主机已配置的工具，构建目标是本文件的固定白名单。
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
        subprocess.run([str(depot / "autoninja"), "-C", str(out), *SUITES], cwd=src, env=env,  # nosec B603
                       check=True, shell=False, timeout=12*3600)
        evidence = receipt.parent / "macos-native-summaries"
        evidence.mkdir()
        tests = run_suites(out, evidence)
        require(before == packager.verify_app_identity(app, env), "测试期间正式 App 的构建身份发生变化")
        code = app_code(app)
        version, serial = product_identity()
        bundle = sparkle.verify_product(sparkle.read_app(app), version, serial)
        receipt.write_text(json.dumps({"schema": "aegis-macos-native-v1", "source": sha, "version": version,
            "bundleVersion": bundle, "chromiumVersion": (BROWSER / "CHROMIUM_VERSION").read_text().strip(), "code": code,
            "tests": tests}, sort_keys=True) + "\n")


def launch_with_profile(app, profile, chromium_version):
    nonce = secrets.token_hex(16)
    page = profile.parent / "acceptance.html"
    page.write_text('<!doctype html><body><script>document.body.textContent="rendered-" + "' + nonce + '"</script>')
    # 无头 Chrome 仍实际启动主进程、GPU 和渲染进程。禁用交互式钥匙串和后台联网。
    launcher = (app / LAUNCHER).resolve(strict=True)
    require(launcher == app.resolve() / LAUNCHER and app.name == APP, "启动程序必须是待测试 App 内的固定可执行文件")
    command = [str(launcher), "--headless", "--no-first-run", "--no-default-browser-check",
               "--disable-background-networking", "--disable-component-update", "--use-mock-keychain",
               "--user-data-dir=" + str(profile)]
    # 版本与实际页面均从同一个签名包启动，独立资料目录不接触现用用户。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    version = subprocess.check_output([*command, "--version"], shell=False, timeout=20).decode().strip()  # nosec B603
    require(re.search(r"(?<![0-9.])" + re.escape(chromium_version) + r"(?![0-9.])", version),
            "实际浏览器报告的 Chromium 版本不符")
    # 可执行文件已限定在真实待验收包内，页面由本函数在临时目录创建。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    process = subprocess.Popen([*command, "--dump-dom", page.as_uri()], stdout=subprocess.PIPE,  # nosec B603
                               stderr=subprocess.PIPE, start_new_session=True, shell=False)
    try:
        html, errors = process.communicate(timeout=90)
        if process.returncode or ("<body>rendered-" + nonce + "</body>").encode() not in html:
            raise ValueError("安装包内浏览器未成功启动并渲染隔离页面：" +
                             errors.decode(errors="replace")[-800:])
    finally:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait(timeout=10)
    return version


def smoke(dmg, receipt):
    sha = os.environ["GITHUB_SHA"]
    version, serial = product_identity()
    chromium = (BROWSER / "CHROMIUM_VERSION").read_text().strip()
    require(dmg.name == f"GCSA-aegis-{version}-mac-arm64.dmg", "DMG 版本与源码不符")
    before = digest(dmg)
    requirement = runpy.run_path(str(Path(__file__).with_name("macos-developer-id.py")))["DEVELOPER_ID_REQUIREMENT"]
    system("codesign", "--verify", "--strict", "--test-requirement", requirement, dmg)
    with tempfile.TemporaryDirectory(prefix="aegis-final-dmg-") as temporary:
        temp = Path(temporary).resolve()
        mount = temp / "disk"
        mount.mkdir()
        system("hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, dmg, timeout=120)
        try:
            app = mount / APP
            require(app.is_dir() and not app.is_symlink(), "DMG 中未找到正式 App")
            info = sparkle.read_app(app)
            bundle = sparkle.verify_product(info, version, serial, stamped=True)
            require(info.get(sparkle.CHROMIUM_KEY) == chromium and info.get("CFBundleExecutable") == "Aegis Browser",
                    "最终 App 的 Chromium 版本或可执行文件不符")
            system("codesign", "--verify", "--deep", "--strict", "--test-requirement", requirement, app)
            system("spctl", "--assess", "--type", "execute", app, timeout=120)
            system("xcrun", "stapler", "validate", app, timeout=120)
            system("xcrun", "stapler", "validate", dmg, timeout=120)
            code = app_code(app)
            reported = launch_with_profile(app, temp / "profile", chromium)
        finally:
            system("hdiutil", "detach", mount, timeout=60)
    require(digest(dmg) == before, "隔离启动期间安装包发生变化")
    receipt.write_text(json.dumps({"schema": "aegis-macos-smoke-v1", "source": sha, "version": version,
        "bundleVersion": bundle, "chromiumVersion": chromium, "browserReported": reported, "rendered": True, "code": code,
        "dmgSha256": before}, sort_keys=True) + "\n")


def accepted_metadata(directory, version, source, serial=None):
    native_path, smoke_path = directory / "native.json", directory / "smoke.json"
    first = json.loads(native_path.read_text())
    final = json.loads(smoke_path.read_text())
    require(first.get("schema") == "aegis-macos-native-v1" and final.get("schema") == "aegis-macos-smoke-v1",
            "缺少正式构建及最终包的验收收据")
    require(all(row.get("version") == version and row.get("source") == source for row in (first, final))
            and re.fullmatch("[0-9a-f]{40}", source), "验收提交或版本不符")
    bundle = sparkle.bundle_version(version, serial)
    record_bundle = serial is not None or any("bundleVersion" in row for row in (first, final))
    if record_bundle:
        require(first.get("bundleVersion") == final.get("bundleVersion") == bundle, "验收回执的 Mac 安装版本与源码不符")
    code = first.get("code", {})
    require(set(code) == {"launcher", "framework"} and all(HEX.fullmatch(v) for v in code.values())
            and code == final.get("code"), "最终应用程序与原生测试的 Mach-O 代码摘要不符")
    tests = first.get("tests", {})
    require(set(tests) == set(SUITES) and all(type(s.get("passed")) is int and s["passed"] > 0 and
            HEX.fullmatch(s.get("summarySha256", "")) and HEX.fullmatch(s.get("binarySha256", ""))
            for s in tests.values()), "原生测试缺少可核对的执行回执")
    chromium = first.get("chromiumVersion", "")
    require(re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", chromium) and chromium == final.get("chromiumVersion")
            and chromium in final.get("browserReported", "") and final.get("rendered") is True,
            "安装包真实启动记录不完整")
    dmg_sha = digest(directory / f"GCSA-aegis-{version}-mac-arm64.dmg")
    require(final.get("dmgSha256") == dmg_sha, "验收后安装包内容有变")
    record = {"schema": "aegis-macos-stable-acceptance-v1", "source": source, "version": version,
            "dmgSha256": dmg_sha, "nativeSha256": digest(native_path), "smokeSha256": digest(smoke_path)}
    if record_bundle:
        record["bundleVersion"] = bundle
    return record


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    sub = args.add_subparsers(dest="action", required=True)
    n = sub.add_parser("native")
    n.add_argument("--source", type=Path, required=True)
    n.add_argument("--out", type=Path, required=True)
    n.add_argument("--receipt", type=Path, required=True)
    s = sub.add_parser("smoke")
    s.add_argument("--dmg", type=Path, required=True)
    s.add_argument("--receipt", type=Path, required=True)
    v = sub.add_parser("verify")
    v.add_argument("--directory", type=Path, required=True)
    opt = args.parse_args()
    if opt.action == "native":
        native(opt.source, opt.out, opt.receipt)
    elif opt.action == "smoke":
        smoke(opt.dmg, opt.receipt)
    else:
        version, serial = product_identity()
        source = os.environ["GITHUB_SHA"]
        published = runpy.run_path(str(Path(__file__).with_name("macos-stable-publish.py")))
        print(json.dumps(published["validated_files"](opt.directory, version, source, serial)[1]))
