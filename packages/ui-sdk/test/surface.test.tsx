import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SaveFooter, Surface, SurfaceSection, type SaveState } from '../src/components/Surface.tsx';
import { UnsavedChangesProvider, useLeave } from '../src/components/UnsavedChanges.tsx';
import { useLeaveConfirmation } from '../src/host.ts';

const save = (overrides: Partial<SaveState> = {}): SaveState => ({
  dirty: false,
  onSave: async () => await Promise.resolve(true),
  onDiscard: () => undefined,
  ...overrides,
});

describe('Surface', () => {
  it('names the surface by its title', () => {
    render(
      <Surface title="!ping" actions={<button type="button">On</button>}>
        <p>body</p>
      </Surface>,
    );
    const region = screen.getByRole('region', { name: '!ping' });
    expect(within(region).getByRole('heading', { level: 2, name: '!ping' })).toBeTruthy();
    expect(within(region).getByRole('button', { name: 'On' })).toBeTruthy();
    expect(within(region).getByText('body')).toBeTruthy();
  });

  it('a clean surface shows only a disabled Save', () => {
    render(
      <Surface title="!ping" save={save()}>
        <p>body</p>
      </Surface>,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(button.disabled).toBe(true);
    expect(button.dataset.variant).toBe('secondary');
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('a dirty surface shows Unsaved changes, Discard and a primary Save', async () => {
    const onSave = vi.fn(async () => await Promise.resolve(true));
    const onDiscard = vi.fn();
    render(
      <Surface title="!ping" save={save({ dirty: true, onSave, onDiscard })}>
        <p>body</p>
      </Surface>,
    );
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(button.dataset.variant).toBe('primary');
    expect(button.disabled).toBe(false);
    await userEvent.click(button);
    expect(onSave).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it('a blocked surface shows the reason and disables Save', () => {
    render(
      <Surface title="!ping" save={save({ dirty: true, blocked: 'Fix the name to save.' })}>
        <p>body</p>
      </Surface>,
    );
    expect(screen.getByText('Fix the name to save.')).toBeTruthy();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  });

  it('Save shows busy while saving', () => {
    render(
      <Surface title="!ping" save={save({ dirty: true, saving: true, saveLabel: 'Save command' })}>
        <p>body</p>
      </Surface>,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Save command' });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.disabled).toBe(true);
  });

  it('a dirty surface guards leaving', () => {
    let anyDirty: () => boolean = () => false;
    function Probe() {
      const confirmation = useLeaveConfirmation();
      useEffect(() => {
        anyDirty = confirmation.anyDirty;
      });
      return null;
    }
    render(
      <UnsavedChangesProvider>
        <Surface title="!ping" save={save({ dirty: true })}>
          <p>body</p>
        </Surface>
        <Probe />
      </UnsavedChangesProvider>,
    );
    expect(anyDirty()).toBe(true);
  });

  it('sections are separated and titled', () => {
    render(
      <Surface title="!ping">
        <SurfaceSection title="Arguments" actions={<button type="button">Add</button>}>
          <p>args</p>
        </SurfaceSection>
      </Surface>,
    );
    const heading = screen.getByRole('heading', { level: 3, name: 'Arguments' });
    expect(heading.closest('section')?.textContent).toContain('args');
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  });

  it('a section explains itself in a toggletip', async () => {
    render(
      <Surface title="!ping">
        <SurfaceSection title="Count Limits" info="Limits count per stream.">
          <p>limits</p>
        </SurfaceSection>
      </Surface>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'About Count Limits' }));
    expect(await screen.findByText('Limits count per stream.')).toBeTruthy();
  });

  it('a surface explains itself in a toggletip outside its heading', async () => {
    render(
      <Surface title="!points" info="Currency decides what it does." infoLabel="About this command">
        <p>body</p>
      </Surface>,
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('!points');
    expect(screen.getByRole('region', { name: '!points' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'About this command' }));
    expect(await screen.findByText('Currency decides what it does.')).toBeTruthy();
  });

  it('the leave dialog offers Save, which saves through the surface and goes on', async () => {
    const onSave = vi.fn(async () => await Promise.resolve(true));
    const go = vi.fn();
    function Page() {
      const { leave } = useLeave();
      return (
        <>
          <button
            type="button"
            onClick={() => {
              leave(go);
            }}
          >
            Elsewhere
          </button>
          <Surface title="!ping" save={{ dirty: true, onSave, onDiscard: () => undefined }}>
            <p>body</p>
          </Surface>
        </>
      );
    }
    render(
      <UnsavedChangesProvider>
        <Page />
      </UnsavedChangesProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save your changes?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => {
      expect(go).toHaveBeenCalledWith('saved');
    });
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('a blocked surface only offers Discard in the leave dialog', async () => {
    function Page() {
      const { leave } = useLeave();
      return (
        <>
          <button
            type="button"
            onClick={() => {
              leave(() => undefined);
            }}
          >
            Elsewhere
          </button>
          <Surface
            title="!ping"
            save={{
              dirty: true,
              blocked: 'Enter a name',
              onSave: async () => await Promise.resolve(true),
              onDiscard: () => undefined,
            }}
          >
            <p>body</p>
          </Surface>
        </>
      );
    }
    render(
      <UnsavedChangesProvider>
        <Page />
      </UnsavedChangesProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard unsaved changes?' });
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('sections are not landmarks of their own', () => {
    render(
      <Surface title="!ping">
        <SurfaceSection title="Replies">
          <p>replies</p>
        </SurfaceSection>
      </Surface>,
    );
    expect(
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-labelledby')),
    ).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Replies' })).toBeNull();
  });
});

describe('SaveFooter', () => {
  const base = { saving: false, onSave: () => Promise.resolve(true), onDiscard: vi.fn() };

  it('offers Done while clean when the page leaves edit mode itself', async () => {
    const onDone = vi.fn();
    render(<SaveFooter save={{ ...base, dirty: false, onDone }} />);
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('has no Done without onDone, and Discard instead of Done while dirty', () => {
    const { rerender } = render(<SaveFooter save={{ ...base, dirty: false }} />);
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    rerender(<SaveFooter save={{ ...base, dirty: true, onDone: vi.fn() }} />);
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy();
  });

  it('leaves the leave guard to the page with guardLeave false', () => {
    const dirtyWith = (guardLeave: boolean | undefined) => {
      let anyDirty: () => boolean = () => false;
      function Probe() {
        const confirmation = useLeaveConfirmation();
        useEffect(() => {
          anyDirty = confirmation.anyDirty;
        });
        return null;
      }
      const view = render(
        <UnsavedChangesProvider>
          <SaveFooter
            save={{ ...base, dirty: true }}
            {...(guardLeave === undefined ? {} : { guardLeave })}
          />
          <Probe />
        </UnsavedChangesProvider>,
      );
      const dirty = anyDirty();
      view.unmount();
      return dirty;
    };
    expect(dirtyWith(false)).toBe(false);
    expect(dirtyWith(undefined)).toBe(true);
  });
});
