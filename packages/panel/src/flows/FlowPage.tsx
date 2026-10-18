import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { EmptyState, Spinner, useApi } from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import { flowsKeys, loadFlow } from './api.ts';
import { useFlowsLive } from './live.ts';
import styles from './flows.module.css';

export function FlowPage() {
  useFlowsLive();
  const api = useApi();
  const { flowId } = useParams({ from: '/flows/$flowId' });
  const flow = useQuery({ queryKey: flowsKeys.flow(flowId), queryFn: () => loadFlow(api, flowId) });
  if (flow.isPending) return <Spinner label="Loading the flow" />;
  if (flow.isError) {
    return <EmptyState title="The flow could not be loaded">{errorText(flow.error)}</EmptyState>;
  }
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/flows">Flows &gt;</Link>
        <h1>{flow.data.flow.name}</h1>
      </header>
    </div>
  );
}
