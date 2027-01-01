#!/usr/bin/env node
// Usage: node scripts/ops/staging-preview.mjs --date 2027-01-03 [--out preview.html] [--check]
// --check validates the whole table and exits 1 on any rule failure. Read-only (#6431).
import fs from "node:fs";
import { buildPreview, loadContext, validateStagingTable } from "./staging-table-lib.mjs";

const args = process.argv.slice(2);
const get = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const ctx = loadContext(".");
if (args.includes("--check")) {
  const errors = validateStagingTable(ctx);
  for (const e of errors) console.error(e);
  console.log(`${ctx.table.rows.length} rows, ${errors.length} rule failure(s)`);
  process.exit(errors.length ? 1 : 0);
}
const date = get("--date");
if (!date) {
  console.error("Give --date YYYY-MM-DD or --check");
  process.exit(2);
}
const html = buildPreview(ctx, date);
const out = get("--out");
if (out) fs.writeFileSync(out, html);
else process.stdout.write(html);
