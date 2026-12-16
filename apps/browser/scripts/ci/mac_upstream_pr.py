#!/usr/bin/env python3
"""由受保护 main 的监控生成和核对 Mac 上游 PR，禁止从 PR 加载代码。"""
import argparse
import json
import os
from pathlib import Path
import re
# 只运行以下固定的 GitHub CLI 和当前 Python。
import subprocess  # nosec B404
import sys
import tempfile
import time

import candidate

REPO = "gcsagroup/aegis-browser"
BROWSER = Path("apps/browser")
sparkle = candidate.contract.sparkle
HEADER = BROWSER / "overlay" / sparkle.PRODUCT_HEADER


def product_identity(revision):
    return sparkle.read_product(git("show", revision + ":" + HEADER.as_posix()))


def next_product(base):
    current, recorded = product_identity(base)
    train, _, number = current.rpartition(".")
    build = int(number)
    serial = sparkle.install_serial(current, recorded)
    # 同一源码目录里可能还留有上一轮未发布的候选。已分配的编号不再复用。
    refs = git("ls-remote", "--heads", "origin", "refs/heads/codex/chromium-mac-*")
    for row in refs.splitlines():
        sha, ref = row.split()
        if re.fullmatch(r"refs/heads/codex/chromium-mac-[0-9]+(?:\.[0-9]+){3}-[0-9a-f]{12}", ref):
            git("fetch", "--quiet", "--no-tags", "origin", ref)
            if git("rev-parse", "FETCH_HEAD") != sha:
                raise ValueError("候选分支在分配构建号期间发生变化")
            other_product, other_serial = product_identity(sha)
            other_train, _, other_number = other_product.rpartition(".")
            if other_train == train:
                build = max(build, int(other_number))
            serial = max(serial, sparkle.install_serial(other_product, other_serial))
    version = f"{train}.{build + 1}"
    return version, sparkle.install_serial(version, serial + 1)


def git(*args):
    return candidate.git(Path.cwd(), *args)


def gh(*args, data=None):
    if args[:1] == ("api",):
        if not args[-1].startswith(f"repos/{REPO}/"):
            raise ValueError("GitHub API 调用必须限定到上游仓库")
    elif len(args) < 3 or args[0] != "pr" or args[1] not in {"view", "ready", "checks"} or not args[2].isdecimal():
        raise ValueError("不支持的 GitHub CLI 操作")
    argv = [candidate.system_tool("gh"), *args]
    if data is not None:
        argv.extend(["--input", "-"])
    env = os.environ.copy()
    if data is None and args[:2] != ("pr", "ready") and env.get("GH_READ_TOKEN"):
        env["GH_TOKEN"] = env["GH_READ_TOKEN"]
    # 主机受信 gh、固定仓库和子命令；外部数据通过单独参数或 JSON stdin。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
    result = subprocess.run(argv, env=env, shell=False, capture_output=True, text=True,  # nosec B603
                            input=json.dumps(data) if data is not None else None)
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    return result.stdout.strip()


def output(**values):
    for key, value in values.items():
        if "\n" in str(value) or "\r" in str(value):
            raise ValueError("工作流输出不可换行")
        print(f"{key}={value}")
        if os.environ.get("GITHUB_OUTPUT"):
            with Path(os.environ["GITHUB_OUTPUT"]).open("a") as stream:
                print(f"{key}={value}", file=stream)


def mac_target(report):
    if report.get("status") != "checked" or report.get("errors"):
        raise ValueError("官方核查不完整")
    target = report["candidates"]["Mac"]
    version, commit = target["version"], target["commit"]
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", version) or not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Mac 官方版本或标签无效")
    return version, commit


def update_tree(version, commit, target_product, serial):
    pin, _ = candidate.read_candidate_pin("mac", BROWSER)
    if tuple(map(int, version.split("."))) <= tuple(map(int, pin["version"].split("."))):
        if (version, commit) == (pin["version"], pin["commit"]):
            return None
        raise ValueError("拒绝降级或更换同版本提交")
    # 当前 Mac 构建读取仓库已有的共享桌面 pin；只启动 Mac 验收。
    if (BROWSER / "ci-pins/mac.json").exists():
        raise ValueError("正式构建尚未支持独立 Mac pin")
    notices = Path("THIRD_PARTY_NOTICES.md")
    lines = notices.read_text().splitlines(keepends=True)
    indices = [i for i, line in enumerate(lines) if line.startswith("- **Chromium ")]
    if len(indices) != 1 or any(old not in lines[indices[0]] for old in pin.values()):
        raise ValueError("无法识别当前 Chromium 版权说明")
    i = indices[0]
    lines[i] = lines[i].replace(pin["version"], version).replace(pin["commit"], commit)
    notices.write_text("".join(lines))
    (BROWSER / "CHROMIUM_VERSION").write_text(version + "\n")
    (BROWSER / "CHROMIUM_COMMIT").write_text(commit + "\n")
    if target_product.rsplit(".", 1)[0] != product_identity("HEAD")[0].rsplit(".", 1)[0]:
        raise ValueError("上游安全升级只递增构建号")
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", target_product):
        raise ValueError("产品版本格式不符")
    # 只执行主线固定路径的升号程序，四段版本作为独立参数传入。
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    # 旧候选用其受信历史父提交的原版工具重放，参数也保持原样。
    serial_args = [] if serial is None else ["--mac-install-serial", str(serial)]
    subprocess.run([str(Path(sys.executable).resolve(strict=True)), "-B", str(BROWSER / "scripts/bump-mac-product.py"),  # nosec B603
                    *serial_args, "--product-version", target_product], check=True, shell=False)
    # checkout 来自 main，新增的补丁也要进入树；不得收录 runner 日志或外来文件。
    git("add", "--", "THIRD_PARTY_NOTICES.md", str(BROWSER / "CHROMIUM_VERSION"),
        str(BROWSER / "CHROMIUM_COMMIT"), str(BROWSER / "patches"),
        str(BROWSER / "overlay/chrome/browser/ui/webui/help/aegis_github_update.h"),
        str(BROWSER / "scripts/package.sh"))
    if git("diff", "--name-only"):
        raise ValueError("升号产生了未登记的修改")
    return git("write-tree")


def receipt(head, kind):
    # 收据只认本仓库受保护 main 的这条工作流及成功的原生验收任务。
    name = f"mac-upstream-{kind}-{head}"
    artifacts = json.loads(gh("api", f"repos/{REPO}/actions/artifacts?name={name}"))
    for item in artifacts["artifacts"]:
        if item["expired"] or item["name"] != name:
            continue
        run_id = int(item["workflow_run"]["id"])
        run = json.loads(gh("api", f"repos/{REPO}/actions/runs/{run_id}"))
        if (run["head_repository"]["full_name"] != REPO or run["head_branch"] != "main"
                or run["path"] != ".github/workflows/chromium-upstream.yml"
                or run["event"] not in ("schedule", "workflow_dispatch", "push")):
            continue
        if kind == "attempted":
            return True
        jobs = json.loads(gh("api", f"repos/{REPO}/actions/runs/{run_id}/jobs?filter=all&per_page=100"))
        if any(job["name"] == "Mac 上游候选验收" and job["conclusion"] == "success" for job in jobs["jobs"]):
            return True
    return False


def validated(head):
    return receipt(head, "validated")


def preview(report):
    """缺少 App 授权时仍在独立副本生成可验证的补丁，不修改主线检出或远端。"""
    version, commit = mac_target(report)
    base = git("rev-parse", "HEAD")
    product, serial = next_product(base)
    root = Path.cwd()
    directory = root / "ci-evidence/mac-preview"
    directory.mkdir(parents=True)
    patch = directory / "candidate.patch"
    with tempfile.TemporaryDirectory() as scratch:
        git("clone", "--quiet", "--shared", "--no-checkout", ".", scratch)
        try:
            os.chdir(scratch)
            git("checkout", "--quiet", "--detach", base)
            tree = update_tree(version, commit, product, serial)
            if not tree:
                raise ValueError("主线已使用该 Chromium 版本，无需生成补丁")
            git("diff", "--cached", "--binary", "--full-index", "--output=" + str(patch))
        finally:
            os.chdir(root)
    candidate.write_json(directory / "preview.json", {
        "status": "preview_only", "base": base, "tree": tree, "product": product,
        "installSerial": serial,
        "chromium": version, "commit": commit, "sha256": candidate.sha256(patch),
    })


def matching_desktop_pr(version, commit):
    """只读核对同仓库的跨平台候选，不检出或执行候选代码。"""
    # Git 的提交内路径在 Windows 上也必须使用正斜杠。
    browser = BROWSER.as_posix()
    prefix = f"refs/heads/codex/upstream-{version.split('.')[0]}-stable-"
    for line in git("ls-remote", "--heads", "origin", prefix + "*").splitlines():
        sha, ref = line.split()
        if not re.fullmatch(re.escape(prefix) + r"[0-9]{8}", ref):
            continue
        branch = ref.removeprefix("refs/heads/")
        query = f"repos/{REPO}/pulls?base=main&head=gcsagroup:{branch}&state=open"
        for pull in json.loads(gh("api", query)):
            head = pull["head"]
            if (head["repo"]["full_name"] != REPO or head["ref"] != branch or
                    pull["state"] != "open" or pull["base"]["ref"] != "main"):
                continue
            git("fetch", "--quiet", "--no-tags", "origin", ref)
            if head["sha"] != sha or git("rev-parse", "FETCH_HEAD") != sha:
                raise ValueError("跨平台候选在核对期间更新，请重新检查")
            override = f"{browser}/ci-pins/mac.json"
            if git("ls-tree", sha, "--", override):
                pin = json.loads(git("cat-file", "blob", f"{sha}:{override}"))
                if (pin["version"], pin["commit"]) == (version, commit):
                    return int(pull["number"])
                continue
            if (git("cat-file", "blob", f"{sha}:{browser}/CHROMIUM_VERSION") == version and
                    git("cat-file", "blob", f"{sha}:{browser}/CHROMIUM_COMMIT") == commit):
                return int(pull["number"])
    return None


def ensure_pr(report):
    version, commit = mac_target(report)
    base = git("rev-parse", "HEAD")
    if git("ls-remote", "origin", "refs/heads/main").split()[0] != base:
        raise ValueError("受保护 main 已推进，下次检查使用新基线")
    if git("status", "--porcelain", "--", ".", ":(exclude)ci-evidence"):
        raise ValueError("工作目录不干净")
    current, _ = candidate.read_candidate_pin("mac", BROWSER)
    if (version, commit) == (current["version"], current["commit"]):
        output(changed="false")
        return
    if not os.environ.get("GH_TOKEN"):
        raise ValueError("需要受保护环境中的上游 GitHub App 令牌")
    branch = f"codex/chromium-mac-{version}-{commit[:12]}"
    query = f"repos/{REPO}/pulls?base=main&head=gcsagroup:{branch}&state=all"
    prs = json.loads(gh("api", query))
    if len(prs) > 1 or (prs and prs[0]["state"] != "open"):
        raise ValueError("该候选已有关闭或合入的 PR，请核对后续状态")
    remote = git("ls-remote", "--heads", "origin", "refs/heads/" + branch)
    if remote:
        git("fetch", "--no-tags", "origin", "refs/heads/" + branch)
        head = git("rev-parse", "FETCH_HEAD")
        if prs and prs[0]["head"]["sha"] != head:
            raise ValueError("PR 提交在核查期间发生变化")
        parents = git("show", "-s", "--format=%P", head).split()
        if len(parents) not in (1, 2):
            raise ValueError("已有候选含人工提交，请在 PR 中处理")
        parent = parents[-1]
        git("merge-base", "--is-ancestor", parent, base)
        # 始终在可信主线的历史基线生成；远端分支只按 Git 对象比较。
        git("checkout", "--detach", parent)
        expected = update_tree(version, commit, *product_identity(head))
        if expected != git("rev-parse", head + "^{tree}"):
            raise ValueError("已有候选含非自动生成的改动，保留分支供人工适配")
        attempted = receipt(head, "attempted") and not validated(head)
        if parent == base and attempted and os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch":
            output(changed="false")
            print("该候选已有失败或中断的验收；保留 PR 和现场，修复后手动重试会分配新构建号。")
            return
        if parent != base or attempted:
            # strict 分支保护要求基于最新 main。基于最新主线重新生成并通过 merge
            # commit 快进既有分支，避免强推。其二父结构在下一轮也必须可验证。
            # 此处仅撤销本函数刚在一次性 Actions checkout 生成的确定性文件。
            git("restore", "--source=HEAD", "--staged", "--worktree", "--", ".")
            git("checkout", "--detach", base)
            expected = update_tree(version, commit, *next_product(base))
            head = git("-c", "user.name=Aegis Upstream Bot",
                       "-c", "user.email=aegis-upstream@users.noreply.github.com",
                       "commit-tree", expected, "-p", head, "-p", base,
                       "-m", f"fix(browser): 基于最新主线复核 Mac Chromium {version}")
            git("push", "origin", head + ":refs/heads/" + branch)
    else:
        if prs:
            raise ValueError("已有 PR 的分支消失")
        existing = matching_desktop_pr(version, commit)
        if existing:
            message = (f"Chromium {version} 的相同提交已在跨平台 PR #{existing} 中跟进。"
                       "跳过重复建单，仍需在原 PR 完成 Mac 构建和验收。")
            print(message)
            if os.environ.get("GITHUB_STEP_SUMMARY"):
                with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as stream:
                    print(message, file=stream)
            output(changed="false")
            return
        expected = update_tree(version, commit, *next_product(base))
        git("-c", "user.name=Aegis Upstream Bot", "-c", "user.email=aegis-upstream@users.noreply.github.com",
            "commit", "-m", f"fix(browser): 跟进 Mac Chromium {version}")
        head = git("rev-parse", "HEAD")
        git("push", "origin", head + ":refs/heads/" + branch)
    if not prs:
        body = (f"Mac Chromium Stable `{version}`，官方提交 `{commit}`。\n\n"
                "待专用 Mac 重放 Chromium/V8 补丁，构建并运行验收后进入主线检查。"
                "遇到冲突时可从监控运行日志查看文件与补丁名。")
        pr = json.loads(gh("api", "--method", "POST", f"repos/{REPO}/pulls", data={
            "head": branch, "base": "main", "title": f"fix(browser): 跟进 Mac Chromium {version}",
            "body": body, "draft": True}))
    else:
        pr = prs[0]
    output(changed="true", head=head, tree=expected, number=pr["number"], version=version,
           verified="true" if validated(head) else "false")


def promote(number, head):
    if not re.fullmatch("[1-9][0-9]*", number) or not re.fullmatch("[0-9a-f]{40}", head):
        raise ValueError("PR 编号或验收提交无效")
    if not validated(head):
        raise ValueError("未找到该提交可信的 Mac 验收收据")
    endpoint = f"repos/{REPO}/pulls/{number}"
    deadline = time.monotonic() + 45 * 60
    while True:
        pr = json.loads(gh("pr", "view", number, "--repo", REPO, "--json",
                           "state,isDraft,baseRefName,headRefOid,isCrossRepository,mergeStateStatus"))
        if pr["headRefOid"] != head or pr["baseRefName"] != "main" or pr["isCrossRepository"]:
            raise ValueError("候选身份发生变化，停止晋升")
        if pr["state"] == "MERGED":
            return
        if pr["state"] != "OPEN":
            raise ValueError("候选已关闭")
        if pr["isDraft"]:
            gh("pr", "ready", number, "--repo", REPO)
        elif pr["mergeStateStatus"] == "CLEAN":
            checks = json.loads(gh("pr", "checks", number, "--repo", REPO, "--required",
                                   "--json", "name,bucket"))
            passed = {check["name"] for check in checks if check["bucket"] == "pass"}
            if not {"quality-gate", "Codacy Static Code Analysis", "gitleaks"}.issubset(passed):
                raise ValueError("缺少受保护主线所需的质量检查")
            result = json.loads(gh("api", "--method", "PUT", endpoint + "/merge",
                                   data={"sha": head, "merge_method": "merge"}))
            if not result.get("merged"):
                raise RuntimeError("GitHub 拒绝合并，请检查主线规则")
            print(f"已通过主线规则合并 PR #{number}")
            return
        elif pr["mergeStateStatus"] in ("BEHIND", "DIRTY"):
            raise ValueError("主线已变化；下次检查重新生成并验收候选")
        if time.monotonic() >= deadline:
            raise TimeoutError("等待主线必需检查超时，保留验收收据供下次继续")
        time.sleep(30)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", nargs="?", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--promote", action="store_true")
    mode.add_argument("--preview", action="store_true")
    args = parser.parse_args()
    if args.promote:
        promote(os.environ["PR_NUMBER"], os.environ["HEAD_SHA"])
    elif args.report:
        report = json.loads(args.report.read_text())
        if args.preview:
            preview(report)
        else:
            ensure_pr(report)
    else:
        parser.error("需要上游报告或 --promote")
