/**
 * The editor's live preview: the draft drawn exactly like the overlay draws it, on a stage that
 * carries the chosen stream theme's tokens. The values below it are the slots' samples (editing
 * one changes the draft's sample); the mode is what the conditions pick, or one forced mode.
 */
import { useState } from 'react';
import { Field, Input, Select, sameValue } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import {
  ComponentFrame,
  activeMode,
  valueOfText,
  type ComponentBody,
  type SlotValues,
} from '../component/index.ts';
import styles from '../panel.module.css';

const AUTOMATIC = '';
const BACKGROUNDS = [
  { value: 'checker', label: 'Checkerboard' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

/** The samples as the overlay would get them as fixed text. */
function sampleValues(draft: ComponentBody): SlotValues {
  const values: Record<string, string | number> = {};
  for (const slot of draft.slots) values[slot.name] = valueOfText(slot, slot.sample);
  return values;
}

export function ComponentPreview({
  draft,
  onSample,
}: {
  readonly draft: ComponentBody;
  readonly onSample: (slotId: string, sample: string) => void;
}) {
  const [forced, setForced] = useState(AUTOMATIC);
  const [theme, setTheme] = useState('');
  const [background, setBackground] = useState('checker');
  const themes = api.core.themeOptions.useQuery();
  const tokens = api.core.themeTokens.useQuery(theme === '' ? {} : { theme });
  const values = sampleValues(draft);
  // The slots without their samples: typing a sample updates the values in place instead of
  // rebuilding the component (which would restart its transitions).
  const shape = draft.slots.map((slot) => ({ ...slot, sample: '' }));
  const [frameSlots, setFrameSlots] = useState(shape);
  if (!sameValue(frameSlots, shape)) setFrameSlots(shape);
  const mode = draft.modes.some((item) => item.name === forced)
    ? forced
    : activeMode(draft, values, null);
  const stage: Record<string, string> = {};
  for (const [name, value] of Object.entries(tokens.data ?? {})) stage[`--theme-${name}`] = value;

  return (
    <div className={styles.preview}>
      <div
        className={styles.stage}
        data-background={background}
        data-testid="preview-stage"
        style={stage}
      >
        <ComponentFrame
          markup={draft.markup}
          css={draft.css}
          slots={frameSlots}
          values={values}
          state={{ mode, state: 'shown', changed: [] }}
        />
      </div>
      <div className={styles.pair}>
        <Field label="Mode">
          <Select
            options={[
              { value: AUTOMATIC, label: 'Automatic' },
              ...draft.modes.map((item) => ({ value: item.name, label: item.name })),
            ]}
            value={forced}
            onChange={(event) => {
              setForced(event.target.value);
            }}
          />
        </Field>
        <Field label="Theme">
          <Select
            options={[{ value: '', label: 'Active theme' }, ...(themes.data ?? [])]}
            value={theme}
            onChange={(event) => {
              setTheme(event.target.value);
            }}
          />
        </Field>
        <Field label="Background">
          <Select
            options={BACKGROUNDS}
            value={background}
            onChange={(event) => {
              setBackground(event.target.value);
            }}
          />
        </Field>
      </div>
      {draft.slots.length === 0 ? null : (
        <div className={styles.pair}>
          {draft.slots.map((slot) => (
            <Field key={slot.id} label={`Sample for ${slot.name}`}>
              <Input
                value={slot.sample}
                maxLength={200}
                onChange={(event) => {
                  onSample(slot.id, event.target.value);
                }}
              />
            </Field>
          ))}
        </div>
      )}
    </div>
  );
}
