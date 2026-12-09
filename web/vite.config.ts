import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  server: {
    // /api is served by the Cloudflare Worker: run `npm run dev` in ../worker (port 8787)
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } }, // ws: /api/sky
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
