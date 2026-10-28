import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PanelUser } from '@petalbot/sdk';
import { usePermission } from '../src/client/permissions.ts';
import { ownerUser, type FakeSocket } from './fake-socket.ts';
import { renderWithPetal } from './render.tsx';

const modUser: PanelUser = { id: 'u-mod', name: 'mia', role: 'mod' };

function Shows({ name }: { readonly name: string }) {
  return (
    <p>
      {name}: {usePermission(name) ? 'yes' : 'no'}
    </p>
  );
}

const permissionCalls = (socket: FakeSocket) =>
  socket.ofType('rpc').filter((message) => message.name === 'core.permissions');
const changed = (id: string) => ({
  type: 'event',
  envelope: {
    id,
    name: 'core.permissionsChanged',
    payload: {},
    source: 'core',
    timestamp: 1,
    depth: 0,
  },
});

describe('usePermission', () => {
  it('answers yes for owners without asking', async () => {
    const { socket } = renderWithPetal(<Shows name="p.editX" />, ownerUser);
    expect(await screen.findByText('p.editX: yes')).toBeTruthy();
    expect(permissionCalls(socket)).toHaveLength(0);
  });

  it('answers what mods may do, no while loading and for unknown names', async () => {
    const { socket } = renderWithPetal(
      <>
        <Shows name="p.editX" />
        <Shows name="p.other" />
      </>,
      modUser,
    );
    expect(screen.getByText('p.editX: no')).toBeTruthy();
    await waitFor(() => {
      expect(permissionCalls(socket)).toHaveLength(1);
    });
    act(() => {
      socket.answer('rpc', { mods: { 'p.editX': true } });
    });
    expect(await screen.findByText('p.editX: yes')).toBeTruthy();
    expect(screen.getByText('p.other: no')).toBeTruthy();
  });

  it('follows changes an owner makes', async () => {
    const { socket } = renderWithPetal(<Shows name="p.editX" />, modUser);
    await waitFor(() => {
      expect(permissionCalls(socket)).toHaveLength(1);
    });
    act(() => {
      socket.answer('rpc', { mods: { 'p.editX': true } });
    });
    expect(await screen.findByText('p.editX: yes')).toBeTruthy();
    act(() => {
      socket.receive(changed('1'));
    });
    await waitFor(() => {
      expect(permissionCalls(socket)).toHaveLength(2);
    });
    act(() => {
      socket.answer('rpc', { mods: { 'p.editX': false } });
    });
    expect(await screen.findByText('p.editX: no')).toBeTruthy();
  });
});
