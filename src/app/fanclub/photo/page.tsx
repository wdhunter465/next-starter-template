'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useMemberSession } from '@/hooks/useMemberSession';
import { memberFacingTags, isInternalPhotoTag } from '@/lib/photoTags';
import { buildFanclubPhotoDetailHref, buildFanclubPhotoListApiUrl } from '@/lib/fanclubApi';
import { fanclubThreeColumnGridClassName } from '@/components/fanclub/fanclubGridStyles';
import PhotoDetailPanel, { type PhotoDetailItem } from '@/components/fanclub/PhotoDetailPanel';

type PhotoItem = PhotoDetailItem;

// Server page size (functions/api/fanclub/photos.ts). Client reads page_size from the response.
const PAGE_SIZE = 24;

const pillBase: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 999,
  border: '1px solid rgba(255,255,255,0.18)',
  background: 'rgba(255,255,255,0.06)',
  cursor: 'pointer',
  fontSize: 13,
};

const pillActive: React.CSSProperties = {
  ...pillBase,
  background: 'var(--lgfc-blue, #0033cc)',
  borderColor: 'var(--lgfc-blue, #0033cc)',
  color: 'var(--lgfc-bg-card)',
};

function readIdFromLocation(): number | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('id');
  const id = Number(raw);
  return Number.isFinite(id) && id > 0 ? Math.trunc(id) : null;
}

export default function FanclubPhotoGalleryPage() {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [query, setQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [submittedTags, setSubmittedTags] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [activeId, setActiveId] = useState<number | null>(null);
  const { isLoading, isAuthenticated } = useMemberSession({ redirectTo: '/' });

  const loadTags = useCallback(async () => {
    try {
      const res = await fetch('/api/fanclub/photos/tags', { credentials: 'include', cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.ok && Array.isArray(json.tags)) {
        setAvailableTags(
          json.tags.filter((tag: unknown) => typeof tag === 'string' && tag.trim() && !isInternalPhotoTag(tag)),
        );
      }
    } catch {
      setAvailableTags([]);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const res = await fetch(
        buildFanclubPhotoListApiUrl({
          limit: PAGE_SIZE,
          offset: page > 1 ? (page - 1) * PAGE_SIZE : undefined,
          q: submittedQuery,
          tags: submittedTags,
        }),
        {
          credentials: 'include',
          cache: 'no-store',
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'list_failed');
      setItems(json.items || []);
      setTotal(Number(json.total) || 0);
      setPageSize(Number(json.page_size) > 0 ? Number(json.page_size) : PAGE_SIZE);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(msg);
    } finally {
      setLoading(false);
    }
  }, [submittedQuery, submittedTags, page]);

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      loadTags();
    }
  }, [isLoading, isAuthenticated, loadTags]);

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      load();
    }
  }, [isLoading, isAuthenticated, load, refreshKey]);

  useEffect(() => {
    setActiveId(readIdFromLocation());
    function onPopState() {
      setActiveId(readIdFromLocation());
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openDetail = useCallback((id: number) => {
    setActiveId(id);
    const href = buildFanclubPhotoDetailHref(id);
    window.history.pushState({ photoId: id }, '', href);
  }, []);

  const closeDetail = useCallback(() => {
    setActiveId(null);
    // replaceState, not pushState: closing shouldn't add a history entry, or
    // Back would just land on the still-`?id=`-bearing entry and reopen the panel.
    window.history.replaceState({}, '', '/fanclub/photo');
  }, []);

  const navigateDetail = useCallback((id: number) => {
    setActiveId(id);
    window.history.replaceState({ photoId: id }, '', buildFanclubPhotoDetailHref(id));
  }, []);

  const tagCsv = useMemo(() => selectedTags.join(','), [selectedTags]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize) || 1);
  const rangeStart = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = total === 0 ? 0 : Math.min(page * pageSize, total);
  const goToPage = useCallback((next: number) => {
    setPage(next);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0 });
    }
  }, []);
  const unavailable = Boolean(activeId && !loading && !items.some((item) => item.id === activeId));

  if (isLoading || !isAuthenticated) {
    return null;
  }

  return (
    <main style={{ maxWidth: 1100, margin: '0 auto', padding: '28px 16px' }}>
      <h1 style={{ margin: '0 0 8px 0' }}>Photo Gallery</h1>
      <p style={{ marginTop: 0, opacity: 0.85 }}>
        Browse member-only photos. Use search and tags to narrow the archive. Open any photo for attribution and keyboard navigation.
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSubmittedQuery(query);
          setSubmittedTags(tagCsv);
          setPage(1);
          setRefreshKey((value) => value + 1);
        }}
        style={{ marginTop: 14, padding: 14, borderRadius: 16, border: '1px solid rgba(255,255,255,0.14)' }}
      >
        <label style={{ display: 'grid', gap: 6 }}>
          Search
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search photos…"
            style={{ padding: 10, borderRadius: 10, border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(0,0,0,0.2)' }}
          />
        </label>

        {availableTags.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 13, opacity: 0.85, marginBottom: 8 }}>Tag filters</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              aria-pressed={selectedTags.length === 0}
              style={selectedTags.length === 0 ? pillActive : pillBase}
              onClick={() => setSelectedTags([])}
            >
              All
            </button>
            {availableTags.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={active}
                  style={active ? pillActive : pillBase}
                  onClick={() => {
                    setSelectedTags((current) =>
                      current.includes(tag) ? current.filter((value) => value !== tag) : [...current, tag],
                    );
                  }}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>
        )}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <button
            type="submit"
            style={{ padding: '10px 14px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(255,255,255,0.08)', cursor: 'pointer' }}
          >
            Apply filters
          </button>
        </div>
      </form>

      {loading && <p style={{ opacity: 0.85 }}>Loading…</p>}
      {err && <p style={{ color: 'salmon' }}>Unable to load member photos right now. {err}</p>}

      {!loading && !err && (
        <div className={fanclubThreeColumnGridClassName} style={{ marginTop: 14 }} data-testid="photo-thumbnail-grid">
          {items.map((p) => {
            const photoUrl = p.thumbnail_url || p.url;
            const title = p.title || p.description || `Photo #${p.id}`;
            const credit = p.credit_line || p.uploaded_by || null;
            const visibleTags = memberFacingTags(p.tags);

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => openDetail(p.id)}
                aria-label={`Open ${title}`}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  borderRadius: 16,
                  border: '1px solid rgba(255,255,255,0.12)',
                  overflow: 'hidden',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                <div style={{ aspectRatio: '4/3', background: 'rgba(255,255,255,0.04)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {photoUrl ? (
                    <img src={photoUrl} alt={title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <span style={{ opacity: 0.75, fontSize: 13, padding: 10 }}>Photo media unavailable</span>
                  )}
                </div>
                <div style={{ padding: 12 }}>
                  <div style={{ fontWeight: 600 }}>{title}</div>
                  {p.description && p.description !== title ? <p style={{ margin: '8px 0 0', opacity: 0.85 }}>{p.description}</p> : null}
                  {visibleTags.length > 0 ? <div style={{ marginTop: 8, opacity: 0.72, fontSize: 13 }}>Tags: {visibleTags.join(', ')}</div> : null}
                  {credit ? <div style={{ marginTop: 6, opacity: 0.72, fontSize: 13 }}>Credit: {credit}</div> : null}
                </div>
              </button>
            );
          })}
          {items.length === 0 && (
            <div style={{ gridColumn: '1 / -1', padding: 14, borderRadius: 14, border: '1px solid rgba(255,255,255,0.12)', opacity: 0.85 }}>
              No photos match your search.
            </div>
          )}
        </div>
      )}

      {!loading && !err && total > 0 && (
        <nav
          aria-label="Photo pages"
          data-testid="photo-pager"
          style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', marginTop: 18 }}
        >
          <button type="button" style={pillBase} disabled={page <= 1 || totalPages <= 1} onClick={() => goToPage(page - 1)}>
            Previous
          </button>
          <span aria-live="polite">
            Showing {rangeStart} to {rangeEnd} of {total} photos
          </span>
          <button type="button" style={pillBase} disabled={page >= totalPages || totalPages <= 1} onClick={() => goToPage(page + 1)}>
            Next
          </button>
        </nav>
      )}

      <p style={{ marginTop: 18, opacity: 0.9 }}>
        Have a photo to share?{' '}
        <Link href="/fanclub/submit" style={{ fontWeight: 600 }}>
          Submit a Photo →
        </Link>
      </p>

      <PhotoDetailPanel
        items={items}
        activeId={activeId}
        unavailable={unavailable}
        onClose={closeDetail}
        onNavigate={navigateDetail}
      />
    </main>
  );
}
