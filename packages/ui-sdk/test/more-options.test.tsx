import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MoreOptions } from '../src/index.ts';

const fold = (summary: string) => screen.getByText(summary).closest('details');

describe('MoreOptions', () => {
  it('starts closed with "More options" and its children inside', () => {
    render(
      <MoreOptions>
        <p>Hidden detail</p>
      </MoreOptions>,
    );
    const details = fold('More options');
    expect(details?.open).toBe(false);
    expect(details?.contains(screen.getByText('Hidden detail'))).toBe(true);
  });

  it('takes another label and can start open', () => {
    render(
      <MoreOptions label="Fewer" defaultOpen>
        <p>Shown</p>
      </MoreOptions>,
    );
    expect(fold('Fewer')?.open).toBe(true);
  });

  it('opens on a click on its summary', async () => {
    render(
      <MoreOptions>
        <p>Detail</p>
      </MoreOptions>,
    );
    await userEvent.click(screen.getByText('More options'));
    expect(fold('More options')?.open).toBe(true);
  });
});
