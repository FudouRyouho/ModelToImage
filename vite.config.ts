import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  envPrefix: ['VITE_', 'MTI_'],
  build: { outDir: 'build/client', emptyOutDir: true, manifest: true },
});
