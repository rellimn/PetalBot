/**
 * Which flows start from which command entry, read from the flows list (`GET /api/flows`): a
 * flow uses an entry when one of its triggers is "Command used" pinned to that entry.
 */
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { useApi } from '@petalbot/ui-sdk';
import { api } from '../client.ts';

export interface FlowUse {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
}

const FlowList = z.looseObject({
  flows: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      enabled: z.boolean(),
      triggers: z.array(
        z.looseObject({
          type: z.string(),
          event: z.string().optional(),
          filter: z.record(z.string(), z.unknown()).optional(),
        }),
      ),
    }),
  ),
});

/** Flows by entry id; undefined while loading (or when the list can't be read). */
export function useFlowUses(): ReadonlyMap<string, readonly FlowUse[]> | undefined {
  const http = useApi();
  const [uses, setUses] = useState<ReadonlyMap<string, readonly FlowUse[]> | undefined>();
  const [version, setVersion] = useState(0);
  const refresh = () => {
    setVersion((current) => current + 1);
  };
  api.core.listsChanged.useEvent(refresh);
  api.commands.changed.useEvent(refresh);
  useEffect(() => {
    let live = true;
    http
      .get('/api/flows')
      .then((body) => {
        const parsed = FlowList.safeParse(body);
        if (!live || !parsed.success) return;
        const found = new Map<string, FlowUse[]>();
        for (const flow of parsed.data.flows) {
          const entries = new Set(
            flow.triggers.flatMap((trigger) =>
              trigger.type === 'event' &&
              trigger.event === 'commands.command' &&
              typeof trigger.filter?.commandId === 'string'
                ? [trigger.filter.commandId]
                : [],
            ),
          );
          for (const entry of entries) {
            found.set(entry, [
              ...(found.get(entry) ?? []),
              { id: flow.id, name: flow.name, enabled: flow.enabled },
            ]);
          }
        }
        setUses(found);
      })
      .catch(() => {
        // Mods who may only view still see the page; "Used by" just stays empty.
      });
    return () => {
      live = false;
    };
  }, [http, version]);
  return uses;
}
