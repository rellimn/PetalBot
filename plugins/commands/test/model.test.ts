import { describe, expect, it } from 'vitest';
import { Args, CommandName, OwnCommand } from '../src/model.ts';

const messages = (input: unknown): string[] => {
  const parsed = Args.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe('model', () => {
  it('validates argument lists', () => {
    expect(
      messages([
        { name: 'a', type: 'word', required: true },
        { name: 'a', type: 'word', required: true },
      ]),
    ).toEqual(['Argument names must be unique']);
    expect(
      messages([
        { name: 'a', type: 'word', required: false },
        { name: 'b', type: 'word', required: true },
      ]),
    ).toEqual(['Optional arguments come last']);
    expect(
      messages([
        { name: 'a', type: 'rest', required: true },
        { name: 'b', type: 'word', required: true },
      ]),
    ).toEqual(['Only the last argument can take the rest']);
    expect(messages([{ name: 'a', type: 'choice', required: true }])).toEqual([
      'A choice needs its words',
    ]);
    expect(
      messages([
        { name: 'user', type: 'viewer', required: true },
        { name: 'count', type: 'number', required: false, default: '1' },
      ]),
    ).toEqual([]);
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
