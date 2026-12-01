import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineContract } from '@petalbot/sdk';
import { PAGE_GROUPS, checkPanelDefinition, definePanel } from '../src/panel.ts';

const contract = defineContract({
  id: 'quotes',
  version: '1.0.0',
  widgets: { w: {}, configured: { config: z.object({ size: z.number().default(1) }) } },
});
const Page = () => null;
const withOverlay = defineContract({
  id: 'shows',
  version: '1.0.0',
  overlays: {
    display: { config: z.object({ size: z.number().default(1) }), events: [], rpc: [] },
  },
});

describe('definePanel', () => {
  it('fills defaults, takes widget configs from the contract and passes checkPanelDefinition', () => {
    const panel = definePanel(contract, {
      pages: [{ path: 'list', title: 'Quotes', component: Page }],
      widgets: {
        w: { title: 'W', component: Page },
        configured: { title: 'C', component: Page },
      },
    });
    expect(panel).toEqual({
      kind: 'petalbot.panel',
      pluginId: 'quotes',
      pages: [{ path: 'list', title: 'Quotes', component: Page }],
      widgets: [
        { id: 'w', title: 'W', component: Page },
        {
          id: 'configured',
          title: 'C',
          component: Page,
          config: contract.widgets.configured.config,
        },
      ],
      redirects: {},
    });
    expect(checkPanelDefinition(panel, 'quotes')).toBe(panel);
  });

  it('refuses widgets that do not match the contract', () => {
    expect(() =>
      definePanel(contract, { widgets: { w: { title: 'W', component: Page } } } as never),
    ).toThrow(
      'Widget "configured" is declared in contract "quotes" but definePanel has no entry for it',
    );
    expect(() =>
      definePanel(contract, {
        widgets: {
          w: { title: 'W', component: Page },
          configured: { title: 'C', component: Page },
          extra: { title: 'X', component: Page },
        },
      } as never),
    ).toThrow('definePanel has widget "extra", which contract "quotes" does not declare');
  });

  it('explains what is wrong with a bundle export', () => {
    const cases: [unknown, string][] = [
      [undefined, 'must default-export definePanel'],
      [{ kind: 'petalbot.panel', pluginId: 'chat', pages: [], widgets: [] }, 'belongs to "chat"'],
      [
        definePanel(contract, {
          pages: [{ path: 'Bad Path', title: 'x', component: Page }],
          widgets: {
            w: { title: 'W', component: Page },
            configured: { title: 'C', component: Page },
          },
        }),
        'Invalid page path "Bad Path"',
      ],
      [
        definePanel(contract, {
          pages: [
            { path: 'a', title: 'A', component: Page },
            { path: 'a', title: 'B', component: Page },
          ],
          widgets: {
            w: { title: 'W', component: Page },
            configured: { title: 'C', component: Page },
          },
        }),
        'Duplicate page path "a"',
      ],
      [
        definePanel(contract, {
          widgets: {
            w: { title: 'W', component: 'nope' as never },
            configured: { title: 'C', component: Page },
          },
        }),
        'Widget "w" has no component',
      ],
      [
        definePanel(contract, {
          widgets: {
            w: { title: 'W', minRole: 'viewer' as never, component: Page },
            configured: { title: 'C', component: Page },
          },
        }),
        'Widget "w" has an unknown minRole',
      ],
      [
        {
          kind: 'petalbot.panel',
          pluginId: 'quotes',
          pages: [],
          widgets: [{ id: 'w', title: 'W', component: Page, config: {} }],
        },
        'Widget "w" has a config that is not a zod object',
      ],
      [
        {
          kind: 'petalbot.panel',
          pluginId: 'quotes',
          pages: [],
          widgets: [{ id: 'w', title: 'W', component: Page, configure: 'x' }],
        },
        'Widget "w" has a configure entry that is not a component',
      ],
    ];
    for (const [value, message] of cases) {
      expect(() => checkPanelDefinition(value, 'quotes')).toThrow(message);
    }
  });
});

describe('page groups', () => {
  const widgets = {
    w: { title: 'W', component: Page },
    configured: { title: 'C', component: Page },
  };

  it("keeps a page's group", () => {
    const panel = definePanel(contract, {
      pages: [{ path: 'list', title: 'Quotes', group: 'chat', component: Page }],
      widgets,
    });
    expect(panel.pages[0]?.group).toBe('chat');
    expect(checkPanelDefinition(panel, 'quotes')).toBe(panel);
  });

  it('keeps a panel whose page names an unknown group, with a warning', () => {
    // A plugin built for a newer panel may name a group this one doesn't know yet.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const panel = definePanel(contract, {
      pages: [{ path: 'list', title: 'Quotes', group: 'games' as never, component: Page }],
      widgets,
    });
    expect(() => checkPanelDefinition(panel, 'quotes')).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Page "list" of quotes has an unknown group "games"'),
    );
    warn.mockRestore();
  });

  it('lists the groups in sidebar order', () => {
    expect(PAGE_GROUPS).toEqual(['stream', 'chat', 'viewers', 'automation', 'misc', 'system']);
  });
});

describe('definePanel overlay forms', () => {
  it('keeps overlay configure forms', () => {
    const panel = definePanel(withOverlay, { overlays: { display: { configure: Page } } });
    expect(panel.overlays).toEqual([
      { name: 'display', config: withOverlay.overlays.display.config, configure: Page },
    ]);
    expect(checkPanelDefinition(panel, 'shows')).toBe(panel);
  });

  it('refuses a configure form for an undeclared overlay', () => {
    expect(() =>
      definePanel(withOverlay, {
        overlays: { nope: { configure: Page } } as never,
      }),
    ).toThrow('definePanel has overlay "nope", which contract "shows" does not declare');
  });

  it('explains a broken overlay form in a bundle', () => {
    const panel = definePanel(withOverlay, { overlays: { display: { configure: Page } } });
    expect(() =>
      checkPanelDefinition({ ...panel, overlays: [{ name: 'display', configure: 42 }] }, 'shows'),
    ).toThrow('Overlay "display" has a configure entry that is not a component');
  });
});

describe('definePanel tabs, redirects and accounts', () => {
  const plain = defineContract({ id: 'money', version: '1.0.0' });
  const Other = () => null;
  const tabbed = (tabs: unknown, extra: Record<string, unknown> = {}) => ({
    kind: 'petalbot.panel',
    pluginId: 'money',
    pages: [{ path: 'currencies', title: 'Currencies', tabs, ...extra }],
    widgets: [],
    redirects: {},
  });

  it('a page with tabs passes and keeps them in order', () => {
    const panel = definePanel(plain, {
      pages: [
        {
          path: 'currencies',
          title: 'Currencies',
          tabs: [
            { path: 'balances', title: 'Balances', component: Page },
            { path: 'setup', title: 'Setup', component: Other },
          ],
        },
      ],
      redirects: { balances: 'currencies/balances' },
    });
    const checked = checkPanelDefinition(panel, 'money');
    expect(checked.pages[0]?.tabs?.map((tab) => tab.path)).toEqual(['balances', 'setup']);
    expect(checked.redirects).toEqual({ balances: 'currencies/balances' });
  });

  it('tabs: fewer than two, a duplicate tab path, a tab path with a slash, a tab without component -> throws with the page path in the message', () => {
    const cases: unknown[] = [
      [{ path: 'a', title: 'A', component: Page }],
      [
        { path: 'a', title: 'A', component: Page },
        { path: 'a', title: 'B', component: Page },
      ],
      [
        { path: 'a/b', title: 'A', component: Page },
        { path: 'c', title: 'C', component: Page },
      ],
      [
        { path: 'a', title: 'A', component: Page },
        { path: 'c', title: 'C' },
      ],
    ];
    for (const tabs of cases) {
      expect(() => checkPanelDefinition(tabbed(tabs), 'money')).toThrow('"currencies"');
    }
  });

  it('a page with both component and tabs throws', () => {
    const tabs = [
      { path: 'a', title: 'A', component: Page },
      { path: 'b', title: 'B', component: Page },
    ];
    expect(() => checkPanelDefinition(tabbed(tabs, { component: Page }), 'money')).toThrow(
      '"currencies"',
    );
  });

  it('redirects: a key that is not a page path throws; a value that is neither a relative page path nor starts with / throws', () => {
    const base = { kind: 'petalbot.panel', pluginId: 'money', pages: [], widgets: [] };
    expect(() => checkPanelDefinition({ ...base, redirects: { 'Bad Key': 'x' } }, 'money')).toThrow(
      'Bad Key',
    );
    expect(() =>
      checkPanelDefinition({ ...base, redirects: { old: 'https://x.test' } }, 'money'),
    ).toThrow('old');
    expect(
      checkPanelDefinition({ ...base, redirects: { old: '/admin/accounts' } }, 'money').redirects,
    ).toEqual({ old: '/admin/accounts' });
    // Bundles built before redirects existed
    expect(checkPanelDefinition(base, 'money').redirects).toEqual({});
  });

  it('redirects: a relative target must name a page or page/tab of this plugin and must not be a redirect itself', () => {
    const tabs = [
      { path: 'balances', title: 'Balances', component: Page },
      { path: 'setup', title: 'Setup', component: Other },
    ];
    const withRedirects = (redirects: Record<string, string>) => ({
      ...tabbed(tabs),
      pages: [
        { path: 'currencies', title: 'Currencies', tabs },
        { path: 'history', title: 'History', component: Page },
      ],
      redirects,
    });
    expect(
      checkPanelDefinition(
        withRedirects({ a: 'currencies', b: 'currencies/setup', c: 'history' }),
        'money',
      ).redirects,
    ).toEqual({ a: 'currencies', b: 'currencies/setup', c: 'history' });
    expect(() => checkPanelDefinition(withRedirects({ old: 'missing' }), 'money')).toThrow('old');
    expect(() => checkPanelDefinition(withRedirects({ old: 'currencies/nope' }), 'money')).toThrow(
      'old',
    );
    expect(() => checkPanelDefinition(withRedirects({ old: 'history/x' }), 'money')).toThrow('old');
    expect(() => checkPanelDefinition(withRedirects({ a: 'b', b: 'a' }), 'money')).toThrow();
    expect(() => checkPanelDefinition(withRedirects({ a: 'a' }), 'money')).toThrow();
  });

  it('accounts that is not a component throws', () => {
    const base = { kind: 'petalbot.panel', pluginId: 'money', pages: [], widgets: [] };
    expect(() => checkPanelDefinition({ ...base, accounts: 'x' }, 'money')).toThrow('accounts');
    const panel = definePanel(plain, { accounts: Page });
    expect(checkPanelDefinition(panel, 'money').accounts).toBe(Page);
  });
});
