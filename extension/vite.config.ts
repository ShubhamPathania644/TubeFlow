import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Emits manifest.json into dist so `dist/` is a loadable unpacked extension. */
function manifest(): Plugin {
  return {
    name: 'tubeflow-manifest',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: readFileSync(resolve(import.meta.dirname, 'manifest.json'), 'utf8') });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), manifest()],
  base: '',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome116',
    modulePreload: false, // the polyfill injects inline script, which MV3's CSP forbids
    rollupOptions: {
      input: {
        background: resolve(import.meta.dirname, 'src/background/index.ts'),
        popup: resolve(import.meta.dirname, 'src/popup/index.html'),
        dashboard: resolve(import.meta.dirname, 'src/dashboard/index.html'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
