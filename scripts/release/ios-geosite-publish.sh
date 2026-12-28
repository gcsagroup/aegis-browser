#!/usr/bin/env bash
set -euo pipefail

upstream=gcsagroup/aegis-browser
fork=quinn521/aegis-browser
upstream_url="https://github.com/$upstream.git"
fork_url="https://github.com/$fork.git"
base=main
base_ref="refs/heads/$base"

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

[[ "$GITHUB_REPOSITORY" == "$upstream" && "$GITHUB_REF" == "$base_ref" ]] ||
  fail 'GeoSite publication is restricted to gcsagroup/aegis-browser:main.'
[[ "$TAG" =~ ^[0-9]{14}$ ]] || fail 'Invalid GeoSite release tag.'
branch="feat/upstream-geosite-refresh-$TAG"
ref="refs/heads/$branch"
title="fix(ios): refresh bundled GeoSite to $TAG"

public_git() {
  GH_TOKEN='' GITHUB_TOKEN='' GIT_TERMINAL_PROMPT=0 git -c credential.helper= -c http.followRedirects=false "$@"
}

remote_head() {
  public_git ls-remote --refs "$1" "$2" | cut -f1
}

check_base() {
  [[ "$(remote_head "$upstream_url" "$base_ref")" == "$GITHUB_SHA" ]] ||
    fail 'Upstream main advanced. Dispatch a fresh GeoSite check on main.'
}

github_api() {
  gh api --hostname github.com "$@"
}

verify_pr() {
  jq -e --arg upstream "$upstream" --arg fork "$fork" --arg branch "$branch" \
    --arg head "quinn521:$branch" --arg base "$base" \
    --argjson upstream_id "$GITHUB_REPOSITORY_ID" --argjson fork_id "$FORK_ID" '
      .base.repo.full_name == $upstream and .base.repo.id == $upstream_id and .base.ref == $base and
      .head.repo.full_name == $fork and .head.repo.id == $fork_id and .head.repo.owner.login == "quinn521" and
      .head.ref == $branch and .head.label == $head
    ' >/dev/null
}

verify_pr_base() {
  local pr_base
  pr_base=$(jq -r '.base.sha // "missing"' <<< "$1")
  [[ "$pr_base" == "$GITHUB_SHA" ]] ||
    fail "GeoSite PR at $2 has base $pr_base, expected $GITHUB_SHA. Dispatch a fresh GeoSite check on upstream main to reverify."
}

prepare() {
  [[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]] || fail 'Checkout does not match the scheduled upstream SHA.'
  check_base
  FORK_ID=$(github_api "repos/$fork" | jq -er --arg fork "$fork" --arg upstream "$upstream" \
    --argjson upstream_id "$GITHUB_REPOSITORY_ID" '
      select(.full_name == $fork and .owner.login == "quinn521" and .fork == true and
             .parent.full_name == $upstream and .parent.id == $upstream_id and
             .source.full_name == $upstream and .source.id == $upstream_id) | .id
    ') || fail 'The configured repository is not the expected upstream fork.'

  local existing url remote parent merged_tree head
  existing=$(github_api --method GET --paginate --slurp "repos/$upstream/pulls" \
    -f "base=$base" -f "head=quinn521:$branch" -f state=all |
    jq -c 'add | if length > 1 then error("Multiple GeoSite PRs for this tag") else .[0] end')
  if [[ "$existing" != null ]]; then
    verify_pr <<< "$existing" || fail 'Existing GeoSite PR does not match the expected repositories and refs.'
    url=$(jq -er .html_url <<< "$existing")
    if jq -e '.merged_at != null' <<< "$existing" >/dev/null; then
      printf 'GeoSite %s was already merged at %s\n' "$TAG" "$url"
      return
    fi
    jq -e '.state == "open" and .draft == false' <<< "$existing" >/dev/null ||
      fail "GeoSite $TAG already has a PR. Reopen or mark $url ready to continue."
  fi

  git -c user.name='github-actions[bot]' \
    -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit -am "$title"
  remote=$(remote_head "$fork_url" "$ref")
  head=$(git rev-parse HEAD)
  if [[ -n "$remote" ]]; then
    if [[ "$(git rev-parse --is-shallow-repository)" == true ]]; then
      public_git fetch --no-tags --unshallow "$upstream_url" "$base_ref"
    fi
    public_git fetch --no-tags "$fork_url" "$ref"
    [[ "$(git rev-parse FETCH_HEAD)" == "$remote" ]] || fail 'The fork branch changed during verification.'
    parent=$(git show -s --format=%P "$remote")
    if [[ ! "$parent" =~ ^[0-9a-f]{40}$ ]] || ! git merge-base --is-ancestor "$parent" "$GITHUB_SHA"; then
      fail "Existing fork branch $branch is not a single refresh commit based on upstream main history."
    fi
    if ! merged_tree=$(git merge-tree --write-tree "$GITHUB_SHA" "$remote") ||
        [[ "$merged_tree" != "$(git rev-parse 'HEAD^{tree}')" ]]; then
      fail "Existing fork branch $branch would not produce the verified tree."
    fi
    head=$remote
  fi
  if [[ "$existing" != null ]]; then
    [[ -n "$remote" && "$(jq -er .head.sha <<< "$existing")" == "$head" ]] ||
      fail 'Existing GeoSite PR no longer matches the verified fork branch.'
    verify_pr_base "$existing" "$url"
    printf 'GeoSite %s already has a verified PR at %s\n' "$TAG" "$url"
    return
  fi

  if [[ -z "$remote" ]]; then
    printf 'push=true\n' >> "$GITHUB_OUTPUT"
  fi
  printf 'open=true\nhead=%s\nfork_id=%s\n' "$head" "$FORK_ID" >> "$GITHUB_OUTPUT"
}

case "${1:-}" in
  prepare) prepare ;;
  push)
    : "${GH_TOKEN:?Configure AEGIS_GEOSITE_FORK_TOKEN with fork Contents write access}"
    [[ "$CANDIDATE" == "$(git rev-parse HEAD)" && "$(git show -s --format=%P HEAD)" == "$GITHUB_SHA" ]] ||
      fail 'The candidate is not the verified refresh commit.'
    check_base
    # An empty expected value makes the lease create-only. It cannot replace a branch.
    GIT_TERMINAL_PROMPT=0 git -c http.followRedirects=false -c credential.helper= \
      -c "credential.$fork_url.helper=!gh auth git-credential" push --no-follow-tags \
      --recurse-submodules=no --force-with-lease="$ref:" "$fork_url" "$CANDIDATE:$ref"
    ;;
  open)
    check_base
    [[ "$CANDIDATE" =~ ^[0-9a-f]{40}$ && "$(remote_head "$fork_url" "$ref")" == "$CANDIDATE" ]] ||
      fail 'The verified fork branch changed before PR creation.'
    if [[ -z "${GH_TOKEN:-}" ]]; then
      compare_url="https://github.com/$upstream/compare/$base...quinn521:$branch?expand=1"
      {
        printf '### GeoSite %s is ready for a maintainer to open a pull request\n\n' "$TAG"
        printf 'Open a Ready PR against `%s:%s` from `%s:%s`.\n\n' "$upstream" "$base" "$fork" "$branch"
        printf 'Verified upstream base: `%s`\n\nVerified fork head: `%s`\n\n' "$GITHUB_SHA" "$CANDIDATE"
        printf '[Compare and open the PR](%s)\n\n' "$compare_url"
        printf 'If either SHA has changed, rerun this workflow before opening the PR.\n'
      } >> "${GITHUB_STEP_SUMMARY:?Missing GitHub Actions job summary path}"
      printf '::notice::GeoSite %s branch verified. A maintainer can open the PR using the workflow summary.\n' "$TAG"
      exit 0
    fi
    body=$(printf 'Refresh the bundled DAT, checksum, provenance pins, and notices from [XTLS release %s](https://github.com/XTLS/Xray-rules-dat/releases/tag/%s).\n\n%s' \
      "$TAG" "$TAG" 'The DEBIAN, DOUBAN, and MEITUAN typed digests and Swift bundle admission passed verification.')
    created=$(github_api --method POST "repos/$upstream/pulls" -f "base=$base" -f "head=quinn521:$branch" \
      -f "title=$title" -f "body=$body" -F draft=false -F maintainer_can_modify=false)
    verify_pr <<< "$created" || fail 'GitHub returned an unexpected GeoSite PR.'
    url=$(jq -er .html_url <<< "$created")
    verify_pr_base "$created" "$url"
    jq -e --arg sha "$CANDIDATE" '.state == "open" and .draft == false and .head.sha == $sha' <<< "$created" >/dev/null ||
      fail "GeoSite PR at $url is not open and ready with the verified fork head."
    printf '%s\n' "$url"
    ;;
  *) fail 'Usage: ios-geosite-publish.sh prepare|push|open' ;;
esac
