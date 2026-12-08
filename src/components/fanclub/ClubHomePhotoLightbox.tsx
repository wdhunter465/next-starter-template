'use client';

// Club Home full-size picture open (#5748). Reuses yet-another-react-lightbox
// (same stack as the unused PhotoLightboxGrid prototype, #3164). Zone
// renditions stay on the page; full-size loads only when the lightbox opens,
// via the same-origin photo route (#5686).

import { useRef, useState, type CSSProperties } from 'react';
import Lightbox from 'yet-another-react-lightbox';
import Captions from 'yet-another-react-lightbox/plugins/captions';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import 'yet-another-react-lightbox/styles.css';
import 'yet-another-react-lightbox/plugins/captions.css';

export type ClubHomeLightboxPhoto = {
  previewUrl: string;
  mediaId?: number | null;
  alt: string;
  credit?: string | null;
  sourceName?: string | null;
};

/** Same-origin full-size address, or the zone preview when no photos.id is known. */
export function clubHomeFullPhotoUrl(mediaId: number | null | undefined, fallbackUrl: string): string {
  const n = Number(mediaId);
  if (Number.isInteger(n) && n > 0) return `/api/photo-media/${n}`;
  return fallbackUrl;
}

export function clubHomeLightboxCaption(credit?: string | null, sourceName?: string | null): string {
  const parts: string[] = [];
  if (credit?.trim()) parts.push(`Credit: ${credit.trim()}`);
  if (sourceName?.trim()) parts.push(`Source: ${sourceName.trim()}`);
  return parts.join(' · ');
}

type ClubHomePhotoButtonProps = {
  photo: ClubHomeLightboxPhoto;
  style?: CSSProperties;
  imgStyle?: CSSProperties;
  /** When the preview image fails to load (e.g. bad CDN URL), hide the frame instead of a broken icon (#5761). */
  onPreviewError?: () => void;
};

/** Clickable Club Home picture that opens a single-slide full-size lightbox. */
export default function ClubHomePhotoButton({ photo, style, imgStyle, onPreviewError }: ClubHomePhotoButtonProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const caption = clubHomeLightboxCaption(photo.credit, photo.sourceName);
  // Build the full-size slide only while open so the browser does not prefetch
  // /api/photo-media on page load (#5748 acceptance: load on open only).
  const slides = open
    ? [
        {
          src: clubHomeFullPhotoUrl(photo.mediaId, photo.previewUrl),
          alt: photo.alt,
          title: photo.alt,
          description: caption || undefined,
        },
      ]
    : [];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`View full-size: ${photo.alt}`}
        data-testid="club-home-photo-open"
        style={{
          display: 'block',
          padding: 0,
          margin: 0,
          border: 'none',
          background: 'transparent',
          cursor: 'zoom-in',
          ...style,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.previewUrl} alt={photo.alt} style={imgStyle} onError={onPreviewError} />
      </button>
      <Lightbox
        open={open}
        close={() => {
          setOpen(false);
          queueMicrotask(() => buttonRef.current?.focus());
        }}
        index={0}
        slides={slides}
        plugins={[Zoom, Captions]}
        carousel={{ finite: true }}
        render={{
          buttonPrev: () => null,
          buttonNext: () => null,
        }}
      />
    </>
  );
}
