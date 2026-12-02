/**
 * The Test chat page: type as a test viewer on the dev-only connection and see what the bot
 * answers there.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { MessageSquareDashed } from 'lucide-react';
import {
  Button,
  Checkbox,
  EmptyState,
  Field,
  Input,
  LoadFailed,
  PageActions,
  Spinner,
  Time,
  Toggletip,
  definePanel,
} from '@petalbot/ui-sdk';
import { api } from './client.ts';
import { testChatContract, type Line } from './contract.ts';
import styles from './panel.module.css';

const BADGES = [
  ['broadcaster', 'Broadcaster'],
  ['moderator', 'Mod'],
  ['vip', 'VIP'],
  ['subscriber', 'Sub'],
] as const;
type Badge = (typeof BADGES)[number][0];

const MARKS: Readonly<Record<Badge, string>> = {
  broadcaster: '[broadcaster]',
  moderator: '[mod]',
  vip: '[vip]',
  subscriber: '[sub]',
};

function LineView({ line }: { readonly line: Line }) {
  if (line.from === 'note') {
    return (
      <li className={styles.noteLine}>
        <span className={styles.time}>
          <Time at={line.at} format="diagnostic" />
        </span>{' '}
        {line.text}
      </li>
    );
  }
  const marks = BADGES.flatMap(([badge]) =>
    line.user?.badges[badge] === true ? [MARKS[badge]] : [],
  );
  return (
    <li className={line.from === 'bot' ? styles.bot : styles.line}>
      <span className={styles.time}>
        <Time at={line.at} format="diagnostic" />
      </span>{' '}
      <span className={styles.name}>{line.user?.displayName ?? ''}</span>
      {marks.map((mark) => (
        <span key={mark} className={styles.mark}>
          {' '}
          {mark}
        </span>
      ))}{' '}
      <span className={line.deleted === true ? styles.deletedText : styles.text}>{line.text}</span>
      {line.deleted === true ? <span className={styles.deletedMark}> (deleted)</span> : null}
    </li>
  );
}

const LOGIN = /^[a-zA-Z0-9_]{1,25}$/;

/** Who the page chats as: remembered in this browser from the last send. */
interface Identity {
  readonly login: string;
  readonly badges: Partial<Record<Badge, true>>;
}

const STORAGE_KEY = 'petalbot.test-chat.identity';
const DEFAULT_IDENTITY: Identity = { login: 'testviewer', badges: {} };

function loadIdentity(): Identity {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as {
      login?: unknown;
      badges?: unknown;
    } | null;
    if (typeof stored?.login !== 'string' || !LOGIN.test(stored.login)) return DEFAULT_IDENTITY;
    const saved = (stored.badges ?? {}) as Partial<Record<string, unknown>>;
    return {
      login: stored.login,
      badges: Object.fromEntries(
        BADGES.flatMap(([badge]) => (saved[badge] === true ? [[badge, true]] : [])),
      ),
    };
  } catch {
    return DEFAULT_IDENTITY;
  }
}

function saveIdentity(identity: Identity): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Storage blocked (private mode): the identity is just not remembered.
  }
}
/** Within this many pixels of the end counts as reading the newest line. */
const BOTTOM_SLACK = 24;

function TestChatPage() {
  const transcript = api['test-chat'].transcript.useQuery();
  const say = api['test-chat'].say.useMutation({ error: 'Could not send' });
  const clear = api['test-chat'].clear.useMutation({ error: 'Could not clear' });
  const [identity] = useState(loadIdentity);
  const [login, setLogin] = useState(identity.login);
  const [loginTouched, setLoginTouched] = useState(false);
  const [badges, setBadges] = useState<Partial<Record<Badge, true>>>(identity.badges);
  const [text, setText] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  /** Whether the reader was at the newest line before the next one arrived. */
  const atBottom = useRef(true);
  const badgesLabel = useId();
  const lines = transcript.data ?? [];
  const lastId = lines.at(-1)?.id;
  useEffect(() => {
    // An empty transcript (after Clear) has nothing to scroll away from.
    if (lines.length === 0) atBottom.current = true;
    const element = log.current;
    // Only the transcript box scrolls, never the page; a reader scrolled up stays put.
    if (element !== null && atBottom.current) element.scrollTop = element.scrollHeight;
  }, [lastId, lines.length]);

  const typed = login.trim();
  const loginValid = LOGIN.test(typed);
  const [sendTried, setSendTried] = useState(false);
  const loginError =
    (loginTouched || sendTried) && !loginValid
      ? typed === ''
        ? 'Enter a login'
        : 'Use 1-25 letters, digits or _'
      : undefined;
  const message = text.trim();
  const canSend = message !== '' && loginValid;
  const send = () => {
    // An invalid login says why by the field instead of leaving Send silently disabled.
    setSendTried(true);
    if (!canSend) return;
    saveIdentity({ login: typed, badges });
    // The box clears at once for fast typing; a failed send puts the text back if it is empty.
    const restore = () => {
      setText((current) => (current === '' ? message : current));
    };
    // mutateAsync, not mutate's per-call callbacks: TanStack runs those only for the latest
    // call, so a failure overtaken by a second send would lose its text.
    say.mutateAsync({ login: typed, displayName: typed, badges, text: message }).then((result) => {
      if (!result.ok) restore();
    }, restore);
    setText('');
    box.current?.focus();
  };

  return (
    <div className={styles.page}>
      <PageActions>
        <Button
          variant="ghost"
          onClick={() => {
            clear.mutate();
          }}
        >
          Clear
        </Button>
      </PageActions>
      <p className={styles.note}>
        Messages here reach commands, flows and currency like Twitch chat.
        <Toggletip label="About the test chat">
          Replies stay here. Actions that target Twitch (a flow sending to Twitch, a broadcast)
          still go to Twitch. The test chat is never live, so nothing is earned while watching.
        </Toggletip>
      </p>
      {transcript.data === undefined ? (
        transcript.isError ? (
          <LoadFailed
            what="the test chat"
            onRetry={() => {
              void transcript.refetch();
            }}
          />
        ) : (
          <Spinner label="Loading the test chat" />
        )
      ) : (
        // The log stays mounted when empty, so screen readers announce the first new line.
        <div
          ref={log}
          role="log"
          aria-live="polite"
          aria-label="Test chat messages"
          className={styles.log}
          onScroll={(event) => {
            const element = event.currentTarget;
            atBottom.current =
              element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK;
          }}
        >
          {lines.length === 0 ? (
            <EmptyState title="No messages yet" />
          ) : (
            <ul className={styles.lines}>
              {lines.map((line) => (
                <LineView key={line.id} line={line} />
              ))}
            </ul>
          )}
        </div>
      )}
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <div className={styles.as}>
          <Field label="As" {...(loginError === undefined ? {} : { error: loginError })}>
            <Input
              value={login}
              maxLength={25}
              onChange={(event) => {
                setLogin(event.target.value);
                setLoginTouched(true);
              }}
            />
          </Field>
        </div>
        <div className={styles.badges} role="group" aria-labelledby={badgesLabel}>
          <span id={badgesLabel} className={styles.groupLabel}>
            Badges
          </span>
          <div className={styles.badgeBoxes}>
            {BADGES.map(([badge, label]) => (
              <Checkbox
                key={badge}
                label={label}
                checked={badges[badge] === true}
                onCheckedChange={(on) => {
                  setBadges(
                    Object.fromEntries(
                      BADGES.flatMap(([other]) => {
                        const set = other === badge ? on : badges[other] === true;
                        return set ? [[other, true]] : [];
                      }),
                    ),
                  );
                }}
              />
            ))}
          </div>
        </div>
        <div className={styles.message}>
          <Field label="Message">
            <Input
              ref={box}
              placeholder="e.g. !points"
              value={text}
              maxLength={500}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
          </Field>
        </div>
        <Button type="submit" variant="primary" disabled={message === ''}>
          Send
        </Button>
      </form>
    </div>
  );
}

export default definePanel(testChatContract, {
  pages: [
    {
      path: 'chat',
      title: 'Test chat',
      icon: MessageSquareDashed,
      minRole: 'mod',
      component: TestChatPage,
    },
  ],
});
