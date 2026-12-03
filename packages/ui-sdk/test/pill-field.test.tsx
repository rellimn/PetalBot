// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Field,
  PillField,
  type Api,
  type PillFieldProps,
  type TemplatePreview,
  type ValueGroup,
  unknownValues,
} from '../src/index.ts';
import { renderWithPetal } from './render.tsx';
import { ownerUser } from './fake-socket.ts';

const groups: ValueGroup[] = [
  {
    label: 'Trigger',
    crumb: 'Command',
    nodes: [
      {
        expr: 'message.user',
        key: 'user',
        label: 'User',
        type: { kind: 'viewer' },
        optional: false,
        children: [],
      },
      {
        expr: 'name',
        key: 'name',
        label: 'Name',
        type: { kind: 'text' },
        optional: false,
        children: [],
      },
    ],
  },
];

function apiReturning(preview: TemplatePreview) {
  const posts: { path: string; body: unknown }[] = [];
  const reject = () => Promise.reject(new Error('not in this test'));
  const api: Api = {
    get: reject,
    put: reject,
    patch: reject,
    delete: reject,
    post: (path, body) => {
      posts.push({ path, body });
      return Promise.resolve(preview);
    },
  };
  return { api, posts };
}

const ok: TemplatePreview = { text: 'Hi TestViewer!', warnings: [], errors: [] };

type Extra = Partial<Omit<PillFieldProps, 'value' | 'onChange'>>;

function Harness({
  initial,
  onChange,
  extra,
}: {
  initial: string;
  onChange: (text: string) => void;
  extra: Extra;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <PillField
        label="Reply"
        value={value}
        onChange={(text) => {
          setValue(text);
          onChange(text);
        }}
        groups={groups}
        samples={{ message: { user: { displayName: 'TestViewer' } } }}
        {...extra}
      />
      <button
        type="button"
        onClick={() => {
          setValue('Discarded');
        }}
      >
        Discard
      </button>
    </>
  );
}

function renderField(initial: string, extra: Extra = {}, preview: TemplatePreview = ok) {
  const onChange = vi.fn();
  const { api, posts } = apiReturning(preview);
  renderWithPetal(
    <Harness initial={initial} onChange={onChange} extra={extra} />,
    ownerUser,
    {},
    api,
  );
  const box = screen.getByRole('textbox', { name: 'Reply' });
  const view = EditorView.findFromDOM(box);
  if (view === null) throw new Error('no editor');
  return { onChange, posts, box, view };
}

/** A field whose value the test sets from outside, as a parent would. */
function renderControlled(initial: string) {
  const handle: { set: (text: string) => void } = { set: () => undefined };
  function Controlled() {
    const [value, setValue] = useState(initial);
    useEffect(() => {
      handle.set = setValue;
    }, []);
    return (
      <PillField label="Reply" value={value} onChange={setValue} groups={groups} samples={{}} />
    );
  }
  renderWithPetal(<Controlled />, ownerUser, {}, apiReturning(ok).api);
  const view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Reply' }));
  if (view === null) throw new Error('no editor');
  return {
    view,
    rerender: (text: string) => {
      act(() => {
        handle.set(text);
      });
    },
  };
}

const pick = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
  const picker = await screen.findByRole('dialog', { name: 'Values' });
  await userEvent.click(within(picker).getByRole('option', { name }));
};

describe('PillField', () => {
  it('shows the stored text, and an outside change, without reporting either', async () => {
    const { onChange, view } = renderField('Hi {message.user}!');
    expect(view.state.doc.toString()).toBe('Hi {message.user}!');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(view.state.doc.toString()).toBe('Discarded');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps an outside change out of the undo history', async () => {
    const { view } = renderField('Hi');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    const { undo } = await import('@codemirror/commands');
    expect(undo(view)).toBe(false);
    expect(view.state.doc.toString()).toBe('Discarded');
  });

  it('drops the undo history on an outside change, so undo cannot bring old text back', async () => {
    const { onChange, view } = renderField('Hi {name}!');
    view.dispatch({ changes: { from: 3, to: 9 }, userEvent: 'delete' });
    onChange.mockClear();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    const { undo } = await import('@codemirror/commands');
    expect(undo(view)).toBe(false);
    expect(view.state.doc.toString()).toBe('Discarded');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the caret where it was when an outside change only touches other text', () => {
    const { view, rerender } = renderControlled('Hi {name}, welcome');
    view.dispatch({ selection: { anchor: 2 } });
    rerender('Hi {name}, welcome back');
    expect(view.state.selection.main.head).toBe(2);
  });

  it('names a value by its breadcrumb', () => {
    const { box } = renderField('Hi {message.user}!');
    expect(box.textContent).toBe('Hi Command > User!');
  });

  it('inside a Field, the field names it and its help describes it', () => {
    renderWithPetal(
      <Field label="Usage reply" help="Sent when the arguments don't fit.">
        <PillField value="" onChange={() => undefined} groups={groups} samples={{}} />
      </Field>,
      ownerUser,
      {},
      apiReturning(ok).api,
    );
    const box = screen.getByRole('textbox', { name: 'Usage reply' });
    const help = screen.getByText("Sent when the arguments don't fit.");
    expect(box.getAttribute('aria-describedby')?.split(' ')).toContain(help.id);
  });

  it('inserts a picked value at the selection', async () => {
    const { onChange, view } = renderField('Hi you!');
    view.focus();
    view.dispatch({ selection: { anchor: 3, head: 6 } });
    await pick('Name');
    expect(onChange).toHaveBeenLastCalledWith('Hi {name}!');
  });

  it('offers functions: a random number and a pick, opening their popover', async () => {
    const { onChange } = renderField('Roll: ');
    await pick('Random number');
    expect(onChange).toHaveBeenLastCalledWith('Roll: {random 1 10}');
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'From' }));
    });
  });

  it('inserts at the end when the box was never focused', async () => {
    const { onChange } = renderField('Hi ');
    await pick('Name');
    expect(onChange).toHaveBeenLastCalledWith('Hi {name}');
  });

  it('stores a picked value as insertAs says', async () => {
    const { onChange } = renderField('', {
      insertAs: (expr) => (expr === 'name' ? 'trigger.name' : expr),
    });
    await pick('Name');
    expect(onChange).toHaveBeenLastCalledWith('{trigger.name}');
  });

  it('undoes an inserted value in one step', async () => {
    const { view } = renderField('Hi ');
    await pick('Name');
    const { undo } = await import('@codemirror/commands');
    undo(view);
    expect(view.state.doc.toString()).toBe('Hi ');
  });

  it('has no Insert value when read only, and takes no edits', () => {
    const { view } = renderField('Hi {message.user}', { readOnly: true });
    expect(screen.queryByRole('button', { name: 'Insert value' })).toBeNull();
    expect(view.state.readOnly).toBe(true);
  });

  it('previews the template', async () => {
    const { posts } = renderField('Hi {message.user}!');
    expect(await screen.findByText('Preview: Hi TestViewer!', {}, { timeout: 2000 })).toBeTruthy();
    expect(posts[0]).toEqual({
      path: '/api/flows/preview',
      body: {
        template: 'Hi {message.user}!',
        samples: { message: { user: { displayName: 'TestViewer' } } },
      },
    });
  });

  it('sends the value types with the preview', async () => {
    const { posts } = renderField('At {t}', { samples: { t: 1 }, types: { t: { kind: 'time' } } });
    await waitFor(
      () => {
        expect(posts[0]?.body).toEqual({
          template: 'At {t}',
          samples: { t: 1 },
          types: { t: { kind: 'time' } },
        });
      },
      { timeout: 2000 },
    );
  });

  it('shows template errors instead of the preview', async () => {
    renderField(
      '{oops',
      {},
      {
        text: '',
        warnings: [],
        errors: [{ message: 'Unclosed {', start: 0, end: 1 }],
      },
    );
    expect(await screen.findByText('Unclosed {', {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.queryByText(/^Preview:/)).toBeNull();
  });
});

describe('strict pill fields', () => {
  it('names an unknown value and the values there are, and marks its pill', () => {
    const { box } = renderField('{nope} hi {name}', { strict: true });
    expect(screen.getByRole('alert').textContent).toBe(
      'Unknown value {nope}. Values: message.user, name.',
    );
    const danger = [...box.querySelectorAll('[data-danger]')].map((pill) => pill.textContent);
    expect(danger).toEqual(['nope']);
  });

  it('shows only the unknown value, not the preview saying it is missing', async () => {
    renderField(
      '{nope}',
      { strict: true },
      { text: '', warnings: ['nope is missing'], errors: [] },
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByText('nope is missing')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('pill popover', () => {
  it('opens by itself after inserting a value with formats, Add format focused', async () => {
    renderField('Hi ');
    await pick('Name');
    const popover = await screen.findByRole('dialog', { name: 'Command > Name' });
    expect(document.activeElement).toBe(
      within(popover).getByRole('button', { name: 'Add format' }),
    );
  });

  it('edits the value in place', async () => {
    const { onChange, view } = renderField('Hi {name}!');
    view.focus();
    view.dispatch({ selection: { anchor: 3, head: 9 } });
    await userEvent.keyboard('{Enter}');
    const popover = await screen.findByRole('dialog', { name: 'Command > Name' });
    await userEvent.click(within(popover).getByRole('button', { name: 'Add format' }));
    const menu = await screen.findByRole('dialog', { name: 'Formats' });
    await userEvent.click(within(menu).getByRole('option', { name: 'Uppercase' }));
    expect(onChange).toHaveBeenLastCalledWith('Hi {name | upper}!');
  });

  it('removes the value', async () => {
    const { onChange, box } = renderField('Hi {name}!');
    const pill = [...box.querySelectorAll('span')].find(
      (span) => span.textContent === 'Command > Name',
    );
    if (pill === undefined) throw new Error('no pill');
    await userEvent.click(pill);
    const popover = await screen.findByRole('dialog', { name: 'Command > Name' });
    await userEvent.click(within(popover).getByRole('button', { name: 'Remove' }));
    expect(onChange).toHaveBeenLastCalledWith('Hi !');
    expect(screen.queryByRole('dialog', { name: 'Command > Name' })).toBeNull();
  });

  it('opens no popover when read only', async () => {
    const { box } = renderField('Hi {name}!', { readOnly: true });
    const pill = [...box.querySelectorAll('span')].find(
      (span) => span.textContent === 'Command > Name',
    );
    if (pill === undefined) throw new Error('no pill');
    await userEvent.click(pill);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('unknownValues', () => {
  const tree: ValueGroup[] = [
    {
      label: 'Values',
      nodes: [
        {
          expr: 'user',
          key: 'user',
          type: { kind: 'viewer' },
          optional: false,
          children: [
            {
              expr: 'user.displayName',
              key: 'displayName',
              type: { kind: 'text' },
              optional: false,
              children: [],
            },
          ],
        },
        { expr: 'min', key: 'min', type: { kind: 'text' }, optional: false, children: [] },
      ],
    },
  ];

  it('lists values the groups do not offer, once each', () => {
    expect(
      unknownValues('{minimum} is less than {min}, {user.displayName}, {minimum|upper}', tree),
    ).toEqual(['minimum']);
    expect(unknownValues('{user.nope} {random 1 6}', tree)).toEqual(['user.nope']);
    expect(unknownValues('Plain text', tree)).toEqual([]);
  });

  it('ignores text that does not parse as a template', () => {
    expect(unknownValues('Broken {', tree)).toEqual([]);
  });
});
