import { useQuery } from '@tanstack/react-query';
import { localTimeZone } from '@petalbot/flows';
import { useApi, type Api } from '@petalbot/ui-sdk';

/** Instance-wide settings (System > Settings > General). */
export interface InstanceSettings {
  readonly timeZone: string;
}

export const instanceSettingsKey = ['instance', 'settings'] as const;

export const loadInstanceSettings = async (api: Api) =>
  (await api.get('/api/admin/settings')) as InstanceSettings;

export const saveInstanceSettings = async (api: Api, settings: InstanceSettings) =>
  (await api.put('/api/admin/settings', settings)) as InstanceSettings;

export function useInstanceSettings() {
  const api = useApi();
  return useQuery({ queryKey: instanceSettingsKey, queryFn: () => loadInstanceSettings(api) });
}

/** The zone times are read and shown in; the browser's until the settings arrive. */
export function useTimeZone(): string {
  return useInstanceSettings().data?.timeZone ?? localTimeZone();
}
