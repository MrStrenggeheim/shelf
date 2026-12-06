import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  plugins: [{
    name: 'shelf-package-notices',
    apply: 'build',
    async generateBundle() {
      // Vite's license manifest selects one license file per bundled package.
      for (const notice of ['@tiptap/pm/THIRD_PARTY_LICENSES.md', 'dompurify/LICENSE-MPL', 'es-toolkit/NOTICE']) {
        this.emitFile({
          type: 'asset',
          fileName: 'assets/licenses/' + notice,
          source: await this.fs.readFile(this.environment.config.root + '/node_modules/' + notice),
        });
      }
    },
  }],
  build: {
    outDir: '../src/kb/static',
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
    license: { fileName: 'assets/licenses/frontend.json' },
    rolldownOptions: { output: { comments: { legal: true } } },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8765', '/healthz': 'http://127.0.0.1:8765' } },
});
