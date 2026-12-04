import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Block, Flow } from '@petalbot/flows';
import type { RunDetail, TraceEntry } from '../src/flows/api.ts';
import { traceIndex } from '../src/flows/RunsPage.tsx';
import {
  FLOW_ID,
  SUBFLOW_ID,
  fixed,
  flow,
  flowRoutes,
  run,
  server,
  step,
  subflow,
  text,
} from './flows-fixtures.ts';
import { renderApp } from './harness.tsx';

const send = step('snd1', 'chat.send', { text: text('Thanks {user.displayName}!') });
const after = step('snd2', 'chat.send', { text: text('bye') }, { name: 'Goodbye' });
const loop: Block = {
  id: 'rep1',
  name: 'Repeat',
  type: 'repeat',
  times: fixed(2),
  body: [step('snd3', 'chat.send', { text: text('again') }, { name: 'Again' })],
};
const stored = flow({ blocks: [send, after] });

const entry = (blockId: string, extra: Partial<TraceEntry> = {}): TraceEntry => ({
  blockId,
  status: 'ok',
  warnings: [],
  startedAt: 1,
  ms: 3,
  ...extra,
});

const failedRun = run({
  id: '01JRUN00000000000000000002',
  status: 'error',
  summary: 'Send failed',
});
const okRun = run({ id: '01JRUN00000000000000000001', status: 'done' });

function detail(summary: typeof failedRun, trace: TraceEntry[], blocks = stored.blocks): RunDetail {
  return { ...summary, record: { flow: { ...stored, blocks }, trace } };
}

async function renderRuns(
  options: {
    runs?: (typeof okRun)[];
    details?: Record<string, RunDetail>;
    more?: (typeof okRun)[];
    others?: Flow[];
  } = {},
) {
  const runs = options.runs ?? [failedRun, okRun];
  const harness = await renderApp({
    path: `/flows/${FLOW_ID}/runs`,
    routes: {
      ...flowRoutes(server({ flows: [stored, ...(options.others ?? [])] })),
      [`GET /api/flows/${FLOW_ID}/runs`]: ({ url }) =>
        url.searchParams.has('before') ? { runs: options.more ?? [] } : { runs },
      ...Object.fromEntries(
        Object.entries(options.details ?? {}).map(([id, value]) => [
          `GET /api/flows/runs/${id}`,
          () => value,
        ]),
      ),
    },
  });
  await screen.findByRole('heading', { level: 1, name: /Runs/ });
  return harness;
}

const trace = () => screen.getByRole('group', { name: 'Flow' });
const rowOf = (name: string) => {
  const head = within(trace()).getByRole('button', { name: new RegExp(`^${name}`) });
  const block = head.closest('[data-block]');
  if (!(block instanceof HTMLElement)) throw new Error(name);
  return block;
};

describe('Flow runs', () => {
  it('lists runs and shows the newest trace', async () => {
    await renderRuns({
      details: {
        [failedRun.id]: detail(failedRun, [
          entry('snd1', {
            status: 'failed',
            inputs: { text: 'Thanks Mia!' },
            failure: { reason: 'platform-error', message: 'There is no chat connection here' },
          }),
        ]),
      },
    });
    const list = screen.getByRole('navigation', { name: 'Runs' });
    expect(within(list).getAllByRole('link')).toHaveLength(2);
    expect(within(list).getByText('Error')).toBeTruthy();
    const sent = await waitFor(() => rowOf('Send chat message'));
    expect(sent.textContent).toContain('text: "Thanks Mia!"');
    expect(within(sent).getByText('There is no chat connection here')).toBeTruthy();
  });

  it('colors errors and outcomes differently', async () => {
    await renderRuns({
      details: {
        [failedRun.id]: detail(failedRun, [
          entry('snd1', {
            status: 'failed',
            failure: { reason: 'platform-error', message: 'down' },
          }),
          entry('snd2', { status: 'failed', failure: { reason: 'not-found', message: 'gone' } }),
        ]),
      },
    });
    await waitFor(() => {
      expect(rowOf('Send chat message').dataset.trace).toBe('error');
    });
    expect(rowOf('Goodbye').dataset.trace).toBe('outcome');
  });

  it("dims steps that didn't run", async () => {
    await renderRuns({ details: { [failedRun.id]: detail(failedRun, [entry('snd1')]) } });
    await waitFor(() => {
      expect(rowOf('Send chat message').dataset.trace).toBe('ran');
    });
    expect(rowOf('Goodbye').dataset.trace).toBe('not-run');
  });

  it('switches loop iterations', async () => {
    await renderRuns({
      details: {
        [failedRun.id]: detail(
          failedRun,
          [
            entry('rep1', {
              lanes: {
                iterations: [
                  [entry('snd3', { inputs: { text: 'first' } })],
                  [entry('snd3', { inputs: { text: 'second' } })],
                ],
              },
            }),
          ],
          [loop],
        ),
      },
    });
    await waitFor(() => {
      expect(rowOf('Again').textContent).toContain('"first"');
    });
    await userEvent.click(within(rowOf('Repeat')).getByRole('button', { name: 'Iteration 2' }));
    expect(rowOf('Again').textContent).toContain('"second"');
  });

  it('adds runs live', async () => {
    const harness = await renderRuns({
      runs: [okRun],
      details: { [okRun.id]: detail(okRun, [entry('snd1')]) },
    });
    const list = screen.getByRole('navigation', { name: 'Runs' });
    await within(list).findByText('Done');
    const live = { ...run({ id: '01JRUN00000000000000000009', status: 'running' }) };
    delete live.finishedAt;
    act(() => {
      harness.socket.receive({ type: 'flows.run', run: live });
    });
    expect(await within(list).findByText('Running')).toBeTruthy();
    act(() => {
      harness.socket.receive({
        type: 'flows.run',
        run: { ...live, status: 'done', finishedAt: 5 },
      });
    });
    await waitFor(() => {
      expect(within(list).getAllByText('Done')).toHaveLength(2);
    });
  });

  it('shows a running run without steps', async () => {
    const running = run({ id: '01JRUN00000000000000000003', status: 'running' });
    await renderRuns({ runs: [running], details: { [running.id]: { ...running, record: null } } });
    expect(await screen.findByText('The steps appear when the run ends.')).toBeTruthy();
  });

  it('loads more runs', async () => {
    const older = run({ id: '01JRUN00000000000000000000', status: 'outcome' });
    const page = Array.from({ length: 50 }, (_, i) =>
      run({ id: `01JRUN000000000000000001${String(99 - i).padStart(2, '0')}` }),
    );
    const last = page.at(-1)?.id ?? '';
    const harness = await renderRuns({
      runs: page,
      more: [older],
      details: { [page[0]?.id ?? '']: detail(failedRun, []) },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    const list = screen.getByRole('navigation', { name: 'Runs' });
    expect(await within(list).findByText('Ended early')).toBeTruthy();
    expect(
      harness.requests.some((r) => r.path === `/api/flows/${FLOW_ID}/runs?before=${last}`),
    ).toBe(true);
  });
});

describe('Run details', () => {
  it('shows full objects, causes and results', async () => {
    const viewer = {
      id: 'u1',
      login: 'clanker',
      displayName: 'Clanker',
      platform: 'twitch',
      connection: 'twitch:robin',
    };
    const failed: RunDetail = {
      ...failedRun,
      record: {
        flow: { ...stored, blocks: [send, after] },
        trigger: { message: { text: 'hello', user: viewer } },
        trace: [
          entry('snd1', {
            inputs: { target: { connection: 'twitch:robin' }, viewer },
            outputs: { messageId: 'm7' },
            ms: 42,
          }),
          entry('snd2', {
            status: 'failed',
            failure: {
              reason: 'not-found',
              code: 'connection-not-found',
              message: 'No such channel',
            },
          }),
        ],
      },
    };
    await renderRuns({ details: { [failedRun.id]: failed } });
    const sent = await waitFor(() => rowOf('Send chat message'));
    expect(sent.textContent).toContain('"displayName": "Clanker"');
    expect(sent.textContent).toContain('"connection": "twitch:robin"');
    expect(sent.textContent).toContain('messageId');
    expect(sent.textContent).toContain('42 ms');
    const goodbye = rowOf('Goodbye');
    expect(goodbye.textContent).toContain('not-found');
    expect(goodbye.textContent).toContain('connection-not-found');
    const trigger = rowOf('Chat message');
    expect(trigger.textContent).toContain('"text": "hello"');
  });

  it('tells runs of the same minute apart', async () => {
    await renderRuns({
      runs: [
        run({ id: '01JRUN00000000000000000005', startedAt: Date.UTC(2026, 9, 18, 12, 0, 5) }),
        run({ id: '01JRUN00000000000000000004', startedAt: Date.UTC(2026, 9, 18, 12, 0, 40) }),
      ],
    });
    const list = screen.getByRole('navigation', { name: 'Runs' });
    const labels = within(list)
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(new Set(labels).size).toBe(2);
  });

  it('run times are time elements with the exact time on hover', async () => {
    const startedAt = Date.UTC(2026, 9, 18, 12, 0, 5);
    await renderRuns({ runs: [run({ id: '01JRUN00000000000000000005', startedAt })] });
    const list = screen.getByRole('navigation', { name: 'Runs' });
    const time = list.querySelector('time');
    expect(time?.getAttribute('dateTime')).toBe(new Date(startedAt).toISOString());
    expect(time?.getAttribute('title')).toBeTruthy();
  });
});

describe('Subflow runs', () => {
  it('shows the steps of a subflow inside the caller', async () => {
    const thank = subflow({
      blocks: [step('snd9', 'chat.send', { text: text('thanks') }, { name: 'Thank them' })],
    });
    const call: Block = {
      id: 'sub1',
      name: 'Thank',
      type: 'runSubflow',
      subflow: SUBFLOW_ID,
      inputs: {},
      onFailure: { mode: 'stop' },
    };
    await renderRuns({
      others: [thank],
      details: {
        [failedRun.id]: detail(
          failedRun,
          [
            entry('sub1', {
              status: 'failed',
              failure: { reason: 'platform-error', message: 'down' },
              lanes: {
                subflow: [
                  entry('snd9', {
                    status: 'failed',
                    failure: { reason: 'platform-error', message: 'down' },
                  }),
                ],
              },
            }),
          ],
          [call],
        ),
      },
    });
    const nested = await screen.findByRole('group', { name: 'Subflow Thank' });
    const head = within(nested).getByRole('button', { name: /^Thank them/ });
    expect(head.closest<HTMLElement>('[data-block]')?.dataset.trace).toBe('error');
  });
  it('shows Back to editing while a draft exists', async () => {
    localStorage.setItem(
      `petalbot.flow-draft.${FLOW_ID}`,
      JSON.stringify({ base: 1000, flow: stored }),
    );
    await renderRuns({ details: { [failedRun.id]: detail(failedRun, []) } });
    const back = screen.getByRole('link', { name: 'Back to editing' });
    expect(back.getAttribute('href')).toBe(`/flows/${FLOW_ID}?edit=true`);
    localStorage.clear();
  });

  it('offers no Back to editing without a draft', async () => {
    await renderRuns({ details: { [failedRun.id]: detail(failedRun, []) } });
    expect(screen.queryByRole('link', { name: 'Back to editing' })).toBeNull();
  });

  it('notes a skip and names the trigger that started the run', async () => {
    const raidFlow = flow({
      blocks: [send, after],
      triggers: [
        { type: 'event', event: 'chat.message', major: 4, filter: {} },
        { type: 'event', event: 'stream.raid', major: 2, filter: {} },
      ],
    });
    const testRun = run({ id: '01JRUN00000000000000000009', test: true });
    await renderRuns({
      runs: [testRun],
      details: {
        [testRun.id]: {
          ...testRun,
          record: {
            flow: raidFlow,
            trace: [],
            trigger: { trigger: { event: 'stream.raid', entry: 2 } },
            wouldSkip: 'raid.viewers is at least 10',
          },
        },
      },
    });
    expect(
      await screen.findByText(
        'A real event like this would be skipped: raid.viewers is at least 10',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Started by Raid')).toBeTruthy();
  });

  it("lists a subflow's test runs and outputs", async () => {
    const helper = subflow({ outputs: [{ name: 'doubled', type: 'number' }] });
    const testRun = run({ id: '01JRUN00000000000000000008', flowId: SUBFLOW_ID, test: true });
    await renderApp({
      path: `/flows/${SUBFLOW_ID}`,
      routes: {
        ...flowRoutes(server({ flows: [helper] })),
        [`GET /api/flows/${SUBFLOW_ID}/runs`]: () => ({ runs: [testRun] }),
        [`GET /api/flows/runs/${testRun.id}`]: () => ({
          ...testRun,
          record: { flow: helper, trace: [], outputs: { doubled: 4 }, trigger: { amount: 2 } },
        }),
      },
    });
    await userEvent.click(await screen.findByRole('link', { name: 'Runs' }));
    expect(await screen.findByText('4')).toBeTruthy();
    expect(screen.getAllByText(/doubled:/).length).toBeGreaterThan(0);
  });
});

describe('traceIndex', () => {
  it('indexes nested lanes and the chosen iteration', () => {
    const index = traceIndex(
      [
        entry('if01', { lanes: { then: [entry('a')], failure: [entry('f')] } }),
        entry('rep1', {
          lanes: { iterations: [[entry('b', { ms: 1 })], [entry('b', { ms: 2 })]] },
        }),
      ],
      new Map([['rep1', 2]]),
    );
    expect([...index.keys()].sort()).toEqual(['a', 'b', 'f', 'if01', 'rep1']);
    expect(index.get('b')?.ms).toBe(2);
  });
});
