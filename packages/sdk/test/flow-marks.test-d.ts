import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { defineContract, type FlowGroup } from '../src/index.ts';

describe('flow marks', () => {
  it('names the sidebar groups a flow block can declare', () => {
    expectTypeOf<FlowGroup>().toEqualTypeOf<
      'stream' | 'chat' | 'viewers' | 'automation' | 'system'
    >();
  });

  it('accepts a group, a summary and a query step', () => {
    defineContract({
      id: 'x',
      version: '1.0.0',
      events: { found: { schema: z.object({}), flow: { label: 'Found', group: 'chat' } } },
      rpc: {
        find: {
          kind: 'query',
          input: z.object({ name: z.string() }),
          output: z.object({ v: z.string() }),
          flow: { label: 'Find', group: 'viewers', step: true, summary: 'v' },
        },
      },
    });
  });

  it('rejects a group that is not a sidebar group', () => {
    defineContract({
      id: 'x',
      version: '1.0.0',
      // @ts-expect-error -- not a sidebar group
      rpc: { a: { output: z.object({}), flow: { label: 'A', group: 'misc' } } },
    });
  });
});
