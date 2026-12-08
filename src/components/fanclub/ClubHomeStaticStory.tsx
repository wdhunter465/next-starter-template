import Link from 'next/link';
import ClubHomePhotoButton from './ClubHomePhotoLightbox';
import {
  clubHomeColors,
  clubHomeHeadlineFontFamily,
  clubHomeMutedText,
  clubHomePhotoPlaceholder,
  clubHomeSectionCard,
  clubHomeSectionTitle,
  clubHomeStoryHeroImage,
  clubHomeStoryThumbImage,
} from './clubHomeStyles';

type ClubHomeStaticStoryImage = {
  url: string;
  alt: string;
  media_id?: number | null;
  credit_line?: string | null;
  source_name?: string | null;
};

type ClubHomeStaticStoryProps = {
  title: string;
  headline: string;
  summary: string;
  ariaLabel: string;
  compact?: boolean;
  /** No section title or heavy top rule: for a card nested inside a section that already has both (#5072). */
  bare?: boolean;
  credit?: string | null;
  sourceName?: string | null;
  /** Zone-sized image for this posting space — large hero framing when !compact, a small thumbnail when compact (#4180). */
  image?: ClubHomeStaticStoryImage | null;
  /** Optional Library deep link for this story (#5747). */
  href?: string | null;
};

/** Splits a summary into a dek (first sentence) and body, for the lead story's dual-headline treatment. */
function splitDek(summary: string): { dek: string; body: string } {
  if (!summary) return { dek: '', body: '' };
  const match = summary.match(/^(.+?[.!?])\s+([\s\S]+)$/);
  if (!match) return { dek: summary, body: '' };
  return { dek: match[1], body: match[2] };
}

export default function ClubHomeStaticStory({
  title,
  headline,
  summary,
  ariaLabel,
  compact = false,
  bare = false,
  credit,
  sourceName,
  image,
  href,
}: ClubHomeStaticStoryProps) {
  const { dek, body } = compact ? { dek: '', body: summary } : splitDek(summary);
  const linkHref = href && href.trim() ? href.trim() : null;
  const photoCredit = image?.credit_line || credit || null;
  const photoSource = image?.source_name || sourceName || null;

  const headlineNode = linkHref ? (
    <Link href={linkHref} style={{ color: 'inherit', textDecoration: 'none' }}>
      {headline}
    </Link>
  ) : (
    headline
  );

  const headlineBlock = (
    <>
      <h3
        style={{
          margin: '0 0 8px 0',
          fontFamily: clubHomeHeadlineFontFamily,
          fontWeight: compact ? 600 : 900,
          fontSize: compact ? 16 : 36,
          lineHeight: compact ? 1.3 : 1.08,
          color: clubHomeColors.navy,
        }}
      >
        {headlineNode}
      </h3>
      {dek ? (
        <p
          style={{
            fontFamily: clubHomeHeadlineFontFamily,
            fontStyle: 'italic',
            fontWeight: 600,
            fontSize: 17,
            lineHeight: 1.4,
            margin: '0 0 10px 0',
            color: clubHomeColors.accent,
          }}
        >
          {dek}
        </p>
      ) : null}
      {body ? <p style={clubHomeMutedText}>{body}</p> : null}
    </>
  );

  const photo = image
    ? {
        previewUrl: image.url,
        mediaId: image.media_id,
        alt: image.alt,
        credit: photoCredit,
        sourceName: photoSource,
      }
    : null;

  const hero = !compact ? (
    photo ? (
      <ClubHomePhotoButton photo={photo} style={{ marginBottom: 14 }} imgStyle={clubHomeStoryHeroImage} />
    ) : (
      <div aria-hidden="true" style={{ ...clubHomePhotoPlaceholder(300), marginBottom: 14 }}>
        [ Photo — {headline || 'Club Home lead story'} ]
      </div>
    )
  ) : null;

  return (
    <article aria-label={ariaLabel} style={bare ? undefined : clubHomeSectionCard}>
      {bare ? null : <h2 style={{ ...clubHomeSectionTitle, fontSize: compact ? 12 : 13 }}>{title}</h2>}
      {hero}
      {compact && photo ? (
        <div style={{ display: 'flex', gap: 10, marginBottom: 4 }}>
          <ClubHomePhotoButton photo={photo} style={{ flex: '0 0 auto' }} imgStyle={clubHomeStoryThumbImage()} />
          <div style={{ minWidth: 0 }}>{headlineBlock}</div>
        </div>
      ) : (
        headlineBlock
      )}
      {(credit || sourceName) && (
        <p style={{ ...clubHomeMutedText, marginTop: 8, fontSize: 13, fontStyle: 'italic' }}>
          {credit ? `Credit: ${credit}` : null}
          {credit && sourceName ? ' · ' : null}
          {sourceName ? `Source: ${sourceName}` : null}
        </p>
      )}
    </article>
  );
}
