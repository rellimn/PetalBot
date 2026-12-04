import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Flow, FlowContext } from '@petalbot/flows';
import { clearDraft, readDraft, useDraft, writeDraft } from '../src/flows/draft.ts';
import { FLOW_ID, catalog, detailOf, flow, step, text } from './flows-fixtures.ts';

const KEY = `petalbot.flow-draft.${FLOW_ID}`;

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('flow drafts', () => {
  it('round-trips through localStorage', () => {
    const draft = { base: 1000, flow: flow({ name: 'Draft' }) };
    writeDraft(FLOW_ID, draft);
    expect(localStorage.getItem(KEY)).not.toBeNull();
    expect(readDraft(FLOW_ID)).toEqual(draft);
    clearDraft(FLOW_ID);
    expect(readDraft(FLOW_ID)).toBeUndefined();
  });

  it('upgrades a version 1 draft', () => {
    const old: Record<string, unknown> = {
      ...flow(),
      schemaVersion: 1,
      trigger: { type: 'event', event: 'chat.message', major: 4, filter: {} },
    };
    delete old.triggers;
    localStorage.setItem(KEY, JSON.stringify({ base: 3, flow: old }));
    expect(readDraft(FLOW_ID)).toEqual({ base: 3, flow: flow() });
  });

  it('drops unparseable drafts', () => {
    localStorage.setItem(KEY, '{nope');
    expect(readDraft(FLOW_ID)).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ base: 'x', flow: {} }));
    expect(readDraft(FLOW_ID)).toBeUndefined();
    localStorage.setItem(
      KEY,
      JSON.stringify({ base: 1, flow: flow({ id: '01JZZZZZZZZZZZZZZZZZZZZZZZ' }) }),
    );
    expect(readDraft(FLOW_ID)).toBeUndefined();
  });

  it('survives a throwing localStorage', () => {
    const spies: { mockRestore: () => void }[] = [
      vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      }),
    ];
    spies.push(
      vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      }),
    );
    expect(() => {
      writeDraft(FLOW_ID, { base: 1, flow: flow() });
    }).not.toThrow();
    expect(readDraft(FLOW_ID)).toBeUndefined();
    spies.push(
      vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
        throw new Error('blocked');
      }),
    );
    expect(() => {
      clearDraft(FLOW_ID);
    }).not.toThrow();
    // Spies on localStorage outlive restoreAllMocks: undo them here.
    for (const spy of spies) spy.mockRestore();
  });
});

describe('useDraft', () => {
  const context: FlowContext = { catalog, flows: [], variables: [] };
  const stored = flow({ blocks: [step('rep1', 'chat.reply', { text: text('Hi') })] });

  it('is not dirty when only the key order differs', () => {
    const { result } = renderHook(() => useDraft(FLOW_ID, detailOf(stored), context));
    act(() => {
      result.current.start();
    });
    const reordered = Object.fromEntries(Object.entries(stored).reverse()) as unknown as Flow;
    act(() => {
      result.current.change(reordered);
    });
    expect(result.current.dirty).toBe(false);
    expect(localStorage.length).toBe(0);
    act(() => {
      result.current.change({ ...stored, name: 'Other' });
    });
    expect(result.current.dirty).toBe(true);
    expect(readDraft(FLOW_ID)?.flow.name).toBe('Other');
  });

  it('starts in memory with startNow', () => {
    const { result } = renderHook(() => useDraft(FLOW_ID, detailOf(stored), context, true));
    expect(result.current.draft?.flow.name).toBe(stored.name);
    expect(localStorage.length).toBe(0);
  });
});
