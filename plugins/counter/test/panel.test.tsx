// @vitest-environment happy-dom
/**
 * Panel tests for the counter: the page and the widget, rendered with @petalbot/testing/ui
 * against a fake server. `server.answer` plays the server's side of an RPC, `server.emit` sends
 * an event, so these tests show how live queries react.
 *
 * Guide: docs/plugin-guide.md#8-testing.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';

const CountersPage = panel.pages[0]?.component ?? (() => null);
const CounterWidget =
  panel.widgets.find((widget) => widget.id === 'value')?.component ?? (() => null);

const deaths = { id: 'a', name: 'Deaths', value: 3, step: 1 };

/** Renders the page with `counters` loaded. */
async function page(counters: unknown[] = [deaths]) {
  const ui = renderPluginUi(<CountersPage />);
  await waitFor(() => {
    expect(ui.server.calls('counter.list')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('counter.list', counters);
  });
  await screen.findByText('Deaths');
  return ui;
}

const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('Counters page', () => {
  it('lists counters, counts and follows changes from elsewhere', async () => {
    const { server } = renderPluginUi(<CountersPage />);
    await waitFor(() => {
      expect(server.calls('counter.list')).toHaveLength(1);
    });
    act(() => {
      server.answer('counter.list', [deaths]);
    });
    expect(await screen.findByText('Deaths')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '+1 Deaths' }));
    expect(server.calls('counter.increment').at(-1)).toMatchObject({ input: { counter: 'a' } });
    act(() => {
      server.answer('counter.increment', { ok: true, counter: { ...deaths, value: 4 } });
      server.emit('counter.changed', { counter: 'a', value: 4, by: 'Tester' });
    });
    expect(await screen.findByText('4')).toBeTruthy();
    // increment doesn't invalidate: the event already updated the list (see client.ts).
    expect(server.calls('counter.list')).toHaveLength(1);
  });

  it('presents a disappeared counter without diagnostic text', async () => {
    const { server } = renderPluginUi(<CountersPage />);
    await waitFor(() => {
      expect(server.calls('counter.list')).toHaveLength(1);
    });
    act(() => {
      server.answer('counter.list', [deaths]);
    });
    await userEvent.click(await screen.findByRole('button', { name: '+1 Deaths' }));
    act(() => {
      server.answer('counter.increment', {
        ok: false,
        reason: 'not-found',
        error: { code: 'counter-not-found', counterId: 'a' },
        message: 'DIAGNOSTIC_ONLY',
      });
    });
    expect(await screen.findByText('Deaths no longer exists.')).toBeTruthy();
    expect(screen.queryByText('DIAGNOSTIC_ONLY')).toBeNull();
  });

  it('shows the step on the button', async () => {
    await page([{ ...deaths, step: 5 }]);
    expect(screen.getByRole('button', { name: '+5 Deaths' }).textContent).toBe('+5');
  });

  it('does not spin on +step', async () => {
    const { server } = await page();
    const button = screen.getByRole('button', { name: '+1 Deaths' });
    await userEvent.click(button);
    expect(server.calls('counter.increment')).toHaveLength(1);
    expect(button).toHaveProperty('disabled', false);
    expect(button.getAttribute('aria-busy')).toBeNull();
  });

  it('resets only after a second click', async () => {
    const { server } = await page();
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(server.calls('counter.reset')).toHaveLength(0);
    await wait(400);
    await userEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));
    expect(server.calls('counter.reset')).toMatchObject([{ input: { counter: 'a' } }]);
  });

  it('asks before removing a counter', async () => {
    const { server } = await page();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Remove Deaths?')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(server.calls('counter.remove')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(server.calls('counter.remove')).toMatchObject([{ input: { counter: 'a' } }]);
  });

  it('creates counters and shows why a name is refused', async () => {
    const { server } = renderPluginUi(<CountersPage />);
    await waitFor(() => {
      expect(server.calls('counter.list')).toHaveLength(1);
    });
    act(() => {
      server.answer('counter.list', []);
    });
    await userEvent.type(await screen.findByLabelText('New counter'), 'Deaths');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    act(() => {
      server.fail('counter.create', 'validation', 'A counter with this name already exists');
    });
    expect(await screen.findByText('Could not create the counter')).toBeTruthy();
    expect(screen.getByText('A counter with this name already exists')).toBeTruthy();
  });
});

describe('Counter widget', () => {
  it('shows its counter and a +step button', async () => {
    const { server } = renderPluginUi(<CounterWidget config={{ counter: 'a' }} instanceId="w1" />);
    await waitFor(() => {
      expect(server.calls('counter.get')).toMatchObject([{ input: { counter: 'a' } }]);
    });
    act(() => {
      server.answer('counter.get', deaths);
    });
    expect(await screen.findByText('3')).toBeTruthy();
    expect(screen.getByRole('button', { name: '+1' })).toBeTruthy();
    act(() => {
      server.emit('counter.changed', { counter: 'b', value: 9, by: 'x' });
    });
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('shows a deleted counter as deleted', async () => {
    const { server } = renderPluginUi(
      <CounterWidget config={{ counter: 'gone' }} instanceId="w1" />,
    );
    await waitFor(() => {
      expect(server.calls('counter.get')).toHaveLength(1);
    });
    act(() => {
      server.answer('counter.get', null);
    });
    expect(await screen.findByText('This counter was deleted')).toBeTruthy();
  });
});
