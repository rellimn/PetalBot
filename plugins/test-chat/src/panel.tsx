/**
 * The Test chat page: type as a test viewer on the dev-only connection and see what the bot
 * answers there.
 */
import { useEffect, useRef, useState } from 'react';
import { MessageSquareDashed } from 'lucide-react';
import { Button, Card, EmptyState, Input, Spinner, definePanel } from '@petalbot/ui-sdk';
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

const time = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function LineView({ line }: { readonly line: Line }) {
  if (line.from === 'note') {
    return (
      <li className={styles.note}>
        <span className={styles.time}>{time(line.at)}</span> {line.text}
      </li>
    );
  }
  const marks = BADGES.flatMap(([badge]) =>
    line.user?.badges[badge] === true ? [MARKS[badge]] : [],
  );
  return (
    <li className={line.from === 'bot' ? styles.bot : styles.line}>
      <span className={styles.time}>{time(line.at)}</span>{' '}
      <span className={styles.name}>{line.user?.displayName ?? ''}</span>
      {marks.map((mark) => (
        <span key={mark} className={styles.mark}>
          {mark}
        </span>
      ))}
      <span className={styles.text}>{line.text}</span>
    </li>
  );
}

function TestChatPage() {
  const transcript = api['test-chat'].transcript.useQuery();
  const say = api['test-chat'].say.useMutation({ error: 'Could not send' });
  const clear = api['test-chat'].clear.useMutation({ error: 'Could not clear' });
  const [login, setLogin] = useState('testviewer');
  const [badges, setBadges] = useState<Partial<Record<Badge, true>>>({});
  const [text, setText] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLLIElement>(null);
  const lines = transcript.data ?? [];
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines.length]);

  const message = text.trim();
  const canSend = message !== '' && /^[a-zA-Z0-9_]{1,25}$/.test(login.trim());
  const send = () => {
    if (!canSend) return;
    say.mutate({ login: login.trim(), badges, text: message });
    setText('');
    box.current?.focus();
  };

  return (
    <Card
      title="Test chat"
      actions={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            clear.mutate();
          }}
        >
          Clear
        </Button>
      }
    >
      <div className={styles.page}>
        <p className={styles.muted}>
          Commands, flows and currency see these messages like Twitch chat, and replies to them stay
          here. Actions that target Twitch (a flow sending to Twitch, a broadcast) still go to
          Twitch. Never live, so nothing is earned while watching.
        </p>
        {transcript.isPending ? (
          <Spinner label="Loading the test chat" />
        ) : lines.length === 0 ? (
          <EmptyState title="No messages yet" />
        ) : (
          <ul className={styles.lines} aria-label="Test chat messages">
            {lines.map((line) => (
              <LineView key={line.id} line={line} />
            ))}
            <li ref={end} aria-hidden className={styles.end} />
          </ul>
        )}
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <Input
            aria-label="As"
            className={styles.as}
            value={login}
            maxLength={25}
            onChange={(event) => {
              setLogin(event.target.value);
            }}
          />
          <div className={styles.badges} role="group" aria-label="Badges">
            {BADGES.map(([badge, label]) => (
              <Button
                key={badge}
                size="sm"
                variant={badges[badge] === true ? 'primary' : 'ghost'}
                aria-pressed={badges[badge] === true}
                onClick={() => {
                  setBadges(
                    Object.fromEntries(
                      BADGES.flatMap(([other]) => {
                        const on =
                          other === badge ? badges[other] !== true : badges[other] === true;
                        return on ? [[other, true]] : [];
                      }),
                    ),
                  );
                }}
              >
                {label}
              </Button>
            ))}
          </div>
          <Input
            ref={box}
            aria-label="Message"
            placeholder="Message, e.g. !points"
            className={styles.message}
            value={text}
            maxLength={500}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          <Button type="submit" variant="primary" disabled={!canSend}>
            Send
          </Button>
        </form>
      </div>
    </Card>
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
