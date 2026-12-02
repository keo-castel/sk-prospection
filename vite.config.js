import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  // Le fichier .env est à la racine du projet (pas dans client/).
  envDir: '..',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { port: 5174, proxy: { '/api': 'http://localhost:3002' } },
});
