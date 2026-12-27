import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const pool = JSON.parse(readFileSync('data/photo-pool-2027.json', 'utf8'));

describe('2027 photo pool manifest (#6367)', () => {
  it('has unique positive integer ids, sorted ascending', () => {
    const ids = pool.photo_ids;
    expect(ids.every((n) => Number.isInteger(n) && n > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  });
  it('states its own size and the shortfall to the requested 396', () => {
    expect(pool.pool_size).toBe(pool.photo_ids.length);
    expect(pool.requested_size).toBe(396);
    expect(pool.shortfall_to_requested).toBe(396 - pool.photo_ids.length);
  });
  it('carries no text, urls or names, only ids and notes', () => {
    expect(Object.keys(pool).sort()).toEqual(['issue', 'photo_ids', 'pool_size', 'purpose', 'requested_size', 'shortfall_to_requested', 'source', 'status_note']);
  });
});
