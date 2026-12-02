/**
 * The component gallery contract (dev only): no settings, events or RPCs. The plugin only adds a
 * panel page that shows every @petalbot/ui-sdk component in its states.
 */
import { defineContract } from '@petalbot/sdk';

export const galleryContract = defineContract({
  id: 'gallery',
  // Must equal the package.json version.
  version: '1.0.3',
});
