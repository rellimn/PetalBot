/**
 * A plugin command's reply texts, one line each: a click opens one of them to edit. Edits and
 * resets go into the command's draft and are saved with its Save button.
 */
import { useEffect, useRef } from 'react';
import type { FlowType } from '@petalbot/flows';
import type { ValueGroup } from '@petalbot/ui-sdk';
import {
  Button,
  Field,
  ResetToDefault,
  Status,
  TemplateField,
  unknownValues,
} from '@petalbot/ui-sdk';
import type { ReplyText } from '../model.ts';
import styles from '../panel.module.css';

export interface ReplyEditing {
  readonly groups: ValueGroup[];
  readonly samples: Record<string, unknown>;
  readonly types: Record<string, FlowType>;
}

export function ReplyTexts({
  replies,
  valueOf,
  onChange,
  editing,
  listPreview,
  canEdit,
  opened,
  onOpen,
}: {
  readonly replies: readonly (readonly [string, ReplyText])[];
  /** The text as in the draft. */
  readonly valueOf: (key: string) => string;
  readonly onChange: (key: string, text: string) => void;
  /** The values a text may use and the preview's samples. */
  readonly editing: (key: string, reply: ReplyText) => ReplyEditing;
  /** For item texts: the list as the other replies get it, e.g. "1. Robin, 2. Kim". */
  readonly listPreview: (key: string, reply: ReplyText) => string | undefined;
  readonly canEdit: boolean;
  /** The open text, shared by the lists of one command so only one is open. */
  readonly opened: string | undefined;
  readonly onOpen: (key: string | undefined) => void;
}) {
  const root = useRef<HTMLUListElement>(null);
  // The line that gets the focus after the next render (its editor just closed).
  const focusAfter = useRef<string | undefined>(undefined);
  useEffect(() => {
    const line = focusAfter.current;
    if (line === undefined) return;
    focusAfter.current = undefined;
    root.current?.querySelector<HTMLElement>(`[data-line="${line}"]`)?.focus();
  });
  if (replies.length === 0) return null;
  const close = () => {
    focusAfter.current = opened;
    onOpen(undefined);
  };

  return (
    <ul className={styles.messages} ref={root}>
      {replies.map(([key, reply]) => {
        const value = valueOf(key);
        const edit = editing(key, reply);
        const broken = unknownValues(value, edit.groups).length > 0;
        const line = (
          <>
            <span className={styles.messageLabel}>{reply.label}</span>
            <code className={styles.messageText} title={value}>
              {value}
            </code>
            <span className={styles.messageBadges}>
              {broken ? <Status tone="warning">Unknown value</Status> : null}
            </span>
          </>
        );
        const changed = value !== reply.template;
        if (opened !== key || !canEdit) {
          return (
            <li key={key} className={styles.messageLine}>
              {canEdit ? (
                <button
                  type="button"
                  className={styles.messageRow}
                  data-line={key}
                  aria-expanded={false}
                  onClick={() => {
                    onOpen(key);
                  }}
                >
                  {line}
                </button>
              ) : (
                <div className={styles.messageRow}>{line}</div>
              )}
              <span className={styles.messageMarks}>
                <ResetToDefault
                  changed={changed}
                  {...(canEdit
                    ? {
                        onReset: () => {
                          // The button goes away: keep the focus on the line.
                          focusAfter.current = key;
                          onChange(key, reply.template);
                        },
                      }
                    : {})}
                />
              </span>
            </li>
          );
        }
        const list = listPreview(key, reply);
        return (
          <li key={key} className={styles.messageOpen}>
            <ReplyEditor
              label={reply.label}
              value={value}
              defaultText={reply.template}
              edit={edit}
              list={list}
              onChange={(text) => {
                onChange(key, text);
              }}
              onClose={close}
            />
          </li>
        );
      })}
    </ul>
  );
}

function ReplyEditor({
  label,
  value,
  defaultText,
  edit,
  list,
  onChange,
  onClose,
}: {
  readonly label: string;
  readonly value: string;
  readonly defaultText: string;
  readonly edit: ReplyEditing;
  readonly list: string | undefined;
  readonly onChange: (text: string) => void;
  readonly onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const text = box.current?.querySelector('textarea');
    text?.focus();
    // Typing continues the text instead of starting before it.
    text?.setSelectionRange(text.value.length, text.value.length);
  }, []);
  return (
    <div
      ref={box}
      className={styles.form}
      onKeyDown={(event) => {
        // Escape inside a portaled popover (the value picker) closes that popover, not this.
        if (event.key === 'Escape' && box.current?.contains(event.target as Node) === true) {
          onClose();
        }
      }}
    >
      <Field
        label={label}
        reset={{
          changed: value !== defaultText,
          onReset: () => {
            onChange(defaultText);
          },
        }}
      >
        <TemplateField
          value={value}
          onChange={onChange}
          groups={edit.groups}
          samples={edit.samples}
          types={edit.types}
          rows={1}
          strict
        />
      </Field>
      {list === undefined ? null : <p className={styles.muted}>In the list: {list}</p>}
      <p className={styles.muted}>Default: {defaultText}</p>
      <div className={styles.inline}>
        <Button size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}
