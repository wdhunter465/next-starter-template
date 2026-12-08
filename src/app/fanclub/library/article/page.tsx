'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import ClubHomePhotoButton, { clubHomeFullPhotoUrl } from '@/components/fanclub/ClubHomePhotoLightbox';
import { useMemberSession } from '@/hooks/useMemberSession';
import { clubHomeLibraryHref } from '@/lib/clubHomeApi';
import styles from './page.module.css';

type ArticleImage = {
  url: string;
  alt: string;
  credit_line?: string | null;
  source_name?: string | null;
  media_id?: number | null;
};

type ArticleStory = {
  id: number;
  title: string | null;
  content?: string | null;
  description?: string | null;
  author?: string | null;
  year?: number | null;
  created_at?: string | null;
  source_name?: string | null;
  source_url?: string | null;
  image?: ArticleImage | null;
};

type Neighbor = { id: number; title: string | null } | null;

function isSafeHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export default function LibraryArticlePage() {
  const searchParams = useSearchParams();
  const rawId = searchParams.get('id');
  const storyId = rawId && /^\d+$/.test(rawId) ? Number(rawId) : null;
  const { isLoading, isAuthenticated } = useMemberSession({ redirectTo: '/' });
  const [story, setStory] = useState<ArticleStory | null>(null);
  const [previous, setPrevious] = useState<Neighbor>(null);
  const [next, setNext] = useState<Neighbor>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    if (!storyId) {
      setNotFound(true);
      setStory(null);
      return;
    }

    let alive = true;
    (async () => {
      setLoading(true);
      setMessage('');
      setNotFound(false);
      setImageFailed(false);
      try {
        const res = await fetch(`/api/fanclub/library?id=${storyId}`, {
          credentials: 'include',
          cache: 'no-store',
        });
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok || !data?.ok) {
          setStory(null);
          setPrevious(null);
          setNext(null);
          setMessage(data?.error || 'Unable to load this story right now.');
          return;
        }
        if (!data.story || data.not_found) {
          setStory(null);
          setPrevious(null);
          setNext(null);
          setNotFound(true);
          return;
        }
        setStory(data.story as ArticleStory);
        setPrevious((data.previous as Neighbor) || null);
        setNext((data.next as Neighbor) || null);
      } catch {
        if (!alive) return;
        setStory(null);
        setMessage('Unable to load this story right now.');
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [isLoading, isAuthenticated, storyId]);

  if (isLoading || !isAuthenticated) {
    return null;
  }

  if (notFound) {
    return (
      <main className={styles.main}>
        <nav className={styles.nav} aria-label="Library article">
          <Link href="/fanclub/library/">Browse the Library</Link>
          <Link href="/fanclub/">Back to Club Home</Link>
        </nav>
        <h1 className={styles.title}>Story not found</h1>
        <p className={styles.message}>
          That story is missing or not published for members. Browse the Library for current entries.
        </p>
        <p className={styles.message}>
          <Link href="/fanclub/library/">Browse the Library</Link>
        </p>
      </main>
    );
  }

  const meta = story
    ? [
        story.author ? `Credit: ${story.author}` : null,
        story.source_name ? `Source: ${story.source_name}` : null,
        story.year ? String(story.year) : null,
        story.created_at ? story.created_at.slice(0, 10) : null,
      ]
        .filter(Boolean)
        .join(' • ')
    : '';

  return (
    <main className={styles.main}>
      <nav className={styles.nav} aria-label="Library article">
        <Link href="/fanclub/">Back to Club Home</Link>
        <Link href="/fanclub/library/">Browse the Library</Link>
      </nav>

      {loading ? <p className={styles.message}>Loading…</p> : null}
      {message ? <p className={styles.message}>{message}</p> : null}

      {story ? (
        <article>
          <h1 className={styles.title}>{story.title || 'Untitled story'}</h1>
          {meta ? <p className={styles.meta}>{meta}</p> : null}

          {story.image?.url && !imageFailed ? (
            <figure className={styles.figure}>
              <ClubHomePhotoButton
                photo={{
                  // Prefer same-origin photo-media so the preview is not a raw B2/rendition URL (#5761).
                  previewUrl: clubHomeFullPhotoUrl(story.image.media_id, story.image.url),
                  mediaId: story.image.media_id,
                  alt: story.image.alt || story.title || 'Library photo',
                  credit: story.image.credit_line,
                  sourceName: story.image.source_name,
                }}
                style={{ width: '100%' }}
                imgStyle={{ width: '100%', height: 'auto', display: 'block', borderRadius: 8 }}
                onPreviewError={() => setImageFailed(true)}
              />
              {(story.image.credit_line || story.image.source_name) && (
                <figcaption className={styles.credit}>
                  {[story.image.credit_line ? `Credit: ${story.image.credit_line}` : null, story.image.source_name ? `Source: ${story.image.source_name}` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </figcaption>
              )}
            </figure>
          ) : null}

          <p className={styles.body}>{story.content || story.description || 'No description available yet.'}</p>

          {isSafeHttpUrl(story.source_url) ? (
            <p className={styles.source}>
              <a href={story.source_url} rel="noopener noreferrer" target="_blank">
                Bibliographic source
              </a>
            </p>
          ) : null}

          <nav className={styles.pager} aria-label="Next in the Library">
            {previous ? (
              <Link href={clubHomeLibraryHref(previous.id)}>
                Previous: {previous.title || `Story #${previous.id}`}
              </Link>
            ) : (
              <span className={styles.pagerMuted}>Previous</span>
            )}
            {next ? (
              <Link href={clubHomeLibraryHref(next.id)}>Next in the Library: {next.title || `Story #${next.id}`}</Link>
            ) : (
              <span className={styles.pagerMuted}>Next in the Library</span>
            )}
          </nav>
        </article>
      ) : null}
    </main>
  );
}
