import { useState } from 'react';
import { normalizeFlow, upgradeFlow, type Flow, type FlowContext } from '@petalbot/flows';
import { sameValue } from '@petalbot/ui-sdk';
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
  /** Starts a draft from the stored flow, in memory only. */
  start(): void;
  /**
   * Replaces the draft's flow (normalized: default bindings, names to ids). Stored while it
   * differs from the stored flow, removed when it doesn't.
   */
  change(flow: Flow): void;
  discard(): void;
  /** The draft differs from the stored flow (compared by value, not key order). */
  readonly dirty: boolean;
}

/**
 * The flow's draft. It lives in memory until it differs from the stored flow and only then in
 * localStorage, so leaving edit mode without changes leaves nothing behind. A stored draft equal
 * to the stored flow is dropped. `startNow`: begin with an in-memory draft when none is stored
 * (a new flow opened with `?edit`).
 */
export function useDraft(
  flowId: string,
  stored: FlowDetail,
  context: FlowContext,
  startNow = false,
): DraftState {
  const storedFlow = normalizeFlow(stored.flow, context).flow;
  const [draft, setDraft] = useState((): Draft | undefined => {
    const kept = readDraft(flowId);
    if (kept !== undefined && sameValue(normalizeFlow(kept.flow, context).flow, storedFlow)) {
      clearDraft(flowId);
    } else if (kept !== undefined) {
      return kept;
    }
    return startNow ? { base: stored.updatedAt, flow: storedFlow } : undefined;
  });
  return {
    draft,
    start: () => {
      setDraft({ base: stored.updatedAt, flow: storedFlow });
    },
    change: (flow) => {
      if (draft === undefined) return;
      const next = { base: draft.base, flow: normalizeFlow(flow, context).flow };
      setDraft(next);
      if (sameValue(next.flow, storedFlow)) clearDraft(flowId);
      else writeDraft(flowId, next);
    },
    discard: () => {
      setDraft(undefined);
      clearDraft(flowId);
    },
    dirty: draft !== undefined && !sameValue(draft.flow, storedFlow),
  };
}
