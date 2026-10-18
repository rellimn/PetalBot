import { describe, expect, it } from 'vitest';
import type { Check, Condition, Setting, Variable } from '@petalbot/flows';
import { checkOnlyWhen } from '../../src/flows/only-when.ts';
import { VariableStore } from '../../src/flows/variable-store.ts';
import { openDatabase } from '../../src/storage/database.ts';

const fixed = (value: unknown): Setting => ({ kind: 'fixed', value });
const value = (expr: string): Setting => ({ kind: 'value', expr, ifMissing: 'stop' });
const text = (template: string): Setting => ({ kind: 'text', template });
const check = (left: Setting, op: Check['op'], right?: Setting): Check => ({
  left,
  op,
  ...(right === undefined ? {} : { right }),
  not: false,
});
const all = (...items: Check[]): Condition => ({ match: 'all', not: false, items });

const raids: Variable = {
  id: '01JDDDDDDDDDDDDDDDDDDDDDDD',
  name: 'raids',
  scope: 'global',
  type: 'number',
  default: 0,
  resetOnLive: false,
};
const hugs: Variable = {
  ...raids,
  id: '01JCCCCCCCCCCCCCCCCCCCCCCC',
  name: 'hugs',
  scope: 'viewer',
};
const mia = {
  id: 'u1',
  login: 'mia',
  displayName: 'Mia',
  platform: 'twitch',
  connection: 'twitch:robin',
};

function store(): VariableStore {
  const variables = new VariableStore(openDatabase(':memory:'));
  variables.save(raids);
  variables.save(hugs);
  return variables;
}

describe('checkOnlyWhen', () => {
  it('passes without checks', () => {
    expect(checkOnlyWhen(undefined, new Map(), store())).toEqual({ passed: true });
  });

  it('passes, fails and reports the failing check', () => {
    const atLeast = check(value('raid.viewers'), 'atLeast', fixed(10));
    const condition = all(atLeast);
    expect(checkOnlyWhen(condition, new Map([['raid', { viewers: 12 }]]), store())).toEqual({
      passed: true,
    });
    expect(checkOnlyWhen(condition, new Map([['raid', { viewers: 5 }]]), store())).toEqual({
      passed: false,
      failing: atLeast,
    });
  });

  it('names the first item of an any that fails', () => {
    const first = check(value('raid.viewers'), 'atLeast', fixed(10));
    const second = check(value('raid.viewers'), 'equals', fixed(1));
    const result = checkOnlyWhen(
      { match: 'any', not: false, items: [first, second] },
      new Map([['raid', { viewers: 5 }]]),
      store(),
    );
    expect(result).toEqual({ passed: false, failing: first });
  });

  it('treats a missing value as not set', () => {
    const roots = new Map([['message', { text: 'hi' }]]);
    expect(
      checkOnlyWhen(all(check(value('message.replyTo.user'), 'isSet')), roots, store()).passed,
    ).toBe(false);
    expect(
      checkOnlyWhen(all(check(value('message.replyTo'), 'equals', fixed('x'))), roots, store())
        .passed,
    ).toBe(false);
    expect(
      checkOnlyWhen(all({ ...check(value('message.replyTo'), 'isSet'), not: true }), roots, store())
        .passed,
    ).toBe(true);
  });

  it('reads variables, global and per viewer', () => {
    const variables = store();
    variables.write(raids.id, 3);
    variables.write(hugs.id, 7, mia);
    const roots = new Map<string, unknown>([['user', mia]]);
    expect(
      checkOnlyWhen(all(check(value(`vars.#${raids.id}`), 'equals', fixed(3))), roots, variables)
        .passed,
    ).toBe(true);
    expect(
      checkOnlyWhen(all(check(value(`vars.#${hugs.id}`), 'atLeast', fixed(7))), roots, variables)
        .passed,
    ).toBe(true);
  });

  it('renders a template right side', () => {
    const roots = new Map<string, unknown>([
      ['message', { text: 'Mia' }],
      ['user', mia],
    ]);
    expect(
      checkOnlyWhen(
        all(check(value('message.text'), 'equals', text('{user.displayName}'))),
        roots,
        store(),
      ).passed,
    ).toBe(true);
  });

  it('reports an unknown variable as an error', () => {
    const result = checkOnlyWhen(
      all(check(value('vars.#01JZZZZZZZZZZZZZZZZZZZZZZZ'), 'isSet')),
      new Map(),
      store(),
    );
    expect(result).toMatchObject({
      passed: false,
      error: expect.stringContaining('variable') as string,
    });
  });
});
