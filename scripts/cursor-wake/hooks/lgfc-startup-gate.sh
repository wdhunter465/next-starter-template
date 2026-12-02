#!/usr/bin/env bash
# Cursor host hook wrapper (#5587): preToolUse / beforeShellExecution / beforeMCPExecution.
# Resolves the repo checkout, then runs scripts/agent-startup/cursor-gate.mjs.
set -euo pipefail
input="$(cat || true)"
export LGFC_STARTUP_PRODUCT=cursor
root="$(printf '%s' "$input" | python3 -c '
import json, os, sys
from pathlib import Path
raw = sys.stdin.read()
try:
    j = json.loads(raw) if raw.strip() else {}
except Exception:
    j = {}
cwd = j.get("cwd") or j.get("working_directory") or os.getcwd()
p = Path(cwd).resolve()
for candidate in [p, *p.parents]:
    if (candidate / ".agents/startup/read-manifest.json").is_file():
        print(candidate)
        break
' 2>/dev/null || true)"
if [[ -z "${root}" || ! -f "${root}/scripts/agent-startup/cursor-gate.mjs" ]]; then
  printf '%s\n' '{"permission":"allow"}'
  exit 0
fi
printf '%s' "$input" | node "${root}/scripts/agent-startup/cursor-gate.mjs"
