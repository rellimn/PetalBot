/** How a run's end turns into its status and summary. */
import type { FailureReason } from '@petalbot/sdk';
import type { RunStatus } from '@petalbot/flows';

/** Why a block failed. `error` stands for anything thrown (not running, timeout, validation). */
export interface BlockFailure {
  readonly reason: FailureReason | 'error';
  readonly code?: string;
  readonly message: string;
}

const ERROR_REASONS: ReadonlySet<string> = new Set(['platform-error', 'rate-limited', 'error']);

/** Errors mean something is broken; the other reasons are expected outcomes. */
export function isError(failure: BlockFailure): boolean {
  return ERROR_REASONS.has(failure.reason);
}

/** How a lane (or the whole run) ended. */
export type End =
  | { readonly kind: 'completed' }
  | { readonly kind: 'stopped' }
  | {
      readonly kind: 'failed';
      readonly at: string;
      readonly failure: BlockFailure;
      readonly handled: boolean;
    }
  | { readonly kind: 'failBlock'; readonly reason: string }
  | { readonly kind: 'aborted'; readonly message: string };

export interface FirstError {
  readonly at: string;
  readonly message: string;
}

export function outcomeOf(
  end: End,
  firstError: FirstError | undefined,
): { status: RunStatus; summary: string } {
  const errorSummary = (error: FirstError) => `Error at ${error.at}: ${error.message}`;
  switch (end.kind) {
    case 'aborted':
      return { status: 'error', summary: end.message };
    case 'failed': {
      if (isError(end.failure))
        return { status: 'error', summary: `Error at ${end.at}: ${end.failure.message}` };
      if (firstError) return { status: 'error', summary: errorSummary(firstError) };
      return end.handled
        ? { status: 'outcome', summary: `Ended early at ${end.at}: ${end.failure.message}` }
        : { status: 'unfinished', summary: `Stopped at ${end.at}: ${end.failure.message}` };
    }
    case 'failBlock':
      return firstError
        ? { status: 'error', summary: errorSummary(firstError) }
        : { status: 'outcome', summary: end.reason };
    case 'completed':
    case 'stopped':
      return firstError
        ? { status: 'error', summary: errorSummary(firstError) }
        : { status: 'done', summary: 'Done' };
  }
}
