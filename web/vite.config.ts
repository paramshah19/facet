import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const SERVER = process.env.FACET_SERVER ?? 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // no changeOrigin: the server compares the WebSocket Origin with the Host header it receives
      '/api': { target: SERVER, ws: true },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
