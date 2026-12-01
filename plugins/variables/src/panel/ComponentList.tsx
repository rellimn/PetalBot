/**
 * The Components table: built-in and own components with the overlays that use them. A row opens
 * the editor; its "..." menu holds the rest.
 */
import { Menu, SortHeader, Table, Tag, sortRows, useSort, type MenuItem } from '@petalbot/ui-sdk';
import type { api } from '../client.ts';
import styles from '../panel.module.css';

export type ComponentInfo = NonNullable<
  ReturnType<typeof api.variables.components.useQuery>['data']
>[number];

type SortKey = 'name' | 'usedBy';

/** "Used by Raids, Subs" for a component in use, else undefined. */
export const usedByHint = (component: ComponentInfo): string | undefined =>
  component.usedBy.length === 0
    ? undefined
    : `Used by ${component.usedBy.map((overlay) => overlay.name).join(', ')}`;

export function ComponentList({
  components,
  onOpen,
  onCopy,
  onRename,
  onExport,
  onDelete,
}: {
  readonly components: readonly ComponentInfo[];
  readonly onOpen: (component: ComponentInfo) => void;
  /** Duplicate / Make a copy to edit: an unsaved draft. */
  readonly onCopy: (component: ComponentInfo) => void;
  readonly onRename: (component: ComponentInfo) => void;
  readonly onExport: (component: ComponentInfo) => void;
  readonly onDelete: (component: ComponentInfo) => void;
}) {
  const { sort, toggle } = useSort<SortKey>(
    { key: 'name', dir: 'asc' },
    { name: 'asc', usedBy: 'desc' },
  );
  const rows = sortRows(
    components,
    (component) =>
      sort.key === 'name'
        ? component.name.toLowerCase()
        : (component.usedBy[0]?.name.toLowerCase() ?? null),
    sort.dir,
  );

  const itemsOf = (component: ComponentInfo): MenuItem[] => {
    if (component.builtin) {
      return [
        {
          label: 'Make a copy to edit',
          onSelect: () => {
            onCopy(component);
          },
        },
        {
          label: 'Export',
          onSelect: () => {
            onExport(component);
          },
        },
      ];
    }
    const inUse = usedByHint(component);
    return [
      {
        label: 'Edit',
        onSelect: () => {
          onOpen(component);
        },
      },
      {
        label: 'Duplicate',
        onSelect: () => {
          onCopy(component);
        },
      },
      {
        label: 'Rename...',
        onSelect: () => {
          onRename(component);
        },
      },
      {
        label: 'Export',
        onSelect: () => {
          onExport(component);
        },
      },
      {
        label: 'Delete...',
        tone: 'danger',
        disabled: inUse !== undefined,
        ...(inUse === undefined ? {} : { hint: inUse }),
        onSelect: () => {
          onDelete(component);
        },
      },
    ];
  };

  return (
    <Table label="Components">
      <thead>
        <tr>
          <SortHeader label="Name" sortKey="name" sort={sort} onSort={toggle} />
          <SortHeader label="Used by" sortKey="usedBy" sort={sort} onSort={toggle} />
          <th data-actions>
            <span className={styles.visuallyHidden}>Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((component) => (
          <tr
            key={component.ref}
            className={styles.selectableRow}
            onClick={(event) => {
              // A Used by link goes to its overlay; it doesn't stop the click, the panel needs it.
              if (event.target instanceof Element && event.target.closest('a')) return;
              onOpen(component);
            }}
          >
            <td>
              <span className={styles.inline}>
                <button
                  type="button"
                  className={styles.rowButton}
                  onClick={(event) => {
                    // The row opens it too; once is enough.
                    event.stopPropagation();
                    onOpen(component);
                  }}
                >
                  {component.name}
                </button>
                {component.builtin ? <Tag>Built-in</Tag> : null}
              </span>
            </td>
            <td>
              {component.usedBy.length === 0 ? (
                <span className={styles.usage}>-</span>
              ) : (
                <span className={styles.inline}>
                  {component.usedBy.map((overlay) => (
                    <a key={overlay.id} href={`/admin/overlays/${encodeURIComponent(overlay.id)}`}>
                      {overlay.name}
                    </a>
                  ))}
                </span>
              )}
            </td>
            <td
              data-actions
              onClick={(event) => {
                // The menu acts on its own; the row doesn't open.
                event.stopPropagation();
              }}
            >
              <Menu label={`${component.name} actions`} items={itemsOf(component)} />
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
