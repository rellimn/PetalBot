/**
 * The test chat's server side: one fake chat connection, `test:chat`. Messages typed on the
 * panel page come in as test viewers; what the bot sends there is recorded and echoed back as
 * the bot's own message, as real platforms do. Kept in memory only (a dev tool).
 */
import { randomUUID } from 'node:crypto';
import { definePlugin, fail, ok } from '@petalbot/sdk';
import { chatContract, messageRejected, type ChatUser } from '@petalbot-plugin/chat/contract';
import { BOT, CONNECTION, testChatContract, type Line } from './contract.ts';

const MAX_LINES = 200;
/** What Twitch refuses, so a test here fails where it would fail there. */
const MAX_TEXT = 500;
const DUPLICATE_MS = 30_000;
/** Who counts as present: chatted this recently. */
const PRESENT_MS = 10 * 60_000;
/** Test viewers that exist before anyone typed, so `!give @testmod` finds someone. */
const ROSTER = ['testviewer', 'testmod', 'testsub'];

const NO_BADGES: ChatUser['badges'] = {
  broadcaster: false,
  moderator: false,
  vip: false,
  subscriber: false,
};

interface TestViewer {
  readonly id: string;
  readonly login: string;
  readonly displayName: string;
  /** When they last chatted; undefined for roster viewers who never did. */
  readonly at?: number;
}

const viewerOf = (login: string, displayName = login): TestViewer => ({
  id: `test-${login}`,
  login,
  displayName,
});

export default definePlugin(testChatContract, {
  dependencies: [chatContract],

  setup(ctx) {
    let lines: Line[] = [];
    const viewers = new Map<string, TestViewer>(
      ROSTER.map((login) => [login, viewerOf(login)] as const),
    );

    const record = (line: Omit<Line, 'id' | 'at'>) => {
      lines = [...lines, { id: randomUUID(), at: Date.now(), ...line }].slice(-MAX_LINES);
      ctx.emit('test-chat.changed', {});
    };

    const provided = ctx.provide('chat.platform', CONNECTION, {
      info: {
        channel: 'chat',
        displayName: 'Test chat',
        isDefault: false,
        platformLabel: 'Test chat',
        accent: '#8a8f98',
        bot: { ...BOT },
      },
      methods: {
        send: ({ text }) => {
          const refused = dropped(text);
          return Promise.resolve(refused ?? ok({ messageId: botSays(text) }));
        },
        reply: ({ text }) => {
          const refused = dropped(text);
          return Promise.resolve(refused ?? ok({ messageId: botSays(text), delivery: 'native' }));
        },
        delete: () => {
          record({ from: 'note', user: null, text: 'TestBot deleted a message.' });
          return Promise.resolve(ok({}));
        },
        timeout: ({ userId, seconds }) => {
          record({
            from: 'note',
            user: null,
            text: `TestBot timed out ${userId} for ${String(seconds)} s.`,
          });
          return Promise.resolve(ok({}));
        },
        findUser: ({ login }) => {
          const found = viewers.get(login);
          return Promise.resolve(
            ok({
              user:
                found === undefined
                  ? null
                  : { id: found.id, login: found.login, displayName: found.displayName },
            }),
          );
        },
        findUsers: ({ logins }) =>
          Promise.resolve(
            ok({
              users: logins.flatMap((login) => {
                const found = viewers.get(login);
                return found === undefined
                  ? []
                  : [{ id: found.id, login: found.login, displayName: found.displayName }];
              }),
            }),
          ),
        presentViewers: () => {
          const since = Date.now() - PRESENT_MS;
          return Promise.resolve(
            ok({
              viewers: [...viewers.values()]
                .filter((viewer) => viewer.at !== undefined && viewer.at >= since)
                .map(({ id, login, displayName }) => ({ id, login, displayName })),
            }),
          );
        },
      },
    });

    let last: { readonly text: string; readonly at: number } | undefined;

    /** Twitch drops a repeat of the bot's previous message within 30 s and texts over 500. */
    function dropped(text: string) {
      const note = (why: string, shown: string) => {
        record({ from: 'note', user: null, text: `Twitch would drop this (${why}): ${shown}` });
      };
      if (text.length > MAX_TEXT) {
        note('over 500 characters', `${text.slice(0, 40)}...`);
        return fail(messageRejected, {}, 'Over 500 characters');
      }
      if (last?.text === text && Date.now() - last.at < DUPLICATE_MS) {
        note('same as the previous message', text);
        return fail(messageRejected, { cause: 'duplicate' }, 'Same as the previous message');
      }
      return undefined;
    }

    /** Records what the bot sent and echoes it back as the bot's own message. */
    function botSays(text: string): string {
      last = { text, at: Date.now() };
      const id = randomUUID();
      record({
        from: 'bot',
        user: { login: BOT.login, displayName: BOT.displayName, badges: NO_BADGES },
        text,
      });
      provided.push('message', {
        id,
        user: { ...BOT, badges: NO_BADGES },
        text,
        timestamp: Date.now(),
        fromBot: true,
      });
      return id;
    }

    return {
      rpc: {
        say: ({ login, displayName, badges, text }) => {
          const viewer = { ...viewerOf(login, displayName ?? login), at: Date.now() };
          viewers.set(login, viewer);
          const user = {
            ...viewer,
            badges: {
              broadcaster: badges.broadcaster ?? false,
              moderator: badges.moderator ?? false,
              vip: badges.vip ?? false,
              subscriber: badges.subscriber ?? false,
            },
          };
          const id = randomUUID();
          provided.push('message', {
            id,
            user: {
              id: user.id,
              login: user.login,
              displayName: user.displayName,
              badges: user.badges,
            },
            text,
            timestamp: viewer.at,
            fromBot: false,
          });
          record({
            from: 'viewer',
            user: { login, displayName: user.displayName, badges: user.badges },
            text,
          });
          return { id };
        },
        transcript: () => lines,
        clear: () => {
          lines = [];
          ctx.emit('test-chat.changed', {});
          return {};
        },
      },
    };
  },
});
