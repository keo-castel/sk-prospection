// Coordonnées publiées par l'État ou par des bases ouvertes, gratuites et retrouvées par numéro SIREN : pas de risque
// de se tromper d'entreprise, et pas de recherche web ni d'IA à payer.
//  - ADEME, liste des entreprises RGE (bâtiment, énergie, architectes) : téléphone et e-mail presque toujours remplis ;
//  - ADEME, historique RGE : les entreprises certifiées récemment, qui ne le sont plus ;
//  - Région Île-de-France, auto-écoles partenaires ;
//  - OpenStreetMap : commerces et agences, par SIRET, ou par nom exact dans la commune.
// Une source en panne ne bloque jamais la chasse : elle est simplement ignorée.
import { adresseValide, adresseHorsEntreprise, estPrestataire, domaineEmail, FREE_MAIL } from './adresses.js';
import { isOfficialCandidate } from './websearch.js';
import { motsPropres } from './correspondance.js';

// mention : phrase ajoutée au premier e-mail. La personne sait d'où vient son adresse (RGPD, article 14), et une source
// publique connue rassure plus qu'un message sorti de nulle part.
export const SOURCES_PUBLIQUES = {
  rge: { label: 'Liste publique des entreprises RGE (ADEME)', mention: 'Votre adresse figure dans la liste publique des entreprises RGE.' },
  rge_historique: { label: 'Historique public des entreprises RGE (ADEME)', mention: "Votre adresse vient de l'historique public des entreprises RGE." },
  auto_ecoles_idf: { label: "Liste publique des auto-écoles d'Île-de-France", mention: "Votre adresse figure dans la liste publique des auto-écoles d'Île-de-France." },
  osm: { label: 'OpenStreetMap', mention: 'Votre adresse figure sur OpenStreetMap.' },
};

const ADEME = 'https://data.ademe.fr/data-fair/api/v1/datasets';
const CHAMPS = 'siret,nom_entreprise,code_postal,telephone,email,site_internet';
// Organismes de certification : leur fiche n'est pas le site de l'entreprise.
const CERTIFICATEURS = ['qualit-enr.org', 'qualibat.com', 'qualifelec.fr', 'cerqual.fr', 'certibat.fr', 'cnoa.org', 'architectes.org', 'opqibi.com', 'afnor.org', 'bureauveritas.fr', 'icert.fr', 'certita.fr'];

async function lire(url, ms = 15000) {
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'qg-prospection/1.0' }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`répond ${res.status}`);
  return res.json();
}

export function telFr(brut) {
  const t = String(brut || '').split(/[;/,]|\bou\b/)[0].replace(/[^\d+]/g, '').replace(/^(?:\+|00)33(?:0)?/, '0');
  return /^0[1-79]\d{8}$/.test(t) ? t.replace(/(\d{2})(?=\d)/g, '$1 ') : null;
}
export function emailPropre(brut) {
  // « Paul Durand <paul@exemple.fr> » : l'adresse entre chevrons. Tout autre décor est refusé (voir adresseValide).
  const t = /<([^<>\s]+@[^<>\s]+)>/.exec(String(brut || ''))?.[1] || String(brut || '');
  const e = t.split(/[;,\s]+/).find((x) => x.includes('@'))?.toLowerCase().replace(/^mailto:/, '').replace(/\.+$/, '') || '';
  if (!adresseValide(e) || estPrestataire(e) || adresseHorsEntreprise(e)) return null;
  if (CERTIFICATEURS.some((d) => domaineEmail(e) === d)) return null;
  return e;
}
export function sitePropre(brut) {
  const s = String(brut || '').trim().split(/[\s;]+/)[0];
  if (!s || !s.includes('.')) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (CERTIFICATEURS.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`)) || !isOfficialCandidate(u.href)) return null;
    return u.href;
  } catch { return null; }
}
const uniq = (l) => [...new Set(l.filter(Boolean))];
const resume = (source, lignes) => {
  const r = { source, emails: uniq(lignes.map((l) => emailPropre(l.email))), phones: uniq(lignes.map((l) => telFr(l.telephone))), site: lignes.map((l) => sitePropre(l.site)).find(Boolean) || null };
  return r.emails.length || r.phones.length || r.site ? r : null;
};

// ---------- ADEME ----------
async function rge(jeu, source, c, now) {
  const tri = jeu === 'historique-rge' ? '&sort=-date_fin' : '';
  const j = await lire(`${ADEME}/${jeu}/lines?size=30&qs=${encodeURIComponent(`siret:${c.siren}*`)}&select=${CHAMPS}${jeu === 'historique-rge' ? ',date_fin' : ''}${tri}`);
  let lignes = (j.results || []).filter((l) => String(l.siret || '').startsWith(c.siren));
  // Certification finie depuis plus de trois ans : les coordonnées ont trop de chances d'être périmées.
  if (jeu === 'historique-rge') lignes = lignes.filter((l) => l.date_fin && now - new Date(l.date_fin) < 3 * 365 * 86400_000);
  // L'établissement du siège d'abord : c'est là qu'on écrit.
  lignes.sort((a, b) => (b.siret === c.siret) - (a.siret === c.siret));
  const r = resume(source, lignes.map((l) => ({ email: l.email, telephone: l.telephone, site: l.site_internet })));
  if (!r?.emails.length) return r;
  // Adresse partagée par plusieurs entreprises (cabinet, franchise, organisme) : ce n'est pas la leur.
  const e = r.emails[0];
  const p = await lire(`${ADEME}/${jeu}/lines?size=40&select=siret&email_eq=${encodeURIComponent(e)}`).catch(() => null);
  if (p && new Set((p.results || []).map((l) => String(l.siret).slice(0, 9))).size > 1) r.emails = r.emails.slice(1);
  return r.emails.length || r.phones.length || r.site ? r : null;
}

// ---------- Auto-écoles d'Île-de-France ----------
const IDF = ['75', '77', '78', '91', '92', '93', '94', '95'];
async function autoEcolesIdf(c) {
  const j = await lire(`https://data.iledefrance.fr/api/explore/v2.1/catalog/datasets/auto-ecoles-partenaires-du-cheque-permis-de-conduire/records?limit=5&where=${encodeURIComponent(`startswith(numsiret_partenaire,"${c.siren}")`)}`);
  return resume('auto_ecoles_idf', (j.results || []).filter((l) => String(l.numsiret_partenaire || '').startsWith(c.siren)).map((l) => ({ email: l.email, telephone: l.telephone || l.tel_html })));
}

// ---------- OpenStreetMap ----------
// Même nom dans la même commune, mais pas de SIRET sur la carte : le métier affiché doit être le bon (« Durand » le boucher
// n'est pas « Durand » le plombier). Métier non précisé sur la carte : il faut un nom d'au moins deux mots propres.
const METIERS_OSM = {
  maconnerie: ['builder', 'stonemason', 'construction_company'], construction: ['builder', 'construction_company', 'stonemason', 'carpenter'], electricite: ['electrician', 'electrical', 'electronics_repair', 'hvac'],
  plomberie: ['plumber', 'hvac', 'heating', 'bathroom_furnishing'], menuiserie: ['carpenter', 'joiner', 'window_construction', 'cabinet_maker', 'doors', 'windows', 'kitchen', 'glaziery'], couverture: ['roofer', 'carpenter'],
  finitions: ['painter', 'plasterer', 'floorer', 'tiler', 'parquet_layer', 'paint', 'flooring', 'tiles'], isolation: ['insulation', 'plasterer'], paysagiste: ['gardener', 'garden_centre', 'landscaper'], architecte: ['architect'],
  agence_immo: ['estate_agent'], gestion_immo: ['estate_agent', 'property_management'], promoteur: ['estate_agent', 'property_management', 'construction_company'], comptable: ['accountant', 'tax_advisor', 'financial'], conseil: ['consulting', 'consultant', 'advertising_agency', 'it'],
  nettoyage: ['cleaning'], garage: ['car_repair', 'car', 'tyres', 'car_parts', 'motorcycle', 'motorcycle_repair', 'truck_repair'], demenagement: ['moving_company', 'storage_rental'], assurance: ['insurance'],
  formation: ['educational_institution', 'training', 'college', 'language_school', 'prep_school'], auto_ecole: ['driving_school'], location_materiel: ['tool_hire', 'rental', 'car_rental'],
  restaurant: ['restaurant', 'fast_food', 'cafe', 'bar', 'pub', 'bakery', 'caterer'], coiffure: ['hairdresser', 'beauty', 'barber'], materiaux: ['trade', 'doityourself', 'hardware', 'building_materials'],
};
const memeMetier = (tags, c) => {
  const vus = ['shop', 'office', 'craft', 'amenity', 'tourism'].flatMap((k) => String(tags[k] || '').split(';')).map((x) => x.trim()).filter((x) => x && !['yes', 'company', 'vacant'].includes(x));
  if (vus.length && METIERS_OSM[c.secteur]) return vus.some((x) => METIERS_OSM[c.secteur].includes(x));
  return motsPropres(c.nom) >= 2;
};
// Un nom devient une expression sans caractère spécial : tout ce qui n'est pas une lettre ou un chiffre simple vaut « . ».
const motif = (nom) => String(nom || '').trim().replace(/[^a-zA-Z0-9 ]/g, '.').replace(/\s+/g, '.');
async function osm(c) {
  const noms = uniq([c.nom, c.raison_sociale]).map(motif).filter((n) => n.replace(/\./g, '').length >= 5).slice(0, 2);
  const commune = /^\d[\dAB]\d{3}$/.test(c.code_commune || '') && noms.length;
  if (!/^\d{14}$/.test(c.siret || '') && !commune) return null;
  const q = [
    '[out:json][timeout:15];(',
    /^\d{14}$/.test(c.siret || '') ? `nwr["ref:FR:SIRET"="${c.siret}"];` : '',
    commune ? `area["ref:INSEE"="${c.code_commune}"]["admin_level"="8"]->.c;nwr["name"~"^(${noms.join('|')})$",i][~"^(shop|office|craft|amenity|tourism)$"~"."](area.c);` : '',
    ');out tags 6;',
  ].join('');
  const j = await lire(`https://overpass-api.de/api/interpreter?data=${encodeURIComponent(q)}`, 20000);
  // Le SIRET affiché sur la carte doit être celui de cette entreprise : un même nom peut en désigner une autre.
  const lignes = (j.elements || []).filter((e) => e.type !== 'area').map((e) => e.tags || {}).filter((t) => (t['ref:FR:SIRET'] ? t['ref:FR:SIRET'].replace(/\s/g, '').startsWith(c.siren) : memeMetier(t, c)));
  lignes.sort((a, b) => !!b['ref:FR:SIRET'] - !!a['ref:FR:SIRET']);
  // Deux lieux du même nom dans la commune, sans SIRET : on ne sait pas lequel est le bon.
  if (lignes.length > 1 && !lignes[0]['ref:FR:SIRET']) return null;
  return resume('osm', lignes.slice(0, 1).map((t) => ({ email: t.email || t['contact:email'], telephone: t.phone || t['contact:phone'] || t['contact:mobile'] || t.mobile, site: t.website || t['contact:website'] })));
}

// ---------- Tout ensemble ----------
const BATIMENT = new Set(['maconnerie', 'construction', 'electricite', 'plomberie', 'menuiserie', 'couverture', 'finitions', 'isolation', 'architecte']);
export const secteurRge = (id) => BATIMENT.has(id);

// Renvoie { emails, phones, site, sources } ou null. Chaque adresse garde sa source (sources[email]).
export async function contactsPublics(c, { log = () => {}, now = Date.now() } = {}) {
  if (!/^\d{9}$/.test(c?.siren || '')) return null;
  const dep = String(c.departement || c.code_postal || '').slice(0, 2);
  const etapes = [
    ['RGE', () => rge('liste-des-entreprises-rge-2', 'rge', c, now), !c.secteur || secteurRge(c.secteur) || c.rge],
    ['historique RGE', () => rge('historique-rge', 'rge_historique', c, now), !c.secteur || secteurRge(c.secteur)],
    ['auto-écoles', () => autoEcolesIdf(c), c.secteur === 'auto_ecole' && IDF.includes(dep)],
    ['OpenStreetMap', () => osm(c), true],
  ];
  const out = { emails: [], phones: [], site: null, site_source: null, sources: {} };
  for (const [label, chercher, utile] of etapes) {
    if (!utile || (out.emails.length && out.phones.length)) continue;
    try {
      const r = await chercher();
      if (!r) continue;
      for (const e of r.emails) if (!out.emails.includes(e)) { out.emails.push(e); out.sources[e] = r.source; }
      out.phones = uniq([...out.phones, ...r.phones]);
      if (!out.site && r.site) { out.site = r.site; out.site_source = r.source; }
    } catch (err) { log(`${label} : ${err.message}`); }
  }
  // Une adresse au nom de l'entreprise avant une adresse Gmail ou Orange.
  out.emails.sort((a, b) => FREE_MAIL.test(a) - FREE_MAIL.test(b));
  return out.emails.length || out.phones.length || out.site ? out : null;
}
