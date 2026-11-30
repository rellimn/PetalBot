import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, renderHook, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SortHeader } from '../src/components/SortHeader.tsx';
import { Table } from '../src/components/Table.tsx';
import { sortRows, useSort, type SortState } from '../src/sort.ts';

describe('sortRows', () => {
  it('sorts text naturally and case-insensitively', () => {
    const rows = ['Viewer10', 'viewer2', 'Alice', 'bob'];
    expect(sortRows(rows, (row) => row, 'asc')).toEqual(['Alice', 'bob', 'viewer2', 'Viewer10']);
    expect(sortRows(rows, (row) => row, 'desc')).toEqual(['Viewer10', 'viewer2', 'bob', 'Alice']);
  });

  it('sorts numbers numerically', () => {
    expect(sortRows([10, 2, 33, 1], (row) => row, 'asc')).toEqual([1, 2, 10, 33]);
    expect(sortRows([10, 2, 33, 1], (row) => row, 'desc')).toEqual([33, 10, 2, 1]);
  });

  it('puts missing values last in both directions', () => {
    const rows = [{ v: 2 }, { v: null }, { v: 10 }, { v: undefined }];
    expect(sortRows(rows, (row) => row.v, 'asc').map((row) => row.v)).toEqual([
      2,
      10,
      null,
      undefined,
    ]);
    expect(sortRows(rows, (row) => row.v, 'desc').map((row) => row.v)).toEqual([
      10,
      2,
      null,
      undefined,
    ]);
  });

  it('orders mixed kinds: numbers, then yes/no, then text', () => {
    const rows = ['b', 5, true, 'A', 40, false, null];
    expect(sortRows(rows, (row) => row, 'asc')).toEqual([5, 40, false, true, 'A', 'b', null]);
  });

  it('keeps ties in their order and does not change the input', () => {
    const rows = [
      { id: 'a', v: 1 },
      { id: 'b', v: 1 },
      { id: 'c', v: 0 },
    ];
    expect(sortRows(rows, (row) => row.v, 'asc').map((row) => row.id)).toEqual(['c', 'a', 'b']);
    expect(sortRows(rows, (row) => row.v, 'desc').map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(rows.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('useSort', () => {
  it('a new key takes its first direction, the same key reverses', () => {
    const { result } = renderHook(() =>
      useSort<'name' | 'amount'>({ key: 'amount', dir: 'desc' }, { name: 'asc', amount: 'desc' }),
    );
    expect(result.current.sort).toEqual({ key: 'amount', dir: 'desc' });
    act(() => {
      result.current.toggle('amount');
    });
    expect(result.current.sort).toEqual({ key: 'amount', dir: 'asc' });
    act(() => {
      result.current.toggle('name');
    });
    expect(result.current.sort).toEqual({ key: 'name', dir: 'asc' });
    act(() => {
      result.current.toggle('name');
    });
    expect(result.current.sort).toEqual({ key: 'name', dir: 'desc' });
    act(() => {
      result.current.toggle('amount');
    });
    expect(result.current.sort).toEqual({ key: 'amount', dir: 'desc' });
  });

  it('goes back to the initial sort when its scope changes', () => {
    const { result, rerender } = renderHook(
      ({ scope }: { scope: string }) =>
        useSort<'name' | 'amount'>(
          { key: 'name', dir: 'asc' },
          { name: 'asc', amount: 'desc' },
          scope,
        ),
      { initialProps: { scope: 'hugs' } },
    );
    act(() => {
      result.current.toggle('amount');
    });
    expect(result.current.sort).toEqual({ key: 'amount', dir: 'desc' });
    rerender({ scope: 'hugs' });
    expect(result.current.sort).toEqual({ key: 'amount', dir: 'desc' });
    rerender({ scope: 'titles' });
    expect(result.current.sort).toEqual({ key: 'name', dir: 'asc' });
  });
});

function header(sort: SortState<'name' | 'uses'>, onSort = vi.fn()) {
  render(
    <Table label="Commands">
      <thead>
        <tr>
          <SortHeader label="Name" sortKey="name" sort={sort} onSort={onSort} />
          <SortHeader label="Uses" sortKey="uses" sort={sort} onSort={onSort} numeric />
        </tr>
      </thead>
      <tbody />
    </Table>,
  );
  return onSort;
}

describe('SortHeader', () => {
  it('sets aria-sort on the active column only', () => {
    header({ key: 'name', dir: 'asc' });
    const name = screen.getByRole('columnheader', { name: 'Name' });
    const uses = screen.getByRole('columnheader', { name: 'Uses' });
    expect(name.getAttribute('aria-sort')).toBe('ascending');
    expect(uses.getAttribute('aria-sort')).toBe('none');
  });

  it('says descending for a descending sort', () => {
    header({ key: 'uses', dir: 'desc' });
    expect(screen.getByRole('columnheader', { name: 'Uses' }).getAttribute('aria-sort')).toBe(
      'descending',
    );
  });

  it('the button is named by the label and sorts on Enter and click', async () => {
    const onSort = header({ key: 'name', dir: 'asc' });
    const button = screen.getByRole('button', { name: 'Uses' });
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(onSort).toHaveBeenLastCalledWith('uses');
    await userEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(onSort).toHaveBeenLastCalledWith('name');
  });

  it('numeric headers are marked data-numeric', () => {
    header({ key: 'name', dir: 'asc' });
    expect(screen.getByRole('columnheader', { name: 'Uses' }).hasAttribute('data-numeric')).toBe(
      true,
    );
    expect(screen.getByRole('columnheader', { name: 'Name' }).hasAttribute('data-numeric')).toBe(
      false,
    );
  });
});

describe('Table gutter', () => {
  it('styles data-gutter cells as a muted, narrow, right-aligned column', () => {
    const css = readFileSync(
      join(import.meta.dirname, '../src/components/Table.module.css'),
      'utf8',
    );
    const start = css.indexOf('[data-gutter]');
    expect(start).toBeGreaterThan(-1);
    const rule = css.slice(start, css.indexOf('}', start));
    expect(rule).toContain('color: var(--pb-text-muted)');
    expect(rule).toContain('tabular-nums');
    expect(rule).toContain('text-align: right');
    expect(rule).toContain('width: 1%');
  });
});
