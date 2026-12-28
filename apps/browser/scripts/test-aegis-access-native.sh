#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BROWSER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PROJECT_ROOT="$(cd "$BROWSER_DIR/../.." && pwd)"
COMPONENT_DIR="$BROWSER_DIR/overlay/components/aegis_access"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/aegis-access-native.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT

if ! command -v python3 >/dev/null 2>&1; then
  printf 'FAIL: python3 is required to generate aegis_access vectors\n' >&2
  exit 1
fi

CXX_COMMAND="${CXX:-clang++}"
if [[ "$CXX_COMMAND" == */* ]]; then
  CXX_BIN="$CXX_COMMAND"
else
  CXX_BIN="$(command -v "$CXX_COMMAND" || true)"
fi
if [[ -z "$CXX_BIN" || ! -x "$CXX_BIN" ]]; then
  printf 'FAIL: clang++ is required for the aegis_access native unit\n' >&2
  exit 1
fi

COVERAGE_DIR="${AEGIS_NATIVE_COVERAGE_DIR:-}"
COVERAGE_FLAGS=()
if [[ -n "$COVERAGE_DIR" ]]; then
  if [[ "$COVERAGE_DIR" != /* ]]; then
    printf 'FAIL: AEGIS_NATIVE_COVERAGE_DIR must be absolute\n' >&2
    exit 1
  fi
  mkdir -p "$COVERAGE_DIR"
  COVERAGE_FLAGS=(
    -fprofile-instr-generate
    -fcoverage-mapping
  )
fi

run_python() {
  if [[ -n "${AEGIS_PYTHON_COVERAGE_BIN:-}" ]]; then
    "$AEGIS_PYTHON_COVERAGE_BIN" run \
      --source="${AEGIS_PYTHON_COVERAGE_SOURCE:?}" --parallel-mode "$@"
  else
    python3 "$@"
  fi
}

# Read the same module, standalone test, and vector inputs as CMake and GN.
manifest_entries="$(python3 - "$COMPONENT_DIR/access_sources.json" <<'PYTHON'
import json
from pathlib import Path
import sys

manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
for module, files in manifest["core"].items():
    for path in files:
        if path.endswith(".cc"):
            print("core", module, path, sep="\t")
print("test", manifest["test_support"]["source"], "", sep="\t")
print("test", manifest["test_main"], "", sep="\t")
for entry in manifest["standalone_tests"]:
    print("standalone", entry["name"], entry["source"], ",".join(entry["core_modules"]), sep="\t")
for key in ("route_planner_vectors", "policy_matcher_vectors"):
    entry = manifest[key]
    print("vectors", entry["script"], entry["input"], entry["output"], sep="\t")
PYTHON
)"
CORE_SOURCES=()
CORE_OBJS=()
MODULE_OBJ_PAIRS=()
TEST_SOURCES=()
STANDALONE_TESTS=()
mkdir -p "$TEST_ROOT/obj"
while IFS=$'\t' read -r kind col1 col2 col3; do
  case "$kind" in
    core)
      src="$COMPONENT_DIR/$col2"
      obj="$TEST_ROOT/obj/${col1}__$(basename "${col2%.cc}").o"
      CORE_SOURCES+=("$src")
      CORE_OBJS+=("$obj")
      MODULE_OBJ_PAIRS+=("${col1}:${obj}")
      ;;
    test) TEST_SOURCES+=("$COMPONENT_DIR/$col1") ;;
    standalone) STANDALONE_TESTS+=("${col1}|${col2}|${col3}") ;;
    vectors)
      run_python "$COMPONENT_DIR/$col1" "$COMPONENT_DIR/$col2" "$TEST_ROOT/$col3"
      ;;
  esac
done <<< "$manifest_entries"
vector_count="$(grep -c '^vectors.push_back' "$TEST_ROOT/policy_matcher_golden_vectors.inc" || true)"
if [[ "$vector_count" != 14 ]]; then
  printf 'FAIL: expected 14 shared policy matcher vectors\n' >&2
  exit 1
fi

for i in "${!CORE_SOURCES[@]}"; do
  "$CXX_BIN" \
    -std=c++20 \
    -Wall -Wextra -Werror -pedantic \
    ${COVERAGE_FLAGS[@]+"${COVERAGE_FLAGS[@]}"} \
    -I"$BROWSER_DIR/overlay" \
    -c "${CORE_SOURCES[$i]}" \
    -o "${CORE_OBJS[$i]}"
done

"$CXX_BIN" \
  -std=c++20 \
  -Wall -Wextra -Werror -pedantic \
  ${COVERAGE_FLAGS[@]+"${COVERAGE_FLAGS[@]}"} \
  -I"$TEST_ROOT" \
  -I"$BROWSER_DIR/overlay" \
  "${CORE_OBJS[@]}" "${TEST_SOURCES[@]}" \
  -o "$TEST_ROOT/aegis_access_native_test"

STANDALONE_BINS=()
for spec in "${STANDALONE_TESTS[@]}"; do
  IFS='|' read -r test_name test_source modules_csv <<< "$spec"
  link_objs=()
  IFS=',' read -r -a needed_modules <<< "$modules_csv"
  for mod in "${needed_modules[@]}"; do
    for pair in "${MODULE_OBJ_PAIRS[@]}"; do
      if [[ "${pair%%:*}" == "$mod" ]]; then
        link_objs+=("${pair#*:}")
      fi
    done
  done
  "$CXX_BIN" \
    -std=c++20 \
    -Wall -Wextra -Werror -pedantic \
    -UNDEBUG \
    -I"$BROWSER_DIR/overlay" \
    -c "$COMPONENT_DIR/$test_source" \
    -o "$TEST_ROOT/obj/${test_name}.o"
  "$CXX_BIN" \
    -std=c++20 \
    -Wall -Wextra -Werror -pedantic \
    ${COVERAGE_FLAGS[@]+"${COVERAGE_FLAGS[@]}"} \
    "$TEST_ROOT/obj/${test_name}.o" \
    ${link_objs[@]+"${link_objs[@]}"} \
    -o "$TEST_ROOT/$test_name"
  STANDALONE_BINS+=("$test_name")
done

if [[ -n "$COVERAGE_DIR" ]]; then
  LLVM_PROFILE_FILE="$COVERAGE_DIR/aegis-access-%p.profraw" \
    "$TEST_ROOT/aegis_access_native_test"
  for test_name in "${STANDALONE_BINS[@]}"; do
    LLVM_PROFILE_FILE="$COVERAGE_DIR/aegis-access-${test_name}-%p.profraw" \
      "$TEST_ROOT/$test_name"
  done

  if command -v xcrun >/dev/null 2>&1; then
    LLVM_PROFDATA="$(xcrun --find llvm-profdata)"
    LLVM_COV="$(xcrun --find llvm-cov)"
  else
    LLVM_PROFDATA="$(command -v llvm-profdata || true)"
    LLVM_COV="$(command -v llvm-cov || true)"
  fi
  if [[ -z "$LLVM_PROFDATA" || -z "$LLVM_COV" ]]; then
    printf 'FAIL: matching llvm-profdata and llvm-cov are required for native coverage\n' >&2
    exit 1
  fi
  CXX_MAJOR="$("$CXX_BIN" --version | head -n 1 | sed -E 's/.*version ([0-9]+).*/\1/')"
  PROFILE_MAJOR="$("$LLVM_PROFDATA" --version | head -n 1 | sed -E 's/.*version ([0-9]+).*/\1/')"
  COV_MAJOR="$("$LLVM_COV" --version | head -n 1 | sed -E 's/.*version ([0-9]+).*/\1/')"
  if [[ -z "$CXX_MAJOR" || "$CXX_MAJOR" != "$PROFILE_MAJOR" || "$CXX_MAJOR" != "$COV_MAJOR" ]]; then
    printf 'FAIL: clang/llvm coverage tool major versions do not match (%s/%s/%s)\n' \
      "$CXX_MAJOR" "$PROFILE_MAJOR" "$COV_MAJOR" >&2
    exit 1
  fi
  "$LLVM_PROFDATA" merge -sparse "$COVERAGE_DIR"/*.profraw \
    -o "$COVERAGE_DIR/aegis-access.profdata"
  "$LLVM_COV" export "$TEST_ROOT/aegis_access_native_test" \
    -instr-profile="$COVERAGE_DIR/aegis-access.profdata" \
    -format=lcov \
    > "$COVERAGE_DIR/lcov.unfiltered.info"
  AEGIS_ACCESS_COVERAGE_SOURCES="$(printf '%s\n' "${CORE_SOURCES[@]}")" \
    awk -v project_root="$PROJECT_ROOT/" '
    BEGIN {
      count = split(ENVIRON["AEGIS_ACCESS_COVERAGE_SOURCES"], paths, "\n")
      for (i = 1; i <= count; i++) production[paths[i]] = 1
    }
    /^SF:/ {
      source = substr($0, 4)
      keep = source in production
      if (keep) print "SF:" substr(source, length(project_root) + 1)
      next
    }
    keep { print }
    /^end_of_record$/ { keep = 0 }
  ' "$COVERAGE_DIR/lcov.unfiltered.info" > "$COVERAGE_DIR/lcov.info"
  if [[ "$(grep -c '^SF:' "$COVERAGE_DIR/lcov.info")" != "${#CORE_SOURCES[@]}" ]]; then
    printf 'FAIL: native LCOV must contain every standalone production unit\n' >&2
    exit 1
  fi
  rm "$COVERAGE_DIR/lcov.unfiltered.info"
  "$LLVM_COV" export "$TEST_ROOT/aegis_access_native_test" \
    -instr-profile="$COVERAGE_DIR/aegis-access.profdata" \
    -summary-only \
    --sources \
    "${CORE_SOURCES[@]}" \
    > "$COVERAGE_DIR/coverage-summary.json"
  "$LLVM_COV" report "$TEST_ROOT/aegis_access_native_test" \
    -instr-profile="$COVERAGE_DIR/aegis-access.profdata" \
    --sources \
    "${CORE_SOURCES[@]}" \
    > "$COVERAGE_DIR/coverage.txt"
else
  "$TEST_ROOT/aegis_access_native_test"
  for test_name in "${STANDALONE_BINS[@]}"; do
    "$TEST_ROOT/$test_name"
  done
fi

python3 "$BROWSER_DIR/access-cmake/generate_share_link_vectors.py" \
  "$PROJECT_ROOT/fixtures/access/share-links" "$TEST_ROOT/share_link_vectors.inc"

"$CXX_BIN" -std=c++20 -Wall -Wextra -Werror -pedantic \
  -I"$BROWSER_DIR/overlay" -I"$TEST_ROOT" \
  "$COMPONENT_DIR/access_test_node.cc" \
  "$COMPONENT_DIR/access_test_node_test.cc" \
  -o "$TEST_ROOT/access_test_node_test"
"$TEST_ROOT/access_test_node_test"

if [[ "$(uname -s)" == Darwin ]]; then
  ACCESS_DIR="$BROWSER_DIR/overlay/chrome/browser/aegis/access"
  "$CXX_BIN" -std=c++20 -Wall -Wextra -Werror -fobjc-arc \
    -I"$BROWSER_DIR/overlay" -I"$TEST_ROOT" \
    "$COMPONENT_DIR/access_test_node.cc" \
    "$ACCESS_DIR/access_test_node_qr_mac.mm" \
    "$ACCESS_DIR/access_test_node_qr_mac_test.mm" \
    -framework CoreGraphics -framework CoreImage -framework Foundation \
    -framework ImageIO -framework Vision \
    -o "$TEST_ROOT/access_test_node_qr_mac_test"
  "$TEST_ROOT/access_test_node_qr_mac_test"
fi
