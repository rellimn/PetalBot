/** A variable's "..." menu: edit its definition, or delete it (or see who still uses it). */
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactElement } from 'react';
import type { Variable } from '@petalbot/flows';
import { ConfirmDialog, Menu, useApi, useToast } from '@petalbot/ui-sdk';
import { deleteVariable, flowsKeys, type FlowList, type VariableRow } from '../flows/api.ts';
import { InUseDialog } from '../flows/InUseDialog.tsx';
import { errorText } from '../plugins/actions.tsx';

export function RowMenu({
  variable,
  list,
  onEdit,
}: {
  readonly variable: VariableRow;
  readonly list: FlowList;
  readonly onEdit: (variable: Variable) => void;
}): ReactElement {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const deleting = useRef(false);
  const users = variable.usedBy.map((id) => ({
    id,
    name: list.flows.find((row) => row.id === id)?.name ?? id,
  }));
  const inUse = users.length > 0 || variable.usedByPlugins.length > 0;
  const remove = async () => {
    if (deleting.current) return;
    deleting.current = true;
    setBusy(true);
    try {
      await deleteVariable(api, variable.id);
      setConfirm(false);
      // Its row goes at once and its value queries with it, so no refresh asks for them (a 404).
      queryClient.setQueryData<FlowList>(flowsKeys.list, (current) =>
        current === undefined
          ? current
          : { ...current, variables: current.variables.filter((v) => v.id !== variable.id) },
      );
      queryClient.removeQueries({ queryKey: ['flows', 'values', variable.id] });
      void queryClient.invalidateQueries({ queryKey: flowsKeys.all });
    } catch (error) {
      setConfirm(false);
      toast({
        title: `${variable.name} can't be deleted`,
        description: errorText(error),
        tone: 'danger',
      });
    } finally {
      deleting.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <Menu
        label={`${variable.name} actions`}
        items={[
          {
            label: 'Edit definition...',
            onSelect: () => {
              onEdit(variable);
            },
          },
          {
            label: 'Delete...',
            tone: 'danger',
            onSelect: () => {
              setConfirm(true);
            },
          },
        ]}
      />
      {confirm && inUse ? (
        <InUseDialog
          name={variable.name}
          users={users}
          others={variable.usedByPlugins}
          onClose={() => {
            setConfirm(false);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirm && !inUse}
        title={`Delete ${variable.name}?`}
        message="The variable and all its values are deleted."
        confirmLabel="Delete"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => {
          setConfirm(false);
        }}
      />
    </>
  );
}
