import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Time } from '../src/components/Time.tsx';

describe('Time with bad data', () => {
  it('shows a dash instead of crashing for an invalid timestamp', () => {
    render(<Time at={Number.NaN} />);
    expect(screen.getByText('-')).toBeTruthy();
  });
});
