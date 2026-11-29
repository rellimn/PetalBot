/**
 * What viewers are told when a word doesn't fit an argument, per argument type: one line per
 * message, opened one at a time to edit.
 */
import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { ValueGroup } from '@petalbot/ui-sdk';
import {
  Status,
  Tag,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Spinner,
  Switch,
  TemplateField,
  unknownValues,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import styles from '../panel.module.css';

type Group = NonNullable<ReturnType<typeof api.commands.problemTexts.useQuery>['data']>[number];
type Message = Group['problems'][string];

interface Opened {
  readonly type: string;
  readonly key: string;
}

/** What the preview shows for a value. */
const SAMPLES: Readonly<Record<string, string>> = {
  word: 'abc',
  argument: 'amount',
  subcommands: 'add|set',
  choices: 'on, off',
  login: 'testviewer',
  platform: 'Twitch',
  min: '1',
  max: '10',
  name: 'nope',
};

const changed = (message: Message) => message.current !== message.template;

/** The values a message may use, for the picker and the unknown-value check. */
const groupsOf = (message: Message): ValueGroup[] => [
  {
    label: 'Values',
    nodes: message.values.map((value) => ({
      expr: value,
      key: value,
      type: { kind: 'text' },
      optional: false,
      children: [],
    })),
  },
];

const broken = (message: Message, text: string) =>
  unknownValues(text, groupsOf(message)).length > 0;

/** Identifies a message's line, to put the focus back on it. */
const lineId = (at: Opened) => `${at.type}/${at.key}`;

/** The type's texts that differ from their defaults: what `setProblemTexts` stores. */
const overridesOf = (group: Group): Record<string, string> =>
  Object.fromEntries(
    Object.entries(group.problems).flatMap(([key, message]) =>
      changed(message) ? [[key, message.current]] : [],
    ),
  );

const matches = (group: Group, key: string, message: Message, filter: string) =>
  filter === '' ||
  [group.label, message.label, message.current, key].some((text) =>
    text.toLowerCase().includes(filter),
  );

export function ArgumentMessages({ canEdit }: { readonly canEdit: boolean }) {
  const query = api.commands.problemTexts.useQuery();
  const [filter, setFilter] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [opened, setOpened] = useState<Opened | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [switching, setSwitching] = useState<Opened | undefined>(undefined);
  // Resetting saves at once: it asks first.
  const [resetting, setResetting] = useState<Opened | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  // The line that gets the focus after the next render (its editor just closed).
  const focusAfter = useRef<string | undefined>(undefined);
  useEffect(() => {
    const line = focusAfter.current;
    if (line === undefined) return;
    focusAfter.current = undefined;
    root.current?.querySelector<HTMLElement>(`[data-line="${line}"]`)?.focus();
  });
  const close = () => {
    if (opened !== undefined) focusAfter.current = lineId(opened);
    setOpened(undefined);
  };
  const closeOnSuccess = (result: { readonly ok: boolean }) => {
    if (result.ok) close();
  };
  const save = api.commands.setProblemTexts.useMutation({
    success: 'Saved',
    onSuccess: closeOnSuccess,
  });
  const reset = api.commands.setProblemTexts.useMutation({
    success: 'Reset to default',
    onSuccess: closeOnSuccess,
  });

  if (query.data === undefined) return <Spinner label="Loading argument messages" />;
  const groups = query.data;
  const messageOf = (at: Opened) => groups.find((g) => g.type === at.type)?.problems[at.key];
  const openedMessage = opened === undefined ? undefined : messageOf(opened);
  const dirty = openedMessage !== undefined && draft !== openedMessage.current;

  const open = (at: Opened) => {
    const message = messageOf(at);
    if (message === undefined) return;
    setOpened(at);
    setDraft(message.current);
  };
  const request = (at: Opened) => {
    if (dirty) setSwitching(at);
    else open(at);
  };
  const textsWith = (group: Group, key: string, text: string | undefined) => {
    const others = Object.fromEntries(
      Object.entries(overridesOf(group)).filter(([other]) => other !== key),
    );
    return { type: group.type, texts: text === undefined ? others : { ...others, [key]: text } };
  };

  const needle = filter.trim().toLowerCase();
  const shown = groups
    .map((group) => ({
      group,
      entries: Object.entries(group.problems).filter(
        ([key, message]) =>
          (!onlyChanged || changed(message)) && matches(group, key, message, needle),
      ),
    }))
    .filter(({ entries }) => entries.length > 0);

  return (
    <div className={styles.detail} ref={root}>
      <div>
        <h2 className={styles.paneTitle}>Argument messages</h2>
        <p className={styles.muted}>
          What a viewer is told when a word doesn't fit a command's argument. Each command's usage
          reply shows it as {'{problem}'}.
        </p>
      </div>
      <div className={styles.messageTools}>
        <div className={styles.messageFilter}>
          <Search size={16} aria-hidden className={styles.messageFilterIcon} />
          <Input
            aria-label="Filter messages"
            placeholder="Filter messages"
            className={styles.messageFilterInput}
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setFilter('');
            }}
          />
          {filter === '' ? null : (
            <IconButton
              label="Clear filter"
              icon={X}
              size="sm"
              variant="ghost"
              className={styles.messageFilterClear}
              onClick={() => {
                setFilter('');
              }}
            />
          )}
        </div>
        <label className={styles.messageToggle}>
          <Switch label="Only changed" checked={onlyChanged} onCheckedChange={setOnlyChanged} />
          <span aria-hidden>Only changed</span>
        </label>
      </div>
      {shown.length === 0 ? (
        <EmptyState
          title={
            onlyChanged && needle === '' ? 'No changed messages' : 'No messages match the filter'
          }
        />
      ) : null}
      {shown.map(({ group, entries }) => (
        <section key={group.type} className={styles.messageGroup}>
          <h2 className={styles.messageHeading}>
            {group.pluginId === null
              ? group.label
              : `${group.label} (${group.pluginId.charAt(0).toUpperCase()}${group.pluginId.slice(1)})`}
          </h2>
          <ul className={styles.messages}>
            {entries.map(([key, message]) => {
              const isOpen = opened?.type === group.type && opened.key === key;
              const line = (
                <>
                  <span className={styles.messageLabel}>{message.label}</span>
                  <code className={styles.messageText} title={message.current}>
                    {message.current}
                  </code>
                  <span className={styles.messageBadges}>
                    {broken(message, message.current) ? (
                      <Status tone="warning">Unknown value</Status>
                    ) : null}
                    {changed(message) ? <Tag>Changed</Tag> : null}
                  </span>
                </>
              );
              if (!isOpen) {
                return (
                  <li key={key}>
                    {canEdit ? (
                      <button
                        type="button"
                        className={styles.messageRow}
                        data-line={lineId({ type: group.type, key })}
                        aria-expanded={false}
                        onClick={() => {
                          request({ type: group.type, key });
                        }}
                      >
                        {line}
                      </button>
                    ) : (
                      <div className={styles.messageRow}>{line}</div>
                    )}
                  </li>
                );
              }
              return (
                <li key={key} className={styles.messageOpen}>
                  <MessageEditor
                    message={message}
                    draft={draft}
                    onDraft={setDraft}
                    saving={save.isPending || reset.isPending}
                    onSave={() => {
                      save.mutate(textsWith(group, key, draft));
                    }}
                    onCancel={close}
                    onReset={() => {
                      setResetting({ type: group.type, key });
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <ConfirmDialog
        open={resetting !== undefined}
        title={`Reset "${resetting === undefined ? '' : (messageOf(resetting)?.label ?? '')}" to its default?`}
        message="The text goes back to its default and is saved right away."
        confirmLabel="Reset"
        tone="danger"
        onConfirm={() => {
          const group = groups.find((candidate) => candidate.type === resetting?.type);
          if (resetting !== undefined && group !== undefined) {
            reset.mutate(textsWith(group, resetting.key, undefined));
          }
          setResetting(undefined);
        }}
        onCancel={() => {
          setResetting(undefined);
        }}
      />
      <ConfirmDialog
        open={switching !== undefined}
        title="Discard changes?"
        message="The message you were editing isn't saved."
        confirmLabel="Discard"
        tone="danger"
        onConfirm={() => {
          if (switching !== undefined) open(switching);
          setSwitching(undefined);
        }}
        onCancel={() => {
          setSwitching(undefined);
        }}
      />
    </div>
  );
}

function MessageEditor({
  message,
  draft,
  onDraft,
  saving,
  onSave,
  onCancel,
  onReset,
}: {
  readonly message: Message;
  readonly draft: string;
  readonly onDraft: (text: string) => void;
  readonly saving: boolean;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly onReset: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const text = box.current?.querySelector('textarea');
    text?.focus();
    // Typing continues the text instead of starting before it.
    text?.setSelectionRange(text.value.length, text.value.length);
  }, []);
  const samples = Object.fromEntries(
    message.values.map((value) => [value, SAMPLES[value] ?? value]),
  );
  return (
    <div
      ref={box}
      className={styles.form}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel();
      }}
    >
      <Field label={message.label}>
        <TemplateField
          value={draft}
          onChange={onDraft}
          groups={groupsOf(message)}
          samples={samples}
          rows={1}
          strict
        />
      </Field>
      <p className={styles.muted}>Default: {message.template}</p>
      <div className={styles.inline}>
        <Button
          variant="primary"
          size="sm"
          loading={saving}
          disabled={broken(message, draft)}
          onClick={onSave}
        >
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {changed(message) ? (
          <Button size="sm" variant="ghost" onClick={onReset}>
            Reset to default
          </Button>
        ) : null}
      </div>
    </div>
  );
}
