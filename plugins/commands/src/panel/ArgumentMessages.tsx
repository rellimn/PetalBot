/**
 * What viewers are told when a word doesn't fit an argument, per argument type: one line per
 * message, opened one at a time to edit.
 */
import { useState } from 'react';
import { Search } from 'lucide-react';
import type { ValueGroup } from '@petalbot/ui-sdk';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Spinner,
  TemplateField,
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
  const [opened, setOpened] = useState<Opened | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [switching, setSwitching] = useState<Opened | undefined>(undefined);
  const save = api.commands.setProblemTexts.useMutation({
    success: 'Saved',
    onSuccess: (result) => {
      if (result.ok) setOpened(undefined);
    },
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
  const store = (group: Group, key: string, text: string | undefined) => {
    const others = Object.fromEntries(
      Object.entries(overridesOf(group)).filter(([other]) => other !== key),
    );
    save.mutate({
      type: group.type,
      texts: text === undefined ? others : { ...others, [key]: text },
    });
  };

  const needle = filter.trim().toLowerCase();
  const shown = groups
    .map((group) => ({
      group,
      entries: Object.entries(group.problems).filter(([key, message]) =>
        matches(group, key, message, needle),
      ),
    }))
    .filter(({ entries }) => entries.length > 0);

  return (
    <div className={styles.detail}>
      <div className={styles.messageFilter}>
        <Search size={16} aria-hidden />
        <Input
          type="search"
          aria-label="Filter messages"
          placeholder="Filter messages"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
          }}
        />
      </div>
      {shown.length === 0 ? <EmptyState title="No messages match the filter" /> : null}
      {shown.map(({ group, entries }) => (
        <section key={group.type} className={styles.messageGroup}>
          <h2 className={styles.messageHeading}>
            {group.pluginId === null ? group.label : `${group.label} (plugin)`}
          </h2>
          <ul className={styles.messages}>
            {entries.map(([key, message]) => {
              const isOpen = opened?.type === group.type && opened.key === key;
              const line = (
                <>
                  <span className={styles.messageLabel}>{message.label}</span>
                  <code className={styles.messageText}>{message.current}</code>
                  {changed(message) ? <Badge tone="accent">Changed</Badge> : null}
                </>
              );
              if (!isOpen) {
                return (
                  <li key={key}>
                    {canEdit ? (
                      <button
                        type="button"
                        className={styles.messageRow}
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
                    saving={save.isPending}
                    onSave={() => {
                      store(group, key, draft);
                    }}
                    onCancel={() => {
                      setOpened(undefined);
                    }}
                    onReset={() => {
                      store(group, key, undefined);
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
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
  const groups: ValueGroup[] = [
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
  const samples = Object.fromEntries(
    message.values.map((value) => [value, SAMPLES[value] ?? value]),
  );
  return (
    <div className={styles.form}>
      <Field label={message.label}>
        <TemplateField value={draft} onChange={onDraft} groups={groups} samples={samples} />
      </Field>
      <div className={styles.inline}>
        <Button variant="primary" size="sm" loading={saving} onClick={onSave}>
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
