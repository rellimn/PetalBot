// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';

const Page = panel.pages.find((page) => page.path === 'chat')?.component ?? (() => null);

const badges = { broadcaster: false, moderator: false, vip: false, subscriber: false };

const open = async () => {
  const ui = renderPluginUi(<Page />);
  await waitFor(() => {
    expect(ui.server.calls('test-chat.transcript')).toHaveLength(1);
  });
  return ui;
};

describe('Test chat page', () => {
  it('sends as the chosen test viewer with badges', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    const as = screen.getByRole('textbox', { name: 'As' });
    await userEvent.clear(as);
    await userEvent.type(as, 'mia');
    await userEvent.click(screen.getByRole('button', { name: 'Mod' }));
    expect(screen.getByRole('button', { name: 'Mod' }).getAttribute('aria-pressed')).toBe('true');
    const box = screen.getByRole('textbox', { name: 'Message' });
    await userEvent.type(box, '!points{Enter}');
    await waitFor(() => {
      expect(server.calls('test-chat.say')).toHaveLength(1);
    });
    expect(server.calls('test-chat.say')[0]?.input).toEqual({
      login: 'mia',
      badges: { moderator: true },
      text: '!points',
    });
    expect((box as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(box);
  });

  it('shows viewer and bot lines', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', [
        {
          id: '1',
          at: 0,
          from: 'viewer',
          user: { login: 'kim', displayName: 'Kim', badges: { ...badges, moderator: true } },
          text: '!points',
        },
        {
          id: '2',
          at: 1,
          from: 'bot',
          user: { login: 'testbot', displayName: 'TestBot', badges },
          text: 'You have 0 petals.',
        },
      ]);
    });
    expect(await screen.findByText('!points')).toBeTruthy();
    expect(screen.getByText('You have 0 petals.')).toBeTruthy();
    expect(screen.getByText('TestBot')).toBeTruthy();
    expect(screen.getByText('[mod]')).toBeTruthy();
  });

  it('clears the transcript', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(server.calls('test-chat.clear')).toHaveLength(1);
  });

  it('refuses an empty message', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true);
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), '   {Enter}');
    expect(server.calls('test-chat.say')).toHaveLength(0);
  });
});
