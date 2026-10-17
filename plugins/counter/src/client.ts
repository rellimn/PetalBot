/**
 * The counter's panel client: one typed handle per RPC and event, `api.counter.<member>`.
 *
 * Runs in the panel. Created once at module scope: the React Compiler needs the hooks behind it
 * to be the same functions on every render (see docs/plugin-guide.md#10-watch-out-for). The
 * contract decides which RPCs are reads (`kind: 'query'`: useQuery) and which are writes
 * (useMutation). This definition decides, once for every component, how the reads stay fresh,
 * what the writes refetch and how their failures read; reads not listed here are plain queries.
 *
 * Guide: docs/plugin-guide.md#5-the-client.
 * Read next: src/panel.tsx.
 */
import { createPluginClient } from '@petalbot/ui-sdk';
import { counterContract } from './contract.ts';

export const api = createPluginClient(counterContract, {
  queries: {
    // `update` computes the new list from the event: no round trip per click. It must return
    // a new array (never mutate), because the cache and the React Compiler compare by reference
    // (see docs/plugin-guide.md#10-watch-out-for).
    'counter.list': {
      refreshOn: ['counter.listChanged'],
      update: {
        'counter.changed': (list, event) =>
          list.map((item) =>
            item.id === event.payload.counter ? { ...item, value: event.payload.value } : item,
          ),
      },
    },
    // The choices behind the widget's counter picker: refetched when counters come and go.
    'counter.options': { refreshOn: ['counter.listChanged'] },
    // One entry per input: `input` tells this entry's counter, so only its own events change it.
    'counter.get': {
      refreshOn: ['counter.listChanged'],
      update: {
        'counter.changed': (data, event, input) =>
          data !== null && event.payload.counter === input.counter
            ? { ...data, value: event.payload.value }
            : data,
      },
    },
  },
  mutations: {
    // Events already keep every view live (in every tab), so a click needs no extra refetch.
    // Without `invalidates`, a mutation refetches all of the counter's queries in this tab.
    //
    // The value is deliberately not optimistic: the server emits counter.changed before it
    // answers, so a click shown at once would be counted twice until the answer arrived. The
    // +step button bounces instead (src/panel.tsx), and the value follows within milliseconds.
    // For what usePending() is good for, see the chat widget.
    'counter.increment': { invalidates: [] },
    'counter.reset': { invalidates: [] },
  },
  // The toast text of each failure code, for every mutation that returns it. A component may
  // override it with `presentFailure` (see CounterRow in src/panel.tsx). Return undefined for
  // the reason's generic text.
  failures: {
    'counter-not-found': () => 'This counter no longer exists.',
  },
});
