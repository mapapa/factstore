import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const configPath = fileURLToPath(new URL('../../factstore.config.yaml', import.meta.url));
let apiUrl = process.env.FACTSTORE_API_URL || 'http://127.0.0.1:8000';
try {
  const yaml = parse(readFileSync(configPath, 'utf8')) as { api?: { url?: string } };
  apiUrl = process.env.FACTSTORE_API_URL || yaml.api?.url || apiUrl;
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'antv-g6': ['@antv/g6'],
          'xyflow': ['@xyflow/react'],
          'mantine': ['@mantine/core', '@mantine/hooks'],
        },
      },
    },
  },
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': apiUrl } },
});
