import { useEffect, useState } from 'react';
import type { CoreVariableInfo, TriggerFields } from '@petalbot/sdk';
import {
  Status,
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
import type { ArgSpec, CommandView, OwnCommand, Role } from '../model.ts';
import styles from '../panel.module.css';
import { DEFAULT_USAGE, argFields } from '../templates.ts';
import { ArgumentsCard, type ArgumentType } from './ArgumentsCard.tsx';
import type { FlowUse } from './flows.ts';
import { ROLE_OPTIONS, namesOf, omit } from './labels.ts';
import { LimitsCard } from './LimitsCard.tsx';
import { previewValues, valueGroups } from './values.ts';

type FieldType = TriggerFields[string][string]['type'];

/** The original arguments a change renames, retypes or removes. */
function changedArgs(before: readonly ArgSpec[], after: readonly ArgSpec[]): ArgSpec[] {
  return before.filter((arg) => {
    const now = after.find((candidate) => candidate.name === arg.name);
    return now?.type !== arg.type;
  });
}

/** What the usage reply's help says: when it goes out, and what it says when left empty. */
export const usageHelp = (usage: string): string =>
  `Sent when the arguments don't fit. Empty: ${DEFAULT_USAGE.replace('{usage}', usage)}`;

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

/** Editing one of your commands: basics, arguments, limits and the response. */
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
  const [draft, setDraft] = useState<OwnCommand>(command);
  const [aliases, setAliases] = useState(command.aliases.map((a) => `!${a}`).join(', '));
  const [confirming, setConfirming] = useState<string | undefined>(undefined);
  const [deleting, setDeleting] = useState(false);
  const update = api.commands.update.useMutation({ success: 'Saved' });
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
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(command) ||
    namesOf(aliases).join(',') !== command.aliases.join(',');
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  // A template using a value that doesn't exist would send broken text: no saving until fixed.
  const broken =
    (draft.response.kind === 'text' && unknownValues(draft.response.template, groups).length > 0) ||
    unknownValues(draft.usage ?? '', usageGroups).length > 0;

  const save = () => {
    setConfirming(undefined);
    update.mutate({ ...draft, aliases: namesOf(aliases) });
  };
  const trySave = () => {
    const changed = changedArgs(command.args, draft.args);
    const first = changed[0];
    if (first !== undefined && used.length > 0) {
      setConfirming(`${String(used.length)} flow(s) use the argument ${first.name}.`);
      return;
    }
    save();
  };

  return (
    <div className={styles.detail}>
      <Card
        title={`!${command.name}`}
        actions={
          <span className={styles.inline}>
            <span className={styles.muted}>On</span>
            <Switch
              label="On"
              checked={view.enabled}
              disabled={!canEdit}
              onCheckedChange={(enabled) => {
                setEnabled.mutate({ command: command.id, enabled });
              }}
            />
            {canEdit ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDeleting(true);
                }}
              >
                Delete
              </Button>
            ) : null}
          </span>
        }
      >
        <div className={styles.grid}>
          <Field label="Name">
            <Input
              disabled={!canEdit}
              value={draft.name}
              onChange={(event) => {
                setDraft({ ...draft, name: event.target.value.replace(/^!/, '').toLowerCase() });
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
        </div>
        {view.conflict === null ? null : (
          <Banner tone="warning">{`${view.conflict}: rename it to use it.`}</Banner>
        )}
      </Card>

      <ArgumentsCard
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
            <Field label="Usage reply" help={usageHelp(usage)}>
              <TemplateField
                value={draft.usage ?? ''}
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
            <p className={styles.muted}>{usageHelp(usage)}</p>
          )}
        </MoreOptions>
      </ArgumentsCard>

      <LimitsCard
        limits={draft.limits}
        disabled={!canEdit}
        onChange={(limits) => {
          setDraft({ ...draft, limits });
        }}
      />

      <Card title="Response">
        <div className={styles.form}>
          <div className={styles.segmented} role="group" aria-label="Response">
            <Button
              size="sm"
              variant={draft.response.kind === 'text' ? 'primary' : 'ghost'}
              aria-pressed={draft.response.kind === 'text'}
              disabled={!canEdit}
              onClick={() => {
                if (draft.response.kind !== 'text') {
                  setDraft({ ...draft, response: { kind: 'text', template: '' } });
                }
              }}
            >
              Text
            </Button>
            <Button
              size="sm"
              variant={draft.response.kind === 'flows' ? 'primary' : 'ghost'}
              aria-pressed={draft.response.kind === 'flows'}
              disabled={!canEdit}
              onClick={() => {
                setDraft({ ...draft, response: { kind: 'flows' } });
              }}
            >
              Handled by flows
            </Button>
          </div>
          {draft.response.kind === 'text' ? (
            canEdit ? (
              <Field label="Reply text">
                <TemplateField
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
              <div className={styles.form}>
                <span className={styles.label}>Reply text</span>
                <p className={styles.code}>{draft.response.template}</p>
              </div>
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
      </Card>

      {canEdit ? (
        <div className={styles.actions}>
          <Button variant="primary" loading={update.isPending} disabled={broken} onClick={trySave}>
            Save
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming !== undefined}
        title={`Change !${command.name}?`}
        message={confirming ?? ''}
        confirmLabel="Save anyway"
        onConfirm={save}
        onCancel={() => {
          setConfirming(undefined);
        }}
      />
      <ConfirmDialog
        open={deleting}
        title={`Delete !${command.name}?`}
        message={
          used.length > 0
            ? `${String(used.length)} flow(s) start from it; they get a problem to fix.`
            : 'The command is deleted.'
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
                if (result.ok) onDeleted();
              },
            },
          );
        }}
        onCancel={() => {
          setDeleting(false);
        }}
      />
    </div>
  );
}
