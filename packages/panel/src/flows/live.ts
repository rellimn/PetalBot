import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { TEMPLATE_PREVIEWS, useConnection, type FlowRunSummary } from '@petalbot/ui-sdk';
import { flowsKeys } from './api.ts';

/**
 * Keeps the flows queries fresh from the `flows` stream: changes refetch, runs update the run
 * lists in place. Drafts live outside the query cache, so a refetch never replaces one.
 */
export function useFlowsLive(): void {
  const connection = useConnection();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      connection.streamFlows((message) => {
        if (message.type === 'flows.changed') {
          void queryClient.invalidateQueries({ queryKey: flowsKeys.all });
          // Previews read variables and flows too (a renamed variable changes their warnings).
          void queryClient.invalidateQueries({ queryKey: TEMPLATE_PREVIEWS });
          return;
        }
        const { run } = message;
        queryClient.setQueryData<readonly FlowRunSummary[]>(flowsKeys.runs(run.flowId), (runs) => {
          if (runs === undefined) return runs;
          return runs.some((known) => known.id === run.id)
            ? runs.map((known) => (known.id === run.id ? run : known))
            : [run, ...runs];
        });
        if (run.status !== 'running') {
          void queryClient.invalidateQueries({ queryKey: flowsKeys.run(run.id) });
          void queryClient.invalidateQueries({ queryKey: flowsKeys.list });
        }
      }),
    [connection, queryClient],
  );
}
