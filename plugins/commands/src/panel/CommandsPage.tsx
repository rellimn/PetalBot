/**
 * The Commands page: every command on the left (yours and the built-in one, then one group per
 * plugin), the selected one's editor on the right.
 */
import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageActions,
  SelectionList,
  Spinner,
  usePermission,
  type SelectionGroup,
  type SelectionItem,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { CommandView } from '../model.ts';
import styles from '../panel.module.css';
import { ArgumentMessages } from './ArgumentMessages.tsx';
import { useFlowUses } from './flows.ts';
import { namesOf } from './labels.ts';
import { OwnCommandEditor } from './OwnCommandEditor.tsx';
import { PluginCommandEditor } from './PluginCommandEditor.tsx';

const itemOf = (view: CommandView): SelectionItem => ({
  id: view.key,
  label: `!${view.name}`,
  keywords: view.aliases.map((alias) => `!${alias}`).join(' '),
  ...(view.own?.response.kind === 'flows' ? { hint: 'flows' } : {}),
  status: view.enabled ? { tone: 'ok', label: 'On' } : { tone: 'idle', label: 'Off' },
  ...(view.running ? {} : { disabled: true }),
});

function groupsOf(views: readonly CommandView[]): SelectionGroup[] {
  const plugins = [
    ...new Set(
      views.flatMap((view) =>
        view.source === 'plugin' && view.pluginId !== null ? [view.pluginId] : [],
      ),
    ),
  ].sort();
  return [
    { label: 'Your commands', items: views.filter((view) => view.source !== 'plugin').map(itemOf) },
    ...plugins.map((plugin) => ({
      // Named as the panel names plugins (navigation, permissions): the id, capitalized.
      label: plugin.charAt(0).toUpperCase() + plugin.slice(1),
      items: views
        .filter((view) => view.source === 'plugin' && view.pluginId === plugin)
        .map(itemOf),
    })),
  ];
}

function NewCommandDialog({
  onCreated,
  onCancel,
}: {
  readonly onCreated: (id: string) => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const create = api.commands.create.useMutation();
  const confirm = () => {
    const [first] = namesOf(name);
    if (first === undefined) return;
    create.mutate(
      { name: first, response: { kind: 'text', template: '' } },
      {
        onSuccess: (result) => {
          if (result.ok) onCreated(result.id);
        },
      },
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="New command"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" loading={create.isPending} onClick={confirm}>
            Create
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        <Field label="Name" help="Without the !, e.g. hydrate">
          <Input
            value={name}
            maxLength={31}
            onChange={(event) => {
              setName(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') confirm();
            }}
          />
        </Field>
      </div>
    </Dialog>
  );
}

export function CommandsPage() {
  const list = api.commands.commands.useQuery();
  const variables = api.core.variables.useQuery();
  const types = api.commands.argumentTypes.useQuery();
  const flowUses = useFlowUses();
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [messages, setMessages] = useState(false);
  // The open editor's unsaved changes: leaving it asks first.
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | undefined>(undefined);
  const leave = (go: () => void) => {
    if (dirty) setLeaving(() => go);
    else go();
  };
  const canEdit = usePermission('commands.editCommands');

  if (list.data === undefined) {
    return <Spinner label="Loading commands" />;
  }
  const views = list.data;
  const chosen = views.find((view) => view.key === selected);
  // A command just created shows once the list has it.
  const waiting = selected !== undefined && chosen === undefined && list.isFetching;
  const current = chosen ?? views[0];
  const pluginTypes = (types.data ?? []).filter((type) => type.id !== '');

  let detail;
  if (waiting) {
    detail = <Spinner label="Loading the command" />;
  } else if (current === undefined) {
    detail = <EmptyState title="No commands yet">Create one with "+ New command".</EmptyState>;
  } else if (current.own !== null) {
    detail = (
      <OwnCommandEditor
        key={current.key}
        view={current}
        command={current.own}
        canEdit={canEdit}
        flows={flowUses === undefined ? undefined : (flowUses.get(current.key) ?? [])}
        variables={variables.data ?? []}
        types={pluginTypes}
        onDeleted={() => {
          setSelected(undefined);
        }}
        onDirty={setDirty}
      />
    );
  } else if (current.plugin !== null) {
    detail = (
      <PluginCommandEditor
        key={current.key}
        view={current}
        info={current.plugin}
        canEdit={canEdit}
        flowUses={flowUses}
        onDirty={setDirty}
        variables={variables.data ?? []}
        types={pluginTypes}
      />
    );
  }

  return (
    <div className={styles.page}>
      <PageActions>
        <Button
          aria-pressed={messages}
          className={messages ? styles.pressed : undefined}
          onClick={() => {
            leave(() => {
              setMessages(!messages);
            });
          }}
        >
          Argument messages
        </Button>
        {canEdit ? (
          <Button
            variant="primary"
            onClick={() => {
              setCreating(true);
            }}
          >
            + New command
          </Button>
        ) : null}
      </PageActions>
      {canEdit ? null : (
        <p className={styles.muted}>Mods can't edit commands (Admin &gt; Permissions).</p>
      )}
      <div className={styles.layout}>
        <SelectionList
          label="Commands"
          filterLabel="Filter commands"
          groups={groupsOf(views)}
          selected={messages ? undefined : current?.key}
          onSelect={(key) => {
            leave(() => {
              setMessages(false);
              setSelected(key);
            });
          }}
        />
        {messages ? <ArgumentMessages canEdit={canEdit} /> : detail}
      </div>
      <ConfirmDialog
        open={leaving !== undefined}
        title="Discard changes?"
        message="The command you were editing isn't saved."
        confirmLabel="Discard"
        tone="danger"
        onConfirm={() => {
          const go = leaving;
          setLeaving(undefined);
          setDirty(false);
          go?.();
        }}
        onCancel={() => {
          setLeaving(undefined);
        }}
      />
      {creating ? (
        <NewCommandDialog
          onCreated={(id) => {
            setCreating(false);
            setSelected(id);
          }}
          onCancel={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </div>
  );
}
