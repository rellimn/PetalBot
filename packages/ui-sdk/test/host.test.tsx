import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Choices, defineContract } from '@petalbot/sdk';
import { createPluginClient } from '../src/client/plugin-client.ts';
import { offeredChoices, useChoiceLists, useChoices } from '../src/host.ts';
import { renderWithPetal } from './render.tsx';

function Picker({ rpc }: { readonly rpc: string | undefined }) {
  const choices = useChoices(rpc);
  return <p>choices: {choices.data?.map((choice) => choice.label).join(', ') ?? '-'}</p>;
}

describe('useChoices', () => {
  it('sends nothing without a choice RPC', async () => {
    const { socket } = renderWithPetal(<Picker rpc={undefined} />);
    expect(await screen.findByText('choices: -')).toBeTruthy();
    expect(socket.ofType('rpc')).toEqual([]);
  });

  it('queries a choice RPC no client declared (a plugin without a panel)', async () => {
    const { socket } = renderWithPetal(<Picker rpc="bare.options" />);
    await waitFor(() => {
      expect(socket.ofType('rpc')).toMatchObject([{ name: 'bare.options' }]);
    });
    act(() => {
      socket.answer('rpc', [{ value: 'a', label: 'Deaths' }]);
    });
    expect(await screen.findByText('choices: Deaths')).toBeTruthy();
  });
});

function Lists({ rpcs }: { readonly rpcs: readonly string[] }) {
  const lists = useChoiceLists(rpcs);
  return (
    <p>
      lists:{' '}
      {[...lists.entries()]
        .map(([rpc, options]) => `${rpc}=${options.map((o) => o.label).join('+')}`)
        .join(' ')}
    </p>
  );
}

describe('useChoiceLists', () => {
  it('loads several choice lists into one map', async () => {
    const { socket } = renderWithPetal(<Lists rpcs={['a.options', 'b.options']} />);
    await waitFor(() => {
      expect(socket.ofType('rpc')).toHaveLength(2);
    });
    act(() => {
      socket.answer('rpc', [{ value: 'b1', label: 'Bee' }], (sent) => sent.name === 'b.options');
    });
    act(() => {
      socket.answer('rpc', [{ value: 'a1', label: 'Ay' }], (sent) => sent.name === 'a.options');
    });
    expect(await screen.findByText(/a\.options=Ay/)).toBeTruthy();
    expect(screen.getByText(/b\.options=Bee/)).toBeTruthy();
  });
});

describe('useChoiceLists live', () => {
  it('choice lists refresh after a rename', async () => {
    const tags = defineContract({
      id: 'tags',
      version: '1.0.0',
      events: { changed: { schema: z.object({}), expose: ['panel'] } },
      rpc: { options: { kind: 'query', output: Choices, expose: { panel: 'mod' } } },
    });
    createPluginClient(tags, { queries: { 'tags.options': { refreshOn: ['tags.changed'] } } });
    const { socket } = renderWithPetal(<Lists rpcs={['tags.options']} />);
    await waitFor(() => {
      expect(socket.ofType('rpc')).toHaveLength(1);
    });
    act(() => {
      socket.answer('rpc', [{ value: 't1', label: 'Old' }]);
    });
    expect(await screen.findByText(/tags\.options=Old/)).toBeTruthy();
    expect(socket.ofType('subscribe')).toMatchObject([{ event: 'tags.changed' }]);
    act(() => {
      socket.receive({
        type: 'event',
        envelope: {
          id: 'e1',
          name: 'tags.changed',
          payload: {},
          source: 'tags',
          timestamp: 1,
          depth: 0,
        },
      });
    });
    await waitFor(() => {
      expect(socket.ofType('rpc')).toHaveLength(2);
    });
    act(() => {
      socket.answer('rpc', [{ value: 't1', label: 'New' }]);
    });
    expect(await screen.findByText(/tags\.options=New/)).toBeTruthy();
  });
});

describe('offeredChoices', () => {
  const options = [
    { value: 'a', label: 'Petals' },
    { value: 'b', label: 'Old', hidden: true },
  ];
  it('leaves hidden options out', () => {
    expect(offeredChoices(options, '')).toEqual([{ value: 'a', label: 'Petals' }]);
  });
  it('keeps a hidden option that is the current value', () => {
    expect(offeredChoices(options, 'b')).toEqual([
      { value: 'a', label: 'Petals' },
      { value: 'b', label: 'Old' },
    ]);
  });
});
