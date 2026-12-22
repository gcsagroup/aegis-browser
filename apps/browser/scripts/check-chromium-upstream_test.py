"""上游监测的错误分类、Early Stable 排除和通知去重回归。"""
import importlib.util
import inspect
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("upstream", Path(__file__).with_name("check-chromium-upstream.py"))
upstream = importlib.util.module_from_spec(spec)
spec.loader.exec_module(upstream)


def entry(title, text, labels=("Stable updates",)):
    return {"title": {"$t": title}, "content": {"$t": text},
            "category": [{"term": x} for x in labels],
            "published": {"$t": "2026-09-08T14:24:50-07:00"},
            "link": [{"rel": "alternate", "href": "https://chromereleases.googleblog.com/example"}]}


class UpstreamTests(unittest.TestCase):
    def test_cloud_checkout_without_local_source_or_app(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            browser = root / "apps/browser"
            browser.mkdir(parents=True)
            (browser / "CHROMIUM_VERSION").write_text("153.0.8010.37")
            (browser / "CHROMIUM_COMMIT").write_text("a" * 40)
            with patch.dict(upstream.os.environ, {}, clear=True), patch.object(
                    Path, "home", return_value=root / "home"):
                identity = upstream.local_identity(root)
            self.assertEqual(identity["pinnedVersion"], "153.0.8010.37")
            self.assertIsNone(identity["sourcePath"])
            self.assertEqual(identity["artifacts"], [])

    def test_android_uses_own_version_and_rejects_same_version_with_different_commit(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            browser = root / "apps/browser"
            (browser / "ci-pins").mkdir(parents=True)
            (browser / "CHROMIUM_VERSION").write_text("158.0.8127.89")
            (browser / "CHROMIUM_COMMIT").write_text("a" * 40)
            android = {"version": "158.0.8127.92", "commit": "b" * 40}
            (browser / "ci-pins/android.json").write_text(upstream.json.dumps(android))
            local = upstream.local_identity(root)
            self.assertEqual(local["platformPins"]["Android"], android)
            payload = {p + suffix: {} for p in upstream.PLATFORMS for suffix in ("Dash", "History")}
            def official(name, *args):
                return dict(local["platformPins"][name])
            with patch.object(upstream, "verified_tag", return_value={"url": "fixture"}), patch.object(
                    upstream, "select_candidate", side_effect=official):
                report = {"local": local, "sources": {}, "errors": [], "candidates": {}}
                upstream.collect_candidates(report, payload, [])
                self.assertFalse(report["errors"])
                self.assertFalse(report["candidates"]["Android"]["behind"])
            with patch.object(upstream, "verified_tag", return_value={}), patch.object(
                    upstream, "select_candidate", return_value=dict(android, commit="c" * 40)):
                upstream.collect_candidates(report, payload, [])
                self.assertTrue(any(e["source"] == "Android" for e in report["errors"]))

    def test_mac_selection_survives_only_unrelated_failures(self):
        report = {"checkedAt": "fixture", "candidates": {"Mac": {"behind": True}}, "local": {},
                  "errors": [{"source": "AndroidHistory"}, {"source": "Windows"}]}
        self.assertEqual(upstream.mac_report(report)["status"], "checked")
        report["errors"].append({"source": "announcements"})
        self.assertEqual(upstream.mac_report(report)["status"], "incomplete")

    def test_version_order_is_numeric(self):
        self.assertGreater(upstream.version_key("153.0.8010.100"), upstream.version_key("153.0.8010.37"))

    def test_pair_versions(self):
        self.assertEqual(upstream.versions("153.0.8010.36/.37 Windows/Mac"), {"153.0.8010.36", "153.0.8010.37"})

    def test_early_stable_is_excluded_even_with_stable_label(self):
        posts = upstream.announcements({"feed": {"entry": [
            entry("Stable Channel Update for Desktop", "Chrome 153.0.8010.36/.37 Security Fixes. Google is aware that an exploit for CVE-2026-87491 exists in the wild."),
            entry("Stable Channel Update for Desktop", "Chrome 154.0.8037.17 for a small percentage of users")
        ]}})
        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0]["exploited"], ["CVE-2026-87491"])
        releases = [{"platform": "Mac", "channel": "Stable", "version": v,
                     "hashes": {"chromium": "a" * 40}} for v in ("154.0.8037.17", "153.0.8010.37")]
        history = {"versions": [{"version": x["version"]} for x in releases]}
        self.assertEqual(upstream.select_candidate("Mac", releases, history, posts)["version"], "153.0.8010.37")

    def test_source_disagreement_stops_selection(self):
        posts = [{"platforms": ["Mac"], "versions": ["153.0.8010.37", "152.0.7977.83"]}]
        releases = [{"platform": "Mac", "channel": "Stable", "version": "152.0.7977.83", "hashes": {"chromium": "a" * 40}}]
        with self.assertRaisesRegex(ValueError, "尚未对齐"):
            upstream.select_candidate("Mac", releases, {"versions": [{"version": "152.0.7977.83"}]}, posts)

    def test_android_does_not_import_desktop_reference(self):
        posts = upstream.announcements({"feed": {"entry": [entry(
            "Chrome for Android Update", "We've released Chrome 153 (153.0.8010.36) for Android. Android releases contain the same fixes as Desktop (Windows & Mac: 153.0.8010.36/.37).") ]}})
        self.assertEqual(posts[0]["versions"], ["153.0.8010.36"])

    def test_empty_announcement_is_failure(self):
        with self.assertRaises(ValueError):
            upstream.announcements({"feed": {"entry": []}})

    def test_pending_disclosure_survives_missing_feed_then_resolves_from_linked_desktop_post(self):
        desktop_url = "https://chromereleases.googleblog.com/2026/12/stable-channel-update-for-desktop.html"
        android_url = "https://chromereleases.googleblog.com/2026/12/chrome-for-android-update.html"
        desktop = entry("Stable Channel Update for Desktop",
                        "Chrome 158.0.8127.107/.108. Security changes will be updated shortly.")
        desktop["link"][0]["href"] = desktop_url
        android = entry("Chrome for Android Update", f'Chrome 158.0.8127.107. Android releases contain the same '
                        f'security fixes as their corresponding <a href="{desktop_url}">Desktop releases</a> '
                        '(Windows and Mac 158.0.8127.108) unless otherwise noted.')
        android["link"][0]["href"] = android_url

        def observe(out, entries):
            posts = upstream.announcements({"feed": {"entry": entries}}) if entries else []
            report = {"errors": [], "local": {}, "unresolvedExploited": [], "securityUpdates": [],
                      "candidates": {p: {"version": "158.0.8127.107" if p == "Android" else "158.0.8127.108"}
                                     for p in upstream.PLATFORMS}}
            upstream.reconcile_security_state(report, out, posts)
            upstream.atomic_json(out / "latest.json", report)
            return report

        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            first = observe(out, [android, desktop])
            for candidate in first["candidates"].values():
                self.assertEqual(candidate["advisory"]["disclosure"], "pending")
                self.assertIsNone(candidate["advisory"]["reportedExploited"])
            self.assertEqual(first["candidates"]["Android"]["advisory"]["url"], android_url)
            self.assertEqual(observe(out, [])["pendingSecurityDisclosures"], first["pendingSecurityDisclosures"])
            desktop["content"]["$t"] = ("Chrome 158.0.8127.107/.108. Security Fixes. "
                                        "An exploit for CVE-2026-12345 exists in the wild.")
            updated = observe(out, [android, desktop])
            self.assertEqual(updated["pendingSecurityDisclosures"], [])
            for candidate in updated["candidates"].values():
                self.assertEqual(candidate["advisory"]["disclosure"], "published")
                self.assertEqual(candidate["advisory"]["reportedCves"], ["CVE-2026-12345"])
                self.assertEqual(candidate["advisory"]["reportedExploited"], ["CVE-2026-12345"])
            android["content"]["$t"] = android["content"]["$t"].replace(desktop_url, desktop_url.replace("/12/", "/11/"))
            unlinked = observe(out, [android, desktop])["candidates"]["Android"]["advisory"]
            self.assertEqual(unlinked["disclosure"], "unspecified")
            self.assertIsNone(unlinked["reportedCves"])

    def test_lock_is_nonblocking_and_exclusive(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'lock'
            with path.open('a+') as first, path.open('a+') as second:
                self.assertTrue(upstream.try_lock(first))
                self.assertFalse(upstream.try_lock(second))

    def test_windows_only_lock_module_is_not_imported_at_module_load(self):
        source = inspect.getsource(upstream)
        self.assertNotIn('\nimport fcntl\n', source)
        self.assertIn('    import fcntl\n', source)

    def test_failure_preserves_success_and_deduplicates(self):
        report = {"errors": [{"source": "Mac", "message": "timeout"}], "local": {}, "candidates": {}, "unresolvedExploited": []}
        first, state = upstream.notice(report, {"lastSuccess": 99}, 100000)
        self.assertTrue(first["notify"])
        self.assertEqual(state["lastSuccess"], 99)
        second, _ = upstream.notice(report, state, 103600)
        self.assertFalse(second["notify"])

    def test_daily_pending_change_is_not_lost(self):
        report = {"errors": [], "local": {}, "candidates": {"Mac": {"version": "153.0.8010.37"}}, "unresolvedExploited": []}
        first, state = upstream.notice(report, {"lastNormalNotice": 100000}, 101000)
        self.assertFalse(first["notify"])
        second, _ = upstream.notice(report, state, 190000)
        self.assertTrue(second["notify"])

    def test_exploited_update_is_immediate(self):
        report = {"errors": [], "local": {}, "candidates": {}, "unresolvedExploited": [{"cves": ["CVE-2026-87491"]}]}
        decision, _ = upstream.notice(report, {"lastNormalNotice": 100000}, 100001)
        self.assertTrue(decision["notify"])

    def fixture_fetch(self, url):
        if "feeds/posts" in url:
            return self.feed_page([
                entry("Stable Channel Update for Desktop",
                      "Chrome 153.0.8010.36/.37 Security Fixes. Google is aware that an exploit for CVE-2026-87491 exists in the wild."),
                entry("Chrome for Android Update", "Chrome 153.0.8010.36 for Android.")])
        if "chromiumdash" in url:
            platform = parse_qs(urlparse(url).query)["platform"][0]
            version = "153.0.8010.36" if platform == "Android" else "153.0.8010.37"
            return [{"platform": platform, "channel": "Stable", "version": version,
                     "hashes": {"chromium": "a" * 40}}]
        if "versionhistory" in url:
            return {"versions": [{"version": v} for v in ("153.0.8010.36", "153.0.8010.37")]}
        return {"commit": "a" * 40}

    @staticmethod
    def feed_page(entries, start=1, total=None):
        return {"feed": {
            "openSearch$totalResults": {"$t": str(len(entries) if total is None else total)},
            "openSearch$startIndex": {"$t": str(start)},
            "entry": [dict(row, id={"$t": f"post-{i}"}) for i, row in enumerate(entries, start)],
        }}

    def test_short_first_page_without_next_keeps_exploited_advisory(self):
        first = self.fixture_fetch(upstream.FEED)["feed"]["entry"]
        first[0]["content"]["$t"] = "Chrome 153.0.8010.36/.37 Security Fixes."
        older = entry("Stable Channel Update for Desktop",
                      "Chrome 152.0.7900.8. An exploit for CVE-2026-12345 exists in the wild.")
        older["link"][0]["href"] += "-older"
        requests = []

        def fetch(url):
            if not url.startswith(upstream.FEED):
                return self.fixture_fetch(url)
            requests.append(url)
            if len(requests) == 1:
                return self.feed_page(first, total=3)
            return self.feed_page([older], start=3, total=3)

        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value={"pinnedVersion": "153.0.8010.37", "artifacts": []}), patch.object(
                upstream, "fetch_json", side_effect=fetch):
            out = Path(directory)
            report = upstream.check(out, out)
            self.assertEqual(report["status"], "checked")
            self.assertEqual(len(requests), 2)
            self.assertEqual(requests[1], requests[0] + "&start-index=3")
            self.assertEqual(report["unresolvedExploited"][0]["cves"], ["CVE-2026-12345"])
            self.assertTrue(report["notification"]["notify"])
            self.assertEqual(report["notification"]["priority"], "urgent")
            for url, count in zip(requests, [2, 1]):
                record, = [x for x in report["sources"].values() if x["url"] == url]
                raw = upstream.json.loads((out / "sources" / (record["sha256"] + ".json")).read_bytes())
                self.assertEqual(upstream.digest(raw), record["sha256"])
                self.assertEqual(len(raw["feed"]["entry"]), count)

    def test_inconsistent_pages_keep_last_success(self):
        entries = self.fixture_fetch(upstream.FEED)["feed"]["entry"]
        repeated = self.feed_page(entries[:1], 3, 3)
        repeated["feed"]["entry"][0]["id"] = entries[0]["id"]
        unexpected_next = self.feed_page(entries[:1], 3, 3)
        unexpected_next["feed"]["link"] = [{"rel": "next", "href": "https://example.invalid/"}]
        for bad_page in [self.feed_page([], 3, 3), self.feed_page(entries[:1], 3, 4),
                         unexpected_next, self.feed_page(entries, 3, 3),
                         self.feed_page(entries[:1], 2, 3), repeated, OSError("后续页不可用")]:
            with self.subTest(page=bad_page), tempfile.TemporaryDirectory() as directory, patch.object(
                    upstream, "local_identity", return_value={"pinnedVersion": "151.0.7922.77", "artifacts": []}):
                out = Path(directory)
                with patch.object(upstream, "fetch_json", side_effect=self.fixture_fetch):
                    first = upstream.check(out, out)
                saved = (out / "last-success.json").read_bytes()

                def fetch(url):
                    if not url.startswith(upstream.FEED):
                        return self.fixture_fetch(url)
                    if "start-index=" not in url:
                        return self.feed_page(entries, total=3)
                    if isinstance(bad_page, Exception):
                        raise bad_page
                    return bad_page

                with patch.object(upstream, "fetch_json", side_effect=fetch):
                    report = upstream.check(out, out)
                self.assertEqual(report["status"], "incomplete")
                self.assertTrue(any(x["source"] == "announcementParsing" for x in report["errors"]))
                self.assertEqual(report["unresolvedExploited"], first["unresolvedExploited"])
                self.assertEqual((out / "last-success.json").read_bytes(), saved)

    def test_missing_page_metadata_cannot_be_counted_as_complete(self):
        page = self.fixture_fetch(upstream.FEED)
        del page["feed"]["openSearch$totalResults"]
        report = {"errors": []}
        self.assertEqual(upstream.parse_posts({"announcements": page}, report), [])
        self.assertEqual(report["errors"][0]["source"], "announcementParsing")

    def test_updated_notice_preserves_previously_reported_exploit(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value={"pinnedVersion": "153.0.8010.37", "artifacts": []}):
            out = Path(directory)
            with patch.object(upstream, "fetch_json", side_effect=self.fixture_fetch):
                first = upstream.check(out, out)
            self.assertEqual(first["unresolvedExploited"][0]["cves"], ["CVE-2026-87491"])

            def revised(url):
                page = self.fixture_fetch(url)
                if url.startswith(upstream.FEED):
                    content = page["feed"]["entry"][0]["content"]
                    content["$t"] = content["$t"].replace("CVE-2026-87491", "CVE-2026-87492")
                return page

            with patch.object(upstream, "fetch_json", side_effect=revised):
                second = upstream.check(out, out)
                repeated = upstream.check(out, out)
            self.assertEqual(second["unresolvedExploited"][0]["cves"], ["CVE-2026-87491", "CVE-2026-87492"])
            self.assertTrue(second["notification"]["notify"])
            self.assertFalse(repeated["notification"]["notify"])

    def test_new_pin_or_one_mac_package_cannot_clear_previous_exploit(self):
        current = "153.0.8010.37"
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "fetch_json", side_effect=self.fixture_fetch):
            out = Path(directory)
            with patch.object(upstream, "local_identity", return_value={"pinnedVersion": "151.0.7922.77", "artifacts": []}):
                first = upstream.check(out, out)
            self.assertTrue(first["unresolvedExploited"])
            for artifacts in [[], [{"chromiumVersion": current}]]:
                report = {"local": {"pinnedVersion": current, "artifacts": artifacts}, "errors": [],
                          "candidates": {}, "unresolvedExploited": [], "securityUpdates": []}
                upstream.reconcile_security_state(report, out, [])
                self.assertEqual(report["unresolvedExploited"], first["unresolvedExploited"])

    def test_live_flow_failure_keeps_last_success_and_open_cve(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value={"pinnedVersion": "151.0.7922.77", "artifacts": []}):
            out = Path(directory)
            with patch.object(upstream, "fetch_json", side_effect=self.fixture_fetch):
                first = upstream.check(out, out)
            self.assertEqual(first["status"], "checked")
            success = (out / "last-success.json").read_bytes()
            def failed_fetch(url):
                if "feeds/posts" in url:
                    raise RuntimeError("公告服务不可用")
                return self.fixture_fetch(url)
            with patch.object(upstream, "fetch_json", side_effect=failed_fetch):
                failed = upstream.check(out, out)
            self.assertEqual(failed["status"], "incomplete")
            self.assertEqual(failed["unresolvedExploited"], first["unresolvedExploited"])
            self.assertEqual((out / "last-success.json").read_bytes(), success)

    def test_old_installed_artifact_prevents_cve_clearance(self):
        identity = {"pinnedVersion": "153.0.8010.37", "artifacts": [
            {"version": "151.0.7922.77", "chromiumVersion": "151.0.7922.77"}]}
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value=identity), patch.object(
                upstream, "fetch_json", side_effect=self.fixture_fetch):
            report = upstream.check(Path(directory), Path(directory))
            self.assertFalse(report["candidates"]["Mac"]["behind"])
            self.assertTrue(report["unresolvedExploited"])

    def test_tag_mismatch_never_produces_candidate(self):
        def wrong_tag(url):
            if "googlesource" in url:
                return {"commit": "b" * 40}
            return self.fixture_fetch(url)
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value={"pinnedVersion": "151.0.7922.77", "artifacts": []}), patch.object(
                upstream, "fetch_json", side_effect=wrong_tag):
            report = upstream.check(Path(directory), Path(directory))
            self.assertEqual(report["status"], "incomplete")
            self.assertEqual(report["candidates"], {})

    def test_identity_failure_keeps_existing_exploited_notice(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "fetch_json", side_effect=self.fixture_fetch):
            out = Path(directory)
            with patch.object(upstream, "local_identity", return_value={
                    "pinnedVersion": "151.0.7922.77", "artifacts": []}):
                first = upstream.check(out, out)
            with patch.object(upstream, "local_identity", side_effect=OSError("本地版本不可读")):
                failed = upstream.check(out, out)
            self.assertEqual(failed["status"], "incomplete")
            self.assertEqual(failed["unresolvedExploited"], first["unresolvedExploited"])

    def test_unknown_artifact_version_cannot_clear_existing_notice(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "fetch_json", side_effect=self.fixture_fetch):
            out = Path(directory)
            with patch.object(upstream, "local_identity", return_value={
                    "pinnedVersion": "151.0.7922.77", "artifacts": []}):
                first = upstream.check(out, out)
            with patch.object(upstream, "local_identity", return_value={
                    "pinnedVersion": "153.0.8010.37", "artifacts": [
                        {"path": "/example/Aegis.app", "version": "Ver 2.0", "chromiumVersion": None}]}):
                unknown = upstream.check(out, out)
            self.assertEqual(unknown["status"], "incomplete")
            self.assertEqual(unknown["unresolvedExploited"], first["unresolvedExploited"])


    def test_shared_tag_is_fetched_once_per_check(self):
        calls = []
        def fetch(url):
            if "googlesource" in url:
                calls.append(url)
            return self.fixture_fetch(url)
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value={"pinnedVersion": "151.0.7922.77", "artifacts": []}), patch.object(
                upstream, "fetch_json", side_effect=fetch):
            for _ in range(2):
                report = upstream.check(Path(directory), Path(directory))
                self.assertEqual(report["status"], "checked")
            self.assertEqual(len(calls), 4)  # 每轮桌面一次、Android 一次，不跨轮复用。

    def test_unchanged_candidate_keeps_each_referenced_source_including_tag(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value={"pinnedVersion": "151.0.7922.77", "artifacts": []}):
            out = Path(directory)
            with patch.object(upstream, "fetch_json", side_effect=self.fixture_fetch):
                first = upstream.check(out, out)

            def changed_history(url):
                data = self.fixture_fetch(url)
                if "versionhistory" in url:
                    data["versions"].append({"version": "151.0.7922.77"})
                return data

            with patch.object(upstream, "fetch_json", side_effect=changed_history):
                second = upstream.check(out, out)
            self.assertFalse(second["notification"]["changed"])
            self.assertNotEqual(first["sources"]["MacHistory"]["sha256"], second["sources"]["MacHistory"]["sha256"])
            for report in (first, second):
                for source in report["sources"].values():
                    path = out / "sources" / (source["sha256"] + ".json")
                    self.assertEqual(upstream.digest(upstream.json.loads(path.read_bytes())), source["sha256"])


    def test_cached_tag_still_checks_each_platform_commit(self):
        with patch.object(upstream, "fetch_json", return_value={"commit": "a" * 40}) as fetch:
            cache = {}
            upstream.verified_tag("153.0.8010.37", "a" * 40, cache)
            with self.assertRaisesRegex(ValueError, "提交不一致"):
                upstream.verified_tag("153.0.8010.37", "b" * 40, cache)
            self.assertEqual(fetch.call_count, 1)


    def test_tag_transport_fallback_preserves_actual_source_and_error(self):
        with patch.object(upstream, "fetch_json", side_effect=[RuntimeError("HTTP 503"), {"commit": "a" * 40}]) as fetch:
            evidence = upstream.verified_tag("153.0.8010.37", "a" * 40, {})
            self.assertIn("/+/153.0.8010.37?", evidence["url"])
            self.assertIn("HTTP 503", evidence["failedAttempts"][0]["message"])
            self.assertEqual(fetch.call_count, 2)
        with patch.object(upstream, "fetch_json", side_effect=[RuntimeError("HTTP 503"), {"commit": "b" * 40}]):
            with self.assertRaisesRegex(ValueError, "提交不一致"):
                upstream.verified_tag("153.0.8010.37", "a" * 40, {})


    def test_bad_tag_content_does_not_trigger_fallback(self):
        for response in [{"commit": "b" * 40}, ValueError("JSON损坏")]:
            with patch.object(upstream, "fetch_json", side_effect=[response]) as fetch:
                with self.assertRaises(ValueError):
                    upstream.verified_tag("153.0.8010.37", "a" * 40, {})
                self.assertEqual(fetch.call_count, 1)


    def test_both_tag_paths_failing_preserves_last_success(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
                upstream, "local_identity", return_value={"pinnedVersion": "151.0.7922.77", "artifacts": []}):
            out = Path(directory)
            with patch.object(upstream, "fetch_json", side_effect=self.fixture_fetch):
                upstream.check(out, out)
            success = (out / "last-success.json").read_bytes()
            def unavailable(url):
                if "googlesource" in url:
                    raise RuntimeError("HTTP 503")
                return self.fixture_fetch(url)
            with patch.object(upstream, "fetch_json", side_effect=unavailable):
                report = upstream.check(out, out)
            self.assertEqual(report["status"], "incomplete")
            self.assertEqual(report["candidates"], {})
            self.assertEqual((out / "last-success.json").read_bytes(), success)
            self.assertTrue(all("官方备用路径失败" in x["message"] for x in report["errors"]))


if __name__ == "__main__":
    unittest.main()
