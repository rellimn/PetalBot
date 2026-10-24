import { describe, expect, it } from 'vitest';
import { CoreSettings } from '../../src/flows/core-settings.ts';
import { ThemeStore } from '../../src/server/themes/theme-store.ts';
import { openDatabase } from '../../src/storage/database.ts';

function setup() {
  const sqlite = openDatabase(':memory:');
  const settings = new CoreSettings(sqlite);
  const store = new ThemeStore(sqlite, settings);
  return { sqlite, settings, store };
}

const code = (value: string) => expect.objectContaining({ code: value }) as unknown;

describe('ThemeStore', () => {
  it('starts with the built-in theme, active', () => {
    const { store } = setup();
    expect(store.list().map((t) => [t.id, t.name, t.builtIn])).toEqual([['petal', 'Petal', true]]);
    expect(store.activeId()).toBe('petal');
    expect(store.get('petal')?.values.surface).toBe('#251d29');
  });

  it('refuses to edit, rename or delete the built-in theme', () => {
    const { store } = setup();
    expect(() => store.update('petal', { name: 'X' })).toThrow(code('read-only'));
    expect(() => store.update('petal', { values: { text: 'red' } })).toThrow(code('read-only'));
    expect(() => {
      store.remove('petal');
    }).toThrow(code('read-only'));
  });

  it('duplicates a theme with all its values', () => {
    const { store } = setup();
    const a = store.create('Halloween');
    store.update(a.id, { values: { accent: 'orange' } });
    const b = store.create('Halloween 2', a.id);
    expect(b.values.accent).toBe('orange');
    expect(b.values.surface).toBe('#251d29');
    expect(b.builtIn).toBe(false);
  });

  it('lists the built-in theme first, then by name', () => {
    const { store } = setup();
    store.create('Zebra');
    store.create('Autumn');
    expect(store.list().map((t) => t.name)).toEqual(['Petal', 'Autumn', 'Zebra']);
  });

  it('refuses a taken theme name, case-insensitively and trimmed', () => {
    const { store } = setup();
    const a = store.create('Halloween');
    expect(() => store.create(' halloween ')).toThrow(code('name-taken'));
    expect(() => store.create('petal')).toThrow(code('name-taken'));
    const b = store.create('Other');
    expect(() => store.update(b.id, { name: 'HALLOWEEN' })).toThrow(code('name-taken'));
    expect(store.update(a.id, { name: 'halloween' }).name).toBe('halloween');
  });

  it('refuses a 21st stored theme', () => {
    const { store } = setup();
    for (let i = 0; i < 20; i++) store.create(`Theme ${String(i)}`);
    expect(() => store.create('One more')).toThrow(code('too-many'));
  });

  it('refuses values with ; { or }', () => {
    const { store } = setup();
    const a = store.create('A');
    expect(() => store.update(a.id, { values: { text: 'red; } body { display: none' } })).toThrow(
      code('invalid'),
    );
    expect(() => store.update(a.id, { values: { text: '' } })).toThrow(code('invalid'));
    expect(() => store.update(a.id, { values: { nope: 'red' } })).toThrow(code('invalid'));
  });

  it('refuses to delete the active theme or one an instance pins, naming the instances', () => {
    const { store } = setup();
    const a = store.create('A');
    store.setActive(a.id);
    expect(() => {
      store.remove(a.id);
    }).toThrow(code('in-use'));
    store.setActive('petal');
    store.setInstance('i1', { pinned: a.id, overrides: {} });
    expect(() => {
      store.remove(a.id);
    }).toThrow(expect.objectContaining({ code: 'in-use', instances: ['i1'] }));
    store.setInstance('i1', { pinned: null, overrides: {} });
    store.remove(a.id);
    expect(store.get(a.id)).toBeUndefined();
  });

  it('refuses an unknown theme', () => {
    const { store } = setup();
    expect(() => {
      store.setActive('gone');
    }).toThrow(code('not-found'));
    expect(() => store.create('B', 'gone')).toThrow(code('not-found'));
    expect(() => {
      store.remove('gone');
    }).toThrow(code('not-found'));
  });

  it('falls back to the built-in theme for a missing active id', () => {
    const { store, settings } = setup();
    settings.setActiveTheme('gone');
    expect(store.activeId()).toBe('petal');
    expect(store.tokensFor('i1').surface).toBe('#251d29');
  });

  it("answers a theme's tokens, the active theme's for a missing or unknown id", () => {
    const { store } = setup();
    const theme = store.create('Halloween');
    store.update(theme.id, { values: { accent: 'orange' } });
    expect(store.tokensOf(theme.id).accent).toBe('orange');
    expect(store.tokensOf()).toEqual(store.get('petal')?.values);
    store.setActive(theme.id);
    expect(store.tokensOf()).toEqual(store.tokensOf(theme.id));
    expect(store.tokensOf('gone')).toEqual(store.tokensOf(theme.id));
  });

  it('gives every theme a new own token with its starting value', () => {
    const { store } = setup();
    const a = store.create('A');
    store.addToken({ name: 'heart-pink', kind: 'color', value: '#ff69b4' });
    expect(store.get('petal')?.values['heart-pink']).toBe('#ff69b4');
    expect(store.get(a.id)?.values['heart-pink']).toBe('#ff69b4');
    expect(store.ownTokens()).toEqual([{ name: 'heart-pink', kind: 'color', value: '#ff69b4' }]);
  });

  it('refuses an own token named like a fixed token, badly or twice', () => {
    const { store } = setup();
    expect(() => {
      store.addToken({ name: 'surface', kind: 'color', value: 'red' });
    }).toThrow(code('invalid'));
    expect(() => {
      store.addToken({ name: 'Heart Pink', kind: 'color', value: 'red' });
    }).toThrow(code('invalid'));
    store.addToken({ name: 'heart', kind: 'color', value: 'red' });
    expect(() => {
      store.addToken({ name: 'heart', kind: 'color', value: 'red' });
    }).toThrow(code('name-taken'));
  });

  it('refuses a 51st own token', () => {
    const { store } = setup();
    for (let i = 0; i < 50; i++)
      store.addToken({ name: `t${String(i)}`, kind: 'other', value: '1' });
    expect(() => {
      store.addToken({ name: 'more', kind: 'other', value: '1' });
    }).toThrow(code('too-many'));
  });

  it('renaming an own token carries values and overrides', () => {
    const { store } = setup();
    store.addToken({ name: 'heart', kind: 'color', value: 'pink' });
    const a = store.create('A');
    store.update(a.id, { values: { heart: 'red' } });
    store.setInstance('i1', { pinned: a.id, overrides: { heart: 'blue' } });
    store.updateToken('heart', { name: 'heart-pink', kind: 'other' });
    expect(store.get(a.id)?.values['heart-pink']).toBe('red');
    expect(store.get(a.id)?.values).not.toHaveProperty('heart');
    expect(store.instance('i1').overrides).toEqual({ 'heart-pink': 'blue' });
    expect(store.ownTokens()).toEqual([{ name: 'heart-pink', kind: 'other', value: 'pink' }]);
  });

  it('removing an own token drops values and overrides', () => {
    const { store } = setup();
    store.addToken({ name: 'heart', kind: 'color', value: 'pink' });
    const a = store.create('A');
    store.update(a.id, { values: { heart: 'red' } });
    store.setInstance('i1', { pinned: a.id, overrides: { heart: 'blue', accent: 'gold' } });
    store.removeToken('heart');
    expect(store.get(a.id)?.values).not.toHaveProperty('heart');
    expect(store.instance('i1').overrides).toEqual({ accent: 'gold' });
    expect(store.tokensFor('i1')).not.toHaveProperty('heart');
    expect(() => {
      store.removeToken('heart');
    }).toThrow(code('not-found'));
  });

  it('a pinned instance ignores the active theme', () => {
    const { store } = setup();
    const a = store.create('A');
    store.update(a.id, { values: { accent: 'orange' } });
    store.setInstance('i1', { pinned: 'petal', overrides: {} });
    store.setActive(a.id);
    expect(store.tokensFor('i1').accent).toBe('#f49ac1');
    expect(store.tokensFor('i2').accent).toBe('orange');
  });

  it('applies overrides over the theme', () => {
    const { store } = setup();
    store.setInstance('i1', { pinned: null, overrides: { accent: 'gold' } });
    expect(store.tokensFor('i1')).toMatchObject({ accent: 'gold', surface: '#251d29' });
    expect(store.instance('i2')).toEqual({ pinned: null, overrides: {} });
  });

  it('refuses overrides of unknown tokens and pins of unknown themes', () => {
    const { store } = setup();
    expect(() => {
      store.setInstance('i1', { pinned: null, overrides: { nope: 'red' } });
    }).toThrow(code('invalid'));
    expect(() => {
      store.setInstance('i1', { pinned: null, overrides: { accent: 'red;' } });
    }).toThrow(code('invalid'));
    expect(() => {
      store.setInstance('i1', { pinned: 'gone', overrides: {} });
    }).toThrow(code('not-found'));
  });

  it('forgets an instance', () => {
    const { store } = setup();
    const a = store.create('A');
    store.setInstance('i1', { pinned: a.id, overrides: {} });
    store.forgetInstance('i1');
    expect(store.pinnedBy(a.id)).toEqual([]);
  });

  it('notifies listeners on every change', () => {
    const { store } = setup();
    let calls = 0;
    const stop = store.onChange(() => {
      calls++;
    });
    const a = store.create('A');
    store.update(a.id, { values: { accent: 'red' } });
    store.setActive(a.id);
    store.addToken({ name: 'heart', kind: 'color', value: 'pink' });
    store.updateToken('heart', { kind: 'other' });
    store.removeToken('heart');
    store.setInstance('i1', { pinned: null, overrides: {} });
    expect(calls).toBe(7);
    stop();
    stop();
    store.setActive('petal');
    expect(calls).toBe(7);
  });
});
