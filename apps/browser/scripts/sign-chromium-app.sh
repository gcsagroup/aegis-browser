#!/usr/bin/env bash
# 保留各构建和启动入口使用的命令，签名策略与发行脚本共享。
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec python3 -B "$SCRIPT_DIR/sign_chromium_app.py" "$@"
