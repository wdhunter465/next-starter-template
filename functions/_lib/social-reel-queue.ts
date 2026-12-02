// The reviewed Thursday reel queue (data/social-reel-queue.json, #5603 contract) as the site sees it.
// A reel's MP4 is public only once it is approved and its publish time has arrived (#5605).
// The render job may read photo keys for approved reels due within a forward window.

import queue from "../../data/social-reel-queue.json";

export type SocialReelPlatform = "facebook" | "instagram" | "x";
export type SocialReelPhotoPost = "also" | "replace";
export type SocialReelStatus = "draft" | "approved";

export type SocialReel = {
  id: string;
  publish_at: string;
  theme: string;
  caption: string;
  photo_ids: number[];
  alt_texts: string[];
  seconds_per_photo: number;
  platforms: SocialReelPlatform[];
  photo_post: SocialReelPhotoPost;
  status: SocialReelStatus;
};

export type SocialReelQueueFile = {
  _comment?: string;
  reels: SocialReel[];
};

/** B2 object key for a reel's rendered MP4. Only this key is ever streamed by the video route. */
export function reelVideoObjectKey(reelId: string): string {
  return `social-reels/${reelId}.mp4`;
}

let queueOverride: SocialReelQueueFile | null = null;

/** Test-only: replace the imported queue with a fixture until #5603 lands durable content. */
export function setReelQueueForTests(next: SocialReelQueueFile | null): void {
  queueOverride = next;
}

function queueFile(): SocialReelQueueFile {
  return queueOverride ?? (queue as SocialReelQueueFile);
}

export function allReels(): SocialReel[] {
  return queueFile().reels ?? [];
}

export function findReel(id: string): SocialReel | null {
  return allReels().find((r) => r.id === id) ?? null;
}

/** Approved and its publish time has arrived. Nothing is public before that. */
export function isReelPublished(reel: SocialReel, now: number = Date.now()): boolean {
  const at = Date.parse(reel.publish_at);
  return reel.status === "approved" && !Number.isNaN(at) && now >= at;
}

/** Approved reels whose publish time has arrived. */
export function selectDueReels(reels: SocialReel[] = allReels(), now: number = Date.now()): SocialReel[] {
  return reels.filter((r) => isReelPublished(r, now));
}

/**
 * Approved reels the render job may still build: publish_at is within the next
 * `hours`, or it has passed and is still inside `latenessHours` (same window as
 * selectRenderableReels in scripts/ops/social-reel-queue.mjs, #5610).
 */
export function selectRenderableReels(
  reels: SocialReel[] = allReels(),
  now: number = Date.now(),
  hours: number = 48,
  latenessHours: number = 4,
): SocialReel[] {
  const ahead = hours * 60 * 60 * 1000;
  const late = latenessHours * 60 * 60 * 1000;
  return reels.filter((r) => {
    if (r.status !== "approved") return false;
    const at = Date.parse(r.publish_at);
    return !Number.isNaN(at) && at - now <= ahead && now - at <= late;
  });
}

/** True when this reel is approved and inside the render window (for sources). */
export function isReelRenderable(
  reel: SocialReel,
  now: number = Date.now(),
  hours: number = 48,
  latenessHours: number = 4,
): boolean {
  return selectRenderableReels([reel], now, hours, latenessHours).length === 1;
}
