import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'test-chat', include: ['test/**/*.test.{ts,tsx}'] },
});
