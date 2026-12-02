/**
 * The test chat contract: a dev-only chat connection (`test:chat`) where the panel types as
 * made-up test viewers. Commands, flows and other plugins see those messages like any chat's.
 *
 * Runs everywhere, so it imports only zod, @petalbot/sdk and other contracts.
 */
import { z } from 'zod';
import { defineContract, defineFailure, Result, time } from '@petalbot/sdk';
import { ChatUser } from '@petalbot-plugin/chat/contract';

export const CONNECTION = 'test:chat';
export const BOT = { id: 'test-bot', login: 'testbot', displayName: 'TestBot' } as const;

const Badges = ChatUser.shape.badges;

/** One line of the transcript: a test viewer's message, the bot's, or a note on what it did. */
export const Line = z.object({
  id: z.string(),
  at: time(),
  from: z.enum(['viewer', 'bot', 'note']),
  user: z.object({ login: z.string(), displayName: z.string(), badges: Badges }).nullable(),
  text: z.string(),
  /** Deleted through the chat provider (viewer and bot lines); the line stays, marked. */
  deleted: z.boolean().optional(),
});
export type Line = z.output<typeof Line>;

/** The test viewer is timed out (Twitch drops their messages until it ends). */
export const viewerTimedOut = defineFailure({
  code: 'viewer-timed-out',
  reason: 'forbidden',
  details: z.object({ secondsLeft: z.number().int() }),
});

export const testChatContract = defineContract({
  id: 'test-chat',
  version: '1.1.1',

  events: {
    /** The transcript changed: refetch. */
    changed: { schema: z.object({}), expose: ['panel'] },
  },

  rpc: {
    /**
     * Sends a message as a test viewer (id `test-<login>`). The login is matched lowercase; send
     * the typed text as `displayName` to keep its case.
     */
    say: {
      input: z.object({
        login: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9_]{1,25}$/),
        displayName: z.string().trim().max(25).optional(),
        badges: Badges.partial().default({}),
        text: z.string().trim().min(1).max(500),
      }),
      output: Result(z.object({ id: z.string() }), [viewerTimedOut]),
      expose: { panel: 'mod' },
    },
    /** The last 200 lines, oldest first. */
    transcript: { kind: 'query', output: z.array(Line), expose: { panel: 'mod' } },
    clear: { output: z.object({}), expose: { panel: 'mod' } },
  },
});
