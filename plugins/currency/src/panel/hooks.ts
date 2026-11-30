/**
 * Hooks the currency pages share.
 */
import { useEffect, useState } from 'react';
import { api } from '../client.ts';

/** `text` once it stopped changing for `ms` (typing in a filter). */
export function useSettled(text: string, ms = 250): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(text);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [text, ms]);
  return settled;
}

/** Per platform: its label and marker color, from the chat connections. */
export function usePlatforms(): ReadonlyMap<string, { label: string; accent: string | null }> {
  const connections = api.chat.connections.useQuery();
  return new Map(
    (connections.data ?? []).map((connection) => [
      connection.platform,
      { label: connection.platformLabel, accent: connection.accent },
    ]),
  );
}
