/**
 * Flows that stop fitting: a block whose plugin is gone, whose member is no longer
 * offered, or whose contract major changed switches the flow off. A stopped plugin doesn't count.
 */
import { walkBlocks, type Catalog, type Flow } from '@petalbot/flows';

export interface PluginPresence {
  /** Ids of discovered plugins (running or not). */
  readonly discovered: ReadonlySet<string>;
  /** Discovered plugins whose code failed to load: their blocks are not judged. */
  readonly unloadable: ReadonlySet<string>;
}

interface Use {
  readonly label: string;
  readonly plugin: string;
  readonly member: string;
  readonly major: number;
  readonly kind: 'trigger' | 'step';
}

function usesOf(flow: Flow): Use[] {
  const uses: Use[] = [];
  for (const trigger of flow.triggers) {
    if (trigger.type !== 'event') continue;
    const dot = trigger.event.indexOf('.');
    uses.push({
      label: 'Trigger',
      plugin: trigger.event.slice(0, dot),
      member: trigger.event.slice(dot + 1),
      major: trigger.major,
      kind: 'trigger',
    });
  }
  walkBlocks(flow.blocks, (block) => {
    if (block.type === 'step') uses.push({ label: block.name, ...block.call, kind: 'step' });
  });
  return uses;
}

/** Why `flow` no longer fits the installed plugins, or undefined when it does. */
export function attentionOf(
  flow: Flow,
  catalog: Catalog,
  presence: PluginPresence,
): string | undefined {
  for (const use of usesOf(flow)) {
    if (presence.unloadable.has(use.plugin)) continue;
    if (!presence.discovered.has(use.plugin)) return `${use.label}: plugin ${use.plugin} is gone`;
    const id = `${use.plugin}.${use.member}`;
    const offered =
      use.kind === 'trigger'
        ? catalog.triggers.find((t) => t.id === id)
        : catalog.steps.find((s) => s.id === id);
    if (offered === undefined) {
      return `${use.label}: ${id} is no longer offered by plugin ${use.plugin}`;
    }
    if (offered.major !== use.major) {
      return `${use.label}: plugin ${use.plugin} changed its major version (${String(use.major)} -> ${String(offered.major)})`;
    }
  }
  return undefined;
}
