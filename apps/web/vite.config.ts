import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export default defineConfig({
  plugins: [{
    name: 'horizon-offline-assets',
    apply: 'build',
    generateBundle(_, bundle) {
      const assets = Object.keys(bundle)
        .filter((name) => name.startsWith('assets/'))
        .map((name) => `/${name}`)
        .sort();
      const html = bundle['index.html'];
      const version = createHash('sha256')
        .update(JSON.stringify(assets))
        .update(readFileSync('index.html'))
        .update(html?.type === 'asset' ? html.source : '')
        .digest('hex')
        .slice(0, 16);
      const worker = readFileSync('public/sw.js', 'utf8')
        .replace('/* HORIZON_PRECACHE */ []', JSON.stringify(assets))
        .replace('/* HORIZON_CACHE_VERSION */ "dev"', JSON.stringify(version));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker });
    },
  }],
  server: {
    allowedHosts: ['horizon.localhost'],
    hmr: { protocol: 'wss', host: 'horizon.localhost', clientPort: 443 },
    watch: { usePolling: true, interval: 300 },
  },
});
