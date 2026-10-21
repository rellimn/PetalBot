import { describe, expect, it } from 'vitest';
import { toIds, toNames, variableIdsOf } from '../src/template.ts';

const variables = [
  { id: 'H1', name: 'hydrate', scope: 'global' as const },
  { id: 'G1', name: 'goal', scope: 'global' as const },
  { id: 'U1', name: 'hugs', scope: 'viewer' as const },
];

describe('display templates', () => {
  it('converts names and ids both ways', () => {
    expect(toIds('{vars.hydrate} / {vars.goal|number} hydrates', variables)).toEqual({
      ok: true,
      text: '{vars.#H1} / {vars.#G1 | number} hydrates',
    });
    expect(toNames('{vars.#H1} / {vars.#G1 | number} hydrates', variables)).toBe(
      '{vars.hydrate} / {vars.goal | number} hydrates',
    );
    expect(toNames('{vars.#GONE} left', variables)).toBe('{vars.#GONE} left');
  });

  it('refuses what is not a global variable', () => {
    expect(toIds('{user.name}', variables)).toEqual({
      ok: false,
      error: 'Only variables can be shown here',
    });
    expect(toIds('{vars.nope}', variables)).toEqual({ ok: false, error: 'No variable "nope"' });
    expect(toIds('{vars.hugs}', variables)).toEqual({
      ok: false,
      error: '"hugs" is per viewer; only global variables can be shown here',
    });
    expect(toIds('{vars.hydrate', variables)).toEqual({ ok: false, error: 'Unclosed {' });
  });

  it('lists the ids once each', () => {
    expect(variableIdsOf('{vars.#H1} {vars.#G1} {vars.#H1}')).toEqual(['H1', 'G1']);
    expect(variableIdsOf('{vars.#H1')).toEqual([]);
  });
});
