/**
 * A style's looks as tabs: name, font, size, colors, backdrop, radius, image and CSS per look, and
 * the default look. Empty fields follow the theme (size: the Size choice). Read-only for presets.
 */
import { useState } from 'react';
import { Button, Field, Input, Select, Textarea } from '@petalbot/ui-sdk';
import { Look, type Style } from '../contract.ts';
import styles from '../panel.module.css';

const NEW_LOOK = Look.parse({ name: 'Normal' });

export function LookEditor({
  style,
  readOnly,
  error,
  onChange,
}: {
  readonly style: Style;
  readonly readOnly: boolean;
  /** Shown under the look name, e.g. duplicate names. */
  readonly error?: string | undefined;
  readonly onChange: (next: Style) => void;
}) {
  const [selected, setSelected] = useState(0);
  const { looks, defaultLook } = style;
  const index = selected < looks.length ? selected : 0;
  const look = looks[index] ?? looks[0] ?? NEW_LOOK;

  const change = (patch: Partial<Look>) => {
    // Renaming the default look keeps it the default.
    const renamed = patch.name !== undefined && look.name === defaultLook;
    onChange({
      looks: looks.map((item, position) => (position === index ? { ...item, ...patch } : item)),
      defaultLook: renamed ? (patch.name ?? defaultLook) : defaultLook,
    });
  };

  return (
    <div className={styles.form}>
      <div className={styles.tabs}>
        {looks.map((item, position) => (
          <Button
            key={position}
            size="sm"
            variant={position === index ? 'primary' : 'ghost'}
            aria-pressed={position === index}
            onClick={() => {
              setSelected(position);
            }}
          >
            {item.name === '' ? `Look ${String(position + 1)}` : item.name}
          </Button>
        ))}
        {!readOnly && looks.length < 10 ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onChange({
                ...style,
                looks: [...looks, { ...NEW_LOOK, name: `Look ${String(looks.length + 1)}` }],
              });
              setSelected(looks.length);
            }}
          >
            + Add look
          </Button>
        ) : null}
      </div>
      <div className={styles.look}>
        <Field label="Look name" {...(error === undefined ? {} : { error })}>
          <Input
            disabled={readOnly}
            value={look.name}
            maxLength={30}
            onChange={(event) => {
              change({ name: event.target.value });
            }}
          />
        </Field>
        <div className={styles.pair}>
          <Field label="Font" help="A font installed where OBS runs.">
            <Input
              disabled={readOnly}
              value={look.font}
              placeholder="Theme"
              onChange={(event) => {
                change({ font: event.target.value });
              }}
            />
          </Field>
          <NumberField
            key={`size-${String(index)}-${String(looks.length)}`}
            label="Size (px)"
            placeholder="From Size"
            value={look.size}
            min={8}
            max={400}
            disabled={readOnly}
            onChange={(size) => {
              change({ size });
            }}
          />
          <Field label="Color">
            <Input
              disabled={readOnly}
              value={look.color}
              placeholder="Theme"
              onChange={(event) => {
                change({ color: event.target.value });
              }}
            />
          </Field>
          <Field label="Backdrop" help="A CSS color, e.g. transparent.">
            <Input
              disabled={readOnly}
              value={look.backdrop}
              placeholder="Theme"
              onChange={(event) => {
                change({ backdrop: event.target.value });
              }}
            />
          </Field>
          <NumberField
            key={`radius-${String(index)}-${String(looks.length)}`}
            label="Corner radius (px)"
            placeholder="Theme"
            value={look.radius}
            min={0}
            max={200}
            disabled={readOnly}
            onChange={(radius) => {
              change({ radius });
            }}
          />
          <Field label="Backdrop image URL">
            <Input
              disabled={readOnly}
              value={look.image}
              onChange={(event) => {
                change({ image: event.target.value });
              }}
            />
          </Field>
        </div>
        <Field
          label="CSS"
          help="Style it with .pb-label, .pb-value, data-state, data-look, data-changed, data-size, --value and --var-<name>."
        >
          <Textarea
            className={styles.css}
            disabled={readOnly}
            value={look.css}
            onChange={(event) => {
              change({ css: event.target.value });
            }}
          />
        </Field>
        {readOnly ? null : (
          <div className={styles.actions}>
            <Button
              size="sm"
              variant="danger"
              disabled={looks.length === 1}
              onClick={() => {
                onChange({
                  ...style,
                  looks: looks.filter((_, position) => position !== index),
                });
                setSelected(0);
              }}
            >
              Remove look
            </Button>
          </div>
        )}
      </div>
      <Field label="Default look">
        <Select
          options={looks.map((item) => ({ value: item.name, label: item.name }))}
          value={defaultLook}
          disabled={readOnly}
          onChange={(event) => {
            onChange({ ...style, defaultLook: event.target.value });
          }}
        />
      </Field>
    </div>
  );
}

/**
 * A whole number field that may be empty: empty means "follow the theme" (null). Only valid
 * numbers and empty reach `onChange`.
 */
function NumberField({
  label,
  placeholder,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly value: number | null;
  readonly min: number;
  readonly max: number;
  readonly onChange: (value: number | null) => void;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  return (
    <Field label={label}>
      <Input
        type="number"
        disabled={disabled}
        min={min}
        max={max}
        value={text}
        placeholder={placeholder}
        onChange={(event) => {
          const typed = event.target.value;
          setText(typed);
          const parsed = Number(typed);
          if (typed.trim() === '') onChange(null);
          else if (Number.isInteger(parsed)) onChange(Math.min(max, Math.max(min, parsed)));
        }}
        onBlur={() => {
          setText(value === null ? '' : String(value));
        }}
      />
    </Field>
  );
}
