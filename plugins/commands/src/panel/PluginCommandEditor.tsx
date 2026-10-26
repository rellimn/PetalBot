import { useState } from 'react';
import type { CoreVariableInfo } from '@petalbot/sdk';
import {
  Banner,
  Button,
  Card,
  Field,
  Input,
  Select,
  Switch,
  TemplateField,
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
import { DEFAULT_USAGE, argFields } from '../templates.ts';
import type { ArgumentType } from './ArgumentsCard.tsx';
import type { FlowUse } from './flows.ts';
import { ROLE_OPTIONS, limitsSummary, namesOf, omit, roleLabel } from './labels.ts';
import { LimitsFields } from './LimitsCard.tsx';
import { UsedBy } from './OwnCommandEditor.tsx';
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
}: {
  readonly view: CommandView;
  readonly info: PluginCommandInfo;
  readonly canEdit: boolean;
  readonly flowUses: ReadonlyMap<string, readonly FlowUse[]> | undefined;
  readonly variables: readonly CoreVariableInfo[];
  readonly types: readonly ArgumentType[];
}) {
  const stored: Draft = omit(view.overrides ?? { entries: {} }, 'info');
  const [draft, setDraft] = useState<Draft>(stored);
  const [name, setName] = useState(view.name);
  const [aliases, setAliases] = useState(view.aliases.map((a) => `!${a}`).join(', '));
  const [selected, setSelected] = useState<string | null>(info.entries[0]?.sub ?? null);
  const update = api.commands.updatePlugin.useMutation({ success: 'Saved' });
  const setEnabled = api.commands.setEnabled.useMutation({
    error: 'Could not switch the command',
  });

  const placeholder = (type: string) => types.find((t) => t.id === type)?.placeholder;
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
          {Object.entries(entry.replies).map(([key, reply]) => {
            const extra = Object.fromEntries(
              reply.values.map((value) => [value, { kind: 'text' as const }]),
            );
            const preview = previewValues(name, fields, extra);
            const value = changes.replies?.[key] ?? reply.template;
            return canEdit ? (
              <TemplateField
                key={key}
                label={`Reply: ${reply.label}`}
                value={value}
                onChange={(text) => {
                  changeEntry(entry.sub, (current) => {
                    const others = omit(current.replies ?? {}, key);
                    const replies = text === reply.template ? others : { ...others, [key]: text };
                    return Object.keys(replies).length === 0
                      ? omit(current, 'replies')
                      : { ...current, replies };
                  });
                }}
                groups={valueGroups(name, fields, variables, extra)}
                samples={preview.samples}
                types={preview.types}
              />
            ) : (
              <Field key={key} label={`Reply: ${reply.label}`}>
                <Input disabled value={value} />
              </Field>
            );
          })}
          {canEdit ? (
            <TemplateField
              label="Usage reply"
              value={changes.usage ?? ''}
              onChange={(text) => {
                changeEntry(entry.sub, (current) =>
                  text === '' ? omit(current, 'usage') : { ...current, usage: text },
                );
              }}
              groups={valueGroups(name, {}, variables, USAGE_VALUES)}
              samples={usagePreview.samples}
              types={usagePreview.types}
            />
          ) : null}
          <p className={styles.muted}>
            Sent when the arguments don't fit. Empty: {DEFAULT_USAGE.replace('{usage}', usage)}
          </p>
          <UsedBy flows={flowUses?.get(entryId(view.key, entry.sub)) ?? []} />
          {canEdit ? (
            <div className={styles.inline}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  resetTexts(entry.sub);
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

      {canEdit ? (
        <div className={styles.actions}>
          <Button
            variant="primary"
            loading={update.isPending}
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
