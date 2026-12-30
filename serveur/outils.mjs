// Outils du serveur du QG (serveur/index.mjs) : horaires, limite par adresse, en-têtes, passage entre Node et les
// fonctions du QG. Rien ici ne lit de réglage : tout est essayé dans server/serveur.test.js.
import fs from 'node:fs';

// Horaires écrits comme ceux de Netlify (« */5 6-19 * * 1-5 », heure UTC) : chaque fonction porte le sien.
const morceau = (texte, v) => texte.split(',').some((t) => {
  const [plage, pas = '1'] = t.split('/');
  const [de, a = de] = plage === '*' ? [0, 59] : plage.split('-').map(Number);
  return v >= de && v <= a && (v - de) % +pas === 0;
});
export function cestLHeure(horaire, d) {
  const [min, h, jour, mois, sem] = horaire.trim().split(/\s+/);
  return morceau(min, d.getUTCMinutes()) && morceau(h, d.getUTCHours()) && morceau(jour, d.getUTCDate())
    && morceau(mois, d.getUTCMonth() + 1) && morceau(sem, d.getUTCDay());
}

// Un visiteur en IPv6 dispose de milliards d'adresses : on compte par bloc (/64), celui d'une connexion.
export function blocDe(ip = '') {
  const v4 = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4 || !ip.includes(':')) return v4 ? v4[1] : ip;
  const [debut, fin = ''] = ip.split('%')[0].split('::');
  const a = debut.split(':').filter(Boolean), b = fin.split(':').filter(Boolean);
  const tout = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return tout.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
}

// Limite par adresse : mêmes valeurs que sur Netlify (config.rateLimit de chaque fonction). Renvoie 0 si la demande
// passe, sinon le nombre de secondes à attendre.
export function limiteur({ windowSize, windowLimit }, maintenant = Date.now) {
  const vus = new Map();
  let menage = 0;
  return (ip) => {
    const t = maintenant(), cle = blocDe(ip);
    if (t - menage > windowSize * 1000) { menage = t; for (const [k, v] of vus) if (v.fin <= t) vus.delete(k); }
    let v = vus.get(cle);
    if (!v || v.fin <= t) vus.set(cle, v = { n: 0, fin: t + windowSize * 1000 });
    return ++v.n > windowLimit ? Math.ceil((v.fin - t) / 1000) : 0;
  };
}

// En-têtes des pages : ceux de netlify.toml, pour qu'il n'y ait qu'une liste. Sans eux, le serveur refuse de démarrer.
export function entetesDesPages(fichier) {
  const bloc = fs.readFileSync(fichier, 'utf8').split(/^\[\[headers\]\]$/m).find((b) => /^\s*for = "\/\*"/m.test(b)) || '';
  const h = Object.fromEntries([...bloc.matchAll(/^\s+([A-Z][A-Za-z-]+) = "(.*)"\s*$/gm)].map((m) => [m[1], m[2]]));
  if (!h['Content-Security-Policy'] || !h['X-Frame-Options']) throw new Error('netlify.toml : en-têtes de sécurité introuvables');
  return h;
}

// L'adresse du visiteur, donnée par Caddy (devant nous, sur la même machine) : la dernière de la liste, la seule que
// Caddy a vue lui-même.
export const ipDe = (req) => String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '';

// Demande reçue par Node → « Request », le format des fonctions. Corps limité à 6 Mo, comme sur Netlify.
export const CORPS_MAX = 6_000_000;
export async function versRequete(req, origine, max = CORPS_MAX) {
  const trop = () => Object.assign(new Error('Demande trop lourde'), { status: 413 });
  const entetes = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) if (!/^(connection|keep-alive|transfer-encoding|upgrade)$/i.test(req.rawHeaders[i])) entetes.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
  let corps;
  if (!['GET', 'HEAD'].includes(req.method)) {
    if (+(req.headers['content-length'] || 0) > max) throw trop();
    const morceaux = []; let n = 0;
    for await (const m of req) { n += m.length; if (n > max) throw trop(); morceaux.push(m); }
    corps = Buffer.concat(morceaux);
  }
  return new Request(origine + req.url, { method: req.method, headers: entetes, body: corps });
}

export async function rendre(res, reponse, sansCorps = false) {
  const corps = Buffer.from(await reponse.arrayBuffer());
  const h = {};
  for (const [k, v] of reponse.headers) if (!k.startsWith('netlify-') && k !== 'set-cookie') h[k] = v;
  if (reponse.headers.getSetCookie().length) h['set-cookie'] = reponse.headers.getSetCookie();
  if (![204, 304].includes(reponse.status)) h['content-length'] = corps.length;
  res.writeHead(reponse.status, h);
  res.end(sansCorps ? undefined : corps);
}
