import path from 'path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  test: {
    globals: true,
    pool: 'forks',
    isolate: true,
    fileParallelism: true,
    environment: 'node',
    setupFiles: ['./tests/helpers/vitest-setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    testTimeout: 20000,
    hookTimeout: 20000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: './coverage',
      include: [
        'server/**/*.ts',
        'src/lib/**/*.ts',
        'src/components/**/*.tsx',
        'src/context/**/*.tsx',
        'src/pages/LoginPage.tsx',
        'src/pages/NotificationsProfilePage.tsx',
      ],
      exclude: [
        'dist/**',
        'tests/**',
        'src/main.tsx',
        'src/types.ts',
      ],
    },
  },
});
