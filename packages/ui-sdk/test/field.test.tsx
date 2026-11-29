import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Field, Input } from '../src/index.ts';

describe('Field reset', () => {
  it('field shows Changed and a reset button when changed', async () => {
    const onReset = vi.fn();
    render(
      <Field label="Name" info="The command's name." reset={{ changed: true, onReset }}>
        <Input defaultValue="pts" />
      </Field>,
    );
    expect(screen.getByText('Changed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  });

  it('field shows only Changed without onReset', () => {
    render(
      <Field label="Name" reset={{ changed: true }}>
        <Input defaultValue="pts" />
      </Field>,
    );
    expect(screen.getByText('Changed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to default' })).toBeNull();
  });

  it('field shows neither Changed nor a reset when unchanged', () => {
    render(
      <Field label="Name" reset={{ changed: false, onReset: vi.fn() }}>
        <Input defaultValue="points" />
      </Field>,
    );
    expect(screen.queryByText('Changed')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset to default' })).toBeNull();
  });
});
