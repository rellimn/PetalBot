import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Variable, VariableType } from '@petalbot/flows';
import {
  ApiError,
  Banner,
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  Select,
  useApi,
  useToast,
  useUser,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import {
  createVariable,
  flowsKeys,
  saveVariable,
  setVariableModsMayUse,
  type FlowList,
} from '../flows/api.ts';
import flowStyles from '../flows/flows.module.css';

const NAME = /^[a-zA-Z][a-zA-Z0-9]*$/;
const NAME_ERROR = 'Start with a letter; letters and digits only, at most 40.';
const DEFAULTS: Readonly<Record<VariableType, number | string | boolean>> = {
  number: 0,
  text: '',
  yesno: false,
};

/** New variable, or changing one (its scope stays). */
export function VariableDialog({
  variable,
  defaultScope = 'global',
  onCreated,
  usedBy = [],
  modsMayUse: storedModsMayUse = true,
  onClose,
}: {
  readonly variable?: Variable;
  /** The stored mods switch of `variable` (new variables start with it on). */
  readonly modsMayUse?: boolean;
  /** The scope a new variable starts with. */
  readonly defaultScope?: Variable['scope'];
  /** Called with a new variable once it is created (before `onClose`). */
  readonly onCreated?: (variable: Variable) => void;
  /** Names of the flows using the variable (warned about on a type change). */
  readonly usedBy?: readonly string[];
  readonly onClose: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(variable?.name ?? '');
  const [scope, setScope] = useState<Variable['scope']>(variable?.scope ?? defaultScope);
  const [type, setType] = useState<VariableType>(variable?.type ?? 'number');
  const [initial, setInitial] = useState<number | string | boolean>(variable?.default ?? 0);
  const [resetOnLive, setResetOnLive] = useState(variable?.resetOnLive ?? false);
  const owner = useUser().role === 'owner';
  const [modsMayUse, setModsMayUse] = useState(storedModsMayUse);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const nameError = name !== '' && (!NAME.test(name) || name.length > 40) ? NAME_ERROR : undefined;
  const typeChanged = variable !== undefined && type !== variable.type;

  const submit = async () => {
    if (!NAME.test(name) || name.length > 40) {
      setError(NAME_ERROR);
      return;
    }
    setBusy(true);
    try {
      const body = { name, scope, type, default: initial, resetOnLive };
      let id: string;
      if (variable) {
        await saveVariable(api, variable.id, body);
        id = variable.id;
      } else {
        const created = await createVariable(api, body);
        id = created.id;
        // Known at once, so a flow that uses it right away has no "does not exist" problem.
        queryClient.setQueryData<FlowList>(flowsKeys.list, (list) =>
          list === undefined
            ? list
            : {
                ...list,
                variables: [
                  ...list.variables,
                  { ...created, usedBy: [], usedByPlugins: [], modsMayUse: true },
                ],
              },
        );
        onCreated?.(created);
      }
      // The switch is the owner's and stored on its own (not part of the definition).
      if (owner && modsMayUse !== storedModsMayUse) {
        await setVariableModsMayUse(api, id, modsMayUse);
      }
      void queryClient.invalidateQueries({ queryKey: flowsKeys.all });
      onClose();
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'validation') setError(caught.message);
      else
        toast({
          title: 'Saving the variable failed',
          description: errorText(caught),
          tone: 'danger',
        });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={variable ? `Change ${variable.name}` : 'New variable'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              void submit();
            }}
          >
            {variable ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <div className={flowStyles.form}>
        <Field
          label="Name"
          help="Letters and digits, starting with a letter (e.g. raidCount). Flows use it as vars.<name>."
          {...((error ?? nameError) === undefined ? {} : { error: error ?? nameError })}
        >
          <Input
            value={name}
            maxLength={40}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        <Field label="Scope">
          <Select
            options={[
              { value: 'global', label: 'Global: one value' },
              { value: 'viewer', label: 'Per viewer: one value for each viewer' },
            ]}
            value={scope}
            disabled={variable !== undefined}
            onChange={(event) => {
              setScope(event.target.value === 'viewer' ? 'viewer' : 'global');
            }}
          />
        </Field>
        <Field label="Type">
          <Select
            options={[
              { value: 'number', label: 'number' },
              { value: 'text', label: 'text' },
              { value: 'yesno', label: 'yes/no' },
            ]}
            value={type}
            onChange={(event) => {
              const next =
                event.target.value === 'text'
                  ? 'text'
                  : event.target.value === 'yesno'
                    ? 'yesno'
                    : 'number';
              setType(next);
              setInitial(DEFAULTS[next]);
            }}
          />
        </Field>
        {typeChanged ? (
          <Banner tone="warning">
            The value resets to the default.
            {usedBy.length > 0 ? <p>Used by: {usedBy.join(', ')}</p> : null}
          </Banner>
        ) : null}
        {type === 'yesno' ? (
          <Checkbox label="Starts as yes" checked={initial === true} onCheckedChange={setInitial} />
        ) : (
          <Field label="Default">
            <Input
              type={type === 'number' ? 'number' : 'text'}
              value={String(initial)}
              onChange={(event) => {
                setInitial(type === 'number' ? Number(event.target.value) : event.target.value);
              }}
            />
          </Field>
        )}
        <Checkbox
          label="Reset when the stream goes live (once per show, across platforms)"
          checked={resetOnLive}
          onCheckedChange={setResetOnLive}
        />
        <Checkbox
          label="Mods may use this from widgets"
          checked={modsMayUse}
          disabled={!owner}
          onCheckedChange={setModsMayUse}
        />
      </div>
    </Dialog>
  );
}
