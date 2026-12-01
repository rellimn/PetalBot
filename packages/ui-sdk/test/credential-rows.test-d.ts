import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { defineContract } from '@petalbot/sdk';
import type { StringSettingKey, UserSecretName } from '../src/index.ts';
import { SecretValue, SettingValue } from '../src/index.ts';

const contract = defineContract({
  id: 'platform',
  version: '1.0.0',
  settings: z.object({
    clientId: z.string().default(''),
    limit: z.number().default(3),
  }),
  secrets: {
    clientSecret: { userSettable: true, label: 'Client secret' },
    tokens: { keyed: true },
    internal: {},
  },
});

describe('credential row names', () => {
  it('takes only string settings and user-settable secrets', () => {
    expectTypeOf<StringSettingKey<typeof contract>>().toEqualTypeOf<'clientId'>();
    expectTypeOf<UserSecretName<typeof contract>>().toEqualTypeOf<'clientSecret'>();
    SettingValue({ contract, name: 'clientId', label: 'Client ID' });
    // @ts-expect-error -- not a string setting
    SettingValue({ contract, name: 'limit', label: 'Limit' });
    // @ts-expect-error -- not a setting
    SettingValue({ contract, name: 'nope', label: 'Nope' });
    SecretValue({ contract, name: 'clientSecret', label: 'Client secret' });
    // @ts-expect-error -- keyed, not user-settable
    SecretValue({ contract, name: 'tokens', label: 'Tokens' });
    // @ts-expect-error -- internal, not user-settable
    SecretValue({ contract, name: 'internal', label: 'Internal' });
    // @ts-expect-error -- not a secret
    SecretValue({ contract, name: 'nope', label: 'Nope' });
  });
});
