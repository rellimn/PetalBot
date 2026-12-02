/**
 * The test chat panel client. Created once at module scope (React Compiler).
 */
import { createPluginClient } from '@petalbot/ui-sdk';
import { testChatContract } from './contract.ts';

export const api = createPluginClient(testChatContract, {
  queries: {
    'test-chat.transcript': { refreshOn: ['test-chat.changed'] },
  },
  mutations: {
    // The changed event refetches the transcript.
    'test-chat.say': { invalidates: [] },
    'test-chat.clear': { invalidates: [] },
  },
  failures: {
    'viewer-timed-out': (failure) =>
      failure.message ?? `Timed out for ${String(failure.error.secondsLeft)} more s`,
  },
});
