import Link from 'next/link';
import { clubHomeMutedText, clubHomeSectionCard, clubHomeSectionTitle, clubHomeStoryThumbImage } from './clubHomeStyles';
import type { ClubHomeStory } from '@/lib/clubHomeApi';

type ClubHomeArchiveSpotlightProps = {
  story?: ClubHomeStory | null;
};

function libraryStoryHref(storyId?: number | null): string {
  const id = Number(storyId);
  if (!Number.isFinite(id) || id <= 0) return '/fanclub/library';
  return `/fanclub/library?story=${Math.trunc(id)}`;
}

export default function ClubHomeArchiveSpotlight({ story }: ClubHomeArchiveSpotlightProps) {
  const hasStory = Boolean(story?.headline || story?.summary);
  const href = libraryStoryHref(story?.id);

  return (
    <section aria-label="Archive spotlight" style={clubHomeSectionCard}>
      <h2 style={clubHomeSectionTitle}>Archive Spotlight</h2>
      {hasStory ? (
        <>
          <div style={{ display: 'flex', gap: 10 }}>
            {story?.image ? (
              <img src={story.image.url} alt={story.image.alt} style={clubHomeStoryThumbImage()} />
            ) : null}
            <div style={{ minWidth: 0 }}>
              <h3 style={{ margin: '0 0 8px 0', fontSize: 18, lineHeight: 1.35 }}>
                <Link href={href} style={{ color: 'inherit', textDecoration: 'none' }}>
                  {story?.headline || story?.title || 'Archive highlight'}
                </Link>
              </h3>
              {story?.summary ? <p style={clubHomeMutedText}>{story.summary}</p> : null}
            </div>
          </div>
          {(story?.credit || story?.source_name) && (
            <p style={{ ...clubHomeMutedText, marginTop: 8, fontSize: 13 }}>
              {story.credit ? `Credit: ${story.credit}` : null}
              {story.credit && story.source_name ? ' · ' : null}
              {story.source_name ? `Source: ${story.source_name}` : null}
            </p>
          )}
        </>
      ) : (
        <p style={{ ...clubHomeMutedText, marginBottom: 12 }}>
          Anniversary and tag-driven highlights from the Gehrig archive will appear here. Browse the library for current
          stories.
        </p>
      )}
      <Link href={href} style={{ fontWeight: 600 }}>
        Explore the Gehrig Library
      </Link>
    </section>
  );
}
