import { describe, expect, it, vi } from 'vitest';
import type { Flow, Variable } from '@petalbot/flows';
import type { Viewer } from '@petalbot/sdk';
import { CoreSettings, migrateModsMayEdit } from '../../src/flows/core-settings.ts';
import { FlowStore } from '../../src/flows/flow-store.ts';
import { RunStore } from '../../src/flows/run-store.ts';
import { VariableStore } from '../../src/flows/variable-store.ts';
import { openDatabase } from '../../src/storage/database.ts';
import { PermissionStore } from '../../src/storage/permission-store.ts';
import { createMemoryLogger } from '../helpers.ts';

const FLOW_ID = '01JAAAAAAAAAAAAAAAAAAAAAAA';
const OTHER_ID = '01JBBBBBBBBBBBBBBBBBBBBBBB';
const flow = (id = FLOW_ID, name = 'Greet'): Flow => ({
  schemaVersion: 2,
  id,
  kind: 'flow',
  name,
  triggers: [{ type: 'manual' }],
  inputs: [],
  outputs: [],
  oneAtATime: false,
  blocks: [],
});
const hugs: Variable = {
  id: '01JCCCCCCCCCCCCCCCCCCCCCCC',
  name: 'hugs',
  scope: 'viewer',
  type: 'number',
  default: 0,
  resetOnLive: false,
};
const raids: Variable = {
  ...hugs,
  id: '01JDDDDDDDDDDDDDDDDDDDDDDD',
  name: 'raids',
  scope: 'global',
};
const mia: Viewer = {
  id: 'u1',
  login: 'mia',
  displayName: 'Mia',
  platform: 'twitch',
  connection: 'twitch:robin',
};
const ben: Viewer = { ...mia, id: 'u2', login: 'ben', displayName: 'Ben' };
const BROKEN_ID = '01JEEEEEEEEEEEEEEEEEEEEEEE';
const GONE_ID = '01JFFFFFFFFFFFFFFFFFFFFFFF';

describe('FlowStore', () => {
  it('saves, lists, gets and deletes flows', () => {
    const store = new FlowStore(openDatabase(':memory:'), { now: () => 5 });
    store.save(flow());
    store.save(flow(OTHER_ID, 'Other'));
    expect(store.list().map((s) => s.flow.name)).toEqual(['Greet', 'Other']);
    expect(store.get(FLOW_ID)).toEqual({
      flow: flow(),
      enabled: false,
      attention: null,
      modsMayUse: false,
      updatedAt: 5,
    });
    store.delete(FLOW_ID);
    expect(store.get(FLOW_ID)).toBeUndefined();
  });

  it('keeps enabled and attention when saving', () => {
    const store = new FlowStore(openDatabase(':memory:'));
    store.save(flow());
    store.setEnabled(FLOW_ID, true, null);
    store.save(flow(FLOW_ID, 'Renamed'));
    expect(store.get(FLOW_ID)).toMatchObject({ enabled: true, flow: { name: 'Renamed' } });
    store.setEnabled(FLOW_ID, false, 'plugin counter is gone');
    expect(store.get(FLOW_ID)).toMatchObject({
      enabled: false,
      attention: 'plugin counter is gone',
    });
  });

  it('migrates version 1 rows in place', () => {
    const sqlite = openDatabase(':memory:');
    new FlowStore(sqlite);
    const old: Record<string, unknown> = {
      ...flow(),
      schemaVersion: 1,
      trigger: { type: 'manual' },
    };
    delete old.triggers;
    sqlite
      .prepare(
        "INSERT INTO petalbot_flows (id, kind, name, enabled, attention, definition, updated_at) VALUES (?, 'flow', 'Greet', 1, NULL, ?, 7)",
      )
      .run(FLOW_ID, JSON.stringify(old));
    const store = new FlowStore(sqlite);
    const row = sqlite
      .prepare<[string], { definition: string; updated_at: number }>(
        'SELECT definition, updated_at FROM petalbot_flows WHERE id = ?',
      )
      .get(FLOW_ID);
    expect(JSON.parse(row?.definition ?? '{}')).toMatchObject({
      schemaVersion: 2,
      triggers: [{ type: 'manual' }],
    });
    expect(row?.updated_at).toBe(7);
    expect(store.get(FLOW_ID)?.flow).toEqual(flow());
    expect(store.get(FLOW_ID)?.enabled).toBe(true);
    const again = new FlowStore(sqlite);
    expect(again.get(FLOW_ID)?.updatedAt).toBe(7);
  });

  it('skips a flow row that no longer parses and logs it once', () => {
    const sqlite = openDatabase(':memory:');
    new FlowStore(sqlite).save(flow());
    const insert = sqlite.prepare<[string, string]>(
      "INSERT INTO petalbot_flows (id, kind, name, enabled, attention, definition, updated_at) VALUES (?, 'flow', 'Bad', 1, NULL, ?, 7)",
    );
    insert.run(BROKEN_ID, '{"nope');
    const gone = JSON.stringify({ ...flow(GONE_ID), blocks: [{ id: 'b1', type: 'gone' }] });
    insert.run(GONE_ID, gone);
    const logger = createMemoryLogger();
    const store = new FlowStore(sqlite, {}, logger);
    expect(store.list().map((stored) => stored.flow.id)).toEqual([FLOW_ID]);
    expect(store.list().map((stored) => stored.flow.id)).toEqual([FLOW_ID]);
    expect(store.get(BROKEN_ID)).toBeUndefined();
    expect(store.get(GONE_ID)).toBeUndefined();
    expect(logger.entries.filter((entry) => entry.level === 'error')).toMatchObject([
      { message: 'A stored flow could not be read; it is skipped', data: { id: BROKEN_ID } },
      { message: 'A stored flow could not be read; it is skipped', data: { id: GONE_ID } },
    ]);
    const definitions = sqlite
      .prepare<[string], { definition: string }>(
        'SELECT definition FROM petalbot_flows WHERE id <> ? ORDER BY id',
      )
      .all(FLOW_ID)
      .map((row) => row.definition);
    expect(definitions).toEqual(['{"nope', gone]);
  });

  it('keeps the mods switch outside the definition', () => {
    const store = new FlowStore(openDatabase(':memory:'));
    store.save(flow());
    expect(store.get(FLOW_ID)?.modsMayUse).toBe(false);
    store.setModsMayUse(FLOW_ID, true);
    expect(store.get(FLOW_ID)?.modsMayUse).toBe(true);
    store.save(flow(FLOW_ID, 'Renamed'));
    expect(store.get(FLOW_ID)?.modsMayUse).toBe(true);
    expect(store.get(FLOW_ID)?.flow).not.toHaveProperty('modsMayUse');
  });

  it('adds the mods column to an existing table', () => {
    const sqlite = openDatabase(':memory:');
    sqlite.exec(
      'CREATE TABLE petalbot_flows (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, ' +
        'enabled INTEGER NOT NULL, attention TEXT, definition TEXT NOT NULL, updated_at INTEGER NOT NULL)',
    );
    sqlite
      .prepare('INSERT INTO petalbot_flows VALUES (?, ?, ?, 1, NULL, ?, 1)')
      .run(FLOW_ID, 'flow', 'Greet', JSON.stringify(flow()));
    const store = new FlowStore(sqlite);
    expect(store.get(FLOW_ID)).toMatchObject({ enabled: true, modsMayUse: false });
  });

  it('tells listeners about changes', () => {
    const store = new FlowStore(openDatabase(':memory:'));
    const listener = vi.fn();
    store.onChange(listener);
    store.save(flow());
    store.setEnabled(FLOW_ID, true, null);
    store.delete(FLOW_ID);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('VariableStore', () => {
  it('reads the default until a value is written', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(raids);
    expect(store.read(raids.id)).toBe(0);
    store.write(raids.id, 3);
    expect(store.read(raids.id)).toBe(3);
  });

  it('keeps one value per viewer', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    store.write(hugs.id, 2, mia);
    expect(store.read(hugs.id, mia)).toBe(2);
    expect(store.read(hugs.id, ben)).toBe(0);
  });

  it('adds from the default for a viewer without a row', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    expect(store.add(hugs.id, 5, mia)).toBe(5);
    expect(store.add(hugs.id, 1, mia)).toBe(6);
  });

  it('adds atomically', async () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(raids);
    await Promise.all(
      Array.from({ length: 100 }, () => Promise.resolve().then(() => store.add(raids.id, 1))),
    );
    expect(store.read(raids.id)).toBe(100);
  });

  it('resets one value and all values', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    store.write(hugs.id, 2, mia);
    store.write(hugs.id, 3, ben);
    store.reset(hugs.id, mia);
    expect(store.read(hugs.id, mia)).toBe(0);
    expect(store.read(hugs.id, ben)).toBe(3);
    store.resetAll(hugs.id);
    expect(store.read(hugs.id, ben)).toBe(0);
  });

  it('lists per-viewer values, searching display names case-insensitively', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    store.write(hugs.id, 2, mia);
    store.write(hugs.id, 3, ben);
    expect(store.values(hugs.id, { search: 'MI' })).toEqual([
      { platform: 'twitch', userId: 'u1', displayName: 'Mia', value: 2 },
    ]);
    expect(store.values(hugs.id, {}).map((v) => v.displayName)).toEqual(['Ben', 'Mia']);
  });

  it('values sort by value numerically for number variables', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    const cara = { ...mia, id: 'u3', login: 'cara', displayName: 'cara' };
    store.write(hugs.id, 10, mia);
    store.write(hugs.id, 2, ben);
    store.write(hugs.id, 33, cara);
    const names = (query: Parameters<VariableStore['values']>[1]) =>
      store.values(hugs.id, query).map((v) => v.displayName);
    expect(names({ sort: 'value', dir: 'asc' })).toEqual(['Ben', 'Mia', 'cara']);
    expect(names({ sort: 'value', dir: 'desc' })).toEqual(['cara', 'Mia', 'Ben']);
    // Numbers start highest first.
    expect(names({ sort: 'value' })).toEqual(['cara', 'Mia', 'Ben']);
    expect(names({ sort: 'value', dir: 'desc', limit: 2, offset: 1 })).toEqual(['Mia', 'Ben']);
  });

  it('values sort text values case-insensitively and yes/no as stored', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    const note: Variable = {
      ...hugs,
      id: '01JEEEEEEEEEEEEEEEEEEEEEEE',
      name: 'note',
      type: 'text',
      default: '',
    };
    const seen: Variable = {
      ...hugs,
      id: '01JFFFFFFFFFFFFFFFFFFFFFFF',
      name: 'seen',
      type: 'yesno',
      default: false,
    };
    store.save(note);
    store.save(seen);
    store.write(note.id, 'banana', mia);
    store.write(note.id, 'Apple', ben);
    store.write(seen.id, true, mia);
    store.write(seen.id, false, ben);
    expect(store.values(note.id, { sort: 'value' }).map((v) => v.value)).toEqual([
      'Apple',
      'banana',
    ]);
    expect(store.values(seen.id, { sort: 'value', dir: 'desc' }).map((v) => v.value)).toEqual([
      true,
      false,
    ]);
  });

  it('values sort by viewer desc', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    store.write(hugs.id, 1, ben);
    store.write(hugs.id, 2, mia);
    expect(
      store.values(hugs.id, { sort: 'viewer', dir: 'desc' }).map((v) => v.displayName),
    ).toEqual(['Mia', 'Ben']);
  });

  it('remembers the last seen display name', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    store.write(hugs.id, 1, mia);
    store.add(hugs.id, 1, { ...mia, displayName: 'MiaRenamed' });
    expect(store.values(hugs.id, {})[0]?.displayName).toBe('MiaRenamed');
  });

  it('keeps the stored display name when a write names none', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    store.add(hugs.id, 1, mia);
    store.write(hugs.id, 5, { platform: 'twitch', id: 'u1' });
    expect(store.values(hugs.id, {})[0]).toMatchObject({ displayName: 'Mia', value: 5 });
  });

  it('drops values when the type changes or the variable is deleted', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    store.write(hugs.id, 2, mia);
    store.save({ ...hugs, type: 'text', default: '' });
    expect(store.read(hugs.id, mia)).toBe('');
    store.delete(hugs.id);
    expect(store.get(hugs.id)).toBeUndefined();
    expect(store.values(hugs.id, {})).toEqual([]);
  });

  it('skips a variable row that no longer parses and logs it once', () => {
    const sqlite = openDatabase(':memory:');
    new VariableStore(sqlite).save(raids);
    sqlite
      .prepare<[string, string]>(
        'INSERT INTO petalbot_flow_variables (id, definition) VALUES (?, ?)',
      )
      .run(BROKEN_ID, '{"nope');
    const logger = createMemoryLogger();
    const store = new VariableStore(sqlite, logger);
    expect(store.list().map((variable) => variable.id)).toEqual([raids.id]);
    expect(store.list().map((variable) => variable.id)).toEqual([raids.id]);
    expect(store.get(BROKEN_ID)).toBeUndefined();
    expect(logger.entries.filter((entry) => entry.level === 'error')).toMatchObject([
      { message: 'A stored variable could not be read; it is skipped', data: { id: BROKEN_ID } },
    ]);
  });

  it('keeps a mods switch per variable, on by default', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(raids);
    expect(store.modsMayUse(raids.id)).toBe(true);
    store.setModsMayUse(raids.id, false);
    expect(store.modsMayUse(raids.id)).toBe(false);
    store.save({ ...raids, name: 'raidCount' });
    expect(store.modsMayUse(raids.id)).toBe(false);
  });

  it('adds the variables mods column to an existing table', () => {
    const sqlite = openDatabase(':memory:');
    sqlite.exec(
      'CREATE TABLE petalbot_flow_variables (id TEXT PRIMARY KEY, definition TEXT NOT NULL, value TEXT)',
    );
    sqlite
      .prepare('INSERT INTO petalbot_flow_variables VALUES (?, ?, NULL)')
      .run(raids.id, JSON.stringify(raids));
    const store = new VariableStore(sqlite);
    expect(store.modsMayUse(raids.id)).toBe(true);
  });

  it('tells listeners what changed', () => {
    const store = new VariableStore(openDatabase(':memory:'));
    store.save(hugs);
    const listener = vi.fn();
    store.onChange(listener);
    store.add(hugs.id, 2, mia);
    expect(listener).toHaveBeenCalledWith({
      variableId: hugs.id,
      viewer: mia,
      value: 2,
      previous: 0,
    });
  });
});

describe('RunStore', () => {
  const start = (store: RunStore, id: string, flowId = FLOW_ID, startedAt = 1) => {
    store.start({ id, flowId, startedAt, test: false, actor: 'Mia' });
  };

  it('records a run from start to finish', () => {
    const store = new RunStore(openDatabase(':memory:'), { now: () => 50 });
    start(store, 'r1');
    expect(store.get('r1')).toMatchObject({
      id: 'r1',
      status: 'running',
      actor: 'Mia',
      test: false,
    });
    store.finish('r1', { status: 'done', summary: 'Done', record: { trace: [] } });
    expect(store.get('r1')).toMatchObject({
      status: 'done',
      summary: 'Done',
      finishedAt: 50,
      record: { trace: [] },
    });
    expect(store.last(FLOW_ID)?.id).toBe('r1');
  });

  it('serves version 1 run records as version 2', () => {
    const store = new RunStore(openDatabase(':memory:'));
    start(store, 'r1');
    const old: Record<string, unknown> = {
      ...flow(),
      schemaVersion: 1,
      trigger: { type: 'manual' },
    };
    delete old.triggers;
    store.finish('r1', { status: 'done', summary: 'Done', record: { flow: old, trace: [] } });
    expect(store.get('r1')?.record).toEqual({ flow: flow(), trace: [] });
  });

  it('lists runs of a flow newest first, paged', () => {
    const store = new RunStore(openDatabase(':memory:'));
    for (const id of ['r1', 'r2', 'r3']) start(store, id);
    start(store, 'x1', OTHER_ID);
    expect(store.list(FLOW_ID, { limit: 2 }).map((r) => r.id)).toEqual(['r3', 'r2']);
    expect(store.list(FLOW_ID, { limit: 2, before: 'r2' }).map((r) => r.id)).toEqual(['r1']);
  });

  it('marks running runs interrupted', () => {
    const store = new RunStore(openDatabase(':memory:'), { now: () => 9 });
    start(store, 'r1');
    start(store, 'r2');
    store.finish('r2', { status: 'done', summary: 'Done', record: {} });
    expect(store.interruptRunning()).toBe(1);
    expect(store.get('r1')).toMatchObject({
      status: 'unfinished',
      summary: 'Interrupted by restart',
      finishedAt: 9,
    });
  });

  it('keeps the 200 newest finished runs per flow and none older than 30 days', () => {
    const day = 24 * 60 * 60 * 1000;
    const store = new RunStore(openDatabase(':memory:'), { now: () => 40 * day });
    const finished = (id: string, flowId: string, startedAt: number) => {
      start(store, id, flowId, startedAt);
      store.finish(id, { status: 'done', summary: 'Done', record: {} });
    };
    for (let n = 0; n < 205; n += 1)
      finished(`r${String(n).padStart(3, '0')}`, FLOW_ID, 39 * day + n);
    finished('old', OTHER_ID, 5 * day);
    start(store, 'live', OTHER_ID, 5 * day);
    store.prune({ perFlow: 200, maxAgeMs: 30 * day });
    expect(store.list(FLOW_ID, { limit: 500 })).toHaveLength(200);
    expect(store.list(FLOW_ID, { limit: 500 }).at(-1)?.id).toBe('r005');
    expect(store.get('old')).toBeUndefined();
    expect(store.get('live')).toBeDefined();
  });

  it('counts runs since a time', () => {
    const store = new RunStore(openDatabase(':memory:'));
    start(store, 'r1', FLOW_ID, 5);
    start(store, 'r2', FLOW_ID, 15);
    expect(store.countSince(FLOW_ID, 10)).toBe(1);
  });
});

describe('migrateModsMayEdit', () => {
  const NAMES = ['core.editFlows', 'core.editVariables', 'commands.editCommands'];
  const setup = (stored?: string) => {
    const sqlite = openDatabase(':memory:');
    if (stored !== undefined) {
      new CoreSettings(sqlite);
      sqlite
        .prepare("INSERT INTO petalbot_core_settings (key, value) VALUES ('flows.modsMayEdit', ?)")
        .run(stored);
    }
    return { settings: new CoreSettings(sqlite), permissions: new PermissionStore(sqlite) };
  };

  it.each([
    ['true', true],
    ['false', false],
  ])('copies a stored %s into the three edit permissions once', (stored, mods) => {
    const { settings, permissions } = setup(stored);
    migrateModsMayEdit(settings, permissions);
    expect(NAMES.map((name) => permissions.get(name))).toEqual([mods, mods, mods]);
    expect(settings.takeLegacyModsMayEdit()).toBeUndefined();
  });

  it('leaves the defaults when the setting was never stored', () => {
    const { settings, permissions } = setup();
    migrateModsMayEdit(settings, permissions);
    expect(NAMES.map((name) => permissions.get(name))).toEqual([undefined, undefined, undefined]);
  });

  it('keeps grants that already exist and never touches dangerous permissions', () => {
    const { settings, permissions } = setup('true');
    permissions.set('core.editFlows', false);
    migrateModsMayEdit(settings, permissions);
    expect(permissions.get('core.editFlows')).toBe(false);
    expect(permissions.get('core.editVariables')).toBe(true);
    expect(permissions.get('twitch.connectAccounts')).toBeUndefined();
  });
});
