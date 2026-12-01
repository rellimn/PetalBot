import { describe, expect, it } from 'vitest';
import { defineContract } from '@petalbot/sdk';
import { definePanel, type PanelDefinition, type PluginInfo } from '@petalbot/ui-sdk';
import { buildNav, healthOf, pageKey, type NavSection } from '../src/shell/navigation.ts';
import { pluginInfo } from './harness.tsx';

const Page = () => null;
const commands = definePanel(defineContract({ id: 'commands', version: '1.0.0' }), {
  pages: [{ path: 'commands', title: 'Commands', group: 'chat', minRole: 'mod', component: Page }],
});
const hello = definePanel(defineContract({ id: 'hello', version: '1.0.0' }), {
  pages: [{ path: 'list', title: 'Hello', minRole: 'mod', component: Page }],
});
const counter = definePanel(defineContract({ id: 'counter', version: '1.0.0' }), {
  pages: [{ path: 'counters', title: 'Counters', group: 'chat', component: Page }],
});
const twitch = definePanel(defineContract({ id: 'twitch', version: '1.0.0' }), {
  pages: [
    { path: 'chatters', title: 'Chatters', group: 'system', minRole: 'mod', component: Page },
  ],
});
const currency = definePanel(defineContract({ id: 'currency', version: '1.0.0' }), {
  pages: [
    { path: 'balances', title: 'Balances', group: 'viewers', minRole: 'mod', component: Page },
    { path: 'currencies', title: 'Currencies', group: 'viewers', component: Page },
  ],
});

const map = <T extends { id: string }>(...items: T[]) =>
  new Map(items.map((item) => [item.id, item]));
const known = (...panels: PanelDefinition[]) =>
  new Map(panels.map((panel) => [panel.pluginId, panel]));

const allPlugins = map(
  pluginInfo('commands'),
  pluginInfo('hello'),
  pluginInfo('counter', { devOnly: true }),
  pluginInfo('twitch'),
  pluginInfo('currency'),
);
const allPanels = known(commands, hello, counter, twitch, currency);

function nav(overrides: Partial<Parameters<typeof buildNav>[0]> = {}) {
  return buildNav({
    plugins: allPlugins,
    known: allPanels,
    role: 'owner',
    pinned: [],
    openGroups: [],
    path: '/',
    filter: '',
    ...overrides,
  });
}

const labels = (section: NavSection | undefined) => section?.pages.map((page) => page.label);
const group = (sections: readonly NavSection[], id: string) =>
  sections.find((section) => section.id === id);

describe('buildNav', () => {
  it('puts pages into the core groups in order', () => {
    const { groups, dashboard } = nav();
    expect(dashboard).toBe(true);
    expect(groups.map((section) => section.id)).toEqual([
      'stream',
      'chat',
      'viewers',
      'automation',
      'misc',
      'developer',
      'system',
    ]);
    expect(groups.map((section) => section.label)).toEqual([
      'Stream',
      'Chat',
      'Viewers',
      'Automation',
      'Miscellaneous',
      'Developer',
      'System',
    ]);
    expect(labels(group(groups, 'stream'))).toEqual(['Overlays', 'Stream themes']);
    expect(labels(group(groups, 'chat'))).toEqual(['Commands']);
    expect(labels(group(groups, 'viewers'))).toEqual(['Balances', 'Currencies']);
    expect(labels(group(groups, 'automation'))).toEqual(['Flows', 'Variables']);
    expect(labels(group(groups, 'misc'))).toEqual(['Hello']);
    expect(labels(group(groups, 'developer'))).toEqual(['Counters']);
    expect(labels(group(groups, 'system'))).toEqual([
      'Accounts',
      'Chatters',
      'Events',
      'Logs',
      'Permissions',
      'Plugins',
      'Settings',
    ]);
    expect(group(groups, 'chat')?.pages[0]).toMatchObject({
      key: '/p/commands/commands',
      disabled: false,
      current: false,
      target: { to: '/p/$pluginId/$', params: { pluginId: 'commands', _splat: 'commands' } },
    });
    expect(group(groups, 'system')?.pages.at(-1)).toMatchObject({
      key: '/settings',
      target: { to: '/settings' },
    });
  });

  it('hides empty groups and owner pages from mods', () => {
    const { groups } = nav({ role: 'mod' });
    expect(groups.map((section) => section.id)).toEqual([
      'stream',
      'chat',
      'viewers',
      'automation',
      'misc',
      'system',
    ]);
    expect(labels(group(groups, 'system'))).toEqual(['Accounts', 'Chatters', 'Permissions']);
    expect(labels(group(groups, 'stream'))).toEqual(['Stream themes']);
    expect(labels(group(groups, 'viewers'))).toEqual(['Balances']);
    expect(nav({ plugins: new Map(), known: new Map() }).groups.map((s) => s.id)).toEqual([
      'stream',
      'automation',
      'system',
    ]);
  });

  it("opens stored groups and the current page's group", () => {
    const { groups } = nav({ path: '/flows/abc', openGroups: ['chat'] });
    expect(group(groups, 'automation')?.open).toBe(true);
    expect(group(groups, 'chat')?.open).toBe(true);
    expect(group(groups, 'stream')?.open).toBe(false);
    const current = groups.flatMap((section) => section.pages).filter((page) => page.current);
    expect(current.map((page) => page.label)).toEqual(['Flows']);
  });

  it('marks plugin pages current with a trailing segment', () => {
    const { groups } = nav({ path: '/p/currency/balances/c1' });
    expect(group(groups, 'viewers')?.pages.map((page) => page.current)).toEqual([true, false]);
    expect(group(groups, 'viewers')?.open).toBe(true);
  });

  it('resolves pins in pin order, greys stopped plugins, skips unknown pages', () => {
    const plugins = new Map(allPlugins);
    plugins.set('commands', pluginInfo('commands', { state: 'disabled', enabled: false }));
    const pins = [
      pageKey('commands', 'commands'),
      '/p/removed/page',
      '/flows',
      pageKey('currency', 'currencies'),
    ];
    const owner = nav({ plugins, pinned: pins, openGroups: ['pinned'], path: '/flows' });
    expect(owner.pinned).toMatchObject({ id: 'pinned', label: 'Pinned', open: true });
    expect(owner.pinned?.pages.map((page) => [page.label, page.disabled, page.current])).toEqual([
      ['Commands', true, false],
      ['Flows', false, true],
      ['Currencies', false, false],
    ]);
    expect(group(owner.groups, 'chat')?.pages[0]?.disabled).toBe(true);
    // A mod cannot see Currencies: the pin is skipped, not dropped.
    expect(labels(nav({ role: 'mod', pinned: pins }).pinned)).toEqual(['Commands', 'Flows']);
    expect(nav({ pinned: ['/p/removed/page'] }).pinned).toBeUndefined();
    // Pinned keeps its stored state even on a pinned page: its group shows the page anyway.
    expect(nav({ pinned: pins, openGroups: [], path: '/flows' }).pinned?.open).toBe(false);
  });

  it('filters by page and group labels', () => {
    const bySystem = nav({ filter: 'sys' });
    expect(bySystem.groups.map((section) => section.id)).toEqual(['system']);
    expect(group(bySystem.groups, 'system')?.open).toBe(true);
    expect(labels(group(bySystem.groups, 'system'))).toHaveLength(7);
    expect(bySystem.dashboard).toBe(false);

    const byPage = nav({ filter: ' THE ', pinned: ['/flows', '/admin/themes'] });
    expect(byPage.groups.map((section) => section.id)).toEqual(['stream']);
    expect(labels(group(byPage.groups, 'stream'))).toEqual(['Stream themes']);
    expect(labels(byPage.pinned)).toEqual(['Stream themes']);
    expect(byPage.pinned?.open).toBe(true);

    expect(nav({ filter: 'dash' }).dashboard).toBe(true);

    const none = nav({ filter: 'zzz', pinned: ['/flows'] });
    expect(none.groups).toEqual([]);
    expect(none.pinned).toBeUndefined();
    expect(none.dashboard).toBe(false);
  });

  it('finds Accounts by the name of a platform plugin', () => {
    const plugins = map(
      pluginInfo('twitch', { accounts: true, name: 'Twitch' }),
      pluginInfo('hello', { accounts: true, name: 'Hello', state: 'disabled', enabled: false }),
    );
    const byPlatform = nav({ plugins, known: new Map(), filter: 'twit' });
    expect(labels(group(byPlatform.groups, 'system'))).toEqual(['Accounts']);
    // A stopped platform still shows its section on Accounts, so its name finds it too.
    expect(
      labels(group(nav({ plugins, known: new Map(), filter: 'hell' }).groups, 'system')),
    ).toEqual(['Accounts']);
    expect(nav({ filter: 'twit' }).groups).toEqual([]);
  });

  it('Settings is current for /settings/commands', () => {
    const { groups } = nav({ path: '/settings/commands' });
    const current = groups.flatMap((section) => section.pages).filter((page) => page.current);
    expect(current.map((page) => page.key)).toEqual(['/settings']);
    expect(
      nav({ path: '/settingsx' })
        .groups.flatMap((s) => s.pages)
        .some((p) => p.current),
    ).toBe(false);
  });

  it('keeps pages of a plugin that is not loaded out of the groups', () => {
    const stopped: PluginInfo = pluginInfo('hello', { state: 'disabled', enabled: false });
    const { groups } = nav({ plugins: map(stopped), known: new Map() });
    expect(group(groups, 'misc')).toBeUndefined();
  });
});

describe('buildNav tabs and redirects', () => {
  const tabbed = definePanel(defineContract({ id: 'money', version: '1.0.0' }), {
    pages: [
      {
        path: 'currencies',
        title: 'Currencies',
        group: 'viewers',
        minRole: 'mod',
        tabs: [
          { path: 'balances', title: 'Balances', component: Page },
          { path: 'setup', title: 'Setup', component: Page },
        ],
      },
    ],
    redirects: { balances: 'currencies/balances', old: '/admin/logs' },
  });
  const input = {
    plugins: map(pluginInfo('money')),
    known: known(tabbed),
  };

  it('the filter "bal" finds a page through its tab title', () => {
    const { groups } = nav({ ...input, filter: 'bal' });
    expect(labels(group(groups, 'viewers'))).toEqual(['Currencies']);
  });

  it('a pin of a redirected key shows the target page under Pinned', () => {
    const { pinned } = nav({
      ...input,
      pinned: [
        pageKey('money', 'balances'),
        pageKey('money', 'old'),
        pageKey('money', 'currencies'),
      ],
    });
    // The old balances pin and the page's own pin are the same page: shown once.
    expect(pinned?.pages.map((page) => page.key)).toEqual([
      pageKey('money', 'currencies'),
      '/admin/logs',
    ]);
  });

  it('the current page is marked on a tab URL', () => {
    const { groups } = nav({ ...input, path: '/p/money/currencies/setup' });
    expect(group(groups, 'viewers')?.pages[0]?.current).toBe(true);
  });
});

describe('healthOf', () => {
  it('flags enabled plugins that failed or degraded', () => {
    expect(healthOf(map(pluginInfo('a'))).tone).toBe('ok');
    expect(healthOf(map(pluginInfo('a', { state: 'disabled', enabled: false }))).tone).toBe('idle');
    const health = healthOf(
      map(pluginInfo('a', { degraded: true }), pluginInfo('b', { state: 'failed', error: 'x' })),
    );
    expect(health.tone).toBe('danger');
    expect(health.problems.map((plugin) => plugin.id)).toEqual(['a', 'b']);
  });

  it('shows only degraded plugins as a warning, like the Plugins page', () => {
    expect(healthOf(map(pluginInfo('a', { degraded: true }))).tone).toBe('warning');
  });

  it('puts a page with a group this panel does not know under Miscellaneous', () => {
    const odd = definePanel(defineContract({ id: 'odd', version: '1.0.0' }), {
      pages: [
        {
          path: 'list',
          title: 'Odd page',
          minRole: 'mod',
          group: 'games' as never,
          component: Page,
        },
      ],
    });
    const nav = buildNav({
      plugins: map(pluginInfo('odd')),
      known: known(odd),
      role: 'owner',
      pinned: [],
      openGroups: [],
      path: '/',
      filter: '',
    });
    expect(
      nav.groups.find((group) => group.id === 'misc')?.pages.map((page) => page.label),
    ).toEqual(['Odd page']);
  });
});
