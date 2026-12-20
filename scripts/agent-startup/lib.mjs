// Startup read gate (#5583 / #5587): shared logic for Claude Code and Cursor hooks.
//
// record-read.mjs (PostToolUse on Read) records which line ranges of each
// manifest file the session has read. gate.mjs / cursor-gate.mjs (PreToolUse)
// deny repository and GitHub changes until the product's primary group is read
// in full (and the PR group before a pull request is opened). Claude Code uses
// group `startup`; Cursor Local uses group `cursor` (#5587). This is a
// guardrail, not a sandbox: it proves a file was opened in full, not that it
// was understood.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const MANIFEST_PATH = '.agents/startup/read-manifest.json';
export const DEFAULT_READ_LIMIT = 2000;

export function findRoot(start) {
  const env = process.env.CLAUDE_PROJECT_DIR;
  if (env && existsSync(join(env, MANIFEST_PATH))) return env;
  let dir = resolve(start || process.cwd());
  for (;;) {
    if (existsSync(join(dir, MANIFEST_PATH))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadManifest(root) {
  return JSON.parse(readFileSync(join(root, MANIFEST_PATH), 'utf8'));
}

export function gateMode() {
  const v = String(process.env.LGFC_STARTUP_GATE || 'enforce').toLowerCase();
  return v === 'off' || v === 'warn' ? v : 'enforce';
}

export function ledgerDir() {
  return process.env.LGFC_STARTUP_LEDGER_DIR || join(tmpdir(), 'lgfc-startup-ledger');
}

const safeId = (id) => String(id || 'unknown').replace(/[^A-Za-z0-9_.-]/g, '_');

export function ledgerPath(sessionId) {
  return join(ledgerDir(), `${safeId(sessionId)}.json`);
}

export function readLedger(sessionId, root) {
  try {
    const data = JSON.parse(readFileSync(ledgerPath(sessionId), 'utf8'));
    if (data && data.root === root && data.files) return data;
  } catch {
    // no ledger yet
  }
  return { sessionId, root, files: {} };
}

export function writeLedger(ledger) {
  mkdirSync(ledgerDir(), { recursive: true });
  writeFileSync(ledgerPath(ledger.sessionId), JSON.stringify({ ...ledger, updatedAt: new Date().toISOString() }));
}

export function latestLedger(root) {
  try {
    const entries = readdirSync(ledgerDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ f, t: statSync(join(ledgerDir(), f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of entries) {
      const data = JSON.parse(readFileSync(join(ledgerDir(), f), 'utf8'));
      if (data && data.root === root) return data;
    }
  } catch {
    // none
  }
  return null;
}

export function relInRoot(root, filePath) {
  if (!filePath) return null;
  const abs = isAbsolute(filePath) ? resolve(filePath) : resolve(root, filePath);
  const rel = relative(root, abs);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

export function lineCount(root, rel) {
  const text = readFileSync(join(root, rel), 'utf8');
  if (text.length === 0) return 0;
  const n = text.split('\n').length;
  return text.endsWith('\n') ? n - 1 : n;
}

// A Read call covers lines offset .. offset+limit-1 (offset 1-based, default 1; limit default 2000).
export function rangeOfRead(input) {
  const offset = Number.isFinite(Number(input?.offset)) && Number(input.offset) > 0 ? Number(input.offset) : 1;
  const limit = Number.isFinite(Number(input?.limit)) && Number(input.limit) > 0 ? Number(input.limit) : DEFAULT_READ_LIMIT;
  return [offset, offset + limit - 1];
}

export function addRange(ledger, rel, range) {
  const list = ledger.files[rel] || [];
  list.push(range);
  ledger.files[rel] = list;
  return ledger;
}

export function covers(ranges, total) {
  if (total === 0) return (ranges || []).length > 0;
  const sorted = [...(ranges || [])].sort((a, b) => a[0] - b[0]);
  let next = 1;
  for (const [s, e] of sorted) {
    if (s > next) return false;
    if (e >= next) next = e + 1;
    if (next > total) return true;
  }
  return next > total;
}

export function isReadInFull(root, ledger, rel) {
  try {
    return covers(ledger.files[rel], lineCount(root, rel));
  } catch {
    return false;
  }
}

export function missingFiles(root, manifest, ledger, group) {
  return (manifest.groups[group] || []).filter((rel) => !isReadInFull(root, ledger, rel));
}

export function receiptHash(root, files) {
  const h = createHash('sha256');
  for (const rel of [...files].sort()) {
    h.update(rel);
    h.update(createHash('sha256').update(readFileSync(join(root, rel))).digest('hex'));
  }
  return h.digest('hex').slice(0, 8);
}

export function receipt(root, manifest, ledger, group = 'startup') {
  const files = manifest.groups[group] || [];
  const done = files.filter((rel) => isReadInFull(root, ledger, rel));
  const hash = done.length === files.length ? ` [${receiptHash(root, done)}]` : '';
  return `STARTUP READ RECEIPT (${group}): ${done.length}/${files.length} read in full${hash}`;
}

// ---------- classification of tool calls ----------

const GIT_READONLY = new Set([
  'status', 'log', 'diff', 'show', 'blame', 'rev-parse', 'rev-list', 'ls-files', 'ls-remote', 'ls-tree', 'fetch',
  'describe', 'shortlog', 'grep', 'cat-file', 'for-each-ref', 'name-rev', 'merge-base', 'reflog', 'help', 'version',
  'check-ignore', 'diff-tree', 'show-ref', 'whatchanged', 'count-objects', 'verify-commit',
]);
const GH_MUTATING_VERBS = new Set([
  'create', 'edit', 'close', 'comment', 'merge', 'delete', 'reopen', 'review', 'ready', 'lock', 'unlock', 'rerun',
  'run', 'enable', 'disable', 'set', 'remove', 'rename', 'transfer', 'fork', 'sync', 'archive', 'cancel', 'upload',
  'develop', 'pin', 'unpin', 'add',
]);
const FILE_WRITERS = new Set(['rm', 'mv', 'cp', 'mkdir', 'touch', 'tee', 'truncate', 'chmod', 'chown', 'ln', 'patch', 'install', 'rmdir', 'unlink']);
const MCP_WRITE = /^(add_|create_|update_|delete_|merge_|push_|fork_|assign_|dismiss_|submit_|close_|lock_|unlock_|set_|archive_|transfer_)|(_write|_review_write|request_copilot_review|run_secret_scanning)$/;

function stripQuotes(cmd) {
  return cmd.replace(/'[^']*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

function tokens(segment) {
  return segment.trim().split(/\s+/).filter(Boolean);
}

function insideRoot(root, cwd, p) {
  const clean = p.replace(/^['"]|['"]$/g, '');
  if (!clean || clean === '/dev/null' || clean.startsWith('&') || clean.startsWith('$(') || clean.startsWith('-')) return false;
  const abs = isAbsolute(clean) ? resolve(clean) : resolve(cwd || root, clean);
  const rel = relative(root, abs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function classifySegment(segment, root, cwd) {
  const t = tokens(segment);
  if (t.length === 0) return null;
  let i = 0;
  while (i < t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[i])) i += 1; // env assignments
  const cmd = t[i];
  const args = t.slice(i + 1);

  if (cmd === 'git') {
    let j = 0;
    while (j < args.length && args[j].startsWith('-')) {
      if (args[j] === '-C' || args[j] === '-c') j += 1;
      j += 1;
    }
    const sub = args[j];
    const rest = args.slice(j + 1);
    if (!sub) return null;
    if (GIT_READONLY.has(sub)) return null;
    if (sub === 'branch') return rest.length === 0 || /^(-a|-r|-v|-vv|--list|--show-current|--contains|--merged|--no-merged|--sort)/.test(rest[0]) ? null : { kind: 'repo', reason: `git ${sub}` };
    if (sub === 'tag') return rest.length === 0 || /^(-l|--list|-n)/.test(rest[0]) ? null : { kind: 'repo', reason: `git ${sub}` };
    if (sub === 'stash') return rest[0] === 'list' || rest[0] === 'show' ? null : { kind: 'repo', reason: 'git stash' };
    if (sub === 'remote') return rest.length === 0 || rest[0] === '-v' || rest[0] === 'show' || rest[0] === 'get-url' ? null : { kind: 'repo', reason: 'git remote' };
    if (sub === 'config') return rest.some((r) => /^--(get|list|get-all)$/.test(r) || r === '-l') ? null : { kind: 'repo', reason: 'git config' };
    if (sub === 'worktree') return rest[0] === 'list' ? null : { kind: 'repo', reason: 'git worktree' };
    return { kind: 'repo', reason: `git ${sub}` };
  }

  if (cmd === 'gh') {
    const sub = args[0];
    if (sub === 'api') {
      const rest = args.slice(1);
      let method = null;
      let hasFields = false;
      let endpoint = '';
      for (let k = 0; k < rest.length; k += 1) {
        const a = rest[k];
        if (a === '-X' || a === '--method') { method = String(rest[k + 1] || '').toUpperCase(); k += 1; }
        else if (/^--method=/.test(a)) method = a.split('=')[1].toUpperCase();
        else if (/^(-f|-F|--field|--raw-field|--input)$/.test(a)) { hasFields = true; k += 1; }
        else if (!a.startsWith('-') && !endpoint) endpoint = a;
        else if (/^(--jq|-q|--template|-t|--cache|-H|--header|--hostname|--paginate)$/.test(a) && a !== '--paginate') k += 1;
      }
      const writes = method ? method !== 'GET' && method !== 'HEAD' : hasFields;
      if (!writes) return null;
      const isPr = /(^|\/)repos\/[^/]+\/[^/]+\/pulls\/?$/.test(endpoint.replace(/\?.*$/, '')) && (method || 'POST') === 'POST';
      return { kind: isPr ? 'pr' : 'github', reason: `gh api ${method || 'POST'} ${endpoint}` };
    }
    const verb = args[1];
    if (sub === 'pr' && verb === 'create') return { kind: 'pr', reason: 'gh pr create' };
    if (verb && GH_MUTATING_VERBS.has(verb)) return { kind: 'github', reason: `gh ${sub} ${verb}` };
    return null;
  }

  if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn') {
    return /^(install|i|ci|uninstall|remove|add|update|up)$/.test(args[0] || '') ? { kind: 'repo', reason: `${cmd} ${args[0]}` } : null;
  }

  if (cmd === 'sed' && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a === '--in-place')) {
    const targets = args.filter((a) => !a.startsWith('-'));
    return targets.slice(1).some((p) => insideRoot(root, cwd, p)) ? { kind: 'repo', reason: 'sed -i' } : null;
  }
  if (cmd === 'perl' && args.some((a) => /^-[a-zA-Z]*i/.test(a))) {
    const targets = args.filter((a) => !a.startsWith('-'));
    return targets.slice(1).some((p) => insideRoot(root, cwd, p)) ? { kind: 'repo', reason: 'perl -i' } : null;
  }
  if (FILE_WRITERS.has(cmd)) {
    const targets = args.filter((a) => !a.startsWith('-'));
    // cp, install and ln only write their destination (the last argument); the others change every path they name.
    const written = cmd === 'cp' || cmd === 'install' || cmd === 'ln' ? targets.slice(-1) : targets;
    return written.some((p) => insideRoot(root, cwd, p)) ? { kind: 'repo', reason: cmd } : null;
  }
  return null;
}

export function classifyBash(command, root, cwd) {
  const clean = stripQuotes(String(command || ''));
  for (const m of clean.matchAll(/(?:^|[^<>&0-9])(>>?|>\|)\s*([^\s&|;<>]+)/g)) {
    if (insideRoot(root, cwd, m[2])) return { kind: 'repo', reason: `redirect to ${m[2]}` };
  }
  const original = String(command || '');
  let best = null;
  // Split the original on control operators outside quotes by using the stripped version for positions.
  const parts = [];
  let last = 0;
  for (const m of clean.matchAll(/&&|\|\||;|\||\n/g)) {
    parts.push(original.slice(last, m.index));
    last = m.index + m[0].length;
  }
  parts.push(original.slice(last));
  for (const part of parts) {
    const c = classifySegment(part, root, cwd);
    if (c && (!best || c.kind === 'pr')) best = c;
  }
  return best;
}

export function isCursorProduct(product = process.env.LGFC_STARTUP_PRODUCT) {
  const value = String(product || '').toLowerCase();
  return value === 'cursor' || value === 'cursor-cloud' || value === 'cloud';
}

export function primaryGroup(product = process.env.LGFC_STARTUP_PRODUCT) {
  return isCursorProduct(product) ? 'cursor' : 'startup';
}

export function issueRefFor(product = process.env.LGFC_STARTUP_PRODUCT) {
  return isCursorProduct(product) ? '#5587' : '#5583';
}

/** Cloud Cursor uses the same `cursor` read group as Local (#6225). */
export function cursorReadGroup() {
  return 'cursor';
}

export function toolPath(input) {
  return input?.file_path || input?.path || input?.notebook_path || input?.target_notebook || null;
}

export function classifyTool(toolName, input, root, cwd) {
  const name = String(toolName || '');
  if (
    name === 'Edit' || name === 'Write' || name === 'MultiEdit' || name === 'NotebookEdit'
    || name === 'StrReplace' || name === 'Delete' || name === 'EditNotebook'
  ) {
    const p = toolPath(input);
    return p && relInRoot(root, p) ? { kind: 'repo', reason: `${name} ${relInRoot(root, p)}` } : null;
  }
  if (name === 'Bash' || name === 'Shell') return classifyBash(input?.command, root, cwd);
  const m = /^mcp__((?:(?!__).)+)__(.+)$/.exec(name);
  if (m && /github/i.test(m[1])) {
    const mcpName = m[2];
    if (mcpName === 'create_pull_request') return { kind: 'pr', reason: mcpName };
    if (MCP_WRITE.test(mcpName)) return { kind: 'github', reason: mcpName };
  }
  // Cursor MCP tools arrive as MCP:<tool_name> (docs/hooks).
  if (/^MCP:/i.test(name)) {
    const mcpName = name.slice(4);
    if (/create_pull_request|pull_request.*create|create.*pull/i.test(mcpName)) return { kind: 'pr', reason: mcpName };
    if (MCP_WRITE.test(mcpName) || /^(create_|add_|update_|delete_|merge_|close_|submit_)/i.test(mcpName)) {
      return { kind: 'github', reason: mcpName };
    }
  }
  return null;
}

export function decide({
  root, manifest, ledger, toolName, input, cwd, mode = 'enforce',
  product = process.env.LGFC_STARTUP_PRODUCT,
}) {
  if (mode === 'off') return { allow: true };
  const c = classifyTool(toolName, input, root, cwd);
  if (!c) return { allow: true };
  const primary = primaryGroup(product);
  const groups = c.kind === 'pr' ? [primary, 'pr'] : [primary];
  const lines = [];
  for (const g of groups) {
    const miss = missingFiles(root, manifest, ledger, g);
    if (miss.length) lines.push(`${g}: ${miss.join(', ')}`);
  }
  if (lines.length === 0) return { allow: true };
  const message =
    `STARTUP READ GATE: ${c.reason} changes the repository or GitHub, and the required files have not all been read in full this session. ` +
    `Read each missing file with the Read tool, start to end (no offset or limit that stops early), then retry. Missing: ${lines.join('; ')}. ` +
    `Reading, searching and writing outside the checkout are not blocked. (${issueRefFor(product)})`;
  return mode === 'warn' ? { allow: true, warn: message } : { allow: false, message };
}

// ---------- takeover receipt (#6236, warning only) ----------
//
// Claude Code records one takeover per session (takeover.mjs). Until it exists the
// hooks only WARN; nothing here ever blocks a tool call (Product Authority, 2026-12-20,
// #6236: warning first). Records use the `.takeover` extension so latestLedger() never
// mistakes them for read ledgers.

export const SERVICES_MANIFEST_PATH = '.agents/startup/services-manifest.json';
export const TAKEOVER_WARN_LIMIT = 3;

export function takeoverMode() {
  return String(process.env.LGFC_TAKEOVER_GATE || 'warn').toLowerCase() === 'off' ? 'off' : 'warn';
}

export function loadServicesManifest(root) {
  return JSON.parse(readFileSync(join(root, SERVICES_MANIFEST_PATH), 'utf8'));
}

export function takeoverPath(sessionId, kind = 'takeover') {
  return join(ledgerDir(), `${safeId(sessionId)}.${kind}`);
}

export function readTakeover(sessionId) {
  try {
    return JSON.parse(readFileSync(takeoverPath(sessionId), 'utf8'));
  } catch {
    return null;
  }
}

export function writeTakeover(sessionId, record) {
  mkdirSync(ledgerDir(), { recursive: true });
  writeFileSync(takeoverPath(sessionId), JSON.stringify({ ...record, recordedAt: new Date().toISOString() }));
}

const splitList = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// Compare the services a session says it started with the manifest. Returns warnings only.
export function validateTakeover(servicesManifest, startedRaw) {
  const ids = servicesManifest.services.map((s) => s.id);
  const started = Array.isArray(startedRaw) ? startedRaw : splitList(startedRaw);
  const warnings = [];
  const seen = new Set();
  for (const id of started) {
    if (!ids.includes(id)) warnings.push(`unknown service "${id}" (not in the services manifest)`);
    if (seen.has(id)) warnings.push(`service "${id}" listed twice (duplicate services)`);
    seen.add(id);
  }
  const missing = ids.filter((id) => !seen.has(id));
  if (missing.length) warnings.push(`manifest services not started: ${missing.join(', ')}`);
  return { started: [...seen], missing, warnings, complete: missing.length === 0 && warnings.length === 0 };
}

export function takeoverReceipt(servicesManifest, record) {
  const total = servicesManifest.services.length;
  const check = validateTakeover(servicesManifest, record.started);
  const hash = check.complete
    ? ` [${createHash('sha256').update(servicesManifest.services.map((s) => s.id).sort().join('|')).digest('hex').slice(0, 8)}]`
    : '';
  const closed = record.closed || 'none';
  const stopped = record.stopped || 'none';
  return `TAKEOVER RECEIPT (${servicesManifest.product}): closed=${closed}; stopped=${stopped}; started=${check.started.length}/${total}${hash}`;
}

// The one-line reminder the hooks print while no takeover record exists.
export function takeoverReminder() {
  return 'TAKEOVER WARNING (warning only, #6236): no takeover receipt this session. After Report 2, end the earlier sessions\' recorded check-ins, ' +
    'start the services in .agents/startup/services-manifest.json, then run: node scripts/agent-startup/takeover.mjs --closed "<sessions>" --stopped "<ids or none>" --started "<service ids>"';
}

// True when the warning should be shown for this tool call. Counts shown warnings per session.
export function shouldWarnTakeover({ root, manifest, ledger, sessionId, product, classified }) {
  if (takeoverMode() === 'off') return false;
  if (primaryGroup(product) !== 'startup') return false; // Claude Code only
  if (!classified) return false; // reads and searches are never warned
  if (missingFiles(root, manifest, ledger, 'startup').length) return false; // the read gate speaks first
  if (readTakeover(sessionId)) return false;
  const counter = takeoverPath(sessionId, 'warned');
  let n = 0;
  try { n = Number(readFileSync(counter, 'utf8')) || 0; } catch { n = 0; }
  if (n >= TAKEOVER_WARN_LIMIT) return false;
  mkdirSync(ledgerDir(), { recursive: true });
  writeFileSync(counter, String(n + 1));
  return true;
}
