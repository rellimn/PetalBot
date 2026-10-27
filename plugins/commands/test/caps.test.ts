import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { describe, expect, it } from 'vitest';
import { capBlocked, countUse, forgetOtherShows, showBucket } from '../src/caps.ts';
import * as schema from '../src/db/schema.ts';
import { NO_LIMITS, type Limits } from '../src/model.ts';

const open = () => {
  const db = drizzle(new Database(':memory:'), { schema });
  migrate(db, { migrationsFolder: join(import.meta.dirname, '../drizzle') });
  return db;
};
const limits = (patch: Partial<Limits>): Limits => ({ ...NO_LIMITS, ...patch });

describe('caps', () => {
  it('caps uses per show', () => {
    const db = open();
    const rules = limits({ perShow: 2 });
    countUse(db, 's1', 'c1', 'all', 'twitch:1');
    expect(capBlocked(db, 's1', 'c1', 'all', 'twitch:2', rules)).toBe(false);
    countUse(db, 's1', 'c1', 'all', 'twitch:2');
    expect(capBlocked(db, 's1', 'c1', 'all', 'twitch:3', rules)).toBe(true);
    expect(capBlocked(db, 's2', 'c1', 'all', 'twitch:3', rules)).toBe(false);
    expect(capBlocked(db, 's1', 'c2', 'all', 'twitch:3', rules)).toBe(false);
  });

  it('forgets the uses of other shows', () => {
    const db = open();
    const rules = limits({ perShow: 1 });
    countUse(db, 'a', 'c1', 'all', 'twitch:1');
    countUse(db, 'b', 'c1', 'all', 'twitch:1');
    forgetOtherShows(db, 'b');
    expect(capBlocked(db, 'a', 'c1', 'all', 'twitch:2', rules)).toBe(false);
    expect(capBlocked(db, 'b', 'c1', 'all', 'twitch:2', rules)).toBe(true);
    expect(
      db
        .select()
        .from(schema.uses)
        .all()
        .every((row) => row.show === 'b'),
    ).toBe(true);
  });

  it('caps uses per viewer per show and per scope', () => {
    const db = open();
    const rules = limits({ perViewerPerShow: 1 });
    countUse(db, 's1', 'c1', 'twitch:robin', 'twitch:1');
    expect(capBlocked(db, 's1', 'c1', 'twitch:robin', 'twitch:1', rules)).toBe(true);
    expect(capBlocked(db, 's1', 'c1', 'twitch:robin', 'twitch:2', rules)).toBe(false);
    expect(capBlocked(db, 's1', 'c1', 'youtube:robin', 'twitch:1', rules)).toBe(false);
    expect(capBlocked(db, 's1', 'c1', 'twitch:robin', 'twitch:1', NO_LIMITS)).toBe(false);
  });

  it('counts toward the last show without a stream', () => {
    expect(showBucket({ id: 's2' }, 's1')).toBe('s2');
    expect(showBucket(null, 's1')).toBe('s1');
    expect(showBucket('unavailable', 's1')).toBe('s1');
    expect(showBucket(null, undefined)).toBe('none');
    expect(showBucket('unavailable', undefined)).toBe('none');
  });
});
