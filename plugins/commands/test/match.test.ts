import { describe, expect, it } from 'vitest';
import { buildIndex, matchMessage } from '../src/match.ts';

const { index, conflicts } = buildIndex([
  { key: 'c1', name: 'so', aliases: ['shoutout'], subs: [null] },
  { key: 'currency:points', name: 'points', aliases: [], subs: [null, 'add', 'set'] },
  { key: 'currency:coins', name: 'coins', aliases: [], subs: ['add'] },
]);

describe('matchMessage', () => {
  it('matches the first word, case-insensitively', () => {
    expect(matchMessage('!SO @x', index)).toEqual({
      key: 'c1',
      sub: null,
      typed: 'so',
      argsText: '@x',
    });
    expect(matchMessage('!shoutout', index)).toMatchObject({ key: 'c1', typed: 'shoutout' });
  });

  it('ignores messages that are not commands', () => {
    expect(matchMessage('hey !so', index)).toBeUndefined();
    expect(matchMessage('!sox', index)).toBeUndefined();
    expect(matchMessage('!', index)).toBeUndefined();
    expect(matchMessage('! so', index)).toBeUndefined();
  });

  it('selects a subcommand', () => {
    expect(matchMessage('!points ADD @x 5', index)).toMatchObject({
      key: 'currency:points',
      sub: 'add',
      argsText: '@x 5',
    });
  });

  it('falls back to the root entry with the word as an argument', () => {
    expect(matchMessage('!points robin', index)).toMatchObject({
      key: 'currency:points',
      sub: null,
      argsText: 'robin',
    });
  });

  it('still matches a command without a root entry', () => {
    expect(matchMessage('!coins give', index)).toMatchObject({
      key: 'currency:coins',
      sub: null,
      argsText: 'give',
    });
  });

  it('leaves the arguments to the parser', () => {
    expect(matchMessage('!so "x', index)).toMatchObject({ key: 'c1', argsText: '"x' });
  });

  it('keeps the first command on a name clash', () => {
    const built = buildIndex([
      { key: 'c1', name: 'points', aliases: ['p'], subs: [null] },
      { key: 'commands:commands', name: 'commands', aliases: [], subs: [null] },
      { key: 'currency:points', name: 'points', aliases: [], subs: [null] },
      { key: 'other:x', name: 'x', aliases: ['P'], subs: [null] },
    ]);
    expect(matchMessage('!points', built.index)).toMatchObject({ key: 'c1' });
    expect(built.conflicts.get('currency:points')).toBe('!points is taken by !points');
    expect(built.conflicts.get('other:x')).toBe('!p is taken by !points');
    expect(matchMessage('!x', built.index)).toBeUndefined();
    expect(built.conflicts.has('c1')).toBe(false);
    expect(conflicts.size).toBe(0);
  });
});
