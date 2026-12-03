/**
 * What viewers are told when a word doesn't fit an argument, per argument type: one line per
 * message, opened one at a time to edit.
 */
import { useEffect, useRef, useState } from 'react';
import type { ValueGroup } from '@petalbot/ui-sdk';
import {
  icons,
  Button,
  EmptyState,
  Field,
  IconButton,
  Input,
  LoadFailed,
  ResetToDefault,
  Spinner,
  Status,
  Surface,
  SurfaceSection,
  Switch,
  PillField,
  PillText,
  pillPlainText,
  toast,
  unknownValues,
  useUnsavedChanges,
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

const matches = (group: Group, key: string, message: Message, filter: string) =>
  filter === '' ||
  [group.label, message.label, message.current, key].some((text) =>
    text.toLowerCase().includes(filter),
  );

const saveFailed = (message?: string) => {
  toast({
    title: 'Could not save the message',
    ...(message === undefined ? {} : { description: message }),
    tone: 'danger',
  });
};

export function ArgumentMessages({
  canEdit,
  onClose,
  onDirty,
}: {
  readonly canEdit: boolean;
  /** The close (X) button: back to the command editor. */
  readonly onClose: () => void;
  /** Told whenever an open message starts or stops holding unsaved changes. */
  readonly onDirty?: (dirty: boolean) => void;
}) {
  const query = api.commands.problemTexts.useQuery();
  const [filter, setFilter] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [opened, setOpened] = useState<Opened | undefined>(undefined);
  const [draft, setDraft] = useState('');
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
  const save = api.commands.setProblemText.useMutation({
    success: 'Saved',
    onSuccess: (result) => {
      if (result.ok) close();
      else saveFailed(result.message);
    },
    onError: (error) => {
      saveFailed(error.message);
    },
  });
  const groups = query.data ?? [];
  const messageOf = (at: Opened) => groups.find((g) => g.type === at.type)?.problems[at.key];
  const openedMessage = opened === undefined ? undefined : messageOf(opened);
  const dirty = openedMessage !== undefined && draft !== openedMessage.current;
  /** Saves the open message (Save in the leave dialog too); true once stored. */
  const saveOpened = async (): Promise<boolean> => {
    if (opened === undefined || openedMessage === undefined) return false;
    try {
      const result = await save.mutateAsync({
        type: opened.type,
        key: opened.key,
        text: draft === openedMessage.template ? null : draft,
      });
      return result.ok;
    } catch {
      return false;
    }
  };
  const canSave = openedMessage !== undefined && !broken(openedMessage, draft);
  const unsaved = useUnsavedChanges(dirty, canSave ? saveOpened : undefined);
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);

  const title = 'Argument messages';
  const info = (
    <>
      What a viewer is told when a word doesn&apos;t fit a command&apos;s argument. Each
      command&apos;s usage reply shows it as {'{problem}'}.
    </>
  );
  const actions = <IconButton label="Close" icon={icons.Close} onClick={onClose} />;
  if (query.data === undefined) {
    return (
      <Surface title={title} info={info} infoLabel="About argument messages" actions={actions}>
        <SurfaceSection>
          {query.isError ? (
            <LoadFailed
              what="argument messages"
              onRetry={() => {
                void query.refetch();
              }}
            />
          ) : (
            <Spinner label="Loading argument messages" />
          )}
        </SurfaceSection>
      </Surface>
    );
  }

  const open = (at: Opened) => {
    const message = messageOf(at);
    if (message === undefined) return;
    setOpened(at);
    setDraft(message.current);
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
    <Surface title={title} info={info} infoLabel="About argument messages" actions={actions}>
      <SurfaceSection>
        <div className={styles.detail} ref={root}>
          <div className={styles.messageTools}>
            <div className={styles.messageFilter}>
              <icons.Search size={16} aria-hidden className={styles.messageFilterIcon} />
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
                  icon={icons.Close}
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
              <Switch label="Only custom" checked={onlyChanged} onCheckedChange={setOnlyChanged} />
              <span aria-hidden>Only custom</span>
            </label>
          </div>
          {shown.length === 0 ? (
            <EmptyState
              title={
                onlyChanged && needle === ''
                  ? 'No changed messages'
                  : 'No messages match the filter'
              }
            />
          ) : null}
          {shown.map(({ group, entries }) => (
            <section key={group.type} className={styles.messageGroup}>
              <h3 className={styles.messageHeading}>
                {group.pluginId === null
                  ? group.label
                  : `${group.label} (${group.pluginId.charAt(0).toUpperCase()}${group.pluginId.slice(1)})`}
              </h3>
              <ul className={styles.messages}>
                {entries.map(([key, message]) => {
                  const isOpen = opened?.type === group.type && opened.key === key;
                  const line = (
                    <>
                      <span className={styles.messageLabel}>{message.label}</span>
                      <span
                        className={styles.messageText}
                        title={pillPlainText(message.current, groupsOf(message))}
                      >
                        <PillText text={message.current} groups={groupsOf(message)} />
                      </span>
                      <span className={styles.messageBadges}>
                        {broken(message, message.current) ? (
                          <Status tone="warning">Unknown value</Status>
                        ) : null}
                      </span>
                    </>
                  );
                  if (!isOpen) {
                    return (
                      <li key={key} className={styles.messageLine}>
                        {canEdit ? (
                          <button
                            type="button"
                            className={styles.messageRow}
                            data-line={lineId({ type: group.type, key })}
                            aria-expanded={false}
                            onClick={() => {
                              unsaved.leave(() => {
                                open({ type: group.type, key });
                              });
                            }}
                          >
                            {line}
                          </button>
                        ) : (
                          <div className={styles.messageRow}>{line}</div>
                        )}
                        <span className={styles.messageMarks}>
                          <ResetToDefault changed={changed(message)} />
                        </span>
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
                          void saveOpened();
                        }}
                        onCancel={close}
                        onEscape={() => {
                          unsaved.leave(close);
                        }}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </SurfaceSection>
    </Surface>
  );
}

function MessageEditor({
  message,
  draft,
  onDraft,
  saving,
  onSave,
  onCancel,
  onEscape,
}: {
  readonly message: Message;
  readonly draft: string;
  readonly onDraft: (text: string) => void;
  readonly saving: boolean;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  /** Escape: like Cancel, but asks first when the text was changed. */
  readonly onEscape: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const samples = Object.fromEntries(
    message.values.map((value) => [value, SAMPLES[value] ?? value]),
  );
  return (
    <div
      ref={box}
      className={styles.form}
      onKeyDown={(event) => {
        // Escape inside a portaled popover (the value picker) closes that popover, not this.
        if (event.key === 'Escape' && box.current?.contains(event.target as Node) === true) {
          onEscape();
        }
      }}
    >
      <Field
        label={message.label}
        reset={{
          changed: draft !== message.template,
          onReset: () => {
            onDraft(message.template);
          },
        }}
      >
        <PillField
          value={draft}
          onChange={onDraft}
          groups={groupsOf(message)}
          samples={samples}
          rows={1}
          strict
          autoFocus
        />
      </Field>
      <p className={styles.muted}>
        Default: <PillText text={message.template} groups={groupsOf(message)} />
      </p>
      <div className={styles.inline}>
        <Button
          variant="primary"
          size="sm"
          loading={saving}
          // Like a surface's Save: off until there is something to save.
          disabled={draft === message.current || broken(message, draft)}
          onClick={onSave}
        >
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
