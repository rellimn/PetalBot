/** The Variable display overlay; being rebuilt on components. */
import { defineOverlay } from '@petalbot/ui-sdk';
import { variablesContract } from '../contract.ts';

function Display() {
  return null;
}

export default defineOverlay(variablesContract, 'display', { component: Display });
