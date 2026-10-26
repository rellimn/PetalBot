/**
 * The variables plugins say they use (a command's reply reads `vars.deaths`), as labels like
 * `!deaths`. Memory only: plugins report again in their setup.
 */
export class PluginUses {
  readonly #reports = new Map<string, ReadonlyMap<string, readonly string[]>>();

  /** Replaces the plugin's previous report; an empty record clears it. */
  report(pluginId: string, uses: Readonly<Record<string, readonly string[]>>): void {
    const entries = Object.entries(uses).filter(([, labels]) => labels.length > 0);
    if (entries.length === 0) this.#reports.delete(pluginId);
    else this.#reports.set(pluginId, new Map(entries));
  }

  /** Every label that uses the variable, sorted and without duplicates. */
  usesOf(variableId: string): string[] {
    const labels = new Set<string>();
    for (const uses of this.#reports.values()) {
      for (const label of uses.get(variableId) ?? []) labels.add(label);
    }
    return [...labels].sort();
  }

  forget(pluginId: string): void {
    this.#reports.delete(pluginId);
  }
}
