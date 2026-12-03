import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../functions/_lib/session', () => ({
  requireMember: async () => ({
    ok: true,
    db: {
      prepare: () => ({
        all: async () => ({
          results: [{ tags: 'yankees,phash:abc,bulk_batch:x' }, { tags: 'phash:def,1927' }],
        }),
      }),
    },
  }),
}));

import PhotoDetailPanel from '../src/components/fanclub/PhotoDetailPanel';
import { isInternalPhotoTag, memberFacingTags } from '../src/lib/photoTags';
import { onRequestGet } from '../functions/api/fanclub/photos/tags';

describe('#5663 gallery hides internal photo tags', () => {
  it('classifies phash and bulk_batch tags as internal', () => {
    expect(isInternalPhotoTag('phash:0606160e161e0616')).toBe(true);
    expect(isInternalPhotoTag('bulk_batch:bulk-20261123-1440')).toBe(true);
    expect(isInternalPhotoTag(' PHASH:ABC ')).toBe(true);
    expect(isInternalPhotoTag('yankees')).toBe(false);
  });

  it('keeps only member-facing tags', () => {
    expect(memberFacingTags('yankees, phash:00a403d, bulk_batch:b1; 1927|stadium')).toEqual([
      'yankees',
      '1927',
      'stadium',
    ]);
    expect(memberFacingTags('phash:1, bulk_batch:2')).toEqual([]);
    expect(memberFacingTags(null)).toEqual([]);
  });

  it('shows only member-facing tags in the detail panel', () => {
    render(
      <PhotoDetailPanel
        items={[{ id: 1, thumbnail_url: 'https://cdn.example/a.jpg', title: 'A', tags: 'yankees,phash:abc,bulk_batch:x' }]}
        activeId={1}
        onClose={() => {}}
        onNavigate={() => {}}
      />,
    );
    expect(screen.getByText('Tags: yankees')).toBeTruthy();
    expect(screen.queryByText(/phash/)).toBeNull();
  });

  it('omits internal tags from the tags API', async () => {
    const res = await onRequestGet({ request: new Request('https://x/api/fanclub/photos/tags'), env: {} });
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.tags).toEqual(['1927', 'yankees']);
  });
});
