/** A React component: a function, or an object React wraps (memo, forwardRef, lazy). */
export const isComponent = (value: unknown): boolean =>
  typeof value === 'function' ||
  (typeof value === 'object' && value !== null && '$$typeof' in value);
