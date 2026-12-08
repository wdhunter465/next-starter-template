'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { apiGet } from '@/lib/api';
import styles from './FriendsOfFanClub.module.css';

type Friend = {
  id: number;
  name: string;
  kind: string;
  url?: string | null;
  blurb?: string | null;
  detail?: string | null;
  photo_url?: string | null;
};

const SOCIETY_BLURB = 'A nonprofit foundation, established in 1946';
const SOCIETY_DETAIL =
  "A private 501(c)(3) foundation, established in 1946 and founded by Lou Gehrig's physician, Dr. Caldwell B. Esselstyn. It supports public health education, disease prevention, and medical research, and holds the rights to Gehrig's name, image, voice, words, and signature.";

const DEFAULT_FRIENDS: Friend[] = [
  {
    id: -1,
    name: 'Live Like Lou Foundation',
    kind: 'Friend',
    url: 'https://www.livelikelou.org',
    blurb: 'Supporting ALS awareness and impact through community action.',
    photo_url: null,
  },
  {
    id: -2,
    name: 'ALS Cure Project',
    kind: 'Friend',
    url: 'https://www.ALSCure.org',
    blurb: 'Accelerating ALS research and funding the path to a cure.',
    photo_url: null,
  },
  {
    id: -3,
    name: 'They Played In Color',
    kind: 'Friend',
    url: 'https://www.theyplayedincolor.com/',
    blurb: 'Preserving and sharing baseball history with depth and accuracy.',
    photo_url: null,
  },
  {
    id: -4,
    name: 'Phi Delta Theta — Lou Gehrig Award',
    kind: 'Friend',
    url: 'https://museum.phideltatheta.org/lou-gehrig-award/',
    blurb: 'Honoring collegiate baseball players who exemplify Gehrig’s character on and off the field.',
    photo_url: null,
  },
  {
    id: -5,
    name: 'I AM ALS',
    kind: 'Friend',
    url: 'https://www.iamals.org/',
    blurb: 'A community-driven organization fighting to end ALS through advocacy, research, and support.',
    photo_url: null,
  },
  {
    id: -6,
    name: 'The Lou Gehrig Society',
    kind: 'Friend',
    url: 'https://www.thelougehrigsociety.org/',
    blurb: SOCIETY_BLURB,
    detail: SOCIETY_DETAIL,
    photo_url: null,
  },
];

export default function FriendsOfFanClub() {
  // Show partner defaults in static HTML; refresh from API after mount (#3305).
  const [items, setItems] = useState<Friend[]>(DEFAULT_FRIENDS);
  const [openDetailId, setOpenDetailId] = useState<number | null>(null);
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        const data = await apiGet<{ ok: boolean; items: Friend[] }>(`/api/friends/list?surface=homepage`);
        if (!alive) return;

        const list = Array.isArray(data.items) && data.items.length > 0 ? data.items : DEFAULT_FRIENDS;
        setItems(list);
      } catch {
        if (alive) setItems(DEFAULT_FRIENDS);
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  const openFriend = openDetailId === null ? null : items.find((f) => f.id === openDetailId) ?? null;
  const dialogOpen = Boolean(openFriend?.detail);

  useEffect(() => {
    if (!dialogOpen) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      previousFocusRef.current?.focus?.();
    };
  }, [dialogOpen]);

  useEffect(() => {
    if (!dialogOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpenDetailId(null);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [dialogOpen]);

  return (
    <section className={styles.friends}>
      <h2 className="section-title">Friends of the Fan Club</h2>

      <div className={styles.grid}>
        {items.map((f) => {
          const hasDetail = Boolean(f.detail && String(f.detail).trim());
          return (
            <article key={f.id} className={styles.card}>
              <div className={`${styles.media} ${f.photo_url ? '' : styles.mediaBare}`}>
                {f.photo_url ? (
                  <img className={styles.logoImg} src={f.photo_url} alt={f.name} />
                ) : (
                  <span aria-hidden="true">Friend</span>
                )}
              </div>

              <div className={styles.cardBody}>
                <p className={styles.kind}>{f.kind}</p>
                <h3 className={styles.name}>{f.name}</h3>
                <p className={styles.blurb}>{f.blurb || `Learn more about our ${f.kind.toLowerCase()} community.`}</p>
                {hasDetail ? (
                  <button
                    type="button"
                    className={styles.detailOpen}
                    onClick={() => setOpenDetailId(f.id)}
                    aria-haspopup="dialog"
                  >
                    More about {f.name}
                  </button>
                ) : null}
              </div>

              <div className={styles.cta}>
                {f.url ? (
                  <a
                    className={styles.ctaLink}
                    href={f.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                  >
                    Visit {f.name}
                  </a>
                ) : (
                  <span className={styles.ctaMuted}>Link coming soon</span>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {dialogOpen && openFriend?.detail ? (
        <div
          className={styles.detailBackdrop}
          role="presentation"
          onClick={() => setOpenDetailId(null)}
        >
          <div
            className={styles.detailDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.detailHeader}>
              <h3 id={titleId} className={styles.detailTitle}>
                {openFriend.name}
              </h3>
              <button
                ref={closeRef}
                type="button"
                className={styles.detailClose}
                onClick={() => setOpenDetailId(null)}
              >
                Close
              </button>
            </div>
            <p className={styles.detailBody}>{openFriend.detail}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
