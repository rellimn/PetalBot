import { describe, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { Choices, choice, defineContract, type FlowGroup, type NoMembers } from '@petalbot/sdk';
import {
  definePanel,
  type PageGroup,
  type SettingsFormProps,
  type WidgetConfigureProps,
  type WidgetProps,
} from '../src/panel.ts';
import type { OverlayConfigureProps } from '../src/overlay.ts';
import { icons } from '../src/index.ts';

const quotes = defineContract({
  id: 'quotes',
  version: '1.0.0',
  settings: z.object({ limit: z.number().int().default(10) }),
  rpc: { options: { kind: 'query', output: Choices, expose: { panel: 'mod' } } },
  widgets: {
    latest: {},
    one: { config: z.object({ quote: choice('quotes.options'), big: z.boolean().default(false) }) },
  },
});

function Latest({ config, instanceId }: WidgetProps<typeof quotes, 'latest'>) {
  expectTypeOf(config).toEqualTypeOf<NoMembers>();
  expectTypeOf(instanceId).toEqualTypeOf<string>();
  return null;
}
function One({ config }: WidgetProps<typeof quotes, 'one'>) {
  expectTypeOf(config).toEqualTypeOf<{ quote: string; big: boolean }>();
  return null;
}
function ConfigureOne({ config, save }: WidgetConfigureProps<typeof quotes, 'one'>) {
  expectTypeOf(config).toEqualTypeOf<{ quote: string; big: boolean } | undefined>();
  void save({ quote: 'a' });
  return null;
}
function Settings({ values, save }: SettingsFormProps<typeof quotes>) {
  expectTypeOf(values).toEqualTypeOf<{ limit: number }>();
  void save({ limit: 3 });
  // @ts-expect-error -- limit is a number
  void save({ limit: 'x' });
  return null;
}

describe('definePanel', () => {
  it('takes one entry per contract widget, typed props and a typed settings form', () => {
    definePanel(quotes, {
      pages: [
        { path: 'list', title: 'Quotes', icon: icons.Chat, minRole: 'mod', component: () => null },
      ],
      widgets: {
        latest: { title: 'Latest quote', component: Latest },
        one: { title: 'Quote', component: One, configure: ConfigureOne },
      },
      settings: Settings,
    });
  });

  it('rejects missing, unknown and mistyped widgets', () => {
    definePanel(quotes, {
      // @ts-expect-error -- one is missing
      widgets: { latest: { title: 'Latest', component: Latest } },
    });
    definePanel(quotes, {
      widgets: {
        latest: { title: 'Latest', component: Latest },
        one: { title: 'Quote', component: One },
        // @ts-expect-error -- not declared in the contract
        extra: { title: 'Extra', component: Latest },
      },
    });
    definePanel(quotes, {
      widgets: {
        // @ts-expect-error -- component props belong to another widget
        latest: { title: 'Latest', component: One },
        one: { title: 'Quote', component: One },
      },
    });
    definePanel(quotes, {
      // @ts-expect-error -- not a role
      pages: [{ path: 'list', title: 'Quotes', minRole: 'viewer', component: () => null }],
    });
    definePanel(quotes, {
      // @ts-expect-error -- developer is assigned from devOnly, not declared
      pages: [{ path: 'list', title: 'Quotes', group: 'developer', component: () => null }],
    });
    definePanel(quotes, {
      pages: [{ path: 'list', title: 'Quotes', group: 'chat', component: () => null }],
    });
  });
});

const shows = defineContract({
  id: 'shows',
  version: '1.0.0',
  overlays: {
    display: { config: z.object({ size: z.number().default(1) }), events: [], rpc: [] },
  },
});
function ConfigureDisplay({
  value,
  onChange,
  issues,
  disabled,
}: OverlayConfigureProps<typeof shows, 'display'>) {
  expectTypeOf(value).toEqualTypeOf<{ size?: number | undefined } | undefined>();
  expectTypeOf(disabled).toEqualTypeOf<boolean>();
  expectTypeOf(issues[0]?.message).toEqualTypeOf<string | undefined>();
  onChange({});
  // @ts-expect-error -- size is a number
  onChange({ size: 'big' });
  return null;
}

describe('OverlayConfigureProps', () => {
  it('OverlayConfigureProps has no save', () => {
    expectTypeOf<OverlayConfigureProps<typeof shows, 'display'>>().not.toHaveProperty('save');
    expectTypeOf<OverlayConfigureProps<typeof shows, 'display'>>().not.toHaveProperty('config');
  });
});

describe('definePanel overlay forms', () => {
  it('types configure props by the overlay config', () => {
    definePanel(shows, { overlays: { display: { configure: ConfigureDisplay } } });
    // @ts-expect-error -- the contract declares no overlay "nope"
    definePanel(shows, { overlays: { nope: { configure: ConfigureDisplay } } });
  });
});

describe('definePanel tabs and accounts', () => {
  it('takes tabs or a component, and an accounts component', () => {
    const plain = defineContract({ id: 'money', version: '1.0.0' });
    definePanel(plain, {
      accounts: () => null,
      pages: [
        {
          path: 'currencies',
          title: 'Currencies',
          tabs: [
            { path: 'balances', title: 'Balances', component: () => null },
            { path: 'setup', title: 'Setup', component: () => null },
          ],
        },
      ],
      redirects: { balances: 'currencies/balances' },
    });
    definePanel(plain, {
      pages: [
        // @ts-expect-error -- a page has a component or tabs, not both
        {
          path: 'x',
          title: 'X',
          component: () => null,
          tabs: [{ path: 'a', title: 'A', component: () => null }],
        },
      ],
    });
    definePanel(plain, {
      pages: [
        {
          path: 'x',
          title: 'X',
          // @ts-expect-error -- a tab needs a component
          tabs: [{ path: 'a', title: 'A', component: 'nope' }],
        },
      ],
    });
  });
});

describe('flow groups', () => {
  it('are all page groups', () => {
    expectTypeOf<FlowGroup>().toExtend<PageGroup>();
  });
});
