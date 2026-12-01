// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import { useState, type ComponentType } from 'react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderPluginUi } from '@petalbot/testing/ui';
import type { RuntimeOverlayConfigureProps } from '@petalbot/ui-sdk';
import { BUILTINS } from '../src/builtins.ts';
import { DisplayConfig } from '../src/contract.ts';
import panel from '../src/panel.tsx';
import { subGoal } from './component/fixtures.ts';

const Configure: ComponentType<RuntimeOverlayConfigureProps> =
  panel.overlays?.find((overlay) => overlay.name === 'display')?.configure ?? (() => null);

const variables = [
  { id: 'v1', name: 'subsToday', type: 'number', scope: 'global', modsMayUse: true },
  { id: 'v2', name: 'subGoal', type: 'number', scope: 'global', modsMayUse: true },
  { id: 'v3', name: 'hugs', type: 'number', scope: 'viewer', modsMayUse: true },
];

const components = (goal = subGoal) => [
  ...BUILTINS.map((builtin) => ({
    ...builtin.component,
    ref: builtin.ref,
    builtin: true,
    usedBy: [],
  })),
  { ...goal, name: 'Sub goal', ref: 'component:sg', builtin: false, usedBy: [] },
];

/** The overlay manager's side: holds the draft and checks it against the schema. */
function Host({
  initial,
  onDraft,
}: {
  readonly initial: unknown;
  readonly onDraft: (value: unknown) => void;
}) {
  const [value, setValue] = useState<Readonly<Record<string, unknown>> | undefined>(() => {
    const parsed = DisplayConfig.safeParse(initial);
    return parsed.success ? parsed.data : undefined;
  });
  const issues = value === undefined ? [] : (DisplayConfig.safeParse(value).error?.issues ?? []);
  return (
    <Configure
      value={value}
      onChange={(next) => {
        setValue(next);
        onDraft(next);
      }}
      issues={issues}
      disabled={false}
      instanceId="o1"
    />
  );
}

async function open(
  overrides: Record<string, unknown> | null = {},
  list = components(),
  vars: readonly Record<string, unknown>[] = variables,
) {
  const drafts: unknown[] = [];
  const initial = overrides === null ? { look: 'old' } : { variable: 'v1', ...overrides };
  const ui = renderPluginUi(
    <Host
      initial={initial}
      onDraft={(value) => {
        drafts.push(value);
      }}
    />,
  );
  await waitFor(() => {
    expect(ui.server.calls('core.variables')).toHaveLength(1);
    expect(ui.server.calls('variables.components')).toHaveLength(1);
  });
  act(() => {
    ui.server.answer('core.variables', vars);
    ui.server.answer('variables.components', list);
  });
  await screen.findByLabelText('Variable');
  return { drafts };
}

const saved = (drafts: readonly unknown[]) => drafts.at(-1) as Record<string, unknown>;

const optionsOf = (label: string) =>
  [...screen.getByLabelText<HTMLSelectElement>(label).options].map((option) => option.text);

describe('display configure form', () => {
  it('edits component, bindings and starts shown', async () => {
    const { drafts } = await open();
    expect(optionsOf('Component')).toEqual(['Counter', 'Sub goal']);
    await userEvent.selectOptions(screen.getByLabelText('Component'), 'component:sg');
    await userEvent.selectOptions(screen.getByLabelText('goal'), 'variable');
    await userEvent.selectOptions(screen.getByLabelText('Variable for goal'), 'v2');
    await userEvent.selectOptions(screen.getByLabelText('hint'), 'fixed');
    await userEvent.click(screen.getByLabelText('Text for hint'));
    await userEvent.paste('Daily subs (eating a chili)');
    await userEvent.click(screen.getByLabelText('Starts shown'));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(saved(drafts)).toEqual({
      variable: 'v1',
      component: 'component:sg',
      bindings: {
        g: { kind: 'variable', variable: 'v2' },
        h: { kind: 'fixed', value: 'Daily subs (eating a chili)' },
      },
      startsShown: true,
    });
  });

  it('offers Variable name only for text slots', async () => {
    await open({ component: 'component:sg' });
    expect(optionsOf('hint')).toEqual(["Overlay's variable", 'Variable', 'Variable name', 'Fixed']);
    expect(optionsOf('goal')).toEqual(["Overlay's variable", 'Variable', 'Fixed']);
    expect(optionsOf('Variable')).toEqual(['subsToday', 'subGoal']);
  });

  it('keeps bindings across a slot rename', async () => {
    const renamed = {
      ...subGoal,
      slots: subGoal.slots.map((slot) => (slot.id === 'g' ? { ...slot, name: 'target' } : slot)),
    };
    const { drafts } = await open(
      { component: 'component:sg', bindings: { g: { kind: 'variable', variable: 'v2' } } },
      components(renamed),
    );
    expect(screen.getByLabelText<HTMLSelectElement>('target').value).toBe('variable');
    expect(screen.getByLabelText<HTMLSelectElement>('Variable for target').value).toBe('v2');
    await userEvent.selectOptions(screen.getByLabelText('hint'), 'fixed');
    expect(saved(drafts).bindings).toEqual({
      g: { kind: 'variable', variable: 'v2' },
      h: { kind: 'fixed', value: '' },
    });
  });

  it('a component that no longer exists says so', async () => {
    await open({ component: 'component:gone' });
    expect(optionsOf('Component')).toContain('Unknown component');
    expect(screen.getByText('This component no longer exists. Pick another one.')).toBeTruthy();
  });

  it('with value undefined the form asks to pick a variable and emits a whole value on pick', async () => {
    const { drafts } = await open(null);
    expect(screen.getByLabelText<HTMLSelectElement>('Variable').value).toBe('');
    expect(optionsOf('Variable')).toEqual(['Pick a variable', 'subsToday', 'subGoal']);
    expect(screen.queryByLabelText('Component')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Variable'), 'v2');
    expect(saved(drafts)).toEqual({
      variable: 'v2',
      component: 'builtin:counter',
      bindings: {},
      startsShown: false,
    });
    expect(screen.getByLabelText<HTMLSelectElement>('Component').value).toBe('builtin:counter');
  });

  it('21 different variables show the stream cap warning and Save stays possible', async () => {
    const many = Array.from({ length: 21 }, (_, index) => ({
      id: `m${String(index)}`,
      name: `var${String(index)}`,
      type: 'number',
      scope: 'global',
      modsMayUse: true,
    }));
    const slots = Array.from({ length: 20 }, (_, index) => ({
      id: `s${String(index)}`,
      name: `slot${String(index)}`,
      type: 'number',
    }));
    const wide = { ...subGoal, markup: '<b>x</b>', slots };
    const bindings = Object.fromEntries(
      slots.map((slot, index) => [
        slot.id,
        { kind: 'variable', variable: `m${String(index + 1)}` },
      ]),
    );
    await open(
      { variable: 'm0', component: 'component:sg', bindings },
      components(wide as typeof subGoal),
      many,
    );
    expect(screen.getByText('Only the first 20 different variables show on stream.')).toBeTruthy();
  });

  it('shows issues by their fields', async () => {
    const ui = renderPluginUi(
      <Configure
        value={{ variable: 'v1' }}
        onChange={() => undefined}
        issues={[
          { code: 'custom', path: ['variable'], message: 'Pick another variable', input: 'v1' },
          { code: 'custom', path: ['bindings'], message: 'Too many bindings', input: {} },
        ]}
        disabled={false}
        instanceId="o1"
      />,
    );
    await waitFor(() => {
      expect(ui.server.calls('variables.components')).toHaveLength(1);
    });
    act(() => {
      ui.server.answer('core.variables', variables);
      ui.server.answer('variables.components', components());
    });
    expect(await screen.findByText('Pick another variable')).toBeTruthy();
    expect(screen.getByLabelText('Variable').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Too many bindings')).toBeTruthy();
  });

  it('shows LoadFailed with retry when its lists fail', async () => {
    const ui = renderPluginUi(<Host initial={{ variable: 'v1' }} onDraft={() => undefined} />);
    await waitFor(() => {
      expect(ui.server.calls('variables.components')).toHaveLength(1);
    });
    act(() => {
      ui.server.answer('core.variables', variables);
      ui.server.fail('variables.components', 'internal', 'boom');
    });
    expect(await screen.findByText("Couldn't load the variables and components.")).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(ui.server.calls('variables.components')).toHaveLength(2);
    });
  });
});
