import { describe, expect, it } from 'vitest';
import type { RunSummary } from '../../src/flows/run-store.ts';
import { Kernel } from '../../src/kernel.ts';
import { createLogger } from '../../src/logger.ts';
import { ClientGateway, type ClientTransport } from '../../src/server/gateway/gateway.ts';
import type { ClientIdentity } from '../../src/server/identity.ts';
import { modUser } from './fixtures.ts';

type Message = Record<string, unknown>;

class Transport implements ClientTransport {
  readonly messages: Message[] = [];
  bufferedAmount = 0;

  send(data: string): void {
    this.messages.push(JSON.parse(data) as Message);
  }

  close(): void {
    // Not needed here.
  }

  ofType(type: string): Message[] {
    return this.messages.filter((message) => message.type === type);
  }
}

const mod: ClientIdentity = { kind: 'panel', sessionId: 's2', user: modUser };
const overlay: ClientIdentity = { kind: 'overlay', instanceId: 'i1', pluginId: 'p', overlay: 'o' };
const run: RunSummary = {
  id: 'r1',
  flowId: 'f1',
  status: 'done',
  test: false,
  startedAt: 1,
  finishedAt: 2,
  summary: 'Done',
  actor: 'Mia',
};

function setup() {
  const logger = createLogger({ destination: { write: () => undefined } });
  const runListeners = new Set<(summary: RunSummary) => void>();
  const changeListeners = new Set<() => void>();
  const gateway = new ClientGateway({
    kernel: new Kernel({ logger }),
    plugins: {
      onChange: () => () => undefined,
      onRemoved: () => () => undefined,
      overlayBundle: () => undefined,
    },
    logger,
    flows: {
      onRun: (listener) => {
        runListeners.add(listener);
        return () => runListeners.delete(listener);
      },
      onChange: (listener) => {
        changeListeners.add(listener);
        return () => changeListeners.delete(listener);
      },
    },
  });
  const connect = (identity: ClientIdentity) => {
    const transport = new Transport();
    const connection = gateway.connect(identity, transport);
    return {
      transport,
      send: (message: object) => {
        connection.receive(JSON.stringify(message));
      },
    };
  };
  const emitRun = () => {
    for (const listener of runListeners) listener(run);
  };
  const emitChange = () => {
    for (const listener of changeListeners) listener();
  };
  return { connect, emitRun, emitChange };
}

describe('ClientGateway flows stream', () => {
  it('streams run summaries and changes to panel clients that asked', () => {
    const { connect, emitRun, emitChange } = setup();
    const asking = connect(mod);
    const quiet = connect(mod);
    asking.send({ type: 'flows', id: '1' });
    expect(asking.transport.ofType('reply')).toEqual([{ type: 'reply', id: '1', result: null }]);
    emitRun();
    emitChange();
    expect(asking.transport.ofType('flows.run')).toEqual([{ type: 'flows.run', run }]);
    expect(asking.transport.ofType('flows.changed')).toEqual([{ type: 'flows.changed' }]);
    expect(quiet.transport.ofType('flows.run')).toEqual([]);
  });

  it('refuses overlays', () => {
    const { connect } = setup();
    const socket = connect(overlay);
    socket.send({ type: 'flows', id: '1' });
    expect(socket.transport.ofType('reply')).toEqual([
      {
        type: 'reply',
        id: '1',
        error: { code: 'forbidden', message: 'Flows are for the panel only' },
      },
    ]);
  });

  it('stops after enabled: false', () => {
    const { connect, emitRun } = setup();
    const socket = connect(mod);
    socket.send({ type: 'flows', id: '1' });
    socket.send({ type: 'flows', id: '2', enabled: false });
    emitRun();
    expect(socket.transport.ofType('flows.run')).toEqual([]);
  });
});
