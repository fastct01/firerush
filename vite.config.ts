import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base so the build works on GitHub Pages under /<repo>/.
  base: './',
  build: { target: 'es2022', sourcemap: true },
  // The whole-campaign simulations take a few seconds each; on a busy machine or a slow CI runner they passed the
  // 5 s default, which failed the Pages deploy for time alone. They are deterministic, so a long limit hides nothing.
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
});
