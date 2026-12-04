import { useEffect, useState } from 'react';
import type { CoreVariableInfo, TriggerFields } from '@petalbot/sdk';
import {
  ConfirmDialog,
  Field,
  Menu,
  MoreOptions,
  Notification,
  sameValue,
  SegmentedControl,
  Select,
  Status,
  Surface,
  SurfaceSection,
  Switch,
  Tag,
  PillField,
  PillText,
  pillPlainText,
  toast,
  unknownValues,
  type ValueGroup,
} from '@petalbot/ui-sdk';
import { argProblems } from '../argcheck.ts';
import { usageLine } from '../args.ts';
import { api } from '../client.ts';
import type { ArgSpec, CommandView, OwnCommand, Role } from '../model.ts';
import styles from '../panel.module.css';
import { DEFAULT_USAGE, argFields } from '../templates.ts';
import { ArgumentsSection, type ArgumentType } from './ArgumentsSection.tsx';
import { CommandBasics } from './CommandBasics.tsx';
import type { FlowUse } from './flows.ts';
import { ROLE_OPTIONS, omit } from './labels.ts';
import { LimitsSection, limitsBroken } from './LimitsSection.tsx';
import { namesProblems } from './names.ts';
import { previewValues, valueGroups } from './values.ts';

type FieldType = TriggerFields[string][string]['type'];

/** The original arguments a change renames, retypes or removes. */
function changedArgs(before: readonly ArgSpec[], after: readonly ArgSpec[]): ArgSpec[] {
  return before.filter((arg) => {
    const now = after.find((candidate) => candidate.name === arg.name);
    return now?.type !== arg.type;
  });
}

/** What the usage reply says when it is left empty. */
export const defaultUsage = (usage: string): string => DEFAULT_USAGE.replace('{usage}', usage);

/** A read-only text for mods: its label and the text as stored ("Custom" when overridden). */
export function ReadOnlyText({
  label,
  text,
  groups,
  changed = false,
}: {
  readonly label: string;
  readonly text: string;
  /** The values the text may use: they read as pills, as in the editor. */
  readonly groups: readonly ValueGroup[];
  readonly changed?: boolean;
}) {
  return (
    <div className={styles.form}>
      <span className={styles.readOnlyLabel}>
        <span className={styles.label}>{label}</span>
        {changed ? <Tag variant="outline">Custom</Tag> : null}
      </span>
      <p className={styles.readOnlyText}>
        <PillText text={text} groups={groups} />
      </p>
    </div>
  );
}

/** Save failures other than a taken name: a toast; the draft stays. */
export const saveFailed = (message?: string) => {
  toast({
    title: 'Could not save the command',
    ...(message === undefined ? {} : { description: message }),
    tone: 'danger',
  });
};

export function UsedBy({ flows }: { readonly flows: readonly FlowUse[] }) {
  if (flows.length === 0) return null;
  return (
    <p className={styles.muted}>
      Used by{' '}
      {flows.map((flow, index) => (
        <span key={flow.id}>
          {index > 0 ? ', ' : ''}
          <a href={`/flows/${flow.id}`}>{flow.name}</a>
        </span>
      ))}{' '}
      ({String(flows.length)} flow{flows.length === 1 ? '' : 's'})
    </p>
  );
}

/** Editing one of your commands: one surface with basics, arguments, limits and the response. */
export function OwnCommandEditor({
  view,
  command,
  canEdit,
  flows,
  variables,
  types,
  onDeleted,
  onDirty,
}: {
  readonly view: CommandView;
  readonly command: OwnCommand;
  readonly canEdit: boolean;
  /** Flows that start from this command; undefined while loading. */
  readonly flows: readonly FlowUse[] | undefined;
  readonly variables: readonly CoreVariableInfo[];
  readonly types: readonly ArgumentType[];
  readonly onDeleted: () => void;
  /** Told whenever the editor starts or stops holding unsaved changes. */
  readonly onDirty?: (dirty: boolean) => void;
}) {
  // The On switch saves at once, outside the draft: it never makes the editor dirty.
  const saved = omit(command, 'enabled');
  const [draft, setDraft] = useState<Omit<OwnCommand, 'enabled'>>(saved);
  // The reply text while "Handled by flows" is picked, so switching back brings it back.
  const [keptTemplate, setKeptTemplate] = useState(
    command.response.kind === 'text' ? command.response.template : '',
  );
  // The name the server said is taken, until it is gone from the form.
  const [taken, setTaken] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState<string | undefined>(undefined);
  const [deleting, setDeleting] = useState(false);
  const update = api.commands.update.useMutation({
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
  const remove = api.commands.remove.useMutation({ error: 'Could not delete the command' });
  const setEnabled = api.commands.setEnabled.useMutation({
    error: 'Could not switch the command',
  });

  const fieldType = (type: string): FieldType | undefined =>
    types.some((t) => t.id === type) ? { kind: 'text' } : undefined;
  const fields = argFields(draft.args, fieldType);
  const placeholder = (type: string) => types.find((t) => t.id === type)?.placeholder;
  const usage = usageLine(draft.name, null, draft.args, placeholder);
  const preview = previewValues(draft.name, fields);
  const groups = valueGroups(draft.name, fields, variables);
  const usagePreview = previewValues(
    draft.name,
    {},
    { problem: { kind: 'text' }, usage: { kind: 'text' } },
    { problem: 'Missing <user>.', usage },
  );
  const usageGroups = valueGroups(draft.name, {}, variables, {
    problem: { kind: 'text' },
    usage: { kind: 'text' },
  });
  const used = flows ?? [];
  const dirty = !sameValue(draft, saved);
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  const names = namesProblems(draft.name, draft.aliases, taken);
  // A template using a value that doesn't exist would send broken text: no saving until fixed.
  const broken =
    (draft.response.kind === 'text' && unknownValues(draft.response.template, groups).length > 0) ||
    unknownValues(draft.usage ?? '', usageGroups).length > 0;
  const argsBroken = argProblems(draft.args).length > 0;
  const blocked =
    names.name ??
    names.aliases ??
    (argsBroken ? 'Fix the arguments' : undefined) ??
    (limitsBroken(draft.limits) ? 'Fix the limits' : undefined) ??
    (broken ? 'Fix the unknown values in the texts' : undefined);

  /** True once stored; failures show by the field or as a toast (the mutation's handlers). */
  const save = async (): Promise<boolean> => {
    setConfirming(undefined);
    try {
      return (await update.mutateAsync({ ...draft, enabled: view.enabled })).ok;
    } catch {
      return false;
    }
  };
  const trySave = async (): Promise<boolean> => {
    const changed = changedArgs(command.args, draft.args);
    const first = changed[0];
    if (first !== undefined && used.length > 0) {
      // Asks first; the leave dialog's Save stays on the page for that question.
      setConfirming(`${String(used.length)} flow(s) use the argument ${first.name}.`);
      return false;
    }
    return await save();
  };

  return (
    <Surface
      title={`!${command.name}`}
      actions={
        <>
          <Switch
            label="On"
            checked={view.enabled}
            disabled={!canEdit}
            onCheckedChange={(enabled) => {
              setEnabled.mutate({ command: command.id, enabled });
            }}
          />
          {canEdit ? (
            <Menu
              label={`More actions for !${command.name}`}
              items={[
                {
                  label: 'Delete',
                  tone: 'danger',
                  onSelect: () => {
                    setDeleting(true);
                  },
                },
              ]}
            />
          ) : null}
        </>
      }
      {...(canEdit
        ? {
            save: {
              dirty,
              saving: update.isPending,
              ...(blocked === undefined ? {} : { blocked }),
              onSave: trySave,
              onDiscard: () => {
                setDraft(saved);
                setKeptTemplate(command.response.kind === 'text' ? command.response.template : '');
                setTaken(undefined);
              },
            },
          }
        : {})}
    >
      <SurfaceSection>
        <CommandBasics
          name={draft.name}
          aliases={draft.aliases}
          disabled={!canEdit}
          nameError={names.name}
          aliasesError={names.aliases}
          onName={(name) => {
            setDraft({ ...draft, name });
          }}
          onAliases={(aliases) => {
            setDraft({ ...draft, aliases });
          }}
        >
          <Field label="Who can use it">
            <Select
              disabled={!canEdit}
              value={draft.role}
              options={ROLE_OPTIONS}
              onChange={(event) => {
                setDraft({ ...draft, role: event.target.value as Role });
              }}
            />
          </Field>
        </CommandBasics>
        {view.conflict === null ? null : (
          <Notification tone="warning" title={`${view.conflict}.`}>
            Rename it to use it.
          </Notification>
        )}
      </SurfaceSection>

      <ArgumentsSection
        name={draft.name}
        args={draft.args}
        types={types}
        disabled={!canEdit}
        onChange={(args) => {
          setDraft({ ...draft, args });
        }}
      >
        <MoreOptions>
          {canEdit ? (
            <Field label="Usage reply">
              <PillField
                value={draft.usage ?? ''}
                placeholder={pillPlainText(defaultUsage(usage), usageGroups)}
                onChange={(text) => {
                  setDraft(text === '' ? omit(draft, 'usage') : { ...draft, usage: text });
                }}
                groups={usageGroups}
                samples={usagePreview.samples}
                types={usagePreview.types}
                strict
              />
            </Field>
          ) : (
            <ReadOnlyText
              label="Usage reply"
              text={draft.usage ?? defaultUsage(usage)}
              groups={usageGroups}
            />
          )}
        </MoreOptions>
      </ArgumentsSection>

      <LimitsSection
        limits={draft.limits}
        disabled={!canEdit}
        onChange={(limits) => {
          setDraft({ ...draft, limits });
        }}
      />

      <SurfaceSection title="Response">
        <div className={styles.form}>
          <SegmentedControl
            label="Response"
            value={draft.response.kind}
            disabled={!canEdit}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'flows', label: 'Handled by flows' },
            ]}
            onChange={(kind) => {
              if (kind === draft.response.kind) return;
              if (draft.response.kind === 'text') setKeptTemplate(draft.response.template);
              setDraft({
                ...draft,
                response:
                  kind === 'text' ? { kind: 'text', template: keptTemplate } : { kind: 'flows' },
              });
            }}
          />
          {draft.response.kind === 'text' ? (
            canEdit ? (
              <Field label="Reply text">
                <PillField
                  value={draft.response.template}
                  onChange={(template) => {
                    setDraft({ ...draft, response: { kind: 'text', template } });
                  }}
                  groups={groups}
                  samples={preview.samples}
                  types={preview.types}
                  rows={3}
                  strict
                />
              </Field>
            ) : (
              <ReadOnlyText label="Reply text" text={draft.response.template} groups={groups} />
            )
          ) : (
            <p className={styles.muted}>No text reply: flows react to "Command used".</p>
          )}
          <UsedBy flows={used} />
          {draft.response.kind === 'flows' && flows !== undefined && used.length === 0 ? (
            <span>
              <Status tone="warning">No flow uses this command</Status>
            </span>
          ) : null}
        </div>
      </SurfaceSection>

      <ConfirmDialog
        open={confirming !== undefined}
        title={`Change !${command.name}?`}
        message={confirming ?? ''}
        confirmLabel="Save anyway"
        onConfirm={() => {
          void save();
        }}
        onCancel={() => {
          setConfirming(undefined);
        }}
      />
      <ConfirmDialog
        open={deleting}
        title={`Delete !${command.name}?`}
        message={
          used.length > 0
            ? `${String(used.length)} flow(s) start from it; they get a problem to fix. This can't be undone.`
            : "Viewers can no longer use it. This can't be undone."
        }
        confirmLabel="Delete"
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => {
          remove.mutate(
            { id: command.id },
            {
              onSuccess: (result) => {
                setDeleting(false);
                if (!result.ok) return;
                toast({ title: `Deleted !${command.name}`, tone: 'success' });
                onDeleted();
              },
            },
          );
        }}
        onCancel={() => {
          setDeleting(false);
        }}
      />
    </Surface>
  );
}
