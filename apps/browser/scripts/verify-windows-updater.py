"""发布前检查指定 x64 GN 输出的安装清单、产品版本与信任材料。只接受公钥，不读取私钥或执行安装。"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import sys

# ML-DSA-44 使用不带算法参数的 SPKI，固定前缀后为 1312 字节公钥。
MLDSA44_SPKI = bytes.fromhex("30820532300b06096086480165030403110382052100")
IDENTITY = {
    "BROWSER_APPID": "{be9ee2aa-0aa9-45a5-b83b-258214a6f60c}",
    "UPDATER_APPID": "{ffe36826-b288-4481-9f44-9091ce4bf5d2}",
    "QUALIFICATION_APPID": "{ecbe121a-7920-4a5e-90f6-9ec2fb4393fc}",
    "COMPANY_SHORTNAME_STRING": "AegisBrowser",
    "PRODUCT_FULLNAME_STRING": "AegisUpdater",
    "UPDATE_CHECK_URL": "https://browser.hostacc.com/update",
}


def read_pins(raw: bytes) -> dict[str, str]:
    """只接受发行工具导出的两项标准 Base64，避免把签名密钥误当编译输入。"""
    values = json.loads(raw)
    if not isinstance(values, dict) or set(values) != {"cup", "crx"}:
        raise ValueError("需要由 aegis-browser-keys 导出的 pins.json")
    for name, value in values.items():
        if not isinstance(value, str):
            raise ValueError("公钥字段必须为字符串")
        data = base64.b64decode(value, validate=True)
        if base64.b64encode(data).decode("ascii") != value:
            raise ValueError("公钥 Base64 不规范")
        if name == "crx" and (len(data) != 32 or not any(data)):
            raise ValueError("CRX 需要 SHA-256 公钥摘要")
        if name == "cup" and (not data.startswith(MLDSA44_SPKI) or
                              len(data) != len(MLDSA44_SPKI) + 1312 or
                              not any(data[len(MLDSA44_SPKI):])):
            raise ValueError("CUP 需要 ML-DSA-44 SPKI")
    return values


def check_output(out: Path, pins: dict[str, str]) -> str:
    """检查 GN 生成的实际配置，避免误用未开启原生更新的旧输出目录。"""
    def load(path: str) -> str:
        return (out / path).read_text(encoding="utf-8")

    branding = load("gen/chrome/updater/updater_branding.h").splitlines()
    for name, value in {**IDENTITY, "CRX_PKHASH": pins["crx"]}.items():
        if f'#define {name} "{value}"' not in branding:
            raise ValueError(f"生成的更新身份不匹配 {name}")
    client = load("obj/components/update_client/update_client.ninja")
    if f'AEGIS_CUP_SPKI=\\"{pins["cup"]}\\"' not in client:
        raise ValueError("更新客户端未绑定指定 CUP 公钥")
    release = load("gen/chrome/installer/mini_installer/aegis_native_chrome.release")
    if release.splitlines().count("UpdaterSetup.exe: %(VersionDir)s\\") != 1:
        raise ValueError("发行清单必须包含一份同版本更新器")
    match = re.search(r"^AEGIS_PRODUCT_VERSION=(\d+\.\d+\.\d+\.\d+)$",
                      load("gen/chrome/aegis_product.ver"), re.M)
    setup = load("obj/chrome/installer/setup/setup.ninja")
    if not match or f'AEGIS_REGISTER_VERSION=\\"{match[1]}\\"' not in setup:
        raise ValueError("安装器注册版本与浏览器产品版本不一致")
    return match[1]


def main() -> int:
    """支持在 GN 生成前单独检查公钥，生成后加 --out 核对 Windows 构建。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pins", required=True, type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    try:
        raw = args.pins.read_bytes()
        pins = read_pins(raw)
        if args.out:
            print("Windows Aegis", check_output(args.out, pins))
        print("pins.json SHA-256", hashlib.sha256(raw).hexdigest())
        return 0
    except (OSError, ValueError) as exc:
        print(f"更新配置检查失败 {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
