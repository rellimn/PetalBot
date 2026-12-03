import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { deferSelectionEvents } from './selection-events.ts';

// Text fields built on CodeMirror need browser-like selection events.
deferSelectionEvents();

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('link[data-petalbot-plugin]').forEach((link) => {
    link.remove();
  });
});
