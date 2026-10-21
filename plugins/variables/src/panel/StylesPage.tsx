/**
 * The "Overlay styles" page: saved styles with the overlays that use them, rename and delete.
 * Styles are created and edited from an overlay's Advanced settings in Admin > Overlays.
 */
import { useState } from 'react';
import { Button, Card, ConfirmDialog, EmptyState, Spinner } from '@petalbot/ui-sdk';
import { api } from '../client.ts';
import styles from '../panel.module.css';
import { StyleNameDialog } from './StyleNameDialog.tsx';

type SavedStyleInfo = NonNullable<ReturnType<typeof api.variables.styles.useQuery>['data']>[number];

export function StylesPage() {
  const saved = api.variables.styles.useQuery();
  const [renaming, setRenaming] = useState<SavedStyleInfo | undefined>(undefined);
  const [deleting, setDeleting] = useState<SavedStyleInfo | undefined>(undefined);
  const remove = api.variables.deleteStyle.useMutation({ error: 'Could not delete the style' });

  if (saved.data === undefined) return <Spinner label="Loading styles" />;
  if (saved.data.length === 0) {
    return (
      <EmptyState title="No saved styles">
        Save one from an overlay&apos;s Advanced settings in Admin &gt; Overlays.
      </EmptyState>
    );
  }

  const rename = async (name: string): Promise<string | undefined> => {
    if (renaming === undefined) return undefined;
    const result = await api.variables.renameStyle.call({ id: renaming.id, name });
    if (!result.ok) {
      return result.error.code === 'style-name-taken'
        ? 'A style with this name exists.'
        : 'This style no longer exists.';
    }
    setRenaming(undefined);
    return undefined;
  };

  return (
    <div className={styles.form}>
      {saved.data.map((style) => {
        const inUse = style.usedBy.length > 0;
        return (
          <Card
            key={style.id}
            title={style.name}
            actions={
              <>
                <Button
                  size="sm"
                  onClick={() => {
                    setRenaming(style);
                  }}
                >
                  Rename
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={inUse}
                  onClick={() => {
                    setDeleting(style);
                  }}
                >
                  Delete
                </Button>
              </>
            }
          >
            {inUse ? (
              <>
                <p className={styles.usage}>
                  Used by: {style.usedBy.map((overlay) => overlay.name).join(', ')}
                </p>
                <p className={styles.usage}>Pick another style in these overlays to delete it.</p>
              </>
            ) : (
              <p className={styles.usage}>Not used</p>
            )}
          </Card>
        );
      })}
      {renaming === undefined ? null : (
        <StyleNameDialog
          title="Rename style"
          initial={renaming.name}
          confirmLabel="Rename"
          failureText="Could not rename the style"
          onConfirm={rename}
          onCancel={() => {
            setRenaming(undefined);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== undefined}
        title={`Delete ${deleting?.name ?? ''}?`}
        message="Overlays can't use it afterwards. This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => {
          if (deleting === undefined) return;
          remove.mutate(
            { id: deleting.id },
            {
              onSettled: () => {
                setDeleting(undefined);
              },
            },
          );
        }}
        onCancel={() => {
          setDeleting(undefined);
        }}
      />
    </div>
  );
}
