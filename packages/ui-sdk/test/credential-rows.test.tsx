import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineContract, type PanelUser } from '@petalbot/sdk';
import { createApi } from '../src/client/http.ts';
import { CopyValue, SecretValue, SettingValue, Toaster } from '../src/index.ts';
import { ownerUser } from './fake-socket.ts';
import { renderWithPetal } from './render.tsx';

const modUser: PanelUser = { id: 'u-mod', name: 'mia', role: 'mod' };

const contract = defineContract({
  id: 'twitch',
  version: '1.0.0',
  settings: z.object({ clientId: z.string().default('') }),
  secrets: { clientSecret: { userSettable: true, label: 'Client secret' } },
});

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

function fakeApi(handlers: Record<string, (body: unknown) => unknown>) {
  const sent: Sent[] = [];
  const api = createApi({
    fetch: async (input: string, init: RequestInit) => {
      const method = init.method ?? 'GET';
      const path = new URL(input, 'http://panel.test').pathname;
      const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      sent.push({ method, path, body });
      const handler = handlers[`${method} ${path}`];
      if (!handler) return new Response('{}', { status: 404 });
      try {
        const result = await handler(body);
        return result === undefined
          ? new Response(null, { status: 204 })
          : new Response(JSON.stringify(result), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
      } catch (error) {
        return new Response(JSON.stringify(error), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
    },
  });
  return { api, sent };
}

const settingsRoute = (clientId: string) => ({
  'GET /api/plugins/twitch/settings': () => ({ values: { clientId }, schema: null }),
});
const secretsRoute = (set: boolean) => ({
  'GET /api/plugins/twitch/secrets': () => ({
    secrets: [{ name: 'clientSecret', label: 'Client secret', set }],
  }),
});

function renderRows(
  handlers: Record<string, (body: unknown) => unknown>,
  user: PanelUser = ownerUser,
  check?: (value: string) => string | null,
) {
  const fake = fakeApi(handlers);
  const rendered = renderWithPetal(
    <Toaster>
      <SettingValue
        contract={contract}
        name="clientId"
        label="Client ID"
        {...(check ? { check } : {})}
      />
      <SecretValue contract={contract} name="clientSecret" label="Client secret" />
    </Toaster>,
    user,
    {},
    fake.api,
  );
  return { ...rendered, sent: fake.sent };
}

const row = (name: string) => screen.getByRole('group', { name });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SettingValue', () => {
  it('shows the stored value and Edit saves PATCH {name: value} on Enter', async () => {
    let stored = 'abc';
    const { sent } = renderRows({
      'GET /api/plugins/twitch/settings': () => ({ values: { clientId: stored }, schema: null }),
      'PATCH /api/plugins/twitch/settings': (body) => {
        stored = (body as { clientId: string }).clientId;
        return { values: { clientId: stored } };
      },
      ...secretsRoute(false),
    });
    expect(await within(row('Client ID')).findByText('abc')).toBeTruthy();
    await userEvent.click(within(row('Client ID')).getByRole('button', { name: 'Edit' }));
    const box = await screen.findByRole('textbox', { name: 'Client ID' });
    await userEvent.clear(box);
    await userEvent.type(box, 'xyz{Enter}');
    await waitFor(() => {
      expect(within(row('Client ID')).getByText('xyz')).toBeTruthy();
    });
    expect(sent.filter((request) => request.method === 'PATCH')).toEqual([
      { method: 'PATCH', path: '/api/plugins/twitch/settings', body: { clientId: 'xyz' } },
    ]);
  });

  it("shows the check's message by the field and does not send", async () => {
    const { sent } = renderRows(
      { ...settingsRoute('abc'), ...secretsRoute(false) },
      ownerUser,
      (value) => (value.trim() === '' ? 'Enter the client ID' : null),
    );
    await userEvent.click(await within(row('Client ID')).findByRole('button', { name: 'Edit' }));
    const box = await screen.findByRole('textbox', { name: 'Client ID' });
    await userEvent.clear(box);
    await userEvent.type(box, '{Enter}');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(sent.some((request) => request.method === 'PATCH')).toBe(false);
  });

  it('shows a server validation error as the popover failure and stays open', async () => {
    renderRows({
      ...settingsRoute('abc'),
      'PATCH /api/plugins/twitch/settings': () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- the fake's error body
        throw {
          error: {
            code: 'validation',
            message: 'Invalid settings',
            issues: [{ path: ['clientId'], message: 'Too long' }],
          },
        };
      },
      ...secretsRoute(false),
    });
    await userEvent.click(await within(row('Client ID')).findByRole('button', { name: 'Edit' }));
    const box = await screen.findByRole('textbox', { name: 'Client ID' });
    await userEvent.type(box, 'x{Enter}');
    expect(await screen.findByText('Too long')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Client ID' })).toBeTruthy();
  });
});

describe('SecretValue', () => {
  it('says Not set / Set from GET secrets', async () => {
    renderRows({ ...settingsRoute(''), ...secretsRoute(true) });
    expect(
      await within(row('Client secret')).findByRole('button', { name: 'Replace' }),
    ).toBeTruthy();
    expect(within(row('Client secret')).getByText('Set')).toBeTruthy();
  });

  it('Replace sends PUT with the typed value and the input is cleared on success', async () => {
    const { sent } = renderRows({
      ...settingsRoute(''),
      ...secretsRoute(false),
      'PUT /api/plugins/twitch/secrets/clientSecret': () => ({
        name: 'clientSecret',
        label: 'Client secret',
        set: true,
      }),
    });
    await userEvent.click(await within(row('Client secret')).findByRole('button', { name: 'Set' }));
    const box = await screen.findByLabelText('Client secret', { selector: 'input' });
    await userEvent.type(box, 's3cret{Enter}');
    await waitFor(() => {
      expect(within(row('Client secret')).getByRole('button', { name: 'Replace' })).toBeTruthy();
    });
    expect(sent.filter((request) => request.method === 'PUT')).toEqual([
      {
        method: 'PUT',
        path: '/api/plugins/twitch/secrets/clientSecret',
        body: { value: 's3cret' },
      },
    ]);
    await userEvent.click(within(row('Client secret')).getByRole('button', { name: 'Replace' }));
    const reopened = await screen.findByLabelText('Client secret', { selector: 'input' });
    expect((reopened as HTMLInputElement).value).toBe('');
  });

  it('blocks an empty or whitespace value with an alert and sends nothing', async () => {
    const { sent } = renderRows({ ...settingsRoute(''), ...secretsRoute(false) });
    await userEvent.click(await within(row('Client secret')).findByRole('button', { name: 'Set' }));
    const box = await screen.findByLabelText('Client secret', { selector: 'input' });
    await userEvent.type(box, '   {Enter}');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    await userEvent.clear(box);
    await userEvent.type(box, '{Enter}');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(sent.some((request) => request.method === 'PUT')).toBe(false);
  });

  it('Enter on an untouched empty value shows the error at once (secret and checked setting)', async () => {
    const { sent } = renderRows(
      { ...settingsRoute(''), ...secretsRoute(false) },
      ownerUser,
      (value) => (value.trim() === '' ? 'Enter the client ID' : null),
    );
    await userEvent.click(await within(row('Client secret')).findByRole('button', { name: 'Set' }));
    const secret = await screen.findByLabelText('Client secret', { selector: 'input' });
    await userEvent.type(secret, '{Enter}');
    expect(secret.getAttribute('aria-invalid')).toBe('true');
    // The error is tied to the box (the ui-sdk field error pattern).
    const error = document.getElementById(secret.getAttribute('aria-describedby') ?? '');
    expect(error?.textContent).toMatch(/\w/);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(row('Client ID')).getByRole('button', { name: 'Set' }));
    const id = await screen.findByRole('textbox', { name: 'Client ID' });
    await userEvent.type(id, '{Enter}');
    expect(id.getAttribute('aria-invalid')).toBe('true');
    expect(sent.some((request) => request.method !== 'GET')).toBe(false);
  });

  it('Clear asks, then sends DELETE', async () => {
    const { sent } = renderRows({
      ...settingsRoute(''),
      ...secretsRoute(true),
      'DELETE /api/plugins/twitch/secrets/clientSecret': () => undefined,
    });
    await userEvent.click(
      await within(row('Client secret')).findByRole('button', { name: 'Client secret actions' }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Clear...' }));
    expect(sent.some((request) => request.method === 'DELETE')).toBe(false);
    const dialog = await screen.findByRole('dialog', { name: 'Clear Client secret?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => {
      expect(within(row('Client secret')).getByText('Not set')).toBeTruthy();
    });
    expect(sent.filter((request) => request.method === 'DELETE')).toHaveLength(1);
  });
});

describe('credential rows for mods', () => {
  it('as a mod, SettingValue and SecretValue render nothing and request nothing', async () => {
    const { sent } = renderRows({ ...settingsRoute('abc'), ...secretsRoute(true) }, modUser);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole('group')).toBeNull();
    expect(sent).toEqual([]);
  });
});

describe('CopyValue', () => {
  it('copies and toasts; a rejected clipboard toasts the failure', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderWithPetal(
      <Toaster>
        <CopyValue label="Redirect URL" value="http://x.test/cb" />
      </Toaster>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Copy the redirect URL' }));
    expect(writeText).toHaveBeenCalledWith('http://x.test/cb');
    expect(await screen.findByText('Copied the redirect URL')).toBeTruthy();
    writeText.mockImplementation(() => Promise.reject(new Error('denied')));
    await userEvent.click(screen.getByRole('button', { name: 'Copy the redirect URL' }));
    expect(await screen.findByText('Copying failed')).toBeTruthy();
  });
});
