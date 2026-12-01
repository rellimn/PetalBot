import { describe, expect, it } from 'vitest';
import { zoneOrder } from '../src/settings/zones.ts';

describe('zoneOrder', () => {
  it("puts the browser's zone first, the rest A-Z with UTC and the stored zone", () => {
    expect(zoneOrder('Asia/Tokyo', 'Europe/Berlin', ['Europe/Berlin', 'America/Lima'])).toEqual([
      'Europe/Berlin',
      'America/Lima',
      'Asia/Tokyo',
      'UTC',
    ]);
  });

  it('lists each zone once', () => {
    expect(zoneOrder('UTC', 'UTC', ['UTC', 'Europe/Berlin'])).toEqual(['UTC', 'Europe/Berlin']);
  });
});
