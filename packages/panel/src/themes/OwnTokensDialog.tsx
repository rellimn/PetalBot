/**
 * Own tokens, which every theme shares: add, rename, change the kind of and remove them. Each
 * change is stored at once (not part of the theme's draft); the theme editor moves or drops a
 * pending value when its token is renamed or removed.
 */
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  ApiError,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  IconButton,
  Input,
  Select,
  useApi,
} from '@petalbot/ui-sdk';
import {
  addThemeToken,
  removeThemeToken,
  updateThemeToken,
  type FixedToken,
  type OwnToken,
  type TokenKind,
} from '../app/endpoints.ts';
import { errorText } from '../plugins/actions.tsx';
import { KIND_OPTIONS } from './labels.ts';
import { NameDialog } from './NameDialog.tsx';
import { checkTokenValue } from './token-check.ts';
import styles from './themes.module.css';

const NAME = /^[a-z][a-z0-9-]{0,29}$/;

export interface OwnTokensDialogProps {
  readonly ownTokens: readonly OwnToken[];
  readonly fixed: readonly FixedToken[];
  /** Refetches the themes (after every stored change). */
  readonly onChanged: () => Promise<unknown>;
  readonly onRenamed: (from: string, to: string) => void;
  readonly onRemoved: (name: string) => void;
  readonly onClose: () => void;
}

export function OwnTokensDialog({
  ownTokens,
  fixed,
  onChanged,
  onRenamed,
  onRemoved,
  onClose,
}: OwnTokensDialogProps) {
  const api = useApi();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A failed kind change or removal, by token name.
  const [rowErrors, setRowErrors] = useState<Readonly<Record<string, string>>>({});

  const rowFailed = (name: string, error: unknown) => {
    setRowErrors((current) => ({ ...current, [name]: errorText(error) }));
  };
  const rowDone = (name: string) => {
    setRowErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => key !== name)),
    );
  };

  const changeKind = async (name: string, kind: TokenKind) => {
    try {
      await updateThemeToken(api, name, { kind });
      rowDone(name);
      await onChanged();
    } catch (error) {
      rowFailed(name, error);
    }
  };

  const remove = async (name: string) => {
    setBusy(true);
    try {
      await removeThemeToken(api, name);
      rowDone(name);
      onRemoved(name);
      await onChanged();
    } catch (error) {
      rowFailed(name, error);
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title="Own tokens"
        description="Own tokens belong to every theme. Changes here apply at once."
        footer={
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        <div className={styles.form}>
          {ownTokens.length === 0 ? <p className={styles.muted}>None yet.</p> : null}
          {ownTokens.length === 0 ? null : (
            <ul className={styles.tokenList}>
              {ownTokens.map((token) => (
                <li key={token.name} className={styles.tokenRow}>
                  <span className={styles.tokenName}>{token.name}</span>
                  <Select
                    aria-label={`Kind of ${token.name}`}
                    options={KIND_OPTIONS}
                    value={token.kind}
                    onChange={(event) => {
                      void changeKind(token.name, event.target.value as TokenKind);
                    }}
                  />
                  <IconButton
                    label={`Rename ${token.name}`}
                    icon={Pencil}
                    variant="ghost"
                    onClick={() => {
                      setRenaming(token.name);
                    }}
                  />
                  <IconButton
                    label={`Remove ${token.name}`}
                    icon={Trash2}
                    variant="ghost"
                    onClick={() => {
                      setRemoving(token.name);
                    }}
                  />
                  {rowErrors[token.name] === undefined ? null : (
                    <p className={styles.rowError} role="alert">
                      {rowErrors[token.name]}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          <AddToken ownTokens={ownTokens} fixed={fixed} onAdded={onChanged} />
        </div>
      </Dialog>
      {renaming === null ? null : (
        <NameDialog
          title={`Rename ${renaming}`}
          confirmLabel="Rename"
          initial={renaming}
          maxLength={30}
          prefix="--theme-"
          onConfirm={async (name) => {
            if (name === renaming) {
              setRenaming(null);
              return;
            }
            await updateThemeToken(api, renaming, { name });
            onRenamed(renaming, name);
            setRenaming(null);
            await onChanged();
          }}
          onCancel={() => {
            setRenaming(null);
          }}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing ?? ''}?`}
        message="It is removed from every theme and from every overlay that overrides it. This cannot be undone."
        confirmLabel="Remove"
        tone="danger"
        busy={busy}
        onConfirm={() => {
          if (removing !== null) void remove(removing);
        }}
        onCancel={() => {
          setRemoving(null);
        }}
      />
    </>
  );
}

/** The add row: name, kind and starting value (also the built-in theme's, fixed for good). */
function AddToken({
  ownTokens,
  fixed,
  onAdded,
}: {
  readonly ownTokens: readonly OwnToken[];
  readonly fixed: readonly FixedToken[];
  readonly onAdded: () => Promise<unknown>;
}) {
  const api = useApi();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TokenKind>('color');
  const [value, setValue] = useState('');
  const [tried, setTried] = useState(false);
  // A refused add: shown by the field the server names (the value), otherwise by the name.
  const [failure, setFailure] = useState<
    { readonly field: 'name' | 'value'; readonly text: string } | undefined
  >(undefined);
  const [busy, setBusy] = useState(false);
  // Enter twice (or Enter and a click) adds once.
  const sending = useRef(false);

  const taken = [...fixed, ...ownTokens].some((token) => token.name === name);
  let nameError: string | undefined;
  if (name === '') nameError = tried ? 'Enter a name' : undefined;
  else if (!NAME.test(name))
    nameError = 'Use lowercase letters, digits and dashes, starting with a letter';
  else if (taken) nameError = 'A token with this name exists.';
  if (failure?.field === 'name') nameError ??= failure.text;
  const valueError =
    (value === '' && !tried ? undefined : checkTokenValue(kind, value)) ??
    (failure?.field === 'value' ? failure.text : undefined);

  const add = async () => {
    setTried(true);
    if (name === '' || nameError !== undefined || checkTokenValue(kind, value) !== undefined)
      return;
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      await addThemeToken(api, { name, kind, value: value.trim() });
      setName('');
      setValue('');
      setTried(false);
      await onAdded();
    } catch (error) {
      const onValue =
        error instanceof ApiError && error.issues.some((issue) => issue.path[0] === 'value');
      setFailure({ field: onValue ? 'value' : 'name', text: errorText(error) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <form
      className={styles.addToken}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <Field label="Name" {...(nameError === undefined ? {} : { error: nameError })}>
        <Input
          prefix="--theme-"
          value={name}
          maxLength={30}
          onChange={(event) => {
            setName(event.target.value);
            setFailure(undefined);
          }}
        />
      </Field>
      <Field label="Kind">
        <Select
          options={KIND_OPTIONS}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as TokenKind);
          }}
        />
      </Field>
      <Field label="Starting value" {...(valueError === undefined ? {} : { error: valueError })}>
        <Input
          value={value}
          maxLength={200}
          onChange={(event) => {
            setValue(event.target.value);
            setFailure(undefined);
          }}
        />
      </Field>
      <div>
        <Button type="submit" icon={Plus} loading={busy}>
          Add token
        </Button>
      </div>
    </form>
  );
}
