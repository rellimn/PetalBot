import type { z } from 'zod';
import type { Disposer, ProviderView } from '@petalbot/sdk';
import type { commandsContract } from './contract.ts';
import type { ArgumentTypeInfo, ParseResult, PluginCommandInfo, RunResult } from './model.ts';

type Slots = (typeof commandsContract)['providers'];
type CommandSlot = Slots['pluginCommand'];
type TypeSlot = Slots['argumentType'];

export type RunInput = z.input<CommandSlot['methods']['run']['input']>;
export type ParseInput = z.input<TypeSlot['methods']['parse']['input']>;

/** A running command of another plugin, or the built-in one. */
export interface RegisteredCommand {
  readonly key: string;
  readonly pluginId: string;
  readonly info: PluginCommandInfo;
  readonly run: (input: RunInput) => Promise<RunResult>;
}

/** An argument type of another plugin, or the built-in one. */
export interface RegisteredType extends ArgumentTypeInfo {
  readonly id: string;
  readonly pluginId: string;
  readonly parse: (input: ParseInput) => Promise<ParseResult>;
}

/** What `commands` registers itself: `!commands` and the "Command" argument type. */
export interface BuiltIn {
  readonly command: RegisteredCommand;
  readonly type: RegisteredType;
}

/**
 * Plugin commands and argument types from the two provider slots, the built-in ones first (a
 * plugin can't provide into its own slots, so they are added here directly).
 */
export class Registry {
  readonly #commands: ProviderView<CommandSlot>;
  readonly #types: ProviderView<TypeSlot>;
  readonly #builtin: BuiltIn;

  constructor(
    slots: { commands: ProviderView<CommandSlot>; types: ProviderView<TypeSlot> },
    builtin: BuiltIn,
  ) {
    this.#commands = slots.commands;
    this.#types = slots.types;
    this.#builtin = builtin;
  }

  /** In registration order, the built-in command first. */
  commands(): RegisteredCommand[] {
    return [
      this.#builtin.command,
      ...this.#commands.list().map((handle) => ({
        key: handle.key,
        pluginId: handle.pluginId,
        info: handle.info,
        run: async (input: RunInput) => await handle.call('run', input),
      })),
    ];
  }

  types(): RegisteredType[] {
    return [
      this.#builtin.type,
      ...this.#types.list().map((handle) => ({
        id: handle.key,
        pluginId: handle.pluginId,
        ...handle.info,
        parse: async (input: ParseInput) => await handle.call('parse', input),
      })),
    ];
  }

  type(id: string): RegisteredType | undefined {
    return this.types().find((type) => type.id === id);
  }

  /** Called after a provider of either slot was added, changed or removed. */
  onChange(listener: () => void): Disposer {
    const stopCommands = this.#commands.onChange(listener);
    const stopTypes = this.#types.onChange(listener);
    return () => {
      stopCommands();
      stopTypes();
    };
  }
}
