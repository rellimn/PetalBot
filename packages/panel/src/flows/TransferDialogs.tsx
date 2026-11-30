import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { walkBlocks, type Catalog, type Flow, type Reference } from '@petalbot/flows';
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  Field,
  Select,
  useApi,
  useToast,
  type SelectOption,
} from '@petalbot/ui-sdk';
import { useChoices } from '@petalbot/ui-sdk/host';
import { errorText } from '../plugins/actions.tsx';
import { exportFlows, flowsKeys, importFlows, type FlowList } from './api.ts';
import { refusal } from './TestRunDialog.tsx';
import styles from './flows.module.css';

const today = (): string => {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(now.getFullYear())}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

export function ExportDialog({
  list,
  initialFlows = [],
  onClose,
}: {
  readonly list: FlowList;
  /** Flows ticked when the dialog opens (Export... on a flow's row). */
  readonly initialFlows?: readonly string[];
  readonly onClose: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const [flows, setFlows] = useState<ReadonlySet<string>>(() => new Set(initialFlows));
  const [variables, setVariables] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const toggle = (set: ReadonlySet<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  const download = async () => {
    setBusy(true);
    try {
      const file = await exportFlows(api, { flows: [...flows], variables: [...variables] });
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `petalbot-flows-${today()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      onClose();
    } catch (error) {
      toast({ title: 'Exporting failed', description: errorText(error), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };
  const sorted = list.flows.toSorted((a, b) => a.name.localeCompare(b.name));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Export flows"
      description="Subflows and variables the flows use come along."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={flows.size + variables.size === 0}
            onClick={() => {
              void download();
            }}
          >
            Download
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        <fieldset className={styles.valuesGroup}>
          <legend>Flows and subflows</legend>
          {sorted.map((row) => (
            <Checkbox
              key={row.id}
              label={row.name}
              checked={flows.has(row.id)}
              onCheckedChange={(on) => {
                setFlows(toggle(flows, row.id, on));
              }}
            />
          ))}
        </fieldset>
        {list.variables.length > 0 ? (
          <fieldset className={styles.valuesGroup}>
            <legend>Variables</legend>
            {list.variables.map((variable) => (
              <Checkbox
                key={variable.id}
                label={`vars.${variable.name}`}
                checked={variables.has(variable.id)}
                onCheckedChange={(on) => {
                  setVariables(toggle(variables, variable.id, on));
                }}
              />
            ))}
          </fieldset>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Block names by id in the file's flows, for "used in ...". */
function blockNames(file: unknown): Map<string, string> {
  const names = new Map<string, string>();
  if (typeof file !== 'object' || file === null) return names;
  const flows = (file as { flows?: unknown }).flows;
  if (!Array.isArray(flows)) return names;
  for (const flow of flows as Flow[]) {
    if (!Array.isArray(flow.blocks)) continue;
    walkBlocks(flow.blocks, (block) => names.set(block.id, block.name));
  }
  return names;
}

export function ImportDialog({
  list,
  catalog,
  onClose,
}: {
  readonly list: FlowList;
  readonly catalog: Catalog;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<unknown>(undefined);
  const [missing, setMissing] = useState<readonly Reference[]>([]);
  const [bindings, setBindings] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const send = async (content: unknown, bound?: Readonly<Record<string, string>>) => {
    setBusy(true);
    try {
      const result = await importFlows(api, content, bound);
      if ('missing' in result) {
        setMissing(result.missing);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: flowsKeys.all });
      toast({
        title: `Imported ${count(result.created.flows.length, 'flow', 'flows')} and ${count(
          result.created.variables.length,
          'variable',
          'variables',
        )} (switched off)`,
        tone: 'success',
      });
      onClose();
    } catch (caught) {
      setError(refusal(caught));
    } finally {
      setBusy(false);
    }
  };

  const read = async (picked: File | undefined) => {
    setError(undefined);
    setMissing([]);
    setBindings({});
    if (picked === undefined) return;
    let content: unknown;
    try {
      content = JSON.parse(await picked.text());
    } catch {
      setFile(undefined);
      setError("This file isn't valid JSON.");
      return;
    }
    setFile(content);
    await send(content);
  };

  const names = blockNames(file);
  const ready = missing.length > 0 && missing.every((ref) => (bindings[ref.key] ?? '') !== '');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Import flows"
      description="Imported flows start switched off."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {missing.length > 0 ? (
            <Button
              variant="primary"
              loading={busy}
              disabled={!ready}
              onClick={() => {
                void send(file, bindings);
              }}
            >
              Import
            </Button>
          ) : null}
        </>
      }
    >
      <div className={styles.form}>
        <Field label="Flow file">
          <input
            aria-label="Flow file"
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              void read(event.target.files?.[0]);
            }}
          />
        </Field>
        {error === undefined ? null : <Banner tone="danger">{error}</Banner>}
        {missing.length > 0 ? (
          <>
            <p>This file uses things that aren't here. Pick a replacement for each:</p>
            {missing.map((ref) => (
              <Binding
                key={ref.key}
                reference={ref}
                list={list}
                catalog={catalog}
                usedIn={ref.where.map((id) =>
                  id === 'trigger' ? 'the trigger' : (names.get(id) ?? id),
                )}
                value={bindings[ref.key] ?? ''}
                onChange={(value) => {
                  setBindings({ ...bindings, [ref.key]: value });
                }}
              />
            ))}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

function Binding({
  reference,
  list,
  catalog,
  usedIn,
  value,
  onChange,
}: {
  readonly reference: Reference;
  readonly list: FlowList;
  readonly catalog: Catalog;
  readonly usedIn: readonly string[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const rpc = reference.kind === 'choice' ? reference.key.split(':')[1] : undefined;
  const choices = useChoices(rpc);
  let options: SelectOption[];
  switch (reference.kind) {
    case 'variable':
      options = list.variables.map((v) => ({ value: v.id, label: `vars.${v.name}` }));
      break;
    case 'subflow':
      options = list.flows
        .filter((row) => row.kind === 'subflow')
        .map((row) => ({ value: row.id, label: row.name }));
      break;
    case 'choice':
      options = [...(choices.data ?? [])];
      break;
    case 'block':
      options = catalog.steps.map((s) => ({ value: s.id, label: `${s.label} (${s.id})` }));
      break;
    case 'trigger':
      options = catalog.triggers.map((t) => ({ value: t.id, label: `${t.label} (${t.id})` }));
      break;
  }
  return (
    <div className={styles.settingField}>
      <Field
        label={`${reference.label} (${reference.kind})`}
        {...(usedIn.length > 0 ? { help: `used in ${usedIn.join(', ')}` } : {})}
      >
        <Select
          aria-label={`Replace ${reference.label}`}
          options={[{ value: '', label: 'Choose...' }, ...options]}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      </Field>
    </div>
  );
}
