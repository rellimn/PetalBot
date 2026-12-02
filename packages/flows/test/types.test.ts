import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { ConnectionId, Target, Viewer, choice, codecs, time } from '@petalbot/sdk';
import { ChatMessage, chatContract } from '../../../plugins/chat/src/contract.ts';
import {
  assignable,
  fieldsOf,
  fieldsOfType,
  humanize,
  mergeTypes,
  typeOf,
  type FlowType,
} from '../src/types.ts';

const objectFields = (type: FlowType) => {
  if (type.kind !== 'object') throw new Error(`expected an object, got ${type.kind}`);
  return type.fields;
};

describe('typeOf', () => {
  it('reads users in a payload with a source as viewers', () => {
    const fields = objectFields(typeOf(ChatMessage, { userAsViewer: true }));
    expect(fields.user?.type.kind).toBe('viewer');
    const replyTo = fields.replyTo;
    expect(replyTo?.optional).toBe(true);
    expect(replyTo && objectFields(replyTo.type).user?.type.kind).toBe('viewer');
  });

  it("keeps a viewer's extra fields", () => {
    const user = objectFields(typeOf(ChatMessage, { userAsViewer: true })).user?.type;
    expect(user).toMatchObject({ kind: 'viewer', extra: { badges: { type: { kind: 'object' } } } });
    const fields = user ? fieldsOfType(user) : {};
    expect(Object.keys(fields)).toEqual([
      'id',
      'login',
      'displayName',
      'platform',
      'connection',
      'badges',
    ]);
    expect(typeOf(Viewer)).toEqual({ kind: 'viewer' });
  });

  it('leaves user-shaped objects without a connection as objects elsewhere', () => {
    expect(objectFields(typeOf(ChatMessage)).user?.type.kind).toBe('object');
  });

  it('recognizes the SDK types', () => {
    expect(typeOf(Viewer).kind).toBe('viewer');
    expect(typeOf(ConnectionId).kind).toBe('connection');
    expect(typeOf(Target).kind).toBe('target');
  });

  it('reads numbers, enums and choices', () => {
    expect(typeOf(z.number().int().min(1))).toEqual({ kind: 'number', integer: true, min: 1 });
    expect(typeOf(z.number().max(5))).toEqual({ kind: 'number', integer: false, max: 5 });
    expect(typeOf(z.enum(['a', 'b']))).toEqual({ kind: 'text', values: ['a', 'b'] });
    expect(typeOf(choice('counter.options'))).toEqual({ kind: 'text', choice: 'counter.options' });
    expect(typeOf(z.boolean())).toEqual({ kind: 'yesno' });
    expect(typeOf(z.array(z.string()))).toEqual({ kind: 'list', of: { kind: 'text' } });
  });

  it('marks what flows cannot use as unsupported', () => {
    expect(typeOf(z.record(z.string(), z.string())).kind).toBe('unsupported');
    expect(typeOf(codecs.isoDate()).kind).toBe('unsupported');
    expect(typeOf(z.union([z.string(), z.number()])).kind).toBe('unsupported');
  });

  it('labels fields by description, else by the humanized key', () => {
    const fields = fieldsOf(
      z.object({ newBalance: z.number(), step: z.number().describe('How much one click adds') }),
    );
    expect(fields.newBalance?.label).toBe('New balance');
    expect(fields.step?.label).toBe('How much one click adds');
  });

  it('takes the label from the title and the description from the description', () => {
    const fields = fieldsOf(
      z.object({ a: z.string().meta({ title: 'Name', description: 'With or without @.' }) }),
    );
    expect(fields.a).toEqual({
      type: { kind: 'text' },
      optional: false,
      label: 'Name',
      description: 'With or without @.',
    });
  });

  it('keeps a description without a title as the label', () => {
    const field = fieldsOf(z.object({ a: z.string().describe('Viewer') })).a;
    expect(field?.label).toBe('Viewer');
    expect(field).not.toHaveProperty('description');
  });

  it('humanizes the key without either', () => {
    expect(fieldsOf(z.object({ messageId: z.string() })).messageId?.label).toBe('Message id');
  });

  it('finds a title through optional and default', () => {
    const field = fieldsOf(
      z.object({ a: z.number().meta({ title: 'Seconds', description: 'x' }).optional() }),
    ).a;
    expect(field).toMatchObject({ label: 'Seconds', description: 'x', optional: true });
  });

  it('marks optional, defaulted and nullable fields optional', () => {
    const fields = fieldsOf(
      z.object({ a: z.string().optional(), b: z.number().default(1), c: z.string().nullable() }),
    );
    expect([fields.a?.optional, fields.b?.optional, fields.c?.optional]).toEqual([
      true,
      true,
      true,
    ]);
  });
});

describe('choices with create', () => {
  it('carries the create mutation', () => {
    expect(typeOf(choice('x.items', { create: 'x.create', createLabel: 'command' }))).toEqual({
      kind: 'text',
      choice: 'x.items',
      create: { rpc: 'x.create', label: 'command' },
    });
  });
});

describe('times', () => {
  it('reads the time mark', () => {
    expect(typeOf(time())).toEqual({ kind: 'time' });
    expect(typeOf(z.object({ since: time().optional() }))).toEqual({
      kind: 'object',
      fields: { since: { type: { kind: 'time' }, optional: true, label: 'Since' } },
    });
  });

  it('assigns times only to times', () => {
    expect(assignable({ kind: 'time' }, { kind: 'time' })).toBe(true);
    expect(assignable({ kind: 'time' }, { kind: 'number', integer: true })).toBe(false);
    expect(assignable({ kind: 'number', integer: true }, { kind: 'time' })).toBe(false);
  });
});

describe('humanize', () => {
  it('splits camel case and capitalizes', () => {
    expect(humanize('newBalance')).toBe('New balance');
    expect(humanize('id')).toBe('Id');
    expect(humanize('giftSubscription')).toBe('Gift subscription');
  });
});

describe('assignable', () => {
  const text: FlowType = { kind: 'text' };
  const number: FlowType = { kind: 'number', integer: false };
  it('allows numbers into text but not text into numbers', () => {
    expect(assignable(number, text)).toBe(true);
    expect(assignable(text, number)).toBe(false);
  });

  it('allows a connection where a target is expected', () => {
    expect(assignable({ kind: 'connection' }, { kind: 'target' })).toBe(true);
    expect(assignable({ kind: 'target' }, { kind: 'connection' })).toBe(false);
  });

  it('allows a viewer into an object of some of its fields', () => {
    const target = typeOf(z.object({ id: z.string(), displayName: z.string() }));
    expect(assignable({ kind: 'viewer' }, target)).toBe(true);
    expect(assignable({ kind: 'viewer' }, typeOf(z.object({ tier: z.number() })))).toBe(false);
  });

  it('allows a chat message where a reply target is expected', () => {
    const to = objectFields(typeOf(chatContract.rpc.reply.input, { userAsViewer: true })).to;
    expect(to).toBeDefined();
    if (to === undefined) return;
    expect(assignable(typeOf(ChatMessage, { userAsViewer: true }), to.type)).toBe(true);
  });

  it('checks list elements', () => {
    expect(assignable({ kind: 'list', of: number }, { kind: 'list', of: text })).toBe(true);
    expect(assignable({ kind: 'list', of: text }, { kind: 'list', of: number })).toBe(false);
  });
});

describe('mergeTypes', () => {
  const text: FlowType = { kind: 'text' };
  const number: FlowType = { kind: 'number', integer: false };

  it('keeps shared fields and makes one-sided ones optional', () => {
    expect(
      mergeTypes([
        {
          kind: 'object',
          fields: {
            a: { type: text, optional: false, label: 'A' },
            b: { type: text, optional: false, label: 'B' },
          },
        },
        { kind: 'object', fields: { a: { type: text, optional: false, label: 'A' } } },
      ]),
    ).toEqual({
      kind: 'object',
      fields: {
        a: { type: text, optional: false, label: 'A' },
        b: { type: text, optional: true, label: 'B' },
      },
    });
  });

  it("merges a viewer's extra fields", () => {
    const badges = {
      type: { kind: 'object', fields: {} },
      optional: false,
      label: 'Badges',
    } as const;
    expect(mergeTypes([{ kind: 'viewer', extra: { badges } }, { kind: 'viewer' }])).toEqual({
      kind: 'viewer',
      extra: { badges: { ...badges, optional: true } },
    });
    expect(mergeTypes([{ kind: 'viewer' }, { kind: 'viewer' }])).toEqual({ kind: 'viewer' });
  });

  it('widens numbers and joins text values', () => {
    expect(
      mergeTypes([
        { kind: 'number', integer: true, min: 1 },
        { kind: 'number', integer: false, min: 0 },
      ]),
    ).toEqual({ kind: 'number', integer: false, min: 0 });
    expect(mergeTypes([{ kind: 'number', integer: true, min: 1 }, number])).toEqual(number);
    expect(
      mergeTypes([
        { kind: 'text', values: ['a'] },
        { kind: 'text', values: ['b'] },
      ]),
    ).toEqual({ kind: 'text', values: ['a', 'b'] });
    expect(mergeTypes([{ kind: 'text', values: ['a'] }, text])).toEqual(text);
  });

  it('gives up on kinds that differ', () => {
    expect(mergeTypes([number, text])).toEqual({
      kind: 'unsupported',
      why: 'differs between triggers',
    });
  });
});
