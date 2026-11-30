/**
 * The Commands page: every command on the left (yours and the built-in one, then one group per
 * plugin), the selected one's editor on the right.
 */
import { Plus } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  EmptyState,
  ListDetail,
  LoadFailed,
  Menu,
  PageActions,
  SelectionList,
  Spinner,
  Toggletip,
  usePermission,
  useUnsavedChanges,
  type SelectionGroup,
  type SelectionItem,
} from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import type { CommandView } from '../model.ts';
import styles from '../panel.module.css';
import { ArgumentMessages } from './ArgumentMessages.tsx';
import { useFlowUses } from './flows.ts';
import { NewCommandDialog } from './NewCommandDialog.tsx';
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

type View =
  | { readonly kind: 'command'; readonly key: string | undefined }
  /** `from`: the command to go back to when Argument messages close. */
  | { readonly kind: 'messages'; readonly from: string | undefined };

export function CommandsPage() {
  const list = api.commands.commands.useQuery();
  const variables = api.core.variables.useQuery();
  const types = api.commands.argumentTypes.useQuery();
  const flowUses = useFlowUses();
  const [view, setView] = useState<View>({ kind: 'command', key: undefined });
  // On narrow widths: whether the detail replaces the list.
  const [showDetail, setShowDetail] = useState(false);
  const [creating, setCreating] = useState(false);
  // The open editor's unsaved changes: switching away from them asks first.
  const [dirty, setDirty] = useState(false);
  // Bumped when a draft is discarded, so the editor starts over from the stored command.
  const [generation, setGeneration] = useState(0);
  const unsaved = useUnsavedChanges(dirty);
  const canEdit = usePermission('commands.editCommands');

  /** Every in-page switch: asks first while the editor holds unsaved changes. */
  const switchTo = (go: () => void) => {
    const discarding = dirty;
    unsaved.leave(() => {
      if (discarding) {
        setDirty(false);
        setGeneration((current) => current + 1);
      }
      go();
    });
  };
  const show = (next: View) => {
    switchTo(() => {
      setView(next);
      setShowDetail(true);
    });
  };

  const header = (
    <PageActions>
      <Menu
        label="More actions"
        items={[
          {
            label: 'Argument messages',
            onSelect: () => {
              show({ kind: 'messages', from: view.kind === 'command' ? view.key : view.from });
            },
          },
        ]}
      />
      {canEdit ? (
        <Button
          variant="tertiary"
          icon={Plus}
          onClick={() => {
            setCreating(true);
          }}
        >
          New command
        </Button>
      ) : null}
    </PageActions>
  );

  if (list.data === undefined) {
    return (
      <div className={styles.page}>
        {header}
        {list.isError ? (
          <LoadFailed
            what="commands"
            onRetry={() => {
              void list.refetch();
            }}
          />
        ) : (
          <Spinner label="Loading commands" />
        )}
      </div>
    );
  }
  const views = list.data;
  const selected = view.kind === 'command' ? view.key : undefined;
  const chosen = views.find((candidate) => candidate.key === selected);
  // A command just created shows once the list has it.
  const waiting = selected !== undefined && chosen === undefined && list.isFetching;
  const current = chosen ?? views[0];
  const pluginTypes = (types.data ?? []).filter((type) => type.id !== '');

  let detail;
  if (view.kind === 'messages') {
    detail = (
      <ArgumentMessages
        key={generation}
        canEdit={canEdit}
        onDirty={setDirty}
        onClose={() => {
          show({ kind: 'command', key: view.from });
        }}
      />
    );
  } else if (waiting) {
    detail = <Spinner label="Loading the command" />;
  } else if (current === undefined) {
    detail = <EmptyState title="No commands yet">Create one with "New command".</EmptyState>;
  } else if (current.own !== null) {
    detail = (
      <OwnCommandEditor
        key={`${current.key}:${String(generation)}`}
        view={current}
        command={current.own}
        canEdit={canEdit}
        flows={flowUses === undefined ? undefined : (flowUses.get(current.key) ?? [])}
        variables={variables.data ?? []}
        types={pluginTypes}
        onDeleted={() => {
          setView({ kind: 'command', key: undefined });
          setShowDetail(false);
        }}
        onDirty={setDirty}
      />
    );
  } else if (current.plugin !== null) {
    detail = (
      <PluginCommandEditor
        key={`${current.key}:${String(generation)}`}
        view={current}
        info={current.plugin}
        canEdit={canEdit}
        flowUses={flowUses}
        onDirty={setDirty}
        variables={variables.data ?? []}
        types={pluginTypes}
        onRemoved={() => {
          setDirty(false);
          setView({ kind: 'command', key: undefined });
          setShowDetail(false);
        }}
      />
    );
  }

  return (
    <div className={styles.page}>
      {header}
      {canEdit ? null : (
        <p className={styles.permissionNote}>
          Mods can't edit commands.
          <Toggletip label="About editing commands">
            Who may edit commands is set under <a href="/admin/permissions">Permissions</a>.
          </Toggletip>
        </p>
      )}
      <ListDetail
        showDetail={showDetail}
        backLabel="Commands"
        onBack={() => {
          switchTo(() => {
            setShowDetail(false);
          });
        }}
        list={
          <SelectionList
            label="Commands"
            filterLabel="Filter commands"
            groups={groupsOf(views)}
            selected={view.kind === 'messages' ? undefined : current?.key}
            onSelect={(key) => {
              // The command already open: nothing to leave (on phones it opens again).
              if (view.kind === 'command' && key === current?.key) setShowDetail(true);
              else show({ kind: 'command', key });
            }}
          />
        }
        detail={detail}
      />
      {creating ? (
        <NewCommandDialog
          onCreated={(id) => {
            setCreating(false);
            show({ kind: 'command', key: id });
          }}
          onCancel={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </div>
  );
}
