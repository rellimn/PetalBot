import { useEffect, useState } from 'react';
import type { CoreVariableInfo } from '@petalbot/sdk';
import {
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  MoreOptions,
  Select,
  Switch,
  TemplateField,
  unknownValues,
} from '@petalbot/ui-sdk';
import { usageLine } from '../args.ts';
import { api } from '../client.ts';
import {
  entryId,
  entryKey,
  type CommandView,
  type EntryOverride,
  type Overrides,
  type PluginCommandInfo,
  type PluginEntry,
  type Role,
} from '../model.ts';
import styles from '../panel.module.css';
import { argFields } from '../templates.ts';
import type { ArgumentType } from './ArgumentsCard.tsx';
import type { FlowUse } from './flows.ts';
import { ROLE_OPTIONS, limitsSummary, namesOf, omit, roleLabel } from './labels.ts';
import { LimitsFields } from './LimitsCard.tsx';
import { UsedBy, usageHelp } from './OwnCommandEditor.tsx';
import { previewValues, valueGroups } from './values.ts';

type Draft = Omit<Overrides, 'info'>;

const USAGE_VALUES = { problem: { kind: 'text' }, usage: { kind: 'text' } } as const;

const effectiveRole = (entry: PluginEntry, draft: Draft): Role =>
  draft.entries[entryKey(entry.sub)]?.role ?? entry.role;

/** Editing a plugin's command (or `!commands`): its name, rules and texts, never what it does. */
export function PluginCommandEditor({
  view,
  info,
  canEdit,
  flowUses,
  variables,
  types,
  onDirty,
}: {
  readonly view: CommandView;
  readonly info: PluginCommandInfo;
  readonly canEdit: boolean;
  readonly flowUses: ReadonlyMap<string, readonly FlowUse[]> | undefined;
  readonly variables: readonly CoreVariableInfo[];
  readonly types: readonly ArgumentType[];
  /** Told whenever the editor starts or stops holding unsaved changes. */
  readonly onDirty?: (dirty: boolean) => void;
}) {
  const stored: Draft = omit(view.overrides ?? { entries: {} }, 'info');
  const [draft, setDraft] = useState<Draft>(stored);
  const [name, setName] = useState(view.name);
  const [aliases, setAliases] = useState(view.aliases.map((a) => `!${a}`).join(', '));
  const [selected, setSelected] = useState<string | null>(info.entries[0]?.sub ?? null);
  // The entry whose texts are about to be reset (resetting saves at once, so it asks first).
  const [resetting, setResetting] = useState<{ readonly sub: string | null } | undefined>(
    undefined,
  );
  const update = api.commands.updatePlugin.useMutation({ success: 'Saved' });
  const setEnabled = api.commands.setEnabled.useMutation({
    error: 'Could not switch the command',
  });

  const placeholder = (type: string) => types.find((t) => t.id === type)?.placeholder;
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(stored) ||
    name !== view.name ||
    namesOf(aliases).join(',') !== view.aliases.join(',');
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  // Every changed text of every subcommand, checked against the values it gets.
  const broken = info.entries.some((candidate) => {
    const changes = draft.entries[entryKey(candidate.sub)];
    const fields = argFields(candidate.args, () => undefined);
    const replyBroken = Object.entries(changes?.replies ?? {}).some(([key, text]) => {
      const values = candidate.replies[key]?.values ?? [];
      const extra = Object.fromEntries(values.map((value) => [value, { kind: 'text' as const }]));
      return unknownValues(text, valueGroups(name, fields, variables, extra)).length > 0;
    });
    const usageBroken =
      unknownValues(changes?.usage ?? '', valueGroups(name, {}, variables, USAGE_VALUES)).length >
      0;
    return replyBroken || usageBroken;
  });
  const entry = info.entries.find((candidate) => candidate.sub === selected) ?? info.entries[0];
  const plugin = view.pluginId ?? 'commands';

  /** The overrides to send: the name and aliases only when they differ from the defaults. */
  const overridesOf = (next: Draft): Draft => {
    const names = namesOf(aliases);
    const base = omit(omit(next, 'name'), 'aliases');
    return {
      ...base,
      ...(name === info.name ? {} : { name }),
      ...(names.join(',') === info.aliases.join(',') ? {} : { aliases: names }),
    };
  };
  const changeEntry = (sub: string | null, change: (current: EntryOverride) => EntryOverride) => {
    const key = entryKey(sub);
    setDraft({ ...draft, entries: { ...draft.entries, [key]: change(draft.entries[key] ?? {}) } });
  };
  const resetTexts = (sub: string | null) => {
    const key = entryKey(sub);
    const current = draft.entries[key] ?? {};
    const next = {
      ...draft,
      entries: { ...draft.entries, [key]: omit(omit(current, 'replies'), 'usage') },
    };
    setDraft(next);
    update.mutate({ key: view.key, overrides: overridesOf(next) });
  };

  let entryCard = null;
  if (entry !== undefined) {
    const changes = draft.entries[entryKey(entry.sub)] ?? {};
    const fields = argFields(entry.args, () => undefined);
    const usage = usageLine(name, entry.sub, entry.args, placeholder);
    const title = entry.sub === null ? `!${name}` : `!${name} ${entry.sub}`;
    const usagePreview = previewValues(name, {}, USAGE_VALUES, {
      problem: 'Missing <user>.',
      usage,
    });
    const replies = Object.entries(entry.replies);
    const sub = entry.sub;
    /** One reply text with its label as the header. */
    const replyField = ([key, reply]: (typeof replies)[number]) => {
      const extra = Object.fromEntries(
        reply.values.map((value) => [value, { kind: 'text' as const }]),
      );
      const preview = previewValues(name, fields, extra);
      const value = changes.replies?.[key] ?? reply.template;
      return (
        <Field key={key} label={reply.label}>
          {canEdit ? (
            <TemplateField
              value={value}
              onChange={(text) => {
                changeEntry(sub, (current) => {
                  const others = omit(current.replies ?? {}, key);
                  const next = text === reply.template ? others : { ...others, [key]: text };
                  return Object.keys(next).length === 0
                    ? omit(current, 'replies')
                    : { ...current, replies: next };
                });
              }}
              groups={valueGroups(name, fields, variables, extra)}
              samples={preview.samples}
              types={preview.types}
              strict
            />
          ) : (
            <Input disabled value={value} />
          )}
        </Field>
      );
    };
    entryCard = (
      <Card title={title}>
        <div className={styles.form}>
          <Field label="Who can use it">
            <Select
              disabled={!canEdit}
              value={effectiveRole(entry, draft)}
              options={ROLE_OPTIONS}
              onChange={(event) => {
                changeEntry(entry.sub, (current) => ({
                  ...current,
                  role: event.target.value as Role,
                }));
              }}
            />
          </Field>
          <LimitsFields
            limits={changes.limits ?? entry.limits}
            disabled={!canEdit}
            onChange={(limits) => {
              changeEntry(entry.sub, (current) => ({ ...current, limits }));
            }}
          />
          {replies.filter(([, reply]) => reply.advanced !== true).map(replyField)}
          <MoreOptions>
            {replies.filter(([, reply]) => reply.advanced === true).map(replyField)}
            {canEdit ? (
              <Field label="Usage reply" help={usageHelp(usage)}>
                <TemplateField
                  value={changes.usage ?? ''}
                  onChange={(text) => {
                    changeEntry(entry.sub, (current) =>
                      text === '' ? omit(current, 'usage') : { ...current, usage: text },
                    );
                  }}
                  groups={valueGroups(name, {}, variables, USAGE_VALUES)}
                  samples={usagePreview.samples}
                  types={usagePreview.types}
                  strict
                />
              </Field>
            ) : (
              <p className={styles.muted}>{usageHelp(usage)}</p>
            )}
          </MoreOptions>
          <UsedBy flows={flowUses?.get(entryId(view.key, entry.sub)) ?? []} />
          {canEdit ? (
            <div className={styles.inline}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setResetting({ sub: entry.sub });
                }}
              >
                Reset texts to default
              </Button>
            </div>
          ) : null}
        </div>
      </Card>
    );
  }

  return (
    <div className={styles.detail}>
      <Card
        title={
          <>
            {`!${view.name} `}
            <span className={styles.muted}>from {plugin}</span>
          </>
        }
        actions={
          <span className={styles.inline}>
            <span className={styles.muted}>On</span>
            <Switch
              label="On"
              checked={view.enabled}
              disabled={!canEdit}
              onCheckedChange={(enabled) => {
                setEnabled.mutate({ command: view.key, enabled });
              }}
            />
          </span>
        }
      >
        <div className={styles.form}>
          <div className={styles.grid}>
            <Field label="Name" help={`Default: !${info.name}`}>
              <Input
                disabled={!canEdit}
                value={name}
                onChange={(event) => {
                  setName(event.target.value.replace(/^!/, '').toLowerCase());
                }}
              />
            </Field>
            <Field label="Aliases" help="Separated by commas">
              <Input
                disabled={!canEdit}
                value={aliases}
                onChange={(event) => {
                  setAliases(event.target.value);
                }}
              />
            </Field>
          </div>
          <p className={styles.note}>
            {`The ${plugin} plugin decides what this command does. You can change its name, who can use it, limits and reply texts.`}
          </p>
          {view.running ? null : (
            <Banner tone="warning">{`The ${plugin} plugin isn't running: the command is off until it runs again.`}</Banner>
          )}
          {view.conflict === null ? null : (
            <Banner tone="warning">{`${view.conflict}: rename it to use it.`}</Banner>
          )}
        </div>
      </Card>

      {info.entries.length > 1 || info.entries[0]?.sub !== null ? (
        <Card title="Subcommands">
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Usage</th>
                <th>Who can use it</th>
                <th>Limits</th>
              </tr>
            </thead>
            <tbody>
              {info.entries.map((candidate) => (
                <tr
                  key={entryKey(candidate.sub)}
                  aria-selected={candidate.sub === entry?.sub}
                  className={candidate.sub === entry?.sub ? styles.selectedRow : undefined}
                >
                  <td>
                    <button
                      type="button"
                      className={styles.rowButton}
                      onClick={() => {
                        setSelected(candidate.sub);
                      }}
                    >
                      {usageLine(name, candidate.sub, candidate.args, placeholder)}
                    </button>
                  </td>
                  <td>{roleLabel(effectiveRole(candidate, draft))}</td>
                  <td>
                    {limitsSummary(
                      draft.entries[entryKey(candidate.sub)]?.limits ?? candidate.limits,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      {entryCard}

      <ConfirmDialog
        open={resetting !== undefined}
        title={`Reset the texts of ${
          resetting?.sub === null || resetting === undefined
            ? `!${name}`
            : `!${name} ${resetting.sub}`
        }?`}
        message="Its reply texts and usage reply go back to the defaults and are saved right away."
        confirmLabel="Reset"
        tone="danger"
        onConfirm={() => {
          if (resetting !== undefined) resetTexts(resetting.sub);
          setResetting(undefined);
        }}
        onCancel={() => {
          setResetting(undefined);
        }}
      />

      {canEdit ? (
        <div className={styles.actions}>
          <Button
            variant="primary"
            loading={update.isPending}
            disabled={broken}
            onClick={() => {
              update.mutate({ key: view.key, overrides: overridesOf(draft) });
            }}
          >
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}
