// Le QG sur un serveur à nous (petit serveur OVH), à la place de Netlify. Il fait tourner les MÊMES fonctions
// (netlify/functions/*.mjs), avec leurs horaires et leurs limites ; les pages sont celles de « npm run build ».
//   Internet → Caddy (https) → ce programme, qui n'écoute que la machine elle-même.
// Le travail long (tour d'autopilote, chasse) tourne dans un programme à part (serveur/tache.mjs), comme sur Netlify :
// s'il plante ou s'éternise, le QG continue de répondre.
// Réglages (/etc/qg/qg.env, voir serveur/LISEZMOI.md) : URL (adresse publique), QG_TACHES=non (essai : aucune tâche
// planifiée), PORT, et les clés habituelles.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { cestLHeure, limiteur, entetesDesPages, ipDe, versRequete, rendre } from './outils.mjs';

const ici = path.dirname(fileURLToPath(import.meta.url));
const racine = path.resolve(ici, '..');
const port = +(process.env.PORT || 3002);
// Le travail en arrière-plan se réveille sur la machine même, sans repasser par Internet.
process.env.QG_INTERNE = `http://127.0.0.1:${port}`;
const adresse = (process.env.URL || process.env.QG_INTERNE).replace(/\/+$/, '');
process.env.URL = adresse;

const { default: api, config: configApi } = await import('../netlify/functions/api.mjs');
const { default: publique, config: configPublique } = await import('../netlify/functions/public.mjs');
const { default: demande } = await import('../netlify/functions/demande-site.mjs');
const { config: configTick } = await import('../netlify/functions/tick.mjs');
const { config: configWeekend } = await import('../netlify/functions/weekend.mjs');
const { workerSecret, json } = await import('../netlify/lib/auth.mjs');

// ---------- Le travail en arrière-plan ----------
// max : combien en même temps (les verrous de la base évitent les doublons, comme avec plusieurs fonctions Netlify).
const TACHES = { worker: { max: 3 }, tick: { max: 1 }, weekend: { max: 1 } };
const encours = { worker: new Set(), tick: new Set(), weekend: new Set() };
let encore = false;
function lancer(nom) {
  if (encours[nom].size >= TACHES[nom].max) { if (nom === 'worker') encore = true; return false; }
  const enfant = spawn(process.execPath, [path.join(ici, 'tache.mjs'), nom], { cwd: racine, stdio: 'inherit' });
  encours[nom].add(enfant);
  let fini = false;
  const fin = (motif) => {
    if (fini) return;
    fini = true;
    encours[nom].delete(enfant);
    if (motif) console.error(`${nom} : ${motif}`);
    // Un réveil reçu pendant que tout était occupé n'est pas perdu.
    if (nom === 'worker' && encore && !arret) { encore = false; lancer('worker'); }
  };
  enfant.on('error', (err) => fin(err.message));
  enfant.on('exit', (code, signal) => fin(code || signal ? `arrêté (${signal || code})` : ''));
  return true;
}

// ---------- Les demandes ----------
const FONCTIONS = [
  { va: (p) => p === '/api/public' || p.startsWith('/api/public/'), fn: publique, limite: limiteur(configPublique.rateLimit) },
  { va: (p) => p.startsWith('/api/'), fn: api, limite: limiteur(configApi.rateLimit) },
  // Pas de limite sur Netlify (la signature protège) ; ici, une limite large évite de lire des corps à la chaîne.
  { va: (p) => p === '/hooks/demande-site', fn: demande, limite: limiteur({ windowSize: 180, windowLimit: 180 }) },
];
const pages = express();
pages.disable('x-powered-by');
const dist = path.join(racine, 'dist');
const entetes = entetesDesPages(path.join(racine, 'netlify.toml'));
pages.use((req, res, suite) => {
  if (!['GET', 'HEAD'].includes(req.method)) { res.status(405).end(); return; }
  res.set(entetes);
  suite();
});
pages.use(express.static(dist, {
  redirect: false,
  setHeaders: (res, f) => res.set('Cache-Control', f.startsWith(path.join(dist, 'assets') + path.sep) ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate'),
}));
// Application d'une seule page : toute autre adresse rend index.html, sauf un morceau d'une ancienne version.
pages.use((req, res) => {
  if (req.path.startsWith('/assets/')) { res.status(404).end(); return; }
  res.sendFile(path.join(dist, 'index.html'), { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate' } });
});

async function repondre(req, res) {
  if (!req.url.startsWith('/')) { rendre(res, json(400, { error: 'Adresse illisible' })); return; }
  // La même lecture de l'adresse que la fonction appelée : « /api/public/../x » est « /api/x » pour les deux.
  const chemin = new URL(adresse + req.url).pathname;
  if (chemin === '/.netlify/functions/worker') {
    const interne = !req.headers['x-forwarded-for'] && req.method === 'POST' && req.headers['x-worker-secret'] === workerSecret();
    if (interne) lancer('worker');
    await rendre(res, interne ? new Response(null, { status: 202 }) : json(404, { error: 'Introuvable' }));
    return;
  }
  // Quelle version tourne : lu par la mise à jour, sur la machine seulement.
  if (chemin === '/.interne/version' && !req.headers['x-forwarded-for']) { await rendre(res, json(200, { version: path.basename(racine), taches })); return; }
  const f = FONCTIONS.find((x) => x.va(chemin));
  if (!f) { pages(req, res); return; }
  const ip = ipDe(req);
  // Sans adresse donnée par Caddy, c'est la machine elle-même (vérification de santé) : elle n'est pas comptée.
  const attente = req.headers['x-forwarded-for'] ? f.limite(ip) : 0;
  if (attente) { await rendre(res, json(429, { error: 'Trop de demandes, réessaie dans un instant' }, { 'retry-after': String(attente) })); return; }
  await rendre(res, await f.fn(await versRequete(req, adresse), { ip, site: { url: adresse } }), req.method === 'HEAD');
}
const serveur = http.createServer((req, res) => {
  repondre(req, res).catch((err) => {
    if (!err.status) console.error('demande :', err.message);
    if (res.headersSent) { res.destroy(); return; }
    res.setHeader('connection', 'close');
    rendre(res, json(err.status || 500, { error: err.status ? err.message : 'Le QG a eu un problème, réessaie' })).catch(() => res.destroy());
  });
});

// ---------- Les horaires, et l'arrêt en douceur ----------
let arret = false;
const taches = !/^(non|0|false)$/i.test(process.env.QG_TACHES || '');
let derniere = '';
function minute() {
  const d = new Date(), m = d.toISOString().slice(0, 16);
  if (arret || m === derniere) return;
  derniere = m;
  if (cestLHeure(configTick.schedule, d)) lancer('tick');
  if (cestLHeure(configWeekend.schedule, d)) lancer('weekend');
}
// On finit de répondre, puis on rend la main ; le travail en arrière-plan déjà lancé va au bout de son côté.
function arreter(motif) {
  if (arret) return;
  arret = true;
  console.log(`Arrêt : ${motif}`);
  serveur.close(() => process.exit(0));
  serveur.closeIdleConnections();
  setTimeout(() => process.exit(0), 15_000).unref();
}
process.on('SIGTERM', () => arreter('demandé par le système'));
process.on('SIGINT', () => arreter('demandé au clavier'));
// Nouvelle version du QG ou de Node installée (serveur/mettre-a-jour.sh) : un lien change, on s'arrête et systemd relance
// sur la nouvelle.
const suivre = (lien, attendu) => {
  if (lien) setInterval(() => { try { if (fs.realpathSync(lien) !== attendu) arreter('nouvelle version'); } catch { /* lien en cours de remplacement */ } }, 3000).unref();
};
suivre(process.env.QG_ACTUEL, racine);
suivre(process.env.QG_NODE, fs.realpathSync(process.execPath));

serveur.listen(port, '127.0.0.1', () => {
  console.log(`Le QG · ${adresse} · port ${port} · ${taches ? 'tâches planifiées en marche' : 'essai : tâches planifiées arrêtées'}`);
  if (taches) { minute(); setInterval(minute, 10_000); }
});
