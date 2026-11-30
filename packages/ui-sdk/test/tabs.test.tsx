import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Tabs } from '../src/components/Tabs.tsx';

type Scope = 'global' | 'viewer';

function Scoped({ onChange }: { readonly onChange?: (value: Scope) => void }) {
  const [value, setValue] = useState<Scope>('global');
  return (
    <Tabs
      label="Scope"
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      tabs={[
        { value: 'global', label: 'Global', content: <p>Global values</p> },
        { value: 'viewer', label: 'Per viewer', content: <p>Viewer values</p> },
      ]}
    />
  );
}

describe('Tabs', () => {
  it('renders a tablist with labelled tabs and the active panel', () => {
    render(<Scoped />);
    expect(screen.getByRole('tablist', { name: 'Scope' })).toBeTruthy();
    const global = screen.getByRole('tab', { name: 'Global' });
    expect(global.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Per viewer' }).getAttribute('aria-selected')).toBe(
      'false',
    );
    const panels = screen.getAllByRole('tabpanel');
    expect(panels).toHaveLength(1);
    expect(screen.getByRole('tabpanel', { name: 'Global' }).textContent).toBe('Global values');
  });

  it('ArrowRight moves to and selects the next tab', async () => {
    const onChange = vi.fn();
    render(<Scoped onChange={onChange} />);
    screen.getByRole('tab', { name: 'Global' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenCalledWith('viewer');
    const viewer = screen.getByRole('tab', { name: 'Per viewer' });
    expect(document.activeElement).toBe(viewer);
    expect(viewer.getAttribute('aria-selected')).toBe('true');
  });

  it('only the active panel is mounted', async () => {
    render(<Scoped />);
    expect(screen.queryByText('Viewer values')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Per viewer' }));
    expect(screen.getByText('Viewer values')).toBeTruthy();
    expect(screen.queryByText('Global values')).toBeNull();
  });
});
