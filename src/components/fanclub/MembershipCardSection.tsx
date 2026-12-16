'use client';

import { useEffect, useState } from 'react';
import ClubHomePhotoButton from './ClubHomePhotoLightbox';
import { clubHomeMutedText, clubHomeSectionCard, clubHomeSectionTitle } from './clubHomeStyles';
import styles from './MembershipCardSection.module.css';

type MemberCardContent = {
  id: number;
  title: string | null;
  body_md: string | null;
  updated_at: string | null;
};

export default function MembershipCardSection() {
  const [content, setContent] = useState<MemberCardContent | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setMessage('');
      try {
        const res = await fetch('/api/content/membercard', { credentials: 'include' });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data?.ok) {
          setMessage(data?.error || 'Unable to load membership card content.');
          setContent(null);
          return;
        }
        setContent(data.content || null);
      } catch {
        if (cancelled) return;
        setMessage('Unable to load membership card content.');
        setContent(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section id="membership-card" aria-label="Membership card section" style={clubHomeSectionCard}>
      <h2 style={clubHomeSectionTitle}>{content?.title || 'Membership Card'}</h2>
      <p style={{ ...clubHomeMutedText, whiteSpace: 'pre-wrap' }}>
        {content?.body_md ||
          'Your membership card is a digital keepsake. Save the front and back card images below for personal use and sharing.'}
      </p>

      {loading ? <p style={clubHomeMutedText}>Loading membership card…</p> : null}
      {message ? <p style={{ ...clubHomeMutedText, color: '#8a1f1f' }}>{message}</p> : null}

      <div className={styles.figures}>
        <figure className={styles.figure}>
          {/* Opens full size in the shared lightbox; the card print is only readable enlarged (#6126). */}
          <ClubHomePhotoButton photo={{ previewUrl: '/membercard-front.png', alt: 'Membership card - front' }} />
          <figcaption className={styles.caption}>Front</figcaption>
        </figure>
        <figure className={styles.figure}>
          <ClubHomePhotoButton photo={{ previewUrl: '/membercard-back.png', alt: 'Membership card - back' }} />
          <figcaption className={styles.caption}>Back</figcaption>
        </figure>
      </div>
    </section>
  );
}
