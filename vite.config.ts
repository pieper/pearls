import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { debugBridge } from './tools/vite-plugin-debug-bridge';
import { serviceWorker } from './tools/vite-plugin-sw';

// HTTPS is on so an iPhone on the LAN gets a secure context (WebGPU requires one).
// Port 5192: the user's other servers hold 5173 and pinwar holds 5191.
export default defineConfig({
  plugins: [basicSsl(), debugBridge(), serviceWorker()],
  server: {
    host: true,
    port: 5192,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
} as any);
