import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'variables', include: ['test/**/*.test.{ts,tsx}'] },
});
