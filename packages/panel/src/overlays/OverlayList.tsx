import { Link } from '@tanstack/react-router';
import { SelectionList, usePlugins, type SelectionGroup } from '@petalbot/ui-sdk';
import type { OverlayInstance } from '../app/endpoints.ts';

/** Instances grouped by `plugin > overlay`, in creation order within a group. */
function groupsOf(instances: readonly OverlayInstance[]): [string, OverlayInstance[]][] {
  const groups = new Map<string, OverlayInstance[]>();
  for (const instance of instances) {
    const label = `${instance.pluginId} > ${instance.overlay}`;
    groups.set(label, [...(groups.get(label) ?? []), instance]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

export function OverlayList({
  instances,
  selected,
}: {
  readonly instances: readonly OverlayInstance[];
  readonly selected: string | undefined;
}) {
  const plugins = usePlugins();
  const groups: SelectionGroup[] = groupsOf(instances).map(([label, items]) => ({
    label,
    items: items.map((instance) => {
      const plugin = plugins.get(instance.pluginId);
      const running = plugin?.state === 'running';
      const name = plugin?.name ?? instance.pluginId;
      return {
        id: instance.id,
        label: instance.name,
        status: {
          tone: running ? 'ok' : 'idle',
          label: running ? `${name} is running` : `${name} is not running`,
        },
      };
    }),
  }));
  return (
    <SelectionList
      label="Overlay instances"
      filterLabel="Filter overlays"
      groups={groups}
      selected={selected}
      renderLink={(item, props) => (
        <Link to="/admin/overlays/$instanceId" params={{ instanceId: item.id }} {...props} />
      )}
    />
  );
}
