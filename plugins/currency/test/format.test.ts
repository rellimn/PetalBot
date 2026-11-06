import { describe, expect, it } from 'vitest';
import { historyText } from '../src/panel/format.ts';

const mod = { kind: 'user', user: { id: 'u', name: 'robin', role: 'mod' } } as const;

describe('history text', () => {
  it('calls a person taking balance a removal', () => {
    expect(historyText({ kind: 'spend', actor: mod, reason: null })).toBe('Removed by robin');
  });
  it('keeps spending by flows and plugins', () => {
    expect(
      historyText({
        kind: 'spend',
        actor: { kind: 'flow', flowId: 'f', name: 'Redeem' },
        reason: null,
      }),
    ).toBe('Spent by Redeem');
  });
  it('says Imported', () => {
    expect(historyText({ kind: 'import', actor: mod, reason: null })).toBe('Imported by robin');
  });
});
