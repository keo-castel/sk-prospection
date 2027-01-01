import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Une page du QG s'affiche seule, ou dans un panneau de la tour, plus étroit que l'écran. Chaque règle « petit écran »
// (@media max-width) vaut donc aussi pour un petit panneau : la copie se fait ici, on n'écrit la règle qu'une fois.
const petitsEcrans = {
  postcssPlugin: 'petits-ecrans',
  Once(css, { AtRule }) {
    css.walkAtRules('media', (r) => {
      const m = /^\(max-width:\s*(\d+)px\)$/.exec(r.params);
      if (m) r.after(new AtRule({ name: 'container', params: `qg (max-width: ${m[1]}px)`, nodes: r.clone().nodes }));
    });
  },
};

export default defineConfig({
  root: 'client',
  // Le fichier .env est à la racine du projet (pas dans client/).
  envDir: '..',
  plugins: [react()],
  css: { postcss: { plugins: [petitsEcrans] } },
  build: { outDir: '../dist', emptyOutDir: true },
  // 127.0.0.1 : le serveur local n'écoute que là (« localhost » peut mener à ::1).
  server: { port: 5174, proxy: { '/api': 'http://127.0.0.1:3002' } },
});
