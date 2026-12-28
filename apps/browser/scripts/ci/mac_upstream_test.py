"""用临时仓库跑真实的分支、双 pin、补丁和 Git 冲突。"""
import json
import os
from pathlib import Path, PureWindowsPath
# 仅用于断言 Git 调用失败。
import subprocess  # nosec B404
import tempfile
import unittest
from unittest.mock import patch

import candidate
import mac_upstream_pr as pr
import mac_upstream_source as source


def git(root, *args):
    return candidate.git(root, *args)


def init(root):
    root.mkdir()
    git(root, "init", "-q", "-b", "main")
    git(root, "config", "user.email", "test@example.invalid")
    git(root, "config", "user.name", "测试")


def commit(root, name):
    git(root, "add", ".")
    git(root, "commit", "-qm", name)
    return git(root, "rev-parse", "HEAD")


def series(repo, directory):
    directory.mkdir(parents=True)
    (repo / "product").write_text("本地补丁\n")
    commit(repo, "项目补丁")
    raw = (git(repo, "format-patch", "-1", "--stdout") + "\n").encode()
    (directory / "0001.patch").write_bytes(raw)
    (directory / "series").write_text("0001.patch\n")
    git(repo, "checkout", "--detach", "HEAD^")


class SourceTest(unittest.TestCase):
    @unittest.skipIf(os.name == "nt", "Mac 上游源码准备只在 POSIX 运行")
    def test_replay_upgrade_reuse_conflict_and_protect_existing_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            browser, src, v8 = root / "browser", root / "chrome", root / "official-v8"
            init(src)
            init(v8)
            (v8 / "original").write_text("v8\n")
            v8_base = commit(v8, "官方 V8")
            (src / "file").write_text("初始\n")
            git(src, "add", "file")
            git(src, "update-index", "--add", "--cacheinfo", f"160000,{v8_base},v8")
            git(src, "commit", "-qm", "官方 Chrome")
            base = git(src, "rev-parse", "HEAD")
            git(src, "tag", "1.0.0.1")
            git(src, "clone", str(v8), "v8")
            series(src, browser / "patches")
            series(v8, browser / "patches/v8")
            depot = root / "depot"
            depot.mkdir()
            script = depot / "gclient"
            script.write_text(
                "#!/usr/bin/env python3\nfrom pathlib import Path\nimport subprocess,sys\n"
                "if sys.argv[1] == 'sync':\n"
                "    if not Path('src/v8/.git').exists():\n"
                f"        subprocess.run(['git', 'clone', {str(v8)!r}, 'src/v8'], check=True)\n"
                "    sha=subprocess.check_output(['git','-C','src','rev-parse','HEAD:v8'],text=True).strip()\n"
                "    subprocess.run(['git','-C','src/v8','checkout','--detach',sha],check=True)\n"
                "else:\n    Path('hooks-ran').write_text('ok')\n")
            script.chmod(0o755)
            (browser / "scripts").mkdir()
            (browser / "scripts/bootstrap-libtorrent.sh").write_text(
                'set -eu\ntest -e "$CHROMIUM_ROOT/hooks-ran"\n')
            (browser / "CHROMIUM_COMMIT").write_text(base)
            (browser / "CHROMIUM_VERSION").write_text("1.0.0.1")
            managed = root / "managed"
            seed = root / "seed"
            seed.mkdir()
            git(seed, "clone", src.as_uri(), "src")
            donor_head = git(seed / "src", "rev-parse", "HEAD")
            with patch.object(source, "CHROMIUM", src.as_uri()):
                with patch.object(source, "register_seed", side_effect=RuntimeError("模拟首次抓取前中断")):
                    with self.assertRaisesRegex(RuntimeError, "首次抓取前中断"):
                        source.prepare(managed, depot, browser, seed)
                self.assertTrue((managed / "src/.git/HEAD").is_file())
                source.prepare(managed, depot, browser, seed)
                alternates = managed / "src/.git/objects/info/alternates"
                self.assertEqual(alternates.read_text().strip(), str(seed / "src/.git/objects"))
                self.assertEqual(git(seed / "src", "rev-parse", "HEAD"), donor_head)
                self.assertEqual((managed / "src/product").read_text(), "本地补丁\n")
                self.assertEqual((managed / "src/v8/product").read_text(), "本地补丁\n")
                first = (managed / ".aegis-upstream.json").read_bytes()
                source.prepare(managed, depot, browser)
                self.assertEqual((managed / ".aegis-upstream.json").read_bytes(), first)
                (src / "file").write_text("第二版\n")
                second = commit(src, "第二版")
                git(src, "tag", "1.0.0.2")
                (browser / "CHROMIUM_COMMIT").write_text(second)
                (browser / "CHROMIUM_VERSION").write_text("1.0.0.2")
                source.prepare(managed, depot, browser)
                self.assertEqual((managed / "src/file").read_text(), "第二版\n")
                (src / "product").write_text("上游同名文件\n")
                third = commit(src, "有冲突")
                git(src, "tag", "1.0.0.3")
                (browser / "CHROMIUM_COMMIT").write_text(third)
                (browser / "CHROMIUM_VERSION").write_text("1.0.0.3")
                with self.assertRaisesRegex(RuntimeError, "0001.patch"):
                    source.prepare(managed, depot, browser)
                self.assertTrue((managed / "src/.git/rebase-apply").exists())
                with self.assertRaisesRegex(ValueError, "冲突|未完成"):
                    source.prepare(managed, depot, browser)
                with self.assertRaisesRegex(ValueError, "空的 CI"):
                    source.prepare(src, depot, browser)
                self.assertEqual(git(src, "rev-parse", "HEAD"), third)


class PullRequestTest(unittest.TestCase):
    def test_matching_desktop_pr_does_not_publish_or_promote(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            repo, remote = root / "product", root / "remote.git"
            init(repo)
            git(root, "init", "--bare", str(remote))
            git(repo, "remote", "add", "origin", str(remote))
            browser = repo / pr.BROWSER
            browser.mkdir(parents=True)
            (browser / "CHROMIUM_VERSION").write_text("1.0.0.1\n")
            (browser / "CHROMIUM_COMMIT").write_text("a" * 40)
            base = commit(repo, "主线")
            git(repo, "push", "origin", "main")
            branch = "codex/upstream-1-stable-20261217"
            git(repo, "checkout", "-b", branch)
            version, revision = "1.0.0.2", "b" * 40
            (browser / "CHROMIUM_VERSION").write_text(version + "\n")
            (browser / "CHROMIUM_COMMIT").write_text(revision + "\n")
            sha = commit(repo, "已有跨平台适配")
            git(repo, "push", "origin", branch)
            git(repo, "checkout", "main")
            head = {"repo": {"full_name": pr.REPO}, "ref": branch, "sha": sha}
            pull = {"number": 17, "state": "open", "head": head, "base": {"ref": "main"}}
            report = {"status": "checked", "candidates": {"Mac": {"version": version, "commit": revision}}}

            def query(action, path):
                self.assertEqual(action, "api")
                return json.dumps([pull] if f":{branch}&state=open" in path else [])

            original = Path.cwd()
            os.chdir(repo)
            try:
                summary = root / "summary.md"
                with patch.dict(os.environ, GH_TOKEN=os.urandom(16).hex(), GITHUB_STEP_SUMMARY=str(summary)), \
                        patch.object(pr, "gh", side_effect=query), patch.object(pr, "output") as output:
                    before = git(repo, "ls-remote", "--heads", "origin")
                    pr.ensure_pr(report)
                    output.assert_called_once_with(changed="false")
                    self.assertIn("#17", summary.read_text())
                    self.assertEqual(git(repo, "ls-remote", "--heads", "origin"), before)
                    self.assertEqual(git(repo, "rev-parse", "HEAD"), base)
                    with patch.object(pr, "BROWSER", PureWindowsPath(pr.BROWSER)):
                        self.assertEqual(pr.matching_desktop_pr(version, revision), 17)
                    self.assertIsNone(pr.matching_desktop_pr(version, "c" * 40))
                    self.assertIsNone(pr.matching_desktop_pr("1.0.0.3", revision))
                    with patch.dict(head, repo={"full_name": "fork/browser"}):
                        self.assertIsNone(pr.matching_desktop_pr(version, revision))
                    with patch.dict(head, sha=base), self.assertRaisesRegex(ValueError, "期间更新"):
                        pr.matching_desktop_pr(version, revision)
                    with patch.dict(pull, state="closed"):
                        self.assertIsNone(pr.matching_desktop_pr(version, revision))
                    git(repo, "checkout", branch)
                    override = browser / "ci-pins/mac.json"
                    override.parent.mkdir()
                    override.write_text(json.dumps({"version": version, "commit": "c" * 40}))
                    head["sha"] = commit(repo, "独立 Mac 版本")
                    git(repo, "push", "origin", branch)
                    git(repo, "checkout", "main")
                    self.assertIsNone(pr.matching_desktop_pr(version, revision))
                    with patch.object(pr, "BROWSER", PureWindowsPath(pr.BROWSER)):
                        self.assertEqual(pr.matching_desktop_pr(version, "c" * 40), 17)
            finally:
                os.chdir(original)

    def test_next_product_only_uses_build_numbers_from_current_train(self):
        old, current = "a" * 40, "b" * 40
        refs = [f"refs/heads/codex/chromium-mac-1.0.0.{i}-{sha[:12]}" for i, sha in enumerate((old, current), 1)]
        fetched = None

        def lookup(*args):
            nonlocal fetched
            if args[0] == "ls-remote":
                return f"{old}\t{refs[0]}\n{current}\t{refs[1]}\n"
            if args[0] == "fetch":
                fetched = old if args[-1] == refs[0] else current
                return ""
            self.assertEqual(args, ("rev-parse", "FETCH_HEAD"))
            return fetched

        identities = {"main": ("9.2.1.1", 379), old: ("9.2.0.401", None), current: ("9.2.1.2", 380)}
        with patch.object(pr, "git", side_effect=lookup), patch.object(pr, "product_identity", side_effect=identities.get):
            self.assertEqual(pr.next_product("main"), ("9.2.1.3", 402))

    def test_only_the_validated_head_can_merge(self):
        head = "a" * 40
        state = {"headRefOid": head, "baseRefName": "main", "isCrossRepository": False,
                 "state": "OPEN", "isDraft": False, "mergeStateStatus": "CLEAN"}
        checks = [{"name": name, "bucket": "pass"} for name in
                  ("quality-gate", "gitleaks", "Codacy Static Code Analysis")]
        def api(*args, data=None):
            if args[:2] == ("pr", "view"):
                return json.dumps(state)
            if args[:2] == ("pr", "checks"):
                return json.dumps(checks)
            self.assertEqual(data["sha"], head)
            return '{"merged":true}'
        with patch.object(pr, "validated", return_value=True), patch.object(pr, "gh", side_effect=api):
            pr.promote("17", head)
            checks.pop()
            with self.assertRaisesRegex(ValueError, "质量检查"):
                pr.promote("17", head)
            state["headRefOid"] = "b" * 40
            with self.assertRaisesRegex(ValueError, "身份发生变化"):
                pr.promote("17", head)

    def test_receipt_requires_the_canonical_workflow_and_successful_mac_job(self):
        head = "a" * 40
        artifact = {"expired": False, "name": "mac-upstream-validated-" + head, "workflow_run": {"id": 42}}
        run = {"head_repository": {"full_name": pr.REPO}, "head_branch": "main",
               "path": ".github/workflows/chromium-upstream.yml", "event": "schedule"}
        job = {"name": "Mac 上游候选验收", "conclusion": "success"}
        def api(*args):
            if "artifacts?" in args[-1]:
                return json.dumps({"artifacts": [artifact]})
            if "/jobs?" in args[-1]:
                return json.dumps({"jobs": [job]})
            return json.dumps(run)
        with patch.object(pr, "gh", side_effect=api):
            self.assertTrue(pr.validated(head))
            job["conclusion"] = "failure"
            self.assertFalse(pr.validated(head))
            job["conclusion"] = "success"
            run["event"] = "pull_request"
            self.assertFalse(pr.validated(head))

    def test_create_resume_refresh_and_preserve_edits(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            repo, remote = root / "product", root / "remote.git"
            init(repo)
            git(root, "init", "--bare", str(remote))
            git(repo, "remote", "add", "origin", str(remote))
            browser = repo / pr.BROWSER
            header = browser / "overlay/chrome/browser/ui/webui/help/aegis_github_update.h"
            header.parent.mkdir(parents=True)
            header.write_text('inline constexpr char kProductVersion[] = "7.5.0.349";\n')
            (browser / "scripts").mkdir()
            (browser / "scripts/bump-mac-product.py").write_text(
                'from pathlib import Path\nimport sys,re\np=Path("apps/browser/scripts/package.sh")\n'
                'p.write_text(sys.argv[-1])\nh=next(Path("apps/browser/overlay").rglob("*.h"))\n'
                'h.write_text(re.sub(r"7\\.5\\.0\\.[0-9]+", sys.argv[-1], h.read_text()))\n')
            (browser / "scripts/package.sh").write_text("旧版")
            (browser / "patches").mkdir()
            (browser / "patches/series").write_text("0001.patch")
            old = "a" * 40
            (browser / "CHROMIUM_VERSION").write_text("1.0.0.1\n")
            (browser / "CHROMIUM_COMMIT").write_text(old + "\n")
            (repo / "THIRD_PARTY_NOTICES.md").write_text("- **Chromium 1.0.0.1** " + old)
            commit(repo, "主线")
            git(repo, "push", "origin", "main")
            new = "b" * 40
            def report(version, revision):
                return {"status": "checked", "errors": [], "candidates": {"Mac": {
                    "version": version, "commit": revision}}}

            prs, results = [], []
            branch = "codex/chromium-mac-1.0.0.2-" + new[:12]
            def api(*args, data=None):
                if data:
                    prs.append({"number": 17, "state": "open", "head": {}})
                    self.assertTrue(data["draft"])
                if prs:
                    prs[0]["head"]["sha"] = git(remote, "rev-parse", branch)
                return json.dumps(prs[0] if data else prs)

            original = Path.cwd()
            os.chdir(repo)
            try:
                # 无授权只能生成本地补丁。真实重放产生的 Git 树必须与后续授权提交一致。
                with patch.object(pr, "gh", side_effect=AssertionError("预览不得调用 GitHub 写接口")), \
                        patch.dict(os.environ):
                    for name in ("GH_TOKEN", "GITHUB_TOKEN", "GH_READ_TOKEN"):
                        os.environ.pop(name, None)
                    before = git(remote, "show-ref")
                    pr.preview(report("1.0.0.2", new))
                    self.assertEqual(git(remote, "show-ref"), before)
                    self.assertFalse(candidate.product_status(repo))
                    folder = repo / "ci-evidence/mac-preview"
                    info = json.loads((folder / "preview.json").read_text())
                    self.assertEqual(info["status"], "preview_only")
                    self.assertEqual((info["product"], info["installSerial"]), pr.next_product(info["base"]))
                    self.assertEqual(info["base"], git(repo, "rev-parse", "HEAD"))
                    self.assertEqual(info["sha256"], candidate.sha256(folder / "candidate.patch"))
                    with patch.dict(os.environ, {"GIT_INDEX_FILE": str(root / "preview.index")}):
                        git(repo, "read-tree", "HEAD")
                        git(repo, "apply", "--cached", str(folder / "candidate.patch"))
                        self.assertEqual(git(repo, "write-tree"), info["tree"])
                with patch.object(pr, "gh", side_effect=api), patch.object(pr, "receipt", return_value=False), \
                        patch.object(pr, "output", side_effect=lambda **kw: results.append(kw)), \
                        patch.dict(os.environ, {"GH_TOKEN": os.urandom(16).hex(), "GITHUB_EVENT_NAME": "schedule"}):
                    git(repo, "checkout", "--detach", "main")
                    pr.ensure_pr(report("1.0.0.1", old))
                    self.assertEqual(results[-1], {"changed": "false"})
                    pr.ensure_pr(report("1.0.0.2", new))
                    head = results[-1]["head"]
                    self.assertEqual(git(remote, "rev-parse", branch), head)
                    self.assertEqual(git(remote, "rev-parse", head + "^{tree}"), info["tree"])
                    git(repo, "checkout", "--detach", "main")
                    pr.ensure_pr(report("1.0.0.2", new))
                    self.assertEqual(results[-1]["head"], head)
                    git(repo, "checkout", "-f", "--detach", "main")
                    with patch.object(pr, "receipt", side_effect=lambda h, kind: kind == "attempted"):
                        pr.ensure_pr(report("1.0.0.2", new))
                        self.assertEqual(results[-1], {"changed": "false"})
                        git(repo, "checkout", "-f", "--detach", "main")
                        with patch.dict(os.environ, {"GITHUB_EVENT_NAME": "workflow_dispatch"}):
                            pr.ensure_pr(report("1.0.0.2", new))
                        retried = results[-1]["head"]
                        self.assertNotEqual(retried, head)
                        self.assertEqual(pr.product_identity(retried), ("7.5.0.351", None))
                        head = retried
                    git(repo, "restore", "--source=HEAD", "--staged", "--worktree", "--", ".")
                    git(repo, "checkout", "main")
                    (repo / "independent").write_text("并行主线变更")
                    commit(repo, "推进")
                    git(repo, "push", "origin", "main")
                    pr.ensure_pr(report("1.0.0.2", new))
                    updated = results[-1]["head"]
                    self.assertNotEqual(updated, head)
                    self.assertEqual(git(repo, "show", updated + ":independent"), "并行主线变更")
                    git(repo, "merge-base", "--is-ancestor", head, updated)
                    git(repo, "checkout", "-f", "--detach", updated)
                    (repo / "manual").write_text("人工调整")
                    manual = commit(repo, "保留人工调整")
                    git(repo, "push", "origin", "HEAD:refs/heads/" + branch)
                    git(repo, "checkout", "--detach", "main")
                    with self.assertRaises((ValueError, subprocess.CalledProcessError)):
                        pr.ensure_pr(report("1.0.0.2", new))
                    self.assertEqual(git(remote, "rev-parse", branch), manual)
                    self.assertEqual(len(prs), 1)
            finally:
                os.chdir(original)


if __name__ == "__main__":
    unittest.main()
