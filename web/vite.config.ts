import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const webRoot = fileURLToPath(new URL('.', import.meta.url));
const outDir = fileURLToPath(new URL('../dist/public', import.meta.url));

export default defineConfig({
  root: webRoot,
  plugins: [react()],
  build: {
    outDir,
    emptyOutDir: true
  },
  server: {
    port: 5173,
    proxy: {
      '/health': 'http://127.0.0.1:3000',
      '/version': 'http://127.0.0.1:3000',
      '/auth': 'http://127.0.0.1:3000',
      '/classes': 'http://127.0.0.1:3000',
      '/labs': 'http://127.0.0.1:3000',
      '/v1': 'http://127.0.0.1:3000',
      '/submissions': 'http://127.0.0.1:3000',
      '/appeals': 'http://127.0.0.1:3000'
    }
  }
});
