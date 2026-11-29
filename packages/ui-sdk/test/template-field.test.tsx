import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Field,
  TemplateField,
  unknownValues,
  type Api,
  type TemplatePreview,
  type ValueGroup,
} from '../src/index.ts';
import { renderWithPetal } from './render.tsx';
import { ownerUser } from './fake-socket.ts';

const groups: ValueGroup[] = [
  {
    label: 'Trigger',
    nodes: [
      { expr: 'user', key: 'user', type: { kind: 'viewer' }, optional: false, children: [] },
      { expr: 'name', key: 'name', type: { kind: 'text' }, optional: false, children: [] },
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

function Harness({ initial, onChange }: { initial: string; onChange: (text: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <TemplateField
      label="Reply"
      value={value}
      onChange={(text) => {
        setValue(text);
        onChange(text);
      }}
      groups={groups}
      samples={{ user: { displayName: 'TestViewer' } }}
    />
  );
}

function renderField(initial: string, preview: TemplatePreview = ok) {
  const onChange = vi.fn();
  const { api, posts } = apiReturning(preview);
  renderWithPetal(<Harness initial={initial} onChange={onChange} />, ownerUser, {}, api);
  return {
    onChange,
    posts,
    box: screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Reply' }),
  };
}

const pick = async (name: RegExp) => {
  await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
  const picker = await screen.findByRole('dialog', { name: 'Values' });
  await userEvent.click(within(picker).getByRole('button', { name }));
};

describe('TemplateField', () => {
  it('inside a Field, the field names it and its help describes it', () => {
    const { api } = apiReturning(ok);
    renderWithPetal(
      <Field label="Usage reply" help="Sent when the arguments don't fit.">
        <TemplateField
          label="Reply"
          value=""
          onChange={() => undefined}
          groups={groups}
          samples={{}}
        />
      </Field>,
      ownerUser,
      {},
      api,
    );
    const box = screen.getByRole('textbox', { name: 'Usage reply' });
    const help = screen.getByText("Sent when the arguments don't fit.");
    expect(box.getAttribute('aria-describedby')).toBe(help.id);
  });

  it("inside a Field, the value picker's inputs don't take the field's id or help", async () => {
    const { api } = apiReturning(ok);
    renderWithPetal(
      <Field label="Usage reply" help="Sent when the arguments don't fit.">
        <TemplateField value="" onChange={() => undefined} groups={groups} samples={{}} />
      </Field>,
      ownerUser,
      {},
      api,
    );
    const box = screen.getByRole('textbox', { name: 'Usage reply' });
    await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
    const search = await screen.findByLabelText('Search values');
    expect(search.id).not.toBe(box.id);
    expect(search.getAttribute('aria-describedby')).toBeNull();
  });

  it('inserts a picked value at the cursor', async () => {
    const { onChange, box } = renderField('Hi !');
    box.focus();
    box.setSelectionRange(3, 3);
    fireEvent.select(box);
    await pick(/^name/);
    expect(onChange).toHaveBeenLastCalledWith('Hi {name}!');
  });

  it('inserts at the end when the box was never focused', async () => {
    const { onChange } = renderField('Hi ');
    await pick(/^name/);
    expect(onChange).toHaveBeenLastCalledWith('Hi {name}');
  });

  it('inserts a value with a format', async () => {
    const { onChange } = renderField('');
    await userEvent.click(screen.getByRole('button', { name: 'Insert value' }));
    const picker = await screen.findByRole('dialog', { name: 'Values' });
    await userEvent.click(within(picker).getByRole('button', { name: 'Format name' }));
    await userEvent.click(within(picker).getByRole('button', { name: /^upper/ }));
    expect(onChange).toHaveBeenLastCalledWith('{name | upper}');
  });

  it('previews the template', async () => {
    const { posts } = renderField('Hi {user.displayName}!');
    expect(await screen.findByText('Preview: Hi TestViewer!', {}, { timeout: 2000 })).toBeTruthy();
    expect(posts[0]).toEqual({
      path: '/api/flows/preview',
      body: {
        template: 'Hi {user.displayName}!',
        samples: { user: { displayName: 'TestViewer' } },
      },
    });
  });

  it('sends the value types with the preview', async () => {
    const onChange = vi.fn();
    const { api, posts } = apiReturning(ok);
    renderWithPetal(
      <TemplateField
        label="Reply"
        value="At {t}"
        onChange={onChange}
        groups={groups}
        samples={{ t: 1 }}
        types={{ t: { kind: 'time' } }}
      />,
      ownerUser,
      {},
      api,
    );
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
    renderField('{oops', {
      text: '',
      warnings: [],
      errors: [{ message: 'Unclosed {', start: 0, end: 1 }],
    });
    expect(await screen.findByText('Unclosed {', {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.queryByText(/^Preview:/)).toBeNull();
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

describe('strict template fields', () => {
  it('names an unknown value and the values there are', () => {
    renderWithPetal(
      <TemplateField
        label="Reply"
        value="{nope} hi {name}"
        onChange={() => undefined}
        groups={groups}
        samples={{}}
        strict
      />,
      ownerUser,
      {},
      apiReturning(ok).api,
    );
    const error = screen.getByRole('alert');
    expect(error.textContent).toBe('Unknown value {nope}. Values: user, name.');
  });

  it('shows only the unknown value, not the preview saying it is missing', async () => {
    renderWithPetal(
      <TemplateField
        label="Reply"
        value="{nope}"
        onChange={() => undefined}
        groups={groups}
        samples={{}}
        strict
      />,
      ownerUser,
      {},
      apiReturning({ text: '', warnings: ['nope is missing'], errors: [] }).api,
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByText('nope is missing')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('TemplateField placeholder', () => {
  it('template field shows its placeholder while empty', () => {
    const { api } = apiReturning(ok);
    renderWithPetal(
      <TemplateField
        label="Usage"
        value=""
        onChange={vi.fn()}
        groups={groups}
        samples={{}}
        placeholder="Usage: !give <viewer>"
      />,
      ownerUser,
      {},
      api,
    );
    expect(screen.getByRole('textbox', { name: 'Usage' }).getAttribute('placeholder')).toBe(
      'Usage: !give <viewer>',
    );
  });
});
