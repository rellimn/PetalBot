import type { ComponentType } from 'react';
import type { z } from 'zod';
import type { ContractShape, NoMembers, Role, SettingsOf } from '@petalbot/sdk';
import { isComponent } from './component.ts';
import type { IconComponent } from './components/icon.ts';
import type { OverlayConfigureProps, OverlayName } from './overlay.ts';

/** The sidebar groups a plugin page can declare, in sidebar order. */
export const PAGE_GROUPS = ['stream', 'chat', 'viewers', 'automation', 'misc', 'system'] as const;
/**
 * A sidebar group. Pages of dev-only plugins always show under Developer, which is why it isn't
 * one of these.
 */
export type PageGroup = (typeof PAGE_GROUPS)[number];

/** One tab of a page: its own URL `/p/<pluginId>/<page>/<tab>`. */
export interface PanelTab {
  /** One URL segment, e.g. `setup`. */
  readonly path: string;
  readonly title: string;
  readonly component: ComponentType;
}

interface PanelPageBase {
  /** URL segment(s) under `/p/<pluginId>/`, e.g. `quotes` or `quotes/history`. */
  readonly path: string;
  readonly title: string;
  readonly icon?: IconComponent;
  /** The sidebar group; default 'misc' (Miscellaneous). */
  readonly group?: PageGroup;
  /** Default 'owner'. */
  readonly minRole?: Role;
}

/**
 * A sidebar page. It renders one `component`, or `tabs` (at least two) under the page header:
 * the bare page URL shows the first tab, and the sidebar filter also finds the page by its tab
 * titles.
 */
export type PanelPage = PanelPageBase &
  (
    | { readonly component: ComponentType; readonly tabs?: never }
    | { readonly tabs: readonly PanelTab[]; readonly component?: never }
  );

type WidgetsOf<C> = C extends { widgets: infer W } ? W : NoMembers;
type ConfigSchemaOf<C, Id> = Id extends keyof WidgetsOf<C>
  ? WidgetsOf<C>[Id] extends { config: infer S extends z.ZodObject }
    ? S
    : undefined
  : undefined;

/** The widget ids a contract declares. */
export type WidgetId<C extends ContractShape> = keyof WidgetsOf<C> & string;
/** A widget instance's config as the component gets it: parsed with defaults (`{}` without config). */
export type WidgetConfig<C extends ContractShape, Id extends WidgetId<C>> =
  ConfigSchemaOf<C, Id> extends z.ZodObject ? z.output<ConfigSchemaOf<C, Id>> : NoMembers;
/** What a configure form saves: the config's input form. */
export type WidgetConfigInput<C extends ContractShape, Id extends WidgetId<C>> =
  ConfigSchemaOf<C, Id> extends z.ZodObject ? z.input<ConfigSchemaOf<C, Id>> : NoMembers;

export interface WidgetProps<C extends ContractShape, Id extends WidgetId<C>> {
  readonly config: WidgetConfig<C, Id>;
  /** Stable per placed instance; the same widget can be placed several times. */
  readonly instanceId: string;
}

/** Props of a widget's own configure form (replaces the generated one). */
export interface WidgetConfigureProps<C extends ContractShape, Id extends WidgetId<C>> {
  /** The current config, or undefined for a new or no longer valid instance. */
  readonly config: WidgetConfig<C, Id> | undefined;
  /** Validates against the contract's schema and stores the config; rejects with ApiError. */
  readonly save: (config: WidgetConfigInput<C, Id>) => Promise<void>;
  readonly cancel: () => void;
}

export interface PanelWidgetOptions<C extends ContractShape, Id extends WidgetId<C>> {
  readonly title: string;
  /** Shown in the "Add widget" list. */
  readonly description?: string;
  /** Default 'owner'. */
  readonly minRole?: Role;
  readonly component: ComponentType<WidgetProps<C, Id>>;
  readonly configure?: ComponentType<WidgetConfigureProps<C, Id>>;
}

export interface SettingsFormProps<C extends ContractShape = ContractShape> {
  /** The stored settings, parsed. */
  readonly values: z.output<SettingsOf<C>>;
  /** JSON Schema (zod input) of the settings, or null. */
  readonly schema: Readonly<Record<string, unknown>> | null;
  /** Merges `patch` into the stored values. Rejects with ApiError (`issues` for validation). */
  readonly save: (patch: Partial<z.input<SettingsOf<C>>>) => Promise<z.output<SettingsOf<C>>>;
}

export interface PanelOptions<C extends ContractShape> {
  readonly pages?: readonly PanelPage[];
  /** One entry per widget the contract declares. */
  readonly widgets?: { readonly [Id in WidgetId<C>]: PanelWidgetOptions<C, Id> };
  /** Replaces the generated settings form. */
  readonly settings?: ComponentType<SettingsFormProps<C>>;
  /** Overlays with their own configure form in the overlay manager. */
  readonly overlays?: {
    readonly [N in OverlayName<C>]?: {
      readonly configure: ComponentType<OverlayConfigureProps<C, N>>;
    };
  };
  /**
   * A platform plugin's setup section on System > Accounts (the manifest also sets
   * `petalbot.accounts`). Rendered inside a surface titled with the plugin's name; it renders
   * `SurfaceSection`s.
   */
  readonly accounts?: ComponentType;
  /**
   * Old page paths under `/p/<pluginId>/` that moved: the value is a page path of this plugin
   * (may include a tab, e.g. `currencies/balances`) or an absolute panel path (`/admin/accounts`).
   * Old URLs and pins land on the target.
   */
  readonly redirects?: Readonly<Record<string, string>>;
}

/** What the panel passes to a widget component at runtime. */
export interface RuntimeWidgetProps {
  readonly config: Readonly<Record<string, unknown>>;
  readonly instanceId: string;
}

export interface RuntimeConfigureProps {
  readonly config: Readonly<Record<string, unknown>> | undefined;
  readonly save: (config: Readonly<Record<string, unknown>>) => Promise<void>;
  readonly cancel: () => void;
}

/** What the panel passes to a custom settings form at runtime. */
export interface RuntimeSettingsProps {
  readonly values: Readonly<Record<string, unknown>>;
  readonly schema: Readonly<Record<string, unknown>> | null;
  readonly save: (
    patch: Readonly<Record<string, unknown>>,
  ) => Promise<Readonly<Record<string, unknown>>>;
}

export interface RuntimeOverlayConfigureProps {
  readonly value: Readonly<Record<string, unknown>> | undefined;
  readonly onChange: (next: Readonly<Record<string, unknown>>) => void;
  readonly issues: readonly z.core.$ZodIssue[];
  readonly disabled: boolean;
  readonly instanceId: string;
}

/** An overlay's configure form, from the plugin's panel bundle. */
export interface PanelOverlay {
  readonly name: string;
  /** The contract's config schema of this overlay. */
  readonly config: z.ZodObject;
  readonly configure: ComponentType<RuntimeOverlayConfigureProps>;
}

export interface PanelWidget {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly minRole?: Role;
  /** The contract's config schema for this widget, if it has one. */
  readonly config?: z.ZodObject;
  readonly component: ComponentType<RuntimeWidgetProps>;
  readonly configure?: ComponentType<RuntimeConfigureProps>;
}

export interface PanelDefinition {
  readonly kind: 'petalbot.panel';
  readonly pluginId: string;
  readonly pages: readonly PanelPage[];
  readonly widgets: readonly PanelWidget[];
  readonly settings?: ComponentType<RuntimeSettingsProps>;
  /** Overlay configure forms; absent when the plugin has none. */
  readonly overlays?: readonly PanelOverlay[];
  /** The platform section on System > Accounts. */
  readonly accounts?: ComponentType;
  /** Old page path -> new page path or absolute panel path. */
  readonly redirects: Readonly<Record<string, string>>;
}

/** The default export of a plugin's panel bundle. Throws when `widgets` differs from the contract. */
export function definePanel<const C extends ContractShape>(
  contract: C,
  options: PanelOptions<C>,
): PanelDefinition {
  const declared = contract.widgets ?? {};
  // The typed per-widget options can't be assigned to the runtime shape (strictFunctionTypes).
  const given = (options.widgets ?? {}) as Readonly<Record<string, object>>;
  for (const id of Object.keys(declared)) {
    if (!Object.hasOwn(given, id)) {
      throw new Error(
        `Widget "${id}" is declared in contract "${contract.id}" but definePanel has no entry for it`,
      );
    }
  }
  const widgets = Object.entries(given).map(([id, widget]): PanelWidget => {
    if (!Object.hasOwn(declared, id)) {
      throw new Error(
        `definePanel has widget "${id}", which contract "${contract.id}" does not declare`,
      );
    }
    const config = declared[id]?.config;
    return {
      id,
      ...(widget as unknown as Omit<PanelWidget, 'id' | 'config'>),
      ...(config ? { config } : {}),
    };
  });
  const declaredOverlays = contract.overlays ?? {};
  const overlays = Object.entries(
    (options.overlays ?? {}) as Readonly<Record<string, { readonly configure: unknown }>>,
  ).map(([name, overlay]): PanelOverlay => {
    const def = Object.hasOwn(declaredOverlays, name) ? declaredOverlays[name] : undefined;
    if (!def) {
      throw new Error(
        `definePanel has overlay "${name}", which contract "${contract.id}" does not declare`,
      );
    }
    return {
      name,
      config: def.config,
      configure: overlay.configure as ComponentType<RuntimeOverlayConfigureProps>,
    };
  });
  return {
    kind: 'petalbot.panel',
    pluginId: contract.id,
    pages: options.pages ?? [],
    widgets,
    ...(options.settings
      ? { settings: options.settings as unknown as ComponentType<RuntimeSettingsProps> }
      : {}),
    ...(overlays.length > 0 ? { overlays } : {}),
    ...(options.accounts ? { accounts: options.accounts } : {}),
    redirects: options.redirects ?? {},
  };
}

const PAGE_PATH = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;
const TAB_PATH = /^[a-z0-9-]+$/;
const WIDGET_ID = /^[a-z][a-z0-9-]*$/;

export { isComponent };
const isRole = (value: unknown): boolean =>
  value === undefined || value === 'owner' || value === 'mod';

/** Validates a bundle's default export; throws an Error that explains the problem. */
export function checkPanelDefinition(value: unknown, pluginId: string): PanelDefinition {
  const panel = (
    typeof value === 'object' && value !== null ? value : {}
  ) as Partial<PanelDefinition>;
  if (panel.kind !== 'petalbot.panel') {
    throw new Error('The panel bundle must default-export definePanel(...)');
  }
  if (panel.pluginId !== pluginId) {
    throw new Error(`The panel bundle belongs to "${String(panel.pluginId)}", not "${pluginId}"`);
  }
  // Annotated: Array.isArray widens readonly arrays to any[].
  const pages: readonly PanelPage[] = Array.isArray(panel.pages) ? panel.pages : [];
  const paths = new Set<string>();
  for (const page of pages) {
    if (!PAGE_PATH.test(page.path)) {
      throw new Error(`Invalid page path "${page.path}" (expected ${String(PAGE_PATH)})`);
    }
    if (paths.has(page.path)) throw new Error(`Duplicate page path "${page.path}"`);
    paths.add(page.path);
    checkPageContent(page);
    if (!isRole(page.minRole)) throw new Error(`Page "${page.path}" has an unknown minRole`);
    if (page.group !== undefined && !(PAGE_GROUPS as readonly string[]).includes(page.group)) {
      // A plugin built for a newer panel may name a group this one doesn't know: the page shows
      // under Miscellaneous instead of the whole panel failing.
      console.warn(
        `PetalBot: Page "${page.path}" of ${pluginId} has an unknown group "${page.group}"; it shows under Miscellaneous.`,
      );
    }
  }
  const widgets: readonly PanelWidget[] = Array.isArray(panel.widgets) ? panel.widgets : [];
  const ids = new Set<string>();
  for (const widget of widgets) {
    if (!WIDGET_ID.test(widget.id)) throw new Error(`Invalid widget id "${widget.id}"`);
    if (ids.has(widget.id)) throw new Error(`Duplicate widget id "${widget.id}"`);
    ids.add(widget.id);
    if (!isComponent(widget.component)) throw new Error(`Widget "${widget.id}" has no component`);
    if (!isRole(widget.minRole)) throw new Error(`Widget "${widget.id}" has an unknown minRole`);
    if (
      widget.config !== undefined &&
      typeof (widget.config as { safeParse?: unknown }).safeParse !== 'function'
    ) {
      throw new Error(`Widget "${widget.id}" has a config that is not a zod object`);
    }
    if (widget.configure !== undefined && !isComponent(widget.configure)) {
      throw new Error(`Widget "${widget.id}" has a configure entry that is not a component`);
    }
  }
  const overlays: readonly PanelOverlay[] = Array.isArray(panel.overlays) ? panel.overlays : [];
  for (const overlay of overlays) {
    if (!isComponent(overlay.configure)) {
      throw new Error(`Overlay "${overlay.name}" has a configure entry that is not a component`);
    }
  }
  if (panel.settings !== undefined && !isComponent(panel.settings)) {
    throw new Error('The custom settings form is not a component');
  }
  if (panel.accounts !== undefined && !isComponent(panel.accounts)) {
    throw new Error('The accounts section is not a component');
  }
  const redirects = checkRedirects(panel.redirects, pages);
  return (panel.redirects === redirects ? panel : { ...panel, redirects }) as PanelDefinition;
}

function checkPageContent(page: PanelPage): void {
  const tabs: unknown = page.tabs;
  if (tabs === undefined) {
    if (!isComponent(page.component)) throw new Error(`Page "${page.path}" has no component`);
    return;
  }
  if (page.component !== undefined) {
    throw new Error(`Page "${page.path}" has both a component and tabs`);
  }
  if (!Array.isArray(tabs) || tabs.length < 2) {
    throw new Error(`Page "${page.path}" needs at least two tabs`);
  }
  const seen = new Set<string>();
  for (const tab of tabs as readonly Partial<PanelTab>[]) {
    const path = String(tab.path);
    if (!TAB_PATH.test(path)) {
      throw new Error(
        `Invalid tab path "${path}" on page "${page.path}" (expected ${String(TAB_PATH)})`,
      );
    }
    if (seen.has(path)) throw new Error(`Duplicate tab path "${path}" on page "${page.path}"`);
    seen.add(path);
    if (!isComponent(tab.component)) {
      throw new Error(`Tab "${path}" of page "${page.path}" has no component`);
    }
  }
}

function checkRedirects(
  value: unknown,
  pages: readonly PanelPage[],
): Readonly<Record<string, string>> {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null) throw new Error('redirects is not an object');
  // Relative targets must land on a page (or a tab of one) of this plugin.
  const targets = new Set<string>();
  for (const page of pages) {
    targets.add(page.path);
    for (const tab of page.tabs ?? []) targets.add(`${page.path}/${tab.path}`);
  }
  for (const [from, to] of Object.entries(value)) {
    if (!PAGE_PATH.test(from)) {
      throw new Error(`Invalid redirect from "${from}" (expected ${String(PAGE_PATH)})`);
    }
    if (typeof to !== 'string' || !(to.startsWith('/') || PAGE_PATH.test(to))) {
      throw new Error(
        `Invalid redirect target for "${from}": a page path of this plugin or a panel path starting with /`,
      );
    }
    if (!to.startsWith('/') && (!targets.has(to) || Object.hasOwn(value, to))) {
      throw new Error(
        `Invalid redirect target "${to}" for "${from}": not a page or tab of this plugin, or itself a redirect`,
      );
    }
  }
  return value as Readonly<Record<string, string>>;
}
