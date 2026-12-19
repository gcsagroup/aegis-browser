"""GN 动作只从指定 Rust 源目录离线构建锁定的静态库，不接触用户 Profile。"""
from pathlib import Path
import os
import shutil
import subprocess  # nosec B404 - 只调用已解析的 Cargo，固定参数且禁用 shell。
import sys


def build(source: Path, output: Path, compiler: Path, sysroot: Path,
          builtins: Path, runtime: str) -> None:
    """仅用 GN 指定的编译器和标准库。CRT、异常策略和间接调用保护与浏览器一致。"""
    source = source.resolve(strict=True)
    output = output.resolve()
    if runtime not in ("static", "dynamic"):
        raise ValueError("无效的 Windows CRT 类型")
    target = output.parent / "vault-cargo"
    env = os.environ.copy()
    env["RUSTC"] = str(compiler.resolve(strict=True))
    env.pop("RUSTFLAGS", None)
    # 路径可含空格。只为目标库指定 sysroot，宿主构建脚本继续使用工具链宿主标准库。
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join([
        "-Ctarget-feature=" + ("+crt-static" if runtime == "static" else "-crt-static"),
        "-Cpanic=abort", "-Ccontrol-flow-guard", "--sysroot=" + str(sysroot.resolve(strict=True)),
        # 账号内核同时生成 cdylib。自建标准库的浮点转换例程由配套 Clang 提供。
        "-Clink-arg=" + str(builtins.resolve(strict=True)),
    ])
    # 只在构建环境提供的绝对目录查找 Cargo，不从工作区或当前目录隐式解析程序。
    cargo = next((Path(folder) / "cargo.exe" for folder in os.get_exec_path()
                  if Path(folder).is_absolute() and (Path(folder) / "cargo.exe").is_file()), None)
    if not cargo:
        raise FileNotFoundError("构建环境缺少 Windows Cargo")
    # GN 提供目标目录。只将其作为单独的路径参数传递，不从参数或环境拼接 shell 命令。
    # rustup 通过入口名选择工具。保留已核对的绝对 cargo.exe 路径，禁止把代理链接展开成 rustup.exe。
    command = [
        str(cargo), "build", "--release", "--locked", "--offline",
        "--target", "x86_64-pc-windows-msvc", "--target-dir", str(target),
        "-p", "aegis-vault-bridge",
    ]
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit, python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
    subprocess.run(command, cwd=source, env=env, check=True, shell=False)  # nosec B603
    library = target / "x86_64-pc-windows-msvc/release/aegis_vault_bridge.lib"
    # 失败时不留下半份归档供链接器读取。
    temporary = output.with_suffix(".tmp")
    shutil.copyfile(library, temporary)
    temporary.replace(output)


if __name__ == "__main__":
    build(*(Path(value) for value in sys.argv[1:6]), sys.argv[6])
