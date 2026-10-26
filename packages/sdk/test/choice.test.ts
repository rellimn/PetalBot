import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CHOICE_META_KEY, Choices, choice, choiceOf, createOf } from '../src/choice.ts';
import { defineContract } from '../src/contract.ts';
import { Result } from '../src/result.ts';

describe('choice', () => {
  it('is a string field that names its RPC, through describe, default, optional and nullable', () => {
    expect(choice('counter.options').parse('a')).toBe('a');
    expect(choiceOf(choice('counter.options'))).toBe('counter.options');
    expect(choiceOf(choice('counter.options').describe('Counter'))).toBe('counter.options');
    expect(choiceOf(choice('counter.options').default('a'))).toBe('counter.options');
    expect(choiceOf(choice('counter.options').describe('C').default('a'))).toBe('counter.options');
    expect(choiceOf(choice('counter.options').optional())).toBe('counter.options');
    expect(choiceOf(choice('counter.options').nullable())).toBe('counter.options');
    expect(choiceOf(z.string())).toBeUndefined();
    expect(choiceOf(z.string().default('x'))).toBeUndefined();
  });

  it('puts the RPC name into the JSON Schema of the field', () => {
    const schema = z.object({ counter: choice('counter.options').describe('Counter') });
    const json = z.toJSONSchema(schema, { io: 'input' }) as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(json.properties.counter).toMatchObject({
      type: 'string',
      description: 'Counter',
      [CHOICE_META_KEY]: 'counter.options',
    });
  });

  it('describes the output of a choices RPC', () => {
    expect(Choices.parse([{ value: 'a', label: 'A' }])).toEqual([{ value: 'a', label: 'A' }]);
    expect(Choices.safeParse([{ value: 'a' }]).success).toBe(false);
  });

  it('records a create mutation', () => {
    const field = choice('x.items', { create: 'x.create', createLabel: 'command' });
    expect(createOf(field)).toEqual({ rpc: 'x.create', label: 'command' });
    expect(createOf(field.describe('Item').optional())).toEqual({
      rpc: 'x.create',
      label: 'command',
    });
    expect(choiceOf(field)).toBe('x.items');
    expect(createOf(choice('x.items'))).toBeUndefined();
  });

  it('refuses a create that is not an own panel mutation', () => {
    const contract = (create: string, rpc: Record<string, unknown>) =>
      defineContract({
        id: 'x',
        version: '1.0.0',
        events: {
          used: {
            schema: z.object({ item: choice('x.items', { create, createLabel: 'item' }) }),
            flow: { label: 'Used', filter: ['item'] },
          },
        },
        rpc: {
          items: { kind: 'query', output: Choices, expose: { panel: 'mod' } },
          ...rpc,
        } as never,
      });
    const created = Result(z.object({ value: z.string() }), []);
    expect(() =>
      contract('x.create', {
        create: {
          input: z.object({ name: z.string() }),
          output: created,
          expose: { panel: 'mod' },
        },
      }),
    ).not.toThrow();
    expect(() => contract('x.nope', {})).toThrow(
      'choice("x.items") create "x.nope" must name an own mutation with expose.panel',
    );
    expect(() =>
      contract('x.create', {
        create: {
          kind: 'query',
          input: z.object({ name: z.string() }),
          output: created,
          expose: { panel: 'mod' },
        },
      }),
    ).toThrow('must name an own mutation with expose.panel');
    expect(() =>
      contract('x.create', { create: { input: z.object({ name: z.string() }), output: created } }),
    ).toThrow('must name an own mutation with expose.panel');
  });
});
