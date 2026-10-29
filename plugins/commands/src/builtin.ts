import type { ChatUser } from '@petalbot-plugin/chat/contract';
import { NO_LIMITS, PluginCommandInfo, type Role } from './model.ts';
import { shortened } from './args.ts';
import type { BuiltIn } from './registry.ts';
import { roleOf } from './roles.ts';

export const BUILTIN_KEY = 'commands:commands';
export const COMMAND_TYPE = 'commands:command';

/** What `!commands` needs from the server. */
export interface BuiltInDeps {
  /** The switched-on commands a viewer with `role` may use, as `!name`, sorted. */
  listFor(role: Role): string[];
  add(name: string, text: string): Promise<'added' | 'taken' | 'badName' | 'full'>;
  edit(key: string, text: string): Promise<'edited' | 'notText'>;
  remove(key: string): Promise<'removed' | 'notOwn'>;
  /** A command by name or alias (lowercase, without `!`). */
  find(name: string): string | undefined;
  nameOf(key: string): string;
  /** The broadcaster always; chat moderators with the permission Edit commands. */
  mayChange(badges: ChatUser['badges']): boolean;
}

/** The list part of `!commands`, short enough for one chat message with its template. */
const LIST_LENGTH = 400;

/** `!a, !b, !c`, or `!a, !b and 12 more` when they don't all fit. */
export function listText(names: readonly string[]): string {
  const shown: string[] = [];
  for (const name of names) {
    const left = names.length - shown.length - 1;
    const tail = left > 0 ? ` and ${String(left)} more` : '';
    if ([...shown, name].join(', ').length + tail.length > LIST_LENGTH) {
      return `${shown.join(', ')} and ${String(names.length - shown.length)} more`;
    }
    shown.push(name);
  }
  return shown.join(', ');
}

/** What the Commands page's previews show for the values. */
const SAMPLES = { name: 'hydrate', list: '!discord, !hydrate, !so' };

const text = (
  label: string,
  template: string,
  values: string[] = ['name'],
  options: { readonly advanced?: true } = {},
) => ({ label, template, values, samples: SAMPLES, ...options });

/** A reply for something that went wrong: folded on the Commands page. */
const failure = (label: string, template: string, values: string[] = ['name']) =>
  text(label, template, values, { advanced: true });

export const BUILTIN_INFO = PluginCommandInfo.parse({
  label: 'Commands',
  name: 'commands',
  entries: [
    {
      sub: null,
      args: [],
      role: 'everyone',
      limits: NO_LIMITS,
      replies: { list: text('The list', 'Commands: {list}', ['list']) },
    },
    {
      sub: 'add',
      args: [
        { name: 'name', type: 'word', required: true },
        { name: 'text', type: 'rest', required: true },
      ],
      role: 'mod',
      limits: NO_LIMITS,
      replies: {
        added: text('Added', 'Added !{name}.'),
        taken: failure('Name taken', '!{name} already exists.'),
        badName: failure('Bad name', '"{name}" can\'t be a command name.'),
        full: failure('Too many commands', 'There are too many commands already.', []),
        notAllowed: failure('Not allowed', 'Only the broadcaster can change commands.', []),
      },
    },
    {
      sub: 'edit',
      args: [
        { name: 'command', type: COMMAND_TYPE, required: true },
        { name: 'text', type: 'rest', required: true },
      ],
      role: 'mod',
      limits: NO_LIMITS,
      replies: {
        edited: text('Changed', 'Changed !{name}.'),
        notText: failure('Not a text command', "!{name} doesn't reply with text."),
        notAllowed: failure('Not allowed', 'Only the broadcaster can change commands.', []),
      },
    },
    {
      sub: 'remove',
      args: [{ name: 'command', type: COMMAND_TYPE, required: true }],
      role: 'mod',
      limits: NO_LIMITS,
      replies: {
        removed: text('Removed', 'Removed !{name}.'),
        notOwn: failure('Not removable', "!{name} can't be removed here."),
        notAllowed: failure('Not allowed', 'Only the broadcaster can change commands.', []),
      },
    },
  ],
});

/** `!commands` (list, add, edit, remove) and the "Command" argument type. */
export function createBuiltIn(deps: BuiltInDeps): BuiltIn {
  const word = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    command: {
      key: BUILTIN_KEY,
      pluginId: 'commands',
      info: BUILTIN_INFO,
      run: async ({ sub, args, user }) => {
        if (sub !== null && !deps.mayChange(user.badges)) {
          return { outcome: 'refused', reply: 'notAllowed' };
        }
        switch (sub) {
          case null:
            return {
              outcome: 'done',
              reply: 'list',
              values: { list: listText(deps.listFor(roleOf(user.badges))) },
            };
          case 'add': {
            const name = word(args.name).replace(/^!/, '').toLowerCase();
            const result = await deps.add(name, word(args.text));
            return {
              outcome: result === 'added' ? 'done' : 'refused',
              reply: result,
              values: { name },
            };
          }
          case 'edit': {
            const key = word(args.command);
            const result = await deps.edit(key, word(args.text));
            return {
              outcome: result === 'edited' ? 'done' : 'refused',
              reply: result,
              values: { name: deps.nameOf(key) },
            };
          }
          case 'remove': {
            const key = word(args.command);
            const name = deps.nameOf(key);
            const result = await deps.remove(key);
            return {
              outcome: result === 'removed' ? 'done' : 'refused',
              reply: result,
              values: { name },
            };
          }
          default:
            return { outcome: 'refused' };
        }
      },
    },
    type: {
      id: COMMAND_TYPE,
      pluginId: 'commands',
      label: 'Command',
      placeholder: '<command>',
      valueType: { kind: 'text' },
      problems: {
        notFound: { label: 'No such command', template: "There's no !{name}.", values: ['name'] },
      },
      parse: ({ text: typed }) => {
        const name = typed.trim().replace(/^!/, '').toLowerCase();
        const key = deps.find(name);
        return Promise.resolve(
          key === undefined
            ? { ok: false as const, problem: 'notFound', values: { name: shortened(name) } }
            : { ok: true as const, value: key },
        );
      },
    },
  };
}
