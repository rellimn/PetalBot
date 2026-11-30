/**
 * A Flows row's "..." menu: Open, Export... and, for editors, Delete... (a used subflow shows its
 * callers instead, as on the flow page).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { ConfirmDialog, Menu, useApi, useToast } from '@petalbot/ui-sdk';
import { errorText } from '../plugins/actions.tsx';
import { deleteFlow, flowsKeys, type FlowList, type FlowRow } from './api.ts';
import { clearDraft } from './draft.ts';
import { InUseDialog } from './InUseDialog.tsx';
import { ExportDialog } from './TransferDialogs.tsx';

export function FlowRowMenu({
  row,
  list,
  canEdit,
}: {
  readonly row: FlowRow;
  readonly list: FlowList;
  readonly canEdit: boolean;
}) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState<'export' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  // Set synchronously, so a second click before the next render sends nothing.
  const sending = useRef(false);
  const callers = row.usedBy.map((id) => ({
    id,
    name: list.flows.find((other) => other.id === id)?.name ?? id,
  }));

  const remove = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      await deleteFlow(api, row.id);
      clearDraft(row.id);
      setOpen(null);
      // The flow is gone: drop its query instead of refetching it (a 404).
      queryClient.removeQueries({ queryKey: flowsKeys.flow(row.id) });
      void queryClient.invalidateQueries({ queryKey: flowsKeys.list });
    } catch (error) {
      setOpen(null);
      toast({
        title: `${row.name} was not deleted`,
        description: errorText(error),
        tone: 'danger',
      });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <Menu
        label={`${row.name} actions`}
        items={[
          {
            label: 'Open',
            onSelect: () => {
              void navigate({ to: '/flows/$flowId', params: { flowId: row.id } });
            },
          },
          {
            label: 'Export...',
            onSelect: () => {
              setOpen('export');
            },
          },
          ...(canEdit
            ? [
                {
                  label: 'Delete...',
                  tone: 'danger' as const,
                  onSelect: () => {
                    setOpen('delete');
                  },
                },
              ]
            : []),
        ]}
      />
      {open === 'export' ? (
        <ExportDialog
          list={list}
          initialFlows={[row.id]}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
      {open === 'delete' && callers.length > 0 ? (
        <InUseDialog
          name={row.name}
          users={callers}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={open === 'delete' && callers.length === 0}
        title={`Delete ${row.name}?`}
        message="The flow, its draft and its runs are deleted."
        confirmLabel="Delete"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => {
          setOpen(null);
        }}
      />
    </>
  );
}
