import { normalizeFlow, type Flow, type FlowContext } from '@petalbot/flows';

/** The first error that keeps a flow from running by hand, if any. */
export function firstFlowError(flow: Flow, context: FlowContext): string | undefined {
  return normalizeFlow(flow, context).problems.find((problem) => problem.severity === 'error')
    ?.message;
}
