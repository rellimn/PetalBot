/** The component gallery has no server side beyond starting. */
import { definePlugin } from '@petalbot/sdk';
import { galleryContract } from './contract.ts';

export default definePlugin(galleryContract, {
  setup() {
    return {};
  },
});
