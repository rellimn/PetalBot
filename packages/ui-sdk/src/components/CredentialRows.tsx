/**
 * Read-first rows for a platform's setup on System > Accounts: one of the plugin's own settings
 * (`SettingValue`), a user-settable secret (`SecretValue`) and a value to copy (`CopyValue`).
 *
 * The setting and secret rows read and write through the core's owner-only settings and secrets
 * endpoints and render nothing for mods. A secret's value only passes from the password box to
 * the request: no prop or callback ever receives it.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy } from '../icons/icons.generated.ts';
import { useState, type ReactElement, type ReactNode } from 'react';
import type { z } from 'zod';
import type { ContractShape, SecretsOf, SettingsOf } from '@petalbot/sdk';
import { usePlugin, useApi, useUser } from '../client/context.tsx';
import { ApiError } from '../client/errors.ts';
import { Button } from './Button.tsx';
import styles from './CredentialRows.module.css';
import { ConfirmDialog } from './Dialog.tsx';
import { EditPopover } from './EditPopover.tsx';
import { Field } from './Field.tsx';
import { Input } from './Input.tsx';
import { Menu } from './Menu.tsx';
import { Status } from './Status.tsx';
import { toast } from './Toaster.tsx';

type SettingsValues<C extends ContractShape> = z.output<SettingsOf<C>>;

/** Top-level settings keys of a contract whose value is a string. */
export type StringSettingKey<C extends ContractShape> = {
  [K in keyof SettingsValues<C> & string]: SettingsValues<C>[K] extends string ? K : never;
}[keyof SettingsValues<C> & string];

/** The contract's user-settable secrets (the ones the owner enters). */
export type UserSecretName<C extends ContractShape> = {
  [K in keyof SecretsOf<C> & string]: SecretsOf<C>[K] extends { readonly userSettable: true }
    ? K
    : never;
}[keyof SecretsOf<C> & string];

/** The panel's cache entries (System > Settings shares them). */
interface StoredSettings {
  readonly values: Readonly<Record<string, unknown>>;
  readonly schema: Readonly<Record<string, unknown>> | null;
}
interface StoredSecret {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly set: boolean;
}

const pluginPath = (id: string, action: string): string =>
  `/api/plugins/${encodeURIComponent(id)}/${action}`;

/** What a failed request says in the popover: validation issues, else the message. */
function failureText(error: unknown): string {
  if (error instanceof ApiError && error.issues.length > 0) {
    return error.issues.map((issue) => issue.message).join(' ');
  }
  return error instanceof Error ? error.message : String(error);
}

function Row({
  label,
  value,
  actions,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly actions: ReactNode;
}) {
  return (
    <div className={styles.container} role="group" aria-label={label}>
      <div className={styles.row}>
        <span className={styles.label}>{label}</span>
        <span className={styles.value}>{value}</span>
        <span className={styles.actions}>{actions}</span>
      </div>
    </div>
  );
}

export interface SettingValueProps<C extends ContractShape> {
  readonly contract: C;
  readonly name: StringSettingKey<C>;
  readonly label: string;
  /** Checks the typed value: a message worded as a fix, or null when it is fine. */
  readonly check?: (value: string) => string | null;
}

/**
 * One of the plugin's own string settings as a read-first row: the value ("Not set" when empty)
 * and Edit (Set when empty) in a popover. Owners only; mods get nothing.
 */
export function SettingValue<C extends ContractShape>({
  contract,
  name,
  label,
  check,
}: SettingValueProps<C>): ReactElement | null {
  const api = useApi();
  const owner = useUser().role === 'owner';
  const queryClient = useQueryClient();
  const key = ['settings', contract.id] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: async () => (await api.get(pluginPath(contract.id, 'settings'))) as StoredSettings,
    enabled: owner,
  });
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  if (!owner) return null;
  const stored = query.data?.values[name];
  const value = typeof stored === 'string' ? stored : '';
  const problem = check?.(draft) ?? null;
  return (
    <Row
      label={label}
      value={
        query.data === undefined ? null : value === '' ? (
          <span className={styles.muted}>Not set</span>
        ) : (
          // Credentials and IDs: monospace, like the value to copy.
          <code className={styles.code}>{value}</code>
        )
      }
      actions={
        <EditPopover<string>
          label={`Change ${label}`}
          align="end"
          trigger={
            <Button size="sm" disabled={query.data === undefined}>
              {value === '' ? 'Set' : 'Edit'}
            </Button>
          }
          watch={{ value, show: (shown) => shown }}
          onOpen={(opened) => {
            setDraft(opened ?? '');
            setTouched(false);
          }}
          invalid={problem !== null}
          failureTitle="Saving the value failed"
          onSubmit={async () => {
            try {
              const result = (await api.patch(pluginPath(contract.id, 'settings'), {
                [name]: draft,
              })) as { values: Readonly<Record<string, unknown>> };
              queryClient.setQueryData<StoredSettings>(key, (current) =>
                current === undefined ? current : { ...current, values: result.values },
              );
              return null;
            } catch (error) {
              return failureText(error);
            }
          }}
        >
          <Field label={label} {...(touched && problem !== null ? { error: problem } : {})}>
            <Input
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setTouched(true);
              }}
              onKeyDown={(event) => {
                // Enter is a submit attempt (Save is disabled while invalid): show why it can't.
                if (event.key === 'Enter') setTouched(true);
              }}
            />
          </Field>
        </EditPopover>
      }
    />
  );
}

export interface SecretValueProps<C extends ContractShape> {
  readonly contract: C;
  readonly name: UserSecretName<C>;
  readonly label: string;
}

/**
 * A user-settable secret as a read-first row: "Set" or "Not set", Set/Replace in a popover with a
 * password box, and Clear... in the "..." menu (asks first). The value is write-only: the row
 * never reads it, and plugin code never sees it. Owners only; mods get nothing.
 */
export function SecretValue<C extends ContractShape>({
  contract,
  name,
  label,
}: SecretValueProps<C>): ReactElement | null {
  return <SecretRow pluginId={contract.id} name={name} label={label} />;
}

/** `SecretValue` by plugin id and secret name (host-only: System > Settings lists any plugin's). */
export function SecretRow({
  pluginId,
  name,
  label,
}: {
  readonly pluginId: string;
  readonly name: string;
  readonly label: string;
}): ReactElement | null {
  const contract = { id: pluginId };
  const api = useApi();
  const owner = useUser().role === 'owner';
  const pluginName = usePlugin(contract.id)?.name ?? contract.id;
  const queryClient = useQueryClient();
  const key = ['secrets', contract.id] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: async () =>
      ((await api.get(pluginPath(contract.id, 'secrets'))) as { secrets: StoredSecret[] })
        .secrets as readonly StoredSecret[],
    enabled: owner,
  });
  const [draft, setDraft] = useState('');
  const [touched, setTouched] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  if (!owner) return null;
  const secretPath = `${pluginPath(contract.id, 'secrets')}/${encodeURIComponent(name)}`;
  const secret = query.data?.find((entry) => entry.name === name);
  const set = secret?.set === true;
  const store = (next: StoredSecret) => {
    queryClient.setQueryData<readonly StoredSecret[]>(key, (list) =>
      list?.map((entry) => (entry.name === next.name ? next : entry)),
    );
  };
  const blank = draft.trim() === '';

  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await api.delete(secretPath);
      if (secret) store({ ...secret, set: false });
      setConfirming(false);
    } catch (error) {
      toast({
        title: 'Clearing the secret failed',
        description: failureText(error),
        tone: 'danger',
      });
    } finally {
      setClearing(false);
    }
  };

  return (
    <Row
      label={label}
      value={
        query.data === undefined ? null : set ? (
          <Status tone="ok">Set</Status>
        ) : (
          <span className={styles.muted}>Not set</span>
        )
      }
      actions={
        <>
          {set ? (
            <Menu
              label={`${label} actions`}
              items={[
                {
                  label: 'Clear...',
                  tone: 'danger',
                  onSelect: () => {
                    setConfirming(true);
                  },
                },
              ]}
            />
          ) : null}
          <EditPopover<never>
            label={`Change ${label}`}
            align="end"
            trigger={
              <Button size="sm" disabled={query.data === undefined}>
                {set ? 'Replace' : 'Set'}
              </Button>
            }
            onOpen={() => {
              setDraft('');
              setTouched(false);
            }}
            invalid={blank}
            failureTitle="Saving the secret failed"
            onSubmit={async () => {
              if (blank) return 'Enter a value';
              try {
                store((await api.put(secretPath, { value: draft })) as StoredSecret);
                setDraft('');
                toast({ title: `${label} saved`, tone: 'success' });
                return null;
              } catch (error) {
                return failureText(error);
              }
            }}
          >
            <Field label={label} {...(touched && blank ? { error: 'Enter a value' } : {})}>
              <Input
                type="password"
                autoComplete="new-password"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setTouched(true);
                }}
                onKeyDown={(event) => {
                  // Enter is a submit attempt (Save is disabled while invalid): show why it can't.
                  if (event.key === 'Enter') setTouched(true);
                }}
              />
            </Field>
          </EditPopover>
          <ConfirmDialog
            open={confirming}
            title={`Clear ${label}?`}
            message={`${pluginName} can't use it until you set a new value.`}
            confirmLabel="Clear"
            tone="danger"
            busy={clearing}
            onConfirm={() => {
              void clear();
            }}
            onCancel={() => {
              setConfirming(false);
            }}
          />
        </>
      }
    />
  );
}

export interface CopyValueProps {
  readonly label: string;
  readonly value: string;
}

/** A value to copy elsewhere (a redirect URL), in monospace with a Copy button. */
export function CopyValue({ label, value }: CopyValueProps): ReactElement {
  const named = label.charAt(0).toLowerCase() + label.slice(1);
  return (
    <Row
      label={label}
      value={<code className={styles.code}>{value}</code>}
      actions={
        <Button
          size="sm"
          icon={Copy}
          aria-label={`Copy the ${named}`}
          onClick={() => {
            void (async () => {
              try {
                await navigator.clipboard.writeText(value);
                toast({ title: `Copied the ${named}`, tone: 'success' });
              } catch {
                toast({ title: 'Copying failed', tone: 'danger' });
              }
            })();
          }}
        >
          Copy
        </Button>
      }
    />
  );
}
