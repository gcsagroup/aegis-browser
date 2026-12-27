"""用桌面端同一份锁定源码构建 Android 原生密码库。只产出静态库，绝不读取浏览器资料。"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[3] / "prototypes/link-opaque"
TARGETS = {"x64": "x86_64-linux-android", "arm64": "aarch64-linux-android"}


def scope_runtime(library, temporary):
    """只重命名 Rust 静态库的异常处理入口及其引用，避免和 Chromium 自带的 Rust 标准库冲突。"""
    libdir = Path(subprocess.check_output(["rustc", "--print", "target-libdir"], text=True).strip())
    tool = libdir.parent / "bin" / ("rust-objcopy.exe" if os.name == "nt" else "rust-objcopy")
    # 全部目标文件同时改名，保留各自运行时的实现与强符号检查，不放宽链接器的重复定义检查。
    subprocess.run([str(tool), "--redefine-sym", "rust_eh_personality=aegis_vault_rust_eh_personality",
                    "--redefine-sym", "DW.ref.rust_eh_personality=DW.ref.aegis_vault_rust_eh_personality",
                    str(library), str(temporary)], check=True)


def build(cpu, output):
    """以临时清单去掉网页专用 cdylib，最终链接由 Chromium 自己的 NDK 执行。"""
    target = TARGETS[cpu]
    cargo = shutil.which("cargo")
    if not cargo:
        raise RuntimeError("缺少 Rust Cargo")
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as directory:
        source = Path(directory)
        for path in ("src", "bridge/src", "examples"):
            shutil.copytree(ROOT / path, source / path)
        for path in ("Cargo.lock", "bridge/Cargo.toml"):
            shutil.copyfile(ROOT / path, source / path)
        manifest = (ROOT / "Cargo.toml").read_text("utf-8")
        if manifest.count('["rlib", "cdylib"]') != 1:
            raise ValueError("密码库清单已变化，请核对原生目标")
        (source / "Cargo.toml").write_text(manifest.replace('["rlib", "cdylib"]', '["rlib"]'), "utf-8")
        env = dict(os.environ, CARGO_ENCODED_RUSTFLAGS="-Cpanic=abort\x1f-Crelocation-model=pic")
        # 编译阶段不联网。保留 Cargo 的版本检查，拒绝用其他架构的缓存替代目标产物。
        subprocess.run([cargo, "build", "--offline", "--release", "--locked", "--target", target,
                        "--target-dir", str(output / "cargo"), "-p", "aegis-vault-bridge"],
                       cwd=source, env=env, check=True)
        library = output / "cargo" / target / "release/libaegis_vault_bridge.a"
        temporary = source / "vault.a"
        scope_runtime(library, temporary)
        temporary.replace(output / f"libaegis_vault_{cpu}.a")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cpu", choices=TARGETS)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.cpu, args.output)
