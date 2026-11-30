import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { FilterInput } from '../src/index.ts';

function Harness() {
  const [value, setValue] = useState('');
  return (
    <>
      <FilterInput label="Filter flows" value={value} onChange={setValue} />
      <output>{value}</output>
    </>
  );
}

describe('FilterInput', () => {
  it('filters as typed and clears with the button and with Escape', async () => {
    render(<Harness />);
    const box = screen.getByRole('textbox', { name: 'Filter flows' });
    expect(box.getAttribute('placeholder')).toBe('Filter flows');
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull();
    await userEvent.type(box, 'raid');
    expect(screen.getByRole('status').textContent).toBe('raid');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(screen.getByRole('status').textContent).toBe('');
    await userEvent.type(box, 'x{Escape}');
    expect(screen.getByRole('status').textContent).toBe('');
  });
});
