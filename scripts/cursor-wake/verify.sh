#!/usr/bin/env bash
# Compare installed Cursor wake files with the repository copies.
# Prints match or drift per file. Exit 0 only when every file matches
# and no unexpected LGFC-shaped host files are present (#5427).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SRC="${ROOT}/scripts/cursor-wake"
DEST="${LGFC_CURSOR_HOME:-${HOME}/.cursor}"
MANIFEST="${SRC}/host-manifest.txt"
fail=0

declare -A EXPECTED=()

check() {
  local repo="$1"
  local dest="$2"
  local label="$3"
  local repo_hash dest_hash
  if [[ ! -f "$dest" ]]; then
    echo "drift ${label} missing"
    fail=1
    return
  fi
  repo_hash="$(sha256sum "$repo" | awk '{print $1}')"
  dest_hash="$(sha256sum "$dest" | awk '{print $1}')"
  if [[ "$repo_hash" == "$dest_hash" ]]; then
    echo "match ${label}"
  else
    echo "drift ${label}"
    fail=1
  fi
}

while read -r mode repo_rel dest_rel; do
  [[ -z "${mode:-}" || "${mode}" == \#* ]] && continue
  EXPECTED["${dest_rel}"]=1
  check "${SRC}/${repo_rel}" "${DEST}/${dest_rel}" "${dest_rel}"
done <"${MANIFEST}"

# Unexpected LGFC-shaped host files (second rulebook / install bloat).
if [[ -f "${DEST}/AGENTS.md" ]]; then
  echo "unexpected AGENTS.md"
  fail=1
fi
if [[ -d "${DEST}/rules" ]]; then
  echo "unexpected rules/"
  fail=1
fi
if [[ -d "${DEST}/skills" ]]; then
  while IFS= read -r -d '' skilldir; do
    echo "unexpected skills/$(basename "$skilldir")/"
    fail=1
  done < <(find "${DEST}/skills" -mindepth 1 -maxdepth 1 -type d -name 'lgfc-*' -print0 2>/dev/null || true)
fi

# Any lgfc-* file under DEST not listed in the manifest.
# Skip known runtime state files that are not install targets.
while IFS= read -r -d '' f; do
  rel="${f#"${DEST}"/}"
  case "$rel" in
    lgfc-wake-poll-inbox.json|lgfc-wake-live-session|lgfc-wake-halt|lgfc-wake-ctl.log|lgfc-wake-watchdog.log|lgfc-always-on-loop.pid|lgfc-wake-status.json)
      continue
      ;;
  esac
  if [[ -z "${EXPECTED[$rel]+x}" ]]; then
    echo "unexpected ${rel}"
    fail=1
  fi
done < <(find "${DEST}" -type f -name 'lgfc-*' -print0 2>/dev/null || true)

# Isolated takeover checks (#6223). These must not touch the live host loop.
verify_takeover() {
  local tmp home state ctl out pid_before
  tmp="$(mktemp -d)"
  home="$tmp/home"
  state="$tmp/state"
  mkdir -p "$home/.cursor" "$state"
  install -m 0755 "${SRC}/lgfc-wake-ctl.sh" "$home/.cursor/lgfc-wake-ctl.sh"
  cat >"$home/.cursor/lgfc-always-on-loop.sh" <<'EOF'
#!/usr/bin/env bash
# lgfc-always-on-loop.sh
sleep 30
EOF
  cat >"$home/.cursor/lgfc-wake-watchdog.sh" <<'EOF'
#!/usr/bin/env bash
# lgfc-wake-watchdog.sh
sleep 30
EOF
  chmod +x "$home/.cursor/lgfc-always-on-loop.sh" "$home/.cursor/lgfc-wake-watchdog.sh"
  cat >"$home/.cursor/cli-config.json" <<'EOF'
{"model":{"modelId":"default","displayModelId":"composer-2"}}
EOF
  ctl="$home/.cursor/lgfc-wake-ctl.sh"
  if HOME="$home" LGFC_WAKE_STATE_DIR="$state" LGFC_CURSOR_CLI_CONFIG="$home/.cursor/cli-config.json" \
    bash "$ctl" startup --session verify-non-auto >"$tmp/non-auto.out" 2>"$tmp/non-auto.err"; then
    echo "drift takeover non-auto model was accepted"
    fail=1
  else
    if grep -q "MODEL CHECK FAILED" "$tmp/non-auto.err"; then
      echo "match takeover non-auto blocks start"
    else
      echo "drift takeover non-auto missing loud failure"
      fail=1
    fi
  fi
  cat >"$home/.cursor/cli-config.json" <<'EOF'
{"model":{"modelId":"default","displayModelId":"auto"}}
EOF
  # Prior fake loop and watchdog, named so the control script recognizes them.
  bash "$home/.cursor/lgfc-always-on-loop.sh" >/dev/null 2>&1 &
  pid_before=$!
  echo "$pid_before" >"$state/lgfc-always-on-loop.pid"
  bash "$home/.cursor/lgfc-wake-watchdog.sh" >/dev/null 2>&1 &
  echo $! >"$state/lgfc-wake-watchdog.pid"
  printf 'session_id=prior-session\n' >"$state/lgfc-wake-live-session"
  out="$(HOME="$home" LGFC_WAKE_STATE_DIR="$state" LGFC_CURSOR_CLI_CONFIG="$home/.cursor/cli-config.json" \
    bash "$ctl" startup --session verify-auto)"
  if kill -0 "$pid_before" 2>/dev/null; then
    echo "drift takeover prior loop still running"
    fail=1
    kill "$pid_before" 2>/dev/null || true
  else
    echo "match takeover stops prior loop"
  fi
  if [[ "$out" == *"started loop pid="* && "$out" == *"Takeover complete"* ]]; then
    echo "match takeover starts exactly one loop"
  else
    echo "drift takeover did not start one loop"
    fail=1
  fi
  # Stop isolated leftovers.
  HOME="$home" LGFC_WAKE_STATE_DIR="$state" bash "$ctl" stop >/dev/null || true
  if [[ -f "$state/lgfc-wake-watchdog.pid" ]]; then
    kill "$(cat "$state/lgfc-wake-watchdog.pid")" 2>/dev/null || true
  fi
  rm -rf "$tmp"
}

verify_takeover

exit "$fail"
