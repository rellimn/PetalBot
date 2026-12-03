// @vitest-environment happy-dom
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import panel from '../src/panel.tsx';

const Page = panel.pages.find((page) => page.path === 'gallery')?.component ?? (() => null);

describe('gallery', () => {
  it('shows every component family', () => {
    renderPluginUi(<Page />);
    for (const name of [
      'Buttons',
      'Status and tags',
      'Inputs',
      'Lists',
      'Disclosure',
      'Overlays',
      'Feedback',
      'Save surface',
      'Notifications',
      'Table and times',
    ]) {
      expect(screen.getByRole('heading', { name }), name).toBeTruthy();
    }
  });

  it('the save surface becomes dirty and saves', async () => {
    renderPluginUi(<Page />);
    const surface = screen.getByRole('region', { name: '!lurk' });
    expect(within(surface).queryByText('Unsaved changes')).toBeNull();
    await userEvent.type(within(surface).getByLabelText('Name'), 's');
    expect(within(surface).getByText('Unsaved changes')).toBeTruthy();
    await userEvent.click(within(surface).getByRole('button', { name: 'Save' }));
    expect(within(surface).queryByText('Unsaved changes')).toBeNull();
    expect(screen.getByRole('region', { name: '!lurks' })).toBeTruthy();
  });

  it('discarding restores the saved values', async () => {
    renderPluginUi(<Page />);
    const surface = screen.getByRole('region', { name: '!lurk' });
    await userEvent.type(within(surface).getByLabelText('Name'), 'x');
    await userEvent.click(within(surface).getByRole('button', { name: 'Discard' }));
    expect(within(surface).getByLabelText<HTMLInputElement>('Name').value).toBe('lurk');
    expect(within(surface).queryByText('Unsaved changes')).toBeNull();
  });

  it('switches scheme and density without saving', async () => {
    const requests: string[] = [];
    renderPluginUi(<Page />, {
      http: (method, path) => {
        // The value pieces' previews are reads, not saves.
        if (path !== '/api/flows/preview') requests.push(`${method} ${path}`);
        return {};
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(document.documentElement.dataset.scheme).toBe('light');
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }));
    expect(document.documentElement.dataset.density).toBe('compact');
    expect(requests).toEqual([]);
  });

  it('switches native controls too and restores the look on leaving', async () => {
    const root = document.documentElement;
    root.dataset.scheme = 'rose';
    root.dataset.density = 'comfortable';
    root.style.colorScheme = 'dark';
    const { unmount } = renderPluginUi(<Page />);
    await userEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(root.style.colorScheme).toBe('light');
    unmount();
    expect(root.dataset.scheme).toBe('rose');
    expect(root.dataset.density).toBe('comfortable');
    expect(root.style.colorScheme).toBe('dark');
  });
});
