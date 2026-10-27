import { and, eq, ne, sql } from 'drizzle-orm';
import type { PluginDb } from '@petalbot/sdk';
import * as schema from './db/schema.ts';
import type { Limits } from './model.ts';

const { uses } = schema;
type Db = PluginDb<typeof schema>;

/** The total of an entry's uses in a show, kept next to the per-viewer rows. */
const ALL_VIEWERS = '*';

function countOf(db: Db, show: string, entry: string, scope: string, viewer: string): number {
  return (
    db
      .select({ count: uses.count })
      .from(uses)
      .where(
        and(
          eq(uses.entry, entry),
          eq(uses.show, show),
          eq(uses.scope, scope),
          eq(uses.viewer, viewer),
        ),
      )
      .get()?.count ?? 0
  );
}

/** Whether the show's caps are used up for this viewer. */
export function capBlocked(
  db: Db,
  show: string,
  entry: string,
  scope: string,
  viewer: string,
  limits: Limits,
): boolean {
  return (
    (limits.perShow > 0 && countOf(db, show, entry, scope, ALL_VIEWERS) >= limits.perShow) ||
    (limits.perViewerPerShow > 0 &&
      countOf(db, show, entry, scope, viewer) >= limits.perViewerPerShow)
  );
}

/** Counts one use for the viewer and the total, together. */
export function countUse(db: Db, show: string, entry: string, scope: string, viewer: string): void {
  db.transaction((tx) => {
    for (const who of [viewer, ALL_VIEWERS]) {
      tx.insert(uses)
        .values({ entry, show, scope, viewer: who, count: 1 })
        .onConflictDoUpdate({
          target: [uses.entry, uses.show, uses.scope, uses.viewer],
          set: { count: sql`${uses.count} + 1` },
        })
        .run();
    }
  });
}

/** Deletes the uses of every show but `show`: caps only ever read the current one. */
export function forgetOtherShows(db: Db, show: string): void {
  db.delete(uses).where(ne(uses.show, show)).run();
}

/** The show uses count toward: the running one, else the last one seen, else `none`. */
export function showBucket(
  current: { readonly id: string } | null | 'unavailable',
  lastShow: string | undefined,
): string {
  if (current !== null && current !== 'unavailable') return current.id;
  return lastShow ?? 'none';
}
