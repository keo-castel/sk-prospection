// Accueil : ce qu'il y a à faire maintenant, dans l'ordre. Les réponses d'abord (quelqu'un attend), puis les rendez-vous
// et rappels du jour, les appels, les messages à valider, les devis et les factures.
import * as db from './db.js';
import * as gestion from './gestion.js';
import * as ines from './ines.js';
import { fileAppels } from './telephone.js';
import { telLisible, demandeOuverte } from './rules.js';
import { localParts } from './calendrier.js';

// Une réponse reste « à traiter » tant que personne n'a donné suite : ni e-mail, ni « je m'en occupe », ni appel noté
// après elle. Une fiche collée à la main n'a pas de date de réponse : seule une suite la sort de la liste.
export function aTraiter(p) {
  // Une demande laissée sur le site attend quelqu'un, même si elle vient d'un client.
  if (demandeOuverte(p)) return true;
  if (p.statut !== 'repondu') return false;
  const depuis = p.date_reponse || '';
  if (p.suite_le && p.suite_le >= depuis) return false;
  return !(p.appels || []).some((a) => a.date >= depuis && a.resultat !== 'mauvais_numero');
}
const derniereNouvelle = (p) => [p.date_reponse, p.suite_le, (p.appels || []).at(-1)?.date, p.date_envoi, p.date_ajout].filter(Boolean).sort().at(-1) || '';
// Conversations : celles qui attendent une réponse d'abord, puis la plus récente.
export const parUrgence = (a, b) => aTraiter(b) - aTraiter(a)
  || (aTraiter(a) ? (b.date_reponse || '').localeCompare(a.date_reponse || '') : derniereNouvelle(b).localeCompare(derniereNouvelle(a)));

export async function reponsesATraiter() {
  return (await db.listProspects({ statut: ['repondu', 'rdv', 'devis', 'signe'], light: true, limit: 2000 })).filter(aTraiter).sort(parUrgence);
}

// Début de la réponse, coupé entre deux mots.
const extrait = (t, n = 160) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length <= n ? x : `${x.slice(0, x.lastIndexOf(' ', n))}…`; };
const court = (p) => ({ id: p.id, nom: p.nom, ville: p.ville || '', telephone: p.telephone ? telLisible(p.telephone) : '' });

export async function vue({ now = new Date() } = {}) {
  const { ymd } = localParts(now);
  const cejour = (d) => localParts(new Date(d)).ymd === ymd;
  const [reponses, { file, plusTard, rdv }, questions, docs, clients] = await Promise.all([
    reponsesATraiter(), fileAppels({ now }), ines.questionsOuvertes(), gestion.listDocuments({}), gestion.listClients(),
  ]);
  const nomClient = Object.fromEntries(clients.map((c) => [c.id, c.nom]));
  const doc = (d) => ({ id: d.id, numero: d.numero || null, client: nomClient[d.client_id] || '', montant: d.montant || d.total_mensuel || null, date: d.envoye_le || d.echeance || d.date || null });
  const devis = docs.filter((d) => d.type === 'devis'); const factures = docs.filter((d) => d.type === 'facture');
  return {
    reponses: reponses.slice(0, 5).map((p) => ({ ...court(p), date: p.date_reponse || null, extrait: extrait(p.reponse_extrait), rappel: !!p.rappel_demande })),
    nbReponses: reponses.length,
    rdv: rdv.filter((p) => cejour(p.rdv_le)).map((p) => ({ ...court(p), rdv_le: p.rdv_le })),
    rdvAVenir: rdv.filter((p) => !cejour(p.rdv_le) && new Date(p.rdv_le) > now).slice(0, 5).map((p) => ({ ...court(p), rdv_le: p.rdv_le })),
    // Rappels déjà dus (en tête de la file) et ceux prévus plus tard dans la journée.
    rappels: [...file.filter((p) => p.rappel_le), ...plusTard.filter((p) => cejour(p.rappel_le))].slice(0, 6).map((p) => ({ ...court(p), rappel_le: p.rappel_le, du: new Date(p.rappel_le) <= now })),
    appels: { total: file.length, premier: file[0] ? { ...court(file[0]), motif: file[0].motif } : null },
    questions: questions.filter((q) => q.type !== 'reponse').length,
    devis: { aEnvoyer: devis.filter((d) => d.statut === 'brouillon').map(doc).slice(0, 5), enAttente: devis.filter((d) => d.statut === 'envoye').map(doc).slice(0, 5) },
    factures: { aEmettre: factures.filter((d) => d.statut === 'brouillon').map(doc).slice(0, 5), enRetard: factures.filter((d) => gestion.statutAffiche(d) === 'en_retard').map(doc).slice(0, 5) },
  };
}
