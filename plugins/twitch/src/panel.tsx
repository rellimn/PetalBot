/**
 * The Twitch page: the application's redirect URL, the broadcaster and bot accounts with
 * Connect / Reconnect / Disconnect (owner only), the bot's role and the EventSub connections.
 *
 * Connecting is a top-level navigation to `/api/p/twitch/auth/start` (OAuth needs one). Twitch's
 * callback comes back here with `?connected=<kind>` or `?error=<reason>`, shown as a toast.
 *
 * Runs in the browser; imports the contract, the client and @petalbot/ui-sdk, never server code.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Radio } from 'lucide-react';
import {
  Status,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Spinner,
  definePanel,
  toast,
  usePermission,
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
const ERROR_TEXT: Record<string, string> = {
  'not-configured': 'Set the client ID and secret first',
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
      toast({ title: ERROR_TEXT[error] ?? 'Could not finish the Twitch login', tone: 'danger' });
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
      return <Status tone="off">Off</Status>;
  }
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
  const ask = canConnect ? 'Reconnect' : 'Ask the streamer to reconnect';
  return `${ask} the ${ROLE_NAME[kind]} ${why} ${listed}.`;
}

function AccountCard({
  kind,
  account,
  events,
  canConnect,
  children,
}: {
  readonly kind: AccountKind;
  readonly account: AccountStatus | null;
  /** The account's live events connection (EventSub). */
  readonly events: SocketState;
  /** Owners, and mods with Connect accounts. */
  readonly canConnect: boolean;
  readonly children?: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const disconnect = api.twitch.disconnect.useMutation({
    success: `Disconnected the ${ROLE_NAME[kind]} account`,
    error: 'Could not disconnect',
  });
  const start = `/api/p/twitch/auth/start?account=${kind}`;
  const verb = account ? 'Reconnect' : 'Connect';
  return (
    <Card
      title={TITLE[kind]}
      actions={
        canConnect ? (
          <div className={styles.row}>
            <a className={styles.link} href={start} aria-label={`${verb} ${ROLE_NAME[kind]}`}>
              {verb}
            </a>
            {account ? (
              <Button
                variant="danger"
                size="sm"
                aria-label={`Disconnect ${ROLE_NAME[kind]}`}
                loading={disconnect.isPending}
                onClick={() => {
                  setConfirming(true);
                }}
              >
                Disconnect
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      <div className={styles.row}>
        {account ? (
          <>
            <span>{account.displayName}</span>
            {account.state === 'connected' ? (
              <Status tone="ok">Connected</Status>
            ) : (
              <Status tone="warning">Reconnect required</Status>
            )}
          </>
        ) : (
          <span className={styles.muted}>Not connected</span>
        )}
      </div>
      <div className={styles.row}>
        <span>Events</span> <SocketMark state={events} />
      </div>
      {account && account.missingScopes.length > 0 ? (
        <Banner tone="warning">{missingScopesText(kind, account.missingScopes, canConnect)}</Banner>
      ) : null}
      {children}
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
    </Card>
  );
}

function BotNotes({ status }: { readonly status: TwitchStatus }) {
  if (!status.bot) return <Banner>Connect a bot account to enable chat</Banner>;
  if (status.botRole === 'none' || status.botRole === 'vip') {
    return (
      <Banner tone="warning">
        Bot is not a moderator: lower chat rate limit, no timeouts or deletions
      </Banner>
    );
  }
  return null;
}

function TwitchPage() {
  useLoginResult();
  const canConnect = usePermission('twitch.connectAccounts');
  const query = api.twitch.status.useQuery();
  const status = query.data;
  if (!status) return <Spinner />;
  return (
    <div className={styles.page}>
      <Card title="Application">
        {status.credentialsRejected ? (
          <Banner tone="danger">
            Twitch rejected the client ID or secret. Save the current ones from your Twitch
            application
          </Banner>
        ) : null}
        <p className={styles.muted}>
          {status.configured ? null : 'Not configured. '}
          Register this redirect URL in your Twitch application, then set its{' '}
          <a href="/settings/twitch">Client ID and secret</a>.
        </p>
        <div className={styles.row}>
          <code className={styles.url}>{status.redirectUrl}</code>
          <Button
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(status.redirectUrl).then(() => {
                toast({ title: 'Copied the redirect URL', tone: 'success' });
              });
            }}
          >
            Copy
          </Button>
        </div>
      </Card>
      {canConnect ? null : (
        <p className={styles.muted}>Mods can't connect accounts (Admin &gt; Permissions).</p>
      )}
      <AccountCard
        kind="broadcaster"
        account={status.broadcaster}
        events={status.eventSub.broadcaster}
        canConnect={canConnect}
      />
      <AccountCard
        kind="bot"
        account={status.bot}
        events={status.eventSub.bot}
        canConnect={canConnect}
      >
        <BotNotes status={status} />
      </AccountCard>
    </div>
  );
}

export default definePanel(twitchContract, {
  pages: [
    {
      path: 'accounts',
      title: 'Accounts',
      icon: Radio,
      group: 'system',
      minRole: 'mod',
      component: TwitchPage,
    },
  ],
});
