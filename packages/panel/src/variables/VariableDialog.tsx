import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Variable, VariableType } from '@petalbot/flows';
import {
  ApiError,
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  Select,
  useApi,
  useToast,
} from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import { createVariable, flowsKeys, saveVariable } from '../flows/api.ts';
import flowStyles from '../flows/flows.module.css';

const NAME = /^[a-zA-Z][a-zA-Z0-9]*$/;
const DEFAULTS: Readonly<Record<VariableType, number | string | boolean>> = {
  number: 0,
  text: '',
  yesno: false,
};

/** New variable, or changing one (its scope stays). */
export function VariableDialog({
  variable,
  onClose,
}: {
  readonly variable?: Variable;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(variable?.name ?? '');
  const [scope, setScope] = useState<Variable['scope']>(variable?.scope ?? 'global');
  const [type, setType] = useState<VariableType>(variable?.type ?? 'number');
  const [initial, setInitial] = useState<number | string | boolean>(variable?.default ?? 0);
  const [resetOnLive, setResetOnLive] = useState(variable?.resetOnLive ?? false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!NAME.test(name) || name.length > 40) {
      setError('Start with a letter; letters and digits only, at most 40.');
      return;
    }
    setBusy(true);
    try {
      const body = { name, scope, type, default: initial, resetOnLive };
      if (variable) await saveVariable(api, variable.id, body);
      else await createVariable(api, body);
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
          help="Flows use it as vars.<name>."
          {...(error === undefined ? {} : { error })}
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
          label="Reset when the stream goes live"
          checked={resetOnLive}
          onCheckedChange={setResetOnLive}
        />
      </div>
    </Dialog>
  );
}
