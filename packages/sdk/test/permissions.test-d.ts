import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { defineContract, type PermissionNames } from '../src/contract.ts';
import { definePlugin } from '../src/plugin.ts';

const editing = defineContract({
  id: 'p',
  version: '1.0.0',
  permissions: { editX: { label: 'Edit X', description: 'X.' } },
  rpc: { doX: { output: z.object({}), expose: { panel: 'mod', permission: 'editX' } } },
});
const user = defineContract({
  id: 'user',
  version: '1.0.0',
  permissions: { useIt: { label: 'Use it', description: 'It.', dangerous: true } },
});

describe('permissions in contracts', () => {
  it('qualifies permission names', () => {
    expectTypeOf<PermissionNames<typeof editing>>().toEqualTypeOf<'p.editX'>();
    expectTypeOf<PermissionNames<typeof user>>().toEqualTypeOf<'user.useIt'>();
  });

  it('rejects an expose.permission that is not declared', () => {
    // @ts-expect-error -- "nope" is not one of the own permissions
    defineContract({
      id: 'q',
      version: '1.0.0',
      permissions: { editX: { label: 'Edit X', description: 'X.' } },
      rpc: { doX: { output: z.object({}), expose: { panel: 'mod', permission: 'nope' } } },
    });
  });

  it('types ctx.permissions with own and dependency permissions', () => {
    definePlugin(user, {
      dependencies: [editing],
      setup(ctx) {
        expectTypeOf(ctx.permissions.allows('mod', 'p.editX')).toEqualTypeOf<boolean>();
        ctx.permissions.allows(undefined, 'user.useIt');
        ctx.permissions.mayUse('mod', { modsMayUse: true, permission: 'p.editX' });
        // @ts-expect-error -- not a declared permission
        ctx.permissions.allows('mod', 'p.nope');
        return {};
      },
    });
  });
});
