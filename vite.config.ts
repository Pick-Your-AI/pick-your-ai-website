/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { prerenderHeadsPlugin } from './scripts/prerender-heads-plugin.ts';
import { computeBuildVersion, versionPlugin } from './scripts/version-plugin.ts';

const version = computeBuildVersion(import.meta.dirname, process.env);

export default defineConfig({
  plugins: [react(), versionPlugin(version), prerenderHeadsPlugin()],
  build: {
    sourcemap: false,
    target: 'es2022',
  },
  preview: { port: 4317, strictPort: true },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/unit/setup.ts'],
    restoreMocks: true,
  },
});
