"""在 GN 构建时生成原生账号服务配置，网页和用户偏好都不能更改来源。"""
import argparse
import base64
import ipaddress
import re
from pathlib import Path
from urllib.parse import urlsplit


def is_local_relay(address):
    """本机模拟器中继只使用 RFC1918 网卡上的固定开发端口，不接受域名、路径或任意端口。"""
    match = re.fullmatch(r"https://([0-9.]+):5276", address)
    if not match:
        return False
    try:
        ip = ipaddress.IPv4Address(match[1])
    except ValueError:
        return False
    return str(ip) == match[1] and any(ip in ipaddress.IPv4Network(net) for net in
                                       ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


def portal_origin(environment, address):
    """开发构建支持显式的本机中继，测试和生产包只接受 HTTPS 服务域名。"""
    if environment not in ("development", "testing", "production"):
        raise ValueError("unsupported Aegis Link environment")
    if not address and environment == "development":
        # 与 Aegis Link 门户的本地开发端口保持一致，显式配置仍优先。
        address = "http://localhost:5276"
    site = urlsplit(address)
    if not re.fullmatch(r"https?://[a-zA-Z0-9.-]+(?::[0-9]+)?", address):
        raise ValueError("set aegis_link_portal to an HTTP(S) origin without a path or credentials")
    if not site.hostname or site.port == 0:
        raise ValueError("invalid portal host or port")
    if environment == "development":
        if site.hostname not in ("127.0.0.1", "localhost") and not is_local_relay(address):
            raise ValueError("development requires a local portal")
    else:
        # 只接受完整 DNS 名称，排除 Chromium 可解析为本地 IP 的缩写、十六进制或整数表示。
        labels = site.hostname.split(".")
        label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
        if (site.scheme != "https" or len(labels) < 2 or
                not all(re.fullmatch(label, part) for part in labels) or
                not re.fullmatch(r"[a-z]{2,63}|xn--[a-z0-9-]+", labels[-1]) or
                labels[-1] == "localhost" or len(site.hostname) > 253):
            raise ValueError("testing and production require an explicit HTTPS domain")
    return address


def dev_leaf(environment, origin, path):
    """只将开发站的公开 DER 编入开发包，正式构建不允许添加信任。"""
    if not path:
        return ""
    if environment != "development" or not re.fullmatch(r"https://[0-9.]+:5276", origin):
        raise ValueError("development certificate requires a LAN HTTPS portal")
    if path.name != "site.der" or path.stat().st_size > 4096:
        raise ValueError("expected a single public site.der certificate")
    data = path.read_bytes()
    # 证书为包含 TBSCertificate 的 DER 序列，拒绝 PEM、私钥和拼接文件。
    if (len(data) < 256 or data[:2] != b"\x30\x82" or data[4] != 0x30 or
            int.from_bytes(data[2:4], "big") != len(data) - 4):
        raise ValueError("invalid development certificate")
    return base64.b64encode(data).decode("ascii")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--portal", default="")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--dev-leaf", type=Path)
    args = parser.parse_args()
    origin = portal_origin(args.environment, args.portal)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        "// 由构建配置生成，浏览器运行时固定使用此来源。\n"
        f'#define AEGIS_LINK_DEV_LEAF "{dev_leaf(args.environment, origin, args.dev_leaf)}"\n'
        f'#define AEGIS_LINK_PORTAL_ORIGIN "{origin}"\n'
        f'#define AEGIS_LINK_DEV_RELAY {int(args.environment == "development" and is_local_relay(origin))}\n',
        encoding="utf-8")
