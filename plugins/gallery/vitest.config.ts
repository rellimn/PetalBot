import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'gallery', include: ['test/**/*.test.{ts,tsx}'] },
});
