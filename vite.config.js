import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  // Le fichier .env est à la racine du projet (pas dans client/).
  envDir: '..',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  // 127.0.0.1 : le serveur local n'écoute que là (« localhost » peut mener à ::1).
  server: { port: 5174, proxy: { '/api': 'http://127.0.0.1:3002' } },
});
