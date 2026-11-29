import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

import { heroPreloadScript } from './src/lib/heroImage';

/** Starts fetching the home hero photo from the HTML, before the app script has run (see src/lib/heroImage.ts). Build only. */
function heroPreload(): Plugin {
  return {
    name: 'hero-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const script = heroPreloadScript(Object.keys(ctx.bundle ?? {}));
        // Appended to <head>, after the viewport <meta>: before it, the page is still 980px wide to the browser and `sizes` picks a bigger file.
        return script ? [{ tag: 'script', children: script, injectTo: 'head' as const }] : [];
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), heroPreload()],
  resolve: {
    alias: {
      '@acnevision/shared': fileURLToPath(new URL('./src/shared/index.ts', import.meta.url)),
    },
  },
  server: { port: 5173 },
});
