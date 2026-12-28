#!/usr/bin/env python3
"""只读核对 Chromium 正式 Stable；仅向指定证据目录写入结果。"""
import argparse
import concurrent.futures
import datetime as dt
import hashlib
import html
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import urllib.parse

from macos_sparkle import installed_chromium_version

ROOT = Path(__file__).resolve().parents[3]
PLATFORMS = {"Mac": "mac_arm64", "Windows": "win64", "Android": "android"}
VERSION = re.compile(r"\b(\d+\.\d+\.\d+\.\d+)(?:/\.(\d+))?")
FEED = "https://chromereleases.googleblog.com/feeds/posts/default"


def version_key(value):
    if not re.fullmatch(r"\d+\.\d+\.\d+\.\d+", value):
        raise ValueError("版本格式无效")
    return tuple(map(int, value.split(".")))


def versions(text):
    found = set()
    for match in VERSION.finditer(text):
        found.add(match[1])
        if match[2]:
            found.add(match[1].rsplit(".", 1)[0] + "." + match[2])
    return found


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def fetch_json(url):
    # curl 使用本机正常 TLS 配置；失败不关闭证书校验，不冒充无更新。
    curl = shutil.which("curl")
    if not curl:
        raise RuntimeError("缺少 curl，无法核对官方来源")
    curl = str(Path(curl).resolve(strict=True))
    result = subprocess.run(
        [curl, "--http1.1", "--fail", "--silent", "--show-error", "--location",
         "--proto", "=https", "--proto-redir", "=https", "--max-time", "40",
         "--max-filesize", "8388608", "--retry", "1", "--retry-all-errors", url],
        capture_output=True, timeout=90, check=False)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace")[-600:])
    return json.loads(result.stdout.decode().removeprefix(")]}'\n"))


def verified_tag(version, commit, cache):
    # 缓存仅存活于本轮检查；平台仍各自核对公告、版本历史及提交。
    if version not in cache:
        version_key(version)
        primary = f"https://chromium.googlesource.com/chromium/src/+/refs/tags/{version}?format=JSON"
        url = primary
        failures = []
        try:
            tag = fetch_json(url)
        except (RuntimeError, subprocess.TimeoutExpired) as exc:
            failures.append({"url": url, "message": str(exc)})
            url = f"https://chromium.googlesource.com/chromium/src/+/{version}?format=JSON"
            try:
                tag = fetch_json(url)
            except Exception as fallback_error:
                raise RuntimeError(f"标签主路径失败：{exc}；官方备用路径失败：{fallback_error}") from fallback_error
        # 内容损坏或提交不符不使用备用结果掩盖，也不缓存失败。
        if tag["commit"] != commit:
            raise ValueError("官方 tag 与 ChromiumDash 提交不一致")
        cache[version] = (tag, {"url": url, "sha256": digest(tag),
                                "failedAttempts": failures})
    tag, evidence = cache[version]
    if tag["commit"] != commit:
        raise ValueError("官方 tag 与 ChromiumDash 提交不一致")
    return evidence


def announcements(feed):
    result = []
    for entry in feed.get("feed", {}).get("entry", []):
        title = entry["title"]["$t"]
        labels = [x["term"] for x in entry.get("category", [])]
        content = entry["content"]["$t"]
        text = html.unescape(re.sub(r"<[^>]+>", " ", content))
        text = re.sub(r"\s+", " ", text).strip()
        security_reference = None
        if "Early Stable Updates" in labels or re.search(
                r"early stable|small percentage", text[:1200], re.I):
            continue
        if title == "Stable Channel Update for Desktop" and "Stable updates" in labels:
            platforms = ["Mac", "Windows"]
        elif title == "Chrome for Android Update" and "Stable updates" in labels:
            platforms = ["Android"]
            # Android 公告随后会引用桌面版 .36/.37，不能把 .37 当作 Android 发布。
            reference = re.search(
                r"""Android releases contain the same security fixes[^.]*?<a\s[^>]*?href=["']"""
                r"""(https://chromereleases\.googleblog\.com/\d{4}/\d{2}/stable-channel-update-for-desktop[^/"']*\.html)["']""",
                content, re.I | re.S)
            if reference:
                security_reference = reference[1]
            text = re.split(r"\bAndroid releases contain\b", text, maxsplit=1, flags=re.I)[0]
        else:
            continue
        # 只从公告开头提取发布版本，避免把漏洞说明中的旧版本当候选。
        release_versions = versions(text.split("Security Fixes")[0][:1200])
        exploited = set()
        for sentence in re.split(r"(?<=[.!])\s+", text):
            if re.search(r"exploit.*(?:in the wild|wild)", sentence, re.I):
                exploited.update(re.findall(r"CVE-\d{4}-\d+", sentence))
        post = {"published": entry["published"]["$t"], "platforms": platforms,
                "url": next(x["href"] for x in entry["link"] if x["rel"] == "alternate"),
                "versions": sorted(release_versions, key=version_key),
                "exploited": sorted(exploited),
                "cves": sorted(set(re.findall(r"CVE-\d{4}-\d+", text)))}
        if re.search(r"security (?:changes|fixes|details) will be (?:updated|published|provided)", text, re.I):
            post["disclosurePending"] = True
        if re.search(r"this (?:release|update) (?:does not include any|includes no|contains no) security fixes", text, re.I):
            post["noSecurityFixes"] = True
        if security_reference:
            post["securityReference"] = security_reference
        result.append(post)
    if not result:
        raise ValueError("公告源没有可识别的正式 Stable，禁止报告为无更新")
    return result


def select_candidate(platform, releases, history, posts):
    allowed = {v for p in posts if platform in p["platforms"] for v in p["versions"]}
    known = {x["version"] for x in history.get("versions", [])}
    if not known:
        raise ValueError(f"{platform} VersionHistory 返回空版本")
    matches = [x for x in releases if x.get("platform") == platform
               and x.get("channel") == "Stable" and x["version"] in allowed & known]
    if not matches:
        raise ValueError(f"{platform} 公告、ChromiumDash、VersionHistory 无共同正式版本")
    # 公告中更新的平台版本尚未出现在 API 时要显式报告，不静默降级到旧版。
    wanted = max(allowed, key=version_key)
    chosen = max(matches, key=lambda x: version_key(x["version"]))
    if version_key(chosen["version"]) < version_key(wanted):
        raise ValueError(f"{platform} 官方源尚未对齐：公告 {wanted}，API {chosen['version']}")
    commit = chosen.get("hashes", {}).get("chromium", "")
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError(f"{platform} 缺少可信 Chromium 提交")
    return {"version": chosen["version"], "commit": commit}


def local_identity(root):
    browser = root / "apps/browser"
    pinned = (browser / "CHROMIUM_VERSION").read_text().strip()
    version_key(pinned)
    marker = browser / ".chromium-root"
    source_root = os.environ.get("CHROMIUM_ROOT") or (
        marker.read_text().strip() if marker.exists() else None)
    source = Path(source_root) / "src" if source_root else None
    result = {"pinnedVersion": pinned,
              "pinnedCommit": (browser / "CHROMIUM_COMMIT").read_text().strip(),
              "sourcePath": str(source) if source else None, "artifacts": []}
    platform_pins = {}
    for name in PLATFORMS:
        override = browser / "ci-pins" / (name.lower() + ".json")
        pin = json.loads(override.read_text()) if override.exists() else {
            "version": pinned, "commit": result["pinnedCommit"]}
        version_key(pin["version"])
        if not re.fullmatch(r"[0-9a-f]{40}", pin["commit"]):
            raise ValueError(f"{name} 固定提交无效")
        platform_pins[name] = {key: pin[key] for key in ("version", "commit")}
    result["platformPins"] = platform_pins
    candidates = [Path.home() / "Applications/GCSA Aegis Test.app"]
    if source:
        candidates.insert(0, source / "out/AegisRelease/Aegis Browser.app")
    for app in candidates:
        info = app / "Contents/Info.plist"
        if info.exists():
            data = plistlib.loads(info.read_bytes())
            short = data.get("CFBundleShortVersionString", "")
            result["artifacts"].append({"path": str(app),
                "version": data.get("AegisProductVersion") or short,
                "chromiumVersion": installed_chromium_version(data),
                "build": data.get("CFBundleVersion"),
                "evidence": "包元数据，未确认当前进程或补丁覆盖"})
    return result


def notice(report, state, now):
    signature = digest({k: report.get(k, []) for k in (
        "errors", "local", "candidates", "unresolvedExploited", "securityUpdates", "pendingSecurityDisclosures")})
    changed = signature != state.get("observedSignature")
    last = state.get("lastNormalNotice", 0)
    urgent = bool(report["errors"] or report["unresolvedExploited"])
    pending = signature != state.get("notifiedSignature")
    notify = pending and (urgent or now - last >= 86400)
    next_state = dict(state, observedSignature=signature, lastAttempt=now)
    if not report["errors"]:
        next_state["lastSuccess"] = now
    if notify:
        next_state["notifiedSignature"] = signature
        if not urgent:
            next_state["lastNormalNotice"] = now
    return {"notify": notify, "changed": changed,
            "priority": "urgent" if urgent else "daily"}, next_state


def atomic_json(path, value):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    temporary.replace(path)


def source_urls(now):
    start = (now - dt.timedelta(days=45)).date().isoformat() + "T00:00:00Z"
    urls = {"announcements": FEED + "?" + urllib.parse.urlencode(
        {"alt": "json", "max-results": 150, "published-min": start})}
    for platform, api in PLATFORMS.items():
        urls[platform + "Dash"] = "https://chromiumdash.appspot.com/fetch_releases?" + urllib.parse.urlencode(
            {"channel": "Stable", "platform": platform, "num": 40})
        urls[platform + "History"] = (
            f"https://versionhistory.googleapis.com/v1/chrome/platforms/{api}/channels/stable/versions?pageSize=50")
    return urls


def fetch_sources(urls, report):
    payloads = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(fetch_json, url): (key, url) for key, url in urls.items()}
        for future in concurrent.futures.as_completed(futures):
            key, url = futures[future]
            try:
                payloads[key] = future.result()
                report["sources"][key] = {"url": url, "sha256": digest(payloads[key])}
            except Exception as exc:
                report["errors"].append({"source": key, "message": str(exc)})
    return payloads


def announcement_entries(payloads, report):
    # Blogger 有时只返回部分条目，且没有 next 链接。偏移量从 1 起，按实际条数推进。
    page = payloads["announcements"]["feed"]
    total = int(page["openSearch$totalResults"]["$t"])
    entries = []
    seen = set()
    while True:
        start = len(entries) + 1
        if (int(page["openSearch$startIndex"]["$t"]) != start or
                int(page["openSearch$totalResults"]["$t"]) != total):
            raise ValueError("45 天公告分页位置或总数发生变化")
        rows = page["entry"]
        if not rows or len(entries) + len(rows) > total:
            raise ValueError("45 天公告分页为空或条数超出声明总数")
        for row in rows:
            identifier = row["id"]["$t"]
            if not isinstance(identifier, str) or not identifier.strip() or identifier in seen:
                raise ValueError("45 天公告出现空白或重复的条目 ID")
            seen.add(identifier)
        entries.extend(rows)
        if len(entries) == total:
            if any(x.get("rel") == "next" for x in page.get("link", [])):
                raise ValueError("45 天公告末页与声明总数不一致")
            return entries
        # 只使用固定官方源，逐页原样留存证据，不跟随公告提供的分页地址。
        offset = len(entries) + 1
        key = f"announcements-{offset}"
        url = report["sources"]["announcements"]["url"] + f"&start-index={offset}"
        payloads[key] = fetch_json(url)
        report["sources"][key] = {"url": url, "sha256": digest(payloads[key])}
        page = payloads[key]["feed"]


def parse_posts(payloads, report):
    try:
        return announcements({"feed": {"entry": announcement_entries(payloads, report)}})
    except Exception as exc:
        report["errors"].append({"source": "announcementParsing", "message": str(exc)})
        return []


def collect_candidates(report, payloads, posts):
    tag_cache = {}
    for platform in PLATFORMS:
        try:
            candidate = select_candidate(platform, payloads[platform + "Dash"],
                                         payloads[platform + "History"], posts)
            evidence = verified_tag(candidate["version"], candidate["commit"], tag_cache)
            candidate["tagUrl"] = evidence["url"]
            local = report["local"]
            pin = local.get("platformPins", {}).get(platform, {
                "version": local["pinnedVersion"], "commit": local.get("pinnedCommit")})
            if pin["version"] == candidate["version"] and pin["commit"] and pin["commit"] != candidate["commit"]:
                raise ValueError(f"{platform} 同版本的固定提交与官方标签不一致")
            candidate["behind"] = version_key(pin["version"]) < version_key(candidate["version"])
            report["candidates"][platform] = candidate
            report["sources"][platform + "Tag"] = evidence
        except Exception as exc:
            report["errors"].append({"source": platform, "message": str(exc)})
    for version, (tag, _) in tag_cache.items():
        payloads["tag:" + version] = tag


def reconcile_security_state(report, out, posts):
    unknown_artifacts = [x["path"] for x in report["local"].get("artifacts", [])
                         if not x.get("chromiumVersion")]
    if unknown_artifacts:
        report["errors"].append({"source": "localArtifacts",
            "message": "无法确认包的 Chromium 版本：" + ", ".join(unknown_artifacts)})
    local_versions = [report["local"].get("pinnedVersion")] + [
        x.get("chromiumVersion") for x in report["local"].get("artifacts", [])]
    baseline = min((v for v in local_versions if v), key=version_key, default=None)
    previous_path = out / "latest.json"
    previous = json.loads(previous_path.read_text()) if previous_path.exists() else {}
    # 公告缺页、仍待披露或移出回查窗口时，保留上次明确的待披露记录。
    pending = {p["url"]: p for p in previous.get("pendingSecurityDisclosures", [])}
    desktop_posts = {p["url"]: p for p in posts if "Mac" in p["platforms"]}
    for post in posts:
        if post.get("disclosurePending"):
            pending[post["url"]] = post
        elif post["cves"] or post.get("noSecurityFixes"):
            pending.pop(post["url"], None)
    report["pendingSecurityDisclosures"] = [pending[url] for url in sorted(pending)]
    for platform, candidate in report["candidates"].items():
        post = next((p for p in posts if platform in p["platforms"] and candidate["version"] in p["versions"]), None)
        if not post:
            continue
        reference = post.get("securityReference", post["url"])
        source = desktop_posts.get(reference, {}) if "securityReference" in post else post
        # 引用公告中的 CVE 只代表上游披露。Android 的实际影响仍须按平台验收。
        reported_cves = sorted(set(post["cves"]).union(source.get("cves", [])))
        reported_exploited = sorted(set(post["exploited"]).union(source.get("exploited", [])))
        disclosure = "published" if reported_cves or source.get("noSecurityFixes") else "unspecified"
        if reference in pending:
            disclosure = "pending"
        candidate["advisory"] = {
            "url": post["url"], "published": post["published"], "securitySource": reference,
            "disclosure": disclosure, "reportedCves": reported_cves or None,
            "reportedExploited": reported_exploited or None,
        }
    # 此处只读取源码和本机包元数据，无法确认三端旧客户端都已安装修复。
    # 公告移出窗口、包消失或单个平台追平时，仍保留原公告中的已利用漏洞。
    unresolved = {item["url"]: item for item in previous.get("unresolvedExploited", [])}
    for post in posts:
        if not post["versions"]:
            continue
        latest = max(post["versions"], key=version_key)
        if post["cves"] and baseline and version_key(baseline) < version_key(latest):
            report["securityUpdates"].append(post)
        if post["exploited"]:
            prior = unresolved.get(post["url"], {})
            unresolved[post["url"]] = {
                "cves": sorted(set(prior.get("cves", [])).union(post["exploited"])),
                "url": post["url"], "fixedVersions": post["versions"], "published": post["published"],
                "status": "上游确认在野利用，需另行核对各平台旧客户端的安装与修复情况",
            }
    report["unresolvedExploited"].extend(unresolved.values())


def persist_report(report, out, payloads, now):
    state_path = out / "state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {}
    report["notification"], state = notice(report, state, now.timestamp())
    report["status"] = "incomplete" if report["errors"] else "checked"
    # 版本和通知未变化时，官方版本历史的原文仍可能更新。先保存本轮引用的内容。
    evidence = out / "sources"
    evidence.mkdir(exist_ok=True)
    for payload in payloads.values():
        path = evidence / (digest(payload) + ".json")
        if not path.exists():
            atomic_json(path, payload)
    atomic_json(out / "latest.json", report)
    if not report["errors"]:
        atomic_json(out / "last-success.json", report)
    if report["notification"]["changed"]:
        runs = out / "runs"
        runs.mkdir(exist_ok=True)
        atomic_json(runs / (now.strftime("%Y%m%dT%H%M%SZ") + ".json"), report)
    atomic_json(state_path, state)


def check(root, out):
    now = dt.datetime.now(dt.timezone.utc)
    report = {"checkedAt": now.isoformat(), "errors": [], "candidates": {},
              "unresolvedExploited": [], "securityUpdates": [], "local": {}, "sources": {}}
    try:
        report["local"] = local_identity(root)
    except Exception as exc:
        report["errors"].append({"source": "local", "message": str(exc)})
    payloads = fetch_sources(source_urls(now), report)
    posts = parse_posts(payloads, report)
    collect_candidates(report, payloads, posts)
    reconcile_security_state(report, out, posts)
    report["errors"].sort(key=lambda x: (x["source"], x["message"]))
    report["unresolvedExploited"].sort(key=lambda x: x["url"])
    report["securityUpdates"].sort(key=lambda x: x["url"])
    persist_report(report, out, payloads, now)
    return report


def mac_report(report):
    # Windows/Android 的单独网络故障不阻断已独立核实的 Mac；共享公告、Mac
    # 官方源、源码身份和其他未知错误仍使 Mac 检查失败。
    unrelated = {"Windows", "WindowsDash", "WindowsHistory", "Android", "AndroidDash", "AndroidHistory"}
    errors = [error for error in report["errors"] if error["source"] not in unrelated]
    candidates = {name: pin for name, pin in report["candidates"].items() if name == "Mac"}
    return {"checkedAt": report["checkedAt"], "local": report["local"], "candidates": candidates,
            "errors": errors, "status": "checked" if candidates and not errors else "incomplete"}


def try_lock(lock):
    if os.name == "nt":
        import msvcrt
        lock.seek(0, os.SEEK_END)
        if lock.tell() == 0:
            lock.write("0")
            lock.flush()
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return False
        return True
    import fcntl
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return False
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--mac-output", type=Path, help="保存本轮独立 Mac 核查结果")
    args = parser.parse_args()
    out = args.output or args.root / ".artifacts/chromium-upstream/monitor"
    out.mkdir(parents=True, exist_ok=True)
    with (out / "check.lock").open("a+") as lock:
        if not try_lock(lock):
            print(json.dumps({"status": "already-running", "notification": {"notify": False}}))
            return 0
        report = check(args.root, out)
        if args.mac_output:
            args.mac_output.parent.mkdir(parents=True, exist_ok=True)
            atomic_json(args.mac_output, mac_report(report))
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 2 if report["errors"] else 0


if __name__ == "__main__":
    sys.exit(main())
