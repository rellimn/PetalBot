import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Toggletip } from '../src/components/Toggletip.tsx';

describe('Toggletip', () => {
  it('opens on click and closes on Escape', async () => {
    render(<Toggletip label="About Cooldown">Viewers wait this long between uses.</Toggletip>);
    expect(screen.queryByText('Viewers wait this long between uses.')).toBeNull();
    const button = screen.getByRole('button', { name: 'About Cooldown' });
    await userEvent.click(button);
    expect(await screen.findByText('Viewers wait this long between uses.')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByText('Viewers wait this long between uses.')).toBeNull();
    });
    expect(document.activeElement).toBe(button);
  });
});
