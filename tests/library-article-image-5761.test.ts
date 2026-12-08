import { describe, expect, it } from 'vitest';

import { photoMediaUrl } from '../functions/_lib/photo-media-url';

describe('Library article image address (#5761)', () => {
  it('uses the same-origin photo-media path for a photos.id', () => {
    expect(photoMediaUrl(88)).toBe('/api/photo-media/88');
    expect(photoMediaUrl(0)).toBeNull();
    expect(photoMediaUrl(null)).toBeNull();
  });
});
