/**
 * The test chat's server side: one fake chat connection, `test:chat`. Messages typed on the
 * panel page come in as test viewers; what the bot sends there is recorded and echoed back as
 * the bot's own message, as real platforms do. Kept in memory only (a dev tool).
 */
import { randomUUID } from 'node:crypto';
import { definePlugin, fail, ok } from '@petalbot/sdk';
import {
  chatContract,
  messageNotFound,
  messageRejected,
  userNotFound,
  type ChatMessage,
  type ChatUser,
} from '@petalbot-plugin/chat/contract';
import { BOT, CONNECTION, testChatContract, viewerTimedOut, type Line } from './contract.ts';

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

type ChatMessageReply = NonNullable<ChatMessage['replyTo']>;

interface TestViewer {
  readonly id: string;
  readonly login: string;
  readonly displayName: string;
  /** When they last chatted; undefined for roster viewers who never did. */
  readonly at?: number;
}

/** "45 seconds", "1 second", "10 min", "2 h": how long a timeout lasts, as people say it. */
function duration(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${String(seconds / 3600)} h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${String(seconds / 60)} min`;
  return seconds === 1 ? '1 second' : `${String(seconds)} seconds`;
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

    /** Until when a test viewer (by login) is timed out. */
    const timedOutUntil = new Map<string, number>();

    /** Viewer and bot lines use the chat message id as theirs, so deletes find them. */
    const record = (line: Omit<Line, 'id' | 'at'>, id: string = randomUUID()) => {
      lines = [...lines, { id, at: Date.now(), ...line }].slice(-MAX_LINES);
      ctx.emit('test-chat.changed', {});
    };
    const viewerById = (userId: string): TestViewer | undefined =>
      [...viewers.values()].find((viewer) => viewer.id === userId);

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
        reply: ({ to, text }) => {
          const refused = dropped(text);
          if (refused !== undefined) return Promise.resolve(refused);
          // The original may have scrolled out of the transcript; Twitch still names it.
          const original = lines.find((line) => line.id === to.id);
          const replyTo = {
            id: to.id,
            text: original?.text ?? '',
            user: { id: to.user.id, login: to.user.login, displayName: to.user.displayName },
          };
          return Promise.resolve(ok({ messageId: botSays(text, replyTo), delivery: 'native' }));
        },
        delete: ({ messageId }) => {
          const line = lines.find(
            (candidate) => candidate.id === messageId && candidate.from !== 'note',
          );
          if (line === undefined) {
            return Promise.resolve(
              fail(messageNotFound, { messageId }, 'No such message in the test chat'),
            );
          }
          provided.push('messageDeleted', { messageId });
          lines = lines.map((candidate) =>
            candidate === line ? { ...candidate, deleted: true } : candidate,
          );
          record({
            from: 'note',
            user: null,
            text: `TestBot deleted ${line.user?.displayName ?? 'someone'}'s message: ${line.text}`,
          });
          return Promise.resolve(ok({}));
        },
        timeout: ({ userId, seconds }) => {
          const viewer = viewerById(userId);
          if (viewer === undefined) {
            return Promise.resolve(fail(userNotFound, { userId }, 'No such test viewer'));
          }
          timedOutUntil.set(viewer.login, Date.now() + seconds * 1000);
          record({
            from: 'note',
            user: null,
            text: `TestBot timed out ${viewer.displayName} for ${duration(seconds)}.`,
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
    function botSays(text: string, replyTo?: ChatMessageReply): string {
      last = { text, at: Date.now() };
      const id = randomUUID();
      record(
        {
          from: 'bot',
          user: { login: BOT.login, displayName: BOT.displayName, badges: NO_BADGES },
          text,
        },
        id,
      );
      provided.push('message', {
        id,
        user: { ...BOT, badges: NO_BADGES },
        text,
        ...(replyTo === undefined ? {} : { replyTo }),
        timestamp: Date.now(),
        fromBot: true,
      });
      return id;
    }

    return {
      rpc: {
        say: ({ login, displayName, badges, text }) => {
          const until = timedOutUntil.get(login);
          if (until !== undefined) {
            const left = until - Date.now();
            if (left > 0) {
              const secondsLeft = Math.ceil(left / 1000);
              const name = displayName ?? viewers.get(login)?.displayName ?? login;
              return fail(
                viewerTimedOut,
                { secondsLeft },
                `${name} is timed out for another ${duration(secondsLeft)}`,
              );
            }
            timedOutUntil.delete(login);
          }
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
          record(
            {
              from: 'viewer',
              user: { login, displayName: user.displayName, badges: user.badges },
              text,
            },
            id,
          );
          return ok({ id });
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
