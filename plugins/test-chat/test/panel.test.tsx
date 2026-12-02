// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';

const Page = panel.pages.find((page) => page.path === 'chat')?.component ?? (() => null);

const badges = { broadcaster: false, moderator: false, vip: false, subscriber: false };

const line = (id: string) => ({
  id,
  at: 0,
  from: 'viewer' as const,
  user: { login: 'kim', displayName: 'Kim', badges },
  text: `message ${id}`,
});

const open = async () => {
  const ui = renderPluginUi(<Page />);
  await waitFor(() => {
    expect(ui.server.calls('test-chat.transcript')).toHaveLength(1);
  });
  return ui;
};

const timedOut = {
  ok: false,
  reason: 'forbidden',
  error: { code: 'viewer-timed-out', secondsLeft: 45 },
  message: 'testviewer is timed out for 45 more s',
};

describe('Test chat page', () => {
  beforeEach(() => {
    // The page remembers who it chats as.
    localStorage.clear();
  });

  it('send passes the typed login as displayName and the ticked badges', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    const as = screen.getByRole('textbox', { name: 'As' });
    await userEvent.clear(as);
    await userEvent.type(as, 'TestViewer');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mod' }));
    const box = screen.getByRole('textbox', { name: 'Message' });
    await userEvent.type(box, 'hi{Enter}');
    await waitFor(() => {
      expect(server.calls('test-chat.say')).toHaveLength(1);
    });
    expect(server.calls('test-chat.say')[0]?.input).toEqual({
      login: 'TestViewer',
      displayName: 'TestViewer',
      badges: { moderator: true },
      text: 'hi',
    });
    expect((box as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(box);
  });

  it('a new visit starts as the login and badges last sent as', async () => {
    const first = await open();
    act(() => {
      first.server.answer('test-chat.transcript', []);
    });
    const as = screen.getByRole('textbox', { name: 'As' });
    await userEvent.clear(as);
    await userEvent.type(as, 'testmod');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mod' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hi{Enter}');
    first.unmount();

    const second = await open();
    act(() => {
      second.server.answer('test-chat.transcript', []);
    });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'As' }).value).toBe('testmod');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Mod' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'VIP' }).checked).toBe(false);
  });

  it('an invalid login marks the field invalid', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    const as = screen.getByRole('textbox', { name: 'As' });
    await userEvent.clear(as);
    await userEvent.type(as, 'a b');
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hi');
    expect(as.getAttribute('aria-invalid')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(server.calls('test-chat.say')).toHaveLength(0);
  });

  it('an empty login marks the field invalid instead of silently disabling Send', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    const as = screen.getByRole('textbox', { name: 'As' });
    await userEvent.clear(as);
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'hi{Enter}');
    expect(as.getAttribute('aria-invalid')).toBe('true');
    expect(server.calls('test-chat.say')).toHaveLength(0);
  });

  it('a failed send puts the text back when the box is empty', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Message' });
    await userEvent.type(box, 'hi{Enter}');
    await waitFor(() => {
      expect(server.calls('test-chat.say')).toHaveLength(1);
    });
    expect(box.value).toBe('');
    act(() => {
      server.answer('test-chat.say', timedOut);
    });
    await waitFor(() => {
      expect(box.value).toBe('hi');
    });
    expect(await screen.findByText('testviewer is timed out for 45 more s')).toBeTruthy();
  });

  it('a failed send leaves a newer draft alone', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', []);
    });
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Message' });
    await userEvent.type(box, 'hi{Enter}');
    await waitFor(() => {
      expect(server.calls('test-chat.say')).toHaveLength(1);
    });
    await userEvent.type(box, 'next');
    act(() => {
      server.answer('test-chat.say', timedOut);
    });
    // The failure toast shows once the failure has been handled.
    expect(await screen.findByText('Could not send')).toBeTruthy();
    expect(box.value).toBe('next');
  });

  it('the transcript scrolls only when the reader is at the bottom', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', [line('1')]);
    });
    const log = await screen.findByRole('log', { name: 'Test chat messages' });
    let top = 0;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(log, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
    const more = async (lines: ReturnType<typeof line>[]) => {
      const before = server.calls('test-chat.transcript').length;
      act(() => {
        server.emit('test-chat.changed', {});
      });
      await waitFor(() => {
        expect(server.calls('test-chat.transcript')).toHaveLength(before + 1);
      });
      act(() => {
        server.answer('test-chat.transcript', lines);
      });
      await screen.findByText(`message ${lines.at(-1)?.id ?? ''}`);
    };

    top = 800;
    fireEvent.scroll(log);
    await more([line('1'), line('2')]);
    expect(top).toBe(1000);

    top = 600;
    fireEvent.scroll(log);
    await more([line('1'), line('2'), line('3')]);
    expect(top).toBe(600);
  });

  it('after a clear the transcript follows new lines again', async () => {
    const { server } = await open();
    act(() => {
      server.answer('test-chat.transcript', [line('1')]);
    });
    const log = await screen.findByRole('log', { name: 'Test chat messages' });
    let top = 0;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(log, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
    const next = async (lines: ReturnType<typeof line>[]) => {
      const before = server.calls('test-chat.transcript').length;
      act(() => {
        server.emit('test-chat.changed', {});
      });
      await waitFor(() => {
        expect(server.calls('test-chat.transcript')).toHaveLength(before + 1);
      });
      act(() => {
        server.answer('test-chat.transcript', lines);
      });
    };

    top = 600;
    fireEvent.scroll(log);
    await next([]);
    await next([line('4')]);
    await screen.findByText('message 4');
    expect(top).toBe(1000);
  });

  it('a failed transcript query offers a retry', async () => {
    const { server } = await open();
    act(() => {
      server.fail('test-chat.transcript', 'internal', 'Boom');
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(server.calls('test-chat.transcript')).toHaveLength(2);
    });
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
