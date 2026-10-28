import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  checkContract,
  defineContract,
  type ContractShape,
  type OverlayDef,
} from '../src/contract.ts';
import { Choices, choice } from '../src/choice.ts';
import { TriggerFields } from '../src/trigger-fields.ts';
import { Result, defineFailure } from '../src/result.ts';

describe('defineContract', () => {
  it('returns the contract unchanged', () => {
    const contract = { id: 'quotes', version: '1.0.0' } as const;
    expect(defineContract(contract)).toBe(contract);
  });

  it('exports its runtime checks as checkContract', () => {
    expect(() => {
      checkContract({ id: 'quotes', version: '1.0.0' });
    }).not.toThrow();
    expect(() => {
      checkContract({ id: 'Quotes', version: '1.0.0' });
    }).toThrow(/Invalid contract id/);
  });

  it.each(['Quotes', '1quotes', 'quo.tes', 'quo_tes', ''])('rejects id %j', (id) => {
    expect(() => defineContract({ id, version: '1.0.0' })).toThrow(/Invalid contract id/);
  });

  it.each(['1.0', 'v1.0.0', '1.0.0-beta'])('rejects version %j', (version) => {
    expect(() => defineContract({ id: 'quotes', version })).toThrow(/Invalid version/);
  });

  it('rejects member names containing dots', () => {
    expect(() =>
      defineContract({
        id: 'quotes',
        version: '1.0.0',
        events: { 'added.now': { schema: z.object({}) } },
      }),
    ).toThrow(/Invalid member name "added.now"/);
  });
});
describe('defineContract overlays', () => {
  const stream: ContractShape = defineContract({
    id: 'stream',
    version: '1.0.0',
    events: {
      follow: { schema: z.object({}), expose: ['overlay'] },
      online: { schema: z.object({}), expose: ['panel'] },
    },
    rpc: {
      recent: { input: z.object({}), output: z.object({}), expose: { overlay: true } },
      reset: { input: z.object({}), output: z.object({}), expose: { panel: 'owner' } },
    },
  });

  /** A contract typed as ContractShape skips the compile-time checks, so the runtime ones run. */
  const withOverlay = (overlay: Partial<OverlayDef>, name = 'box'): ContractShape => ({
    id: 'alerts',
    version: '1.0.0',
    events: { shown: { schema: z.object({}), expose: ['overlay'] } },
    overlays: {
      [name]: { dependencies: [stream], config: z.object({}), events: [], rpc: [], ...overlay },
    },
  });

  it('accepts exposed names of the own contract and the overlay dependencies', () => {
    expect(() =>
      defineContract(
        withOverlay({ events: ['stream.follow', 'alerts.shown'], rpc: ['stream.recent'] }),
      ),
    ).not.toThrow();
  });

  it.each([
    [{ events: ['stream.online'] }, '"stream.online", which is not an event exposed to overlays'],
    [{ events: ['stream.missing'] }, '"stream.missing", which is not an event exposed'],
    [{ events: ['stream.follow'], dependencies: [] }, '"stream.follow", which is not an event'],
    [{ rpc: ['stream.reset'] }, '"stream.reset", which is not an RPC exposed to overlays'],
  ])('rejects %o', (overlay, message) => {
    expect(() => defineContract(withOverlay(overlay))).toThrow(message);
  });

  it('rejects overlay names that do not fit into a URL segment', () => {
    expect(() => defineContract(withOverlay({}, 'Alert Box'))).toThrow(
      'Invalid overlay name "Alert Box" in contract "alerts"',
    );
  });
});

describe('defineContract members', () => {
  it('accepts RPCs without input', () => {
    const contract = defineContract({
      id: 'quotes',
      version: '1.0.0',
      rpc: { list: { output: z.array(z.string()) } },
    });
    expect(contract.rpc.list.output).toBeDefined();
  });

  it('accepts the RPC kinds query and mutation', () => {
    expect(() =>
      defineContract({
        id: 'quotes',
        version: '1.0.0',
        rpc: {
          list: { kind: 'query', output: z.array(z.string()) },
          add: { kind: 'mutation', output: z.object({}) },
          clear: { output: z.object({}) },
        },
      }),
    ).not.toThrow();
  });

  it('rejects an unknown RPC kind', () => {
    // Typed loosely on purpose: plain JS or a cast skips the compile-time check.
    const shape = {
      id: 'quotes',
      version: '1.0.0',
      rpc: { list: { kind: 'read', output: z.array(z.string()) } },
    } as unknown as ContractShape;
    expect(() => defineContract(shape)).toThrow(
      'Invalid kind "read" of RPC "list" in contract "quotes" (expected "query" or "mutation")',
    );
  });

  it('rejects a member name used in two groups', () => {
    const shape: ContractShape = {
      id: 'quotes',
      version: '1.0.0',
      events: { added: { schema: z.object({}) } },
      rpc: { added: { output: z.object({}) } },
    };
    expect(() => defineContract(shape)).toThrow(
      'Member name "added" is used in both events and rpc of contract "quotes"',
    );
  });

  it('rejects invalid widget ids', () => {
    const shape: ContractShape = { id: 'quotes', version: '1.0.0', widgets: { Big: {} } };
    expect(() => defineContract(shape)).toThrow(/Invalid widget id "Big" in contract "quotes"/);
  });
});

describe('defineContract choice() fields', () => {
  /** Typed as ContractShape: skips the compile-time check, so the runtime one runs. */
  const withChoice = (rpc: string, rpcDefs: ContractShape['rpc']): ContractShape => ({
    id: 'counter',
    version: '1.0.0',
    ...(rpcDefs ? { rpc: rpcDefs } : {}),
    widgets: { value: { config: z.object({ counter: choice(rpc).describe('Counter') }) } },
  });
  const options = { kind: 'query' as const, output: Choices, expose: { panel: 'mod' as const } };

  it('accepts an own query RPC without input that is exposed to the panel', () => {
    expect(() => defineContract(withChoice('counter.options', { options }))).not.toThrow();
  });

  it.each([
    ['a typo', 'counter.option', { options }],
    ['a foreign RPC', 'chat.options', { options }],
    ['an RPC with input', 'counter.options', { options: { ...options, input: z.object({}) } }],
    [
      'an RPC not exposed to the panel',
      'counter.options',
      { options: { kind: 'query' as const, output: Choices } },
    ],
    [
      'a mutation',
      'counter.options',
      { options: { output: Choices, expose: { panel: 'mod' as const } } },
    ],
  ] as const)('rejects choice() fields whose RPC is not usable: %s', (_case, rpc, defs) => {
    expect(() => defineContract(withChoice(rpc, defs))).toThrow(
      `Widget "value" of contract "counter": field "counter" uses choice("${rpc}"), which must name an own query RPC without input and with expose.panel`,
    );
  });

  it('checks settings and overlay configs too', () => {
    const settings: ContractShape = {
      id: 'counter',
      version: '1.0.0',
      settings: z.object({ favorite: choice('counter.nope').optional() }),
    };
    expect(() => defineContract(settings)).toThrow(
      /^Settings of contract "counter": field "favorite"/,
    );
    const overlay: ContractShape = {
      id: 'counter',
      version: '1.0.0',
      overlays: {
        display: { config: z.object({ c: choice('counter.nope') }), events: [], rpc: [] },
      },
    };
    expect(() => defineContract(overlay)).toThrow(
      /^Overlay "display" of contract "counter": field "c"/,
    );
  });
});

describe('defineContract secrets', () => {
  it('accepts user-settable, internal and keyed secrets', () => {
    const contract = defineContract({
      id: 'twitch',
      version: '1.0.0',
      secrets: {
        clientSecret: { userSettable: true, label: 'Client secret', description: 'From the app' },
        tokens: { schema: z.object({ accessToken: z.string() }), keyed: true },
        plain: {},
      },
    });
    expect(Object.keys(contract.secrets)).toEqual(['clientSecret', 'tokens', 'plain']);
  });

  it.each(['client/secret', 'client.secret', '1st', ''])('rejects secret name %j', (name) => {
    expect(() =>
      defineContract({ id: 'twitch', version: '1.0.0', secrets: { [name]: {} } }),
    ).toThrow(`Invalid secret name "${name}" in contract "twitch"`);
  });

  it('requires a label on user-settable secrets', () => {
    const shape: ContractShape = {
      id: 'twitch',
      version: '1.0.0',
      secrets: { key: { userSettable: true, label: '  ' } },
    };
    expect(() => defineContract(shape)).toThrow(
      'Secret "key" of contract "twitch" is user-settable and needs a label',
    );
  });

  it('allows no schema and no keyed on user-settable secrets', () => {
    const withSchema = {
      id: 'twitch',
      version: '1.0.0',
      secrets: { key: { userSettable: true, label: 'Key', schema: z.string() } },
    } as unknown as ContractShape;
    expect(() => defineContract(withSchema)).toThrow(
      'Secret "key" of contract "twitch" is user-settable, so it is a plain string without a schema',
    );
    const keyed = {
      id: 'twitch',
      version: '1.0.0',
      secrets: { key: { userSettable: true, label: 'Key', keyed: true } },
    } as unknown as ContractShape;
    expect(() => defineContract(keyed)).toThrow(
      'Secret "key" of contract "twitch": keyed user-settable secrets are not supported yet',
    );
  });

  it('requires keyed to be a boolean on internal secrets', () => {
    const shape = {
      id: 'twitch',
      version: '1.0.0',
      secrets: { tokens: { keyed: 'yes' } },
    } as unknown as ContractShape;
    expect(() => defineContract(shape)).toThrow(
      'Secret "tokens" of contract "twitch": keyed must be true or false',
    );
  });
});

describe('defineContract failure codes', () => {
  const missing = defineFailure({ code: 'missing', reason: 'not-found', details: z.object({}) });
  const alsoMissing = defineFailure({ code: 'missing', reason: 'custom', details: z.object({}) });

  it('accepts one definition reused across RPCs and providers', () => {
    const shape: ContractShape = {
      id: 'quotes',
      version: '1.0.0',
      rpc: {
        get: { output: Result(z.object({}), [missing]) },
        remove: { output: Result(z.object({}), [missing]) },
      },
      providers: {
        store: {
          methods: { load: { input: z.object({}), output: Result(z.object({}), [missing]) } },
        },
      },
    };
    expect(() => {
      checkContract(shape);
    }).not.toThrow();
  });

  it('rejects two definitions of one code, also when nested or in a provider', () => {
    const message = 'Failure code "missing" has two definitions in contract "quotes"';
    const top: ContractShape = {
      id: 'quotes',
      version: '1.0.0',
      rpc: {
        get: { output: Result(z.object({}), [missing]) },
        remove: { output: Result(z.object({}), [alsoMissing]) },
      },
    };
    expect(() => {
      checkContract(top);
    }).toThrow(message);
    const nested: ContractShape = {
      id: 'quotes',
      version: '1.0.0',
      rpc: {
        get: { output: Result(z.object({}), [missing]) },
        all: { output: z.record(z.string(), Result(z.object({}), [alsoMissing]).nullable()) },
      },
    };
    expect(() => {
      checkContract(nested);
    }).toThrow(message);
    const provider: ContractShape = {
      id: 'quotes',
      version: '1.0.0',
      rpc: { get: { output: Result(z.object({}), [missing]) } },
      providers: {
        store: {
          methods: { load: { input: z.object({}), output: Result(z.object({}), [alsoMissing]) } },
        },
      },
    };
    expect(() => {
      checkContract(provider);
    }).toThrow(message);
    const inbound: ContractShape = {
      id: 'quotes',
      version: '1.0.0',
      rpc: { get: { output: Result(z.object({}), [missing]) } },
      providers: { store: { inbound: { lost: Result(z.object({}), [alsoMissing]) } } },
    };
    expect(() => {
      checkContract(inbound);
    }).toThrow(message);
  });
});

describe('defineContract timeouts', () => {
  const withTimeout = (timeoutMs: number): ContractShape => ({
    id: 'a',
    version: '1.0.0',
    rpc: { x: { output: z.object({}), timeoutMs } },
  });

  it('accepts timeouts from 1 to 120000 ms on RPCs and provider methods', () => {
    expect(() => {
      checkContract(withTimeout(0));
    }).toThrow(/timeoutMs/);
    expect(() => {
      checkContract(withTimeout(120_001));
    }).toThrow(/timeoutMs/);
    expect(() => {
      checkContract(withTimeout(1.5));
    }).toThrow(/timeoutMs/);
    expect(() => {
      checkContract(withTimeout(120_000));
    }).not.toThrow();
    expect(() => {
      checkContract(withTimeout(1));
    }).not.toThrow();
    const provider = (timeoutMs: number): ContractShape => ({
      id: 'a',
      version: '1.0.0',
      providers: {
        p: { methods: { m: { input: z.object({}), output: z.object({}), timeoutMs } } },
      },
    });
    expect(() => {
      checkContract(provider(0));
    }).toThrow(/timeoutMs/);
    expect(() => {
      checkContract(provider(5000));
    }).not.toThrow();
  });
});

describe('defineContract flow marks', () => {
  const base = { id: 'a', version: '1.0.0' } as const;
  const event = (flow: unknown) =>
    ({
      ...base,
      events: { raid: { schema: z.object({ from: z.string() }), flow } },
    }) as ContractShape;

  it('checks labels and filters of events', () => {
    expect(() => {
      checkContract(event({ label: ' ' }));
    }).toThrow(/label/);
    expect(() => {
      checkContract(event({ label: 'Raid', filter: ['to'] }));
    }).toThrow(/filter "to"/);
    expect(() => {
      checkContract(event({ label: 'Raid', filter: ['from', 'from'] }));
    }).toThrow(/twice/);
    expect(() => {
      checkContract(event({ label: 'Raid', filter: ['from'] }));
    }).not.toThrow();
    const nonObject = {
      ...base,
      events: { n: { schema: z.number(), flow: { label: 'N', filter: ['x'] } } },
    } as ContractShape;
    expect(() => {
      checkContract(nonObject);
    }).toThrow(/object schema/);
  });

  it('checks labels of RPCs and keeps retryable off queries', () => {
    const rpc = (def: unknown) => ({ ...base, rpc: { q: def } }) as ContractShape;
    expect(() => {
      checkContract(rpc({ output: z.object({}), flow: { label: '' } }));
    }).toThrow(/label/);
    expect(() => {
      checkContract(
        rpc({ kind: 'query', output: z.object({}), flow: { label: 'Q', retryable: true } }),
      );
    }).toThrow(/retryable/);
    expect(() => {
      checkContract(rpc({ output: z.object({}), flow: { label: 'Give', retryable: true } }));
    }).not.toThrow();
  });
});

describe('defineContract provider slots', () => {
  const slot = (def: unknown) =>
    ({ id: 'chat', version: '1.0.0', providers: { platform: def } }) as ContractShape;

  it('accepts key, info, methods and inbound only', () => {
    expect(() => {
      checkContract(
        slot({
          key: z.string(),
          info: z.object({}),
          methods: { send: { input: z.object({}), output: z.object({}) } },
          inbound: { message: z.object({}) },
        }),
      );
    }).not.toThrow();
    expect(() => {
      checkContract(slot({ send: { input: z.object({}), output: z.object({}) } }));
    }).toThrow('Provider slot "platform" of contract "chat": move methods under "methods"');
  });

  it('checks member names of methods and inbound', () => {
    expect(() => {
      checkContract(
        slot({ methods: { 'bad-name': { input: z.object({}), output: z.object({}) } } }),
      );
    }).toThrow(/bad-name/);
    expect(() => {
      checkContract(slot({ inbound: { 'bad-name': z.object({}) } }));
    }).toThrow(/bad-name/);
  });
});

describe('trigger fields marks', () => {
  const contract = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    defineContract({
      id: 'x',
      version: '1.0.0',
      events: {
        used: {
          schema: z.object({ item: z.string(), args: z.record(z.string(), z.unknown()) }),
          flow: { label: 'Used', filter: ['item'], fields: fields as never },
        },
        changed: { schema: z.object({}) },
      },
      rpc: {
        argTypes: { kind: 'query', output: TriggerFields },
        ...extra,
      } as never,
    });
  const good = { by: 'item', at: 'args', rpc: 'x.argTypes', refreshOn: 'x.changed' };

  it('checks trigger fields marks', () => {
    expect(() => contract(good)).not.toThrow();
    expect(() => contract({ ...good, by: 'other' })).toThrow(
      'fields.by "other" is not a filter field',
    );
    expect(() => contract({ ...good, at: 'nope' })).toThrow(
      'fields.at "nope" is not a top-level payload field',
    );
    expect(() => contract({ ...good, rpc: 'x.missing' })).toThrow(
      'fields.rpc "x.missing" must name an own query without input',
    );
    expect(() => contract({ ...good, refreshOn: 'x.gone' })).toThrow(
      'fields.refreshOn "x.gone" must name an own event',
    );
  });

  it('describes the typed fields', () => {
    expect(
      TriggerFields.safeParse({
        c1: { user: { label: 'User', optional: false, type: { kind: 'viewer' } } },
      }).success,
    ).toBe(true);
    expect(
      TriggerFields.safeParse({
        c1: { user: { label: 'User', optional: false, type: { kind: 'nope' } } },
      }).success,
    ).toBe(false);
  });
});

describe('defineContract permissions', () => {
  const editX = { label: 'Edit X', description: 'Does X.' };
  const withPermissions = (
    permissions: NonNullable<ContractShape['permissions']>,
    expose: NonNullable<ContractShape['rpc']>[string]['expose'] = {
      panel: 'mod',
      permission: 'editX',
    },
  ): ContractShape => ({
    id: 'p',
    version: '1.0.0',
    permissions,
    rpc: { doX: { output: z.object({}), expose } },
  });

  it('accepts declared permissions and an RPC that names one', () => {
    expect(() => {
      checkContract(withPermissions({ editX }));
    }).not.toThrow();
  });

  it('rejects invalid permission names', () => {
    expect(() => {
      checkContract(withPermissions({ 'edit-x': editX }, { panel: 'mod' }));
    }).toThrow(/Invalid permission name "edit-x"/);
  });

  it('needs a label and a description', () => {
    expect(() => {
      checkContract(withPermissions({ editX: { ...editX, label: ' ' } }));
    }).toThrow(/Permission "editX" of contract "p" needs a label/);
    expect(() => {
      checkContract(withPermissions({ editX: { ...editX, description: '' } }));
    }).toThrow(/Permission "editX" of contract "p" needs a description/);
  });

  it('limits label, description and group lengths', () => {
    expect(() => {
      checkContract(withPermissions({ editX: { ...editX, label: 'x'.repeat(61) } }));
    }).toThrow(/label of permission "editX" .* at most 60/);
    expect(() => {
      checkContract(withPermissions({ editX: { ...editX, description: 'x'.repeat(201) } }));
    }).toThrow(/description of permission "editX" .* at most 200/);
    expect(() => {
      checkContract(withPermissions({ editX: { ...editX, group: 'x'.repeat(41) } }));
    }).toThrow(/group of permission "editX" .* at most 40/);
  });

  it('rejects an RPC naming an undeclared permission', () => {
    expect(() => {
      checkContract(withPermissions({ editX }, { panel: 'mod', permission: 'nope' }));
    }).toThrow(/RPC "doX" of contract "p": permission "nope" is not declared/);
  });

  it('needs expose.panel "mod" next to a permission', () => {
    expect(() => {
      checkContract(withPermissions({ editX }, { panel: 'owner', permission: 'editX' }));
    }).toThrow(/RPC "doX" of contract "p": a permission needs expose.panel "mod"/);
  });

  it('keeps permission names apart from member names', () => {
    expect(() => {
      checkContract(withPermissions({ doX: editX }, { panel: 'mod', permission: 'doX' }));
    }).not.toThrow();
  });
});
