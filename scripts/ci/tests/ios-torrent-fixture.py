"""临时工作区的 BT 构建替身，仅验证归档入口的参数和文件路径，不下载依赖。"""
import os
from pathlib import Path
import sys

sdk, output, *options = sys.argv[1:]
assert sdk == "iphoneos"
assert "AEGIS_ACCESS_TEST_NODE_URI" not in os.environ
destination = Path(output)
if "IOS_CI_SOURCE" in os.environ:
    assert Path(__file__).resolve().parents[3] == Path(os.environ["IOS_CI_SOURCE"])
    assert destination == Path(os.environ["IOS_CI_ROOT"]) / "AegisTorrent"
    assert options == ["--cache", str(Path(os.environ["IOS_CI_SCRATCH"]) / "mobile-torrent")]
    if os.environ.get("PREP_SCENARIO") == "bt-download":
        cache = Path(options[1])
        (cache / "deps/source").mkdir(parents=True)
        (cache / "failure-http-403").mkdir()
        (cache / "failure-private-diagnostics").write_text(os.environ["HTTPS_PROXY"])
        sys.exit(1)
(destination / sdk).mkdir(parents=True, exist_ok=True)
(destination / sdk / "libAegisTorrent.a").write_bytes(b"archive")
(destination / "aegis_torrent.h").write_bytes(b"bridge")
if os.environ.get("PREP_SCENARIO") != "missing-bt-notices":
    (destination / "AegisTorrentNotices.txt").write_bytes(b"notices")
