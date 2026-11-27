#!/usr/bin/env node
/**
 * Proposes a rights-cleared picture for each story from the story's own content (#5253).
 * Read-only: reads a JSON file of stories and cleared pictures, writes a proposed mapping. It never
 * touches D1 or B2. Product Authority, 2026-11-14: a story about Gehrig in 1934 gets a picture of
 * Gehrig from 1934; with no match, a default cleared picture is used and the story is flagged.
 *
 * Input: { "stories": [{id, tag, title, text, event_date}], "pictures": [{id, title, year, era, people, teams, tags,
 *          rights_status}] }
 *
 * #5467 (2026-11-23): every photo that is not blocked or copyright_restricted is used, so the pool is "choosable",
 * not "cleared". #5497 (2026-11-23): among the pictures that fit a story, prefer permitted or club-owned, then
 * public domain, then the rest (functions/_lib/photo-rights-rank.ts). A lower rank is used only when no higher-ranked
 * picture fits, so no story goes without a picture.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isRightsStatusChoosable, photoRightsRank, preferHighestRank } from '../../functions/_lib/photo-rights-rank.ts';

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'his', 'her', 'was', 'were', 'from', 'lou', 'gehrig', 'a', 'of', 'in', 'to', 'on', 'at', 'by', 'an', 'as', 'is', 'it']);

/** Choosable means not blocked and not copyright_restricted (a missing status is unreviewed), the rule the site uses (#5467). */
export const isChoosable = (p) => isRightsStatusChoosable(p.rights_status);

const words = (s) => new Set(String(s ?? '').toLowerCase().match(/[a-z0-9]{3,}/g)?.filter((w) => !STOP.has(w)) ?? []);

/** The years a story is about: its event_date year first, then four-digit years in the title and text. */
export function storyYears(story) {
  const years = [];
  const fromDate = String(story.event_date ?? '').match(/^(\d{4})/);
  if (fromDate) years.push(Number(fromDate[1]));
  for (const m of `${story.title ?? ''} ${story.text ?? ''}`.matchAll(/\b(19[0-4]\d)\b/g)) years.push(Number(m[1]));
  return [...new Set(years)];
}

function score(story, years, storyWords, pic) {
  let s = 0;
  let yearDistance = null;
  if (Number.isFinite(Number(pic.year)) && years.length > 0) {
    yearDistance = Math.min(...years.map((y) => Math.abs(y - Number(pic.year))));
    s += yearDistance === 0 ? 100 : yearDistance <= 1 ? 60 : yearDistance <= 3 ? 30 : 0;
  }
  const picWords = words([pic.title, pic.era, pic.people, pic.teams, pic.tags].join(' '));
  let overlap = 0;
  for (const w of picWords) if (storyWords.has(w)) overlap += 1;
  s += Math.min(overlap, 5) * 5;
  return { score: s, yearDistance, overlap };
}

/**
 * Returns [{story_id, tag, picture_id, reason, flagged, rights_rank}] for every story. Deterministic: among the
 * pictures that fit (score above zero), keep the best rights rank present, then the highest score; ties go to the
 * picture used by fewer stories so far, then to the lowest id. With no fit, the default is the least-used picture of
 * the best rights rank, and the story is flagged.
 */
export function matchPictures(stories, pictures) {
  const cleared = pictures.filter(isChoosable).sort((a, b) => a.id - b.id);
  if (cleared.length === 0) throw new Error('no choosable pictures to match against (every picture is blocked or restricted)');
  const used = new Map(cleared.map((p) => [p.id, 0]));
  const out = [];
  for (const story of [...stories].sort((a, b) => a.id - b.id)) {
    const years = storyYears(story);
    const sw = words(`${story.title ?? ''} ${story.text ?? ''} ${story.tag ?? ''}`);
    const fits = cleared.map((p) => ({ p, ...score(story, years, sw, p) })).filter((c) => c.score > 0);
    const ranked = preferHighestRank(fits, (c) => c.p.rights_status).sort(
      (a, b) => b.score - a.score || used.get(a.p.id) - used.get(b.p.id) || a.p.id - b.p.id,
    );
    const best = ranked[0];
    const matched = Boolean(best);
    const pick = matched
      ? best.p
      : [...preferHighestRank(cleared, (p) => p.rights_status)].sort((a, b) => used.get(a.id) - used.get(b.id) || a.id - b.id)[0];
    used.set(pick.id, used.get(pick.id) + 1);
    out.push({
      story_id: story.id,
      tag: story.tag,
      picture_id: pick.id,
      reason: matched
        ? best.yearDistance === 0 ? `same year (${pick.year})` : best.yearDistance !== null && best.yearDistance <= 3 ? `near year (${pick.year})` : 'subject words'
        : 'default: least-used picture of the best rights rank',
      flagged: !matched,
      rights_rank: photoRightsRank(pick.rights_status),
    });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [input, output] = process.argv.slice(2);
  if (!input) {
    console.error('usage: match-story-pictures.mjs <input.json> [proposal.json]');
    process.exit(2);
  }
  const data = JSON.parse(readFileSync(input, 'utf8'));
  const proposal = matchPictures(data.stories ?? [], data.pictures ?? []);
  const text = JSON.stringify(proposal, null, 2) + '\n';
  if (output) writeFileSync(output, text);
  else process.stdout.write(text);
  console.error(`${proposal.length} stories, ${proposal.filter((p) => p.flagged).length} flagged for a better match`);
}
