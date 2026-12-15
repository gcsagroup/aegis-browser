#!/usr/bin/env bash
set -euo pipefail

browser_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$browser_dir"

run_check() {
  local label="$1"
  shift
  printf '==> %s\n' "$label"
  "$@"
}

run_covered_python() {
  local label="$1"
  shift
  if [[ -n "${AEGIS_PYTHON_COVERAGE_BIN:-}" ]]; then
    PYTHONDONTWRITEBYTECODE=1 run_check "$label" "$AEGIS_PYTHON_COVERAGE_BIN" run \
      --parallel-mode --branch --source "${AEGIS_PYTHON_COVERAGE_SOURCE:?}" "$@"
  else
    run_check "$label" python3 -B "$@"
  fi
}

run_check '构建源码来源' python3 -B ./scripts/verify-build-source_test.py
run_covered_python '成品文件查看资源' ./scripts/verify-file-viewer-resources_test.py
run_check 'Access build identity' python3 -B -m unittest discover -s ./overlay/chrome/browser/aegis/access -p 'verify_access_build_identity_test.py'
run_check 'Windows MIDL 路径' python3 -B ./scripts/midl-dynamic-path_test.py
run_check '构建容量' python3 -B ./scripts/build_capacity_test.py
run_check '构建进程' python3 -B ./scripts/build_processes_test.py
run_covered_python 'Chromium 上游监测' ./scripts/check-chromium-upstream_test.py
run_covered_python '发行资产一致性' ./scripts/release-assets_test.py
run_check '第三方许可资源' python3 -B ../../scripts/licenses/third_party_notices.py check
run_check '第三方许可打包回归' python3 -B -m unittest discover -s ../../scripts/licenses -p 'test_*.py'
run_covered_python 'GitHub发行编排' ./scripts/release-github_test.py
run_check 'Git/GitHub network policy' python3 -B ./scripts/github-network_test.py
run_covered_python '候选编排' -m unittest discover -s ./scripts/ci -p "*_test.py"
run_covered_python 'terminal receipt unit and regression tests' ./scripts/native_validation/terminal_receipt_test.py
run_check '进程测量' python3 -B ./scripts/measure-browser-processes_test.py
run_check 'workspace-paths' node --test ./scripts/workspace-paths_test.mjs
run_check '各平台 MP4 编解码配置' node --test ./tests/media/codec-profiles.test.mjs
run_check 'public-link-fixture' node --test ./scripts/public-link-fixture_test.mjs
run_check 'integration-benchmark-fixtures' node --test ./scripts/integration-benchmark-fixtures_test.mjs
run_check 'integration-evidence-report' node --test ./scripts/integration-evidence-report_test.mjs
run_check 'update-metadata-prototype' node --test ./scripts/update-metadata-prototype_test.mjs
run_check '截图与 OCR 输入和确认边界' node --test ./scripts/webpage-capture_test.mjs

run_check 'patch series formats' bash ./scripts/patch-series-format_test.sh
run_check 'persisted context-menu UMA compatibility' python3 -B ./scripts/context-menu-uma_test.py
run_check 'patch series regression fixtures' bash ./scripts/patch-series-format-regression_test.sh
run_check 'Access native unit tests' bash ./scripts/test-aegis-access-native.sh
run_check 'Android Access adb runner offline regressions' python3 -B ./access-cmake/run_android_test_test.py
run_check 'fixed Chromium Access GTest runner tests' python3 -B ../../scripts/dev/chromium_access_gtests_test.py
run_check 'bounded tracker admission unit and regression tests' python3 -I -S -B ./overlay/tools/aegis/current151_tracker/regressions.py
run_check 'TypeSafe choice contract unit tests' bash ./scripts/typesafe-choice-contract_test.sh
run_check 'model generation profiles and accounting' bash ./scripts/agent-generation-profile_test.sh
run_check 'paired model routing evaluation' node --test ./scripts/evaluate-agent-model-routing_test.mjs
run_check 'vector generators' bash ./scripts/vector-generators_test.sh
run_check 'iOS Access phase-1 evidence pack' node --test ./scripts/ios-access-phase1-evidence_test.mjs
run_check 'Access GN wiring' bash ./scripts/aegis-access-gn-wiring_test.sh
run_check 'macOS Access phase-1 evidence pack' node --test ./scripts/macos-access-phase1-evidence_test.mjs ./scripts/observe-access-loopback_test.mjs
run_check 'macOS delivery contracts' python3 -B ../../scripts/release/test_macos_dmg.py
run_covered_python 'macOS 产品构建号与补丁' ./scripts/bump-mac-product_test.py
run_covered_python 'macOS 后台更新与渠道隔离' ./scripts/macos_sparkle_test.py
run_check 'macOS 稳定发布与失败恢复' python3 -B ../../scripts/release/test_macos_stable.py
run_check 'self-hosted job admission' python3 -B ../../scripts/ci/self_host_job_started_test.py
run_check 'iOS simulator input evidence' node --test ../ios/scripts/test-simulator-input-evidence.mjs
run_check 'iOS Access phase-1 evidence pack' node --test ./scripts/ios-access-phase1-evidence_test.mjs
run_check 'browser status script' bash ./scripts/status_test.sh
run_check 'toolchain fetch script' bash ./scripts/fetch-toolchain_test.sh
run_check 'browser run script' bash ./scripts/run_test.sh
run_check 'patch application script' bash ./scripts/apply-patches_test.sh
run_check 'package guard script' bash ./scripts/build-package-guards_test.sh
run_check 'Chromium signing script' bash ./scripts/sign-chromium-app_test.sh

run_check 'bootstrap libtorrent syntax' bash -n ./scripts/bootstrap-libtorrent.sh
run_check 'fetch Chromium syntax' bash -n ./scripts/fetch-chromium.sh
run_check 'detached Chromium fetch syntax' bash -n ./scripts/fetch-chromium-detached.sh
run_check 'vpython network fix syntax' bash -n ./scripts/fix-vpython-network.sh
run_check 'threat index installer syntax' bash -n ./scripts/install-threat-index.sh
run_check 'release build syntax' bash -n ./scripts/build-release.sh
run_check 'package script syntax' bash -n ./scripts/package.sh
run_check 'signing script syntax' bash -n ./scripts/sign-chromium-app.sh

run_check 'build identity syntax' node --check ./scripts/write-build-identity.mjs
run_check 'ordered patch lineage v2 regressions' node --test ./scripts/patch-lineage_test.mjs
run_check 'MAC03 publication deadline regressions' node --test ./scripts/mac03-publication_test.mjs
run_check 'build identity self-test' node ./scripts/write-build-identity.mjs --self-test
run_check 'Agent runtime syntax' node --check ./scripts/verify-agent-runtime.mjs
run_check 'Agent runtime self-test' node ./scripts/verify-agent-runtime.mjs --self-test
run_check 'local model verifier syntax' node --check ./scripts/verify-agent-local-model.mjs
run_check 'local model verifier help' node ./scripts/verify-agent-local-model.mjs --help
run_check 'bytecode shadow verifier syntax' node --check ./scripts/verify-bytecode-shadow-runtime.mjs
run_check 'bytecode shadow verifier self-test' node ./scripts/verify-bytecode-shadow-runtime.mjs --self-test
run_check 'bytecode shadow site verifier syntax' node --check ./scripts/verify-bytecode-shadow-sites-runtime.mjs
run_check 'bytecode shadow site verifier self-test' node ./scripts/verify-bytecode-shadow-sites-runtime.mjs --self-test
run_check 'CDP runtime verifier syntax' node --check ./scripts/verify-cdp-runtime.mjs
run_check 'download runtime verifier syntax' node --check ./scripts/verify-download-runtime.mjs
run_check 'fingerprint runtime verifier syntax' node --check ./scripts/verify-fingerprint-runtime.mjs
run_check 'fingerprint runtime verifier self-test' node ./scripts/verify-fingerprint-runtime.mjs --self-test
run_check 'miner runtime verifier syntax' node --check ./scripts/verify-miner-runtime.mjs
run_check 'miner runtime verifier self-test' node ./scripts/verify-miner-runtime.mjs --self-test
run_check 'multisite runtime verifier syntax' node --check ./scripts/verify-multisite-runtime.mjs
run_check '跨站存储隔离验收自测' node ./scripts/verify-storage-partition-runtime.mjs --self-test
run_check '网站内容语言验收自测' node ./scripts/verify-site-language-runtime.mjs --self-test
run_check '网页电池隐私验收自测' node ./scripts/verify-web-battery-runtime.mjs --self-test
run_check '桌面设置与订阅分流' node --test ./scripts/aegis-link-proxy_test.mjs ./scripts/settings-aegis-lifecycle_test.mjs
run_check '桌面产品标识' python3 ./scripts/desktop-branding_test.py
run_check '桌面产品图标' python3 ./scripts/desktop-product-icons_test.py
run_check 'Aegis Link profile sync' node --test ./scripts/aegis-link-sync_test.mjs
run_check 'Aegis Link package environment' python3 ./scripts/aegis_link_environment_test.py
run_check 'Access account usage view' node --test ./scripts/access-account-usage_test.mjs
