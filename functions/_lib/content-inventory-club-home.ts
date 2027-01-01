import {
  CLUB_HOME_MEDIA_RENDITION_SIZE,
  getMediaRendition,
  listStoryMediaAssociations,
  readyRenditionUrl,
  type RenditionSize,
} from "./content-inventory-media";
import { passesPermissionGate, permissionStatusSelect } from "./content-inventory-permission-gate";
import { countPublishedInventoryForSection, mapPublicInventoryStory, publishedInventoryWhere } from "./content-inventory-public";
import {
  CLUB_HOME_PLACEMENT_ZONES,
  filterRotationFairnessPool,
  recordPlacementHistory,
  recordRotationFeature,
  type PlacementHistoryRecord,
  type RotationRow,
  shadowStoriesAfterSelection,
  sortRotationRows,
} from "./content-inventory-rotation";
import { normalizePhotoUrl } from "./photo-url";
import { rightsClearedClause } from "./rights-hold";

export const CLUB_HOME_SECTION = "club_home";

const RAIL_STORY_TYPES = new Set(["secondary", "brief"]);
const PRIMARY_STORY_TYPE = "primary";

const EDITION_STATUS = {
  building: "building",
  ready: "ready",
  failed: "failed",
} as const;

/** Zones that accept a manual pin (media-feature is auto-selected -- a distinct story when the eligible pool allows one, else it mirrors the lead -- not yet a separate pin slot). */
export const CLUB_HOME_PINNABLE_ZONES = [
  CLUB_HOME_PLACEMENT_ZONES.leadStory,
  CLUB_HOME_PLACEMENT_ZONES.storyRail,
  CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight,
] as const;

export type ClubHomePinnableZone = (typeof CLUB_HOME_PINNABLE_ZONES)[number];

export type ClubHomePinRecord = {
  zone_id: ClubHomePinnableZone | string;
  story_id: number;
  pinned_at: string;
  pinned_by: string | null;
  expires_at: string | null;
};

export type ClubHomeEditionRecord = {
  id: number;
  status: string;
  created_at: string;
  created_by: string | null;
  completed_at: string | null;
  failure_reason: string | null;
};

export type ClubHomeEditionPlacementRecord = {
  edition_id: number;
  zone_id: string;
  story_id: number | null;
  position: number;
  selection_mode: string;
  feature_size: string | null;
};

export type ClubHomeActiveEditionRecord = {
  edition_id: number;
  activated_at: string;
  activated_by: string | null;
};

export function isClubHomePinnableZone(value: unknown): value is ClubHomePinnableZone {
  return CLUB_HOME_PINNABLE_ZONES.includes(String(value || "").trim() as ClubHomePinnableZone);
}

function pinIsActive(pin: ClubHomePinRecord, asOfDate: Date): boolean {
  if (!pin.expires_at) return true;
  const expiresMs = Date.parse(pin.expires_at);
  if (!Number.isFinite(expiresMs)) return false;
  return expiresMs > asOfDate.getTime();
}

/**
 * Load active Club Home pins. Fail-open when the pin table is absent/unavailable
 * so Club Home keeps rotating without weakening publication gates.
 */
export async function loadActiveClubHomePins(db: any, asOfDate = new Date()): Promise<ClubHomePinRecord[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT zone_id, story_id, pinned_at, pinned_by, expires_at
           FROM content_inventory_club_home_pins`,
      )
      .all();
    return ((rows.results ?? []) as ClubHomePinRecord[]).filter((pin) => isClubHomePinnableZone(pin.zone_id) && pinIsActive(pin, asOfDate));
  } catch (err) {
    console.error("content inventory club home pins load error:", err);
    return [];
  }
}

function findEligiblePinnedRow(rows: ClubHomeInventoryRow[], storyId: number, zoneId: ClubHomePinnableZone): ClubHomeInventoryRow | null {
  const row = rows.find((candidate) => Number(candidate.id) === storyId) ?? null;
  if (!row) return null;
  const storyType = normalizeStoryType(row.story_type);
  if (zoneId === CLUB_HOME_PLACEMENT_ZONES.storyRail && !RAIL_STORY_TYPES.has(storyType)) {
    return null;
  }
  return row;
}
/**
 * Rendition contract per placement zone: the dominant center zones (lead story,
 * media feature) get the larger "medium" long-edge art; the margin zones (story
 * rail, archive spotlight) get the smaller "thumbnail" art. Adding a new zone's
 * picture formatting is a one-line addition here (#4180).
 */
const ZONE_RENDITION_SIZE: Record<string, RenditionSize> = {
  [CLUB_HOME_PLACEMENT_ZONES.leadStory]: CLUB_HOME_MEDIA_RENDITION_SIZE,
  [CLUB_HOME_PLACEMENT_ZONES.mediaFeature]: CLUB_HOME_MEDIA_RENDITION_SIZE,
  [CLUB_HOME_PLACEMENT_ZONES.storyRail]: "thumbnail",
  [CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight]: "thumbnail",
};

export type ClubHomeStoryImagePayload = {
  url: string;
  alt: string;
  credit_line: string | null;
  source_name: string | null;
  rendition_size: RenditionSize;
  /** D1 photos.id for same-origin full-size open via /api/photo-media/<id> (#5748 / #5686). */
  media_id: number | null;
};

export type ClubHomeStoryPayload = {
  id: number;
  title: string | null;
  headline: string | null;
  summary: string | null;
  credit: string | null;
  source_name: string | null;
  year: number | null;
  tag: string | null;
  perspective_label: string | null;
  canonical: boolean;
  story_type: string | null;
  /** Zone-sized rendition of the story's primary image, when one is associated and ready (#4180). Fail-closed to null. */
  image: ClubHomeStoryImagePayload | null;
};

export type ClubHomeMediaFeaturePayload = {
  thumbnail_url: string | null;
  /** Size label of the persisted rendition used for thumbnail_url, when any. */
  media_rendition: string | null;
  title: string | null;
  description: string | null;
  credit_line: string | null;
  source_name: string | null;
  href: string;
  is_memorabilia: boolean;
  /** D1 photos.id for same-origin full-size open via /api/photo-media/<id> (#5748 / #5686). */
  media_id: number | null;
};

export type ClubHomeContentPayload = {
  ok: true;
  source: "content_inventory" | "static";
  lead_story: ClubHomeStoryPayload | null;
  rail_stories: ClubHomeStoryPayload[];
  archive_spotlight: ClubHomeStoryPayload | null;
  media_feature: ClubHomeMediaFeaturePayload | null;
  /** Present when the payload was hydrated from a persisted active edition. */
  edition_id?: number | null;
};

type ClubHomeInventoryRow = RotationRow & {
  story_type?: string | null;
  tag?: string | null;
  perspective_label?: string | null;
  text?: string | null;
};

type ComposedClubHomeSelection = {
  leadRow: ClubHomeInventoryRow | null;
  railRows: ClubHomeInventoryRow[];
  spotlightRow: ClubHomeInventoryRow | null;
  /** Story backing the media-feature zone's image -- a distinct story when the eligible pool allows one, else leadRow (mirrors it, as before #4183's follow-up). */
  mediaFeatureRow: ClubHomeInventoryRow | null;
  leadSelectionMode: string;
  railPinnedStoryId: number | null;
  spotlightSelectionMode: string;
  placements: PlacementHistoryRecord[];
};

function mapClubHomeStory(row: ClubHomeInventoryRow): ClubHomeStoryPayload {
  const mapped = mapPublicInventoryStory(row);
  const summary = mapped.summary || mapped.excerpt || (typeof row.text === "string" && row.text ? row.text.slice(0, 200) : null);
  return {
    id: mapped.id,
    title: mapped.title,
    headline: mapped.title,
    summary,
    credit: mapped.author,
    source_name: typeof row.source_name === "string" ? row.source_name.trim() || null : null,
    year: mapped.year,
    tag: mapped.tag,
    perspective_label: mapped.perspective_label,
    canonical: mapped.canonical,
    story_type: typeof row.story_type === "string" ? row.story_type : null,
    image: null,
  };
}

function normalizeStoryType(value: unknown): string {
  return String(value || "")
    .trim()
    .toLowerCase();
}

async function fetchClubHomeRows(db: any, env?: Record<string, unknown> | null): Promise<ClubHomeInventoryRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, title, text, summary, credit_line, source_name, story_type, tag,
              perspective_label, event_date, event_year, rotation_group, last_featured,
              usage_count, feature_weight, canonical, priority, allowed_sections, status, updated_at${permissionStatusSelect()}
         FROM content_inventory
        WHERE ${publishedInventoryWhere(CLUB_HOME_SECTION)}`,
    )
    .all();

  const eligible = ((rows.results ?? []) as ClubHomeInventoryRow[]).filter((row) => passesPermissionGate(row));
  await shadowStoriesAfterSelection(db, env, "club_home", eligible);
  return eligible;
}

/** A story is long-form when it is a primary or secondary article, or its text is at least this long (Product Authority, 2027-01-01). */
export const LONG_FORM_MIN_CHARS = 400;

export function isLongFormStory(row: Pick<ClubHomeInventoryRow, "story_type" | "text">): boolean {
  const type = normalizeStoryType(row.story_type);
  if (type === PRIMARY_STORY_TYPE || type === "secondary") return true;
  return typeof row.text === "string" && row.text.trim().length >= LONG_FORM_MIN_CHARS;
}

/**
 * The lead story is always a long-form article while one exists (Product Authority, 2027-01-01: keep the
 * longer articles in the lead). The hard cooldown is relaxed inside the long-form set when every long
 * article was featured recently, so short stat lines never take the lead just because the long ones rested.
 */
export function pickLeadStory(rows: ClubHomeInventoryRow[], asOfDate = new Date()): ClubHomeInventoryRow | null {
  const context = { asOfDate, includeAlternates: false };
  const longForm = rows.filter(isLongFormStory);
  const candidates = longForm.length ? longForm : rows;
  const pool = filterRotationFairnessPool(candidates, context);
  const ranked = sortRotationRows(pool, context);
  const primary = ranked.find((row) => normalizeStoryType(row.story_type) === PRIMARY_STORY_TYPE);
  return primary ?? ranked[0] ?? null;
}

function pickRailStories(rows: ClubHomeInventoryRow[], excludeId: number | null, asOfDate = new Date()): ClubHomeInventoryRow[] {
  const eligible = rows.filter((row) => {
    if (excludeId !== null && Number(row.id) === excludeId) return false;
    return RAIL_STORY_TYPES.has(normalizeStoryType(row.story_type));
  });
  const context = { asOfDate, includeAlternates: true };
  const pool = filterRotationFairnessPool(eligible, context);
  return sortRotationRows(pool, context).slice(0, 4);
}

/**
 * The archive spotlight and featured photo prefer non-primary stories so primary stories stay
 * available to lead; otherwise those zones use them up and the lead story gets stuck (#4900).
 * Falls back to the full list when no non-primary story is left.
 */
function preferNonPrimary<T extends ClubHomeInventoryRow>(rows: T[]): T[] {
  const nonPrimary = rows.filter((row) => normalizeStoryType(row.story_type) !== PRIMARY_STORY_TYPE);
  return nonPrimary.length ? nonPrimary : rows;
}

function pickArchiveSpotlight(rows: ClubHomeInventoryRow[], excludeIds: Set<number>, asOfDate = new Date()): ClubHomeInventoryRow | null {
  const eligible = preferNonPrimary(rows.filter((row) => !excludeIds.has(Number(row.id))));
  if (!eligible.length) return null;
  const context = { asOfDate, includeAlternates: true };
  const pool = filterRotationFairnessPool(eligible, context);
  if (!pool.length) return null;
  const ranked = sortRotationRows(pool, context);
  return ranked[0] ?? null;
}

/**
 * Picks the story backing the media-feature zone. Prefers a story not already
 * placed anywhere else on Club Home so its image is genuinely distinct from
 * every other zone; falls back to any story other than the lead (reusing a
 * rail/spotlight story's image is still better than duplicating the lead's);
 * falls back to null (caller mirrors leadRow, the pre-#4183-follow-up
 * behavior) only when the lead story is the sole eligible story.
 */
function pickMediaFeatureStory(
  rows: ClubHomeInventoryRow[],
  leadStoryId: number | null,
  excludeIds: Set<number>,
  asOfDate = new Date(),
): ClubHomeInventoryRow | null {
  const context = { asOfDate, includeAlternates: true };

  const distinctFromAllZones = preferNonPrimary(rows.filter((row) => !excludeIds.has(Number(row.id))));
  const poolDistinct = filterRotationFairnessPool(distinctFromAllZones, context);
  if (poolDistinct.length) return sortRotationRows(poolDistinct, context)[0] ?? null;

  if (leadStoryId !== null) {
    const distinctFromLead = rows.filter((row) => Number(row.id) !== leadStoryId);
    const poolLead = filterRotationFairnessPool(distinctFromLead, context);
    if (poolLead.length) return sortRotationRows(poolLead, context)[0] ?? null;
  }

  return null;
}

async function resolveReadyClubHomeRenditionUrl(
  db: any,
  mediaId: number,
  size: RenditionSize,
  request: Request,
  publicB2BaseUrl?: unknown,
): Promise<{ url: string; size: RenditionSize } | null> {
  if (!mediaId) return null;
  try {
    const row = await getMediaRendition(db, mediaId, size);
    const raw = readyRenditionUrl(row || undefined);
    if (!raw) return null;
    const url = normalizePhotoUrl({ rawUrl: raw, request, publicB2BaseUrl });
    if (!url) return null;
    return { url, size };
  } catch {
    // Table missing or query failure → fail closed (omit image).
    return null;
  }
}

/**
 * Attaches each story's zone-sized primary-image rendition, in place, from a
 * caller-supplied association map (batched across all given stories in one
 * query by the caller — see fetchClubHomeContentLive / payloadFromEdition —
 * and shared with resolveMediaFeature() to avoid re-fetching the same lead
 * story's associations twice). Mirrors resolveMediaFeature's "primary_image,
 * else first" association pick and its fail-closed behavior (no ready
 * rendition → no image), but sizes the rendition per the target zone instead
 * of always requesting the media-feature size (#4180 — margin posting spaces
 * get a smaller picture than the center). A zone with no configured size is
 * also treated as fail-closed (no image) rather than silently guessing one,
 * so a missing zone mapping surfaces as "no picture" instead of a wrong size.
 */
async function attachStoryImages(
  db: any,
  associations: Map<number, Array<Record<string, unknown>>>,
  entries: Array<{ story: ClubHomeStoryPayload | null; zone: string }>,
  request: Request,
  publicB2BaseUrl?: unknown,
): Promise<void> {
  for (const { story, zone } of entries) {
    if (!story) continue;

    const size = ZONE_RENDITION_SIZE[zone];
    if (!size) {
      console.error(`content inventory club home: no rendition size configured for zone "${zone}"`);
      continue;
    }

    const rows = associations.get(story.id) || [];
    const primary = rows.find((row) => String((row as any).media_role || "") === "primary_image") || rows[0];
    if (!primary) continue;

    const mediaId = Number((primary as any).media_id || 0);
    const rendition = await resolveReadyClubHomeRenditionUrl(db, mediaId, size, request, publicB2BaseUrl);
    if (!rendition) continue;

    story.image = {
      url: rendition.url,
      alt:
        (typeof (primary as any).alt_text === "string" && (primary as any).alt_text.trim()) ||
        (typeof (primary as any).caption === "string" && (primary as any).caption.trim()) ||
        story.headline ||
        story.title ||
        "Club photo",
      credit_line: (typeof (primary as any).credit_line === "string" && (primary as any).credit_line.trim()) || story.credit,
      source_name: (typeof (primary as any).source_name === "string" && (primary as any).source_name.trim()) || story.source_name,
      rendition_size: rendition.size,
      media_id: mediaId > 0 ? mediaId : null,
    };
  }
}

/**
 * True when the Featured Photo zone would show the same picture as the lead story: the same
 * story, or two different stories whose primary image is the same media asset (#4617).
 * Club Home never shows one picture twice, so the caller omits the media feature instead.
 */
async function mediaFeatureDuplicatesLead(
  db: any,
  associations: Map<number, Array<Record<string, unknown>>>,
  leadStory: ClubHomeStoryPayload | null,
  mediaStory: ClubHomeStoryPayload | null,
): Promise<boolean> {
  if (!leadStory || !mediaStory) return false;
  if (Number(leadStory.id) === Number(mediaStory.id)) return true;
  const primaryOf = (rows: Array<Record<string, unknown>>) =>
    rows.find((row) => String((row as any).media_role || "") === "primary_image") || rows[0];
  const leadPrimary = primaryOf(associations.get(leadStory.id) || []);
  const mediaRows =
    associations.get(mediaStory.id) || (await listStoryMediaAssociations(db, [mediaStory.id])).get(mediaStory.id) || [];
  const mediaPrimary = primaryOf(mediaRows);
  if (!leadPrimary || !mediaPrimary) return false;
  return Number((leadPrimary as any).media_id || 0) === Number((mediaPrimary as any).media_id || 0);
}

/** The photo id behind a resolved media feature, kept off the public payload (#5076 snapshots). */
const MEDIA_FEATURE_IDS = new WeakMap<object, number>();

async function resolveMediaFeature(
  db: any,
  leadStory: ClubHomeStoryPayload | null,
  request: Request,
  publicB2BaseUrl?: unknown,
  /** When the caller already resolved leadStory's associations/image via attachStoryImages() (the common case), passing them here skips a second identical listStoryMediaAssociations()+getMediaRendition() round trip for the same story. Omit when leadStory wasn't part of that batch (e.g. an edition's standalone media placement). */
  precomputed?: { associations: Map<number, Array<Record<string, unknown>>>; image: ClubHomeStoryImagePayload | null },
): Promise<ClubHomeMediaFeaturePayload | null> {
  // Fail-closed: never substitute original photos.url when the required rendition is absent.
  if (leadStory) {
    const associations = precomputed?.associations ?? (await listStoryMediaAssociations(db, [leadStory.id]));
    const mediaRows = associations.get(leadStory.id) || [];
    const primary = mediaRows.find((row) => String((row as any).media_role || "") === "primary_image") || mediaRows[0];
    if (primary) {
      const rendition = precomputed
        ? precomputed.image
          ? { url: precomputed.image.url, size: precomputed.image.rendition_size }
          : null
        : await resolveReadyClubHomeRenditionUrl(
            db,
            Number((primary as any).media_id || 0),
            CLUB_HOME_MEDIA_RENDITION_SIZE,
            request,
            publicB2BaseUrl,
          );
      const isMemorabilia = Number((primary as any).is_memorabilia) === 1;
      const mediaId = Number((primary as any).media_id || 0);
      const feature: ClubHomeMediaFeaturePayload = {
        thumbnail_url: rendition?.url ?? null,
        media_rendition: rendition?.size ?? null,
        title:
          (typeof (primary as any).caption === "string" && (primary as any).caption.trim()) ||
          (typeof (primary as any).photo_title === "string" && (primary as any).photo_title) ||
          leadStory.title,
        description: (typeof (primary as any).photo_description === "string" && (primary as any).photo_description) || leadStory.summary,
        credit_line: (typeof (primary as any).credit_line === "string" && (primary as any).credit_line.trim()) || leadStory.credit,
        source_name: (typeof (primary as any).source_name === "string" && (primary as any).source_name.trim()) || leadStory.source_name,
        href: isMemorabilia ? "/fanclub/memorabilia" : "/fanclub/photo",
        is_memorabilia: isMemorabilia,
        media_id: mediaId > 0 ? mediaId : null,
      };
      MEDIA_FEATURE_IDS.set(feature, mediaId);
      return feature;
    }
  }

  const photoRow = await db
    .prepare(
      `SELECT id, url, title, description, source, is_memorabilia
         FROM photos
        WHERE COALESCE(TRIM(url), '') != ''
          AND ${rightsClearedClause()}
        ORDER BY id DESC
        LIMIT 1`,
    )
    .first();

  if (!photoRow) return null;

  const mediaId = Number((photoRow as any).id || 0);
  const rendition = await resolveReadyClubHomeRenditionUrl(db, mediaId, CLUB_HOME_MEDIA_RENDITION_SIZE, request, publicB2BaseUrl);
  const isMemorabilia = Number((photoRow as any).is_memorabilia) === 1;
  const feature: ClubHomeMediaFeaturePayload = {
    thumbnail_url: rendition?.url ?? null,
    media_rendition: rendition?.size ?? null,
    title: typeof (photoRow as any).title === "string" ? (photoRow as any).title : null,
    description: typeof (photoRow as any).description === "string" ? (photoRow as any).description : null,
    credit_line: typeof (photoRow as any).source === "string" ? (photoRow as any).source : null,
    source_name: typeof (photoRow as any).source === "string" ? (photoRow as any).source : null,
    href: isMemorabilia ? "/fanclub/memorabilia" : "/fanclub/photo",
    is_memorabilia: isMemorabilia,
    media_id: mediaId > 0 ? mediaId : null,
  };
  MEDIA_FEATURE_IDS.set(feature, mediaId);
  return feature;
}

/**
 * Compose zone placements using live publication gates, fairness, and pins.
 * Does not persist edition or placement-history rows.
 */
export async function composeClubHomeSelection(
  db: any,
  asOfDate = new Date(),
  env?: Record<string, unknown> | null,
): Promise<ComposedClubHomeSelection | null> {
  const eligibleTotal = await countPublishedInventoryForSection(db, CLUB_HOME_SECTION);
  if (eligibleTotal <= 0) return null;

  const rows = await fetchClubHomeRows(db, env);
  const activePins = await loadActiveClubHomePins(db, asOfDate);
  const pinByZone = new Map(activePins.map((pin) => [String(pin.zone_id), pin]));

  const leadPin = pinByZone.get(CLUB_HOME_PLACEMENT_ZONES.leadStory);
  const pinnedLeadRow = leadPin ? findEligiblePinnedRow(rows, Number(leadPin.story_id), CLUB_HOME_PLACEMENT_ZONES.leadStory) : null;
  const leadRow = pinnedLeadRow ?? pickLeadStory(rows, asOfDate);
  const leadSelectionMode = pinnedLeadRow ? "pinned" : "automatic";
  const leadStoryId = leadRow ? Number(leadRow.id) : null;

  const railPin = pinByZone.get(CLUB_HOME_PLACEMENT_ZONES.storyRail);
  const pinnedRailRow = railPin ? findEligiblePinnedRow(rows, Number(railPin.story_id), CLUB_HOME_PLACEMENT_ZONES.storyRail) : null;
  let railRows = pickRailStories(rows, leadStoryId, asOfDate);
  let railPinnedStoryId: number | null = null;
  if (pinnedRailRow && Number(pinnedRailRow.id) !== leadStoryId) {
    railPinnedStoryId = Number(pinnedRailRow.id);
    railRows = [pinnedRailRow, ...railRows.filter((row) => Number(row.id) !== Number(pinnedRailRow.id))].slice(0, 4);
  }

  const excludeIds = new Set<number>();
  if (leadStoryId !== null) excludeIds.add(leadStoryId);
  for (const story of railRows) excludeIds.add(Number(story.id));

  const spotlightPin = pinByZone.get(CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight);
  const pinnedSpotlightRow = spotlightPin
    ? findEligiblePinnedRow(rows, Number(spotlightPin.story_id), CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight)
    : null;
  const spotlightRow =
    pinnedSpotlightRow && !excludeIds.has(Number(pinnedSpotlightRow.id))
      ? pinnedSpotlightRow
      : pickArchiveSpotlight(rows, excludeIds, asOfDate);
  const spotlightSelectionMode =
    pinnedSpotlightRow && spotlightRow && Number(spotlightRow.id) === Number(pinnedSpotlightRow.id) ? "pinned" : "automatic";

  const mediaExcludeIds = new Set(excludeIds);
  if (spotlightRow) mediaExcludeIds.add(Number(spotlightRow.id));
  const mediaFeatureRow = pickMediaFeatureStory(rows, leadStoryId, mediaExcludeIds, asOfDate) ?? leadRow;

  const placements: PlacementHistoryRecord[] = [];
  if (leadRow) {
    placements.push({
      story_id: Number(leadRow.id),
      zone_id: CLUB_HOME_PLACEMENT_ZONES.leadStory,
      section_key: CLUB_HOME_SECTION,
      selection_mode: leadSelectionMode,
    });
  }
  for (const story of railRows) {
    placements.push({
      story_id: Number(story.id),
      zone_id: CLUB_HOME_PLACEMENT_ZONES.storyRail,
      section_key: CLUB_HOME_SECTION,
      selection_mode: railPinnedStoryId === Number(story.id) ? "pinned" : "automatic",
    });
  }
  if (spotlightRow) {
    placements.push({
      story_id: Number(spotlightRow.id),
      zone_id: CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight,
      section_key: CLUB_HOME_SECTION,
      selection_mode: spotlightSelectionMode,
    });
  }
  if (mediaFeatureRow) {
    placements.push({
      story_id: Number(mediaFeatureRow.id),
      zone_id: CLUB_HOME_PLACEMENT_ZONES.mediaFeature,
      section_key: CLUB_HOME_SECTION,
      selection_mode: Number(mediaFeatureRow.id) === leadStoryId ? leadSelectionMode : "automatic",
    });
  }

  return {
    leadRow,
    railRows,
    spotlightRow,
    mediaFeatureRow,
    leadSelectionMode,
    railPinnedStoryId,
    spotlightSelectionMode,
    placements,
  };
}

async function editionTablesAvailable(db: any): Promise<boolean> {
  try {
    const row = await db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .bind("content_inventory_club_home_editions")
      .first();
    return Boolean(row?.name);
  } catch {
    try {
      await db.prepare(`SELECT 1 AS ok FROM content_inventory_club_home_editions LIMIT 1`).first();
      return true;
    } catch (err) {
      console.error("content inventory club home editions availability check:", err);
      return false;
    }
  }
}

export async function getActiveClubHomeEdition(
  db: any,
): Promise<{ active: ClubHomeActiveEditionRecord; edition: ClubHomeEditionRecord } | null> {
  try {
    const active = await db
      .prepare(
        `SELECT edition_id, activated_at, activated_by
           FROM content_inventory_club_home_active_edition
          WHERE singleton = 1`,
      )
      .first();
    if (!active || !Number(active.edition_id)) return null;

    const edition = await db
      .prepare(
        `SELECT id, status, created_at, created_by, completed_at, failure_reason
           FROM content_inventory_club_home_editions
          WHERE id = ?`,
      )
      .bind(Number(active.edition_id))
      .first();
    if (!edition || String(edition.status) !== EDITION_STATUS.ready) return null;

    return {
      active: {
        edition_id: Number(active.edition_id),
        activated_at: String(active.activated_at),
        activated_by: active.activated_by == null ? null : String(active.activated_by),
      },
      edition: {
        id: Number(edition.id),
        status: String(edition.status),
        created_at: String(edition.created_at),
        created_by: edition.created_by == null ? null : String(edition.created_by),
        completed_at: edition.completed_at == null ? null : String(edition.completed_at),
        failure_reason: edition.failure_reason == null ? null : String(edition.failure_reason),
      },
    };
  } catch (err) {
    console.error("content inventory club home active edition load error:", err);
    return null;
  }
}

export async function listClubHomeEditionPlacements(db: any, editionId: number): Promise<ClubHomeEditionPlacementRecord[]> {
  const rows = await db
    .prepare(
      `SELECT edition_id, zone_id, story_id, position, selection_mode, feature_size
         FROM content_inventory_club_home_edition_placements
        WHERE edition_id = ?
        ORDER BY zone_id ASC, position ASC, id ASC`,
    )
    .bind(editionId)
    .all();
  return ((rows.results ?? []) as any[]).map((row) => ({
    edition_id: Number(row.edition_id),
    zone_id: String(row.zone_id),
    story_id: row.story_id == null ? null : Number(row.story_id),
    position: Number(row.position) || 0,
    selection_mode: String(row.selection_mode || "automatic"),
    feature_size: row.feature_size == null ? null : String(row.feature_size),
  }));
}

async function loadEligibleStoryById(db: any, storyId: number): Promise<ClubHomeInventoryRow | null> {
  const row = await db
    .prepare(
      `SELECT id, title, text, summary, credit_line, source_name, story_type, tag,
              perspective_label, event_date, event_year, rotation_group, last_featured,
              usage_count, feature_weight, canonical, priority, allowed_sections, status, updated_at${permissionStatusSelect()}
         FROM content_inventory
        WHERE id = ? AND ${publishedInventoryWhere(CLUB_HOME_SECTION)}`,
    )
    .bind(storyId)
    .first();
  const story = (row as ClubHomeInventoryRow | null) ?? null;
  return story && passesPermissionGate(story) ? story : null;
}

async function payloadFromEdition(
  db: any,
  editionId: number,
  options?: { request?: Request; publicB2BaseUrl?: unknown; env?: Record<string, unknown> | null },
): Promise<ClubHomeContentPayload> {
  const placements = await listClubHomeEditionPlacements(db, editionId);
  const leadPlacement = placements.find((row) => row.zone_id === CLUB_HOME_PLACEMENT_ZONES.leadStory);
  const railPlacements = placements
    .filter((row) => row.zone_id === CLUB_HOME_PLACEMENT_ZONES.storyRail)
    .sort((a, b) => a.position - b.position);
  const spotlightPlacement = placements.find((row) => row.zone_id === CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight);
  const mediaPlacement = placements.find((row) => row.zone_id === CLUB_HOME_PLACEMENT_ZONES.mediaFeature);

  const leadRow = leadPlacement?.story_id != null ? await loadEligibleStoryById(db, leadPlacement.story_id) : null;
  const leadStory = leadRow ? mapClubHomeStory(leadRow) : null;

  const railStories: ClubHomeStoryPayload[] = [];
  for (const placement of railPlacements) {
    if (placement.story_id == null) continue;
    const row = await loadEligibleStoryById(db, placement.story_id);
    if (row) railStories.push(mapClubHomeStory(row));
  }

  const spotlightRow = spotlightPlacement?.story_id != null ? await loadEligibleStoryById(db, spotlightPlacement.story_id) : null;
  const archiveSpotlight = spotlightRow ? mapClubHomeStory(spotlightRow) : null;

  const request = options?.request ?? new Request("https://www.lougehrigfanclub.com");
  const associations = await listStoryMediaAssociations(db, [
    ...(leadStory ? [leadStory.id] : []),
    ...railStories.map((story) => story.id),
    ...(archiveSpotlight ? [archiveSpotlight.id] : []),
  ]);
  await attachStoryImages(
    db,
    associations,
    [
      { story: leadStory, zone: CLUB_HOME_PLACEMENT_ZONES.leadStory },
      ...railStories.map((story) => ({ story, zone: CLUB_HOME_PLACEMENT_ZONES.storyRail })),
      { story: archiveSpotlight, zone: CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight },
    ],
    request,
    options?.publicB2BaseUrl,
  );

  // The persisted media-feature placement can point at its own distinct story
  // (see composeClubHomeSelection's mediaFeatureRow), not just at whichever
  // story leadStory happens to be -- reload it whenever the two differ, not
  // only when there is no lead story at all.
  let mediaLeadStory = leadStory;
  if (mediaPlacement?.story_id != null && (!leadStory || mediaPlacement.story_id !== leadStory.id)) {
    const mediaLeadRow = await loadEligibleStoryById(db, mediaPlacement.story_id);
    mediaLeadStory = mediaLeadRow ? mapClubHomeStory(mediaLeadRow) : null;
  }

  let mediaFeature: ClubHomeMediaFeaturePayload | null = null;
  if (mediaLeadStory && !(await mediaFeatureDuplicatesLead(db, associations, leadStory, mediaLeadStory))) {
    // Only reuse the pre-fetched batch when it's the same story attachStoryImages() already
    // resolved above; an edition's standalone media placement can point at a different story.
    const precomputed =
      leadStory && mediaLeadStory.id === leadStory.id ? { associations, image: leadStory.image } : undefined;
    mediaFeature = await resolveMediaFeature(db, mediaLeadStory, request, options?.publicB2BaseUrl, precomputed);
    if (mediaFeature && mediaPlacement?.feature_size) {
      mediaFeature = {
        ...mediaFeature,
        is_memorabilia: mediaPlacement.feature_size === "memorabilia",
        href: mediaPlacement.feature_size === "memorabilia" ? "/fanclub/memorabilia" : "/fanclub/photo",
      };
    }
  }

  const payload: ClubHomeContentPayload = {
    ok: true,
    source: "content_inventory",
    lead_story: leadStory,
    rail_stories: railStories,
    archive_spotlight: archiveSpotlight,
    media_feature: mediaFeature,
    edition_id: editionId,
  };
  await shadowStoriesAfterSelection(db, options?.env, "club_home", [
    ...(leadStory ? [{ id: leadStory.id }] : []),
    ...railStories.map((story) => ({ id: story.id })),
    ...(archiveSpotlight ? [{ id: archiveSpotlight.id }] : []),
    ...(mediaLeadStory ? [{ id: mediaLeadStory.id }] : []),
  ]);
  return payload;
}

async function fetchClubHomeContentLive(
  db: any,
  options?: { request?: Request; publicB2BaseUrl?: unknown; recordHistory?: boolean; env?: Record<string, unknown> | null },
): Promise<ClubHomeContentPayload> {
  const composed = await composeClubHomeSelection(db, new Date(), options?.env);
  if (!composed) {
    return {
      ok: true,
      source: "static",
      lead_story: null,
      rail_stories: [],
      archive_spotlight: null,
      media_feature: null,
      edition_id: null,
    };
  }

  const leadStory = composed.leadRow ? mapClubHomeStory(composed.leadRow) : null;
  const railStories = composed.railRows.map(mapClubHomeStory);
  const archiveSpotlight = composed.spotlightRow ? mapClubHomeStory(composed.spotlightRow) : null;
  const request = options?.request ?? new Request("https://www.lougehrigfanclub.com");
  const associations = await listStoryMediaAssociations(db, [
    ...(leadStory ? [leadStory.id] : []),
    ...railStories.map((story) => story.id),
    ...(archiveSpotlight ? [archiveSpotlight.id] : []),
  ]);
  await attachStoryImages(
    db,
    associations,
    [
      { story: leadStory, zone: CLUB_HOME_PLACEMENT_ZONES.leadStory },
      ...railStories.map((story) => ({ story, zone: CLUB_HOME_PLACEMENT_ZONES.storyRail })),
      { story: archiveSpotlight, zone: CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight },
    ],
    request,
    options?.publicB2BaseUrl,
  );
  const mediaFeatureMirrorsLead =
    composed.mediaFeatureRow != null &&
    composed.leadRow != null &&
    Number(composed.mediaFeatureRow.id) === Number(composed.leadRow.id);
  const mediaFeatureStory = mediaFeatureMirrorsLead
    ? leadStory
    : composed.mediaFeatureRow
      ? mapClubHomeStory(composed.mediaFeatureRow)
      : null;
  // Never show the lead story's picture a second time in the Featured Photo zone (#4617).
  const mediaFeature = (await mediaFeatureDuplicatesLead(db, associations, leadStory, mediaFeatureStory))
    ? null
    : await resolveMediaFeature(
        db,
        mediaFeatureStory,
        request,
        options?.publicB2BaseUrl,
        mediaFeatureMirrorsLead && leadStory ? { associations, image: leadStory.image } : undefined,
      );

  const placements = [...composed.placements];
  if (leadStory && mediaFeature) {
    const mediaIdx = placements.findIndex((row) => row.zone_id === CLUB_HOME_PLACEMENT_ZONES.mediaFeature);
    if (mediaIdx >= 0) {
      placements[mediaIdx] = {
        ...placements[mediaIdx],
        feature_size: mediaFeature.is_memorabilia ? "memorabilia" : "photo",
        media_rendition: mediaFeature.media_rendition,
      };
    }
  }

  if (options?.recordHistory !== false) {
    await recordPlacementHistory(db, placements);
  }

  return {
    ok: true,
    source: "content_inventory",
    lead_story: leadStory,
    rail_stories: railStories,
    archive_spotlight: archiveSpotlight,
    media_feature: mediaFeature,
    edition_id: null,
  };
}

export async function fetchClubHomeContent(
  db: any,
  options?: { request?: Request; publicB2BaseUrl?: unknown; env?: Record<string, unknown> | null },
): Promise<ClubHomeContentPayload> {
  const tablesReady = await editionTablesAvailable(db);
  if (tablesReady) {
    const active = await getActiveClubHomeEdition(db);
    if (active) {
      try {
        return await payloadFromEdition(db, active.edition.id, options);
      } catch (err) {
        console.error("content inventory club home edition serve error:", err);
        return {
          ok: true,
          source: "static",
          lead_story: null,
          rail_stories: [],
          archive_spotlight: null,
          media_feature: null,
          edition_id: active.edition.id,
        };
      }
    }
    // Schema present but no active edition: fail closed to static (do not recompute rotation).
    return {
      ok: true,
      source: "static",
      lead_story: null,
      rail_stories: [],
      archive_spotlight: null,
      media_feature: null,
      edition_id: null,
    };
  }

  // Migration absent: preserve pre-edition live rotation behavior.
  return fetchClubHomeContentLive(db, options);
}

async function nowIso(db: any): Promise<string> {
  const nowRow = await db.prepare("SELECT datetime('now') AS now").first();
  return String((nowRow as any)?.now || new Date().toISOString());
}

async function markEditionFailed(db: any, editionId: number, reason: string): Promise<void> {
  const now = await nowIso(db);
  await db
    .prepare(
      `UPDATE content_inventory_club_home_editions
          SET status = ?, completed_at = ?, failure_reason = ?
        WHERE id = ? AND status = ?`,
    )
    .bind(EDITION_STATUS.failed, now, reason.slice(0, 500), editionId, EDITION_STATUS.building)
    .run();
}

type ActivationReason = "regenerate" | "rollback" | "manual";

/** Append one row to the activation log (#5076). Skipped when the log table is not migrated yet. */
async function logEditionActivation(db: any, editionId: number, activatedBy: string, reason: ActivationReason): Promise<void> {
  const now = await nowIso(db);
  try {
    await db
      .prepare(
        `INSERT INTO club_home_edition_activations (edition_id, activated_at, activated_by, reason)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(editionId, now, activatedBy, reason)
      .run();
  } catch (err: any) {
    // Deploy can land before the migration; the live page must not fail because the log is missing.
    if (!/no such table/i.test(String(err?.message || err || ""))) throw err;
  }
}

async function activateEditionPointer(
  db: any,
  editionId: number,
  activatedBy: string,
  reason: ActivationReason,
): Promise<{ ok: true } | { ok: false; error: string; status: number; building_edition_id?: number }> {
  const now = await nowIso(db);
  const result = await db
    .prepare(
      `INSERT INTO content_inventory_club_home_active_edition
         (singleton, edition_id, activated_at, activated_by)
       SELECT 1, ?, ?, ?
        WHERE NOT EXISTS (
          SELECT 1 FROM content_inventory_club_home_editions WHERE status = ?
        )
       ON CONFLICT(singleton) DO UPDATE SET
         edition_id = excluded.edition_id,
         activated_at = excluded.activated_at,
         activated_by = excluded.activated_by
       WHERE NOT EXISTS (
         SELECT 1 FROM content_inventory_club_home_editions WHERE status = ?
       )`,
    )
    .bind(editionId, now, activatedBy, EDITION_STATUS.building, EDITION_STATUS.building)
    .run();

  const changes = Number((result as any)?.meta?.changes ?? 0);
  if (changes < 1) {
    const building = await db
      .prepare(`SELECT id FROM content_inventory_club_home_editions WHERE status = ? LIMIT 1`)
      .bind(EDITION_STATUS.building)
      .first();
    return {
      ok: false,
      error: "Cannot activate while an edition regeneration is in progress.",
      status: 409,
      building_edition_id: building?.id ? Number(building.id) : undefined,
    };
  }
  await logEditionActivation(db, editionId, activatedBy, reason);
  return { ok: true };
}

type PlacementSnapshot = {
  title: string | null;
  text_sha256: string | null;
  credit_line: string | null;
  source_name: string | null;
  media_id: number | null;
  media_url: string | null;
  media_rendition: string | null;
  rights_status: string | null;
  final_status: string | null;
  rights_hold: number | null;
  publication_eligible: number | null;
};

async function sha256HexOfText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * What a placement showed at build time (#5076): the story's title, a hash of its text, its credit
 * line, the picture behind it and that picture's rights state. Later edits to the story or the
 * photo do not change the snapshot. The picture and rights lookups are best effort: a lookup that
 * fails leaves those fields empty and never stops an edition from being built.
 */
async function buildPlacementSnapshot(
  db: any,
  storyRow: ClubHomeInventoryRow | null,
  mediaId: number | null,
  mediaFeature: ClubHomeMediaFeaturePayload | null,
): Promise<PlacementSnapshot> {
  const snapshot: PlacementSnapshot = {
    title: textOrNull(storyRow?.title),
    text_sha256: storyRow ? await sha256HexOfText(String(storyRow.text ?? (storyRow as any).summary ?? "")) : null,
    credit_line: textOrNull((storyRow as any)?.credit_line),
    source_name: textOrNull((storyRow as any)?.source_name),
    media_id: mediaId && mediaId > 0 ? mediaId : null,
    media_url: mediaFeature?.thumbnail_url ?? null,
    media_rendition: mediaFeature?.media_rendition ?? null,
    rights_status: null,
    final_status: null,
    rights_hold: null,
    publication_eligible: null,
  };
  if (!snapshot.media_id) return snapshot;
  try {
    const photo = await db
      .prepare(`SELECT url, rights_hold, publication_eligible FROM photos WHERE id = ?`)
      .bind(snapshot.media_id)
      .first();
    if (photo) {
      snapshot.rights_hold = photo.rights_hold == null ? null : Number(photo.rights_hold);
      snapshot.publication_eligible = photo.publication_eligible == null ? null : Number(photo.publication_eligible);
      const key = String(photo.url || "").split("?")[0].split("/").pop() || "";
      if (key) {
        const item = await db
          .prepare(`SELECT rights_status, final_status FROM content_items WHERE media_asset_id = ? LIMIT 1`)
          .bind(`b2://${decodeURIComponent(key)}`)
          .first();
        snapshot.rights_status = textOrNull(item?.rights_status);
        snapshot.final_status = textOrNull(item?.final_status);
      }
    }
  } catch {
    // Best effort only; see the note above.
  }
  return snapshot;
}

async function insertPlacementWithSnapshot(
  db: any,
  editionId: number,
  row: { zone_id: string; story_id: number | null; position: number; selection_mode: string; feature_size: string | null },
  snapshot: PlacementSnapshot,
  createdAt: string,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO content_inventory_club_home_edition_placements
           (edition_id, zone_id, story_id, position, selection_mode, feature_size, created_at,
            snapshot_taken_at, snapshot_title, snapshot_text_sha256, snapshot_credit_line, snapshot_source_name,
            snapshot_media_id, snapshot_media_url, snapshot_media_rendition, snapshot_rights_status,
            snapshot_final_status, snapshot_rights_hold, snapshot_publication_eligible)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        editionId, row.zone_id, row.story_id, row.position, row.selection_mode, row.feature_size, createdAt,
        createdAt, snapshot.title, snapshot.text_sha256, snapshot.credit_line, snapshot.source_name,
        snapshot.media_id, snapshot.media_url, snapshot.media_rendition, snapshot.rights_status,
        snapshot.final_status, snapshot.rights_hold, snapshot.publication_eligible,
      )
      .run();
  } catch (err: any) {
    // Deploy can land before migration 0095; fall back to the original columns.
    if (!/no such column|has no column named/i.test(String(err?.message || err || ""))) throw err;
    await db
      .prepare(
        `INSERT INTO content_inventory_club_home_edition_placements
           (edition_id, zone_id, story_id, position, selection_mode, feature_size, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(editionId, row.zone_id, row.story_id, row.position, row.selection_mode, row.feature_size, createdAt)
      .run();
  }
}

export type ClubHomeEditionMutationResult =
  | {
      ok: true;
      edition_id: number;
      activated: true;
      placements: ClubHomeEditionPlacementRecord[];
      previous_edition_id: number | null;
    }
  | { ok: false; error: string; status: number; building_edition_id?: number };

/**
 * Create a complete immutable edition from current gates/pins/fairness, then activate it.
 * Concurrent building editions fail closed (409). Failure leaves the prior active edition unchanged.
 */
export async function regenerateClubHomeEdition(
  db: any,
  options?: { createdBy?: string; request?: Request; publicB2BaseUrl?: unknown; env?: Record<string, unknown> | null },
): Promise<ClubHomeEditionMutationResult> {
  const createdBy = String(options?.createdBy || "admin-ui").trim() || "admin-ui";

  try {
    const building = await db
      .prepare(`SELECT id FROM content_inventory_club_home_editions WHERE status = ? LIMIT 1`)
      .bind(EDITION_STATUS.building)
      .first();
    if (building?.id) {
      return {
        ok: false,
        error: "A Club Home edition regeneration is already in progress.",
        status: 409,
        building_edition_id: Number(building.id),
      };
    }
  } catch (err: any) {
    return {
      ok: false,
      error: String(err?.message || err || "Edition tables unavailable."),
      status: 503,
    };
  }

  const previous = await getActiveClubHomeEdition(db);
  const previousEditionId = previous?.edition.id ?? null;
  const now = await nowIso(db);

  let insertResult: any;
  try {
    insertResult = await db
      .prepare(
        `INSERT INTO content_inventory_club_home_editions
           (status, created_at, created_by, completed_at, failure_reason)
         SELECT ?, ?, ?, NULL, NULL
          WHERE NOT EXISTS (
            SELECT 1 FROM content_inventory_club_home_editions WHERE status = ?
          )`,
      )
      .bind(EDITION_STATUS.building, now, createdBy, EDITION_STATUS.building)
      .run();
  } catch (err: any) {
    const message = String(err?.message || err || "");
    if (/UNIQUE|unique|constraint/i.test(message)) {
      const building = await db
        .prepare(`SELECT id FROM content_inventory_club_home_editions WHERE status = ? LIMIT 1`)
        .bind(EDITION_STATUS.building)
        .first();
      return {
        ok: false,
        error: "A Club Home edition regeneration is already in progress.",
        status: 409,
        building_edition_id: building?.id ? Number(building.id) : undefined,
      };
    }
    return { ok: false, error: message || "Edition insert failed.", status: 500 };
  }

  if (Number(insertResult?.meta?.changes ?? 0) < 1) {
    const building = await db
      .prepare(`SELECT id FROM content_inventory_club_home_editions WHERE status = ? LIMIT 1`)
      .bind(EDITION_STATUS.building)
      .first();
    return {
      ok: false,
      error: "A Club Home edition regeneration is already in progress.",
      status: 409,
      building_edition_id: building?.id ? Number(building.id) : undefined,
    };
  }

  const idRow = await db.prepare("SELECT last_insert_rowid() AS id").first();
  const editionId = Number((idRow as any)?.id || 0);
  if (!editionId) {
    return { ok: false, error: "Failed to allocate edition identity.", status: 500 };
  }

  try {
    const composed = await composeClubHomeSelection(db, new Date(), options?.env);
    if (!composed) {
      await markEditionFailed(db, editionId, "No published club_home inventory eligible for an edition.");
      return {
        ok: false,
        error: "No published club_home inventory eligible for an edition.",
        status: 400,
      };
    }

    const leadStory = composed.leadRow ? mapClubHomeStory(composed.leadRow) : null;
    const mediaFeatureMirrorsLead =
      composed.mediaFeatureRow != null && composed.leadRow != null && Number(composed.mediaFeatureRow.id) === Number(composed.leadRow.id);
    const mediaFeatureStory = mediaFeatureMirrorsLead
      ? leadStory
      : composed.mediaFeatureRow
        ? mapClubHomeStory(composed.mediaFeatureRow)
        : null;
    const mediaFeature = await resolveMediaFeature(
      db,
      mediaFeatureStory,
      options?.request ?? new Request("https://www.lougehrigfanclub.com"),
      options?.publicB2BaseUrl,
    );

    const placementRows: Array<{
      zone_id: string;
      story_id: number | null;
      position: number;
      selection_mode: string;
      feature_size: string | null;
      media_rendition: string | null;
    }> = [];

    if (composed.leadRow) {
      placementRows.push({
        zone_id: CLUB_HOME_PLACEMENT_ZONES.leadStory,
        story_id: Number(composed.leadRow.id),
        position: 0,
        selection_mode: composed.leadSelectionMode,
        feature_size: null,
        media_rendition: null,
      });
    }
    for (const [index, row] of composed.railRows.entries()) {
      placementRows.push({
        zone_id: CLUB_HOME_PLACEMENT_ZONES.storyRail,
        story_id: Number(row.id),
        position: index,
        selection_mode: composed.railPinnedStoryId === Number(row.id) ? "pinned" : "automatic",
        feature_size: null,
        media_rendition: null,
      });
    }
    if (composed.spotlightRow) {
      placementRows.push({
        zone_id: CLUB_HOME_PLACEMENT_ZONES.archiveSpotlight,
        story_id: Number(composed.spotlightRow.id),
        position: 0,
        selection_mode: composed.spotlightSelectionMode,
        feature_size: null,
        media_rendition: null,
      });
    }
    if (composed.mediaFeatureRow) {
      placementRows.push({
        zone_id: CLUB_HOME_PLACEMENT_ZONES.mediaFeature,
        story_id: Number(composed.mediaFeatureRow.id),
        position: 0,
        selection_mode: mediaFeatureMirrorsLead ? composed.leadSelectionMode : "automatic",
        feature_size: mediaFeature ? (mediaFeature.is_memorabilia ? "memorabilia" : "photo") : null,
        media_rendition: mediaFeature?.media_rendition ?? null,
      });
    }

    if (!placementRows.length) {
      await markEditionFailed(db, editionId, "Edition composition produced no placements.");
      return { ok: false, error: "Edition composition produced no placements.", status: 400 };
    }

    const completedAt = await nowIso(db);
    const storyRowsById = new Map<number, ClubHomeInventoryRow>();
    for (const candidate of [composed.leadRow, ...composed.railRows, composed.spotlightRow, composed.mediaFeatureRow]) {
      if (candidate) storyRowsById.set(Number(candidate.id), candidate);
    }
    let primaryMediaByStory = new Map<number, number>();
    try {
      const associations = await listStoryMediaAssociations(db, [...storyRowsById.keys()]);
      for (const [storyId, rows] of associations) {
        const primary = rows.find((entry) => String((entry as any).media_role || "") === "primary_image") || rows[0];
        if (primary) primaryMediaByStory.set(Number(storyId), Number((primary as any).media_id || 0));
      }
    } catch {
      primaryMediaByStory = new Map();
    }
    const featureMediaId = mediaFeature ? (MEDIA_FEATURE_IDS.get(mediaFeature) ?? null) : null;
    for (const row of placementRows) {
      const isFeatureZone = row.zone_id === CLUB_HOME_PLACEMENT_ZONES.mediaFeature;
      const storyRow = row.story_id != null ? (storyRowsById.get(Number(row.story_id)) ?? null) : null;
      const mediaId = isFeatureZone && featureMediaId ? featureMediaId : row.story_id != null ? (primaryMediaByStory.get(Number(row.story_id)) ?? null) : null;
      const snapshot = await buildPlacementSnapshot(db, storyRow, mediaId, isFeatureZone ? mediaFeature : null);
      await insertPlacementWithSnapshot(db, editionId, row, snapshot, completedAt);
    }

    await db
      .prepare(
        `UPDATE content_inventory_club_home_editions
            SET status = ?, completed_at = ?, failure_reason = NULL
          WHERE id = ? AND status = ?`,
      )
      .bind(EDITION_STATUS.ready, completedAt, editionId, EDITION_STATUS.building)
      .run();

    // Activate only after the edition is complete/valid.
    const activated = await activateEditionPointer(db, editionId, createdBy, "regenerate");
    if (!activated.ok) {
      // Leave the ready edition in place but do not steal activation from a concurrent build.
      return {
        ok: false,
        error: activated.error,
        status: activated.status,
        building_edition_id: activated.building_edition_id,
      };
    }

    const historyPlacements: PlacementHistoryRecord[] = placementRows
      .filter((row) => row.story_id != null)
      .map((row) => ({
        story_id: Number(row.story_id),
        zone_id: row.zone_id,
        section_key: CLUB_HOME_SECTION,
        selection_mode: row.selection_mode,
        edition_id: editionId,
        feature_size: row.feature_size,
        media_rendition: row.media_rendition,
        placed_at: completedAt,
      }));
    await recordPlacementHistory(db, historyPlacements);

    // Stamp each distinct placed story so the cooldown and usage fairness in the next edition see it (#4900).
    for (const storyId of new Set(historyPlacements.map((row) => row.story_id))) {
      await recordRotationFeature(db, storyId, completedAt);
    }

    const persisted = await listClubHomeEditionPlacements(db, editionId);
    return {
      ok: true,
      edition_id: editionId,
      activated: true,
      placements: persisted,
      previous_edition_id: previousEditionId,
    };
  } catch (err: any) {
    const message = String(err?.message || err || "Edition regeneration failed.");
    try {
      await markEditionFailed(db, editionId, message);
    } catch {
      // ignore secondary failure
    }
    return { ok: false, error: message, status: 500 };
  }
}

/**
 * Reactivate a prior ready edition without mutating its historical placements.
 */
export async function rollbackClubHomeEdition(
  db: any,
  editionId: number,
  options?: { activatedBy?: string },
): Promise<ClubHomeEditionMutationResult> {
  const activatedBy = String(options?.activatedBy || "admin-ui").trim() || "admin-ui";
  const targetId = Math.trunc(Number(editionId));
  if (!Number.isFinite(targetId) || targetId <= 0) {
    return { ok: false, error: "edition_id must be a positive integer.", status: 400 };
  }

  try {
    const building = await db
      .prepare(`SELECT id FROM content_inventory_club_home_editions WHERE status = ? LIMIT 1`)
      .bind(EDITION_STATUS.building)
      .first();
    if (building?.id) {
      return {
        ok: false,
        error: "Cannot rollback while an edition regeneration is in progress.",
        status: 409,
        building_edition_id: Number(building.id),
      };
    }

    const edition = await db.prepare(`SELECT id, status FROM content_inventory_club_home_editions WHERE id = ?`).bind(targetId).first();
    if (!edition) {
      return { ok: false, error: "Edition not found.", status: 404 };
    }
    if (String(edition.status) !== EDITION_STATUS.ready) {
      return {
        ok: false,
        error: "Only a completed ready edition can be reactivated.",
        status: 400,
      };
    }

    const placements = await listClubHomeEditionPlacements(db, targetId);
    if (!placements.length) {
      return {
        ok: false,
        error: "Target edition has no persisted placements and cannot be activated.",
        status: 400,
      };
    }

    const previous = await getActiveClubHomeEdition(db);
    const activated = await activateEditionPointer(db, targetId, activatedBy, "rollback");
    if (!activated.ok) {
      return {
        ok: false,
        error: activated.error,
        status: activated.status,
        building_edition_id: activated.building_edition_id,
      };
    }

    return {
      ok: true,
      edition_id: targetId,
      activated: true,
      placements,
      previous_edition_id: previous?.edition.id ?? null,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: String(err?.message || err || "Edition rollback failed."),
      status: 503,
    };
  }
}
