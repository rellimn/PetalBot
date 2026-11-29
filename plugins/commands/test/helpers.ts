/**
 * The commands plugin in a harness with fake chat, stream and core: replies are recorded,
 * `core.render` renders with the real template engine over the values it got.
 */
import { parseTemplate, renderTemplate, type PathExpr } from '@petalbot/flows';
import { createTestHarness } from '@petalbot/testing';
import {
  fail,
  templateFailed,
  type CoreVariableInfo,
  type Logger,
  type PanelUser,
  type Viewer,
} from '@petalbot/sdk';
import { viewerNotFound, type ChatMessage } from '@petalbot-plugin/chat/contract';
import commands from '../src/server.ts';

export const ownerUser: PanelUser = { id: 'u-owner', name: 'robin', role: 'owner' };
export const modUser: PanelUser = { id: 'u-mod', name: 'mia', role: 'mod' };

export const robin: Viewer = {
  id: 'u9',
  login: 'robin',
  displayName: 'Robin',
  platform: 'twitch',
  connection: 'twitch:madeup',
};

export const DEATHS_ID = '01JDEATHS0000000000000000';

export interface World {
  replies: { to: string; text: string }[];
  renders: { template: string; values: Record<string, unknown>; types?: unknown }[];
  reported: Record<string, string[]>[];
  show: { id: string; startedAt: number; live: string[] } | null | 'fail';
  /** Whether mods start with Edit commands (`harness.setPermission` changes it later). */
  modsMayEdit: boolean;
  viewers: Record<string, Viewer>;
  variables: CoreVariableInfo[];
  /** `core.variables` waits for it, to test what happens while it is pending. */
  variablesGate?: Promise<void>;
  values: Record<string, unknown>;
}

export const world = (): World => ({
  replies: [],
  renders: [],
  reported: [],
  show: { id: 'show1', startedAt: 0, live: ['twitch:madeup'] },
  modsMayEdit: false,
  viewers: { robin },
  variables: [
    {
      id: DEATHS_ID,
      name: 'deaths',
      type: 'number',
      scope: 'global',
      modsMayUse: true,
    },
  ],
  values: { [DEATHS_ID]: 4 },
});

const lookup = (values: Record<string, unknown>, w: World) => (expr: PathExpr) => {
  const [root, ...rest] = expr.path;
  if (root === 'vars') {
    const id = (rest[0] ?? '').replace(/^#/, '');
    return id in w.values
      ? { ok: true as const, value: w.values[id] }
      : { ok: false as const, missing: true as const };
  }
  let value: unknown = root === undefined ? undefined : values[root];
  for (const key of rest) {
    value =
      typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined;
  }
  return value === undefined
    ? { ok: false as const, missing: true as const }
    : { ok: true as const, value };
};

/** A logger that keeps every line, for checking what reaches the log. */
export function recordingLogger(): Logger & { readonly lines: string[] } {
  const lines: string[] = [];
  const write = (level: string) => (message: string, data?: unknown) => {
    lines.push(`${level} ${message} ${JSON.stringify(data ?? {})}`);
  };
  const logger: Logger & { readonly lines: string[] } = {
    lines,
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: () => logger,
  };
  return logger;
}

export async function start(
  w: World,
  options: { settings?: Record<string, number>; logger?: Logger } = {},
) {
  const harness = await createTestHarness(commands, {
    ...(options.settings ? { settings: options.settings } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    fakes: {
      chat: {
        rpc: {
          reply: ({ to, text }: { to: { id: string }; text: string }) => {
            w.replies.push({ to: to.id, text });
            return {
              ok: true as const,
              messageId: `r${String(w.replies.length)}`,
              delivery: 'native' as const,
            };
          },
          findViewer: ({ name, connection }: { name: string; connection: string }) => {
            const login = name.replace(/^@/, '').toLowerCase();
            const viewer = w.viewers[login];
            return viewer
              ? { ok: true as const, ...viewer, connection }
              : fail(viewerNotFound, { name: login }, 'not found');
          },
        },
      },
      stream: {
        rpc: {
          show: () => {
            if (w.show === 'fail') throw new Error('stream is down');
            return w.show;
          },
        },
      },
      core: {
        rpc: {
          render: ({
            template,
            values,
            types,
          }: {
            template: string;
            values: Record<string, unknown>;
            types?: Record<string, unknown> | undefined;
          }) => {
            w.renders.push({ template, values, types });
            const parsed = parseTemplate(template);
            if (!parsed.ok) {
              return fail(templateFailed, { message: 'Bad template' }, 'Bad template');
            }
            const rendered = renderTemplate(parsed.template, lookup(values, w), {
              timeZone: 'UTC',
            });
            return { ok: true as const, text: rendered.text, warnings: [...rendered.warnings] };
          },
          variables: async () => {
            await w.variablesGate;
            return w.variables;
          },
          instance: () => ({ timeZone: 'UTC' }),
          reportVariableUses: ({ uses }: { uses: Record<string, string[]> }) => {
            w.reported.push(uses);
            return {};
          },
        },
      },
    },
  });
  harness.setPermission('commands.editCommands', w.modsMayEdit);
  return harness;
}

export type Harness = Awaited<ReturnType<typeof start>>;

let nextMessage = 0;

export interface MessageOptions {
  badges?: Partial<ChatMessage['user']['badges']>;
  user?: Partial<ChatMessage['user']>;
  connection?: string;
  fromBot?: boolean;
}

/** A chat message on `twitch:madeup`, by viewer `u1` unless set. */
export function message(text: string, options: MessageOptions = {}): ChatMessage {
  nextMessage += 1;
  const connection = options.connection ?? 'twitch:madeup';
  return {
    id: `m${String(nextMessage)}`,
    source: { platform: connection.slice(0, connection.indexOf(':')), connection },
    user: {
      id: 'u1',
      login: 'ann',
      displayName: 'Ann',
      ...options.user,
      badges: {
        broadcaster: false,
        moderator: false,
        vip: false,
        subscriber: false,
        ...options.badges,
      },
    },
    text,
    timestamp: 1,
    fromBot: options.fromBot ?? false,
  };
}

/** Emits a chat message and waits until the plugin handled it. */
export async function say(harness: Harness, text: string, options: MessageOptions = {}) {
  const sent = message(text, options);
  harness.emit('chat.message', sent);
  await harness.idle();
  return sent;
}

/** Calls an own RPC as a panel user. */
export const panel = (harness: Harness, name: string, input: unknown, user = ownerUser) =>
  harness.kernel.callFromClient(name, input, { kind: 'panel', user });

export const commandEvents = (harness: Harness) =>
  harness.events.filter((event) => event.name === 'commands.command').map((e) => e.payload);
