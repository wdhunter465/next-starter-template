import Link from 'next/link';
import { clubHomeLibraryHref, type ClubHomeStory } from '@/lib/clubHomeApi';
import ClubHomePhotoButton from './ClubHomePhotoLightbox';
import { clubHomeMutedText, clubHomeSectionCard, clubHomeSectionTitle, clubHomeStoryThumbImage } from './clubHomeStyles';

type ClubHomeArchiveSpotlightProps = {
  story?: ClubHomeStory | null;
};

export default function ClubHomeArchiveSpotlight({ story }: ClubHomeArchiveSpotlightProps) {
  const hasStory = Boolean(story?.headline || story?.summary);
  const href = clubHomeLibraryHref(story?.id);
  const image = story?.image;

  return (
    <section aria-label="Archive spotlight" style={clubHomeSectionCard}>
      <h2 style={clubHomeSectionTitle}>Archive Spotlight</h2>
      {hasStory ? (
        <>
          <div style={{ display: 'flex', gap: 10 }}>
            {image ? (
              <ClubHomePhotoButton
                photo={{
                  previewUrl: image.url,
                  mediaId: image.media_id,
                  alt: image.alt,
                  credit: image.credit_line || story?.credit,
                  sourceName: image.source_name || story?.source_name,
                }}
                style={{ flex: '0 0 auto' }}
                imgStyle={clubHomeStoryThumbImage()}
              />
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
