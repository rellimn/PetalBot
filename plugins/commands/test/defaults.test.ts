import { describe, expect, it } from 'vitest';
import { NO_LIMITS, type PluginCommandInfo } from '../src/model.ts';
import { entryChanges, hasOverrides, normalized, resetAll } from '../src/panel/defaults.ts';

const INFO: PluginCommandInfo = {
  label: 'Points',
  name: 'points',
  aliases: ['pts'],
  entries: [
    {
      sub: null,
      args: [],
      role: 'everyone',
      limits: NO_LIMITS,
      replies: { balance: { label: 'Balance', template: 'You have {points}.', values: [] } },
    },
    {
      sub: 'add',
      args: [],
      role: 'mod',
      limits: NO_LIMITS,
      replies: {
        added: { label: 'Added', template: 'Gave {amount}.', values: [], advanced: false },
        notAllowed: { label: 'Not allowed', template: 'No.', values: [], advanced: true },
      },
    },
  ],
};

describe('plugin command defaults', () => {
  it('resetAll removes overrides of every entry, also unselected ones, and keeps enabled', () => {
    const draft = {
      name: 'coins',
      aliases: ['c'],
      enabled: false,
      entries: {
        '': { role: 'vip' as const },
        add: {
          replies: { notAllowed: 'Nope.' },
          usage: 'Use it right',
          limits: { ...NO_LIMITS, perShow: 3 },
        },
      },
    };
    expect(resetAll(draft)).toEqual({ enabled: false, entries: {} });
    expect(resetAll({ entries: { add: { role: 'everyone' } } })).toEqual({ entries: {} });
  });

  it('hasOverrides is false for a fresh command', () => {
    expect(hasOverrides({ entries: {} }, 'points', ['pts'], INFO)).toBe(false);
    // Overrides equal to the defaults are no changes either.
    expect(
      hasOverrides(
        {
          entries: {
            add: { role: 'mod', replies: { added: 'Gave {amount}.' }, limits: NO_LIMITS },
          },
        },
        'points',
        ['pts'],
        INFO,
      ),
    ).toBe(false);
    expect(hasOverrides({ enabled: false, entries: {} }, 'points', ['pts'], INFO)).toBe(false);
  });

  it('hasOverrides sees a name, aliases or any entry change', () => {
    expect(hasOverrides({ entries: {} }, 'coins', ['pts'], INFO)).toBe(true);
    expect(hasOverrides({ entries: {} }, 'points', [], INFO)).toBe(true);
    expect(hasOverrides({ entries: { add: { usage: 'x' } } }, 'points', ['pts'], INFO)).toBe(true);
    expect(
      hasOverrides(
        { entries: { add: { limits: { ...NO_LIMITS, countAcross: 'each' } } } },
        'points',
        ['pts'],
        INFO,
      ),
    ).toBe(true);
  });

  it('entryChanges names each changed field', () => {
    const [, add] = INFO.entries;
    if (add === undefined) throw new Error('no entry');
    const changes = entryChanges(add, {
      role: 'mod',
      limits: { ...NO_LIMITS, cooldownSeconds: 5 },
      replies: { added: 'Gave {amount}.', notAllowed: 'Nope.' },
      usage: 'x',
    });
    expect(changes).toEqual({
      role: false,
      limits: {
        cooldownSeconds: true,
        viewerCooldownSeconds: false,
        perShow: false,
        perViewerPerShow: false,
        countAcross: false,
      },
      replies: { added: false, notAllowed: true },
      usage: true,
    });
    expect(entryChanges(add, undefined).usage).toBe(false);
  });

  it('normalized drops overrides equal to the defaults and empty entries', () => {
    expect(
      normalized(
        {
          name: 'points',
          aliases: ['pts'],
          entries: {
            '': { role: 'everyone', limits: NO_LIMITS, replies: { balance: 'You have {points}.' } },
            add: { role: 'vip', usage: '' },
          },
        },
        INFO,
      ),
    ).toEqual({ entries: { add: { role: 'vip' } } });
  });
});
