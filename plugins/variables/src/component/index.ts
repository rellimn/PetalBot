/**
 * Components: markup and CSS with slots and modes, checked, sanitized and rendered. Self-contained
 * on purpose (no imports from the rest of the plugin), so it can move to the UI SDK if another
 * overlay ever needs custom markup.
 */
export * from './schema.ts';
export * from './conditions.ts';
export * from './slots.ts';
export * from './sanitize.ts';
export * from './renderer.ts';
export * from './ComponentFrame.tsx';
