import { useQuery } from '@tanstack/react-query';
import { useApi, useUser } from '@petalbot/ui-sdk';
import { flowsKeys, loadFlowSettings } from './api.ts';

/** The flow settings (`modsMayEdit`), shared by every flows and variables page. */
export function useFlowSettings() {
  const api = useApi();
  return useQuery({ queryKey: flowsKeys.settings, queryFn: () => loadFlowSettings(api) });
}

/** Edit rights: the owner, or mods while the owner allows it. */
export function useCanEditFlows(): boolean {
  const user = useUser();
  const settings = useFlowSettings();
  return user.role === 'owner' || settings.data?.modsMayEdit === true;
}
