import { useEffect, useState } from 'react';
import { parseTemplate, renderTemplate, type PathExpr } from '@petalbot/flows';
import type { CoreVariableInfo } from '@petalbot/sdk';
import {
  ConfirmDialog,
  Field,
  Menu,
  MoreOptions,
  Notification,
  sameValue,
  Select,
  Surface,
  SurfaceSection,
  Switch,
  Table,
  PillField,
  pillPlainText,
  toast,
  unknownValues,
} from '@petalbot/ui-sdk';
import { usageLine } from '../args.ts';
import { api } from '../client.ts';
import {
  entryId,
  entryKey,
  type CommandView,
  type EntryOverride,
  type Limits,
  type PluginCommandInfo,
  type ReplyText,
  type Role,
} from '../model.ts';
import styles from '../panel.module.css';
import { argFields } from '../templates.ts';
import type { ArgumentType } from './ArgumentsSection.tsx';
import { CommandBasics } from './CommandBasics.tsx';
import { entryChanges, hasOverrides, normalized, resetAll, type Draft } from './defaults.ts';
import type { FlowUse } from './flows.ts';
import { ROLE_OPTIONS, limitsSummary, omit, pluginLabel, roleLabel } from './labels.ts';
import { LIMITS_INFO, LimitsFields, limitsBroken } from './LimitsSection.tsx';
import { namesProblems } from './names.ts';
import { ReadOnlyText, UsedBy, defaultUsage, saveFailed } from './OwnCommandEditor.tsx';
import { ReplyTexts } from './ReplyTexts.tsx';
import { itemValueGroups, previewValues, valueGroups } from './values.ts';

const USAGE_VALUES = { problem: { kind: 'text' }, usage: { kind: 'text' } } as const;

/** Looks a template's values up in one example item (`{rank}`, `{viewer}`). */
const resolveIn = (item: Readonly<Record<string, unknown>>) => (expr: PathExpr) => {
  const [root] = expr.path;
  const value = root === undefined ? undefined : item[root];
  return value === undefined
    ? { ok: false as const, missing: true as const }
    : { ok: true as const, value };
};

/** Editing a plugin's command (or `!commands`): its name, rules and texts, never what it does. */
export function PluginCommandEditor({
  view,
  info,
  canEdit,
  flowUses,
  variables,
  types,
  onDirty,
  onRemoved,
}: {
  readonly view: CommandView;
  readonly info: PluginCommandInfo;
  readonly canEdit: boolean;
  readonly flowUses: ReadonlyMap<string, readonly FlowUse[]> | undefined;
  readonly variables: readonly CoreVariableInfo[];
  readonly types: readonly ArgumentType[];
  /** Told whenever the editor starts or stops holding unsaved changes. */
  readonly onDirty?: (dirty: boolean) => void;
  /** After a stopped command was removed. */
  readonly onRemoved?: () => void;
}) {
  const stored: Draft = normalized(
    omit(omit(omit(view.overrides ?? { entries: {} }, 'info'), 'pluginId'), 'enabled'),
    info,
  );
  const [draft, setDraft] = useState<Draft>(stored);
  const [taken, setTaken] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<string | null>(info.entries[0]?.sub ?? null);
  const [removing, setRemoving] = useState(false);
  // The reply text open for editing, as `<entry>/<reply>`: one at a time per command.
  const [openedReply, setOpenedReply] = useState<string | undefined>(undefined);
  const update = api.commands.updatePlugin.useMutation({
    success: 'Saved',
    onSuccess: (result) => {
      if (result.ok) return;
      if (result.error.code === 'command-name-taken') setTaken(result.error.name);
      else saveFailed(result.message);
    },
    onError: (error) => {
      saveFailed(error.message);
    },
  });
  const setEnabled = api.commands.setEnabled.useMutation({
    error: 'Could not switch the command',
  });
  const remove = api.commands.removePlugin.useMutation({
    onSuccess: (result) => {
      setRemoving(false);
      if (result.ok) onRemoved?.();
      else {
        toast({
          title: 'Could not remove the command',
          ...(result.message === undefined ? {} : { description: result.message }),
          tone: 'danger',
        });
      }
    },
    onError: (error) => {
      setRemoving(false);
      toast({ title: 'Could not remove the command', description: error.message, tone: 'danger' });
    },
  });

  const name = draft.name ?? info.name;
  const aliases = draft.aliases ?? info.aliases;
  const placeholder = (type: string) => types.find((t) => t.id === type)?.placeholder;
  const next = normalized(draft, info);
  const dirty = !sameValue(next, stored);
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
  const names = namesProblems(name, aliases, taken);
  const limitsWrong = info.entries.some((candidate) => {
    const limits = draft.entries[entryKey(candidate.sub)]?.limits;
    return limits !== undefined && limitsBroken(limits);
  });
  const blocked =
    names.name ??
    names.aliases ??
    (limitsWrong ? 'Fix the limits' : undefined) ??
    (broken ? 'Fix the unknown values in the texts' : undefined);
  const entry = info.entries.find((candidate) => candidate.sub === selected) ?? info.entries[0];
  const plugin = pluginLabel(view.pluginId ?? 'commands');

  const changeEntry = (sub: string | null, change: (current: EntryOverride) => EntryOverride) => {
    const key = entryKey(sub);
    setDraft({ ...draft, entries: { ...draft.entries, [key]: change(draft.entries[key] ?? {}) } });
  };
  const resetProp = (changed: boolean, onReset: () => void) => ({
    changed,
    ...(canEdit ? { onReset } : {}),
  });

  let entrySection = null;
  if (entry !== undefined) {
    const changes = draft.entries[entryKey(entry.sub)] ?? {};
    const differs = entryChanges(entry, changes);
    const storedDiffers = entryChanges(entry, stored.entries[entryKey(entry.sub)]);
    const limits = changes.limits ?? entry.limits;
    const fields = argFields(entry.args, () => undefined);
    const usage = usageLine(name, entry.sub, entry.args, placeholder);
    // Without subcommands the surface already names the command: its section is "Rules".
    const title =
      info.entries.length === 1 && entry.sub === null
        ? 'Rules'
        : entry.sub === null
          ? `!${name}`
          : `!${name} ${entry.sub}`;
    const usagePreview = previewValues(name, {}, USAGE_VALUES, {
      problem: 'Missing <user>.',
      usage,
    });
    const replies = Object.entries(entry.replies);
    const sub = entry.sub;
    const textOf = (key: string, reply: ReplyText) => changes.replies?.[key] ?? reply.template;
    const setText = (key: string, reply: ReplyText, text: string) => {
      changeEntry(sub, (current) => {
        const others = omit(current.replies ?? {}, key);
        const kept = text === reply.template ? others : { ...others, [key]: text };
        return Object.keys(kept).length === 0
          ? omit(current, 'replies')
          : { ...current, replies: kept };
      });
    };
    const resetLimit = (key: keyof Limits) => {
      changeEntry(sub, (current) => ({
        ...current,
        limits: { ...(current.limits ?? entry.limits), [key]: entry.limits[key] },
      }));
    };
    /** An item text rendered for its example items, joined as the list value. */
    const listOf = (key: string, reply: ReplyText): string | undefined => {
      if (reply.item !== true || reply.items === undefined) return undefined;
      const parsed = parseTemplate(textOf(key, reply));
      if (!parsed.ok) return undefined;
      return reply.items
        .map((item) => renderTemplate(parsed.template, resolveIn(item)).text)
        .filter((text) => text.trim() !== '')
        .join(', ');
    };
    // The list values item texts fill, so the other replies preview with the real list.
    const lists = Object.fromEntries(
      replies.flatMap(([key, reply]) => {
        const list = listOf(key, reply);
        return list === undefined || reply.into === undefined ? [] : [[reply.into, list]];
      }),
    );
    const editing = (_key: string, reply: ReplyText) => {
      const extra = Object.fromEntries(
        reply.values.map((value) => [value, { kind: 'text' as const }]),
      );
      // An item text previews with its first example item.
      const first = reply.item === true ? reply.items?.[0] : undefined;
      const preview = previewValues(name, fields, extra, { ...lists, ...reply.samples, ...first });
      return {
        groups:
          reply.item === true
            ? itemValueGroups(name, reply.label, fields, variables, extra)
            : valueGroups(name, fields, variables, extra),
        samples: preview.samples,
        types: preview.types,
      };
    };
    const replyTexts = (shown: readonly (readonly [string, ReplyText])[]) => (
      <ReplyTexts
        key={entryKey(sub)}
        replies={shown}
        valueOf={(key) => {
          const reply = entry.replies[key];
          return reply === undefined ? '' : textOf(key, reply);
        }}
        onChange={(key, text) => {
          const reply = entry.replies[key];
          if (reply !== undefined) setText(key, reply, text);
        }}
        editing={editing}
        listPreview={listOf}
        canEdit={canEdit}
        opened={
          openedReply?.startsWith(`${entryKey(sub)}/`) === true
            ? openedReply.slice(entryKey(sub).length + 1)
            : undefined
        }
        onOpen={(key) => {
          setOpenedReply(key === undefined ? undefined : `${entryKey(sub)}/${key}`);
        }}
      />
    );
    // A changed text is never folded away unseen (as stored: the fold doesn't jump while typing).
    const foldChanged =
      storedDiffers.usage ||
      replies.some(
        ([key, reply]) => reply.advanced === true && storedDiffers.replies[key] === true,
      );
    entrySection = (
      <SurfaceSection title={title} info={LIMITS_INFO}>
        <div className={styles.form}>
          <div className={styles.grid}>
            <Field
              label="Who can use it"
              reset={resetProp(differs.role, () => {
                changeEntry(sub, (current) => omit(current, 'role'));
              })}
            >
              <Select
                disabled={!canEdit}
                value={changes.role ?? entry.role}
                options={ROLE_OPTIONS}
                onChange={(event) => {
                  changeEntry(sub, (current) => ({ ...current, role: event.target.value as Role }));
                }}
              />
            </Field>
          </div>
          <LimitsFields
            limits={limits}
            disabled={!canEdit}
            resetOf={(key) =>
              resetProp(differs.limits[key], () => {
                resetLimit(key);
              })
            }
            onChange={(changed) => {
              changeEntry(sub, (current) => ({ ...current, limits: changed }));
            }}
          />
          {replyTexts(replies.filter(([, reply]) => reply.advanced !== true))}
          <MoreOptions key={`more:${entryKey(sub)}`} defaultOpen={foldChanged}>
            {replyTexts(replies.filter(([, reply]) => reply.advanced === true))}
            {canEdit ? (
              <Field
                label="Usage reply"
                reset={resetProp(differs.usage, () => {
                  changeEntry(sub, (current) => omit(current, 'usage'));
                })}
              >
                <PillField
                  value={changes.usage ?? ''}
                  placeholder={pillPlainText(
                    defaultUsage(usage),
                    valueGroups(name, {}, variables, USAGE_VALUES),
                  )}
                  onChange={(text) => {
                    changeEntry(sub, (current) =>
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
              <ReadOnlyText
                label="Usage reply"
                text={changes.usage ?? defaultUsage(usage)}
                groups={valueGroups(name, {}, variables, USAGE_VALUES)}
                changed={differs.usage}
              />
            )}
          </MoreOptions>
          <UsedBy flows={flowUses?.get(entryId(view.key, entry.sub)) ?? []} />
        </div>
      </SurfaceSection>
    );
  }

  const menuItems = [
    {
      label: 'Reset all to defaults',
      disabled: !hasOverrides(draft, name, aliases, info),
      onSelect: () => {
        setDraft(resetAll());
        setTaken(undefined);
      },
    },
    ...(view.running
      ? []
      : [
          {
            label: 'Remove',
            tone: 'danger' as const,
            onSelect: () => {
              setRemoving(true);
            },
          },
        ]),
  ];

  // A command without subcommands shows its usage here (the Subcommands table does otherwise).
  const only =
    info.entries.length === 1 && info.entries[0]?.sub === null ? info.entries[0] : undefined;
  return (
    <Surface
      title={
        <span className={styles.titleRow}>
          {`!${view.name}`}
          <span className={styles.titleNote}>from {plugin}</span>
        </span>
      }
      info={`${plugin} decides what this command does. You can change its name, who can use it, its limits and its texts.`}
      infoLabel="About this command"
      actions={
        <>
          <Switch
            label="On"
            checked={view.enabled}
            disabled={!canEdit}
            onCheckedChange={(enabled) => {
              setEnabled.mutate({ command: view.key, enabled });
            }}
          />
          {canEdit ? <Menu label={`More actions for !${view.name}`} items={menuItems} /> : null}
        </>
      }
      {...(canEdit
        ? {
            save: {
              dirty,
              saving: update.isPending,
              ...(blocked === undefined ? {} : { blocked }),
              onSave: async () => {
                try {
                  return (await update.mutateAsync({ key: view.key, overrides: next })).ok;
                } catch {
                  return false;
                }
              },
              onDiscard: () => {
                setDraft(stored);
                setTaken(undefined);
              },
            },
          }
        : {})}
    >
      <SurfaceSection>
        <div className={styles.form}>
          <CommandBasics
            name={name}
            aliases={aliases}
            disabled={!canEdit}
            nameError={names.name}
            aliasesError={names.aliases}
            nameReset={resetProp(name !== info.name, () => {
              setDraft(omit(draft, 'name'));
            })}
            aliasesReset={resetProp(aliases.join(',') !== info.aliases.join(','), () => {
              setDraft(omit(draft, 'aliases'));
            })}
            onName={(changed) => {
              setDraft({ ...draft, name: changed });
            }}
            onAliases={(changed) => {
              setDraft({ ...draft, aliases: changed });
            }}
          />
          {only !== undefined && only.args.length > 0 ? (
            <p className={styles.usage}>Usage: {usageLine(name, null, only.args, placeholder)}</p>
          ) : null}
          {view.running ? null : (
            <Notification
              tone="warning"
              title={`${plugin} is not running. The command is off until it runs again.`}
            />
          )}
          {view.conflict === null ? null : (
            <Notification tone="warning" title={`${view.conflict}.`}>
              Rename it to use it.
            </Notification>
          )}
        </div>
      </SurfaceSection>

      {info.entries.length > 1 || info.entries[0]?.sub !== null ? (
        <SurfaceSection title="Subcommands">
          <Table label="Subcommands">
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
                  className={
                    candidate.sub === entry?.sub
                      ? `${styles.subRow ?? ''} ${styles.selectedRow ?? ''}`
                      : styles.subRow
                  }
                  // Any cell selects the row; keyboards use the usage button in it.
                  onClick={() => {
                    setSelected(candidate.sub);
                  }}
                >
                  <td>
                    <button
                      type="button"
                      className={styles.rowButton}
                      {...(candidate.sub === entry?.sub ? { 'aria-current': true } : {})}
                      onClick={() => {
                        setSelected(candidate.sub);
                      }}
                    >
                      {usageLine(name, candidate.sub, candidate.args, placeholder)}
                    </button>
                  </td>
                  <td>
                    {roleLabel(draft.entries[entryKey(candidate.sub)]?.role ?? candidate.role)}
                  </td>
                  <td>
                    {limitsSummary(
                      draft.entries[entryKey(candidate.sub)]?.limits ?? candidate.limits,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </SurfaceSection>
      ) : null}

      {entrySection}

      <ConfirmDialog
        open={removing}
        title={`Remove !${view.name}?`}
        message={`Its changes are forgotten and its names freed. If ${plugin} runs again, the command comes back with its defaults.${dirty ? ' Your unsaved changes are dropped too.' : ''}`}
        confirmLabel="Remove"
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => {
          remove.mutate({ key: view.key });
        }}
        onCancel={() => {
          setRemoving(false);
        }}
      />
    </Surface>
  );
}
