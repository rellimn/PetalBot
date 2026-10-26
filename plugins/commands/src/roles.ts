import type { ChatUser } from '@petalbot-plugin/chat/contract';
import type { Role } from './model.ts';

const LADDER: readonly Role[] = ['everyone', 'subscriber', 'vip', 'mod', 'broadcaster'];

/** The highest level the chat badges give. */
export function roleOf(badges: ChatUser['badges']): Role {
  if (badges.broadcaster) return 'broadcaster';
  if (badges.moderator) return 'mod';
  if (badges.vip) return 'vip';
  if (badges.subscriber) return 'subscriber';
  return 'everyone';
}

/** Whether `role` may use a command that needs at least `min`. */
export const allows = (min: Role, role: Role): boolean =>
  LADDER.indexOf(role) >= LADDER.indexOf(min);

/** The broadcaster and mods skip cooldowns, caps and the usage throttle. */
export const skipsLimits = (badges: ChatUser['badges']): boolean =>
  badges.broadcaster || badges.moderator;
