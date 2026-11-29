import { render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { PageActions } from '../src/components/PageActions.tsx';
import { PageActionsSlot } from '../src/host.ts';

function Host() {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <header>
        <h1>Quotes</h1>
        <div ref={setSlot} data-testid="slot" />
      </header>
      <PageActionsSlot element={slot}>
        <p>page body</p>
        <PageActions>
          <button type="button">New quote</button>
        </PageActions>
      </PageActionsSlot>
    </>
  );
}

describe('PageActions', () => {
  it('renders into the host slot', () => {
    render(<Host />);
    const button = screen.getByRole('button', { name: 'New quote' });
    expect(button.parentElement).toBe(screen.getByTestId('slot'));
    expect(screen.getByText('page body')).toBeTruthy();
  });

  it('renders nothing without a host', () => {
    render(
      <PageActions>
        <button type="button">New quote</button>
      </PageActions>,
    );
    expect(screen.queryByRole('button', { name: 'New quote' })).toBeNull();
  });
});
