import { useState } from 'react';
import type { CoreVariableInfo, CoreVariableValue } from '@petalbot/sdk';
import {
  Button,
  ConfirmButton,
  Numeric,
  Spinner,
  usePermission,
  useUser,
  type WidgetProps,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { variablesContract } from '../contract.ts';
import styles from '../panel.module.css';
import { SetValueDialog } from './SetValueDialog.tsx';

export const NOT_ALLOWED = "The owner hasn't allowed mods to change this";

/**
 * Whether the signed-in user may press buttons that change an item with a mods switch: owners,
 * mods with the item's edit `permission` (edit implies use), mods when the item allows them.
 */
export function useMayPress(
  modsMayUse: boolean | undefined,
  permission: 'core.editVariables' | 'core.editFlows',
): boolean {
  const user = useUser();
  return usePermission(permission) || (user.role === 'mod' && modsMayUse === true);
}

function shown(value: CoreVariableValue | undefined) {
  if (typeof value === 'number') return <Numeric>{value}</Numeric>;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return value ?? '';
}

/** One global variable with the buttons this widget's config ticks. */
export function ValueWidget({ config }: WidgetProps<typeof variablesContract, 'value'>) {
  const variables = api.core.variables.useQuery();
  const values = api.core.variableValues.useQuery({ ids: [config.variable] });
  const variable = variables.data?.find((candidate) => candidate.id === config.variable);
  const mayPress = useMayPress(variable?.modsMayUse, 'core.editVariables');
  if (variables.isPending) return <Spinner label="Loading the variable" />;
  if (variable === undefined) {
    return <p className={styles.muted}>This variable no longer exists</p>;
  }
  return (
    <div className={styles.widget}>
      <span className={styles.value}>{shown(values.data?.[variable.id]?.value)}</span>
      <Buttons
        variable={variable}
        current={values.data?.[variable.id]?.value}
        config={config}
        mayPress={mayPress}
      />
    </div>
  );
}

function Buttons({
  variable,
  current,
  config,
  mayPress,
}: {
  readonly variable: CoreVariableInfo;
  readonly current: CoreVariableValue | undefined;
  readonly config: WidgetProps<typeof variablesContract, 'value'>['config'];
  readonly mayPress: boolean;
}) {
  const add = api.core.addToVariable.useMutation({ error: `Could not change ${variable.name}` });
  const set = api.core.setVariable.useMutation({ error: `Could not set ${variable.name}` });
  const reset = api.core.resetVariable.useMutation({ error: `Could not reset ${variable.name}` });
  const [setting, setSetting] = useState(false);
  const blocked = mayPress ? {} : { disabled: true, title: NOT_ALLOWED };
  const amount = String(config.amount);
  const isNumber = variable.type === 'number';
  return (
    <div className={styles.actions}>
      {isNumber && config.plus ? (
        <Button
          size="sm"
          variant="primary"
          feedback="bounce"
          {...blocked}
          onClick={() => {
            add.mutate({ variable: variable.id, amount: config.amount });
          }}
        >
          {`+${amount}`}
        </Button>
      ) : null}
      {isNumber && config.minus ? (
        <Button
          size="sm"
          feedback="bounce"
          {...blocked}
          onClick={() => {
            add.mutate({ variable: variable.id, amount: -config.amount });
          }}
        >
          {`-${amount}`}
        </Button>
      ) : null}
      {config.set ? (
        <Button
          size="sm"
          {...blocked}
          onClick={() => {
            setSetting(true);
          }}
        >
          Set...
        </Button>
      ) : null}
      {config.reset ? (
        <ConfirmButton
          size="sm"
          confirmLabel="Confirm reset"
          loading={reset.isPending}
          loadingDelay={300}
          {...blocked}
          onConfirm={() => {
            reset.mutate({ variable: variable.id });
          }}
        >
          Reset
        </ConfirmButton>
      ) : null}
      {config.overlay === undefined ? null : <OverlayToggle instance={config.overlay} />}
      {setting ? (
        <SetValueDialog
          variable={variable}
          current={current}
          busy={set.isPending}
          onSave={(value) => {
            set.mutate(
              { variable: variable.id, value },
              {
                onSuccess: () => {
                  setSetting(false);
                },
              },
            );
          }}
          onClose={() => {
            setSetting(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** Show/Hide for one display overlay instance (mods may always use it). */
function OverlayToggle({ instance }: { readonly instance: string }) {
  const state = api.variables.overlayState.useQuery({ instance });
  const show = api.variables.showOverlay.useMutation({ error: 'Could not show the overlay' });
  const hide = api.variables.hideOverlay.useMutation({ error: 'Could not hide the overlay' });
  if (state.data === undefined) return null;
  // null = as configured; the widget can't know the config, so it offers Show.
  const isShown = state.data.shown === true;
  return (
    <Button
      size="sm"
      loading={show.isPending || hide.isPending}
      loadingDelay={300}
      onClick={() => {
        if (isShown) hide.mutate({ instance });
        else show.mutate({ instance });
      }}
    >
      {isShown ? 'Hide overlay' : 'Show overlay'}
    </Button>
  );
}
