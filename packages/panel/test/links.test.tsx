import { fireEvent, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineContract } from '@petalbot/sdk';
import { definePanel, useUnsavedChanges } from '@petalbot/ui-sdk';
import { pluginInfo, renderApp } from './harness.tsx';

function Links({ dirty = false }: { readonly dirty?: boolean }) {
  useUnsavedChanges(dirty);
  return (
    <ul>
      <li>
        <a href="/flows?x=1#top">Flows</a>
      </li>
      <li>
        <a href="/api/p/notes/export">Export</a>
      </li>
      <li>
        <a href="/flows" target="_blank">
          New tab
        </a>
      </li>
      <li>
        <a href="/flows" download>
          Download
        </a>
      </li>
      <li>
        <a href="https://example.com/flows">Elsewhere</a>
      </li>
    </ul>
  );
}

const notes = definePanel(defineContract({ id: 'notes', version: '1.0.0' }), {
  pages: [
    { path: 'links', title: 'Links', component: () => <Links /> },
    { path: 'dirty', title: 'Dirty links', component: () => <Links dirty /> },
  ],
});

async function open(path: string) {
  const harness = await renderApp({ path, plugins: [pluginInfo('notes')], panels: { notes } });
  await screen.findByRole('link', { name: 'Flows' });
  return harness;
}

/** Clicks like a browser would and tells whether the panel took the click over. */
function click(name: string, init: MouseEventInit = {}): boolean {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  fireEvent(screen.getByRole('link', { name }), event);
  return event.defaultPrevented;
}

describe('plain links on panel pages', () => {
  it('navigate inside the panel instead of reloading it', async () => {
    const harness = await open('/p/notes/links');
    expect(click('Flows')).toBe(true);
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/flows');
    });
    expect(harness.history.location.search).toBe('?x=1');
    expect(harness.history.location.hash).toBe('#top');
  });

  it('ask first while the page has unsaved changes', async () => {
    const harness = await open('/p/notes/dirty');
    await userEvent.click(screen.getByRole('link', { name: 'Flows' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(harness.history.location.pathname).toBe('/p/notes/dirty');
  });

  it('leave server URLs, other sites, new tabs and downloads to the browser', async () => {
    const harness = await open('/p/notes/links');
    expect(click('Export')).toBe(false);
    expect(click('Elsewhere')).toBe(false);
    expect(click('New tab')).toBe(false);
    expect(click('Download')).toBe(false);
    expect(click('Flows', { ctrlKey: true })).toBe(false);
    expect(click('Flows', { button: 1 })).toBe(false);
    expect(harness.history.location.pathname).toBe('/p/notes/links');
  });
});
