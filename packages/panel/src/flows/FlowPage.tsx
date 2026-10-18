import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { normalizeFlow, type Catalog, type Problem } from '@petalbot/flows';
import { Banner, Button, EmptyState, Spinner, Switch, useApi, useToast } from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import { flowsKeys, loadFlow, setFlowEnabled, type FlowDetail, type FlowList } from './api.ts';
import { Canvas } from './Canvas.tsx';
import { useFlowsData } from './FlowsPage.tsx';
import { Inspector } from './Inspector.tsx';
import { useFlowsLive } from './live.ts';
import { useCanEditFlows } from './rights.ts';
import { contextOf } from './values.ts';
import styles from './flows.module.css';

const errorsOf = (problems: readonly Problem[]) => problems.filter((p) => p.severity === 'error');

export function FlowPage() {
  useFlowsLive();
  const api = useApi();
  const { flowId } = useParams({ from: '/flows/$flowId' });
  const { catalog, list } = useFlowsData();
  const detail = useQuery({
    queryKey: flowsKeys.flow(flowId),
    queryFn: () => loadFlow(api, flowId),
  });
  if (detail.isPending || catalog.isPending || list.isPending) {
    return <Spinner label="Loading the flow" />;
  }
  if (detail.isError || catalog.isError || list.isError) {
    return (
      <EmptyState title="The flow could not be loaded">
        {errorText(detail.error ?? catalog.error ?? list.error)}
      </EmptyState>
    );
  }
  return <FlowView key={flowId} detail={detail.data} catalog={catalog.data} list={list.data} />;
}

function FlowView({
  detail,
  catalog,
  list,
}: {
  readonly detail: FlowDetail;
  readonly catalog: Catalog;
  readonly list: FlowList;
}) {
  const canEdit = useCanEditFlows();
  const [selected, setSelected] = useState('trigger');
  const context = contextOf(catalog, list);
  // The checker runs here too, so problems and default bindings follow the catalog.
  const { flow, problems } = normalizeFlow(detail.flow, context);
  const names = new Map(list.flows.map((row) => [row.id, row.name]));
  const usedBy = list.flows.find((row) => row.id === flow.id)?.usedBy ?? [];

  let actions: ReactNode;
  if (flow.kind === 'subflow') {
    actions = (
      <span className={styles.usedBy}>
        <span className={styles.muted}>Used by</span>
        {usedBy.length === 0 ? (
          <span className={styles.muted}>no flow</span>
        ) : (
          usedBy.map((id) => (
            <Link key={id} to="/flows/$flowId" params={{ flowId: id }}>
              {names.get(id) ?? id}
            </Link>
          ))
        )}
      </span>
    );
  } else {
    actions = canEdit ? (
      <EnabledSwitch detail={detail} />
    ) : (
      <span className={styles.muted}>{detail.enabled ? 'On' : 'Off'}</span>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/flows" className={styles.back}>
          Flows &gt;
        </Link>
        <h1>{flow.name}</h1>
        {actions}
        {canEdit ? (
          <Button icon={Pencil} disabled>
            Edit
          </Button>
        ) : null}
      </header>
      {detail.attention === null ? null : (
        <Banner tone="warning">Needs attention: {detail.attention}</Banner>
      )}
      <div className={styles.editor}>
        <Canvas
          flow={flow}
          context={context}
          problems={problems}
          selected={selected}
          onSelect={setSelected}
        />
        <aside className={styles.side} aria-label="Selected step">
          <Inspector flow={flow} context={context} problems={problems} selected={selected} />
        </aside>
      </div>
    </div>
  );
}

function EnabledSwitch({ detail }: { readonly detail: FlowDetail }) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const broken = errorsOf(detail.problems).length > 0;
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setFlowEnabled(api, detail.flow.id, enabled),
    onSuccess: (next) => {
      queryClient.setQueryData(flowsKeys.flow(detail.flow.id), next);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: flowsKeys.list }),
    onError: (error) => {
      toast({ title: 'Switching the flow failed', description: errorText(error), tone: 'danger' });
    },
  });
  return (
    <span
      className={styles.setting}
      title={broken && !detail.enabled ? 'Fix the problems first' : undefined}
    >
      <Switch
        label="Flow on"
        checked={toggle.isPending ? toggle.variables : detail.enabled}
        disabled={(broken && !detail.enabled) || toggle.isPending}
        onCheckedChange={(next) => {
          toggle.mutate(next);
        }}
      />
      <span aria-hidden>{detail.enabled ? 'On' : 'Off'}</span>
    </span>
  );
}
