/**
 * Twitch's section on System > Accounts: the application (redirect URL, client ID, client secret;
 * owner only) and the broadcaster and bot accounts with Connect / Reconnect / Disconnect, their
 * login and live events connections.
 *
 * Connecting is a top-level navigation to `/api/p/twitch/auth/start` (OAuth needs one). Twitch's
 * callback comes back to System > Accounts with `?connected=<kind>` or `?error=<reason>`, shown as
 * a toast.
 *
 * Runs in the browser; imports the contract, the client and @petalbot/ui-sdk, never server code.
 */
import { useEffect, useId, useState } from 'react';
import {
  Banner,
  Button,
  ButtonLink,
  ConfirmDialog,
  CopyValue,
  LoadFailed,
  Menu,
  SecretValue,
  SettingValue,
  Spinner,
  Status,
  SurfaceSection,
  Table,
  Toggletip,
  definePanel,
  toast,
  usePermission,
  usePermissionsLoaded,
  useUser,
} from '@petalbot/ui-sdk';
import { api } from './client.ts';
import {
  twitchContract,
  type AccountKind,
  type AccountStatus,
  type SocketState,
  type TwitchStatus,
} from './contract.ts';
import styles from './panel.module.css';
import { SCOPE_PURPOSES } from './scopes.ts';

const ROLE_NAME: Record<AccountKind, string> = { broadcaster: 'broadcaster', bot: 'bot' };
const TITLE: Record<AccountKind, string> = { broadcaster: 'Broadcaster', bot: 'Bot' };

/** What the OAuth callback's `?error=` means for the owner. */
const ERROR_TEXT: Readonly<Record<string, string>> = {
  'not-configured': 'Set up the Twitch application first',
  'invalid-state': 'The login expired. Try again',
  denied: 'Twitch login was cancelled',
  'same-account': 'Use a different Twitch account for the bot and the broadcaster',
  'missing-scopes': 'Twitch did not grant every permission. Try again',
  'exchange-failed': 'Could not finish the Twitch login',
};

/** Shows the OAuth callback's outcome once, then removes it from the URL. */
function useLoginResult(): void {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const error = params.get('error');
    if (connected === null && error === null) return;
    if (connected === 'broadcaster' || connected === 'bot') {
      toast({ title: `Connected the ${ROLE_NAME[connected]} account`, tone: 'success' });
    } else if (error !== null) {
      const text = Object.hasOwn(ERROR_TEXT, error) ? ERROR_TEXT[error] : undefined;
      toast({ title: text ?? 'Could not finish the Twitch login', tone: 'danger' });
    }
    params.delete('connected');
    params.delete('error');
    const rest = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${rest === '' ? '' : `?${rest}`}${window.location.hash}`,
    );
  }, []);
}

/** Connections are where people troubleshoot, so the healthy state is explicit too. */
function SocketMark({ state }: { readonly state: SocketState }) {
  switch (state) {
    case 'connected':
      return <Status tone="ok">Connected</Status>;
    case 'connecting':
      return <span className={styles.muted}>Connecting...</span>;
    case 'disconnected':
      return <Status tone="danger">Disconnected</Status>;
    case 'off':
      return <span className={styles.muted}>Off</span>;
  }
}

function LoginMark({ account }: { readonly account: AccountStatus | null }) {
  if (!account) return <span className={styles.muted}>Not connected</span>;
  return account.state === 'connected' ? (
    <Status tone="ok">Connected</Status>
  ) : (
    <Status tone="warning">Reconnect required</Status>
  );
}

/** "Reconnect the bot so it can see who is in chat (moderator:read:chatters)." */
function missingScopesText(
  kind: AccountKind,
  scopes: readonly string[],
  canConnect: boolean,
): string {
  const parts = scopes.map((scope) => {
    const purpose = SCOPE_PURPOSES[scope];
    return purpose === undefined ? scope : `${purpose} (${scope})`;
  });
  const listed =
    parts.length <= 1
      ? parts.join('')
      : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`;
  const why = scopes.some((scope) => scope in SCOPE_PURPOSES) ? 'so it can' : 'to allow:';
  const ask = canConnect ? 'Reconnect' : 'Ask the owner to reconnect';
  return `${ask} the ${ROLE_NAME[kind]} ${why} ${listed}.`;
}

/**
 * Whether the row shows Reconnect as a button: the login needs it or scopes are missing.
 * Otherwise Reconnect waits in the row's "..." menu.
 */
function needsReconnect(account: AccountStatus): boolean {
  return account.state !== 'connected' || account.missingScopes.length > 0;
}

const notEmpty = (value: string): string | null =>
  value.trim() === '' ? 'Enter the client ID' : null;

/** The owner's application rows; numbered steps until it is set up. */
function Application({ status }: { readonly status: TwitchStatus }) {
  const owner = useUser().role === 'owner';
  const notSetUp = status.configured ? null : <Status tone="warning">Not set up</Status>;
  if (!owner) {
    // Mods can't change the credentials, so only whether they are missing matters to them.
    return status.configured ? null : (
      <SurfaceSection title="Application" actions={notSetUp}>
        <p className={styles.note}>The Twitch application isn't set up.</p>
      </SurfaceSection>
    );
  }
  const rows = {
    redirect: <CopyValue label="Redirect URL" value={status.redirectUrl} />,
    clientId: (
      <SettingValue contract={twitchContract} name="clientId" label="Client ID" check={notEmpty} />
    ),
    secret: <SecretValue contract={twitchContract} name="clientSecret" label="Client secret" />,
  };
  return (
    <SurfaceSection title="Application" actions={notSetUp}>
      {status.credentialsRejected ? (
        <Banner tone="danger">Twitch rejected the client ID or secret.</Banner>
      ) : null}
      {status.configured ? (
        <div>
          {rows.redirect}
          {rows.clientId}
          {rows.secret}
        </div>
      ) : (
        <ol className={styles.steps}>
          <li>
            <p className={styles.step}>
              Create an application at{' '}
              <a href="https://dev.twitch.tv/console" target="_blank" rel="noreferrer">
                dev.twitch.tv/console
              </a>{' '}
              with this redirect URL:
            </p>
            {rows.redirect}
          </li>
          <li>{rows.clientId}</li>
          <li>{rows.secret}</li>
        </ol>
      )}
    </SurfaceSection>
  );
}

function AccountRow({
  kind,
  account,
  events,
  canConnect,
  configured,
}: {
  readonly kind: AccountKind;
  readonly account: AccountStatus | null;
  /** The account's live events connection (EventSub). */
  readonly events: SocketState;
  /** Owners, and mods with Connect accounts. */
  readonly canConnect: boolean;
  /** The application is set up, so Connect can work. */
  readonly configured: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const hintId = useId();
  const disconnect = api.twitch.disconnect.useMutation({
    success: `Disconnected the ${ROLE_NAME[kind]} account`,
    error: 'Could not disconnect',
  });
  const start = `/api/p/twitch/auth/start?account=${kind}`;
  const verb = account ? 'Reconnect' : 'Connect';
  // Connect, or a Reconnect the account needs, is a visible button; a routine Reconnect is in
  // the menu next to Disconnect.
  const shown = !account || needsReconnect(account);
  const blockedHint = 'Set up the application first';
  let button = null;
  if (shown && configured) {
    button = (
      <ButtonLink
        size="sm"
        variant={account ? 'tertiary' : 'secondary'}
        href={start}
        aria-label={`${verb} ${ROLE_NAME[kind]}`}
      >
        {verb}
      </ButtonLink>
    );
  } else if (shown) {
    button = (
      <span className={styles.blocked}>
        <span id={hintId} className={styles.hint}>
          {blockedHint}
        </span>
        <Button
          size="sm"
          variant={account ? 'tertiary' : 'secondary'}
          disabled
          aria-label={`${verb} ${ROLE_NAME[kind]}`}
          aria-describedby={hintId}
        >
          {verb}
        </Button>
      </span>
    );
  }
  return (
    <tr role="row">
      <td role="cell" data-cell="role">
        {TITLE[kind]}
        {account ? <span className={styles.inlineAccount}>{account.displayName}</span> : null}
      </td>
      <td role="cell" data-cell="account">
        {account ? account.displayName : <span className={styles.muted}>-</span>}
      </td>
      <td role="cell" data-cell="login" data-label="Login">
        <LoginMark account={account} />
      </td>
      <td role="cell" data-cell="events" data-label="Events">
        <SocketMark state={events} />
      </td>
      {canConnect ? (
        <td role="cell" data-actions data-cell="actions">
          <div className={styles.actions}>
            {account ? (
              <Menu
                label={`${TITLE[kind]} actions`}
                items={[
                  ...(shown
                    ? []
                    : [
                        {
                          label: 'Reconnect',
                          disabled: !configured,
                          ...(configured ? {} : { hint: blockedHint }),
                          onSelect: () => {
                            // A top-level navigation: OAuth needs one.
                            window.location.assign(start);
                          },
                        },
                      ]),
                  {
                    label: 'Disconnect...',
                    tone: 'danger' as const,
                    disabled: disconnect.isPending,
                    onSelect: () => {
                      setConfirming(true);
                    },
                  },
                ]}
              />
            ) : null}
            {button}
          </div>
          <ConfirmDialog
            open={confirming}
            title={`Disconnect the ${ROLE_NAME[kind]} account?`}
            message="PetalBot revokes its access at Twitch and forgets the account."
            confirmLabel="Disconnect"
            tone="danger"
            busy={disconnect.isPending}
            onConfirm={() => {
              setConfirming(false);
              disconnect.mutate({ account: kind });
            }}
            onCancel={() => {
              setConfirming(false);
            }}
          />
        </td>
      ) : null}
    </tr>
  );
}

function BotNotes({ status }: { readonly status: TwitchStatus }) {
  if (!status.bot) return <Banner>Connect a bot account to enable chat.</Banner>;
  if (status.botRole === 'vip') {
    return (
      <Banner tone="warning">
        The bot isn't a moderator, so it can't time out or delete messages.
      </Banner>
    );
  }
  if (status.botRole === 'none') {
    return (
      <Banner tone="warning">
        The bot isn't a moderator, so it can't time out or delete messages and has a lower chat rate
        limit.
      </Banner>
    );
  }
  return null;
}

function TwitchAccounts() {
  useLoginResult();
  const canConnect = usePermission('twitch.connectAccounts');
  // The note waits for the grants, so it doesn't flash before they arrive.
  const permissionsLoaded = usePermissionsLoaded();
  const query = api.twitch.status.useQuery();
  const status = query.data;
  if (!status) {
    return query.isError ? (
      <LoadFailed
        what="the Twitch status"
        onRetry={() => {
          void query.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading Twitch" />
    );
  }
  const kinds: readonly AccountKind[] = ['broadcaster', 'bot'];
  return (
    <>
      <Application status={status} />
      <SurfaceSection title="Accounts">
        {canConnect || !permissionsLoaded ? null : (
          <p className={styles.permissionNote}>
            Only the owner can connect accounts.
            <Toggletip label="About connecting accounts">
              Owners can allow it under <a href="/admin/permissions">Permissions</a>.
            </Toggletip>
          </p>
        )}
        {/* On narrow widths each row stacks (Login and Events labelled), so nothing scrolls
            sideways; the explicit roles keep it a table for screen readers. */}
        <div className={styles.accountsTable}>
          <Table label="Twitch accounts">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader">Role</th>
                <th role="columnheader" data-cell="account">
                  Account
                </th>
                <th role="columnheader">Login</th>
                <th role="columnheader">Events</th>
                {canConnect ? (
                  <th role="columnheader" data-actions>
                    <span className={styles.visuallyHidden}>Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {kinds.map((kind) => (
                <AccountRow
                  key={kind}
                  kind={kind}
                  account={status[kind]}
                  events={status.eventSub[kind]}
                  canConnect={canConnect}
                  configured={status.configured}
                />
              ))}
            </tbody>
          </Table>
        </div>
        <BotNotes status={status} />
        {kinds.map((kind) => {
          const account = status[kind];
          return account && account.missingScopes.length > 0 ? (
            <Banner key={kind} tone="warning">
              {missingScopesText(kind, account.missingScopes, canConnect)}
            </Banner>
          ) : null;
        })}
      </SurfaceSection>
    </>
  );
}

export default definePanel(twitchContract, {
  accounts: TwitchAccounts,
  redirects: { accounts: '/admin/accounts' },
});
