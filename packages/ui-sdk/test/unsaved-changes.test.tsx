import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UnsavedChangesProvider, useUnsavedChanges } from '../src/components/UnsavedChanges.tsx';
import { useLeaveConfirmation } from '../src/host.ts';

function Editor({ dirty, go }: { readonly dirty: boolean; readonly go: () => void }) {
  const guard = useUnsavedChanges(dirty);
  return (
    <button
      type="button"
      onClick={() => {
        guard.leave(go);
      }}
    >
      Leave
    </button>
  );
}

let probe: { anyDirty: () => boolean } = { anyDirty: () => false };
function Probe() {
  const confirmation = useLeaveConfirmation();
  useEffect(() => {
    probe = confirmation;
  });
  return null;
}

describe('unsaved changes', () => {
  it('asks before leaving a dirty component and runs the action on Discard', async () => {
    const go = vi.fn();
    render(
      <UnsavedChangesProvider>
        <Editor dirty go={go} />
      </UnsavedChangesProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard unsaved changes?' });
    expect(dialog.textContent).toContain('Your changes on this page will be lost.');
    expect(go).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(go).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Keep editing does not run the action', async () => {
    const go = vi.fn();
    render(
      <UnsavedChangesProvider>
        <Editor dirty go={go} />
      </UnsavedChangesProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(go).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a clean component leaves at once', async () => {
    const go = vi.fn();
    render(
      <UnsavedChangesProvider>
        <Editor dirty={false} go={go} />
      </UnsavedChangesProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(go).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('counts any dirty entry: two dirty, one saved still dirty', async () => {
    function Two() {
      const [first, setFirst] = useState(true);
      const [second, setSecond] = useState(true);
      return (
        <>
          <Editor dirty={first} go={() => undefined} />
          <Editor dirty={second} go={() => undefined} />
          <button
            type="button"
            onClick={() => {
              setFirst(false);
            }}
          >
            Save first
          </button>
          <button
            type="button"
            onClick={() => {
              setSecond(false);
            }}
          >
            Save second
          </button>
        </>
      );
    }
    render(
      <UnsavedChangesProvider>
        <Two />
        <Probe />
      </UnsavedChangesProvider>,
    );
    expect(probe.anyDirty()).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Save first' }));
    expect(probe.anyDirty()).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Save second' }));
    expect(probe.anyDirty()).toBe(false);
  });

  it('an unmounted dirty component no longer counts', async () => {
    function Removable() {
      const [shown, setShown] = useState(true);
      return (
        <>
          {shown ? <Editor dirty go={() => undefined} /> : null}
          <button
            type="button"
            onClick={() => {
              setShown(false);
            }}
          >
            Remove
          </button>
        </>
      );
    }
    render(
      <UnsavedChangesProvider>
        <Removable />
        <Probe />
      </UnsavedChangesProvider>,
    );
    expect(probe.anyDirty()).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(probe.anyDirty()).toBe(false);
  });

  it('prompts on beforeunload only while something is dirty', async () => {
    function Toggle() {
      const [dirty, setDirty] = useState(true);
      return (
        <>
          <Editor dirty={dirty} go={() => undefined} />
          <button
            type="button"
            onClick={() => {
              setDirty(false);
            }}
          >
            Save
          </button>
        </>
      );
    }
    render(
      <UnsavedChangesProvider>
        <Toggle />
      </UnsavedChangesProvider>,
    );
    const dirtyEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const cleanEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);
  });

  it('without a provider leave runs at once', async () => {
    const go = vi.fn();
    render(<Editor dirty go={go} />);
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(go).toHaveBeenCalledOnce();
  });

  it('confirm resolves for the host: true on Discard, false on Keep editing', async () => {
    render(
      <UnsavedChangesProvider>
        <Editor dirty go={() => undefined} />
        <Probe />
      </UnsavedChangesProvider>,
    );
    const host = probe as ReturnType<typeof useLeaveConfirmation>;
    let first: boolean | undefined;
    void host.confirm().then((value) => {
      first = value;
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    await vi.waitFor(() => {
      expect(first).toBe(false);
    });
    let second: boolean | undefined;
    void host.confirm().then((value) => {
      second = value;
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await vi.waitFor(() => {
      expect(second).toBe(true);
    });
  });
});
