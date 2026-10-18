import { useState } from 'react';
import { normalizeFlow, upgradeFlow, type Flow, type FlowContext } from '@petalbot/flows';
import type { FlowDetail } from './api.ts';

/** An edit in progress: the flow as edited, and the stored version it started from. */
export interface Draft {
  /** `updatedAt` of the stored flow the draft started from. */
  readonly base: number;
  readonly flow: Flow;
}

const keyOf = (flowId: string): string => `petalbot.flow-draft.${flowId}`;

// Drafts live in localStorage so they survive reloads; storage may be full or blocked.

export function readDraft(flowId: string): Draft | undefined {
  let text: string | null;
  try {
    text = localStorage.getItem(keyOf(flowId));
  } catch {
    return undefined;
  }
  if (text === null) return undefined;
  try {
    const value = JSON.parse(text) as { base?: unknown; flow?: unknown };
    // Only the shape: a draft may hold what isn't valid yet (an empty name, a bad input name).
    // Drafts written before a schema change are upgraded like stored flows.
    const flow = upgradeFlow(value.flow) as Partial<Flow> | null | undefined;
    if (
      typeof value.base === 'number' &&
      typeof flow === 'object' &&
      flow !== null &&
      flow.id === flowId &&
      Array.isArray(flow.blocks)
    ) {
      return { base: value.base, flow: flow as Flow };
    }
  } catch {
    // unparseable: dropped below
  }
  clearDraft(flowId);
  return undefined;
}

export function writeDraft(flowId: string, draft: Draft): void {
  try {
    localStorage.setItem(keyOf(flowId), JSON.stringify(draft));
  } catch {
    // The draft stays in memory for this page.
  }
}

export function clearDraft(flowId: string): void {
  try {
    localStorage.removeItem(keyOf(flowId));
  } catch {
    // nothing to clean up
  }
}

export interface DraftState {
  readonly draft: Draft | undefined;
  /** Starts a draft from the stored flow. */
  start(): void;
  /** Replaces the draft's flow (normalized: default bindings, names to ids). */
  change(flow: Flow): void;
  discard(): void;
  /** The draft differs from the stored flow. */
  readonly dirty: boolean;
}

export function useDraft(flowId: string, stored: FlowDetail, context: FlowContext): DraftState {
  const [draft, setDraft] = useState(() => readDraft(flowId));
  const keep = (next: Draft | undefined) => {
    setDraft(next);
    if (next === undefined) clearDraft(flowId);
    else writeDraft(flowId, next);
  };
  const storedFlow = normalizeFlow(stored.flow, context).flow;
  return {
    draft,
    start: () => {
      keep({ base: stored.updatedAt, flow: storedFlow });
    },
    change: (flow) => {
      if (draft === undefined) return;
      keep({ base: draft.base, flow: normalizeFlow(flow, context).flow });
    },
    discard: () => {
      keep(undefined);
    },
    dirty: draft !== undefined && JSON.stringify(draft.flow) !== JSON.stringify(storedFlow),
  };
}
