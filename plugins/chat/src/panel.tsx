/**
 * The Chat widget: the recent messages of every connection, live, and a send box.
 *
 * Messages from the bot's account are set apart; deleted ones stay, struck through. With more
 * than one connection each message names its connection, and a picker chooses where to send.
 */
import { useState } from 'react';
import { Trash } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  Input,
  Select,
  Spinner,
  createStore,
  definePanel,
  useStore,
} from '@petalbot/ui-sdk';
import { api } from './client.ts';
import { chatContract, type ConnectionInfo, type RecentMessage } from './contract.ts';
import { localMessages, type LocalMessage } from './pending.ts';
import styles from './panel.module.css';

/** Where the send box sends; kept across navigation, reset by a reload. */
const target = createStore({ connection: '' }, { name: 'chat.target' });

function Message({
  message,
  showSource,
}: {
  readonly message: RecentMessage;
  readonly showSource: boolean;
}) {
  const deleteMessage = api.chat.delete.useMutation({ error: 'Could not delete message' });
  return (
    <li
      className={styles.message}
      data-from-bot={message.fromBot || undefined}
      data-deleted={message.deleted || undefined}
    >
      {!message.deleted && (
        <IconButton
          className={styles.deleteMessage}
          label="Delete Message"
          icon={Trash}
          size="md"
          onClick={() => {
            deleteMessage.mutate({
              target: { connection: message.source.connection },
              messageId: message.id,
            });
          }}
        />
      )}
      <div className={styles.messageContent}>
        {/* Real spaces between the parts, so screen readers and copies keep the words apart. */}
        {showSource ? (
          <>
            <Badge>{message.source.connection}</Badge>{' '}
          </>
        ) : null}
        {message.fromBot ? (
          <>
            <Badge tone="accent">bot</Badge>{' '}
          </>
        ) : null}
        <span className={styles.author}>{message.user.displayName}:</span>{' '}
        <span className={styles.text}>{message.text}</span>
        {message.deleted ? <span className={styles.note}> (deleted)</span> : null}
      </div>
    </li>
  );
}

/**
 * A message this tab sent that the platform hasn't echoed yet: normal at first, dimmed with
 * "sending..." after a second, marked "not sent" when it failed (the toast says why). The
 * bot's name is only known from its earlier messages, so it may be missing.
 */
function LocalMessageItem({
  message,
  showSource,
}: {
  readonly message: LocalMessage;
  readonly showSource: boolean;
}) {
  return (
    <li className={styles.message} data-from-bot data-state={message.state}>
      <div className={styles.messageContent}>
        {showSource ? (
          <>
            <Badge>{message.connection}</Badge>{' '}
          </>
        ) : null}
        <Badge tone="accent">bot</Badge>{' '}
        {message.author === undefined ? null : (
          <>
            <span className={styles.author}>{message.author}:</span>{' '}
          </>
        )}
        <span className={styles.text}>{message.text}</span>
        {message.state === 'slow' ? <span className={styles.note}> (sending...)</span> : null}
        {message.state === 'failed' ? <span className={styles.failed}> (not sent)</span> : null}
      </div>
    </li>
  );
}

type Shown =
  | { readonly kind: 'recent'; readonly message: RecentMessage }
  | { readonly kind: 'local'; readonly message: LocalMessage };

/** Recent messages and this tab's unechoed sends, oldest first (a stable sort by time). */
function merge(recent: readonly RecentMessage[], local: readonly LocalMessage[]): Shown[] {
  return [
    ...recent.map((message): Shown => ({ kind: 'recent', message })),
    ...local.map((message): Shown => ({ kind: 'local', message })),
  ].toSorted((a, b) => a.message.timestamp - b.message.timestamp);
}

/** The connection to send to: the picked one while it exists, else the default, else the first. */
function chosen(
  connections: readonly ConnectionInfo[],
  picked: string,
): ConnectionInfo | undefined {
  return (
    connections.find((connection) => connection.id === picked) ??
    connections.find((connection) => connection.isDefault) ??
    connections[0]
  );
}

function SendBox({ connections }: { readonly connections: readonly ConnectionInfo[] }) {
  const picked = useStore(target, (state) => state.connection);
  const [text, setText] = useState('');
  const send = api.chat.send.useMutation({ error: 'Could not send the message' });
  const sendable = connections.filter((connection) => connection.capabilities.includes('send'));
  const connection = chosen(sendable, picked);
  if (!connection) {
    return <p className={styles.note}>No chat connection can send messages</p>;
  }
  return (
    <form
      className={styles.send}
      onSubmit={(event) => {
        event.preventDefault();
        // The message shows in the list at once (usePending in ChatWidget), so the box clears.
        send.mutate({ target: { connection: connection.id }, text });
        setText('');
      }}
    >
      {sendable.length > 1 ? (
        <Select
          aria-label="Send to"
          value={connection.id}
          options={sendable.map((option) => ({ value: option.id, label: option.id }))}
          onChange={(event) => {
            target.set({ connection: event.target.value });
          }}
        />
      ) : null}
      <Input
        aria-label="Message"
        placeholder={`Send to ${connection.id}`}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <Button type="submit" variant="primary" disabled={text.trim() === ''}>
        Send
      </Button>
    </form>
  );
}

function ChatWidget() {
  const recent = api.chat.recent.useQuery();
  const connections = api.chat.connections.useQuery();
  const sends = api.chat.send.usePending();
  if (recent.isPending || connections.isPending) return <Spinner label="Loading the chat" />;
  const list = connections.data ?? [];
  const messages = recent.data ?? [];
  const shown = merge(messages, localMessages(messages, sends));
  return (
    <div className={styles.widget}>
      {shown.length === 0 ? (
        <EmptyState title={list.length === 0 ? 'No chat connected' : 'No messages yet'} />
      ) : (
        // Newest first in a column-reverse list: the view stays at the newest message.
        <ol className={styles.messages} aria-label="Chat messages">
          {shown
            .toReversed()
            .map((item) =>
              item.kind === 'recent' ? (
                <Message
                  key={JSON.stringify([item.message.source.connection, item.message.id])}
                  message={item.message}
                  showSource={list.length > 1}
                />
              ) : (
                <LocalMessageItem
                  key={`local:${item.message.key}`}
                  message={item.message}
                  showSource={list.length > 1}
                />
              ),
            )}
        </ol>
      )}
      <SendBox connections={list} />
    </div>
  );
}

export default definePanel(chatContract, {
  widgets: {
    chat: {
      title: 'Chat',
      description: 'Recent chat messages and a send box',
      minRole: 'mod',
      component: ChatWidget,
    },
  },
});
