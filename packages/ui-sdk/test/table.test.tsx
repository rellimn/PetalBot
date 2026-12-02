import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Table } from '../src/components/Table.tsx';
import { Time } from '../src/components/Time.tsx';
import { formatExact } from '../src/time.ts';

describe('Table', () => {
  it('table scrolls inside its own region', () => {
    render(
      <Table label="Plugins">
        <thead>
          <tr>
            <th>Name</th>
            <th data-numeric>Uses</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Chat</td>
            <td data-numeric>12</td>
          </tr>
        </tbody>
      </Table>,
    );
    const region = screen.getByRole('region', { name: 'Plugins' });
    expect(within(region).getByRole('table')).toBeTruthy();
    expect(within(region).getByRole('cell', { name: '12' }).hasAttribute('data-numeric')).toBe(
      true,
    );
  });

  it('table marks numeric and action cells in its styles', () => {
    const css = readFileSync(
      join(import.meta.dirname, '../src/components/Table.module.css'),
      'utf8',
    );
    const numeric = css.slice(
      css.indexOf('[data-numeric]'),
      css.indexOf('}', css.indexOf('[data-numeric]')),
    );
    expect(numeric).toContain('text-align: right');
    expect(numeric).toContain('tabular-nums');
    const actions = css.slice(
      css.indexOf('[data-actions]'),
      css.indexOf('}', css.indexOf('[data-actions]')),
    );
    expect(actions).toContain('width: 1%');
    expect(actions).toContain('white-space: nowrap');
  });
});

const observers: (() => void)[] = [];
class FakeResizeObserver {
  constructor(callback: () => void) {
    observers.push(callback);
  }
  observe = vi.fn();
  disconnect = vi.fn();
}

function sized(scrollWidth: number, clientWidth: number): void {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scrollWidth);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(clientWidth);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
}

describe('Table tab stop', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    observers.length = 0;
  });

  const table = (
    <Table label="Plugins">
      <tbody>
        <tr>
          <td>Chat</td>
        </tr>
      </tbody>
    </Table>
  );

  it('has no tab stop when it fits', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    sized(300, 300);
    render(table);
    expect(screen.getByRole('region', { name: 'Plugins' }).hasAttribute('tabindex')).toBe(false);
  });

  it('gains a tab stop when it overflows and loses it when it fits again', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    sized(300, 300);
    render(table);
    const region = screen.getByRole('region', { name: 'Plugins' });
    sized(600, 300);
    act(() => {
      for (const notify of observers) notify();
    });
    expect(region.getAttribute('tabindex')).toBe('0');
    sized(300, 300);
    act(() => {
      for (const notify of observers) notify();
    });
    expect(region.hasAttribute('tabindex')).toBe(false);
  });
});

describe('Time', () => {
  it('Time renders <time> with dateTime and an exact title', () => {
    const at = new Date(2025, 10, 18, 21, 14).getTime();
    const { container } = render(<Time at={at} />);
    const time = container.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe(new Date(at).toISOString());
    expect(time?.getAttribute('title')).toBe(formatExact(at));
    expect(time?.textContent).toContain('2025');
    expect(time?.style.whiteSpace).toBe('nowrap');
  });

  it('Time in the diagnostic format uses tabular figures', () => {
    const { container } = render(<Time at={Date.now()} format="diagnostic" />);
    const time = container.querySelector('time');
    expect(time?.textContent).toMatch(/^\d\d:\d\d:\d\d\.\d{3}$/);
    expect(time?.style.fontVariantNumeric).toBe('tabular-nums');
  });
});
