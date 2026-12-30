"""核对成品的文档、同步、脚本及下载设置资源，并检查 Android 构建树中的应用图标。"""

import argparse
import gzip
import json
import plistlib
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
# 构建机仅需标准库。只允许下方禁用 DTD 的解析器读取限长的 Android 本地 XML。
from xml.etree.ElementTree import ParseError, TreeBuilder, XMLParser  # nosec B405
from zipfile import ZipFile

VIEWER = Path(__file__).resolve().parents[1] / "overlay/chrome/browser/resources/aegis/file_viewer"


BROWSER = Path(__file__).resolve().parents[1]
DESKTOP_SCRIPTS = (
    "account.js", "account_sync.js", "account_crypto.js", "account_signout.js",
    "account_bookmarks.js", "account_catalog.js", "account_merge.js", "account_settings.js",
    "account_local.js", "account_base.js", "account_proxy.js", "proxy.js",
    "enhancements.js", "enhancements_shared/core.js", "enhancements_shared/script_runtime.js",
    "enhancements_shared/site_rules.js", "enhancements_shared/i18n.js", "files.js", "markdown.js",
)


def unpack(data):
    return gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data


def verify_downloads(header, resources):
    # 路由处理器与模板可能被 Rollup 拆分。旧包中只有直接跳转链接。
    ids = re.findall(r"^#define IDR_SETTINGS_\w+_JS (\d+)$", header, re.MULTILINE)
    bundles = [unpack(resources.get(int(key), b"")) for key in ids]
    if not any(b"onDownloadEnhancementsClick_" in data for data in bundles) or not any(
            b"/aegisDownloads" in data and b'aegisDownloadsDescription' in data for data in bundles):
        raise SystemExit("下载设置缺少新版入口或点击处理器。")


def verify_source(src, android):
    pin = (json.loads((BROWSER / "ci-pins/android.json").read_text())["version"] if android
           else (BROWSER / "CHROMIUM_VERSION").read_text().strip())
    version = dict(line.split("=", 1) for line in (src / "chrome/VERSION").read_text().splitlines() if "=" in line)
    if ".".join(version[key] for key in ("MAJOR", "MINOR", "BUILD", "PATCH")) != pin:
        raise SystemExit("Chromium 源码与固定版本不一致。")
    return pin


def mac_resources(package, pin):
    with (package / "Contents/Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    if info.get("CFBundleShortVersionString") != pin:
        raise SystemExit("应用内核与固定版本不一致。")
    header = (BROWSER / "overlay/chrome/browser/ui/webui/help/aegis_github_update.h").read_text()
    for field in ("ProductVersion", "ProductVersionLabel"):
        expected = re.findall(r'k' + field + r'\[\] = "([^"]+)";', header)
        if expected != [info.get("Aegis" + field)]:
            raise SystemExit("Mac 应用产品版本与仓库不一致。")
    paths = list(package.glob("Contents/Frameworks/*.framework/Versions/" + pin + "/Resources/resources.pak"))
    if len(paths) != 1:
        raise SystemExit("应用缺少唯一匹配版本的资源包。")
    # 从旧版增量构建时，正确的资源可能已在磁盘上，但实际启动仍指向旧框架。
    versions = paths[0].parents[2]
    current = versions / "Current"
    if (not current.is_symlink() or current.resolve() != versions.resolve() / pin or
            any(p.is_dir() and p.name not in {pin, "Current"} for p in versions.iterdir())):
        raise SystemExit("Mac 应用框架存在旧版本或当前版本链接错误。")
    return paths[0]


def apply_resources(directory, patches, filters):
    """重放本仓库资源。过滤器仅由脚本指定，补丁内容通过标准输入传递。"""
    git = shutil.which("git.exe" if sys.platform == "win32" else "git")
    if not git or not Path(git).is_absolute():
        raise SystemExit("找不到构建机 Git。")
    # 只执行固定的 Git apply，不允许补丁路径、内容或文件名进入 shell。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    subprocess.run([git, "-c", "core.autocrlf=false", "apply", "--whitespace=nowarn", *filters, "-"],  # nosec B603
                   input=b"\n".join(patches), cwd=directory, check=True, shell=False)


def android_resources(product=False):
    # 从仓库顺序还原，不使用可能滞后的 Chromium 增量构建目录作参照。
    patches = Path(__file__).resolve().parents[1] / "patches-android"
    series = (patches / "series").read_text(encoding="utf-8").splitlines()
    start = next(i for i, name in enumerate(series) if name.endswith("-offline-file-viewer-assets.patch"))
    # Windows 检出时二进制补丁头也可能变成 CRLF。按字节还原构建用的 LF，
    # 禁止 Git 在临时目录再次转换，保证核对的是实际打包的脚本内容。
    files = [(patches / name).read_bytes().replace(b"\r\n", b"\n")
             for name in series[start:] if name.endswith(".patch")]
    prefix = "chrome/browser/resources/aegis/"
    with tempfile.TemporaryDirectory() as temp:
        apply_resources(temp, files, ["--include=" + prefix + "files.*",
                                      "--exclude=" + prefix + "enhancements_shared/tests/*",
                                      "--include=" + prefix + "enhancements*"])
        base = Path(temp) / prefix
        for name in ("files.js", "files.css", "files.html", "enhancements_shared/viewer.js"):
            if not (base / name).is_file():
                raise SystemExit("缺少 Android 阅读器文件：" + name)
        for path in sorted(base.rglob("*")):
            if path.is_file():
                yield path.relative_to(base).as_posix(), path

        if product:
            # 资料读写由后台文档独立加载，除可见账号页外还须核对自动同步及其依赖。
            names = (
                "account.html", "account_background.js", "account_auto.js",
                "account_mobile_base.js", "account_merge.js", "account_local.js", "account_settings.js",
                "account_bookmarks.js", "account_switches.js", "account_bookmark_sync.js",
                "account_version.js", "account_proxy.js", "proxy.js",
            )
            patterns = [f"diff --git a/{prefix}{name} ".encode() for name in names]
            changes = []
            for entry in series:
                if entry.endswith(".patch"):
                    content = (patches / entry).read_bytes()
                    if any(pattern in content for pattern in patterns):
                        changes.append(content.replace(b"\r\n", b"\n"))
            apply_resources(temp, changes, ["--include=" + prefix + name for name in names])
            for name in names:
                yield name, base / name


def _matches_source(path, data):
    # Windows 的 Git 检出可能把仓库文本改为 CRLF，构建树和 Linux 仍使用 LF。
    # 只还原源码侧的文本换行，不能放宽对包内字节、二进制资源或空文件的检查。
    if not data:
        return False
    expected = path.read_bytes()
    return data == expected or (
        path.suffix in {".js", ".html", ".css"} and data == expected.replace(b"\r\n", b"\n"))


def verify(header, resources, android=False, product=False):
    """以生成的编号核对成品，产品模式还检查同步页面及后台模块。"""
    ids = dict(re.findall(r"^#define IDR_AEGIS_(?:CAPTURE|ENHANCEMENT|ACCOUNT_QUOTA)_(\w+) (\d+)$",
                          header, re.MULTILINE))
    checked, stale = [], []
    def check(name, path):
        key = re.sub(r"[^A-Z0-9]", "_", name.upper())
        data = unpack(resources.get(int(ids.get(key, "-1")), b""))
        if not _matches_source(path, data):
            stale.append(name)
        checked.append(name)
    for path in sorted(VIEWER.rglob("*")):
        if path.is_file():
            check(path.relative_to(VIEWER.parent).as_posix(), path)
    if android:
        for name, path in android_resources(product):
            check(name, path)
    elif product:
        for name in DESKTOP_SCRIPTS:
            check(name, VIEWER.parent / name)
    if stale or not checked:
        raise SystemExit("成品资源缺失或版本不符：" + ", ".join(stale))
    print(f"已核对 {len(checked)} 个资源，与仓库源码一致。")


def android_pak(package):
    # APK 的 assets 位于根目录，AAB 放在模块目录内。拒绝不同模块的重复资源。
    pattern = r"[^/]+/" if package.suffix == ".aab" else ""
    pattern += r"assets/resources\.pak(?:\+\d+\+)?"
    with ZipFile(package) as archive:
        entries = [name for name in archive.namelist() if re.fullmatch(pattern, name)]
        if len(entries) != 1:
            raise SystemExit("Android 成品缺少唯一的 resources.pak。")
        return archive.read(entries[0])


class AndroidResourceTree(TreeBuilder):
    """图标和主题只需要元素树，在任何实体声明展开前拒绝整个文档类型。"""

    def doctype(self, name, pubid, system):
        raise SystemExit("Android 资源不允许声明 DTD。")


def android_xml(path):
    """只解析固定路径的小型构建资源，不解析外部实体或加载引用文件。"""
    limit = 1024 * 1024
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise SystemExit(f"Android 资源过大：{path.name}")
    parser = XMLParser(target=AndroidResourceTree())
    try:
        parser.feed(data)
        return parser.close()
    except ParseError as exc:
        raise SystemExit(f"Android 资源格式错误：{path.name}") from exc


def verify_android_icons(src):
    """检查已重放的 Android 构建树，避免圆形入口或冷启动主题单独回退到上游图标。"""
    java = src / "chrome/android/java"
    android = "{http://schemas.android.com/apk/res/android}"
    # 只比较图层引用。资源编号和 APK 内的文件名会在打包优化时改变。
    for name in ("ic_launcher", "ic_launcher_round"):
        icon = android_xml(java / f"res_base/drawable/{name}.xml")
        layers = {item.tag: item.get(android + "drawable") for item in icon}
        if icon.tag != "adaptive-icon" or layers != {
            "background": "@mipmap/layered_app_icon_background",
            "foreground": "@mipmap/layered_app_icon_foreground",
            "monochrome": "@drawable/themed_app_icon",
        }:
            raise SystemExit(f"Android 自适应图标图层不一致：{name}")

    brand = java / "res_chromium_base"
    foreground = android_xml(brand / "mipmap-nodpi/layered_app_icon_foreground.xml")
    if (foreground.tag != "inset" or foreground.get(android + "drawable") != "@mipmap/layered_app_icon"
            or foreground.get(android + "inset") != "14%"):
        raise SystemExit("Android 启动图标未使用正式图稿或安全区不一致。")

    # 普通入口与已打开标签页使用不同主题，两者都应交给系统应用遮罩。
    styles = android_xml(java / "res/values/styles.xml")
    for theme in ("LauncherTheme", "Base.Theme.Chromium.TabbedMode"):
        item = styles.find(f"./style[@name='{theme}']/item[@name='android:windowSplashScreenAnimatedIcon']")
        if item is None or item.text != "@drawable/ic_launcher":
            raise SystemExit(f"Android 启动画面未使用应用图标：{theme}")

    # 登录动效与默认图标叠放。首帧不能遮住图标，登录时下层还会切换为账号头像。
    animation = src / "components/browser_ui/styles/android/java/res_chromium/raw/signin_spin.json"
    layers = json.loads(animation.read_text(encoding="utf-8"))["layers"]
    def transparent_at_start(layer):
        opacity = layer.get("ks", {}).get("o", {}).get("k")
        return opacity == 0 or (isinstance(opacity, list) and opacity
                                and isinstance(opacity[0], dict) and opacity[0].get("s") == [0])

    if not layers or not all(transparent_at_start(layer) for layer in layers):
        raise SystemExit("Android 登录动画首帧遮挡了应用图标。")


def verify_android_torrent(package, out):
    # 只检查资源包会漏掉独立加载的传输库。两份文件均须来自本次构建。
    inputs = out.parent / ".aegis-torrent-input" / out.name
    prefix = "base/" if package.suffix == ".aab" else ""
    with ZipFile(package) as archive:
        for relative in ("lib/arm64-v8a/libaegis_torrent.so", "assets/AegisTorrentNotices.txt"):
            source = inputs / Path(relative).name
            name = prefix + relative
            if (archive.namelist().count(name) != 1 or not source.is_file()
                    or not source.stat().st_size or archive.read(name) != source.read_bytes()):
                raise SystemExit(f"Android BT 组件缺失或与构建输入不符：{name}")


def verify_apk_version(badging, expected):
    package = re.search(r"^package: (.+)$", badging, re.MULTILINE)
    fields = dict(re.findall(r"(\w+)='([^']*)'", package.group(1))) if package else {}
    if (fields.get("name") != "com.gcsa.aegis" or
            fields.get("versionCode") != str(expected["versionCode"]) or
            fields.get("versionName") != expected["versionName"]):
        raise SystemExit("APK 包名或安装版本与当前产品配置不一致。")


def check_apk(package, src):
    tools = src / "third_party/android_sdk/public/build-tools"
    binaries = [path for path in tools.glob("*/aapt2") if path.is_file()]
    if not binaries:
        raise SystemExit("缺少固定 Android SDK 的 aapt2，无法校验 APK。")
    tool = max(binaries, key=lambda p: tuple(map(int, re.findall(r"\d+", p.parent.name))))
    expected = json.loads(subprocess.check_output([
        sys.executable, "-B", str(BROWSER / "scripts/verify-build-source.py"),
        "--android-package-inputs", "json"], text=True, timeout=120))
    verify_apk_version(subprocess.check_output(
        [str(tool), "dump", "badging", str(package)], text=True, encoding="utf-8", timeout=120), expected)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--src", type=Path, required=True, help="Chromium 源码根目录")
    parser.add_argument("--out", type=Path, required=True, help="本次构建输出目录")
    parser.add_argument("package", type=Path, help="Android APK、AAB、Mac App 或桌面 resources.pak")
    parser.add_argument("--product", action="store_true", help="同时检查固定内核及核心产品功能")
    args = parser.parse_args()
    android = args.package.suffix in {".apk", ".aab"}
    if args.product:
        pin = verify_source(args.src, android)
        if args.package.suffix == ".app":
            args.package = mac_resources(args.package, pin)
    sys.path.insert(0, str(args.src / "tools/grit"))
    from grit.format.data_pack import ReadDataPackFromString
    if android:
        if args.product:
            verify_android_icons(args.src)
            verify_android_torrent(args.package, args.out)
        if args.product and args.package.suffix == ".apk":
            check_apk(args.package, args.src)
        raw = android_pak(args.package)
    else:
        raw = args.package.read_bytes()
    header = (args.out / "gen/chrome/grit/aegis_resources.h").read_text(encoding="utf-8")
    resources = ReadDataPackFromString(raw).resources
    verify(header, resources, android, args.product)
    if args.product and not android:
        verify_downloads((args.out / "gen/chrome/grit/settings_resources.h").read_text(), resources)


if __name__ == "__main__":
    main()
