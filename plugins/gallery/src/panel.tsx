/**
 * The component gallery (dev only): every @petalbot/ui-sdk component in its states, with a
 * scheme and density switch for checking them. The switch writes the attributes on <html>
 * without saving preferences; leaving the page restores your own.
 */
import { useEffect, useState, type ReactNode } from 'react';
import {
  icons,
  Banner,
  Button,
  ButtonLink,
  Card,
  Checkbox,
  ConfirmDialog,
  CopyValue,
  Dialog,
  EditPopover,
  EmptyState,
  ExpandChevron,
  Field,
  IconButton,
  Input,
  ListDetail,
  ListEditor,
  LoadFailed,
  Menu,
  MoreOptions,
  Notification,
  NumberInput,
  FilterInput,
  Numeric,
  Popover,
  SegmentedControl,
  Select,
  SelectionList,
  SortHeader,
  Spinner,
  Status,
  StatusDot,
  SaveFooter,
  Surface,
  SurfaceSection,
  Switch,
  Table,
  Tabs,
  Tag,
  TagInput,
  Textarea,
  Time,
  definePanel,
  sortRows,
  toast,
  useSort,
  PillField,
  ValueEditPopover,
  ValuePicker,
  ValuePopover,
  SearchMenu,
  SelectButton,
  type SearchMenuEntry,
  type SearchMenuGroup,
  type ValueGroup,
} from '@petalbot/ui-sdk';
import { galleryContract } from './contract.ts';
import styles from './panel.module.css';

function Section({
  title,
  plain = false,
  children,
}: {
  readonly title: string;
  /** Without the section's own fill, for components that are surfaces themselves. */
  readonly plain?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section className={styles.section} data-plain={plain || undefined} aria-label={title}>
      <h2 className={styles.heading}>{title}</h2>
      <div className={styles.body}>{children}</div>
    </section>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <div className={styles.items}>{children}</div>
    </div>
  );
}

/** Buttons that set a data attribute on <html>, pressed when it matches. */
function Switcher({
  attribute,
  options,
}: {
  readonly attribute: 'scheme' | 'density';
  readonly options: readonly { readonly value: string; readonly label: string }[];
}) {
  const [current, setCurrent] = useState(document.documentElement.dataset[attribute]);
  return (
    <div className={styles.items} role="group" aria-label={attribute}>
      {options.map((option) => (
        <Button
          key={option.value}
          size="sm"
          variant={current === option.value ? 'primary' : 'secondary'}
          aria-pressed={current === option.value}
          onClick={() => {
            const root = document.documentElement;
            root.dataset[attribute] = option.value;
            // Native controls (select popups, scrollbars) follow color-scheme, set inline.
            if (attribute === 'scheme') {
              root.style.colorScheme = option.value === 'light' ? 'light' : 'dark';
            }
            setCurrent(option.value);
          }}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}

function Buttons() {
  return (
    <Section title="Buttons">
      {(['md', 'sm'] as const).map((size) => (
        <Row key={size} label={size === 'md' ? 'Default size' : 'Small'}>
          <Button size={size} variant="primary">
            Save
          </Button>
          <Button size={size} variant="tertiary" icon={icons.Add}>
            New command
          </Button>
          <Button size={size}>Secondary</Button>
          <Button size={size} variant="ghost">
            Discard
          </Button>
          <Button size={size} variant="danger">
            Delete
          </Button>
          <Button size={size} disabled>
            Disabled
          </Button>
          <Button size={size} loading>
            Loading
          </Button>
        </Row>
      ))}
      <Row label="Links styled as buttons">
        <ButtonLink variant="tertiary" href="/p/gallery/gallery">
          Open the gallery
        </ButtonLink>
        <ButtonLink href="/p/gallery/gallery">Secondary link</ButtonLink>
        <ButtonLink size="sm" variant="ghost" href="/p/gallery/gallery">
          Small ghost link
        </ButtonLink>
      </Row>
      <Row label="Icon buttons">
        <IconButton label="Pin" icon={icons.Star} />
        <IconButton label="Settings" icon={icons.Settings} />
        <IconButton label="Copy" icon={icons.Copy} />
        <IconButton label="Delete" icon={icons.Delete} size="sm" />
        <Menu
          label="More"
          items={[
            { label: 'Argument messages', onSelect: () => undefined },
            {
              label: 'Archive',
              disabled: true,
              hint: 'Make another currency the default first',
              onSelect: () => undefined,
            },
            { label: 'Delete', tone: 'danger', onSelect: () => undefined },
          ]}
        />
        <Menu
          label="Block menu"
          items={[
            { label: 'Rename...', onSelect: () => undefined },
            {
              label: 'More settings',
              items: [
                { label: 'Reason', note: 'text', onSelect: () => undefined },
                { label: 'Connection', note: 'connection', onSelect: () => undefined },
              ],
            },
            { label: 'If this fails...', note: 'Stop the flow', onSelect: () => undefined },
            { label: 'One run at a time', checked: true, onSelect: () => undefined },
            { label: 'Only while live', checked: false, onSelect: () => undefined },
            { label: 'Remove', onSelect: () => undefined },
          ]}
        />
      </Row>
    </Section>
  );
}

function StatusAndTags() {
  return (
    <Section title="Status and tags">
      <Row label="Status">
        <Status tone="danger">Failed</Status>
        <Status tone="warning">Reconnect required</Status>
        <Status tone="live">Live</Status>
        <Status tone="ok">Connected</Status>
        <Status tone="off">Stopped</Status>
      </Row>
      <Row label="Tags">
        <Tag>Dev only</Tag>
        <Tag>Default</Tag>
        <Tag>Built-in (read-only)</Tag>
      </Row>
      <Row label="Outline tags (differs from default)">
        <Tag variant="outline">Custom</Tag>
        <Tag variant="outline">continue on fail</Tag>
      </Row>
      <Row label="Health dot">
        <StatusDot tone="danger" label="1 plugin needs attention" />
        <StatusDot tone="warning" label="Reconnecting..." />
      </Row>
      <Row label="Tabular figures">
        <Numeric>12:34:56</Numeric>
        <Numeric>1,000,111</Numeric>
      </Row>
    </Section>
  );
}

function Inputs() {
  const [alias, setAlias] = useState('pts');
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(true);
  const [cooldown, setCooldown] = useState<number | undefined>(0);
  const [amount, setAmount] = useState<number | undefined>(Number.NaN);
  const [deaths, setDeaths] = useState<number | undefined>(3);
  const [filterText, setFilterText] = useState('');
  return (
    <Section title="Inputs">
      <div className={styles.grid}>
        <Field label="Name">
          <Input defaultValue="ping" />
        </Field>
        <Field label="Who can use it" help="A hint, for the rare case it adds information">
          <Select
            defaultValue="mods"
            options={[
              { value: 'everyone', label: 'Everyone' },
              { value: 'mods', label: 'Mods and up' },
            ]}
          />
        </Field>
        <Field label="Cooldown" error="Use a number from 0 to 86400">
          <Input defaultValue="-1" />
        </Field>
        <Field label="Cooldown (number box)">
          <NumberInput
            unit="s"
            placeholder="No cap"
            empty={0}
            blankWhen={0}
            value={cooldown}
            onChange={setCooldown}
          />
        </Field>
        <Field
          label="Amount (number box)"
          error={amount !== undefined && Number.isNaN(amount) ? 'Enter a number' : undefined}
        >
          <NumberInput value={amount} onChange={setAmount} />
        </Field>
        <Field label="Deaths (number box with steppers)">
          <NumberInput steppers value={deaths} onChange={setDeaths} />
        </Field>
        <Field label="Filter box">
          <FilterInput label="Filter flows" value={filterText} onChange={setFilterText} />
        </Field>
        <Field label="Reply text">
          <Textarea defaultValue="Pong!" />
        </Field>
        <Field
          label="Name (changed)"
          reset={{
            changed: alias !== 'points',
            onReset: () => {
              setAlias('points');
            },
          }}
        >
          <Input
            prefix="!"
            value={alias}
            onChange={(event) => {
              setAlias(event.target.value);
            }}
          />
        </Field>
        <Field label="Name (read-only, changed)" reset={{ changed: true }}>
          <Input prefix="!" value="pts" disabled />
        </Field>
      </div>
      <Row label="Checkbox and switch">
        <Checkbox label="Viewers can gift it" checked={checked} onCheckedChange={setChecked} />
        <Checkbox label="Disabled" checked={false} onCheckedChange={() => undefined} disabled />
        <Switch label="On" checked={on} onCheckedChange={setOn} />
      </Row>
    </Section>
  );
}

function Lists() {
  const [selected, setSelected] = useState('ping');
  return (
    <Section title="Lists">
      <div className={styles.list}>
        <SelectionList
          label="Commands"
          filterLabel="Filter commands"
          selected={selected}
          onSelect={setSelected}
          groups={[
            {
              label: 'Your commands',
              items: [
                { id: 'ping', label: '!ping', status: { tone: 'ok', label: 'On' } },
                { id: 'so', label: '!so', status: { tone: 'idle', label: 'Off' } },
                { id: 'raid', label: '!raid', status: { tone: 'danger', label: 'Broken' } },
              ],
            },
            {
              label: 'Currency',
              items: [{ id: 'points', label: '!points', badge: <Tag>Default</Tag> }],
            },
          ]}
        />
      </div>
      <div className={styles.grid}>
        <Field label="Aliases (disabled)">
          <TagInput prefix="!" values={['so', 'shoutout']} onChange={() => undefined} disabled />
        </Field>
        <Field label="Replies (disabled)">
          <ListEditor
            values={['Hello there', 'Welcome back, friend']}
            onChange={() => undefined}
            disabled
          />
        </Field>
      </div>
    </Section>
  );
}

function TabsExample() {
  const [scope, setScope] = useState<'global' | 'viewer'>('global');
  return (
    <Section title="Tabs">
      <Tabs
        label="Scope"
        value={scope}
        onChange={setScope}
        tabs={[
          { value: 'global', label: 'Global', content: <p>Values shared by everyone.</p> },
          { value: 'viewer', label: 'Per viewer', content: <p>One value for each viewer.</p> },
        ]}
      />
    </Section>
  );
}

function ListDetailExample() {
  const [selected, setSelected] = useState<string | undefined>(undefined);
  return (
    <Section title="List and detail">
      <ListDetail
        showDetail={selected !== undefined}
        backLabel="Commands"
        onBack={() => {
          setSelected(undefined);
        }}
        list={
          <SelectionList
            label="Example commands"
            filterLabel="Filter commands"
            selected={selected}
            onSelect={setSelected}
            groups={[{ items: ['ping', 'so', 'lurk'].map((id) => ({ id, label: `!${id}` })) }]}
          />
        }
        detail={
          <Surface title={selected === undefined ? 'Nothing selected' : `!${selected}`}>
            <SurfaceSection>
              Below the breakpoint (narrow the window or use the phone width), the detail replaces
              the list and shows a back link.
            </SurfaceSection>
          </Surface>
        }
      />
    </Section>
  );
}

function WideListExample() {
  const [selected, setSelected] = useState<string | undefined>(undefined);
  const viewers = [
    { id: 'mia', amount: 1200 },
    { id: 'sam', amount: 840 },
    { id: 'robin', amount: 15 },
  ];
  return (
    <Section title="List and detail (wide list)">
      <ListDetail
        grow="list"
        showDetail={selected !== undefined}
        backLabel="Balances"
        onBack={() => {
          setSelected(undefined);
        }}
        list={
          <Table label="Example balances">
            <thead>
              <tr>
                <th>Viewer</th>
                <th data-numeric>Petals</th>
              </tr>
            </thead>
            <tbody>
              {viewers.map((viewer) => (
                <tr key={viewer.id}>
                  <td>
                    <Button
                      variant="ghost"
                      size="sm"
                      {...(selected === viewer.id ? { 'aria-current': true } : {})}
                      onClick={() => {
                        setSelected(viewer.id);
                      }}
                    >
                      {viewer.id}
                    </Button>
                  </td>
                  <td data-numeric>{viewer.amount}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        }
        detail={
          selected === undefined ? (
            <EmptyState title="Select a viewer">The detail column stays narrow.</EmptyState>
          ) : (
            <Surface title={selected}>
              <SurfaceSection>grow="list": the table takes the spare width.</SurfaceSection>
            </Surface>
          )
        }
      />
    </Section>
  );
}

function ValueEditPopoverExample() {
  const [count, setCount] = useState<unknown>(3);
  const [title, setTitle] = useState<unknown>('Raid train');
  const [live, setLive] = useState<unknown>(false);
  const write =
    (set: (value: unknown) => void) =>
    (value: number | string | boolean): Promise<string | null> => {
      set(value);
      return Promise.resolve(null);
    };
  return (
    <Section title="Value edit popover">
      {(
        [
          ['number', 'raids', count, setCount, () => typeof count === 'number' && count + 1],
          ['text', 'title', title, setTitle, () => `${String(title)}!`],
          ['yesno', 'live', live, setLive, () => live !== true],
        ] as const
      ).map(([type, label, value, set, moved]) => (
        <Row key={type} label={type}>
          <span>{typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)}</span>
          <ValueEditPopover
            type={type}
            value={value}
            label={label}
            trigger={<Button size="sm">Set...</Button>}
            write={write(set)}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              set(moved());
            }}
          >
            Change it meanwhile
          </Button>
        </Row>
      ))}
    </Section>
  );
}

const text = { kind: 'text' } as const;
const viewer = { kind: 'viewer' } as const;
const whole = { kind: 'number', integer: true } as const;
const leaf = (expr: string, label: string, type: ValueGroup['nodes'][number]['type']) => ({
  expr,
  key: expr.split('.').at(-1) ?? expr,
  label,
  type,
  optional: false,
  children: [],
});

/** A small flow-like tree: a trigger with a nested viewer, a step, a value that needs inputs. */
const VALUE_GROUPS: ValueGroup[] = [
  {
    label: 'Chat message',
    crumb: 'Chat message',
    hint: 'trigger',
    nodes: [
      { ...leaf('message.text', 'Text', text), description: 'What the viewer wrote.' },
      {
        ...leaf('user', 'User', viewer),
        children: [
          leaf('user.displayName', 'Display name', text),
          leaf('user.login', 'Login', text),
        ],
      },
    ],
  },
  {
    label: 'Earlier Steps',
    nodes: [
      {
        ...leaf('steps.#a', 'Find the hugged', { kind: 'object', fields: {} }),
        children: [
          {
            ...leaf('steps.#a.viewer', 'Viewer', viewer),
            optional: true,
            children: [leaf('steps.#a.viewer.displayName', 'Display name', text)],
          },
        ],
      },
    ],
  },
  {
    label: 'Variables',
    crumb: 'Variables',
    nodes: [{ ...leaf('vars.hugs', 'hugs', whole), typeNote: 'per viewer' }],
  },
  {
    label: 'Viewers',
    crumb: 'Viewers',
    nodes: [
      {
        ...leaf('currency.balance', 'Balance', whole),
        description: "A viewer's balance.",
        inputs: [
          { name: 'viewer', label: 'Viewer', type: viewer, optional: false, initial: 'user' },
        ],
      },
    ],
  },
];

const MENU_GROUPS: SearchMenuGroup[] = [
  {
    id: 'chat',
    label: 'Chat',
    icon: icons.Chat,
    entries: [
      { id: 'reply', label: 'Reply in chat', description: 'Answers the message.' },
      { id: 'send', label: 'Send chat message' },
    ],
  },
  {
    id: 'viewers',
    label: 'Viewers',
    icon: icons.Group,
    entries: [
      { id: 'add', label: 'Add to balance' },
      { id: 'find', label: 'Find viewer' },
    ],
  },
  { id: 'control', label: 'Control Flow', entries: [{ id: 'if', label: 'If' }] },
];

function PickersExample() {
  const [picked, setPicked] = useState('nothing yet');
  const [chosen, setChosen] = useState<SearchMenuEntry>({ id: 'reply', label: 'Reply in chat' });
  return (
    <Section title="Pickers">
      <Row label="Value picker">
        <ValuePicker
          groups={VALUE_GROUPS}
          type={() => true}
          display={(expr) => expr}
          formats
          onPick={(expr, format) => {
            setPicked(format === undefined ? expr : `${expr} | ${format.name}`);
          }}
          trigger={
            <Button variant="ghost" icon={icons.Add}>
              Insert value
            </Button>
          }
        />
      </Row>
      <Row label="Text only">
        <ValuePicker
          groups={VALUE_GROUPS}
          type={text}
          display={(expr) => expr}
          onPick={setPicked}
          trigger={<Button>Pick text</Button>}
        />
      </Row>
      <Row label="Search menu">
        <SearchMenu
          label="Add step"
          searchLabel="Search steps"
          groups={MENU_GROUPS}
          onPick={(entry) => {
            setPicked(entry.label);
          }}
          trigger={
            <Button variant="ghost" icon={icons.Add}>
              Add step
            </Button>
          }
        />
      </Row>
      <Row label="Select button">
        <SearchMenu
          label="Starts when"
          searchLabel="Search steps"
          groups={MENU_GROUPS}
          current={chosen.id}
          onPick={(entry) => {
            setChosen(entry);
          }}
          trigger={
            <SelectButton aria-label={`Starts when: ${chosen.label}`}>{chosen.label}</SelectButton>
          }
        />
      </Row>
      <Row label="Picked">
        <span>{picked}</span>
      </Row>
    </Section>
  );
}

function EditPopoverExample() {
  const [value, setValue] = useState(12);
  const [live, setLive] = useState(12);
  const [draft, setDraft] = useState<number | undefined>(12);
  return (
    <Section title="Edit popover">
      <Row label="Read-first value">
        <span>{value}</span>
        <EditPopover
          label="Change hugs"
          trigger={
            <IconButton size="sm" variant="ghost" icon={icons.Settings} label="Change hugs" />
          }
          watch={{ value: live, show: String, onUse: setDraft }}
          onOpen={(opened) => {
            setDraft(opened);
          }}
          invalid={draft === undefined || Number.isNaN(draft)}
          failureTitle="Saving the value failed"
          onSubmit={(opened) => {
            if (opened !== live) return Promise.resolve(`The value changed to ${String(live)}.`);
            if (draft !== undefined) {
              setValue(draft);
              setLive(draft);
            }
            return Promise.resolve(null);
          }}
        >
          <Field
            label="Value"
            {...(draft === undefined || Number.isNaN(draft) ? { error: 'Enter a number' } : {})}
          >
            <NumberInput steppers value={draft} onChange={setDraft} />
          </Field>
        </EditPopover>
        <Button
          size="sm"
          onClick={() => {
            setLive((current) => current + 1);
          }}
        >
          Change it meanwhile
        </Button>
      </Row>
    </Section>
  );
}

function CredentialRows() {
  return (
    <Section title="Credential rows">
      <CopyValue label="Redirect URL" value="http://localhost:5173/api/p/twitch/auth/callback" />
      <p className={styles.note}>
        SettingValue and SecretValue read a plugin's settings and secrets endpoints; see them on
        System &gt; Accounts.
      </p>
    </Section>
  );
}

function Disclosure() {
  return (
    <Section title="Disclosure">
      <Row label="Chevrons">
        <ExpandChevron open={false} />
        <ExpandChevron open />
      </Row>
      <MoreOptions>
        <Field label="Usage reply">
          <Input defaultValue="Usage: !ping" />
        </Field>
      </MoreOptions>
    </Section>
  );
}

function Overlays() {
  const [dialog, setDialog] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <Section title="Overlays">
      <Row label="Open">
        <Button
          onClick={() => {
            setDialog(true);
          }}
        >
          Dialog
        </Button>
        <Button
          onClick={() => {
            setConfirm(true);
          }}
        >
          Confirm dialog
        </Button>
        <Popover label="Adjust" trigger={<Button>Popover</Button>}>
          <Field label="Amount">
            <Input defaultValue="5" />
          </Field>
        </Popover>
      </Row>
      <Dialog
        open={dialog}
        onOpenChange={setDialog}
        title="New command"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setDialog(false);
              }}
            >
              Cancel
            </Button>
            <Button variant="primary">Create</Button>
          </>
        }
      >
        <Field label="Name" error="A command called !ping exists.">
          <Input defaultValue="ping" />
        </Field>
      </Dialog>
      <ConfirmDialog
        open={confirm}
        title="Delete !ping?"
        message="Viewers can no longer use it."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          setConfirm(false);
        }}
        onCancel={() => {
          setConfirm(false);
        }}
      />
    </Section>
  );
}

function Feedback() {
  return (
    <Section title="Feedback">
      <Banner>Currency is not running. Changes apply when it starts.</Banner>
      <Banner tone="warning">Twitch needs to be reconnected.</Banner>
      <Banner tone="danger">The import failed.</Banner>
      <Row label="Toasts">
        <Button
          onClick={() => {
            toast({ title: 'Assigned 50 petals to robin', tone: 'success' });
          }}
        >
          Success toast
        </Button>
        <Button
          onClick={() => {
            toast({ title: 'Could not save', tone: 'danger' });
          }}
        >
          Error toast
        </Button>
        <Spinner label="Loading" />
      </Row>
      <EmptyState title="No commands yet" action={<Button variant="tertiary">New command</Button>}>
        Commands answer viewers in chat, like !lurk or !so.
      </EmptyState>
      <Card title="Card">For independent objects only, never to group fields.</Card>
    </Section>
  );
}

interface Command {
  readonly name: string;
  readonly cooldown: string;
  readonly maxUses: string;
  readonly aliases: readonly string[];
  readonly replies: readonly string[];
  readonly response: 'text' | 'flows';
  readonly mods: boolean;
}

const savedCommand: Command = {
  name: 'lurk',
  cooldown: '30',
  maxUses: '',
  aliases: ['brb'],
  replies: ['Enjoy the lurk, {user}!', 'See you soon, {user}.'],
  response: 'text',
  mods: false,
};

const sameCommand = (a: Command, b: Command): boolean => JSON.stringify(a) === JSON.stringify(b);

function SaveSurface() {
  const [saved, setSaved] = useState(savedCommand);
  const [draft, setDraft] = useState(savedCommand);
  const [on, setOn] = useState(true);
  const change = (patch: Partial<Command>): void => {
    setDraft((current) => ({ ...current, ...patch }));
  };
  const nameMissing = draft.name.trim() === '';
  return (
    <Section title="Save surface" plain>
      <Surface
        title={`!${saved.name}`}
        actions={
          <>
            <Switch label="On" checked={on} onCheckedChange={setOn} />
            <Menu
              label="More"
              items={[{ label: 'Delete', tone: 'danger', onSelect: () => undefined }]}
            />
          </>
        }
        save={{
          dirty: !sameCommand(draft, saved),
          ...(nameMissing ? { blocked: 'Enter a name to save.' } : {}),
          onSave: async () => {
            setSaved(draft);
            toast({ title: `Saved !${draft.name}`, tone: 'success' });
            return await Promise.resolve(true);
          },
          onDiscard: () => {
            setDraft(saved);
          },
        }}
      >
        <SurfaceSection>
          <div className={styles.grid}>
            <Field label="Name" {...(nameMissing ? { error: 'Enter a name.' } : {})}>
              <Input
                prefix="!"
                value={draft.name}
                onChange={(event) => {
                  change({ name: event.target.value });
                }}
              />
            </Field>
            <Field label="Aliases">
              <TagInput
                prefix="!"
                values={draft.aliases}
                placeholder="Add an alias"
                onChange={(aliases) => {
                  change({ aliases });
                }}
              />
            </Field>
          </div>
          <SegmentedControl
            label="Response"
            value={draft.response}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'flows', label: 'Handled by flows' },
            ]}
            onChange={(response) => {
              change({ response });
            }}
          />
        </SurfaceSection>
        <SurfaceSection title="Replies" info="One reply is picked at random each time.">
          <Field label="Replies">
            <ListEditor
              values={draft.replies}
              placeholder="Add a reply"
              onChange={(replies) => {
                change({ replies });
              }}
            />
          </Field>
        </SurfaceSection>
        <SurfaceSection title="Count Limits">
          <div className={styles.grid}>
            <Field
              label="Cooldown"
              info="Viewers wait this long between two uses. Mods are never limited."
            >
              <Input
                unit="s"
                inputMode="numeric"
                value={draft.cooldown}
                onChange={(event) => {
                  change({ cooldown: event.target.value });
                }}
              />
            </Field>
            <Field label="Uses per stream">
              <Input
                inputMode="numeric"
                placeholder="No cap"
                value={draft.maxUses}
                onChange={(event) => {
                  change({ maxUses: event.target.value });
                }}
              />
            </Field>
          </div>
          <Checkbox
            label="Only mods can use it"
            checked={draft.mods}
            onCheckedChange={(mods) => {
              change({ mods });
            }}
          />
        </SurfaceSection>
      </Surface>
    </Section>
  );
}

function Notifications() {
  return (
    <Section title="Notifications">
      <Notification tone="info" title="Applies on the next stream.">
        The running stream keeps the current settings.
      </Notification>
      <Notification
        tone="warning"
        title="Twitch is not connected."
        action={<Button size="sm">Open accounts</Button>}
      >
        Replies are saved but not sent.
      </Notification>
      <Notification tone="danger" title="Reply too long.">
        Shorten it to 500 characters.
      </Notification>
      <LoadFailed
        what="commands"
        onRetry={() => {
          toast({ title: 'Trying again' });
        }}
      />
    </Section>
  );
}

const HOUR = 3_600_000;

type CommandColumn = 'name' | 'uses' | 'at';

/** The flow editor's block markers: basic shapes, some turned. */
const MARKERS = [
  { name: 'Trigger', Icon: icons.Triangle, turn: styles.turnTrigger },
  { name: 'Step', Icon: icons.Circle, turn: undefined },
  { name: 'If', Icon: icons.Square, turn: styles.turnIf },
  { name: 'Loop', Icon: icons.CircleDot, turn: undefined },
  { name: 'Control', Icon: icons.Square, turn: undefined },
  { name: 'End', Icon: icons.Dot, turn: undefined },
] as const;

function Icons() {
  const entries = Object.entries(icons).sort(([a], [b]) => a.localeCompare(b));
  return (
    <Section title="Icons">
      <ul className={styles.icons}>
        {entries.map(([name, Icon]) => (
          <li key={name} className={styles.icon}>
            <Icon aria-hidden />
            <span>{name}</span>
          </li>
        ))}
      </ul>
      <Row label="Flow markers">
        {MARKERS.map(({ name, Icon, turn }) => (
          <span key={name} className={styles.icon}>
            <Icon aria-hidden className={turn} />
            <span>{name}</span>
          </span>
        ))}
      </Row>
    </Section>
  );
}

function SaveFooterExample() {
  const base = {
    onSave: () => Promise.resolve(true),
    onDiscard: () => undefined,
  };
  return (
    <Section title="Save footer">
      <Row label="Clean, with Done">
        <SaveFooter
          guardLeave={false}
          save={{
            ...base,
            dirty: false,
            onDone: () => undefined,
          }}
        />
      </Row>
      <Row label="Dirty">
        <SaveFooter guardLeave={false} save={{ ...base, dirty: true }} />
      </Row>
      <Row label="Blocked">
        <SaveFooter
          guardLeave={false}
          save={{ ...base, dirty: true, blocked: 'Fix the number first' }}
        />
      </Row>
    </Section>
  );
}

function TableAndTimes() {
  const [now] = useState(() => Date.now());
  const { sort, toggle } = useSort<CommandColumn>(
    { key: 'uses', dir: 'desc' },
    { name: 'asc', uses: 'desc', at: 'desc' },
  );
  const commands = [
    { name: '!lurk', uses: 1204, at: now },
    { name: '!so', uses: 87, at: now - 3 * HOUR },
    { name: '!points', uses: 31_337, at: now - 2 * 24 * HOUR },
    { name: '!hug', uses: 5, at: now - 400 * 24 * HOUR },
  ];
  // The rank is the place by uses, whatever the table is sorted by.
  const ranked = sortRows(commands, (row) => row.uses, 'desc').map((row, index) => ({
    ...row,
    rank: index + 1,
  }));
  const rows = sortRows(ranked, (row) => row[sort.key], sort.dir);
  return (
    <Section title="Table and times">
      <Table label="Commands">
        <thead>
          <tr>
            <th data-gutter>#</th>
            <SortHeader label="Command" sortKey="name" sort={sort} onSort={toggle} />
            <SortHeader label="Uses" sortKey="uses" sort={sort} onSort={toggle} numeric />
            <SortHeader label="Last used" sortKey="at" sort={sort} onSort={toggle} />
            <th>Logged</th>
            <th data-actions>
              <span className={styles.hidden}>Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <td data-gutter>{row.rank}</td>
              <td>{row.name}</td>
              <td data-numeric>{row.uses.toLocaleString('en')}</td>
              <td>
                <Time at={row.at} />
              </td>
              <td>
                <Time at={row.at} format="diagnostic" />
              </td>
              <td data-actions>
                <Menu
                  label={`More for ${row.name}`}
                  items={[{ label: 'Delete', tone: 'danger', onSelect: () => undefined }]}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Section>
  );
}

/** Puts your own scheme and density back when you leave the gallery. */
function useRestoreLook() {
  useEffect(() => {
    const root = document.documentElement;
    const saved = {
      scheme: root.dataset.scheme,
      density: root.dataset.density,
      colorScheme: root.style.colorScheme,
    };
    return () => {
      if (saved.scheme !== undefined) root.dataset.scheme = saved.scheme;
      if (saved.density !== undefined) root.dataset.density = saved.density;
      root.style.colorScheme = saved.colorScheme;
    };
  }, []);
}

const SAMPLES = { message: { text: 'hello' }, user: { displayName: 'Robin', login: 'robin' } };

function ValuePiecesExample() {
  const [reply, setReply] = useState(
    "Hi {user.displayName}, you have {currency.balance | count 'hug' 'hugs'}. Braces: {{ok}}",
  );
  const [strict, setStrict] = useState('{minimum} is less than {vars.hugs}');
  const [functions, setFunctions] = useState("{random 1 10} {pick 'a' 'b' 'c'} {now | date}");
  const [one, setOne] = useState('{user.displayName}');
  const [stop, setStop] = useState(true);
  const [source, setSource] = useState("vars.hugs | count 'hug' 'hugs' | upper");
  const [chip, setChip] = useState('steps.#a.viewer');
  const [ifMissing, setIfMissing] = useState<'stop' | 'empty'>('stop');
  const [open, setOpen] = useState<'text' | 'setting' | undefined>(undefined);
  return (
    <Section title="Value pieces">
      <Row label="Pill field">
        <PillField
          label="Reply"
          value={reply}
          onChange={setReply}
          groups={VALUE_GROUPS}
          samples={SAMPLES}
        />
      </Row>
      <Row label="Strict, unknown">
        <PillField
          label="Strict reply"
          value={strict}
          onChange={setStrict}
          groups={VALUE_GROUPS}
          samples={SAMPLES}
          rows={1}
          strict
        />
      </Row>
      <Row label="Functions">
        <PillField
          label="Functions"
          value={functions}
          onChange={setFunctions}
          groups={VALUE_GROUPS}
          samples={SAMPLES}
          rows={1}
        />
      </Row>
      <Row label="One value, stops">
        <PillField
          label="One value"
          value={one}
          onChange={setOne}
          groups={VALUE_GROUPS}
          samples={SAMPLES}
          stop={{ value: stop, onChange: setStop }}
          rows={1}
        />
      </Row>
      <Row label="Read only">
        <PillField
          label="Read only reply"
          value={reply}
          onChange={setReply}
          groups={VALUE_GROUPS}
          samples={SAMPLES}
          readOnly
        />
      </Row>
      <Row label="Value popover">
        <ValuePopover
          source={source}
          onChange={setSource}
          onRemove={() => {
            setOpen(undefined);
          }}
          groups={VALUE_GROUPS}
          samples={SAMPLES}
          type={() => true}
          missing={{ kind: 'text' }}
          open={open === 'text'}
          onOpenChange={(next) => {
            setOpen(next ? 'text' : undefined);
          }}
          trigger={<Button>In a text</Button>}
        />
      </Row>
      <Row label="In a setting">
        <ValuePopover
          source={chip}
          onChange={setChip}
          onRemove={() => {
            setOpen(undefined);
          }}
          groups={VALUE_GROUPS}
          samples={SAMPLES}
          type={viewer}
          missing={{ kind: 'setting', ifMissing, optional: true, onChange: setIfMissing }}
          open={open === 'setting'}
          onOpenChange={(next) => {
            setOpen(next ? 'setting' : undefined);
          }}
          trigger={<Button>In a setting</Button>}
        />
      </Row>
      <Row label="Stored">
        <code>{source}</code>
      </Row>
    </Section>
  );
}

function GalleryPage() {
  useRestoreLook();
  return (
    <div className={styles.page}>
      <div className={styles.switches}>
        <Switcher
          attribute="scheme"
          options={[
            { value: 'rose', label: 'Rose' },
            { value: 'light', label: 'Light' },
          ]}
        />
        <Switcher
          attribute="density"
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'compact', label: 'Compact' },
          ]}
        />
      </div>
      <Buttons />
      <StatusAndTags />
      <Inputs />
      <Lists />
      <TabsExample />
      <ListDetailExample />
      <WideListExample />
      <Disclosure />
      <Overlays />
      <EditPopoverExample />
      <ValueEditPopoverExample />
      <PickersExample />
      <ValuePiecesExample />
      <CredentialRows />
      <Feedback />
      <SaveSurface />
      <Notifications />
      <TableAndTimes />
      <SaveFooterExample />
      <Icons />
    </div>
  );
}

export default definePanel(galleryContract, {
  pages: [{ path: 'gallery', title: 'Gallery', minRole: 'mod', component: GalleryPage }],
});
