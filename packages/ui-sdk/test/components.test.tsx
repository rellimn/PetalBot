import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Banner,
  Button,
  ButtonLink,
  Checkbox,
  ConfirmButton,
  ConfirmDialog,
  ExpandChevron,
  Field,
  IconButton,
  icons,
  Input,
  Menu,
  MIN_ROOM_BELOW,
  Popover,
  fitsBelow,
  makeRoomBelow,
  Select,
  Spinner,
  Status,
  StatusDot,
  Switch,
  Tag,
  Toaster,
  toast,
  useToast,
} from '../src/index.ts';

describe('Button and IconButton', () => {
  it('renders a tertiary button', () => {
    render(<Button variant="tertiary">New command</Button>);
    expect(screen.getByRole('button', { name: 'New command' }).dataset.variant).toBe('tertiary');
  });

  it('icon buttons use 16 px glyphs in both sizes', () => {
    render(
      <>
        <IconButton label="Pin" icon={icons.Star} />
        <IconButton label="Pin small" icon={icons.Star} size="sm" />
      </>,
    );
    for (const name of ['Pin', 'Pin small']) {
      expect(screen.getByRole('button', { name }).querySelector('svg')?.getAttribute('width')).toBe(
        '16',
      );
    }
  });

  it('buttons with an icon use 16 px glyphs', () => {
    render(
      <Button icon={icons.Star} size="sm">
        Star
      </Button>,
    );
    expect(
      screen.getByRole('button', { name: 'Star' }).querySelector('svg')?.getAttribute('width'),
    ).toBe('16');
  });

  it('clicks, and is busy and disabled while loading', async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button variant="primary" icon={icons.Star} onClick={onClick}>
        Save
      </Button>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClick).toHaveBeenCalledOnce();
    rerender(
      <Button variant="primary" loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: /Save/ });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.dataset.variant).toBe('primary');
  });

  it('names icon buttons by their label', () => {
    render(<IconButton label="Reload" icon={icons.Star} />);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });
});

describe('ButtonLink', () => {
  it('is a link with the button look, also around a router link (asChild)', () => {
    render(
      <>
        <ButtonLink variant="tertiary" href="/p/currency/setup">
          Create a currency
        </ButtonLink>
        <ButtonLink asChild size="sm" icon={icons.Star}>
          <a href="/admin/plugins" data-router>
            Open Plugins
          </a>
        </ButtonLink>
      </>,
    );
    const plain = screen.getByRole('link', { name: 'Create a currency' });
    expect(plain.getAttribute('href')).toBe('/p/currency/setup');
    expect(plain.dataset.variant).toBe('tertiary');
    const routed = screen.getByRole('link', { name: 'Open Plugins' });
    // The child itself is the link: no wrapper, the button classes and the icon land on it.
    expect(routed.dataset.router).toBe('true');
    expect(routed.dataset.size).toBe('sm');
    expect(routed.className).toBe(plain.className);
    expect(routed.querySelector('svg')).not.toBeNull();
    expect(routed.parentElement?.tagName).not.toBe('A');
  });
});

describe('Button feedback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const spyAnimate = () =>
    vi
      .spyOn(HTMLElement.prototype, 'animate')
      .mockImplementation(() => ({ cancel: vi.fn() }) as unknown as Animation);

  it('bounces on every click when asked to', async () => {
    const animate = spyAnimate();
    render(<Button feedback="bounce">+1</Button>);
    await userEvent.click(screen.getByRole('button', { name: '+1' }));
    await userEvent.click(screen.getByRole('button', { name: '+1' }));
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it('bounces icon buttons too', async () => {
    const animate = spyAnimate();
    render(<IconButton label="Add" icon={icons.Star} feedback="bounce" />);
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(animate).toHaveBeenCalledOnce();
  });

  it('does not bounce by default or under reduced motion', async () => {
    const animate = spyAnimate();
    const { rerender } = render(<Button>Save</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(animate).not.toHaveBeenCalled();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query === '(prefers-reduced-motion: reduce)',
          media: query,
        }) as MediaQueryList,
    );
    rerender(<Button feedback="bounce">Save</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(animate).not.toHaveBeenCalled();
  });

  it('still runs the caller onClick with feedback', async () => {
    spyAnimate();
    const onClick = vi.fn();
    render(
      <Button feedback="bounce" onClick={onClick}>
        +1
      </Button>,
    );
    await userEvent.click(screen.getByRole('button', { name: '+1' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('delays the spinner but disables at once', () => {
    vi.useFakeTimers();
    render(
      <Button loading loadingDelay={300}>
        Reset
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Reset' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.querySelector('[class*="spinner"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(button.querySelector('[class*="spinner"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(button.querySelector('[class*="spinner"]')).not.toBeNull();
  });
});

describe('ConfirmButton', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const renderReset = () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmButton confirmLabel="Confirm reset" onConfirm={onConfirm}>
        Reset
      </ConfirmButton>,
    );
    return onConfirm;
  };

  it('asks for a second click before confirming', () => {
    vi.useFakeTimers();
    const onConfirm = renderReset();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    const armed = screen.getByRole('button', { name: 'Confirm reset' });
    expect(armed.dataset.variant).toBe('danger');
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.click(armed);
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });

  it('ignores a second click right after arming', () => {
    vi.useFakeTimers();
    const onConfirm = renderReset();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm reset' })).toBeTruthy();
  });

  it('ignores a held Enter key', () => {
    renderReset();
    const button = screen.getByRole('button');
    // fireEvent returns false when the default action (the button's activation) was prevented.
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key: ' ', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
  });

  it('disarms after the timeout, on blur and on Escape', () => {
    vi.useFakeTimers();
    const onConfirm = renderReset();
    const button = screen.getByRole('button');
    fireEvent.click(button);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(button.textContent).toBe('Reset');
    fireEvent.click(button);
    expect(button.textContent).toBe('Confirm reset');
    fireEvent.blur(button);
    expect(button.textContent).toBe('Reset');
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(button.textContent).toBe('Reset');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('tells screen readers that it is armed, also over an aria-label', () => {
    vi.useFakeTimers();
    render(
      <ConfirmButton aria-label="Reset Deaths" confirmLabel="Confirm reset" onConfirm={vi.fn()}>
        Reset
      </ConfirmButton>,
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Reset Deaths' }));
    expect(screen.getByRole('button', { name: 'Confirm reset' })).toBeTruthy();
    expect(status.textContent).toBe('Confirm reset: press again');
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(status.textContent).toBe('');
  });
});

describe('form controls', () => {
  it('wires labels, help and errors to the control', () => {
    render(
      <Field label="Volume" help="0 to 100" error="Too loud">
        <Input type="number" defaultValue={500} />
      </Field>,
    );
    const input = screen.getByLabelText('Volume');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = (input.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual(['0 to 100', 'Too loud']);
  });

  it('selects options, toggles switches and checkboxes', async () => {
    const onChange = vi.fn();
    function Controls() {
      const [on, setOn] = useState(false);
      const [checked, setChecked] = useState(false);
      return (
        <>
          <Field label="Mode">
            <Select
              options={[
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
              ]}
              defaultValue="dark"
              onChange={(event) => {
                onChange(event.target.value);
              }}
            />
          </Field>
          <Switch label="Enabled" checked={on} onCheckedChange={setOn} />
          <Checkbox label="Compact" checked={checked} onCheckedChange={setChecked} />
        </>
      );
    }
    render(<Controls />);
    await userEvent.selectOptions(screen.getByLabelText('Mode'), 'light');
    expect(onChange).toHaveBeenCalledWith('light');
    await userEvent.click(screen.getByRole('switch', { name: 'Enabled' }));
    expect(screen.getByRole('switch', { name: 'Enabled' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'Compact' }));
    expect(screen.getByRole('checkbox', { name: 'Compact' })).toHaveProperty('checked', true);
  });
});

describe('dialogs and menus', () => {
  it('only confirms after the required text was typed', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete plugin data?"
        message="This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        requireText="quotes"
        onConfirm={onConfirm}
        onCancel={() => undefined}
      />,
    );
    const confirm = screen.getByRole('button', { name: 'Delete' });
    expect(confirm).toHaveProperty('disabled', true);
    await userEvent.type(screen.getByLabelText('Type quotes to confirm'), 'quotes');
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('a busy confirm dialog stays open until its request ends', async () => {
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        busy
        title="Delete Greeter?"
        message="The flow is deleted."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => undefined}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    await userEvent.keyboard('{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('runs menu items', async () => {
    const onSelect = vi.fn();
    render(
      <Menu
        label="Actions for quotes"
        items={[
          { label: 'Reload', onSelect },
          { label: 'Delete data...', onSelect: () => undefined, tone: 'danger', disabled: true },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Actions for quotes' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reload' }));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('a disabled item shows its hint', async () => {
    render(
      <Menu
        label="Petals actions"
        items={[
          {
            label: 'Archive',
            onSelect: () => undefined,
            disabled: true,
            hint: 'Make another currency the default first',
          },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Petals actions' }));
    const item = screen.getByRole('menuitem', { name: /Archive/ });
    expect(item.textContent).toContain('Make another currency the default first');
    expect(item.getAttribute('aria-disabled')).toBe('true');
    // Named by the label alone, described by the hint.
    expect(screen.getByRole('menuitem', { name: 'Archive' })).toBe(item);
    const described = document.getElementById(item.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe('Make another currency the default first');
  });
});

describe('feedback', () => {
  it('shows toasts pushed with useToast and dismisses them', async () => {
    function Saver() {
      const toast = useToast();
      return (
        <Button
          onClick={() => {
            toast({ title: 'Saved', tone: 'success' });
          }}
        >
          Save
        </Button>
      );
    }
    render(
      <Toaster>
        <Saver />
      </Toaster>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Saved')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('shows toasts pushed with toast() from outside components, five at most', () => {
    render(
      <Toaster>
        <p>page</p>
      </Toaster>,
    );
    act(() => {
      for (let index = 1; index <= 6; index += 1) toast({ title: `Toast ${String(index)}` });
    });
    expect(screen.queryByText('Toast 1')).toBeNull();
    expect(screen.getByText('Toast 2')).toBeTruthy();
    expect(screen.getByText('Toast 6')).toBeTruthy();
  });

  it('drops toasts when the last Toaster unmounts', async () => {
    const first = render(
      <Toaster>
        <p>first</p>
      </Toaster>,
    );
    act(() => {
      toast({ title: 'Left over' });
    });
    first.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    render(
      <Toaster>
        <p>second</p>
      </Toaster>,
    );
    expect(screen.queryByText('Left over')).toBeNull();
  });

  it('keeps toasts across a StrictMode remount', async () => {
    act(() => {
      toast({ title: 'Early' });
    });
    render(
      <StrictMode>
        <Toaster>
          <p>strict</p>
        </Toaster>
      </StrictMode>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('Early')).toBeTruthy();
  });

  it('announces banners, dots and spinners', () => {
    render(
      <>
        <Banner tone="danger">Plugin crashed</Banner>
        <Banner tone="info">Reconnecting...</Banner>
        <StatusDot tone="danger" label="1 plugin failed" />
        <Spinner />
      </>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Plugin crashed');
    expect(screen.getAllByRole('status').map((element) => element.textContent)).toContain(
      'Reconnecting...',
    );
    expect(screen.getByRole('img', { name: '1 plugin failed' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeTruthy();
  });
});

describe('Button.module.css', () => {
  it('drops only the movement under reduced motion, not the color transitions', () => {
    const css = readFileSync(
      join(import.meta.dirname, '../src/components/Button.module.css'),
      'utf8',
    );
    const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
    const block = css.slice(start, css.indexOf('\n}', start));
    expect(block).toContain('transform: none');
    expect(block).not.toContain('transition: none');
    expect(block).toContain('background var(--pb-transition)');
  });
});

describe('Popover', () => {
  it('can be controlled', async () => {
    const changes: boolean[] = [];
    const { rerender } = render(
      <Popover
        trigger={<Button>Open</Button>}
        label="Values"
        open={false}
        onOpenChange={(next) => changes.push(next)}
      >
        <p>Inside</p>
      </Popover>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(changes).toEqual([true]);
    expect(screen.queryByText('Inside')).toBeNull();
    rerender(
      <Popover
        trigger={<Button>Open</Button>}
        label="Values"
        open
        onOpenChange={(next) => changes.push(next)}
      >
        <p>Inside</p>
      </Popover>,
    );
    expect(screen.getByText('Inside')).toBeTruthy();
  });

  it("fits below a field only with a usable popover's room under it", () => {
    const field = document.createElement('div');
    const at = (bottom: number) => {
      field.getBoundingClientRect = () => new DOMRect(500, bottom - 30, 300, 30);
      return fitsBelow(field);
    };
    expect(at(window.innerHeight - MIN_ROOM_BELOW)).toBe(true);
    expect(at(window.innerHeight - MIN_ROOM_BELOW + 1)).toBe(false);
    expect(fitsBelow(null)).toBe(false);
  });

  it('scrolls a field up just enough for a popover below it, and only when that makes the room', () => {
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    const field = document.createElement('div');
    scroller.append(field);
    document.body.append(scroller);
    const scrolled: number[] = [];
    scroller.scrollBy = ((options: ScrollToOptions) => {
      scrolled.push(options.top ?? 0);
    }) as typeof scroller.scrollBy;
    const open = (bottom: number, left: number) => {
      field.getBoundingClientRect = () => new DOMRect(0, bottom - 30, 300, 30);
      Object.defineProperties(scroller, {
        scrollHeight: { configurable: true, value: 1000 + left },
        clientHeight: { configurable: true, value: 1000 },
        scrollTop: { configurable: true, value: 0 },
      });
      makeRoomBelow(field, undefined);
    };
    const bottom = window.innerHeight - 200;
    open(bottom, 500);
    open(bottom, 100);
    open(window.innerHeight - 400, 500);
    scroller.remove();
    expect(scrolled).toEqual([160]);
  });

  it('opens below its field when told, right-aligned and never flipped', async () => {
    const placeFor = async (below: boolean) => {
      const field = document.createElement('div');
      document.body.append(field);
      field.getBoundingClientRect = () => new DOMRect(500, 100, 300, 30);
      const anchor = { current: field };
      const view = render(
        <Popover anchor={anchor} belowOf={anchor} below={below} side="left" label="Values" open>
          <p>Inside</p>
        </Popover>,
      );
      const content = await screen.findByRole('dialog', { name: 'Values' });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const place = `${String(content.getAttribute('data-side'))} ${String(content.getAttribute('data-align'))}`;
      view.unmount();
      field.remove();
      return place;
    };
    expect(await placeFor(true)).toBe('bottom end');
    expect(await placeFor(false)).toMatch(/^left /);
  });
});

describe('Select', () => {
  it('groups options that name a group', () => {
    render(
      <Select
        aria-label="Trigger"
        options={[
          { value: 'manual', label: 'Manually' },
          { value: 'stream.raid', label: 'Raid', group: 'stream' },
          { value: 'stream.follow', label: 'Follow', group: 'stream' },
        ]}
      />,
    );
    const select = screen.getByLabelText('Trigger');
    const group = select.querySelector('optgroup');
    expect(group?.label).toBe('stream');
    expect([...(group?.querySelectorAll('option') ?? [])].map((o) => o.textContent)).toEqual([
      'Raid',
      'Follow',
    ]);
    expect(select.querySelector(':scope > option')?.textContent).toBe('Manually');
  });
});

describe('ExpandChevron', () => {
  it('points left when closed and down when open', () => {
    const { container, rerender } = render(<ExpandChevron open={false} />);
    expect(container.querySelector('[data-icon="ChevronLeft"]')).not.toBeNull();
    rerender(<ExpandChevron open />);
    expect(container.querySelector('[data-icon="ChevronDown"]')).not.toBeNull();
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('16');
  });
});

describe('Status and Tag', () => {
  it('Status shows an icon and its text', () => {
    render(<Status tone="danger">Failed</Status>);
    expect(screen.getByText('Failed')).toBeTruthy();
  });

  it('Tag renders its text', () => {
    render(<Tag>Dev only</Tag>);
    expect(screen.getByText('Dev only')).toBeTruthy();
  });
});

describe('Field info and input affixes', () => {
  it('shows an info button next to the label', async () => {
    render(
      <Field label="Cooldown" info="Viewers wait this long between uses.">
        <Input />
      </Field>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'About Cooldown' }));
    expect(await screen.findByText('Viewers wait this long between uses.')).toBeTruthy();
  });

  it('keeps the label association', () => {
    render(
      <Field label="Cooldown" info="Viewers wait this long between uses.">
        <Input />
      </Field>,
    );
    expect(screen.getByLabelText('Cooldown').tagName).toBe('INPUT');
    expect(screen.getByRole('button', { name: 'About Cooldown' }).closest('label')).toBeNull();
  });

  it('shows a prefix and a unit', () => {
    render(
      <Field label="Cooldown" help="Per viewer">
        <Input prefix="!" unit="s" defaultValue="30" />
      </Field>,
    );
    const input = screen.getByLabelText<HTMLInputElement>('Cooldown');
    expect(input.value).toBe('30');
    expect(screen.getByText('!').getAttribute('aria-hidden')).toBe('true');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
    const description = ids.map((id) => document.getElementById(id)?.textContent).join(' ');
    expect(description).toContain('Per viewer');
    expect(description).toContain('s');
    expect(ids).toHaveLength(2);
    expect(input.closest('[data-affixed]')?.textContent).toContain('!');
  });
});

describe('Input.module.css', () => {
  it('a one-row text box is one line tall and grows with its text', () => {
    const css = readFileSync(
      join(import.meta.dirname, '../src/components/Input.module.css'),
      'utf8',
    );
    const start = css.indexOf(".textarea[rows='1']");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf('}', start));
    expect(block).toContain('min-height: var(--pb-control-height)');
    expect(block).toContain('field-sizing: content');
  });
});
