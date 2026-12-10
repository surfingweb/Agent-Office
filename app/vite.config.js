import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The build goes straight into the plugin: plugin/ui
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: '../plugin/ui', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: { port: 5173, open: true },
  // `npm test`: plain node, browser globals stubbed in test/setup.js
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
    setupFiles: ['test/setup.js'],
  },
});
