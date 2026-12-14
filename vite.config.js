import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  root: 'client',
  plugins: [react()],
  // Firebase is loaded on demand; pre-bundling it up front avoids a mid-session re-optimization with two copies of its internals.
  optimizeDeps: { include: ['firebase/app', 'firebase/auth'] },
  build: { outDir: '../dist', emptyOutDir: true },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
