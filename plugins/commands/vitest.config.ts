import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'commands', include: ['test/**/*.test.{ts,tsx}'] },
});
