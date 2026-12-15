import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {createRequire} from 'module';

// The version shown in the UI comes from package.json. It used to be typed
// into all five translation files and two places in the Electron panel, and
// had already drifted: the app still said v1.1.0 after the 1.2.0 bump.
const {version} = createRequire(import.meta.url)('./package.json');

export default defineConfig(() => {
  return {
    define: {
      __APP_VERSION__: JSON.stringify(version),
    },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          // Split by what changes, not by what is convenient. The three
          // libraries below are untouched between releases, so a student who
          // opens the board after an update re-downloads only the app chunk
          // instead of the whole bundle.
          //
          // Matched on the resolved path rather than by package name: React 19
          // serves the heavy part from react-dom/cjs/..., which a name list
          // does not catch — it left react-dom sitting in the app chunk.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return;
            if (id.includes('lucide-react')) return 'icons';
            if (id.includes('motion') || id.includes('framer-motion')) return 'motion';
            if (id.includes('react')) return 'react';
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify - file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
