import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LoadFailed } from '../src/components/LoadFailed.tsx';
import { Notification } from '../src/components/Notification.tsx';

describe('Notification', () => {
  it('Notification shows its tone icon, title and text', () => {
    render(
      <Notification
        tone="danger"
        title="Reply too long."
        action={<button type="button">Fix</button>}
      >
        Twitch allows 500 characters.
      </Notification>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.querySelector('.lucide-circle-alert')).not.toBeNull();
    expect(alert.textContent).toContain('Reply too long.');
    expect(alert.textContent).toContain('Twitch allows 500 characters.');
    expect(screen.getByRole('button', { name: 'Fix' })).toBeTruthy();
  });

  it('info and warning are status messages', () => {
    render(
      <>
        <Notification tone="info">Applies on the next stream.</Notification>
        <Notification tone="warning">Twitch is not connected.</Notification>
      </>,
    );
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(2);
    expect(statuses[0]?.querySelector('.lucide-info')).not.toBeNull();
    expect(statuses[1]?.querySelector('.lucide-triangle-alert')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('LoadFailed names what failed and retries', async () => {
    const onRetry = vi.fn();
    render(<LoadFailed what="commands" onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load commands.");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('LoadFailed without a retry has no button', () => {
    render(<LoadFailed what="balances" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
