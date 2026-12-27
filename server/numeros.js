// Verrous de la gestion et numérotation sans trou ni doublon (devis, contrats, factures, avoirs).
import * as db from './db.js';

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

// Exécute `fn` seul : deux personnes, Inès et un double clic ne touchent jamais au même dossier en même temps.
// Le verrou se libère seul au bout de `ttl` secondes si le serveur s'arrête en route.
export async function sousVerrou(nom, fn, { ttl = 30, attente = 8_000 } = {}) {
  const cle = `gestion:${nom}`;
  const fin = Date.now() + attente;
  let delai = 30;
  while (!(await db.lock(cle, ttl))) {
    if (Date.now() > fin) throw Object.assign(new Error('Une opération est déjà en cours sur ce document : réessaie dans une minute.'), { status: 409 });
    await pause(delai);
    delai = Math.min(400, delai * 1.6);
  }
  try { return await fn(); } finally { await db.unlock(cle).catch(() => {}); }
}

// Prend le numéro suivant de la série, puis appelle `ecrire(numero)`. Si l'écriture échoue (ou si le serveur s'arrête),
// le numéro est gardé de côté et resservi en premier : la suite reste continue.
// `texte(n)` donne le numéro complet, `dejaPris()` la liste des numéros portés par des documents.
export async function avecNumero({ cle, texte, dejaPris }, ecrire) {
  return sousVerrou(`serie:${cle}`, async () => {
    const etatCle = `numeros:${cle}`;
    const etat = await db.getState(etatCle);
    let libres = [...new Set(etat.libres || [])];
    if (libres.length) {
      // Écrit malgré l'erreur (réponse perdue) : ce numéro n'est plus libre.
      const pris = new Set(await dejaPris());
      libres = libres.filter((n) => !pris.has(texte(n)));
    }
    let dernier = etat.dernier ?? null;
    if (!libres.length) {
      const n = await db.store().nextNumero(cle);
      // Numéros pris depuis la dernière fois sans avoir été notés : à resservir aussi.
      for (let k = (dernier ?? n - 1) + 1; k <= n; k += 1) libres.push(k);
      dernier = n;
    }
    libres.sort((a, b) => a - b);
    await db.setState(etatCle, { dernier, libres });
    const [n, ...reste] = libres;
    const out = await ecrire(texte(n));
    await db.setState(etatCle, { dernier, libres: reste });
    return out;
  });
}
