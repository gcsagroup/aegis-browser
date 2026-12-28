#!/usr/bin/env python3
"""Offline generation and package checks for Aegis-added third-party notices.

Chromium's generated chrome://credits remains required separately. This is not
a complete SBOM, a linker inventory, or a release-qualification decision.
"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
ENHANCEMENTS = "apps/browser/overlay/chrome/browser/resources/aegis/enhancements_shared/vendor"
FILE_VIEWER = "apps/browser/overlay/chrome/browser/resources/aegis/file_viewer/vendor"
FILE_VIEWER_NOTICES = ["NOTICE.txt", "Mammoth-LICENSE.txt", "SheetJS-LICENSE.txt"]
LOCAL_AI = "apps/browser/overlay/chrome/browser/resources/aegis_agent/local_ai"
RULES = "apps/ios/BrowserKit/Resources"
SDK = "scripts/licenses/sdk-licenses"
ACCESS = "scripts/licenses/access-core"
IOS_CORE = "apps/ios/EmbeddedCore"
MAC_CORE = "apps/browser/access-owned-core"
MAC_CORE_LOCK = f"{MAC_CORE}/owned-core-lock.json"
GPLV3 = "scripts/licenses/geosite/xtls-gpl-3.0.txt"
GO_COMPANION_LICENSES = {
    "github.com/juju/ratelimit": (
        "GNU GPL v3 (accompanies the LGPLv3 under section 4(b))", GPLV3),
    "github.com/klauspost/compress": ("Finite State Entropy (BSD terms)", f"{ACCESS}/finite-state-entropy-BSD.txt"),
    "github.com/molecule-man/go-brrr": ("Arm Optimized Routines (MIT terms)", f"{ACCESS}/arm-optimized-routines-MIT.txt"),
    "github.com/refraction-networking/utls": ("quic-go (MIT terms)", f"{ACCESS}/quic-go-MIT.txt"),
}
IOS_OUTPUT = "apps/ios/AegisApp/ThirdPartyNotices.txt"
MAC_OUTPUT = "apps/browser/MACOS_THIRD_PARTY_NOTICES.txt"
JS_LICENSES = ["markdown-it-LICENSE", "DOMPurify-LICENSE", "task-lists-LICENSE",
               "acorn-LICENSE", "highlight-LICENSE"]


def read(root, relative):
    path = root / relative
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Missing or symlinked notice input: {relative}")
    return path.read_bytes()


def sdk_records(root):
    records = json.loads(read(root, f"{SDK}/manifest.json"))
    pins = json.loads(read(root, "apps/ios/Aegis.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"))["pins"]
    expected = {(p["identity"], p["state"]["version"], p["state"]["revision"], p["location"]) for p in pins}
    actual = {(p["identity"], p["version"], p["revision"], p["repository"]) for p in records}
    if expected != actual or len(records) != len(expected):
        raise ValueError("Swift Package pins changed; refresh the SDK license inventory")
    for item in records:
        for notice in [item, *item.get("additionalNotices", [])]:
            name = notice["file"]
            if Path(name).name != name:
                raise ValueError("Invalid SDK license filename")
            if hashlib.sha256(read(root, f"{SDK}/{name}")).hexdigest() != notice["sha256"]:
                raise ValueError(f"SDK license hash mismatch: {item['identity']} / {name}")
    return records


def access_core_records(root):
    records = json.loads(read(root, f"{ACCESS}/manifest.json"))
    if not records:
        raise ValueError("Access-core license inventory is empty")
    for item in records:
        name = item["file"]
        if Path(name).name != name:
            raise ValueError("Invalid access-core license filename")
        if hashlib.sha256(read(root, f"{ACCESS}/{name}")).hexdigest() != item["sha256"]:
            raise ValueError(f"Access-core license hash mismatch: {item['identity']}")
        for key in ("identity", "version", "license", "commit", "repository", "url"):
            if not item.get(key):
                raise ValueError(f"Access-core license missing {key}: {name}")
    return records


def go_runtime_records(root, platform, build_info=None):
    inventory = json.loads(read(root, f"{ACCESS}/go-runtime.json"))
    if platform == "android":
        # 从实际链接的 ELF 读取依赖。Go 的 replace 使用替代模块的版本。
        inventory["goVersion"] = inventory["androidGoVersion"]
        go_version = build_info["GoVersion"].removeprefix("go")
        available = {(item["module"], item["version"]): item
                     for item in inventory["modules"] + inventory["androidModules"]}
        modules = []
        for dep in build_info["Deps"]:
            if dep["Path"] == "aegis.browser/ios/embeddedcore":
                continue
            module = dep.get("Replace", dep)
            modules.append(available[module["Path"], module["Version"]])
    elif platform == "ios":
        lock = json.loads(read(root, f"{IOS_CORE}/embedded-core-lock.json"))
        go_version = lock["toolchain"]["go"]
        for name in ("go.mod", "go.sum"):
            actual = hashlib.sha256(read(root, f"{IOS_CORE}/bridge/{name}")).hexdigest()
            if actual != inventory["iosInputs"][name]:
                raise ValueError(f"iOS Go pins changed in {name}; refresh the Access runtime license inventory")
    else:
        raw_lock = read(root, MAC_CORE_LOCK)
        if hashlib.sha256(raw_lock).hexdigest() != inventory["macosLockSha256"]:
            raise ValueError("macOS core pins changed; refresh the Access runtime license inventory")
        go_version = json.loads(raw_lock)["toolchain"]["go"]
    if go_version != inventory["goVersion"]:
        raise ValueError("Go toolchain changed; refresh the Access runtime license inventory")
    if platform != "android":
        modules = [item for item in inventory["modules"] if platform == "ios" or item["macos"]]
    paths = [item["module"] for item in modules]
    if len(paths) != len(set(paths)) or "github.com/xtls/xray-core" not in paths:
        raise ValueError("Invalid Access runtime license inventory")
    for records in [inventory["goNotices"], *(item["notices"] for item in modules)]:
        if not records:
            raise ValueError("Missing Access runtime license materials")
        for notice in records:
            name = notice["file"]
            if Path(name).name != name:
                raise ValueError("Invalid Access runtime license filename")
            if hashlib.sha256(read(root, f"{ACCESS}/{name}")).hexdigest() != notice["sha256"]:
                raise ValueError(f"Access runtime license hash mismatch: {name}")
    return inventory, modules


def verify_go_notice_sources(root, materials, upstream):
    for item in materials:
        relative = PurePosixPath(item["upstreamFile"])
        if relative.is_absolute() or ".." in relative.parts or not relative.parts:
            raise ValueError(f"Invalid upstream notice path: {relative}")
        source = read(upstream, relative)
        if lines := item.get("lines"):
            first, last = lines
            if not 1 <= first <= last <= len(source.splitlines()):
                raise ValueError(f"Invalid notice line range: {relative}")
            source = b"".join(source.splitlines(keepends=True)[first - 1:last])
        if source != read(root, f"{ACCESS}/{item['file']}"):
            raise ValueError(f"Access runtime notice differs from its pinned source: {relative} in {upstream.name}")


def notice_section(root, title, path, attribution=""):
    return (f"\n{'=' * 72}\n{title}\nSource file: {path}\n\n" + attribution
            + read(root, path).decode("utf-8").rstrip() + "\n")


def render_access_runtime(platform, root=ROOT, *, build_info=None):
    sections = ["\nAccess runtime open-source notices\n"]

    def append_license(label, path):
        sections.append(f"\n{label}:\n\n" + read(root, path).decode("utf-8").rstrip() + "\n")

    def include_go(title, materials, source):
        first, *rest = materials
        # Keep each dependency's source and primary license together in the
        # existing per-component notice view. Preserve additional notice texts.
        sections.append(notice_section(root, title, f"{ACCESS}/{first['file']}", source + "\n\n"))
        for item in rest:
            append_license(f"Upstream {item['upstreamFile']}", f"{ACCESS}/{item['file']}")

    inventory, modules = go_runtime_records(root, platform, build_info)
    xray = next(item for item in access_core_records(root) if item["identity"] == "Xray-core")
    for item in modules:
        title = f"{item['module']} {item['version']}"
        source = f"Source code for this version: {item['source']}"
        if archive := item.get("sourceArchive"):
            source += f"\nGo module source archive: {archive}"
        if item["module"] == "github.com/xtls/xray-core":
            if xray["commit"][:12] != item["version"].rsplit("-", 1)[-1]:
                raise ValueError("Xray notice version differs from the Go module pin")
            title = f"Xray-core {xray['version']} — {xray['license']}"
            if platform == "macos":
                source += ("\nThe macOS binary uses the above upstream revision plus the Aegis patch.\n"
                           "The covered source, including the modified files, is available under MPL-2.0.\n"
                           f"Patch, source lock and build instructions: {inventory['macosSourceSnapshot']}")
        include_go(title, item["notices"], source)
        if companion := GO_COMPANION_LICENSES.get(item["module"]):
            append_license(*companion)
    include_go(f"Go {inventory['goVersion']} — runtime and standard library", inventory["goNotices"],
               f"Source code for this version: https://go.dev/dl/go{inventory['goVersion']}.src.tar.gz")
    return "\n".join(sections)


def render(platform, root=ROOT, *, bundled_xray=False):
    sections = ["GCSA Aegis — Third-party licenses and acknowledgements\n",
                "Third-party works retain their own licenses. These notices do not change those licenses.\n"]

    def include(title, path, attribution=""):
        sections.append(notice_section(root, title, path, attribution))

    include("Web enhancements — component versions and sources", f"{ENHANCEMENTS}/NOTICE.txt")
    for name in JS_LICENSES:
        include(name, f"{ENHANCEMENTS}/{name}")
    for name in FILE_VIEWER_NOTICES:
        include(f"离线文件查看器 — {name}", f"{FILE_VIEWER}/{name}")
    if platform == "macos":
        sections.append("\nChromium and its bundled dependencies: open chrome://credits in Aegis.\n"
                        "The following notices supplement, and do not replace, Chromium's generated credits.\n")
        include("libtorrent-rasterbar 2.1.1 — BSD-3-Clause — https://www.libtorrent.org/",
                "apps/browser/overlay/third_party/aegis_libtorrent/LICENSE")
        for title, name in [("libtorrent upstream complete license and component notices", "UPSTREAM_LICENSE.txt"),
                            ("Apple Public Source License 2.0", "APSL-2.0.txt"),
                            ("Bundled routing-header source availability", "SOURCE_OFFER.txt")]:
            include(title, f"apps/browser/overlay/third_party/aegis_libtorrent/{name}")
        include("Boost headers used by the libtorrent integration — Boost Software License 1.0",
                "apps/browser/overlay/third_party/aegis_libtorrent/BOOST_LICENSE_1_0.txt")
        for title, name in [("libtorrent bundled try_signal — BSD-3-Clause", "TRY_SIGNAL_LICENSE.txt"),
                            ("libtorrent bundled ed25519 — public-domain and zlib declarations", "ED25519_LICENSE.txt")]:
            include(title, f"apps/browser/overlay/third_party/aegis_libtorrent/{name}")
        include("Local translation and model runtime — sources and modifications", f"{LOCAL_AI}/NOTICE.txt")
        for name in ["bergamot/LICENSE", "vendor/fzstd-LICENSE", "vendor/js-md5-LICENSE", "vendor/onnxruntime-web-LICENSE", "vendor/onnxruntime-web-NOTICES"]:
            include(name, f"{LOCAL_AI}/{name}")
        sections.append("\nBergamot modified source is distributed in the Aegis source repository:\n"
                        "https://github.com/gcsagroup/aegis-browser/tree/ea594be84df63c0514b94f9ab3873b36a2af3752/"
                        "apps/browser/overlay/chrome/browser/resources/aegis_agent/local_ai/bergamot\n"
                        "Downloaded model weights have separate notices and are not covered by this inventory.\n")
        if bundled_xray:
            sections.append(render_access_runtime("macos", root))
    elif platform == "ios":
        include(
            "GeoSite standard data — sources and licenses",
            GPLV3,
            "The unmodified standard geosite.dat is shipped in the iOS app. It provides the domestic and overseas rule inputs.\n"
            "Distribution: https://github.com/XTLS/Xray-rules-dat/releases/tag/20261203192555\n"
            "Pinned converter source, included input data, and input download scripts: "
            "https://github.com/XTLS/Xray-rules-dat/tree/71449413dd268821143695c5bf3720545f392e63\n"
            "Upstream release workflow: "
            "https://github.com/XTLS/Xray-rules-dat/blob/20261203192555/.github/workflows/release.yml\n"
            "The release identifies the converter revision. It does not include a snapshot of every downloaded rule input.\n"
            "The GeoSite tools have their own MIT terms. The data comes from the following sources.\n"
            "V2Fly Domain List Community — MIT — https://github.com/v2fly/domain-list-community\n"
            "GFWList data — LGPL-2.1 — https://github.com/gfwlist/gfwlist/blob/master/list.txt\n"
            "Iran-v2ray-rules — GPL-3.0 — https://github.com/Chocolate4U/Iran-v2ray-rules\n"
            "DynX-AntiBan-Domains — MIT — https://github.com/MrDevAnony/DynX-AntiBan-Domains\n"
            "Re:filter lists — https://github.com/1andrevich/Re-filter-lists\n"
            "Iran sanctioned domains — https://github.com/armanlife/iran-sanctioned-domains\n"
            "RunetFreedom domains — https://github.com/runetfreedom/russia-domains-list\n"
            "Antifilter.Download community list — https://community.antifilter.download/list/domains.lst\n\n"
            "XTLS project license — GPL-3.0 — https://github.com/XTLS/Xray-rules-dat/blob/20261203192555/LICENSE\n\n",
        )
        include("V2Fly Domain List Community and inherited GeoSite tools — MIT",
                f"{ACCESS}/v2fly-domain-list-community.txt",
                "Inherited license: https://github.com/XTLS/Xray-rules-dat/blob/71449413dd268821143695c5bf3720545f392e63/LICENSE-inherited\n\n")
        include("GFWList data — LGPL-2.1", "scripts/licenses/geosite/gfwlist-lgpl-2.1.txt",
                "Source project: https://github.com/gfwlist/gfwlist\n"
                "The encoding and conversion scripts are available in the XTLS source linked above.\n\n")
        include("EasyList and EasyPrivacy — The EasyList authors", f"{RULES}/FILTER-LICENSE.txt")
        include("NoCoin — Hosh — https://github.com/hoshsadiq/adblock-nocoin-list", f"{RULES}/nocoin-LICENSE.txt")
        include("Phishing Block List — The Block List Project", f"{RULES}/phishing-LICENSE.txt")
        include("Rule snapshot provenance", f"{RULES}/security-rules-sources.json")
        sections.append("\nPublic Suffix List — MPL-2.0\n"
                        "The unmodified source list is included in AegisPolicyKit.framework/public_suffix_list.dat.\n"
                        "Source snapshot: https://github.com/publicsuffix/list/blob/"
                        "3929462652695bad04f0a27afb600974014a3c8b/public_suffix_list.dat\n")
        include("Mozilla Public License 2.0 (Public Suffix List)", f"{LOCAL_AI}/bergamot/LICENSE")
        sections.append(render_access_runtime("ios", root))
        reference = next(item for item in access_core_records(root) if item["identity"] == "libXray")
        include(f"libXray {reference['version']} — {reference['license']} (reference only)",
                f"{ACCESS}/{reference['file']}",
                f"Source reference: {reference['repository']}/tree/{reference['commit']}\n"
                "The iOS app links the Aegis bridge to Xray-core. It does not link libXray.\n\n")
        sections.append("\nSwift Package SDK notices\n"
                        "This section preserves the repository license for every resolved package, including optional dependencies.\n"
                        "It is not an assertion that each package is linked into this app.\n"
                        "Repository source licenses do not establish the license of precompiled SDK binaries.\n"
                        "Google Analytics is not open source; use is also subject to Google's applicable SDK/service terms:\n"
                        "https://developers.google.com/terms and https://firebase.google.com/terms/analytics\n")
        for item in sdk_records(root):
            include(f"{item['identity']} {item['version']}\n{item['url']}", f"{SDK}/{item['file']}")
            for notice in item.get("additionalNotices", []):
                include(f"{notice['component']}\n{notice['url']}", f"{SDK}/{notice['file']}")
    else:
        raise ValueError("Unsupported notice platform")
    return "\n".join(sections).encode("utf-8")


def check_outputs(root=ROOT):
    for platform, path in [("ios", IOS_OUTPUT), ("macos", MAC_OUTPUT)]:
        if read(root, path) != render(platform, root):
            raise ValueError(f"Stale generated notices: {path}; run scripts/licenses/third_party_notices.py generate")
    go_runtime_records(root, "macos")


def ipa_members(root=ROOT):
    """License resources which must survive Xcode's archive/export steps."""
    members = {"Payload/Aegis.app/ThirdPartyNotices.txt": render("ios", root)}
    framework = "Payload/Aegis.app/Frameworks/BrowserKit.framework/"
    for name in ["FILTER-LICENSE.txt", "nocoin-LICENSE.txt", "phishing-LICENSE.txt", "security-rules-sources.json"]:
        members[framework + name] = read(root, f"{RULES}/{name}")
    for name in [*JS_LICENSES, "NOTICE.txt"]:
        members[framework + "enhancements_shared/vendor/" + name] = read(root, f"{ENHANCEMENTS}/{name}")
    for name in [*FILE_VIEWER_NOTICES, "markdown-it-LICENSE", "DOMPurify-LICENSE"]:
        members["Payload/Aegis.app/file_viewer/vendor/" + name] = read(root, f"{FILE_VIEWER}/{name}")
    members["Payload/Aegis.app/Frameworks/AegisPolicyKit.framework/public_suffix_list.dat"] = read(root, "apps/ios/AegisPolicyKit/Resources/public_suffix_list.dat")
    return members


def verify_ipa(archive, root=ROOT):
    if len(archive.namelist()) != len(set(archive.namelist())):
        raise ValueError("Ambiguous IPA members")
    for name, content in ipa_members(root).items():
        try:
            info = archive.getinfo(name)
        except KeyError as exc:
            raise ValueError(f"Missing IPA license resource: {name}") from exc
        if info.file_size != len(content) or archive.read(info) != content:
            raise ValueError(f"IPA license resource differs from source: {name}")


def bundled_macos_xray(bundle, root):
    assets = list((bundle / "Contents").rglob("AegisAlphaAccess"))
    if not assets:
        return False
    lock = json.loads(read(root, MAC_CORE_LOCK))
    for directory in assets:
        binary = directory / "xray"
        if directory.is_symlink() or binary.is_symlink() or not binary.is_file():
            raise ValueError("Invalid bundled macOS Xray path")
        if hashlib.sha256(binary.read_bytes()).hexdigest() != lock["artifact"]["sha256"]:
            raise ValueError("Bundled macOS Xray has no matching license and source record")
    return True


def install_macos(bundle, root=ROOT, *, verified_product=False):
    if bundle.is_symlink():
        raise ValueError("Symlink in staged macOS application path")
    # macOS temporary directories may have the system /var -> /private/var alias.
    # Resolve the chosen bundle, then reject symlinks inside that bundle.
    bundle = bundle.resolve()
    directory = bundle / "Contents/Resources"
    output = directory / "AegisThirdPartyNotices.txt"
    source_output = directory / "AegisLibtorrentRouteSource.txt"
    for path in [output, source_output, directory, bundle / "Contents"]:
        if path.is_symlink():
            raise ValueError(f"Symlink in bundle notice path: {path}")
    if not bundle.is_dir():
        raise ValueError("Missing staged macOS application")
    has_xray = bundled_macos_xray(bundle, root)
    base = read(root, MAC_OUTPUT)
    if not verified_product and render("macos", root) != base:
        raise ValueError("Stale generated macOS notices at the product revision")
    contents = base
    if has_xray:
        runtime_root = root
        inventory = root / ACCESS / "go-runtime.json"
        if verified_product and not inventory.exists() and not inventory.is_symlink():
            if read(root, MAC_CORE_LOCK) != read(ROOT, MAC_CORE_LOCK):
                raise ValueError("Bundled macOS Xray has no matching license and source record")
            runtime_root = ROOT
        contents += ("\n" + render_access_runtime("macos", runtime_root)).encode("utf-8")
    directory.mkdir(parents=True, exist_ok=True)
    output.write_bytes(contents)
    source_output.write_bytes(read(root, "apps/browser/overlay/third_party/aegis_libtorrent/UPSTREAM_ROUTE_H.txt"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["generate", "check", "install-macos", "verify-ipa", "android-runtime"])
    parser.add_argument("artifact", type=Path, nargs="?")
    args = parser.parse_args()
    if args.operation == "generate":
        for platform, path in [("ios", IOS_OUTPUT), ("macos", MAC_OUTPUT)]:
            (ROOT / path).write_bytes(render(platform))
    elif args.operation == "check":
        check_outputs()
    elif args.artifact is None:
        parser.error("artifact is required")
    elif args.operation == "android-runtime":
        build_info = json.loads(args.artifact.read_bytes())
        sys.stdout.write(render_access_runtime("android", build_info=build_info))
        return
    elif args.operation == "install-macos":
        install_macos(args.artifact)
    else:
        with zipfile.ZipFile(args.artifact) as archive:
            verify_ipa(archive)
    print("Aegis third-party notice check passed (not full release acceptance)")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        sys.exit(str(error))
