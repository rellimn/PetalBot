import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import type { Catalog, Trigger, Variable } from '@petalbot/flows';
import { Button, Dialog, Field, Input, Select, useApi, useToast } from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import { createFlow, flowsKeys } from './api.ts';
import { writeDraft } from './draft.ts';
import { TriggerSelect } from './TriggerMenu.tsx';
import styles from './flows.module.css';

export function triggerChoice(trigger: Trigger | undefined): string {
  if (trigger === undefined) return '';
  return trigger.type === 'event' ? `event:${trigger.event}` : trigger.type;
}

/** The trigger a choice stands for; undefined when it needs a variable and there is none. */
export function triggerOf(
  choice: string,
  catalog: Catalog,
  variableId: string | undefined,
): Trigger | undefined {
  if (choice.startsWith('event:')) {
    const found = catalog.triggers.find((t) => t.id === choice.slice('event:'.length));
    return found && { type: 'event', event: found.id, major: found.major, filter: {} };
  }
  if (choice === 'schedule') return { type: 'schedule', everyMinutes: 10, onlyWhileLive: false };
  if (choice === 'manual') return { type: 'manual' };
  if (choice === 'variable' && variableId !== undefined) {
    return { type: 'variable', variable: variableId };
  }
  return undefined;
}

export function NewFlowDialog({
  kind,
  catalog,
  variables,
  onClose,
}: {
  readonly kind: 'flow' | 'subflow';
  readonly catalog: Catalog;
  readonly variables: readonly Variable[];
  readonly onClose: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  // As before the menu: the first trigger by plugin, then label (chat's "Chat message").
  const [choice, setChoice] = useState(() => {
    const first = catalog.triggers.toSorted(
      (x, y) => x.plugin.localeCompare(y.plugin) || x.label.localeCompare(y.label),
    )[0];
    return first === undefined ? 'manual' : `event:${first.id}`;
  });
  const [variableId, setVariableId] = useState(variables[0]?.id);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const sending = useRef(false);
  const title = kind === 'flow' ? 'New flow' : 'New subflow';

  const create = async (): Promise<void> => {
    if (sending.current) return;
    const trimmed = name.trim();
    if (trimmed === '') {
      setError('Give it a name.');
      return;
    }
    const trigger = kind === 'flow' ? triggerOf(choice, catalog, variableId) : undefined;
    if (kind === 'flow' && trigger === undefined) {
      setError('Create a variable first.');
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const saved = await createFlow(
        api,
        kind === 'flow'
          ? { kind, name: trimmed, triggers: trigger ? [trigger] : [], blocks: [] }
          : { kind, name: trimmed, inputs: [], outputs: [], blocks: [] },
      );
      void queryClient.invalidateQueries({ queryKey: flowsKeys.list });
      onClose();
      // A new flow opens straight in edit mode, on a draft of what was stored.
      writeDraft(saved.flow.id, { base: saved.updatedAt, flow: saved.flow });
      void navigate({
        to: '/flows/$flowId',
        params: { flowId: saved.flow.id },
        search: { edit: true },
      });
    } catch (caught) {
      toast({
        title: `Creating the ${kind} failed`,
        description: errorText(caught),
        tone: 'danger',
      });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={busy}>
            Create
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Field label="Name" {...(error === undefined ? {} : { error })}>
          <Input
            autoFocus
            value={name}
            maxLength={80}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        {kind === 'flow' ? (
          <Field label="Starts when">
            <TriggerSelect
              catalog={catalog}
              choice={choice}
              disabled={busy}
              onPick={(next) => {
                setChoice(next);
                setError(undefined);
              }}
            />
          </Field>
        ) : null}
        {kind === 'flow' && choice === 'variable' ? (
          <Field label="Variable">
            <Select
              options={variables.map((v) => ({ value: v.id, label: `vars.${v.name}` }))}
              value={variableId ?? ''}
              disabled={busy || variables.length === 0}
              onChange={(event) => {
                setVariableId(event.target.value);
              }}
            />
          </Field>
        ) : null}
      </form>
    </Dialog>
  );
}
