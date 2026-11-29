// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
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
    ]) {
      expect(screen.getByRole('heading', { name }), name).toBeTruthy();
    }
  });

  it('switches scheme and density without saving', async () => {
    const requests: string[] = [];
    renderPluginUi(<Page />, {
      http: (method, path) => {
        requests.push(`${method} ${path}`);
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
