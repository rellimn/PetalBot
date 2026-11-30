import { describe, expect, it } from 'vitest';
import { Args, CommandName, OwnCommand, PluginCommandInfo } from '../src/model.ts';

const messages = (input: unknown): string[] => {
  const parsed = Args.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe('model', () => {
  it('keeps advanced on reply texts and accepts its absence', () => {
    const info = PluginCommandInfo.parse({
      label: 'Points',
      name: 'points',
      entries: [
        {
          sub: null,
          args: [],
          role: 'everyone',
          replies: {
            balance: { label: 'Balance', template: 'You have {points}.', values: ['points'] },
            broke: { label: 'Broke', template: 'Nothing.', values: [], advanced: true },
          },
        },
      ],
    });
    expect(info.entries[0]?.replies.broke?.advanced).toBe(true);
    expect(info.entries[0]?.replies.balance?.advanced).toBeUndefined();
  });

  it('validates argument lists', () => {
    expect(
      messages([
        { name: 'a', type: 'word', required: true },
        { name: 'a', type: 'word', required: true },
      ]),
    ).toEqual(['Another argument has this name']);
    expect(
      messages([
        { name: 'a', type: 'word', required: false },
        { name: 'b', type: 'word', required: true },
      ]),
    ).toEqual(['Make it optional: it comes after an optional argument']);
    expect(
      messages([
        { name: 'a', type: 'rest', required: true },
        { name: 'b', type: 'word', required: true },
      ]),
    ).toEqual(['Only the last argument can be Rest of the message']);
    expect(messages([{ name: 'a', type: 'choice', required: true }])).toEqual([
      'Enter at least one word',
    ]);
    expect(
      messages([
        { name: 'user', type: 'viewer', required: true },
        { name: 'count', type: 'number', required: false, default: '1' },
      ]),
    ).toEqual([]);
    // The server refuses what the panel shows by the fields (argcheck.test.ts has every case).
    expect(messages([{ name: 'count', type: 'number', required: false, default: 'lots' }])).toEqual(
      ['Enter a number'],
    );
  });

  it('normalizes names', () => {
    expect(CommandName.safeParse('  !So ').success).toBe(false);
    expect(CommandName.parse('So')).toBe('so');
    expect(CommandName.parse(' hydrate_2 ')).toBe('hydrate_2');
    expect(CommandName.safeParse('a'.repeat(31)).success).toBe(false);
  });

  it('fills defaults of a new command', () => {
    expect(OwnCommand.parse({ id: 'c1', name: 'Discord', response: { kind: 'flows' } })).toEqual({
      id: 'c1',
      name: 'discord',
      aliases: [],
      enabled: true,
      role: 'everyone',
      args: [],
      limits: {
        cooldownSeconds: 0,
        viewerCooldownSeconds: 0,
        perShow: 0,
        perViewerPerShow: 0,
        countAcross: 'all',
      },
      response: { kind: 'flows' },
    });
  });
});
