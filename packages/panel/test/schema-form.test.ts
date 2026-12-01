import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { choice } from '@petalbot/sdk';
import {
  fieldErrors,
  humanize,
  missingErrors,
  patchOf,
  setPath,
  settingsFields,
} from '../src/settings/schema.ts';

const schema = z.toJSONSchema(
  z.object({
    volume: z.number().min(0).max(100).default(50).describe('How loud alerts play'),
    enabled: z.boolean().default(true),
    mode: z.enum(['chat', 'whisper']).default('chat'),
    greeting: z.string().max(200).optional(),
    email: z.email().optional(),
    count: z.number().int().default(3),
    banned: z.array(z.string()).default([]),
    limits: z.object({ perMinute: z.number().int().min(1).default(20) }).prefault({}),
    either: z.union([z.string(), z.number()]).optional(),
    title: z.string().meta({ title: 'Stream title' }),
  }),
  { io: 'input', unrepresentable: 'any' },
) as Record<string, unknown>;

describe('settingsFields', () => {
  it('turns zod JSON Schema into form fields', () => {
    const fields = settingsFields(schema);
    expect(fields.map((field) => [field.key, field.kind])).toEqual([
      ['volume', 'number'],
      ['enabled', 'boolean'],
      ['mode', 'enum'],
      ['greeting', 'string'],
      ['email', 'string'],
      ['count', 'number'],
      ['banned', 'list'],
      ['limits', 'object'],
      ['either', 'unsupported'],
      ['title', 'string'],
    ]);
    expect(fields[0]).toMatchObject({
      label: 'Volume',
      info: 'How loud alerts play',
      defaultValue: 50,
      minimum: 0,
      maximum: 100,
      integer: false,
      required: false,
      hasDefault: true,
    });
    expect(fields[2]).toMatchObject({ options: ['chat', 'whisper'] });
    expect(fields[3]).toMatchObject({ maxLength: 200, hasDefault: false, required: false });
    expect(fields[4]).toMatchObject({ format: 'email' });
    // zod's safe-integer bounds are not shown as limits
    expect(fields[5]).toMatchObject({ integer: true });
    expect(fields[5]).not.toHaveProperty('minimum');
    expect(fields[7]).toMatchObject({
      fields: [
        { key: 'perMinute', path: ['limits', 'perMinute'], label: 'Per minute', minimum: 1 },
      ],
    });
    expect(fields[9]).toMatchObject({ label: 'Stream title', required: true });
    expect(settingsFields(null)).toEqual([]);
  });

  it('humanizes keys', () => {
    expect(humanize('perMinute')).toBe('Per minute');
    expect(humanize('api_key')).toBe('Api key');
  });
});

describe('choice fields', () => {
  it('turns choice() fields into choice specs', () => {
    const schema = z.toJSONSchema(
      z.object({ counter: choice('counter.options').describe('Counter') }),
      { io: 'input' },
    ) as Record<string, unknown>;
    expect(settingsFields(schema)).toEqual([
      {
        key: 'counter',
        path: ['counter'],
        label: 'Counter',
        info: 'Counter',
        required: true,
        hasDefault: false,
        kind: 'choice',
        rpc: 'counter.options',
      },
    ]);
  });
});

describe('missingErrors', () => {
  it('asks to pick a choice and to fill in other required fields', () => {
    const schema = z.toJSONSchema(
      z.object({
        variable: choice('core.variables'),
        label: z.string(),
        note: z.string().optional(),
        size: z.number().default(3),
      }),
      { io: 'input' },
    ) as Record<string, unknown>;
    const errors = missingErrors(settingsFields(schema), { label: '' });
    expect([...errors]).toEqual([
      ['variable', 'Pick a variable'],
      ['label', 'Enter a value'],
    ]);
  });
});

describe('form values', () => {
  it('sets nested paths without touching siblings and removes cleared values', () => {
    const values = { a: 1, nested: { keep: true, x: 2 } };
    expect(setPath(values, ['nested', 'x'], 3)).toEqual({ a: 1, nested: { keep: true, x: 3 } });
    expect(setPath(values, ['a'], undefined)).toEqual({ nested: { keep: true, x: 2 } });
    expect(values).toEqual({ a: 1, nested: { keep: true, x: 2 } });
  });

  it('patches only editable top-level fields', () => {
    const fields = settingsFields(schema);
    const patch = patchOf(fields, {
      volume: 70,
      either: 'kept on the server',
      limits: { perMinute: 5, hidden: 1 },
      unknownKey: true,
    });
    expect(patch).toEqual({ volume: 70, limits: { perMinute: 5, hidden: 1 } });
  });
});

describe('units', () => {
  it('z.toJSONSchema keeps the unit meta', () => {
    const json = z.toJSONSchema(
      z.object({ cooldown: z.number().int().min(0).default(30).meta({ unit: 's' }) }),
      { io: 'input' },
    ) as unknown as { properties: { cooldown: Record<string, unknown> } };
    expect(json.properties.cooldown.unit).toBe('s');
  });

  it('settingsFields reads unit, description as info, and the default', () => {
    const json = z.toJSONSchema(
      z.object({
        cooldown: z
          .number()
          .int()
          .min(0)
          .default(30)
          .meta({ title: 'Cooldown', unit: 's', description: 'Per viewer' }),
      }),
      { io: 'input' },
    ) as Record<string, unknown>;
    expect(settingsFields(json)[0]).toMatchObject({
      label: 'Cooldown',
      unit: 's',
      info: 'Per viewer',
      defaultValue: 30,
      hasDefault: true,
    });
  });
});

describe('fieldErrors', () => {
  const fieldsOf = (shape: z.ZodRawShape) =>
    settingsFields(z.toJSONSchema(z.object(shape), { io: 'input' }));
  const errorOf = (fields: ReturnType<typeof fieldsOf>, value: unknown) =>
    fieldErrors(fields, { x: value }).get('x');

  it('int 0..3600 -> "abc"/3601/1.5/-1 give the from-to or whole-number error; 0 and 3600 pass', () => {
    const fields = fieldsOf({ x: z.number().int().min(0).max(3600).default(30) });
    expect(errorOf(fields, Number.NaN)).toBe('Enter a number from 0 to 3600');
    expect(errorOf(fields, 3601)).toBe('Enter a number from 0 to 3600');
    expect(errorOf(fields, -1)).toBe('Enter a number from 0 to 3600');
    expect(errorOf(fields, 1.5)).toBe('Enter a whole number');
    expect(errorOf(fields, 0)).toBeUndefined();
    expect(errorOf(fields, 3600)).toBeUndefined();
  });

  it('min only / max only wording', () => {
    expect(errorOf(fieldsOf({ x: z.number().min(1).default(1) }), 0)).toBe(
      'Enter a number of at least 1',
    );
    expect(errorOf(fieldsOf({ x: z.number().max(9).default(1) }), 10)).toBe(
      'Enter a number of at most 9',
    );
    expect(errorOf(fieldsOf({ x: z.number().default(1) }), Number.NaN)).toBe('Enter a number');
  });

  it('maxLength, email, uri', () => {
    expect(errorOf(fieldsOf({ x: z.string().max(3).default('') }), 'abcd')).toBe(
      'Use at most 3 characters',
    );
    expect(errorOf(fieldsOf({ x: z.email().optional() }), 'nope')).toBe('Enter an email address');
    expect(errorOf(fieldsOf({ x: z.email().optional() }), 'a@b.test')).toBeUndefined();
    expect(errorOf(fieldsOf({ x: z.url().optional() }), 'nope')).toBe('Enter a URL');
    expect(errorOf(fieldsOf({ x: z.url().optional() }), 'https://x.test')).toBeUndefined();
    // Empty optional values are fine.
    expect(errorOf(fieldsOf({ x: z.email().optional() }), undefined)).toBeUndefined();
  });

  it('a required field without value -> missingErrors text', () => {
    const fields = fieldsOf({ x: z.string(), pick: choice('core.variables') });
    expect([...fieldErrors(fields, {})]).toEqual([
      ['x', 'Enter a value'],
      ['pick', 'Pick a pick'],
    ]);
  });

  it('checks nested objects by path', () => {
    const fields = fieldsOf({
      limits: z.object({ perMinute: z.number().int().min(1).default(20) }).prefault({}),
    });
    expect([...fieldErrors(fields, { limits: { perMinute: 0 } })]).toEqual([
      ['limits.perMinute', 'Enter a number of at least 1'],
    ]);
  });
});
