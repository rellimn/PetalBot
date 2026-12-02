import { Button, ConfirmButton, Spinner, type WidgetProps } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { variablesContract } from '../contract.ts';
import styles from '../panel.module.css';
import { NOT_ALLOWED, useMayPress } from './ValueWidget.tsx';

/** A button that runs one manual flow, as the person pressing it. */
export function RunFlowWidget({ config }: WidgetProps<typeof variablesContract, 'run-flow'>) {
  const flows = api.core.manualFlows.useQuery();
  const flow = flows.data?.find((candidate) => candidate.id === config.flow);
  const mayPress = useMayPress(flow?.modsMayUse, 'core.editFlows');
  const run = api.core.runFlow.useMutation({ error: 'Could not run the flow' });
  if (flows.isPending) return <Spinner label="Loading the flow" />;
  if (flow === undefined) return <p className={styles.muted}>This flow no longer exists</p>;
  // "Run" by default: the frame's title already names the flow.
  const label = config.label === '' ? 'Run' : config.label;
  const name = config.label === '' ? { 'aria-label': `Run ${flow.name}` } : {};
  const blocked = mayPress ? {} : { disabled: true, title: NOT_ALLOWED };
  const start = () => {
    run.mutate({ flow: flow.id });
  };
  return config.confirm ? (
    <ConfirmButton
      variant="primary"
      confirmLabel="Confirm run"
      loading={run.isPending}
      loadingDelay={300}
      {...blocked}
      {...name}
      onConfirm={start}
    >
      {label}
    </ConfirmButton>
  ) : (
    <Button
      variant="primary"
      loading={run.isPending}
      loadingDelay={300}
      {...blocked}
      {...name}
      onClick={start}
    >
      {label}
    </Button>
  );
}
