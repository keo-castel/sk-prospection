// Gestion : clients, devis, contrats, factures et abonnements (micro-entreprise, franchise de TVA).
// Parcours : prospect → client (un clic) → devis → lien de signature (devis + contrat) → facture d'acompte
// → facture de solde à la livraison → factures d'abonnement chaque mois.
// Chaque étape qui compte (envoi, signature, émission, solde, avoir, paiement) se fait sous un verrou, après relecture de
// la fiche : un double clic, deux personnes ou une coupure ne créent ni doublon ni trou dans les numéros (numeros.js).
import crypto from 'node:crypto';
import * as db from './db.js';
import { sendEmail, smtpConfigured } from './mailer.js';
import { sousVerrou, avecNumero } from './numeros.js';
import { MODES_PAIEMENT, lignesRecettes, totalRecettes } from './recettes.js';
import { NIVEAUX, niveauSuivant, texteRelance } from './impayes.js';
import {
  CASE_DEMARRAGE, NATURE_OPERATION, PERIODICITES, SIREN_CLIENT_DES, dateValide, finDeMois, jourCourt, jourParis, mentionTva,
  moisSuivant, nomMois, paiementPossibleLe, plusJours,
} from './fiscal.js';

const fail = (status, message, code = null) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
// Le jour, à l'heure de Paris : un devis fait à minuit passé porte la date du jour, pas celle de la veille.
const today = () => jourParis();
const now = () => new Date().toISOString();
const addDays = plusJours;
export { today as aujourdhui, MODES_PAIEMENT };
// Un seul verrou par dossier : le devis et tout ce qui en découle (contrat, acomptes, solde, abonnement).
const dossier = (d) => `dossier:${d.devis_id || d.id}`;
const majDoc = (d, patch) => sousVerrou(dossier(d), () => db.store().docUpdate(d.id, patch));
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const euro = (n) => `${round2(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const newToken = () => crypto.randomBytes(24).toString('base64url');

// ---------- Réglages ----------
export const DEFAULT_GESTION = {
  emetteur: { nom: '', mention: 'EI', adresse: '', siret: '', email: '', telephone: '', site: '' },
  banque: { titulaire: '', iban: '', bic: '' },
  // Micro-entreprise : franchise en base de TVA.
  tva: 'franchise',
  acompte: 30,
  delaiPaiement: 30,
  validiteDevis: 30,
  preavisMois: 1,
  ville: '',
  signature: null, // signature du prestataire (image), apposée sur les contrats
  // Marque commune (pas une entreprise) : en-tête des devis et contrats, nom d'expéditeur des e-mails.
  marque: 'SK Automation',
  // Associé en co-traitance : sa propre micro-entreprise, qui réalise et facture directement sa part.
  // Partage par défaut des prestations faites à deux : la part du prestataire principal, en %.
  partage: 50,
  // Qui parle au client et coordonne le projet, quand on travaille à deux : 'principal' ou 'cotraitant'.
  interlocuteur: 'principal',
  cotraitant: { actif: false, nom: '', mention: 'EI', adresse: '', siret: '', email: '', telephone: '', banque: { titulaire: '', iban: '', bic: '' }, signature: null },
  facturationAuto: true, // factures d'abonnement émises seules au début du mois (si le SIRET est renseigné)
  // Pour les alertes de seuil et le rappel Urssaf, par personne (jamais montré au client) : date de début d'activité et
  // périodicité de déclaration ('' = pas encore choisie, donc pas de rappel).
  suivi: { principal: { debut: '', urssaf: '' }, cotraitant: { debut: '', urssaf: '' } },
  catalogue: [
    { id: 'site-vitrine', libelle: 'Site vitrine (jusqu\'à 5 pages, adapté au mobile)', prix: 0, mode: 'unique' },
    { id: 'site-devis', libelle: 'Formulaire de demande de devis connecté', prix: 0, mode: 'unique' },
    { id: 'crm', libelle: 'Mise en place du CRM (paramétrage, import des contacts, formation)', prix: 0, mode: 'unique' },
    { id: 'automatisation', libelle: 'Automatisation sur mesure (relances, réponses, prise de RDV…)', prix: 0, mode: 'unique' },
    { id: 'maintenance', libelle: 'Hébergement, maintenance et mises à jour du site', prix: 0, mode: 'mensuel' },
    { id: 'crm-abonnement', libelle: 'CRM et automatisations : suivi, hébergement et support', prix: 0, mode: 'mensuel' },
  ],
};

export async function gestionSettings() {
  const v = (await db.getState('gestion')) || {};
  return {
    ...DEFAULT_GESTION, ...v,
    emetteur: { ...DEFAULT_GESTION.emetteur, ...v.emetteur },
    banque: { ...DEFAULT_GESTION.banque, ...v.banque },
    cotraitant: { ...DEFAULT_GESTION.cotraitant, ...v.cotraitant, banque: { ...DEFAULT_GESTION.cotraitant.banque, ...v.cotraitant?.banque } },
    suivi: { principal: { ...DEFAULT_GESTION.suivi.principal, ...v.suivi?.principal }, cotraitant: { ...DEFAULT_GESTION.suivi.cotraitant, ...v.suivi?.cotraitant } },
    catalogue: v.catalogue || DEFAULT_GESTION.catalogue,
  };
}
// « EI » est obligatoire pour un entrepreneur individuel : la mention ne s'efface pas.
const mentionEI = (m) => (/\bEI\b|entrepreneure? individuel/i.test(m || '') ? String(m).trim() : 'EI');
const nombreOu = (v, defaut) => (v === '' || v == null || !Number.isFinite(Number(v)) ? defaut : Number(v));
export async function updateGestion(patch) {
  const cur = await gestionSettings();
  const next = {
    ...cur, ...patch, emetteur: { ...cur.emetteur, ...patch.emetteur }, banque: { ...cur.banque, ...patch.banque },
    cotraitant: { ...cur.cotraitant, ...patch.cotraitant, banque: { ...cur.cotraitant.banque, ...patch.cotraitant?.banque } },
    suivi: Object.fromEntries([PRINCIPAL, COTRAITANT].map((id) => {
      const x = { ...cur.suivi[id], ...patch.suivi?.[id] };
      return [id, { debut: dateValide(x.debut) ? x.debut : '', urssaf: PERIODICITES.includes(x.urssaf) ? x.urssaf : '' }];
    })),
  };
  next.emetteur.mention = mentionEI(next.emetteur.mention);
  next.cotraitant.mention = mentionEI(next.cotraitant.mention);
  next.marque = String(next.marque ?? '').trim();
  next.acompte = Math.max(0, Math.min(100, +next.acompte || 0));
  next.partage = Math.max(0, Math.min(100, Math.round(Number(next.partage ?? 50))));
  next.interlocuteur = next.interlocuteur === COTRAITANT ? COTRAITANT : PRINCIPAL;
  next.delaiPaiement = Math.max(0, Math.min(60, Math.round(nombreOu(next.delaiPaiement, 30))));
  await db.setState('gestion', next);
  return next;
}

// ---------- Prestataires (co-traitance) ----------
// Deux micro-entreprises sous une marque commune : « principal » (toi, interlocuteur du client) et « cotraitant »
// (ton associé). Chaque ligne d'un devis dit qui la réalise ; chacun facture et encaisse directement sa part.
export const PRINCIPAL = 'principal';
export const COTRAITANT = 'cotraitant';
export const nomMarque = (g) => g.marque || g.emetteur?.nom || 'SK Automation';
export function prestataire(g, id = PRINCIPAL) {
  if (id === COTRAITANT) {
    const { actif, banque, signature, ...c } = g.cotraitant || DEFAULT_GESTION.cotraitant;
    return { id, ...c, mention: mentionEI(c.mention), site: g.emetteur.site, banque, signature };
  }
  return { id: PRINCIPAL, ...g.emetteur, mention: mentionEI(g.emetteur.mention), banque: g.banque, signature: g.signature };
}
// Au bas des e-mails : « Prénom Nom EI · SK Automation » (le nom et la mention EI figurent sur toute correspondance).
export function signatureMail(g, id = PRINCIPAL, { telephone = false } = {}) {
  const p = prestataire(g, id);
  const nom = p.nom ? `${p.nom}${/\bEI\b/.test(p.nom) ? '' : ` ${p.mention}`}` : '';
  const tel = p.telephone || g.emetteur.telephone;
  return `${[nom, g.marque && g.marque !== p.nom ? g.marque : null].filter(Boolean).join(' · ') || nomMarque(g)}${telephone && tel ? `\n${tel}` : ''}`;
}
const publicP = ({ id, banque, signature, ...p }) => p;
// Une ligne faite à deux (`prestataire: 'partage'`) porte `part` : la part du principal en %, figée au devis.
export const PARTAGE = 'partage';
export const idPrestataire = (l) => (l?.prestataire === COTRAITANT ? COTRAITANT : l?.prestataire === PARTAGE ? PARTAGE : PRINCIPAL);
const partPrincipal = (l) => Math.max(0, Math.min(100, Number(l?.part ?? 50)));
const totalLigne = (l) => Number(l.total ?? l.quantite * l.prix) || 0;
// Montant d'une ligne qui revient à un prestataire (le principal arrondi au centime, le co-traitant le reste).
export function montantPour(l, id) {
  const t = totalLigne(l);
  const k = idPrestataire(l);
  if (k !== PARTAGE) return k === id ? t : 0;
  const p = round2((t * partPrincipal(l)) / 100);
  return id === PRINCIPAL ? p : round2(t - p);
}
// Prestataires d'un ensemble de lignes, le principal d'abord.
export const idsPrestataires = (lignes = []) => [PRINCIPAL, COTRAITANT].filter((id) => lignes.some((l) => montantPour(l, id) !== 0 || (idPrestataire(l) === id)));
export function repartition(lignes = []) {
  const out = {};
  for (const id of idsPrestataires(lignes)) {
    const sum = (mode) => round2(lignes.filter((l) => (l.mode === 'mensuel') === (mode === 'mensuel')).reduce((t, l) => t + montantPour(l, id), 0));
    out[id] = { unique: sum('unique'), mensuel: sum('mensuel') };
  }
  return out;
}
// Lignes de facture d'un prestataire : ses lignes entières, et sa part des lignes faites à deux.
export function lignesPour(lignes, id) {
  return lignes.filter((l) => montantPour(l, id) !== 0).map((l) => {
    if (idPrestataire(l) !== PARTAGE) return { ...l };
    const pct = id === PRINCIPAL ? partPrincipal(l) : 100 - partPrincipal(l);
    return { libelle: `${l.quantite > 1 ? `${l.quantite} × ` : ''}${l.libelle} (ma part : ${pct} %)`, quantite: 1, prix: montantPour(l, id), mode: l.mode };
  });
}

// Ce qui manque pour émettre une facture valable (au nom du prestataire qui facture).
export function manquesFacture(g, id = PRINCIPAL) {
  const p = prestataire(g, id);
  const de = id === COTRAITANT ? ` de ${p.nom || 'ton associé'}` : '';
  const m = [];
  if (!p.nom) m.push(id === COTRAITANT ? 'le nom de ton associé' : 'ton nom (ou nom commercial)');
  if (!p.adresse) m.push(id === COTRAITANT ? `l'adresse${de}` : 'ton adresse');
  if (!/^\d{14}$/.test((p.siret || '').replace(/\s/g, ''))) m.push(id === COTRAITANT ? `le SIRET${de} (14 chiffres)` : 'ton SIRET (14 chiffres)');
  return m;
}

// Informations publiques affichées sur un document (jamais les signatures ni les réglages internes).
// Pour un devis ou un contrat à deux, `prestataires` liste les deux micro-entreprises ; fait par un seul, c'est lui l'émetteur.
export function emetteurPublic(g, id = PRINCIPAL, lignes = null) {
  const ids = lignes ? idsPrestataires(lignes) : [id];
  const p = prestataire(g, ids.length === 1 ? ids[0] : id);
  return {
    emetteur: publicP(p), banque: p.banque, marque: g.marque, tva: g.tva, ville: g.ville, delaiPaiement: g.delaiPaiement, preavisMois: g.preavisMois,
    prestataires: ids.length > 1 ? ids.map((i) => ({ id: i, ...publicP(prestataire(g, i)) })) : null,
  };
}
// Infos d'un document : celles figées à l'émission ou à la signature si elles existent, sinon les réglages actuels.
export function infosDocument(d, g) {
  const infos = { ...emetteurPublic(g, d.prestataire || PRINCIPAL, d.type === 'facture' ? null : d.lignes), ...d.emetteur };
  const ei = (p) => ({ ...p, mention: mentionEI(p?.mention) });
  return { ...infos, emetteur: ei(infos.emetteur), prestataires: infos.prestataires?.map(ei) || null, mention_tva: mentionTva(d.date_doc || (d.created_at ? jourParis(d.created_at) : null), infos.tva), ...(d.retractation ? { case_demarrage: CASE_DEMARRAGE } : {}) };
}

// ---------- Clients ----------
export const listClients = () => db.store().cliList();
export async function getClient(id) {
  const c = await db.store().cliGet(id);
  if (!c) throw fail(404, 'Client introuvable');
  return c;
}
export async function saveClient(data, id = null) {
  const clean = {
    nom: String(data.nom || '').trim(),
    siren: String(data.siren || '').replace(/\D/g, '').slice(0, 9) || null,
    adresse: String(data.adresse || '').trim(),
    contact: String(data.contact || '').trim(),
    email: String(data.email || '').trim().toLowerCase(),
    telephone: String(data.telephone || '').trim(),
    notes: String(data.notes || ''),
    particulier: !!data.particulier,
  };
  if (!clean.nom) throw fail(400, 'Le nom du client est obligatoire');
  return id ? db.store().cliUpdate(id, clean) : db.store().cliInsert({ ...clean, prospect_id: data.prospect_id || null });
}

// Le client tel qu'il figure sur un document : copié à l'envoi du devis, à la signature du contrat et à l'émission de la
// facture. Corriger la fiche ensuite ne change plus ces documents.
const figerClient = (c) => ({ nom: c.nom, adresse: c.adresse || '', siren: c.siren || null, contact: c.contact || '', particulier: !!c.particulier });
export const clientDuDocument = (d, client) => (d.client_fige ? { ...client, ...d.client_fige } : client);

// Fiche prospect liée : elle avance (« Devis envoyé », « Signé »), jamais en arrière ; envoyer un devis ne lève pas un « stop ».
const AVANT_DEVIS = ['a_valider', 'a_appeler', 'approuve', 'envoye', 'relance', 'repondu', 'rdv', 'erreur', 'refuse', 'ecarte'];
async function avancerProspect(client, statut, action) {
  if (!client?.prospect_id) return;
  const p = await db.getProspect(client.prospect_id).catch(() => null);
  if (!p || p.statut === statut || (statut === 'devis' && !AVANT_DEVIS.includes(p.statut))) return;
  await db.updateProspect(p.id, { statut, ...(statut === 'signe' ? { a_repondu: true } : {}) }, action).catch(() => {});
}

// Client créé à partir d'une fiche prospect (SIREN, adresse, dirigeant déjà connus grâce à l'annuaire).
export async function clientFromProspect(prospectId) {
  const p = await db.getProspect(prospectId);
  if (!p) throw fail(404, 'Prospect introuvable');
  const existing = (await listClients()).find((c) => c.prospect_id === p.id || (p.siren && c.siren === p.siren));
  if (existing) return existing;
  return saveClient({
    prospect_id: p.id,
    nom: p.raison_sociale && p.raison_sociale !== p.nom ? `${p.nom} (${p.raison_sociale})` : p.nom,
    siren: p.siren,
    adresse: p.adresse || [p.code_postal, p.ville].filter(Boolean).join(' '),
    contact: p.dirigeant ? `${p.dirigeant.prenom} ${p.dirigeant.nom}${p.dirigeant.qualite ? `, ${p.dirigeant.qualite}` : ''}` : '',
    email: p.email || '',
    telephone: p.telephone || '',
  });
}

// ---------- Calculs ----------
// Le total d'une ligne se calcule sur le prix affiché (deux décimales) : le devis et les factures tombent pareil.
export function totaux(lignes = []) {
  const ls = lignes.map((l) => ({ ...l, quantite: Number(l.quantite) || 0, prix: round2(l.prix), total: round2((Number(l.quantite) || 0) * round2(l.prix)) }));
  return {
    lignes: ls,
    unique: round2(ls.filter((l) => l.mode !== 'mensuel').reduce((t, l) => t + l.total, 0)),
    mensuel: round2(ls.filter((l) => l.mode === 'mensuel').reduce((t, l) => t + l.total, 0)),
  };
}

// Prix saisi à la main : pas plus de deux décimales (un prix à 33,333 € ne peut pas être facturé juste).
function verifierLignes(lignes) {
  for (const l of lignes || []) {
    const prix = Number(l.prix) || 0;
    if (Math.abs(prix * 100 - Math.round(prix * 100)) > 1e-6) throw fail(400, `Le prix ${String(prix).replace('.', ',')} € a plus de deux décimales : arrondis-le au centime.`);
    if (!Number.isFinite(Number(l.quantite ?? 1)) || Number(l.quantite ?? 1) < 0) throw fail(400, 'La quantité doit être un nombre positif');
  }
}

// ---------- Documents ----------
export const listDocuments = (f) => db.store().docList(f);
export async function getDocument(id) {
  const d = await db.store().docGet(id);
  if (!d) throw fail(404, 'Document introuvable');
  return d;
}
// Une série continue par type et par année ; pour les factures et les avoirs, une série par micro-entreprise (chacune
// numérote les siennes) : F-2027-0001 et F-XX-2027-0001, A-2027-0001 et A-XX-2027-0001.
const initiales = (nom) => (String(nom || '').normalize('NFD').replace(/[^A-Za-z\s-]/g, '').split(/[\s-]+/).filter(Boolean).map((m) => m[0]).join('').toUpperCase().slice(0, 3) || 'CT');
function serie(type, { prestataire: pid = PRINCIPAL, g = null } = {}) {
  const annee = today().slice(0, 4);
  const associe = ['facture', 'avoir'].includes(type) && pid === COTRAITANT;
  const debut = `${{ devis: 'D', contrat: 'C', facture: 'F', avoir: 'A' }[type]}${associe ? `-${initiales(g?.cotraitant?.nom)}` : ''}-${annee}-`;
  return {
    cle: `${type}${associe ? '-cotraitant' : ''}-${annee}`,
    texte: (n) => `${debut}${String(n).padStart(4, '0')}`,
    dejaPris: async () => (await listDocuments({ type: type === 'avoir' ? 'facture' : type })).map((d) => d.numero).filter(Boolean),
  };
}
// Un brouillon supprimé n'a jamais eu de numéro et ne se montre plus ; une facture annulée par un avoir garde le sien.
export const estSupprime = (d) => d.statut === 'annulee' && !d.numero;
const estExpire = (d) => d.type === 'devis' && d.statut === 'envoye' && !!d.expire_le && d.expire_le < today();
// Calculé à la lecture : facture émise dont l'échéance est passée = en retard ; devis dont la date est passée = expiré.
export const statutAffiche = (d) => {
  if (d.type === 'facture' && d.kind !== 'avoir' && d.statut === 'emise' && d.echeance && d.echeance < today()) return 'en_retard';
  if (d.kind === 'avoir') return d.statut === 'payee' ? 'rembourse' : d.a_rembourser ? 'a_rembourser' : 'avoir_emis';
  return estExpire(d) ? 'expire' : d.statut;
};

// Devis (brouillon tant qu'il n'est pas envoyé).
export async function saveDevis(data, id = null) {
  const g = await gestionSettings();
  const client = await getClient(data.client_id);
  verifierLignes(data.lignes);
  const lignesIn = (data.lignes || []).map((l) => {
    const pid = g.cotraitant.actif && [COTRAITANT, PARTAGE].includes(l.prestataire) ? l.prestataire : PRINCIPAL;
    const { part, ...rest } = l;
    return { ...rest, prestataire: pid, ...(pid === PARTAGE ? { part: Math.max(0, Math.min(100, Number(part ?? g.partage ?? 50))) } : {}) };
  });
  const t = totaux(lignesIn);
  if (!t.lignes.length) throw fail(400, 'Ajoute au moins une ligne au devis');
  const fields = {
    client_id: client.id,
    lignes: t.lignes,
    total_unique: t.unique,
    total_mensuel: t.mensuel,
    montant: t.unique,
    acompte_pct: data.acompte_pct != null ? Math.max(0, Math.min(100, +data.acompte_pct || 0)) : g.acompte,
    validite_jours: +data.validite_jours || g.validiteDevis,
    delai: String(data.delai || '').trim(),
    notes: String(data.notes || '').trim(),
    // Pour vous deux seulement : ne sort jamais sur le devis, le contrat ni un e-mail.
    note_interne: String(data.note_interne || '').trim(),
    objet: String(data.objet || '').trim() || 'Création et mise en place de vos outils numériques',
    // Rendez-vous sur place et client de 5 salariés ou moins : droit de rétractation (fiscal.js).
    retractation: !!data.retractation,
  };
  if (id) {
    return sousVerrou(`dossier:${id}`, async () => {
      const cur = await getDocument(id);
      if (cur.type !== 'devis') throw fail(400, "Ce n'est pas un devis");
      if (cur.statut !== 'brouillon') throw fail(400, 'Un devis envoyé ne se modifie plus : duplique-le pour en faire un nouveau.');
      return db.store().docUpdate(id, fields);
    });
  }
  return db.store().docInsert({ type: 'devis', statut: 'brouillon', date_doc: today(), ...fields });
}
// Remarques visibles du client : les premiers devis préparés par Awa y portaient une note pour nous.
const notesClient = (d) => (/^Préparé par Awa/.test(d.notes || '') ? '' : d.notes || '');

export function lienPublic(doc, baseUrl) {
  return `${(baseUrl || '').replace(/\/$/, '')}/${doc.type === 'devis' ? 'signer' : 'doc'}/${doc.token}`;
}

// Devis refusé par le client : seulement tant qu'il n'est pas signé (un écran resté ouvert ne doit pas défaire
// un devis signé, dont le contrat et la facture d'acompte existent déjà).
export async function refuserDevis(id) {
  return sousVerrou(`dossier:${id}`, async () => {
    const d = await getDocument(id);
    if (d.type !== 'devis') throw fail(400, "Ce n'est pas un devis");
    if (!['brouillon', 'envoye'].includes(d.statut)) throw fail(409, d.statut === 'signe' ? 'Ce devis est déjà signé : recharge la page' : 'Ce devis est déjà classé');
    return db.store().docUpdate(d.id, { statut: 'refuse' });
  });
}

// ---------- E-mails liés aux documents ----------
const minuscule = (s) => (/^[A-ZÀ-Þ][a-zà-ÿ' ]/.test(s || '') ? s.charAt(0).toLowerCase() + s.slice(1) : s || '');
const bonjour = (client) => `Bonjour${client.contact ? ` ${client.contact.split(',')[0]}` : ''},`;
// Envoie, puis note le résultat sur le document : un e-mail en panne ne bloque plus l'émission, et il se voit.
async function envoyerMail(doc, { to, ...mail }) {
  let r;
  if (!to) r = { statut: 'sans_adresse' };
  else if (!smtpConfigured()) r = { statut: 'sans_boite' };
  else {
    try { await sendEmail({ to, ...mail }); r = { statut: 'envoye' }; } catch (err) { r = { statut: 'erreur', erreur: String(err.message || err).slice(0, 200), essais: (doc.envoi?.essais || 0) + 1 }; }
  }
  const envoi = { ...r, le: now(), a: to || null };
  await majDoc(doc, { envoi }).catch((err) => db.log(`Envoi de ${doc.numero} : résultat non noté (${err.message})`, 'error'));
  return { envoi, envoye: r.statut === 'envoye', erreur_envoi: r.erreur || null };
}
const texteVirement = (b) => (b?.iban ? `Paiement par virement : IBAN ${b.iban}${b.bic ? `, BIC ${b.bic}` : ''}${b.titulaire ? ` (titulaire ${b.titulaire})` : ''}` : '');
// Qui signe les e-mails d'un devis : l'interlocuteur du client, ou le seul qui réalise la prestation.
function signataireMail(d, g) {
  const ids = idsPrestataires(d.lignes || []);
  if (ids.length === 1) return ids[0];
  return g.cotraitant.actif && g.interlocuteur === COTRAITANT ? COTRAITANT : PRINCIPAL;
}

// Envoi du devis : numéro définitif, lien privé de signature, e-mail au client si la boîte est branchée.
// Ce que le client va lire (ses coordonnées, les deux micro-entreprises, le contrat) est figé ici : le contrat signé sera
// exactement celui-là. Renvoyer le devis repart des réglages du moment et repousse la date de validité.
export async function sendDevis(id, { baseUrl, email = true } = {}) {
  const g = await gestionSettings();
  const { d, client } = await sousVerrou(`dossier:${id}`, async () => {
    const cur = await getDocument(id);
    if (cur.type !== 'devis') throw fail(400, "Ce n'est pas un devis");
    if (!['brouillon', 'envoye'].includes(cur.statut)) throw fail(400, 'Ce devis est déjà signé ou refusé');
    const cl = await getClient(cur.client_id);
    const ecrire = (numero) => {
      const date_doc = cur.statut === 'brouillon' ? today() : cur.date_doc;
      const devis = { ...cur, numero, date_doc };
      return db.store().docUpdate(id, {
        numero, date_doc, statut: 'envoye', token: cur.token || newToken(), envoye_at: now(), expire_le: addDays(today(), cur.validite_jours || 30),
        client_fige: figerClient(cl), emetteur: emetteurPublic(g, PRINCIPAL, cur.lignes || []), articles: articlesContrat(devis, g),
        ...(/^https?:\/\//.test(baseUrl || '') ? { base_url: baseUrl.replace(/\/$/, '') } : {}),
      });
    };
    return { d: cur.numero ? await ecrire(cur.numero) : await avecNumero(serie('devis'), ecrire), client: cl };
  });
  const lien = lienPublic(d, baseUrl);
  const envoi = email ? await envoyerMail(d, {
    to: client.email,
    subject: `Votre devis ${d.numero} · ${nomMarque(g)}`,
    text: `${bonjour(client)}\n\nVoici le devis ${d.numero} pour ${minuscule(d.objet)}.\n\nVous pouvez le consulter, lire le contrat de prestation et le signer en ligne jusqu'au ${jourCourt(d.expire_le)} :\n${lien}\n\nJe reste disponible pour toute question.\n\nBien cordialement,\n${signatureMail(g, signataireMail(d, g), { telephone: true })}`,
    senderName: nomMarque(g),
  }) : { envoye: false, erreur_envoi: null };
  await avancerProspect(client, 'devis', `Devis ${d.numero} envoyé`);
  await db.activity('facteur', `Devis ${d.numero} ${envoi.envoye ? `envoyé à ${client.nom} pour signature ✍️` : envoi.erreur_envoi ? `prêt pour ${client.nom}, mais l'e-mail n'est pas parti : ${envoi.erreur_envoi.slice(0, 100)}` : `prêt à envoyer à ${client.nom} (lien copié)`}`, envoi.erreur_envoi ? 'error' : 'info');
  return { ...d, lien, envoye: envoi.envoye, erreur_envoi: envoi.erreur_envoi };
}

export async function duplicateDevis(id) {
  const d = await getDocument(id);
  const { lignes, client_id, acompte_pct, validite_jours, delai, note_interne, objet, retractation } = d;
  return saveDevis({ lignes, client_id, acompte_pct, validite_jours, delai, notes: notesClient(d), note_interne, objet, retractation });
}

// ---------- Contrat de prestation (généré à partir du devis) ----------
const delaiTexte = (jours) => (Number(jours) > 0 ? `sous ${jours} jours` : 'à réception');
export function articlesContrat(devis, g) {
  const acompte = Number(devis.acompte_pct) || 0;
  const unique = Number(devis.total_unique) || 0;
  const mensuel = Number(devis.total_mensuel) || 0;
  const tvaTxt = g.tva === 'franchise' ? mentionTva(devis.date_doc, g.tva) : 'montants hors taxes, TVA en sus';
  const paiement = [];
  if (unique > 0) {
    const quand = devis.retractation ? 'est facturé au plus tôt huit jours après la signature' : 'est facturé à la signature';
    paiement.push(acompte > 0
      ? `Les prestations de mise en place s'élèvent à ${euro(unique)} (${tvaTxt}). Un acompte de ${acompte} % (${euro(totalAcomptes(devis))}) ${quand} ; ${acompte < 100 ? 'le solde est facturé à la livraison' : 'la facture définitive est établie à la livraison'}.`
      : `Les prestations de mise en place s'élèvent à ${euro(unique)} (${tvaTxt}), facturées à la livraison.`);
  }
  if (mensuel > 0) paiement.push(`Les services mensuels s'élèvent à ${euro(mensuel)} par mois (${tvaTxt}), facturés au début de chaque mois à compter du mois de la mise en service (du mois suivant si la mise en service a lieu après le 1er du mois), sans durée minimale d'engagement.`);
  const ids = idsPrestataires(devis.lignes || []);
  const co = ids.length > 1;
  const noms = Object.fromEntries(ids.map((id) => [id, (() => { const p = prestataire(g, id); return `${p.nom || (id === COTRAITANT ? 'le co-traitant' : 'le prestataire principal')}${p.mention ? ` (${p.mention})` : ''}`; })()]));
  const referent = co ? (g.interlocuteur === COTRAITANT ? COTRAITANT : PRINCIPAL) : ids[0] || PRINCIPAL;
  if (co) {
    const rep = repartition(devis.lignes || []);
    paiement.push(`Répartition entre les Prestataires : ${ids.map((id) => `${noms[id]} : ${[rep[id].unique > 0 ? euro(rep[id].unique) : null, rep[id].mensuel > 0 ? `${euro(rep[id].mensuel)} par mois` : null].filter(Boolean).join(' et ') || '0,00 €'}`).join(' ; ')}. Chaque Prestataire émet ses propres factures (acompte, solde, services mensuels) pour sa part, payables sur son propre compte.`);
  }
  paiement.push(`Les factures sont payables par virement ${delaiTexte(g.delaiPaiement)}. Tout retard de paiement entraîne des pénalités égales à trois fois le taux d'intérêt légal et une indemnité forfaitaire de 40 € pour frais de recouvrement (article L441-10 du Code de commerce).`);
  const LeP = co ? 'Chaque Prestataire' : 'Le Prestataire';
  const leP = co ? 'chaque Prestataire' : 'le Prestataire';
  const r = prestataire(g, referent);
  const adresseRetractation = [`${r.nom || nomMarque(g)}${r.nom ? ' EI' : ''}`, r.adresse, r.email || g.emetteur.email].filter(Boolean).join(', ');
  return [
    { titre: 'Objet', paras: [`Le présent contrat a pour objet : ${devis.objet ? minuscule(devis.objet) : 'les prestations décrites dans le devis'}, telles que détaillées dans le devis ${devis.numero || 'joint'}, qui fait partie intégrante du contrat.`] },
    ...(co ? [{ titre: 'Co-traitance', paras: [
      `${ids.map((id) => noms[id]).join(' et ')}, entrepreneurs individuels indépendants, interviennent en co-traitance sous leur marque commune « ${nomMarque(g)} », qui n'est pas une société. Chacun réalise, facture et encaisse directement la part des prestations qui lui est attribuée à l'article suivant, et n'est responsable que de sa propre part : les Prestataires ne sont pas solidaires entre eux.`,
      `${noms[referent]} est l'interlocuteur unique du Client et coordonne le projet pour le compte des deux Prestataires.`,
    ] }] : []),
    { titre: 'Prestations', puces: (devis.lignes || []).map((l) => `${l.quantite > 1 ? `${l.quantite} × ` : ''}${l.libelle}${l.mode === 'mensuel' ? ' (service mensuel)' : ''}${co ? (idPrestataire(l) === PARTAGE ? ` · réalisé conjointement (${noms[PRINCIPAL]} : ${partPrincipal(l)} %, ${noms[COTRAITANT]} : ${100 - partPrincipal(l)} %)` : ` · réalisé par ${noms[idPrestataire(l)]}`) : ''}`) },
    { titre: 'Délais et livraison', paras: [`${devis.delai ? `Délai de réalisation prévu : ${devis.delai}. ` : ''}Les délais courent à compter de la réception de l'acompte et des éléments nécessaires (textes, photos, logo, accès). ${LeP} présente son travail au Client pour validation ; le Client dispose de 7 jours pour formuler ses demandes de corrections, comprises dans la limite de deux séries. Sans retour dans ce délai, la livraison est réputée acceptée.`] },
    { titre: 'Obligations du Client', paras: ['Le Client fournit en temps utile les contenus, informations et accès nécessaires, dont il garantit détenir les droits. Il désigne un interlocuteur et valide les étapes dans des délais raisonnables.'] },
    { titre: 'Prix et paiement', paras: paiement },
    // Texte à faire relire par un juriste (l'écran du devis le rappelle).
    ...(devis.retractation ? [{ titre: 'Droit de rétractation', paras: [`Le présent contrat est conclu hors établissement. Si le Client emploie cinq salariés au plus et si l'objet du contrat n'entre pas dans le champ de son activité principale (article L. 221-3 du code de la consommation), il peut se rétracter sans motif dans les quatorze jours suivant la signature, au moyen du formulaire joint ou de toute déclaration dénuée d'ambiguïté adressée à ${adresseRetractation}. Aucun paiement n'est reçu pendant les sept jours suivant la signature. Si le Client a expressément demandé que les prestations commencent avant la fin du délai, il paie en cas de rétractation un montant proportionnel au service déjà fourni.`] }] : []),
    { titre: 'Propriété et droits', paras: [`Après paiement complet des prestations de mise en place, le Client devient propriétaire des contenus et du site réalisés pour lui. Les outils, logiciels et services tiers (hébergement, CRM, plateformes d'automatisation) restent soumis à leurs propres conditions d'utilisation et abonnements. ${co ? 'Les Prestataires peuvent' : 'Le Prestataire peut'} mentionner la réalisation dans ${co ? 'leurs' : 'ses'} références, sauf refus écrit du Client.`] },
    ...(mensuel > 0 ? [{ titre: 'Services mensuels et résiliation', paras: [`Les services mensuels (hébergement, maintenance, suivi, support) sont assurés tant que l'abonnement est actif. Chaque partie peut y mettre fin à tout moment par écrit, ${Number(g.preavisMois) > 0 ? `avec un préavis de ${g.preavisMois} mois` : 'sans préavis'}. À la résiliation, ${leP} remet au Client les éléments lui permettant de reprendre la gestion de ses outils.`] }] : []),
    { titre: 'Données personnelles', paras: [`Lorsque ${leP} traite des données personnelles pour le compte du Client (contacts, formulaires, CRM), il agit en tant que sous-traitant au sens du RGPD : il ne les utilise que pour exécuter le contrat, en assure la sécurité et la confidentialité, et les restitue ou les supprime à la fin du contrat.`] },
    { titre: 'Responsabilité', paras: [`${LeP} est tenu d'une obligation de moyens. Sa responsabilité est limitée aux dommages directs ${co ? 'causés par sa propre part et plafonnée au montant que le Client lui a payé' : 'et plafonnée au montant payé par le Client'} au titre du contrat. Il ne peut être tenu responsable des interruptions ou défaillances des services tiers.`] },
    { titre: 'Litiges', paras: [`Le contrat est soumis au droit français. Les parties recherchent d'abord une solution amiable. À défaut, le litige est porté devant les tribunaux compétents${g.ville ? ` de ${g.ville}` : ''}.`] },
    // Formulaire type de l'annexe à l'article R221-1 du code de la consommation : texte officiel, à ne pas reformuler.
    ...(devis.retractation ? [{ titre: 'Formulaire de rétractation', annexe: true, paras: [
      '(Veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat.)',
      `A l'attention de ${adresseRetractation} :`,
      `Je/nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la vente du bien (*)/pour la prestation de services (*) ci-dessous : ${devis.numero ? `devis et contrat ${devis.numero}` : ''}`,
      'Commandé le (*)/reçu le (*) :', 'Nom du (des) consommateur(s) :', 'Adresse du (des) consommateur(s) :',
      'Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :', 'Date :', '(*) Rayez la mention inutile.',
    ] }] : []),
  ];
}

// ---------- Factures ----------
// Une facture est toujours émise par une seule micro-entreprise (`prestataire`).
export async function createFacture({ client_id, devis_id = null, kind = 'libre', lignes, libelle, periode = null, prestataire: pid = PRINCIPAL, prestation = null }) {
  const client = await getClient(client_id);
  const t = totaux(lignes || [{ libelle: libelle || 'Prestation', quantite: 1, prix: 0, mode: 'unique' }]);
  const montant = round2(t.unique + t.mensuel);
  return db.store().docInsert({ type: 'facture', statut: 'brouillon', client_id: client.id, devis_id, kind, lignes: t.lignes, montant, periode, date_doc: today(), prestataire: pid === COTRAITANT ? COTRAITANT : PRINCIPAL, ...(prestation ? { prestation } : {}) });
}
// Facture sans devis, au nom de l'un ou de l'autre (l'associé seulement s'il est actif).
export async function factureLibre({ client_id, lignes, prestataire: pid = PRINCIPAL, prestation_le = '' }) {
  verifierLignes(lignes);
  const g = await gestionSettings();
  if (prestation_le && !dateValide(prestation_le)) throw fail(400, "La date de la prestation n'est pas valable");
  return createFacture({ client_id, lignes, kind: 'libre', prestataire: pid === COTRAITANT && g.cotraitant.actif ? COTRAITANT : PRINCIPAL, prestation: prestation_le ? { achevee_le: prestation_le } : null });
}
// Facture encore en brouillon : date de la prestation (mention obligatoire quand elle diffère de la date de facture) et,
// pour une facture sans devis, son contenu. Les autres suivent le devis signé : leurs montants ne se changent pas.
export async function completerFacture(id, { prestation_le, client_id, lignes, prestataire: pid }) {
  if (prestation_le && !dateValide(prestation_le)) throw fail(400, "La date de la prestation n'est pas valable");
  const contenu = !!(client_id || lignes || pid);
  if (lignes) verifierLignes(lignes);
  const avant = await getDocument(id);
  const g = await gestionSettings();
  return sousVerrou(dossier(avant), async () => {
    const f = await getDocument(id);
    if (f.type !== 'facture' || f.statut !== 'brouillon') throw fail(409, 'Une facture émise ne se modifie plus : annule-la par un avoir');
    if (contenu && (f.kind !== 'libre' || f.devis_id)) throw fail(400, 'Cette facture suit le devis signé : son contenu ne se modifie pas');
    const t = lignes ? totaux(lignes) : null;
    if (t && !t.lignes.length) throw fail(400, 'Ajoute au moins une ligne');
    return db.store().docUpdate(id, {
      ...(prestation_le ? { prestation: { ...f.prestation, achevee_le: prestation_le } } : {}),
      ...(client_id ? { client_id: (await getClient(client_id)).id } : {}),
      ...(t ? { lignes: t.lignes, montant: round2(t.unique + t.mensuel) } : {}),
      ...(pid ? { prestataire: pid === COTRAITANT && g.cotraitant.actif ? COTRAITANT : PRINCIPAL } : {}),
    });
  });
}

// Ce que chacun demande en acompte : sa part des prestations de mise en place, arrondie au centime.
export function acomptesPrevus(devis) {
  const pct = Number(devis.acompte_pct) || 0;
  if (pct <= 0 || !(devis.total_unique > 0)) return [];
  return Object.entries(repartition(devis.lignes || [])).filter(([, r]) => r.unique > 0).map(([pid, r]) => [pid, round2((r.unique * pct) / 100)]);
}
// Acompte annoncé au client : la somme exacte des factures d'acompte.
export const totalAcomptes = (devis) => round2(acomptesPrevus(devis).reduce((t, [, m]) => t + m, 0));

// Acompte : une facture par prestataire, sur sa part des prestations de mise en place.
export async function facturesAcompte(devis, dejaFaits = []) {
  const prevus = acomptesPrevus(devis);
  const out = [];
  for (const [pid, montant] of prevus) {
    if (dejaFaits.includes(pid)) continue;
    out.push(await createFacture({ client_id: devis.client_id, devis_id: devis.id, kind: 'acompte', prestataire: pid, lignes: [{ libelle: `Acompte de ${Number(devis.acompte_pct)} % sur ${prevus.length > 1 ? 'ma part du' : 'le'} devis ${devis.numero} (${devis.objet})`, quantite: 1, prix: montant, mode: 'unique' }] }));
  }
  return out;
}

// Solde : pour chaque prestataire, sa part des prestations uniques moins ses factures d'acompte émises (citées une par une).
// Refusé tant qu'un acompte est encore en brouillon : il serait déduit sans jamais avoir été facturé.
// Renvoie la première facture créée, avec la liste complète dans `factures`.
export async function factureSolde(devisId, { acheveeLe = null } = {}) {
  return sousVerrou(`dossier:${devisId}`, async () => {
    const devis = await getDocument(devisId);
    if (devis.statut !== 'signe') throw fail(400, 'Le devis doit être signé');
    const factures = (await listDocuments({ type: 'facture', devis_id: devis.id })).filter((f) => f.statut !== 'annulee');
    if (factures.some((f) => f.kind === 'solde')) throw fail(409, 'La facture de solde existe déjà');
    const acomptes = factures.filter((f) => f.kind === 'acompte');
    if (acomptes.some((f) => f.statut === 'brouillon')) throw fail(409, "La facture d'acompte est encore en brouillon : émets-la d'abord (ou supprime-la si tu ne demandes pas d'acompte), puis prépare le solde.", 'acompte_brouillon');
    const jour = dateValide(acheveeLe) ? acheveeLe : devis.solde_attendu?.achevee_le || today();
    const creees = [];
    for (const pid of idsPrestataires(devis.lignes || [])) {
      const lignes = lignesPour((devis.lignes || []).filter((l) => l.mode !== 'mensuel'), pid);
      if (!lignes.length) continue;
      for (const f of acomptes.filter((x) => (x.prestataire || PRINCIPAL) === pid)) lignes.push({ libelle: `Acompte déjà facturé (facture ${f.numero} du ${jourCourt(f.date_doc)})`, quantite: 1, prix: -f.montant, mode: 'unique' });
      creees.push(await createFacture({ client_id: devis.client_id, devis_id: devis.id, kind: 'solde', lignes, prestataire: pid, prestation: { achevee_le: jour } }));
    }
    if (!creees.length) throw fail(400, "Ce devis n'a pas de prestation de mise en place à solder");
    if (devis.solde_attendu) await db.store().docUpdate(devis.id, { solde_attendu: null });
    return { ...creees[0], factures: creees };
  });
}
// Projet livré alors qu'un acompte n'est pas encore émis : le solde se prépare tout seul dès qu'il l'est.
export const attendreSolde = (devisId, acheveeLe = today()) => sousVerrou(`dossier:${devisId}`, () => db.store().docUpdate(devisId, { solde_attendu: { achevee_le: acheveeLe, depuis: now() } }));
export async function preparerSoldeAttendu(devisId) {
  if (!devisId) return null;
  const d = await db.store().docGet(devisId);
  if (!d?.solde_attendu || d.statut !== 'signe') return null;
  try {
    const r = await factureSolde(devisId);
    await db.activity('facteur', `Facture de solde du devis ${d.numero} préparée (${euro(r.factures.reduce((t, f) => t + f.montant, 0))})`);
    return r;
  } catch (err) {
    if (err.code === 'acompte_brouillon') return null; // un autre acompte (celui de l'associé) est encore à émettre
    if (err.status === 409) await majDoc(d, { solde_attendu: null });
    else await db.log(`Solde du devis ${d.numero} : ${err.message}`, 'error');
    return null;
  }
}

// Contrôle avant émission : ce qui empêche d'émettre, et ce qu'il vaut mieux compléter.
export async function controleFacture(f, { g = null, client = null, devis = undefined } = {}) {
  g ||= await gestionSettings();
  client ||= await getClient(f.client_id);
  if (devis === undefined) devis = f.devis_id ? await db.store().docGet(f.devis_id) : null;
  const pid = f.prestataire || PRINCIPAL;
  const bloquants = []; const conseils = [];
  const manque = manquesFacture(g, pid);
  if (manque.length) bloquants.push(`Impossible d'émettre une facture sans ${manque.join(', ')}. Complète-les dans Gestion → Réglages.`);
  if (!(f.montant > 0) && !(f.kind === 'solde' && f.montant === 0)) bloquants.push('Le montant de la facture doit être positif');
  if (!client.adresse) bloquants.push("L'adresse du client est obligatoire sur une facture : complète la fiche client.");
  if (!client.siren && !client.particulier) {
    if (today() >= SIREN_CLIENT_DES) bloquants.push("Le SIREN du client est obligatoire sur une facture : complète la fiche client (ou coche « C'est un particulier »).");
    else conseils.push(`Le SIREN du client manque : il sera obligatoire le ${jourCourt(SIREN_CLIENT_DES)}, autant l'ajouter maintenant sur sa fiche.`);
  }
  if (devis?.retractation && devis.signe_client?.signe_le) {
    const le = paiementPossibleLe(devis.signe_client.signe_le);
    if (today() < le) bloquants.push(`Devis signé après un rendez-vous sur place : aucun paiement ne peut être demandé pendant 7 jours. Tu pourras émettre cette facture à partir du ${jourCourt(le)}.`);
  }
  if (!client.email) conseils.push("Le client n'a pas d'adresse e-mail : la facture ne partira pas toute seule, il faudra lui envoyer le lien.");
  if (!prestataire(g, pid).banque?.iban) conseils.push(`Pas d'IBAN ${pid === COTRAITANT ? `pour ${prestataire(g, pid).nom || 'ton associé'}` : 'dans tes réglages'} : le client ne saura pas où payer.`);
  if (f.kind === 'libre' && !f.prestation?.achevee_le) conseils.push("Date de la prestation non indiquée : ajoute-la si elle est différente d'aujourd'hui.");
  return { bloquants, conseils };
}

// Émission : numéro définitif (suite continue), échéance, lien de consultation. Client, émetteur et mentions figés.
async function emettre(id, { baseUrl, email }) {
  const avant = await getDocument(id);
  if (avant.type !== 'facture') throw fail(400, "Ce n'est pas une facture");
  return sousVerrou(dossier(avant), async () => {
    const f = await getDocument(id);
    if (f.statut !== 'brouillon') throw fail(409, f.statut === 'annulee' ? 'Ce brouillon a été supprimé' : 'Cette facture est déjà émise');
    const g = await gestionSettings();
    const client = await getClient(f.client_id);
    const devis = f.devis_id ? await db.store().docGet(f.devis_id) : null;
    const { bloquants } = await controleFacture(f, { g, client, devis });
    if (bloquants.length) throw fail(400, bloquants.join(' '));
    const pid = f.prestataire || PRINCIPAL;
    // Délai de paiement : celui du contrat signé, même si les réglages ont changé depuis.
    const delai = devis?.statut === 'signe' ? devis.emetteur?.delaiPaiement ?? g.delaiPaiement : g.delaiPaiement;
    const jour = today();
    // Acompte de 100 % : la facture définitive est à 0 €, donc déjà réglée.
    const regle = f.montant === 0;
    const emise = await avecNumero(serie('facture', { prestataire: pid, g }), (numero) => db.store().docUpdate(id, {
      numero, statut: regle ? 'payee' : 'emise', ...(regle ? { paye_le: jour } : {}), date_doc: jour, echeance: addDays(jour, delai), token: newToken(), emise_at: now(),
      emetteur: { ...emetteurPublic(g, pid), delaiPaiement: delai }, client_fige: figerClient(client), nature: NATURE_OPERATION, blocage: null,
      envoi: { statut: email ? 'a_envoyer' : 'manuel', le: now() },
      ...(f.kind === 'solde' && !f.prestation?.achevee_le ? { prestation: { ...f.prestation, achevee_le: jour } } : {}),
    }));
    return { f: emise, client, g };
  });
}

function mailFacture(f, client, g, baseUrl, { renvoi = false } = {}) {
  const lien = lienPublic(f, baseUrl);
  const signature = signatureMail(g, f.prestataire || PRINCIPAL);
  const banque = f.emetteur?.banque || prestataire(g, f.prestataire || PRINCIPAL).banque;
  const base = { to: client.email, senderName: nomMarque(g) };
  if (f.kind === 'avoir') {
    return { ...base, subject: `Avoir ${f.numero} · ${nomMarque(g)}`, text: `Bonjour,\n\nVoici l'avoir ${f.numero} de ${euro(-f.montant)}, qui annule la facture ${f.annule?.numero} du ${jourCourt(f.annule?.date)} :\n${lien}\n\n${f.a_rembourser ? 'Le remboursement vous parviendra par virement.' : "Vous n'avez rien à payer pour cette facture."}\n\nBien cordialement,\n${signature}` };
  }
  const debut = renvoi ? 'Voici à nouveau votre facture' : 'Veuillez trouver votre facture';
  const corps = f.montant > 0 && f.statut !== 'payee'
    ? `${debut} ${f.numero} d'un montant de ${euro(f.montant)}, ${f.echeance > f.date_doc ? `à régler avant le ${jourCourt(f.echeance)}` : 'à régler dès réception'} :\n${lien}\n\n${texteVirement(banque) ? `${texteVirement(banque)}\n\n` : ''}Merci pour votre confiance.`
    : `${debut} ${f.numero} : elle est déjà réglée, vous n'avez rien à payer.\n${lien}\n\nMerci pour votre confiance.`;
  return { ...base, subject: `Facture ${f.numero} · ${nomMarque(g)}`, text: `Bonjour,\n\n${corps}\n\n${signature}` };
}

// Émet, puis envoie. Si l'e-mail ne part pas, la facture reste émise et l'erreur est notée : on la renvoie d'un clic.
export async function emitFacture(id, { baseUrl, email = true } = {}) {
  const { f, client, g } = await emettre(id, { baseUrl, email });
  const lien = lienPublic(f, baseUrl);
  const envoi = email ? await envoyerMail(f, mailFacture(f, client, g, baseUrl)) : { envoye: false, erreur_envoi: null };
  await db.activity('facteur', `Facture ${f.numero} (${euro(f.montant)}) ${envoi.envoye ? `envoyée à ${client.nom} 🧾` : envoi.erreur_envoi ? `émise pour ${client.nom}, mais l'e-mail n'est pas parti : ${envoi.erreur_envoi.slice(0, 100)}` : `émise pour ${client.nom}`}`, envoi.erreur_envoi ? 'error' : 'info');
  if (f.kind === 'acompte') await preparerSoldeAttendu(f.devis_id).catch(() => {});
  return { ...f, lien, envoye: envoi.envoye, erreur_envoi: envoi.erreur_envoi, ...(envoi.envoi ? { envoi: envoi.envoi } : {}) };
}

// Renvoie l'e-mail d'une facture ou d'un avoir déjà émis (même numéro, même lien).
export async function renvoyerFacture(id, { baseUrl } = {}) {
  const f = await getDocument(id);
  if (f.type !== 'facture' || !['emise', 'payee'].includes(f.statut)) throw fail(400, f.statut === 'brouillon' ? "Cette facture n'est pas encore émise" : 'Cette facture est annulée');
  const client = await getClient(f.client_id);
  if (!client.email) throw fail(400, "Le client n'a pas d'adresse e-mail");
  if (!smtpConfigured()) throw fail(400, "La boîte d'envoi n'est pas configurée");
  const r = await envoyerMail(f, mailFacture(f, client, await gestionSettings(), baseUrl, { renvoi: f.envoi?.statut === 'envoye' }));
  if (r.erreur_envoi) throw fail(502, `L'e-mail n'est pas parti : ${r.erreur_envoi}`);
  await db.activity('facteur', `${f.kind === 'avoir' ? 'Avoir' : 'Facture'} ${f.numero} renvoyé${f.kind === 'avoir' ? '' : 'e'} à ${client.nom}`);
  return { ok: true, a: client.email };
}

// E-mail en panne : vous l'avez envoyée par un autre moyen, on arrête de le signaler.
export const envoyeeAutrement = async (id) => majDoc(await getDocument(id), { envoi: { statut: 'manuel', le: now() } });

// Paiement reçu (ou avoir remboursé) : date et moyen réels, ils servent au livre des recettes et à l'Urssaf.
export async function markPaid(id, info = {}) {
  const { date = null, mode = null } = typeof info === 'string' ? { date: info } : info || {};
  const jour = date || today();
  if (!dateValide(jour)) throw fail(400, "La date de paiement n'est pas valable");
  if (jour > today()) throw fail(400, 'La date de paiement ne peut pas être dans le futur');
  if (mode && !MODES_PAIEMENT[mode]) throw fail(400, 'Moyen de paiement inconnu');
  const avant = await getDocument(id);
  const f = await sousVerrou(dossier(avant), async () => {
    const x = await getDocument(id);
    if (x.type === 'facture' && x.statut === 'payee') throw fail(409, x.kind === 'avoir' ? 'Déjà noté comme remboursé' : 'Cette facture est déjà marquée payée');
    if (x.type !== 'facture' || x.statut !== 'emise') throw fail(400, 'Seule une facture émise peut être marquée payée');
    if (x.kind === 'avoir' && !x.a_rembourser) throw fail(400, "Rien à rembourser : la facture annulée n'avait pas été payée");
    return db.store().docUpdate(id, { statut: 'payee', paye_le: jour, mode_paiement: mode || null });
  });
  const client = await getClient(f.client_id).catch(() => null);
  await db.activity('standardiste', f.kind === 'avoir' ? `Avoir ${f.numero} remboursé (${euro(-f.montant)})${client ? ` à ${client.nom}` : ''}` : `Paiement reçu : ${f.numero} (${euro(f.montant)})${client ? ` de ${client.nom}` : ''} 💶`);
  return f;
}
// « Payée » cochée par erreur : la facture revient en attente de paiement.
export async function annulerPaiement(id) {
  const avant = await getDocument(id);
  const f = await sousVerrou(dossier(avant), async () => {
    const x = await getDocument(id);
    if (x.type !== 'facture' || x.statut !== 'payee' || !x.montant) throw fail(400, "Cette facture n'est pas marquée payée");
    return db.store().docUpdate(id, { statut: 'emise', paye_le: null, mode_paiement: null });
  });
  await db.activity('standardiste', `Paiement de ${f.numero} annulé : elle est de nouveau en attente`);
  return f;
}

// Avoir : annule en entier une facture émise par erreur (elle garde son numéro, la suite reste continue). Il a sa propre
// série, s'affiche et s'envoie comme une facture. Rangé en base avec les factures (`kind: 'avoir'`, montant négatif).
export async function creerAvoir(id, { motif = '', baseUrl, email = true } = {}) {
  const avant = await getDocument(id);
  const g = await gestionSettings();
  const { avoir, client } = await sousVerrou(dossier(avant), async () => {
    const f = await getDocument(id);
    if (f.type !== 'facture' || f.kind === 'avoir') throw fail(400, 'Un avoir annule une facture');
    if (f.statut === 'brouillon') throw fail(400, "Cette facture n'est pas émise : supprime simplement le brouillon");
    if (f.statut === 'annulee') throw fail(409, `Cette facture est déjà annulée${f.avoir?.numero ? ` par l'avoir ${f.avoir.numero}` : ''}`);
    const pid = f.prestataire || PRINCIPAL;
    const manque = manquesFacture(g, pid);
    if (manque.length) throw fail(400, `Impossible de faire un avoir sans ${manque.join(', ')}. Complète-les dans Gestion → Réglages.`);
    const lies = await listDocuments({ type: 'facture', ...(f.devis_id ? { devis_id: f.devis_id } : { client_id: f.client_id }) });
    if (f.kind === 'acompte') {
      const solde = lies.find((x) => x.kind === 'solde' && (x.prestataire || PRINCIPAL) === pid && x.statut !== 'annulee');
      if (solde) throw fail(409, `La facture de solde ${solde.numero || '(brouillon)'} déduit cet acompte : ${solde.numero ? 'annule-la' : 'supprime-la'} d'abord.`);
    }
    const cl = await getClient(f.client_id);
    // Reprise après une coupure : l'avoir a été écrit mais la facture n'était pas encore annulée.
    const existant = lies.find((x) => x.kind === 'avoir' && x.annule?.id === f.id);
    const a = existant || await avecNumero(serie('avoir', { prestataire: pid, g }), (numero) => db.store().docInsert({
      type: 'facture', kind: 'avoir', statut: 'emise', numero, token: newToken(), client_id: f.client_id, devis_id: f.devis_id || null, prestataire: pid,
      date_doc: today(), emise_at: now(), montant: 0 - f.montant, lignes: (f.lignes || []).map((l) => ({ ...l, prix: 0 - l.prix, total: 0 - (l.total ?? round2(l.quantite * l.prix)) })),
      periode: f.periode || null, ...(f.prestation ? { prestation: f.prestation } : {}), annule: { id: f.id, numero: f.numero, date: f.date_doc }, motif: String(motif || '').trim().slice(0, 300),
      a_rembourser: f.statut === 'payee' && f.montant > 0, emetteur: emetteurPublic(g, pid), client_fige: f.client_fige || figerClient(cl), nature: NATURE_OPERATION, envoi: { statut: email ? 'a_envoyer' : 'manuel', le: now() },
    }));
    await db.store().docUpdate(f.id, { statut: 'annulee', avoir: { id: a.id, numero: a.numero, date: a.date_doc } });
    return { avoir: a, client: cl };
  });
  const envoi = email ? await envoyerMail(avoir, mailFacture(avoir, client, g, baseUrl)) : { envoye: false, erreur_envoi: null };
  await db.activity('facteur', `Avoir ${avoir.numero} : la facture ${avoir.annule.numero} de ${client.nom} est annulée${avoir.a_rembourser ? `, ${euro(-avoir.montant)} à rembourser` : ''}`);
  return { ...avoir, lien: lienPublic(avoir, baseUrl), envoye: envoi.envoye, erreur_envoi: envoi.erreur_envoi };
}
// Après un avoir : un nouveau brouillon identique, à corriger puis à émettre.
export async function refaireFacture(id) {
  const f = await getDocument(id);
  if (f.type !== 'facture' || f.kind === 'avoir' || f.statut !== 'annulee' || !f.numero) throw fail(400, 'Seule une facture annulée par un avoir se refait');
  if (f.kind === 'solde' && f.devis_id) return factureSolde(f.devis_id, { acheveeLe: f.prestation?.achevee_le });
  return sousVerrou(dossier(f), async () => {
    const pareille = (await listDocuments({ type: 'facture', client_id: f.client_id })).find((x) => x.refait === f.id && x.statut !== 'annulee');
    if (pareille) throw fail(409, `Déjà refaite : ${pareille.numero || 'le brouillon est dans Factures'}`);
    const n = await createFacture({ client_id: f.client_id, devis_id: f.devis_id || null, kind: f.kind, lignes: f.lignes, periode: f.periode || null, prestataire: f.prestataire, prestation: f.prestation || null });
    return db.store().docUpdate(n.id, { refait: f.id });
  });
}

// Une facture émise ne se supprime pas (numérotation continue) : elle s'annule par un avoir. Un brouillon, si.
export async function deleteBrouillon(id) {
  const avant = await getDocument(id);
  const d = await sousVerrou(dossier(avant), async () => {
    const x = await getDocument(id);
    if (x.statut !== 'brouillon') throw fail(400, 'Seul un brouillon peut être supprimé (une facture émise se corrige par un avoir).');
    // Une facture d'abonnement supprimée garde la trace du mois : elle n'est pas refaite le lendemain.
    return db.store().docUpdate(id, { statut: 'annulee' });
  });
  if (d.kind === 'acompte') await preparerSoldeAttendu(d.devis_id).catch(() => {});
  return { ok: true, mois_ignore: d.kind === 'mensuelle' ? d.periode : null };
}

// ---------- Signature en ligne (lien privé, sans compte) ----------
// Ce que le client voit d'un document : liste fermée (ni adresse IP, ni notes internes, ni suivi des envois).
const PUBLICS = ['type', 'kind', 'numero', 'statut', 'date_doc', 'echeance', 'expire_le', 'validite_jours', 'objet', 'lignes', 'total_unique', 'total_mensuel', 'acompte_pct', 'montant', 'delai',
  'devis_numero', 'periode', 'prestation', 'nature', 'articles', 'prestataire', 'paye_le', 'a_rembourser', 'motif', 'retractation', 'demarrage_anticipe'];
const signaturePublique = (s) => (s ? { nom: s.nom, signature: s.signature || null, signe_le: s.signe_le } : null);
export function vuePublique(d) {
  const o = Object.fromEntries(PUBLICS.filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
  if (d.type === 'devis') o.notes = notesClient(d);
  if (d.signe_client) o.signe_client = signaturePublique(d.signe_client);
  if ('signe_prestataire' in d) o.signe_prestataire = signaturePublique(d.signe_prestataire);
  if (d.signe_prestataires) o.signe_prestataires = d.signe_prestataires.map((s) => ({ id: s.id, ...signaturePublique(s) }));
  if (d.avoir) o.avoir = { numero: d.avoir.numero, date: d.avoir.date };
  if (d.annule) o.annule = { numero: d.annule.numero, date: d.annule.date };
  return o;
}
// Ce que le client lit avant de signer : figé à l'envoi. Les devis envoyés avant ce gel se calculent encore à la lecture.
const articlesDe = (d, g) => (d.articles?.length ? d.articles : articlesContrat(d, g));
// Empreinte de la page lue : si les conditions changent entre la lecture et la signature, on demande de relire.
const empreinte = (d, client, g) => crypto.createHash('sha256').update(JSON.stringify([articlesDe(d, g), d.lignes, d.total_unique, d.total_mensuel, d.acompte_pct, figerClient(clientDuDocument(d, client)), d.objet, d.delai])).digest('base64url').slice(0, 24);

export async function publicDocument(token) {
  const d = await db.store().docByToken(token);
  if (!d || estSupprime(d)) throw fail(404, 'Document introuvable ou lien expiré');
  const g = await gestionSettings();
  const fiche = await getClient(d.client_id);
  const client = clientDuDocument(d, fiche);
  const base = { document: vuePublique(d), client: { nom: client.nom, adresse: client.adresse, siren: client.siren, contact: client.contact, particulier: !!client.particulier }, ...infosDocument(d, g) };
  if (d.type === 'devis') {
    return {
      ...base, articles: articlesDe(d, g), acompte_montant: totalAcomptes(d), version: empreinte(d, fiche, g),
      signaturePrestataire: idsPrestataires(d.lignes || []).every((id) => !!prestataire(g, id).signature), expire: estExpire(d),
    };
  }
  return base;
}

export async function signDevis(token, { nom, signature, accepte, version = null, demarrage_anticipe = false, ip = null, userAgent = null }) {
  const trouve = await db.store().docByToken(token);
  if (!trouve || trouve.type !== 'devis') throw fail(404, 'Devis introuvable');
  const d = await sousVerrou(`dossier:${trouve.id}`, async () => {
    const x = await getDocument(trouve.id);
    if (x.statut === 'signe') throw fail(409, 'Ce devis est déjà signé, merci !');
    if (x.statut !== 'envoye') throw fail(400, "Ce devis n'est plus disponible à la signature");
    if (estExpire(x)) throw fail(400, 'Ce devis a expiré : demandez-en une nouvelle version.');
    if (!accepte) throw fail(400, 'Cochez « Bon pour accord » pour accepter le devis et le contrat');
    if (!String(nom || '').trim()) throw fail(400, 'Indiquez votre nom et prénom');
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]{200,}$/.test(signature || '') || signature.length > 400_000) throw fail(400, 'Signez dans le cadre prévu');
    const g = await gestionSettings();
    const client = await getClient(x.client_id);
    if (version && version !== empreinte(x, client, g)) throw fail(409, 'Le devis ou le contrat vient d\'être mis à jour : rechargez la page pour lire la dernière version avant de signer.', 'relire');
    // Tout ce qui a été lu est écrit avec la signature : le contrat se fait ensuite à partir de là.
    return db.store().docUpdate(x.id, {
      statut: 'signe', signature_a_finir: true, articles: articlesDe(x, g), client_fige: x.client_fige || figerClient(client), emetteur: x.emetteur || emetteurPublic(g, PRINCIPAL, x.lignes),
      ...(x.retractation ? { demarrage_anticipe: !!demarrage_anticipe } : {}),
      signe_client: { nom: String(nom).trim().slice(0, 120), signature, signe_le: now(), ip, user_agent: (userAgent || '').slice(0, 200) },
    });
  });
  // La signature est acquise. Si la suite échoue (coupure), Inès la termine à sa prochaine ronde.
  const contrat = await finirSignature(d.id).catch(async (err) => { await db.log(`Devis ${d.numero} signé, suite à terminer : ${err.message}`, 'error').catch(() => {}); return null; });
  return { ok: true, contrat: contrat?.numero || null, lien: contrat ? `/doc/${contrat.token}` : null };
}

// Suite d'une signature : contrat, factures d'acompte, abonnement à démarrer, fiche prospect, e-mail au client.
// Peut être relancée sans risque : elle ne fait que ce qui manque.
export async function finirSignature(devisId) {
  const g = await gestionSettings();
  const { d, contrat, acomptes, nouveau } = await sousVerrou(`dossier:${devisId}`, async () => {
    const x = await getDocument(devisId);
    if (x.type !== 'devis' || x.statut !== 'signe') throw fail(400, "Ce devis n'est pas signé");
    const lies = await listDocuments({ devis_id: x.id });
    const ancien = lies.find((y) => y.type === 'contrat');
    const ids = idsPrestataires(x.lignes || []);
    const signataires = ids.map((id) => { const p = prestataire(g, id); return { id, nom: p.nom, signature: p.signature || null, signe_le: p.signature ? now() : null }; });
    // Contrat : figé tel qu'il a été lu et signé (articles, parties, signatures).
    const c = ancien || await avecNumero(serie('contrat'), async (numero) => db.store().docInsert({
      type: 'contrat', statut: 'signe', numero, client_id: x.client_id, devis_id: x.id, date_doc: jourParis(x.signe_client.signe_le),
      montant: x.total_unique, total_mensuel: x.total_mensuel, objet: x.objet, devis_numero: x.numero, lignes: x.lignes, acompte_pct: x.acompte_pct,
      articles: articlesDe(x, g), emetteur: x.emetteur || emetteurPublic(g, PRINCIPAL, x.lignes), client_fige: x.client_fige || figerClient(await getClient(x.client_id)), signe_client: x.signe_client,
      signe_prestataire: signataires[0]?.signature ? { nom: signataires[0].nom, signature: signataires[0].signature, signe_le: signataires[0].signe_le } : null,
      signe_prestataires: signataires, token: newToken(),
      ...(x.retractation ? { retractation: true, demarrage_anticipe: !!x.demarrage_anticipe } : {}),
    }));
    const factures = lies.filter((y) => y.type === 'facture');
    const crees = factures.some((f) => f.kind === 'solde') ? [] : await facturesAcompte(x, factures.filter((f) => f.kind === 'acompte').map((f) => f.prestataire || PRINCIPAL));
    if (x.total_mensuel > 0 && !x.abonnement) await db.store().docUpdate(x.id, { abonnement: { actif: false, debut: null, montant: x.total_mensuel } });
    return { d: x, contrat: c, acomptes: crees, nouveau: !ancien };
  });
  const client = await getClient(d.client_id);
  await avancerProspect(client, 'signe', `Devis ${d.numero} signé en ligne`);
  if (nouveau) {
    await db.activity('standardiste', `🎉 ${client.nom} a signé le devis ${d.numero} (${euro(d.total_unique)}${d.total_mensuel ? ` + ${euro(d.total_mensuel)}/mois` : ''}) !`);
    await db.log(`Devis ${d.numero} signé par ${d.signe_client.nom} (${client.nom}) ; contrat ${contrat.numero}${acomptes.length ? `, ${acomptes.length > 1 ? `${acomptes.length} factures d'acompte préparées (une par prestataire)` : "facture d'acompte préparée"}` : ''}`);
    if (smtpConfigured() && client.email) {
      const base = d.base_url || process.env.URL || '';
      const suite = !acomptes.length ? '' : d.retractation ? `${acomptes.length > 1 ? "Les factures d'acompte (une par prestataire) vous seront envoyées" : "La facture d'acompte vous sera envoyée"} dans une huitaine de jours. ` : acomptes.length > 1 ? "Vous recevrez très prochainement les factures d'acompte (une par prestataire). " : "Vous recevrez la facture d'acompte très prochainement. ";
      await sendEmail({
        to: client.email,
        subject: `Devis ${d.numero} signé, merci !`,
        text: `Bonjour,\n\nMerci pour votre confiance : le devis ${d.numero} et le contrat de prestation ${contrat.numero} sont bien signés.\n\n${base ? `Votre exemplaire du contrat, à conserver${d.retractation ? ' (avec le formulaire de rétractation)' : ''} : ${lienPublic(contrat, base)}\n\n` : ''}${suite}Nous revenons vers vous rapidement pour lancer le projet.\n\nBien cordialement,\n${signatureMail(g, signataireMail(d, g))}`,
        senderName: nomMarque(g),
      }).catch((err) => db.log(`Confirmation de signature de ${d.numero} non envoyée : ${err.message}`, 'error'));
    }
  }
  await majDoc(d, { signature_a_finir: false });
  return contrat;
}

// ---------- Rattrapage (chaque ronde d'Inès) ----------
// Termine ce qu'une coupure a laissé en plan : signature sans contrat ou sans acompte, solde attendu, avoir à moitié fait.
export async function rattraper() {
  const docs = await listDocuments({});
  const lies = (id) => docs.filter((x) => x.devis_id === id);
  const fait = [];
  const recent = (iso) => iso && Date.now() - new Date(iso) < 2 * 60_000; // signature en cours : on la laisse finir
  for (const d of docs.filter((x) => x.type === 'devis' && x.statut === 'signe' && x.signe_client && !recent(x.signe_client.signe_le))) {
    const l = lies(d.id);
    const sansContrat = !l.some((x) => x.type === 'contrat');
    const sansAcompte = !l.some((x) => x.type === 'facture' && ['acompte', 'solde'].includes(x.kind)) && acomptesPrevus(d).length > 0;
    if (d.signature_a_finir || sansContrat || sansAcompte) {
      try { const c = await finirSignature(d.id); fait.push(`signature du devis ${d.numero} terminée (contrat ${c.numero}${sansAcompte ? ", facture d'acompte préparée" : ''})`); } catch (err) { await db.log(`Devis ${d.numero} : suite de la signature impossible (${err.message})`, 'error'); }
    }
    if (d.solde_attendu && (await preparerSoldeAttendu(d.id))) fait.push(`facture de solde du devis ${d.numero} préparée`);
  }
  for (const a of docs.filter((x) => x.kind === 'avoir' && x.annule?.id)) {
    const f = docs.find((x) => x.id === a.annule.id);
    if (f && f.statut !== 'annulee') { await majDoc(f, { statut: 'annulee', avoir: { id: a.id, numero: a.numero, date: a.date_doc } }); fait.push(`facture ${f.numero} annulée par l'avoir ${a.numero}`); }
  }
  return fait;
}

// ---------- Abonnements ----------
// Premier mois facturé : celui de la mise en service si elle a lieu le 1er, sinon le mois suivant (même règle au contrat).
export const premierMois = (debut) => (debut.endsWith('-01') ? debut.slice(0, 7) : moisSuivant(debut.slice(0, 7)));
// Démarrage à la mise en service, ou arrêt : à la date choisie (par défaut, après le préavis prévu au contrat).
export async function setAbonnement(devisId, { actif, debut, fin }) {
  for (const x of [debut, fin]) if (x && !dateValide(x)) throw fail(400, "La date n'est pas valable");
  return sousVerrou(`dossier:${devisId}`, async () => {
    const d = await getDocument(devisId);
    if (d.statut !== 'signe' || !(d.total_mensuel > 0)) throw fail(400, "Ce devis n'a pas de service mensuel signé");
    const a = d.abonnement || {};
    if (actif) {
      if (debut && Math.abs(new Date(debut) - new Date(today())) > 366 * 86400_000) throw fail(400, 'Vérifie la date de mise en service : elle est à plus d\'un an d\'aujourd\'hui');
      // Reprise après un arrêt : on repart d'aujourd'hui, pas de l'ancienne date (les mois d'arrêt ne se facturent pas).
      return db.store().docUpdate(d.id, { abonnement: { actif: true, debut: debut || (a.actif ? a.debut : null) || today(), fin: null, montant: d.total_mensuel } });
    }
    const jour = fin || today();
    // Fin à venir : l'abonnement reste actif, la facturation s'arrête seule après le mois de cette date.
    return db.store().docUpdate(d.id, { abonnement: { ...a, actif: jour > today(), fin: jour, montant: d.total_mensuel } });
  });
}
// Mois à facturer jusqu'à `mois` compris, manqués compris (un an au plus, pour ne jamais facturer une date de début fausse).
export function moisDus(abonnement, mois) {
  const out = [];
  const dernier = abonnement.fin && abonnement.fin.slice(0, 7) < mois ? abonnement.fin.slice(0, 7) : mois;
  for (let m = premierMois(abonnement.debut); m <= dernier; m = moisSuivant(m)) out.push(m);
  return out.slice(-12);
}

// Factures d'abonnement (appelé chaque jour par l'autopilote). Une seule facture par mois et par personne, même si un
// brouillon a été supprimé. Le mois en cours part seul (selon le réglage) et se retente chaque jour s'il a été bloqué ;
// un mois manqué plus ancien est préparé en brouillon, et Inès demande avant de l'envoyer.
export async function facturationMensuelle({ baseUrl, now: quand = new Date() } = {}) {
  const g = await gestionSettings();
  const mois = jourParis(quand).slice(0, 7);
  const abonnes = (await listDocuments({ type: 'devis', statut: 'signe' })).filter((d) => d.abonnement?.actif && d.abonnement.debut && premierMois(d.abonnement.debut) <= mois);
  const out = [];
  for (const { id, numero } of abonnes) {
    try {
      const { crees, aEmettre } = await sousVerrou(`dossier:${id}`, async () => {
        const d = await getDocument(id);
        if (!d.abonnement?.actif) return { crees: [], aEmettre: [] };
        const deja = (await listDocuments({ type: 'facture', devis_id: d.id })).filter((f) => f.kind === 'mensuelle');
        const mensuelles = (d.lignes || []).filter((l) => l.mode === 'mensuel');
        const nouvelles = [];
        for (const m of moisDus(d.abonnement, mois)) {
          for (const pid of idsPrestataires(mensuelles)) {
            if (deja.some((f) => f.periode === m && (f.prestataire || PRINCIPAL) === pid)) continue;
            const lignes = lignesPour(mensuelles, pid).map((l) => ({ ...l, libelle: `${l.libelle}, ${nomMois(m)}` }));
            nouvelles.push(await createFacture({ client_id: d.client_id, devis_id: d.id, kind: 'mensuelle', lignes, periode: m, prestataire: pid, prestation: { du: `${m}-01`, au: finDeMois(m) } }));
          }
        }
        if (d.abonnement.fin && d.abonnement.fin.slice(0, 7) < mois) await db.store().docUpdate(d.id, { abonnement: { ...d.abonnement, actif: false } });
        return { crees: nouvelles, aEmettre: [...nouvelles, ...deja].filter((f) => f.periode === mois && f.statut === 'brouillon') };
      });
      const faites = new Map(crees.map((f) => [f.id, f]));
      if (g.facturationAuto) {
        for (const f of aEmettre) {
          try { faites.set(f.id, await emitFacture(f.id, { baseUrl })); } catch (err) {
            // Noté sur le brouillon : Inès le signale, et l'envoi se retente demain.
            if (f.blocage !== err.message) await majDoc(f, { blocage: err.message }).catch(() => {});
          }
        }
      }
      out.push(...faites.values());
    } catch (err) { await db.log(`Abonnement du devis ${numero} : ${err.message}`, 'error'); }
  }
  return out;
}

// Tableau de bord : encaissé, en attente, en retard, revenu mensuel récurrent.
export async function tableauDeBord() {
  const docs = await listDocuments({});
  const factures = docs.filter((d) => d.type === 'facture' && d.kind !== 'avoir' && d.statut !== 'annulee');
  const annee = today().slice(0, 4);
  const mois = today().slice(0, 7);
  const sum = (l) => round2(l.reduce((t, f) => t + (f.montant || 0), 0));
  const recettes = lignesRecettes(docs, { du: `${annee}-01-01`, au: `${annee}-12-31` });
  return {
    encaisseMois: totalRecettes(recettes.filter((l) => l.date.startsWith(mois))),
    encaisseAnnee: totalRecettes(recettes),
    // Ce que chaque micro-entreprise a encaissé cette année : c'est ce que chacun déclare à l'URSSAF.
    encaisseAnneeParPrestataire: Object.fromEntries([PRINCIPAL, COTRAITANT].map((pid) => [pid, totalRecettes(recettes.filter((l) => l.prestataire === pid))])),
    enAttente: sum(factures.filter((f) => f.statut === 'emise' && statutAffiche(f) !== 'en_retard')),
    enRetard: sum(factures.filter((f) => statutAffiche(f) === 'en_retard')),
    nbRetard: factures.filter((f) => statutAffiche(f) === 'en_retard').length,
    aRembourser: round2(-sum(docs.filter((d) => statutAffiche(d) === 'a_rembourser'))),
    mrr: round2(docs.filter((d) => d.type === 'devis' && d.abonnement?.actif).reduce((t, d) => t + (d.abonnement.montant || 0), 0)),
    devisEnAttente: docs.filter((d) => d.type === 'devis' && d.statut === 'envoye' && !estExpire(d)).length,
    brouillons: factures.filter((f) => f.statut === 'brouillon').length,
  };
}

// Relance d'un devis envoyé et pas encore signé (validée par vous, via Inès).
export async function relancerDevis(id, { baseUrl } = {}) {
  const d = await getDocument(id);
  if (d.type !== 'devis' || d.statut !== 'envoye') throw fail(400, "Ce devis n'est pas en attente de signature");
  if (estExpire(d)) throw fail(400, `Ce devis a expiré le ${jourCourt(d.expire_le)} : renvoie-le plutôt, sa date de validité sera repoussée.`);
  const client = await getClient(d.client_id);
  if (!client.email) throw fail(400, "Le client n'a pas d'adresse e-mail");
  if (!smtpConfigured()) throw fail(400, "La boîte d'envoi n'est pas configurée");
  const g = await gestionSettings();
  await sendEmail({
    to: client.email,
    subject: `Re: Votre devis ${d.numero}`,
    text: `${bonjour(client)}\n\nJe me permets de revenir vers vous au sujet du devis ${d.numero}. Avez-vous eu le temps de le regarder ? Je peux l'ajuster si besoin, ou en parler de vive voix quelques minutes.\n\nPour le consulter et le signer${d.expire_le ? ` (jusqu'au ${jourCourt(d.expire_le)})` : ''} : ${lienPublic(d, baseUrl)}\n\nBien cordialement,\n${signatureMail(g, signataireMail(d, g), { telephone: true })}`,
    senderName: nomMarque(g),
  });
  await sousVerrou(dossier(d), async () => { const x = await getDocument(id); return db.store().docUpdate(id, { relances: [...(x.relances || []), now()] }); });
  await db.activity('facteur', `Relance du devis ${d.numero} envoyée à ${client.nom}`);
  return { ok: true };
}

// ---------- Factures impayées ----------
// Prochain message à envoyer pour une facture en retard (rappel, relance ferme, puis mise en demeure), avec les
// pénalités calculées. `niveau: null` : la mise en demeure est déjà partie, la suite se passe hors du QG.
export async function proposerRelance(id, { baseUrl } = {}) {
  const f = await getDocument(id);
  if (statutAffiche(f) !== 'en_retard') throw fail(400, "Cette facture n'est pas en retard");
  const niveau = niveauSuivant(f);
  if (!niveau) return { niveau: null };
  const g = await gestionSettings();
  const client = clientDuDocument(f, await getClient(f.client_id));
  const pid = f.prestataire || PRINCIPAL;
  return { niveau, nom: NIVEAUX[niveau], a: client.email || null, ...texteRelance({ facture: f, niveau, lien: baseUrl ? lienPublic(f, baseUrl) : '', banque: f.emetteur?.banque || prestataire(g, pid).banque, signature: signatureMail(g, pid), particulier: !!client.particulier }) };
}
// Envoie la relance suivante. Sans texte fourni, seul le premier rappel est possible : au-delà, vous relisez.
export async function relancePaiement(id, { baseUrl, objet = null, texte = null } = {}) {
  const f = await getDocument(id);
  if (f.type !== 'facture' || f.kind === 'avoir' || f.statut !== 'emise') throw fail(400, "Cette facture n'est pas en attente de paiement");
  if (statutAffiche(f) !== 'en_retard') throw fail(400, `L'échéance du ${jourCourt(f.echeance)} n'est pas encore passée`);
  const client = await getClient(f.client_id);
  if (!client.email) throw fail(400, "Le client n'a pas d'adresse e-mail");
  if (!smtpConfigured()) throw fail(400, "La boîte d'envoi n'est pas configurée");
  const p = await proposerRelance(id, { baseUrl });
  const corps = String(texte ?? '').trim();
  if (!p.niveau) throw fail(400, 'La mise en demeure est déjà partie : la suite se passe hors du QG (conciliateur ou tribunal)');
  if (p.niveau > 1 && !corps) throw fail(400, `Relis d'abord le texte de la ${p.nom}`);
  const g = await gestionSettings();
  // Noté avant l'envoi : un double clic n'envoie pas deux messages (le second serait un cran plus ferme).
  const le = now();
  await sousVerrou(dossier(f), async () => {
    const x = await getDocument(id);
    if ((x.rappels || []).length !== (f.rappels || []).length) throw fail(409, 'Un message vient déjà de partir pour cette facture : recharge la page');
    if (x.statut !== 'emise') throw fail(409, "Cette facture n'est plus en attente de paiement");
    return db.store().docUpdate(id, { rappels: [...(x.rappels || []), le] });
  });
  try {
    await sendEmail({ to: client.email, subject: String(objet || '').trim() || p.objet, text: corps || p.texte, senderName: nomMarque(g) });
  } catch (err) {
    await sousVerrou(dossier(f), async () => { const x = await getDocument(id); return db.store().docUpdate(id, { rappels: (x.rappels || []).filter((r) => r !== le) }); });
    throw err;
  }
  await db.activity('facteur', `${p.niveau === 1 ? 'Rappel de paiement envoyé' : p.niveau === 2 ? 'Relance ferme envoyée' : 'Mise en demeure envoyée'} pour la facture ${f.numero}`);
  return { ok: true, niveau: p.niveau, nom: p.nom };
}
