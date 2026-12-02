/**
 * Small stand-ins for the chat, stream and counter contracts (the core can't depend on plugins:
 * they depend on the core through @petalbot/testing). Same member names and shapes where it matters.
 */
import { z } from 'zod';
import {
  Choices,
  ConnectionId,
  PlatformUser,
  Result,
  Source,
  Target,
  Viewer,
  choice,
  defineContract,
  defineFailure,
  rateLimitedFailure,
} from '@petalbot/sdk';

const ChatUser = PlatformUser.extend({ badges: z.object({ subscriber: z.boolean() }).optional() });
export const ChatMessage = z.object({
  id: z.string().min(1),
  source: Source,
  user: ChatUser,
  text: z.string(),
  replyTo: z.object({ id: z.string(), text: z.string(), user: PlatformUser }).optional(),
  timestamp: z.number().int(),
  fromBot: z.boolean(),
});

export const sendFailed = defineFailure({
  code: 'send-failed',
  reason: 'platform-error',
  details: z.object({}),
});
export const viewerNotFound = defineFailure({
  code: 'viewer-not-found',
  reason: 'not-found',
  details: z.object({ name: z.string() }),
});
export const sendVetoed = defineFailure({
  code: 'send-vetoed',
  reason: 'forbidden',
  details: z.object({}),
});

export const chatContract = defineContract({
  id: 'chat',
  version: '4.0.0',
  events: { message: { schema: ChatMessage, flow: { label: 'Chat message' } } },
  rpc: {
    send: {
      input: z.object({ target: Target, text: z.string().trim().min(1) }),
      output: Result(z.object({ messageId: z.string() }), [
        sendFailed,
        sendVetoed,
        rateLimitedFailure,
      ]),
      flow: { label: 'Send chat message', retryable: true },
    },
    timeout: {
      input: z.object({ viewer: Viewer, seconds: z.number().int().min(1) }),
      output: Result(z.object({}), [sendFailed]),
      flow: { label: 'Time out viewer' },
    },
    findViewer: {
      kind: 'query',
      input: z.object({ connection: ConnectionId, name: z.string().trim().min(1) }),
      output: Result(Viewer, [viewerNotFound]),
      flow: { label: 'Find viewer', step: true },
    },
  },
});

export const streamContract = defineContract({
  id: 'stream',
  version: '2.2.0',
  events: {
    online: { schema: z.object({ source: Source }), flow: { label: 'Stream started' } },
    showStarted: {
      schema: z.object({ id: z.string(), startedAt: z.number().int() }),
      flow: { label: 'Show started' },
    },
    raid: {
      schema: z.object({ from: PlatformUser, viewers: z.number().int(), source: Source }),
      flow: { label: 'Raid' },
    },
  },
  rpc: {
    status: { kind: 'query', output: z.record(ConnectionId, z.object({ live: z.boolean() })) },
    show: {
      kind: 'query',
      output: z
        .object({ id: z.string(), startedAt: z.number().int(), live: z.array(ConnectionId) })
        .nullable(),
    },
    isLive: {
      kind: 'query',
      input: z.object({ connection: ConnectionId }),
      output: z.boolean(),
      flow: { label: 'Stream is live' },
    },
  },
});

export const Counter = z.object({
  id: z.string(),
  name: z.string(),
  value: z.number().int(),
  step: z.number().int(),
});
export const counterNotFound = defineFailure({
  code: 'counter-not-found',
  reason: 'not-found',
  details: z.object({ counterId: z.string() }),
});
const CounterRef = z.object({ counter: choice('counter.options').min(1) });

export const counterContract = defineContract({
  id: 'counter',
  version: '4.2.0',
  events: {
    changed: {
      schema: z.object({
        counter: choice('counter.options'),
        value: z.number().int(),
        by: z.string(),
      }),
      flow: { label: 'Counter changed', filter: ['counter'] },
    },
  },
  rpc: {
    get: {
      kind: 'query',
      input: CounterRef,
      output: Counter.nullable(),
      flow: { label: 'Counter' },
    },
    increment: {
      input: CounterRef,
      output: Result(z.object({ counter: Counter }), [counterNotFound]),
      flow: { label: 'Increment counter' },
    },
    options: { kind: 'query', output: Choices },
  },
});
