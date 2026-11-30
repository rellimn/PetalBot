import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import type { Variable, VariableType } from '@petalbot/flows';
import {
  ApiError,
  Banner,
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  NumberInput,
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
const NAME_ERROR = 'Use letters and digits, starting with a letter';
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
  /** undefined or NaN while the default number box doesn't hold a number. */
  const [initial, setInitial] = useState<number | string | boolean | undefined>(
    variable?.default ?? 0,
  );
  const [resetOnLive, setResetOnLive] = useState(variable?.resetOnLive ?? false);
  const owner = useUser().role === 'owner';
  const [modsMayUse, setModsMayUse] = useState(storedModsMayUse);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const sending = useRef(false);
  /** A variable this dialog created whose later steps failed: saving again updates it. */
  const [createdId, setCreatedId] = useState<string | undefined>(undefined);

  const defaultError =
    type === 'number' && (typeof initial !== 'number' || Number.isNaN(initial))
      ? 'Enter a number'
      : undefined;
  const nameError = name !== '' && (!NAME.test(name) || name.length > 40) ? NAME_ERROR : undefined;
  const typeChanged = variable !== undefined && type !== variable.type;

  const submit = async () => {
    if (sending.current || defaultError !== undefined || initial === undefined) return;
    if (name === '') {
      setError('Enter a name');
      return;
    }
    if (!NAME.test(name) || name.length > 40) {
      setError(NAME_ERROR);
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const body = { name, scope, type, default: initial, resetOnLive };
      const existing = variable?.id ?? createdId;
      let id: string;
      if (existing !== undefined) {
        await saveVariable(api, existing, body);
        id = existing;
      } else {
        const created = await createVariable(api, body);
        id = created.id;
        setCreatedId(created.id);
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
      title={variable ? `Edit ${variable.name}` : 'New variable'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            loading={busy}
            disabled={defaultError !== undefined}
          >
            {variable !== undefined || createdId !== undefined ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className={flowStyles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field
          label="Name"
          {...((error ?? nameError) === undefined ? {} : { error: error ?? nameError })}
        >
          <Input
            prefix="vars."
            autoFocus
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
            disabled={variable !== undefined || createdId !== undefined}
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
          <Field label="Default" {...(defaultError === undefined ? {} : { error: defaultError })}>
            {type === 'number' ? (
              <NumberInput
                value={typeof initial === 'number' ? initial : undefined}
                onChange={setInitial}
              />
            ) : (
              <Input
                value={typeof initial === 'string' ? initial : ''}
                onChange={(event) => {
                  setInitial(event.target.value);
                }}
              />
            )}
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
      </form>
    </Dialog>
  );
}
