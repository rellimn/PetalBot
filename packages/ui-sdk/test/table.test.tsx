import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
    expect(region.getAttribute('tabindex')).toBe('0');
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
