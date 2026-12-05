'use client';

import {
  GEHRIG_TIMELINE_EVENT_TYPE_LABELS,
  formatGehrigTimelineWhen,
  type GehrigMilestone,
  useGehrigTimeline,
} from './useGehrigTimeline';
import { clubHomeMutedText } from './clubHomeStyles';
import styles from './GehrigTimelineFull.module.css';

const TONE_CLASS = [styles.tone0, styles.tone1, styles.tone2, styles.tone3] as const;

function yearTabLabel(entry: GehrigMilestone): string {
  if (entry.year != null) return String(entry.year);
  if (entry.event_date && /^\d{4}/.test(entry.event_date)) return entry.event_date.slice(0, 4);
  return '—';
}

/** Every timeline entry with its type, narrative and source link (the `/fanclub/timeline` page body). */
export default function GehrigTimelineFull() {
  const { items, error } = useGehrigTimeline();

  if (error) return <p style={{ ...clubHomeMutedText, margin: 0 }}>{error}</p>;
  if (items === null) return <p style={{ ...clubHomeMutedText, margin: 0 }}>Loading timeline.</p>;
  if (items.length === 0) return <p style={{ ...clubHomeMutedText, margin: 0 }}>No timeline entries are available yet.</p>;

  return (
    <div className={styles.wrap}>
      <span className={`${styles.cap} ${styles.capTop}`} aria-hidden="true" />
      <ol aria-label="Full Gehrig timeline" className={styles.timeline}>
        {items.map((entry, index) => {
          const typeLabel = entry.event_type ? GEHRIG_TIMELINE_EVENT_TYPE_LABELS[entry.event_type] ?? null : null;
          const narrative = entry.detail_body ?? entry.description;
          const sideClass = index % 2 === 0 ? styles.left : styles.right;
          const toneClass = TONE_CLASS[index % 4];

          return (
            <li key={entry.id} className={`${styles.item} ${sideClass} ${toneClass}`}>
              <article className={styles.card}>
                <span className={styles.yearTab} aria-hidden="true">
                  {yearTabLabel(entry)}
                </span>
                <div className={styles.cardBody}>
                  <p className={styles.title}>
                    {formatGehrigTimelineWhen(entry)}: {entry.title}
                    {typeLabel ? <span className={styles.typeLabel}> · {typeLabel}</span> : null}
                  </p>
                  {narrative ? <p className={styles.narrative}>{narrative}</p> : null}
                  {entry.source_url ? (
                    <a href={entry.source_url} target="_blank" rel="noreferrer" className={styles.source}>
                      Source
                    </a>
                  ) : null}
                </div>
                <span className={styles.arrow} aria-hidden="true" />
              </article>
              <span className={styles.connector} aria-hidden="true" />
              <span className={styles.node} aria-hidden="true" />
            </li>
          );
        })}
      </ol>
      <span className={`${styles.cap} ${styles.capBottom}`} aria-hidden="true" />
    </div>
  );
}
