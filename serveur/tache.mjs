// Une tâche en arrière-plan, dans son propre programme : « node serveur/tache.mjs worker » (ou tick, weekend).
// Lancée par serveur/index.mjs. Elle s'arrête d'elle-même au bout du temps permis, même si le QG a redémarré entre-temps.
import { workerSecret } from '../netlify/lib/auth.mjs';

// Le worker s'arrête seul à 14 minutes ; le tick, avant le suivant.
const DUREES = { worker: 15 * 60_000, tick: 4.5 * 60_000, weekend: 10 * 60_000 };
const nom = process.argv[2];
if (!DUREES[nom]) { console.error(`Tâche inconnue : ${nom}`); process.exit(2); }
setTimeout(() => { console.error(`${nom} : temps écoulé`); process.exit(3); }, DUREES[nom]).unref();

const { default: fn } = await import(`../netlify/functions/${nom}.mjs`);
const r = await fn(new Request('http://qg.interne/', { method: 'POST', headers: { 'x-worker-secret': workerSecret() } }), { site: { url: process.env.URL } });
process.exit(r && !r.ok ? 1 : 0);
