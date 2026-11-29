import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineContract } from '@petalbot/sdk';
import { definePanel, useUnsavedChanges } from '@petalbot/ui-sdk';
import { pluginInfo, renderApp } from './harness.tsx';

function DirtyEditor() {
  useUnsavedChanges(true);
  return <p>dirty editor</p>;
}

/** Navigates itself after asking, like a Cancel button that goes back to a list. */
let navigateAway: () => void = () => undefined;
function LeavingEditor() {
  const guard = useUnsavedChanges(true);
  return (
    <button
      type="button"
      onClick={() => {
        guard.leave(navigateAway);
      }}
    >
      Back to the list
    </button>
  );
}

function CleanEditor() {
  useUnsavedChanges(false);
  return <p>clean editor</p>;
}

const notes = definePanel(defineContract({ id: 'notes', version: '1.0.0' }), {
  pages: [
    { path: 'dirty', title: 'Dirty notes', component: DirtyEditor },
    { path: 'clean', title: 'Clean notes', component: CleanEditor },
    { path: 'leaving', title: 'Leaving notes', component: LeavingEditor },
  ],
});

describe('leave guard', () => {
  it('asks before navigating away from a page with unsaved changes', async () => {
    const harness = await renderApp({
      path: '/p/notes/dirty',
      plugins: [pluginInfo('notes')],
      panels: { notes },
    });
    await screen.findByText('dirty editor');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('link', { name: 'Dashboard' }));
    await screen.findByRole('dialog', { name: 'Discard unsaved changes?' });
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(harness.history.location.pathname).toBe('/p/notes/dirty');
    expect(screen.getByText('dirty editor')).toBeTruthy();

    await userEvent.click(within(nav).getByRole('link', { name: 'Dashboard' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/');
    });
  });

  it('asks once when leaving through the page itself', async () => {
    const harness = await renderApp({
      path: '/p/notes/leaving',
      plugins: [pluginInfo('notes')],
      panels: { notes },
    });
    navigateAway = () => {
      harness.history.push('/flows');
    };
    await userEvent.click(await screen.findByRole('button', { name: 'Back to the list' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/flows');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not ask from a clean page', async () => {
    const harness = await renderApp({
      path: '/p/notes/clean',
      plugins: [pluginInfo('notes')],
      panels: { notes },
    });
    await screen.findByText('clean editor');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('link', { name: 'Dashboard' }));
    await waitFor(() => {
      expect(harness.history.location.pathname).toBe('/');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
