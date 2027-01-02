import { defineConfig } from 'astro/config';

export default defineConfig({
  site: process.env.SITE_URL || 'https://cyanidex.github.io',
  base: (process.env.SITE_BASE || '/').replace(/\/?$/, '/minecraft/'),
  // The main build clears dist, so this one goes second
  outDir: '../dist/minecraft',
  trailingSlash: 'always',
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' }
});
