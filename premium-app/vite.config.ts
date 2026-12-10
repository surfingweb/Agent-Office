import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // fs.allow: the app shares plugin/premium/clips.mjs with the build script
  server: { port: 5173, host: '127.0.0.1', fs: { allow: ['.', '../plugin/premium'] } },
  // Built into the plugin; the plugin server serves it at /premium/ and the user's own converted models at /models/.
  base: '/premium/',
  build: { outDir: '../plugin/ui-premium', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
