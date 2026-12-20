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

# Session takeover and Model Auto self-test (#6223). Runs the repository
# ctl against fake loop and watchdog processes in a private state dir, so
# the live loop, watchdog and runner are never matched.
CTL="${SRC}/lgfc-wake-ctl.sh"
T="$(mktemp -d "${TMPDIR:-/tmp}/lgfc-verify-takeover.XXXXXX")"
TAG="$$-${RANDOM}"
mkdir -p "${T}/src"
FAKE_LOOP="${T}/src/lgfc-verify-loop-${TAG}.sh"
FAKE_WD="${T}/src/lgfc-verify-watchdog-${TAG}.sh"
printf '#!/usr/bin/env bash\necho $$ >"%s/lgfc-always-on-loop.pid"\nwhile :; do sleep 1; done\n' "$T" >"$FAKE_LOOP"
printf '#!/usr/bin/env bash\nwhile :; do sleep 1; done\n' >"$FAKE_WD"
ISO=(env -u GITHUB_ACTIONS -u LGFC_WAKE_DISPATCH -u LGFC_CURSOR_MODEL
  "LGFC_WAKE_STATE_DIR=${T}" LGFC_WAKE_ISOLATED=1 "LGFC_WAKE_HALT_FILE=${T}/halt"
  "LGFC_WAKE_LOOP_SRC=${FAKE_LOOP}" "LGFC_WAKE_WATCHDOG_SRC=${FAKE_WD}"
  "LGFC_WAKE_CTL_LOG=${T}/ctl.log" LGFC_WAKE_SKIP_DOCTOR=1
  "LGFC_CURSOR_CLI_CONFIG=${T}/no-cli-config.json" "LGFC_WAKE_REPO_ROOT_CACHE=${T}/root")

count() { pgrep -f "$1" 2>/dev/null | wc -l | tr -d ' '; }
loops() { count "lgfc-verify-loop-${TAG}\\.sh"; }
watchdogs() { count "lgfc-verify-watchdog-${TAG}\\.sh"; }
live() { awk -F= '/^session_id=/{print $2; exit}' "${T}/lgfc-wake-live-session" 2>/dev/null || true; }
cleanup() {
  pkill -f "lgfc-verify-(loop|watchdog)-${TAG}\\.sh" 2>/dev/null || true
  rm -rf "$T"
}
trap cleanup EXIT
selftest() {
  local name="$1" ok="$2" detail="$3"
  if [[ "$ok" == "1" ]]; then
    echo "pass ${name}"
  else
    echo "fail ${name} ${detail}"
    fail=1
  fi
}
seed_prior() {
  "${ISO[@]}" bash "$FAKE_LOOP" >/dev/null 2>&1 &
  "${ISO[@]}" bash "$FAKE_LOOP" >/dev/null 2>&1 &
  "${ISO[@]}" bash "$FAKE_WD" >/dev/null 2>&1 &
  printf 'session_id=prior\n' >"${T}/lgfc-wake-live-session"
  sleep 0.5
}

# Takeover: prior loops and watchdog stop, exactly one watchdog starts,
# this session is bound, then start-loop runs exactly one loop.
seed_prior
out="$("${ISO[@]}" bash "$CTL" startup --session verify-new --model auto 2>&1 || true)"
ok=0
if [[ "$out" == *LGFC_TAKEOVER* && "$(loops)" == "0" && "$(watchdogs)" == "1" && "$(live)" == "verify-new" ]]; then ok=1; fi
selftest takeover-startup "$ok" "loops=$(loops) watchdogs=$(watchdogs) live=$(live)"
"${ISO[@]}" bash "$CTL" start-loop --session verify-new >/dev/null 2>&1 &
sleep 0.8
second=0
"${ISO[@]}" bash "$CTL" start-loop --session verify-new >/dev/null 2>&1 || second=$?
ok=0
if [[ "$(loops)" == "1" && "$second" == "1" ]]; then ok=1; fi
selftest takeover-one-loop "$ok" "loops=$(loops) second_exit=${second}"
pkill -f "lgfc-verify-(loop|watchdog)-${TAG}\\.sh" 2>/dev/null || true
sleep 0.5

# Model not Auto: blocked loudly, nothing stopped, nothing started.
seed_prior
rc=0
out="$("${ISO[@]}" bash "$CTL" startup --session verify-other --model gpt-5 2>&1)" || rc=$?
ok=0
if [[ "$rc" == "3" && "$out" == *LGFC_MODEL_BLOCKED* && "$(loops)" == "2" && "$(watchdogs)" == "1" && "$(live)" == "prior" ]]; then ok=1; fi
selftest model-auto-blocks "$ok" "exit=${rc} loops=$(loops) watchdogs=$(watchdogs) live=$(live)"
rc=0
"${ISO[@]}" bash "$CTL" model-check --model default >/dev/null 2>&1 || rc=$?
selftest model-auto-default "$([[ "$rc" == "0" ]] && echo 1 || echo 0)" "exit=${rc}"

# A dispatch-launched headless session only reports; the live chat keeps its loop.
"${ISO[@]}" GITHUB_ACTIONS=true bash "$CTL" startup --session verify-dispatch --model auto >/dev/null 2>&1 || true
ok=0
if [[ "$(loops)" == "2" && "$(watchdogs)" == "1" && "$(live)" == "prior" ]]; then ok=1; fi
selftest dispatch-report-only "$ok" "loops=$(loops) watchdogs=$(watchdogs) live=$(live)"

exit "$fail"
