// Validator and dry-run request builder for the 29 Daily Details rows (#4434).
// It prints a pass/fail report and the POST bodies. It never sends them.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIRST_DATE = '2027-02-01';
const LAST_DATE = '2027-03-01';
const REQUIRED_TIME = '10:00';
const KEY_PREFIX = 'home.fundraiser-daily-details.';
const B2_BUCKET = 'LouGehrigFanClub';
const FORBIDDEN = ['100%', 'tax-deductible', 'tax deduction', 'sponsor', 'endorse'];
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/;
const MEMBER_ID_RE = /\bmember(?:[_ -]?id)?\s*[:=#]\s*\S+/i;

export function expectedDates() {
  const dates = [];
  const [year, month, day] = FIRST_DATE.split('-').map(Number);
  const cursor = new Date(Date.UTC(year, month - 1, day));
  const last = LAST_DATE;
  while (cursor.toISOString().slice(0, 10) <= last) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function isRealDate(value) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.toISOString().slice(0, 10) === value;
}

function rowText(row) {
  return [row.title, row.body_md, row.social_caption, row.image_alt].map((part) => String(part ?? '')).join('\n');
}

function isClubB2Url(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (!/^s3\.[a-z0-9-]+\.backblazeb2\.com$/i.test(parsed.hostname)) return false;
  const parts = parsed.pathname.split('/').filter(Boolean);
  return parts[0] === B2_BUCKET && parts.length >= 2;
}

function citedSentences(allowList, publishDate) {
  return allowList
    .filter((entry) => entry && entry.publish_date === publishDate && typeof entry.sentence === 'string' && entry.sentence.trim())
    .map((entry) => entry.sentence);
}

function forbiddenOutsideSentences(text, sentences) {
  const lower = text.toLowerCase();
  const found = [];
  for (const term of FORBIDDEN) {
    const needle = term.toLowerCase();
    let from = 0;
    while (from <= lower.length) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      const covered = sentences.some((sentence) => {
        let start = 0;
        while (start <= text.length) {
          const sentenceAt = text.indexOf(sentence, start);
          if (sentenceAt < 0) return false;
          if (at >= sentenceAt && at + needle.length <= sentenceAt + sentence.length) return true;
          start = sentenceAt + 1;
        }
        return false;
      });
      if (!covered) found.push(term);
      from = at + needle.length;
    }
  }
  return [...new Set(found)];
}

function awardProblems(text) {
  if (!/\b(award|prize|winner)\b/i.test(text)) return [];
  const problems = [];
  if (!/highest funds, donors or points/i.test(text)) {
    problems.push('award wording must say the award goes to the highest funds, donors or points');
  }
  if (!/leaderboard as of the close/i.test(text)) {
    problems.push('award wording must say the leaderboard as of the close');
  }
  if (!/Givebutter handles donations|Donations are handled by Givebutter/i.test(text)) {
    problems.push('award wording must say Givebutter handles donations');
  }
  if (/\b(random|raffle|drawing|lottery)\b/i.test(text)) {
    problems.push('award wording must not name another way of choosing a winner');
  }
  return problems;
}

export function requestBody(row) {
  const body = {
    publish_date: String(row.publish_date || '').trim(),
    publish_time: String(row.publish_time || '').trim(),
    title: String(row.title || '').trim(),
    body_md: String(row.body_md ?? '').trim(),
  };
  const caption = String(row.social_caption ?? '').trim();
  const imageUrl = String(row.image_url ?? '').trim();
  const imageAlt = String(row.image_alt ?? '').trim();
  if (caption) body.social_caption = caption;
  if (imageUrl) body.image_url = imageUrl;
  if (imageAlt) body.image_alt = imageAlt;
  return body;
}

export function validateRows(rows, allowList = []) {
  const problems = [];
  const requests = [];
  if (!Array.isArray(rows)) {
    return { ok: false, problems: ['input must be an array of rows'], requests };
  }

  const expected = expectedDates();
  const seen = new Map();
  rows.forEach((row, index) => {
    const where = `row ${index + 1}`;
    if (!row || typeof row !== 'object') {
      problems.push(`${where}: row must be an object`);
      return;
    }
    const publishDate = String(row.publish_date || '').trim();
    const publishTime = String(row.publish_time || '').trim();
    const title = String(row.title || '').trim();
    const bodyMd = String(row.body_md ?? '').trim();
    const imageUrl = String(row.image_url ?? '').trim();
    const imageAlt = String(row.image_alt ?? '').trim();

    if (!DATE_RE.test(publishDate) || !isRealDate(publishDate)) {
      problems.push(`${where}: publish_date must be YYYY-MM-DD.`);
    }
    if (!TIME_RE.test(publishTime)) {
      problems.push(`${where}: publish_time must be HH:MM (24h).`);
    } else if (publishTime !== REQUIRED_TIME) {
      problems.push(`${where}: publish_time must be 10:00.`);
    }
    if (!title) problems.push(`${where}: title is required.`);
    if (!bodyMd) problems.push(`${where}: body_md cannot be empty.`);
    if (imageUrl && !imageAlt) problems.push(`${where}: image_alt is required whenever image_url is set.`);
    if (imageUrl && !isClubB2Url(imageUrl)) {
      problems.push(`${where}: image_url must be an https object in the ${B2_BUCKET} B2 bucket.`);
    }

    const text = rowText(row);
    if (EMAIL_RE.test(text) || PHONE_RE.test(text) || MEMBER_ID_RE.test(text)) {
      problems.push(`${where}: row contains member data.`);
    }
    const sentences = citedSentences(allowList, publishDate);
    for (const sentence of sentences) {
      if (!text.includes(sentence)) problems.push(`${where}: allow-list sentence is not in the row.`);
    }
    for (const term of forbiddenOutsideSentences(text, sentences)) {
      problems.push(`${where}: claim guard rejected "${term}".`);
    }
    for (const problem of awardProblems(text)) problems.push(`${where}: ${problem}`);

    if (isRealDate(publishDate)) {
      const prior = seen.get(publishDate) ?? [];
      prior.push(index + 1);
      seen.set(publishDate, prior);
      requests.push({
        key: `${KEY_PREFIX}${publishDate}`,
        request: requestBody(row),
      });
    }
  });

  for (const [date, indexes] of seen) {
    if (indexes.length > 1) problems.push(`publish_date ${date} is repeated on rows ${indexes.join(', ')}.`);
    if (!expected.includes(date)) problems.push(`publish_date ${date} is outside ${FIRST_DATE} to ${LAST_DATE}.`);
  }
  for (const date of expected) {
    if (!seen.has(date)) problems.push(`missing publish_date ${date}.`);
  }

  return { ok: problems.length === 0, problems, requests };
}

export function loadJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function rowsFrom(input) {
  if (Array.isArray(input)) return input;
  if (input && Array.isArray(input.rows)) return input.rows;
  return input;
}

function allowFrom(input) {
  if (!input) return [];
  if (Array.isArray(input)) return input;
  if (Array.isArray(input.entries)) return input.entries;
  return [];
}

export function reportFromFiles(inputPath, allowPath) {
  const rows = rowsFrom(loadJson(inputPath));
  const allowList = allowPath ? allowFrom(loadJson(allowPath)) : [];
  return validateRows(rows, allowList);
}

function arg(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? '' : process.argv[index + 1] || '';
}

function main() {
  const inputPath = arg('--input');
  if (!inputPath) {
    console.error('Usage: node scripts/content-pipeline/validate-fundraiser-details.mjs --input rows.json [--allow claims.json]');
    process.exit(2);
  }
  const report = reportFromFiles(inputPath, arg('--allow'));
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
