// À visiter : les entreprises proches de nos deux adresses, à aller voir en personne. C'est la seule façon d'approcher celles
// dont on n'a trouvé ni e-mail ni téléphone, et souvent ce sont justement elles qui n'ont pas de site.
// Distance de commune à commune (annuaire officiel geo.api.gouv.fr : on n'envoie qu'un code postal, jamais un nom).
import * as db from './db.js';
import { gestionSettings } from './gestion.js';
import { secteurById } from './sectors.js';
import { BESOINS, telLisible, adresseValide, adresseSure, ECARTS_SANS_CONTACT } from './rules.js';
import { champsRdv, suiteAnnulation, adresseDonnee, aBouge, verifierOpposition, memoire, restaurer, sansMemoire, etapeAcquise } from './telephone.js';
import { localParts, apresJoursOuvres, instant, jourFr, heureFr } from './calendrier.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const API = 'https://geo.api.gouv.fr/communes';
export const RESULTATS = ['absent', 'interesse', 'rdv', 'pas_interesse', 'ferme'];
// Secteurs qui reçoivent du public : on peut pousser la porte. Ailleurs, l'adresse est souvent celle d'un domicile.
const PORTE_OUVERTE = new Set(['garage', 'auto_ecole', 'agence_immo', 'gestion_immo', 'assurance', 'comptable', 'restaurant', 'coiffure', 'materiaux', 'location_materiel']);
const ACTIFS = ['a_appeler', 'a_valider', 'approuve', 'envoye', 'relance'];
const norm = (t) => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\bst(e?)\b/g, 'saint$1').replace(/[^a-z0-9]+/g, ' ').trim();

// ---------- Où est la commune ----------
const cleDe = (cp, ville) => `${cp}|${norm(ville)}`;
async function chercher(cp, ville) {
  const r = await fetch(`${API}?codePostal=${cp}&fields=nom,centre&format=json`, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`annuaire des communes : ${r.status}`);
  const list = (await r.json()).filter((c) => Array.isArray(c.centre?.coordinates));
  const v = norm(ville);
  const c = list.find((x) => norm(x.nom) === v) || list.find((x) => v && (norm(x.nom).startsWith(v) || v.startsWith(norm(x.nom)))) || list[0];
  return c ? [c.centre.coordinates[1], c.centre.coordinates[0]] : null;
}
// Communes gardées en base : chacune n'est demandée qu'une fois. En cas de panne de l'annuaire, on fait avec ce qu'on a.
async function centres(lieux, { max = 80 } = {}) {
  const connus = await db.getState('communes');
  const inconnus = [...new Map(lieux.filter((l) => /^\d{5}$/.test(l.code_postal || '')).map((l) => [cleDe(l.code_postal, l.ville), l])).entries()].filter(([k]) => !(k in connus));
  const manquants = inconnus.slice(0, max);
  const neufs = {};
  for (let i = 0; i < manquants.length; i += 8) {
    const lot = await Promise.allSettled(manquants.slice(i, i + 8).map(async ([k, l]) => { neufs[k] = await chercher(l.code_postal, l.ville); }));
    if (lot.every((x) => x.status === 'rejected')) break;
  }
  if (Object.keys(neufs).length) await db.setState('communes', neufs);
  const tout = { ...connus, ...neufs };
  const ou = (l) => tout[cleDe(l.code_postal, l.ville)] || null;
  ou.reste = inconnus.filter(([k]) => !(k in tout)).length; // pas encore situées (80 par ouverture) : l'écran le dit
  return ou;
}
export function km([a, b], [c, d]) {
  const r = Math.PI / 180;
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// ---------- Qui aller voir ----------
const domicile = (p) => !PORTE_OUVERTE.has(p.secteur) && (!p.effectif || ['NN', '00'].includes(p.effectif));
export function visitable(p, now = new Date()) {
  if (!p.adresse || !/^\d{5}$/.test(p.code_postal || '') || p.opposition_prospection || p.en_liquidation || p.fermee) return false;
  // Refuse-t-elle la prospection ? Tant que le registre n'a pas été lu (chaque matin), on n'y envoie personne.
  if (p.siren && !p.registre_vu) return false;
  if (!(ACTIFS.includes(p.statut) || (p.statut === 'ecarte' && ECARTS_SANS_CONTACT.test(p.raison_ecart || '')))) return false;
  if (p.entrepreneur_individuel && !PORTE_OUVERTE.has(p.secteur)) return false; // chez quelqu'un : on n'y va pas
  if (p.rappel_le && new Date(p.rappel_le) > now) return false; // rappel convenu : on l'appelle, on n'y retourne pas
  const v = (p.visites || []).at(-1);
  if (v?.resultat === 'ferme') return false;
  return !v?.repasser_le || new Date(v.repasser_le) <= now;
}
const itineraire = (arrets, depart) => {
  const a = arrets.slice(0, 10);
  const q = new URLSearchParams({ api: '1', travelmode: 'driving', destination: a.at(-1), ...(depart ? { origin: depart } : {}), ...(a.length > 1 ? { waypoints: a.slice(0, -1).join('|') } : {}) });
  return `https://www.google.com/maps/dir/?${q}`;
};
const lieu = (p) => `${p.nom}, ${p.adresse}`;

export async function bases() {
  const g = await gestionSettings();
  return [g.emetteur, g.cotraitant].map((x) => /(\d{5})\s+([^,\n]+)/.exec(String(x?.adresse || ''))).filter(Boolean).map((m) => ({ code_postal: m[1], ville: m[2].trim() }))
    .filter((b, i, l) => l.findIndex((x) => x.code_postal === b.code_postal) === i);
}

export async function vue({ depart = '', rayon = 20, now = new Date() } = {}) {
  const nos = await bases();
  const cp = String(depart || nos[0]?.code_postal || '').trim();
  const r = Math.min(100, Math.max(1, Number(rayon) || 20));
  if (!cp) return { bases: nos, depart: null, rayon: r, villes: [], total: 0 };
  if (!/^\d{5}$/.test(cp)) throw fail(400, 'Il faut un code postal à cinq chiffres');
  const point = nos.find((b) => b.code_postal === cp) || { code_postal: cp, ville: '' };
  const toutes = await db.listProspects({ statut: [...ACTIFS, 'ecarte'], light: true, limit: 5000 });
  const list = toutes.filter((p) => visitable(p, now));
  // Celles dont le registre n'a pas encore été lu : elles arriveront après l'entretien du matin.
  const aVerifier = toutes.filter((p) => p.siren && !p.registre_vu && visitable({ ...p, registre_vu: now }, now)).length;
  // Même région d'abord : inutile de situer tout Paris pour une tournée à Vernon.
  const proches = list.map((p) => ({ p, proche: p.code_postal.slice(0, 2) === cp.slice(0, 2) })).sort((a, b) => b.proche - a.proche).map((x) => x.p);
  const ou = await centres([point, ...proches]);
  const ici = ou(point);
  if (!ici) return { bases: nos, depart: point, rayon: r, villes: [], total: 0, panne: "La commune n'a pas été trouvée : vérifie le code postal, ou réessaie dans un instant" };
  const villes = new Map();
  for (const p of list) {
    const c = ou(p); const d = c && km(ici, c);
    if (d === null || d > r) continue;
    const k = cleDe(p.code_postal, p.ville);
    if (!villes.has(k)) villes.set(k, { ville: p.ville, code_postal: p.code_postal, km: Math.round(d), fiches: [] });
    villes.get(k).fiches.push(p);
  }
  const sansContact = (p) => !p.email && !p.telephone && !(p.phones || []).length;
  const rang = (p) => (domicile(p) ? 100 : 0) - (PORTE_OUVERTE.has(p.secteur) ? 40 : 0) - (sansContact(p) ? 20 : 0) - (p.besoin_principal === 'pas_de_site' || !p.site_url ? 10 : 0) - (p.score || 0) / 10;
  const out = [...villes.values()].sort((a, b) => a.km - b.km || b.fiches.length - a.fiches.length).map((v) => {
    const fiches = v.fiches.sort((a, b) => rang(a) - rang(b));
    const arrets = fiches.filter((p) => !domicile(p));
    return {
      ...v, itineraire: arrets.length > 1 ? itineraire(arrets.map(lieu), nos.includes(point) ? `${point.code_postal} ${point.ville}` : null) : null, arrets: Math.min(10, arrets.length),
      fiches: fiches.map((p) => ({
        id: p.id, nom: p.nom, adresse: p.adresse, secteur: secteurById(p.secteur)?.label || '', statut: p.statut, telephone: p.telephone ? telLisible(p.telephone) : '', email: adresseSure(p),
        dirigeant: [p.dirigeant?.prenom, p.dirigeant?.nom].filter(Boolean).join(' '), effectif: p.effectif_label || '', besoin: BESOINS[p.besoin_principal]?.label || '', sans_contact: sansContact(p),
        domicile: domicile(p), carte: itineraire([lieu(p)]), visites: (p.visites || []).slice(-3).map(sansMemoire),
      })),
    };
  });
  return { bases: nos, depart: point, rayon: r, villes: out, total: out.reduce((n, v) => n + v.fiches.length, 0), a_situer: ou.reste, a_verifier: aVerifier };
}

// ---------- Compte rendu ----------
export async function noter(id, { resultat, notes = '', telephone = '', email = '', rappel_le: rappel = null, rdv_le: rdv = null, rdv_mode: mode = 'sur_place', confirmer = false } = {}, { now = new Date(), essai = 0 } = {}) {
  if (!RESULTATS.includes(resultat)) throw fail(400, 'Résultat de visite inconnu');
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const v = (p.visites || []).at(-1);
  if (v && v.resultat === resultat && now - new Date(v.date) < 5000) return p; // double clic
  if (['rdv', 'interesse'].includes(resultat)) await verifierOpposition(p);
  const chiffres = String(telephone || '').replace(/[^\d+]/g, '').replace(/^(?:\+|00)33/, '0');
  if (telephone && !/^0\d{9}$/.test(chiffres)) throw fail(400, "Le numéro n'est pas valable (dix chiffres)");
  const tel = chiffres ? telLisible(chiffres) : null;
  const adresse = String(email || '').trim().toLowerCase();
  if (adresse && !adresseValide(adresse)) throw fail(400, "L'adresse e-mail n'est pas valable");
  const contact = {
    ...(tel ? { telephone: tel, telephone_dit: { numero: tel, date: now.toISOString() }, phones: [...new Set([tel, ...(p.phones || [])])] } : {}),
    ...(adresse ? adresseDonnee(p, adresse, 'visite') : {}),
  };
  const visite = { date: now.toISOString(), resultat, notes: String(notes || '').slice(0, 4000) };
  const plusTard = (n) => instant(apresJoursOuvres(localParts(now).ymd, n), 9).toISOString();
  let patch = { ...contact }; let action;
  if (resultat === 'rdv') {
    patch = { ...patch, ...champsRdv(p, { rdv_le: rdv, rdv_mode: mode, confirmer, email: adresse, origine: 'visite' }, now) };
    action = patch.rdv_le ? `RDV pris sur place, le ${jourFr(patch.rdv_le)} à ${heureFr(patch.rdv_le)}` : 'RDV pris sur place';
  } else if (resultat === 'interesse') {
    if (!tel && !p.telephone && !(p.phones || []).length) throw fail(400, 'Note au moins un numéro pour pouvoir rappeler');
    const t = rappel ? new Date(rappel) : null;
    if (t && (Number.isNaN(+t) || t < now)) throw fail(400, 'La date de rappel doit être à venir');
    const le = (t || instant(apresJoursOuvres(localParts(now).ymd, 2), 10)).toISOString();
    // Vu en personne : plus de relance automatique, la fiche passe dans « À appeler » à la date convenue.
    // Les appels sans réponse d'avant ne comptent plus : un seul appel manqué ne doit pas l'écarter.
    patch = { ...patch, ...(etapeAcquise(p, now) ? {} : { statut: 'a_appeler', raison_ecart: null }), rappel_le: le, injoignable: 0 };
    action = `Intéressé, à rappeler le ${jourFr(le)} vers ${heureFr(le)}`;
  } else if (resultat === 'pas_interesse') { patch = ['devis', 'signe'].includes(p.statut) ? {} : { statut: 'refuse', rappel_le: null, rdv_confirmer: false }; action = 'pas intéressé'; }
  else if (resultat === 'ferme') { patch = {}; action = 'plus rien à cette adresse'; }
  else { visite.repasser_le = plusTard(5); action = `personne, à refaire à partir du ${jourFr(visite.repasser_le)}`; }
  // Ce que cette visite change, et rien d'autre : « Annuler » le remet comme avant. Seule la dernière s'annule.
  Object.assign(visite, memoire(p, patch));
  let bouge = false;
  const apres = await db.updateProspect(p.id, (cur) => { bouge = aBouge(p, cur); return bouge ? null : { ...patch, visites: [...(p.visites || []).map(sansMemoire), visite] }; }, `Visite : ${action}${notes ? ` · ${String(notes).slice(0, 160)}` : ''}`);
  if (bouge) {
    if (essai >= 4) throw fail(409, 'La fiche vient de changer : réessaie');
    return noter(id, { resultat, notes, telephone, email, rappel_le: rappel, rdv_le: rdv, rdv_mode: mode, confirmer }, { now, essai: essai + 1 });
  }
  await db.countSend('visite').catch(() => {});
  if (resultat === 'rdv') await db.activity('standardiste', `📅 RDV pris sur place avec ${p.nom} !`);
  return apres;
}
export async function annuler(id, { now = new Date() } = {}) {
  const p = await db.getProspect(id);
  const v = (p?.visites || []).at(-1);
  if (!v?.avant || now - new Date(v.date) > 15 * 60_000) throw fail(409, "Il n'y a pas de visite récente à annuler");
  return db.updateProspect(p.id, (cur) => {
    const remis = restaurer(cur, v);
    return { ...remis, visites: (cur.visites || []).filter((x) => x.date !== v.date), ...(v.resultat === 'rdv' ? suiteAnnulation(cur, remis, now) : {}) };
  }, 'Visite annulée (erreur de bouton)');
}
