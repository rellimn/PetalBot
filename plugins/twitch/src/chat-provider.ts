/**
 * The `chat.platform` methods for one Twitch channel: Helix calls as the bot, sends through the
 * connection's rate limiter, and Twitch's answers mapped to chat's failure definitions
 * (plugins/chat/README.md#failure-contract). Twitch's own wording only goes into `message`.
 */
import {
  fail,
  ok,
  rateLimitedFailure,
  type Logger,
  type ProviderImpl,
  type RateLimiter,
} from '@petalbot/sdk';
import {
  messageNotFound,
  messageRejected,
  permissionDenied,
  providerError,
  userNotFound,
  type Capability,
  type chatContract,
} from '@petalbot-plugin/chat/contract';
import type { TwitchAccount } from './contract.ts';
import { RATE_LIMIT_PAUSE_MS, SUBSCRIBERS_TTL_MS } from './scopes.ts';
import {
  AppCredentialsError,
  TwitchRequestError,
  type SendOutcome,
  type TwitchClient,
} from './twitch-client.ts';

type ChatPlatformSlot = (typeof chatContract)['providers']['platform'];

export interface ChatMethodsInput {
  readonly key: string;
  /** Gets what Twitch answered to a failed request (the chat failure carries no wording). */
  readonly log: Logger;
  readonly client: TwitchClient;
  readonly broadcasterId: string;
  readonly botId: string;
  readonly limiter: RateLimiter;
}

/**
 * Twitch's drop codes for its chat rate limit. Sending too fast is usually a 429 instead (seen
 * in manual testing); a drop code is the fallback.
 */
export const isRateLimitDrop = (code: string): boolean => /rate.?limit/i.test(code);

/** Dropped because it repeats the bot's previous message within 30 s (checklist: verified). */
const DUPLICATE_DROP = 'msg_duplicate';

/**
 * Request failures every method shares; anything that isn't a Twitch answer is rethrown. Rejected
 * app credentials are logged once by the plugin, not per request.
 */
function classify(error: unknown, key: string, capability: Capability, log: Logger) {
  if (error instanceof AppCredentialsError) {
    return fail(providerError, { connection: key, capability }, error.message);
  }
  if (!(error instanceof TwitchRequestError)) throw error;
  log.warn('Twitch refused a chat request', {
    capability,
    status: error.status,
    error: error.message,
  });
  if (error.status === 401 || error.status === 403) {
    return fail(permissionDenied, {}, error.message);
  }
  return fail(providerError, { connection: key, capability }, error.message);
}

/** How long a looked-up account (or the lack of one) is trusted. */
const FOUND_MS = 10 * 60_000;
const MISSING_MS = 60_000;
/** What a Twitch login can look like. */
const LOGIN = /^[a-z0-9_]{1,25}$/;

export function createChatMethods(input: ChatMethodsInput): ProviderImpl<ChatPlatformSlot> {
  const { key, log, client, broadcasterId, botId, limiter } = input;
  const users = new Map<string, { readonly user: TwitchAccount | null; readonly until: number }>();
  let subscribers: { readonly ids: ReadonlySet<string>; readonly until: number } | undefined;

  /** The broadcaster's subscribers, reused for a while; undefined when Twitch won't say. */
  const subscriberIds = async (): Promise<ReadonlySet<string> | undefined> => {
    if (subscribers !== undefined && subscribers.until > Date.now()) return subscribers.ids;
    try {
      const ids = new Set(await client.getSubscriberIds(broadcasterId));
      subscribers = { ids, until: Date.now() + SUBSCRIBERS_TTL_MS };
      return ids;
    } catch (error) {
      log.warn('Could not read the subscriber list; viewers in chat come without it', {
        error: error instanceof Error ? error.message : String(error),
      });
      return undefined;
    }
  };
  const failed = (error: unknown, capability: Capability) => classify(error, key, capability, log);

  /** Sends through the limiter; `rate-limited` means Twitch never saw the message. */
  const sendLimited = async (text: string, replyTo?: string) => {
    const scheduled = await limiter.schedule(() =>
      client.sendMessage({
        broadcasterId,
        botId,
        text,
        ...(replyTo === undefined ? {} : { replyTo }),
      }),
    );
    if (!scheduled.ok) return scheduled;
    const outcome: SendOutcome = scheduled.value;
    if (outcome.sent) return { ok: true as const, messageId: outcome.messageId };
    log.warn('Twitch dropped a chat message', { code: outcome.code, reason: outcome.message });
    if (isRateLimitDrop(outcome.code)) {
      limiter.pause(RATE_LIMIT_PAUSE_MS);
      return fail(rateLimitedFailure, {}, `${outcome.code}: ${outcome.message}`);
    }
    return fail(
      messageRejected,
      outcome.code === DUPLICATE_DROP ? { cause: 'duplicate' as const } : {},
      `${outcome.code}: ${outcome.message}`,
    );
  };

  /** Twitch's 429: like a rate-limit drop, sending pauses. */
  const tooFast = (error: unknown) => {
    if (!(error instanceof TwitchRequestError) || error.status !== 429) return undefined;
    limiter.pause(RATE_LIMIT_PAUSE_MS);
    log.warn('Twitch refused a chat message for its rate limit', { error: error.message });
    return fail(rateLimitedFailure, {}, error.message);
  };

  return {
    async send({ text }) {
      try {
        return await sendLimited(text);
      } catch (error) {
        return tooFast(error) ?? failed(error, 'send');
      }
    },
    async reply({ to, text }) {
      try {
        const sent = await sendLimited(text, to.id);
        return sent.ok ? ok({ messageId: sent.messageId, delivery: 'native' as const }) : sent;
      } catch (error) {
        if (
          error instanceof TwitchRequestError &&
          error.status === 400 &&
          error.message.includes('reply_parent_message_id')
        ) {
          return fail(messageNotFound, { messageId: to.id }, error.message);
        }
        return tooFast(error) ?? failed(error, 'reply');
      }
    },
    async delete({ messageId }) {
      try {
        await client.deleteMessage({ broadcasterId, botId, messageId });
        return ok();
      } catch (error) {
        if (error instanceof TwitchRequestError && error.status === 404) {
          return fail(messageNotFound, { messageId }, error.message);
        }
        return failed(error, 'delete');
      }
    },
    async timeout({ userId, seconds, reason }) {
      try {
        await client.timeoutUser({
          broadcasterId,
          botId,
          userId,
          seconds,
          ...(reason === undefined ? {} : { reason }),
        });
        return ok();
      } catch (error) {
        if (error instanceof TwitchRequestError && error.status === 404) {
          return fail(userNotFound, { userId }, error.message);
        }
        return failed(error, 'timeout');
      }
    },

    async presentViewers() {
      let chatters: TwitchAccount[];
      try {
        chatters = await client.getChatters({ broadcasterId, botId });
      } catch (error) {
        return failed(error, 'presentViewers');
      }
      const ids = await subscriberIds();
      return ok({
        viewers: chatters.map((chatter) =>
          ids === undefined ? chatter : { ...chatter, subscriber: ids.has(chatter.id) },
        ),
      });
    },

    async findUsers({ logins }) {
      const valid = logins.filter((login) => LOGIN.test(login));
      if (valid.length === 0) return ok({ users: [] });
      try {
        const found = await client.getUsersByLogins(valid);
        const now = Date.now();
        for (const login of valid) {
          const user = found.find((candidate) => candidate.login.toLowerCase() === login) ?? null;
          users.set(login, { user, until: now + (user === null ? MISSING_MS : FOUND_MS) });
        }
        return ok({ users: found });
      } catch (error) {
        return failed(error, 'findUsers');
      }
    },

    async findUser({ login }) {
      // Twitch answers 400 for these; it can't have such an account.
      if (!LOGIN.test(login)) return ok({ user: null });
      const cached = users.get(login);
      if (cached !== undefined && cached.until > Date.now()) return ok({ user: cached.user });
      try {
        const user = await client.getUserByLogin(login);
        users.set(login, { user, until: Date.now() + (user === null ? MISSING_MS : FOUND_MS) });
        return ok({ user });
      } catch (error) {
        return failed(error, 'findUser');
      }
    },
  };
}
