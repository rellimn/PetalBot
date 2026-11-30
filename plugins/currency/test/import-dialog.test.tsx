// @vitest-environment happy-dom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import { ImportDialog } from '../src/panel/ImportDialog.tsx';

const earning = { enabled: false, amount: 10, minutes: 5, chatterBonus: 0, subscriberBonus: 0 };
const PETALS = {
  id: 'c1',
  name: 'Petals',
  singular: 'petal',
  plural: 'petals',
  group: null,
  gifts: true,
  modsAdjust: false,
  earning,
  archived: false,
  isDefault: true,
  holders: 3,
};
const FILE = JSON.stringify({
  format: 'petalbot-currency',
  version: 1,
  currency: { name: 'Points', singular: 'point', plural: 'points' },
  balances: [{ platform: 'twitch', login: 'kim', amount: 10 }],
});
const ready = {
  phase: 'ready',
  matched: 3880,
  unclaimed: 392,
  skipped: 0,
  invalid: 1,
  invalidLines: ['Entry 812: needs an id or a login'],
};

function open() {
  const posts: { path: string; body: unknown }[] = [];
  const onClose = vi.fn();
  const ui = renderPluginUi(<ImportDialog currency={PETALS} onClose={onClose} />, {
    http: (method, path, body) => {
      posts.push({ path, body });
      return { id: 'p1' };
    },
  });
  return { ...ui, posts, onClose };
}

async function choose(text: string) {
  const input = screen.getByLabelText('File');
  await userEvent.upload(input, new File([text], 'points.json', { type: 'application/json' }));
}

async function previewReady(server: ReturnType<typeof open>['server'], preview = ready) {
  await waitFor(() => {
    expect(server.calls('currency.importPreview')).toHaveLength(1);
  });
  act(() => {
    server.answer('currency.importPreview', {
      ok: true,
      preview: { phase: 'looking-up', done: 500, total: 1200, platform: 'twitch' },
    });
  });
  expect(await screen.findByText('500 of 1,200 names')).toBeTruthy();
  expect(screen.getByText('Looking up names on twitch')).toBeTruthy();
  await waitFor(
    () => {
      expect(server.calls('currency.importPreview').length).toBeGreaterThan(1);
    },
    { timeout: 2000 },
  );
  act(() => {
    server.answer('currency.importPreview', { ok: true, preview });
  });
  await screen.findByText('matched', { exact: false });
}

describe('Import dialog', () => {
  it('keeps its buttons in the footer and counts one balance', async () => {
    const { server } = open();
    await choose(FILE);
    await previewReady(server, { ...ready, matched: 1, unclaimed: 0 });
    const button = await screen.findByRole('button', { name: 'Import 1 balance' });
    expect(button.closest('footer')).not.toBeNull();
  });

  it('says how many went to unclaimed', async () => {
    const { server } = open();
    await choose(FILE);
    await previewReady(server);
    await userEvent.click(screen.getByRole('button', { name: 'Import 4,272 balances' }));
    await waitFor(() => {
      expect(server.calls('currency.importApply')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.importApply', { ok: true, imported: 4272 });
    });
    expect(await screen.findByText('Imported 4,272 balances, 392 unclaimed')).toBeTruthy();
  });

  it('refuses a broken file in the browser', async () => {
    const { posts } = open();
    await choose('{not json');
    expect(await screen.findByText("This file isn't JSON.")).toBeTruthy();
    await choose(JSON.stringify({ format: 'something else' }));
    expect(
      await screen.findByText('This is not a currency file (petalbot-currency, version 1).'),
    ).toBeTruthy();
    expect(posts).toEqual([]);
  });

  it('uploads, shows progress, then the counts', async () => {
    const { server, posts } = open();
    await choose(FILE);
    await waitFor(() => {
      expect(posts).toHaveLength(1);
    });
    expect(posts[0]?.path).toBe('/api/p/currency/import/c1');
    await previewReady(server);
    expect(screen.getByText('392')).toBeTruthy();
    expect(screen.getByText('Entry 812: needs an id or a login')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import 4,272 balances' })).toBeTruthy();
  });

  it('asks the preview again with skip below', async () => {
    const { server } = open();
    await choose(FILE);
    await previewReady(server);
    await userEvent.type(screen.getByRole('textbox', { name: 'Skip balances below' }), '50');
    await waitFor(() => {
      expect(server.calls('currency.importPreview').at(-1)?.input).toEqual({
        id: 'p1',
        skipBelow: 50,
      });
    });
  });

  it('waits for the new counts before importing with another skip below', async () => {
    const { server } = open();
    await choose(FILE);
    await previewReady(server);
    await userEvent.type(screen.getByRole('textbox', { name: 'Skip balances below' }), '50');
    const button = screen.getByRole('button', { name: /^Import / });
    expect(button).toHaveProperty('disabled', true);
  });

  it("can't be closed while an import runs", async () => {
    const { server, onClose } = open();
    await choose(FILE);
    await previewReady(server);
    await userEvent.click(screen.getByRole('button', { name: 'Import 4,272 balances' }));
    await waitFor(() => {
      expect(server.calls('currency.importApply')).toHaveLength(1);
    });
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('adds without asking', async () => {
    const { server } = open();
    await choose(FILE);
    await previewReady(server);
    await userEvent.click(screen.getByRole('button', { name: 'Import 4,272 balances' }));
    await waitFor(() => {
      expect(server.calls('currency.importApply')).toHaveLength(1);
    });
    expect(server.calls('currency.importApply')[0]?.input).toEqual({ id: 'p1', mode: 'add' });
  });

  it('replace asks to type the name', async () => {
    const { server } = open();
    await choose(FILE);
    await previewReady(server);
    await userEvent.click(screen.getByRole('button', { name: 'Replace balances' }));
    const button = screen.getByRole('button', { name: 'Import 4,272 balances' });
    expect(button.getAttribute('data-variant')).toBe('danger');
    await userEvent.click(button);
    const confirm = await screen.findByRole('dialog', { name: 'Replace every Petals balance?' });
    await userEvent.type(within(confirm).getByRole('textbox'), 'Petals');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Replace' }));
    await waitFor(() => {
      expect(server.calls('currency.importApply')).toHaveLength(1);
    });
    expect(server.calls('currency.importApply')[0]?.input).toEqual({
      id: 'p1',
      mode: 'replace',
    });
  });

  it('says when the preview expired', async () => {
    const { server } = open();
    await choose(FILE);
    await waitFor(() => {
      expect(server.calls('currency.importPreview')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.importPreview', {
        ok: false,
        reason: 'not-found',
        error: { code: 'import-expired' },
      });
    });
    expect(await screen.findByText('This preview expired; choose the file again.')).toBeTruthy();
  });

  it('no primary button in the body', async () => {
    const { server } = open();
    await choose(FILE);
    await previewReady(server);
    const dialog = screen.getByRole('dialog', { name: 'Import into Petals' });
    const primaries = [...dialog.querySelectorAll('[data-variant="primary"]')];
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.closest('footer')).not.toBeNull();
    expect(within(dialog).getByRole('group', { name: 'Mode' })).toBeTruthy();
    expect(within(dialog).queryByRole('radio')).toBeNull();
  });

  it('a refused import is shown', async () => {
    const { server, onClose } = open();
    await choose(FILE);
    await previewReady(server);
    await userEvent.click(screen.getByRole('button', { name: 'Import 4,272 balances' }));
    await waitFor(() => {
      expect(server.calls('currency.importApply')).toHaveLength(1);
    });
    act(() => {
      server.answer('currency.importApply', {
        ok: false,
        reason: 'custom',
        error: { code: 'too-large', max: 9007199254740991 },
        message: 'Kim would have more than a balance can hold',
      });
    });
    expect(await screen.findByText('Kim would have more than a balance can hold')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
