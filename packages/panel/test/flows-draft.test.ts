import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearDraft, readDraft, writeDraft } from '../src/flows/draft.ts';
import { FLOW_ID, flow } from './flows-fixtures.ts';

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
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => {
      writeDraft(FLOW_ID, { base: 1, flow: flow() });
    }).not.toThrow();
    expect(readDraft(FLOW_ID)).toBeUndefined();
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => {
      clearDraft(FLOW_ID);
    }).not.toThrow();
  });
});
