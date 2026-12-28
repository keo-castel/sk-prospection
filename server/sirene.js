// Annuaire officiel des entreprises (API Recherche d'entreprises de l'État, gratuite, sans clé).
// https://recherche-entreprises.api.gouv.fr : SIREN, adresse, effectif, dirigeants. Limite : 7 requêtes par seconde.
import { TRANCHES } from './sectors.js';

const API = 'https://recherche-entreprises.api.gouv.fr';
const GEO = 'https://geo.api.gouv.fr';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Service extérieur indisponible : erreur 502 (pas un bug de l'outil).
const upstream = (message) => Object.assign(new Error(message), { status: 502 });

let last = 0;
async function throttled(url) {
  const wait = last + 180 - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try {
      res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    } catch (err) {
      if (attempt === 2) throw upstream(`Annuaire des entreprises injoignable (${err.message})`);
      await sleep(1500);
      continue;
    }
    if (res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
    if (!res.ok) throw upstream(`Annuaire des entreprises : erreur ${res.status}`);
    return res.json();
  }
  throw upstream('Annuaire des entreprises : trop de requêtes, réessaie dans une minute');
}

// Une zone saisie librement : « 76 » (département), « 76000 » (code postal) ou « Rouen » (commune).
export async function resolveZone(raw) {
  const z = String(raw || '').trim();
  if (!z) return null;
  if (/^(\d{2}|2[AB]|97\d)$/i.test(z)) return { label: `Département ${z.toUpperCase()}`, params: { departement: z.toUpperCase() } };
  if (/^\d{5}$/.test(z)) return { label: z, params: { code_postal: z } };
  const url = `${GEO}/communes?nom=${encodeURIComponent(z)}&fields=nom,code,codeDepartement&boost=population&limit=1`;
  let data;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    data = res.ok ? await res.json() : [];
  } catch {
    throw new Error(`Impossible de trouver la commune « ${z} » (service géographique injoignable). Utilise le code postal ou le département.`);
  }
  if (!data[0]) throw new Error(`Commune « ${z} » introuvable. Utilise le code postal ou le numéro de département.`);
  return { label: `${data[0].nom} (${data[0].codeDepartement})`, params: { code_commune: data[0].code } };
}

const cap = (s) => (s || '').toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, sep, l) => sep + l.toUpperCase());

// Qui saluer dans le message (« Bonjour Jean Dupont, ») : un vrai dirigeant, jamais le commissaire aux comptes, le
// liquidateur ou un membre du conseil de surveillance (l'annuaire les liste aussi). Sans dirigeant sûr : « Bonjour, ».
const HORS_DIRECTION = /commissaire|liquidateur|surveillance|administrateur|mandataire|contr[ôo]leur|censeur|r[ée]viseur|repr[ée]sentant permanent/i;
const RANGS = [/g[ée]rant/i, /pr[ée]sident/i, /directeur g[ée]n[ée]ral(?! d[ée]l[ée]gu)/i, /directeur|dirigeant|associ[ée]|exploitant|entrepreneur|chef d/i];
const rang = (qualite) => { const i = RANGS.findIndex((re) => re.test(qualite || '')); return i < 0 ? RANGS.length : i; };

// L'annuaire écrit « DUPONT (MARTIN) » (nom d'usage, puis nom de naissance entre parenthèses) : on garde le nom d'usage.
export const nomPropre = (nom) => String(nom || '').replace(/\s*\([^)]*\)?/g, ' ').replace(/\s+/g, ' ').trim();

export function mainDirigeant(dirigeants = []) {
  const d = dirigeants
    .filter((x) => x.type_dirigeant === 'personne physique' && nomPropre(x.nom) && !HORS_DIRECTION.test(x.qualite || ''))
    .map((x, i) => ({ x, i, r: rang(x.qualite) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)[0]?.x;
  if (!d) return null;
  const prenom = cap((d.prenoms || '').split(/[\s,]+/)[0]);
  return { prenom, nom: cap(nomPropre(d.nom)), qualite: d.qualite || '' };
}

// Dirigeant d'une fiche déjà enregistrée (avant ces règles) : même tri, même nettoyage, au moment de s'en servir.
export function dirigeantSur(d) {
  if (!d || typeof d !== 'object' || HORS_DIRECTION.test(d.qualite || '')) return null;
  const nom = nomPropre(d.nom);
  return nom ? { ...d, nom } : null;
}

// Un liquidateur parmi les dirigeants : l'entreprise ferme, ce n'est plus un prospect.
export const enLiquidation = (dirigeants = []) => dirigeants.some((x) => /liquidateur/i.test(x.qualite || ''));

// Fiche normalisée, indépendante du format de l'API.
export function normalizeCompany(r) {
  const s = r.siege || {};
  const nom = r.nom_complet || r.nom_raison_sociale || '';
  const enseigne = (s.liste_enseignes || [])[0];
  return {
    siren: r.siren,
    siret: s.siret || null,
    // Nom commercial d'abord (ce que les clients connaissent), sinon la raison sociale sans la forme juridique entre parenthèses.
    nom: cap(enseigne || nom.replace(/\s*\(.*\)\s*$/, '')) || nom,
    raison_sociale: r.nom_raison_sociale || nom,
    naf: s.activite_principale || r.activite_principale || null,
    effectif: r.tranche_effectif_salarie || s.tranche_effectif_salarie || null,
    effectif_label: TRANCHES[r.tranche_effectif_salarie] || null,
    categorie: r.categorie_entreprise || null,
    date_creation: r.date_creation || null,
    adresse: s.adresse || null,
    code_postal: s.code_postal || null,
    ville: cap(s.libelle_commune || ''),
    departement: s.departement || (s.code_postal || '').slice(0, 2) || null,
    dirigeant: mainDirigeant(r.dirigeants),
    en_liquidation: enLiquidation(r.dirigeants),
    code_commune: s.commune || null,
    // Le registre national note les entreprises qui refusent que leurs données servent à la prospection (article R.123-320
    // du Code de commerce, article 21 du RGPD) : on ne les contacte pas.
    // « P » : diffusion partielle demandée par la personne, ses données ne servent pas non plus à démarcher.
    opposition_prospection: r.opposition_diffusion_commerciale === true || r.statut_diffusion === 'P',
    rge: r.complements?.est_rge === true,
    entrepreneur_individuel: !!r.complements?.est_entrepreneur_individuel,
  };
}

// Recherche paginée (25 résultats par page au plus).
export async function searchCompanies({ naf = [], zoneParams = {}, tranches = [], page = 1, q = '', rge = false }) {
  const params = new URLSearchParams({ etat_administratif: 'A', per_page: '25', page: String(page) });
  if (q) params.set('q', q);
  if (naf.length) params.set('activite_principale', naf.join(','));
  if (tranches.length) params.set('tranche_effectif_salarie', tranches.join(','));
  if (rge) params.set('est_rge', 'true');
  for (const [k, v] of Object.entries(zoneParams)) params.set(k, v);
  const data = await throttled(`${API}/search?${params}`);
  return {
    total: data.total_results || 0,
    totalPages: data.total_pages || 0,
    results: (data.results || []).map(normalizeCompany),
  };
}

// Ce que dit le registre aujourd'hui : l'entreprise, ou « fermee » si elle a cessé, ou rien si elle est introuvable.
// Annuaire en panne : l'erreur remonte, on ne conclut rien.
export async function lireRegistre(siren) {
  const c = await getCompany(siren);
  if (c) return { c, fermee: false };
  const data = await throttled(`${API}/search?${new URLSearchParams({ q: siren, per_page: '5', page: '1' })}`);
  const r = (data.results || []).find((x) => x.siren === siren);
  return { c: null, fermee: r?.etat_administratif === 'C' };
}

// Une entreprise précise, par SIREN ou SIRET.
export async function getCompany(sirenOrSiret) {
  const id = String(sirenOrSiret).replace(/\s/g, '');
  if (!/^\d{9}(\d{5})?$/.test(id)) throw new Error('SIREN (9 chiffres) ou SIRET (14 chiffres) attendu');
  const { results } = await searchCompanies({ q: id.slice(0, 9) });
  return results.find((c) => c.siren === id.slice(0, 9)) || null;
}
