import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Result, defineContract, defineFailure } from '@petalbot/sdk';
import { Toaster, createPluginClient } from '../src';
import type { FakeSocket } from './fake-socket.ts';
import { renderWithPetal } from './render.tsx';

const soldOut = defineFailure({
  code: 'sold-out',
  reason: 'custom',
  details: z.object({ itemId: z.string() }),
});
const shop = defineContract({
  id: 'shop',
  version: '1.0.0',
  rpc: {
    buy: {
      input: z.object({ id: z.string() }),
      output: Result(z.object({ left: z.number() }), [soldOut]),
      expose: { panel: 'mod' },
    },
  },
});

const api = createPluginClient(shop, { mutations: { 'shop.buy': { invalidates: [] } } });

/** Shows this tab's buy calls, one line each. */
function Calls({ label }: { readonly label: string }) {
  const calls = api.shop.buy.usePending();
  return (
    <ul aria-label={label}>
      {calls.map((call) => (
        <li key={call.id}>
          {[
            call.input.id,
            call.status,
            call.slow ? 'slow' : 'quick',
            call.output === undefined ? '-' : JSON.stringify(call.output),
            call.error?.code ?? '-',
          ].join(' ')}
        </li>
      ))}
    </ul>
  );
}

function BuyButton({ id = 'a' }: { readonly id?: string }) {
  const buy = api.shop.buy.useMutation({ error: 'Could not buy' });
  return (
    <button
      type="button"
      onClick={() => {
        buy.mutate({ id });
      }}
    >
      Buy {id}
    </button>
  );
}

const lines = (label = 'calls') =>
  Array.from(screen.getByRole('list', { name: label }).querySelectorAll('li')).map(
    (item) => item.textContent,
  );

const lastBuy = (socket: FakeSocket) =>
  socket.ofType('rpc').filter((message) => message.name === 'shop.buy');

afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

describe('usePending', () => {
  it('lists a call while pending, then done with its output', async () => {
    const { socket } = renderWithPetal(
      <>
        <BuyButton />
        <Calls label="calls" />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    await waitFor(() => {
      expect(lines()).toEqual(['a pending quick - -']);
    });
    await waitFor(() => {
      expect(lastBuy(socket)).toHaveLength(1);
    });
    act(() => {
      socket.answer('rpc', { ok: true, left: 2 }, (message) => message.name === 'shop.buy');
    });
    await waitFor(() => {
      expect(lines()).toEqual(['a done quick {"left":2,"ok":true} -']);
    });
  });

  it('marks a call slow after 1000 ms', async () => {
    vi.useFakeTimers();
    renderWithPetal(
      <>
        <BuyButton />
        <Calls label="calls" />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(lines()).toEqual(['a pending quick - -']);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(lines()).toEqual(['a pending slow - -']);
  });

  it('counts a Result failure and a rejected call as failed', async () => {
    const { socket } = renderWithPetal(
      <Toaster>
        <BuyButton id="a" />
        <BuyButton id="b" />
        <Calls label="calls" />
      </Toaster>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    fireEvent.click(screen.getByRole('button', { name: 'Buy b' }));
    await waitFor(() => {
      expect(lastBuy(socket)).toHaveLength(2);
    });
    const failure = { ok: false, reason: 'custom', error: { code: 'sold-out', itemId: 'a' } };
    const [first, second] = lastBuy(socket);
    act(() => {
      socket.receive({ type: 'reply', id: first?.id, result: failure });
      socket.receive({
        type: 'reply',
        id: second?.id,
        error: { code: 'forbidden', message: 'Not allowed' },
      });
    });
    await waitFor(() => {
      expect(lines()).toEqual([
        expect.stringMatching(/^a failed quick .*"sold-out".* -$/) as string,
        'b failed quick - forbidden',
      ]);
    });
    // The usual toasts still appear.
    expect(await screen.findAllByText('Could not buy')).toHaveLength(2);
  });

  it('keeps calls across remounts and shares them between components', async () => {
    function Toggle() {
      const [shown, setShown] = useState(true);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setShown((value) => !value);
            }}
          >
            Toggle
          </button>
          {shown ? <Calls label="first" /> : null}
        </>
      );
    }
    renderWithPetal(
      <>
        <BuyButton />
        <Toggle />
        <Calls label="second" />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    await waitFor(() => {
      expect(lines('first')).toEqual(['a pending quick - -']);
    });
    expect(lines('second')).toEqual(['a pending quick - -']);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    expect(lines('first')).toEqual(['a pending quick - -']);
  });

  it('keeps tracking a call after the component that made it unmounts', async () => {
    function Gone() {
      const [shown, setShown] = useState(true);
      return shown ? (
        <>
          <BuyButton />
          <button
            type="button"
            onClick={() => {
              setShown(false);
            }}
          >
            Close
          </button>
        </>
      ) : null;
    }
    const { socket } = renderWithPetal(
      <>
        <Gone />
        <Calls label="calls" />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    await waitFor(() => {
      expect(lastBuy(socket)).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    act(() => {
      socket.answer('rpc', { ok: true, left: 0 }, (message) => message.name === 'shop.buy');
    });
    await waitFor(() => {
      expect(lines()).toEqual(['a done quick {"left":0,"ok":true} -']);
    });
  });

  it('drops done calls after 60 s and keeps at most 50 failed', async () => {
    vi.useFakeTimers();
    const { socket } = renderWithPetal(
      <>
        <BuyButton />
        <Calls label="calls" />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      socket.answer('rpc', { ok: true, left: 1 }, (message) => message.name === 'shop.buy');
      await vi.advanceTimersByTimeAsync(59_999);
    });
    expect(lines()).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(lines()).toEqual([]);
    for (let n = 0; n < 51; n += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      for (const message of lastBuy(socket).slice(1)) {
        socket.receive({ type: 'reply', id: message.id, error: { code: 'busy', message: 'no' } });
      }
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(lines()).toHaveLength(50);
  });

  it('does not track call()', async () => {
    const { socket } = renderWithPetal(<Calls label="calls" />);
    const answer = api.shop.buy.call({ id: 'a' });
    await waitFor(() => {
      expect(lastBuy(socket)).toHaveLength(1);
    });
    act(() => {
      socket.answer('rpc', { ok: true, left: 1 }, (message) => message.name === 'shop.buy');
    });
    await answer;
    expect(lines()).toEqual([]);
  });

  it('lists and sends a call while the browser reports offline', async () => {
    // The connection queues calls itself; TanStack must not hold them back unseen.
    const { socket } = renderWithPetal(
      <>
        <BuyButton />
        <Calls label="calls" />
      </>,
    );
    onlineManager.setOnline(false);
    fireEvent.click(screen.getByRole('button', { name: 'Buy a' }));
    await waitFor(() => {
      expect(lines()).toEqual(['a pending quick - -']);
    });
    expect(lastBuy(socket)).toHaveLength(1);
  });
});
