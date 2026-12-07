// Samir, l'analyste financier : lit le chiffre d'affaires publié des entreprises prospectées
// (annuaire officiel recherche-entreprises.api.gouv.fr, gratuit, sans clé) et en déduit un palier
// d'offre : contenu conseillé et coefficient de prix appliqué au catalogue de Malik.
import * as db from './db.js';
import * as gestion from './gestion.js';
import { BESOINS } from './rules.js';

const API = 'https://recherche-entreprises.api.gouv.fr';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (status, message) => Object.assign(new Error(message), { status });

// Paliers : jamais sous le prix catalogue (déjà au-dessus de la médiane du marché), plus cher et plus
// complet quand l'entreprise a les moyens et le volume pour rentabiliser vite.
export const PALIERS = {
  essentiel: { label: 'Essentiel', coef: 1, offres: ['site-vitrine', 'maintenance'], idee: 'Un site qui inspire confiance et ramène des appels, sans engagement lourd.' },
  croissance: { label: 'Croissance', coef: 1.15, offres: ['site-devis', 'automatisation', 'maintenance'], idee: 'Transformer les visites en demandes de devis et automatiser les relances.' },
  performance: { label: 'Performance', coef: 1.35, offres: ['crm', 'automatisation', 'crm-abonnement'], idee: "Centraliser les contacts dans un CRM et automatiser le suivi commercial de toute l'équipe." },
  surmesure: { label: 'Sur mesure', coef: 1.6, offres: ['crm', 'automatisation', 'crm-abonnement'], idee: 'Projet sur mesure : plusieurs équipes, outils existants à connecter, rendez-vous de cadrage.' },
};

export function palierDe({ ca = null, effectif = null } = {}) {
  if (ca != null) {
    if (ca < 300_000) return 'essentiel';
    if (ca < 1_500_000) return 'croissance';
    if (ca < 10_000_000) return 'performance';
    return 'surmesure';
  }
  // Sans comptes publiés : la tranche d'effectif sert d'indice (codes INSEE).
  const t = String(effectif || '');
  if (['03', '11'].includes(t)) return 'croissance';
  if (['12', '21'].includes(t)) return 'performance';
  if (t >= '22' && t <= '53') return 'surmesure';
  return 'essentiel';
}

export const euros = (n) => (n == null ? '?' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',').replace(',0', '')} M€` : n >= 1000 ? `${Math.round(n / 1000)} k€` : `${Math.round(n)} €`);

// Dernière année publiée (le CA n'est pas publié pour toutes les entreprises).
export function lireFinances(r) {
  const annees = Object.entries(r?.finances || {}).filter(([, v]) => v && v.ca != null).sort(([a], [b]) => b.localeCompare(a));
  const [annee, v] = annees[0] || [];
  return {
    annee: annee || null,
    ca: v ? Number(v.ca) : null,
    resultat_net: v && v.resultat_net != null ? Number(v.resultat_net) : null,
    historique: annees.slice(0, 3).map(([a, x]) => ({ annee: a, ca: Number(x.ca), resultat_net: x.resultat_net != null ? Number(x.resultat_net) : null })),
    effectif: r?.tranche_effectif_salarie || r?.siege?.tranche_effectif_salarie || null,
    categorie: r?.categorie_entreprise || null,
  };
}

export async function fetchFinances(siren, { fetchImpl = fetch } = {}) {
  const id = String(siren || '').replace(/\s/g, '').slice(0, 9);
  if (!/^\d{9}$/.test(id)) throw fail(400, 'SIREN manquant : impossible de lire les comptes');
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(`${API}/search?q=${id}&per_page=5`, { headers: { accept: 'application/json' } });
    if (res.status === 429) { await sleep(1200 * (attempt + 1)); continue; }
    if (!res.ok) throw fail(502, `Annuaire des entreprises : erreur ${res.status}`);
    const data = await res.json();
    const r = (data.results || []).find((x) => x.siren === id);
    if (!r) return null;
    return lireFinances(r);
  }
  throw fail(502, 'Annuaire des entreprises : trop de requêtes, réessaie dans une minute');
}

// Offre adaptée : lignes du catalogue choisies selon le palier et les besoins relevés, prix ajustés.
export async function offreAdaptee(prospect) {
  const f = prospect?.finances || {};
  const palier = f.palier || palierDe(f);
  const P = PALIERS[palier];
  const g = await gestion.gestionSettings();
  const ids = new Set(P.offres);
  const besoins = prospect?.besoins || [];
  const offreDe = (b) => BESOINS[b]?.offre;
  if (!prospect?.site || besoins.some((b) => offreDe(b) === 'site')) ids.add(palier === 'essentiel' ? 'site-vitrine' : 'site-devis');
  if (besoins.some((b) => /devis|estimation|formulaire/.test(b))) { ids.add('site-devis'); ids.delete('site-vitrine'); }
  if (besoins.some((b) => /rdv/.test(b))) ids.add('automatisation');
  if (besoins.includes('pas_crm') && palier !== 'essentiel') ids.add('crm');
  if (ids.has('site-vitrine') || ids.has('site-devis')) ids.add('maintenance');
  if (ids.has('crm')) ids.add('crm-abonnement');
  if (ids.has('crm-abonnement') && ids.has('maintenance') && !ids.has('site-vitrine') && !ids.has('site-devis')) ids.delete('maintenance');
  const lignes = g.catalogue.filter((c) => ids.has(c.id)).map((c) => ({
    id: c.id, libelle: c.libelle, quantite: 1, mode: c.mode,
    prix: c.prix ? Math.round((c.prix * P.coef) / 10) * 10 : 0,
  }));
  const unique = lignes.filter((l) => l.mode === 'unique').reduce((s, l) => s + l.prix, 0);
  const mensuel = lignes.filter((l) => l.mode === 'mensuel').reduce((s, l) => s + l.prix, 0);
  // Repère : un premier projet autour de 1 à 2 % du chiffre d'affaires reste facile à décider.
  const budget = f.ca ? Math.round((f.ca * 0.015) / 100) * 100 : null;
  return {
    palier, label: P.label, coef: P.coef, idee: P.idee, lignes, unique, mensuel, budget,
    prixManquants: lignes.some((l) => !l.prix),
    alerte: budget && unique > budget * 1.5 ? `Le total (${euros(unique)}) dépasse nettement le budget repère (${euros(budget)}) : proposer un démarrage en deux temps.` : null,
  };
}

// Tâche : lire les comptes d'un prospect et enregistrer le palier.
export async function runFinances(prospectId, { fetchImpl } = {}) {
  const p = await db.getProspect(prospectId);
  if (!p) throw fail(404, 'Prospect introuvable');
  if (!p.siren) {
    await db.activity('financier', `Pas de SIREN pour ${p.nom} : je ne peux pas lire ses comptes`);
    return p;
  }
  await db.activity('financier', `Je regarde les comptes de ${p.nom}…`);
  const lu = await fetchFinances(p.siren, { fetchImpl });
  const palier = palierDe({ ca: lu?.ca ?? null, effectif: lu?.effectif || p.effectif });
  const finances = { ...(lu || {}), palier, coef: PALIERS[palier].coef, maj: new Date().toISOString(), source: lu ? 'annuaire-entreprises' : 'effectif' };
  const out = await db.updateProspect(p.id, { finances }, lu?.ca != null ? `CA ${euros(lu.ca)} (${lu.annee}) → palier ${PALIERS[palier].label}` : `Pas de CA publié → palier ${PALIERS[palier].label}`);
  await db.activity('financier', lu?.ca != null
    ? `Chiffres de ${p.nom} : CA ${euros(lu.ca)} (${lu.annee})${lu.resultat_net != null ? `, résultat ${euros(lu.resultat_net)}` : ''} → offre ${PALIERS[palier].label}`
    : `Pas de comptes publiés pour ${p.nom} : je me fie à l'effectif → offre ${PALIERS[palier].label}`);
  return out;
}

export async function demanderFinances(ids) {
  const list = [...new Set(ids)].slice(0, 200);
  if (!list.length) return { ajoutes: 0 };
  await db.addJobs(list.map((id) => ({ type: 'finances', payload: { id }, priority: 4 })));
  await db.activity('financier', `${list.length} entreprise${list.length > 1 ? 's' : ''} à éplucher : je m'y mets 📊`);
  return { ajoutes: list.length };
}

// Toutes les entreprises en cours de discussion dont on ne connaît pas encore les chiffres.
export async function aEplucher(limit = 60) {
  const all = await db.listProspects({ statut: db.STATUTS.filter((s) => !['ecarte', 'stop', 'refuse', 'erreur'].includes(s)), light: true, limit: 5000 });
  return all.filter((p) => p.siren && !p.finances).slice(0, limit).map((p) => p.id);
}
