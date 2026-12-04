import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    watch: {
      // The editor writes through temporary `.tmpdir` folders; watching them
      // makes Node's FSWatcher crash with EBUSY on Windows.
      ignored: ['**/*.tmp', '**/.*.tmpdir/**', '**/.*.tmp'],
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        assetViewer: resolve(__dirname, 'asset-viewer.html'),
      },
    },
  },
});
