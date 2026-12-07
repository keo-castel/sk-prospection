// Gestion : clients, devis, contrats, factures et abonnements (micro-entreprise, franchise de TVA).
// Parcours : prospect → client (un clic) → devis → lien de signature (devis + contrat) → facture d'acompte
// → facture de solde à la livraison → factures d'abonnement chaque mois.
import crypto from 'node:crypto';
import * as db from './db.js';
import { sendEmail, smtpConfigured } from './mailer.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const today = () => new Date().toISOString().slice(0, 10);
const now = () => new Date().toISOString();
const addDays = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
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
  facturationAuto: true, // factures d'abonnement émises seules le 1er du mois (si le SIRET est renseigné)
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
    catalogue: v.catalogue || DEFAULT_GESTION.catalogue,
  };
}
export async function updateGestion(patch) {
  const cur = await gestionSettings();
  const next = { ...cur, ...patch, emetteur: { ...cur.emetteur, ...patch.emetteur }, banque: { ...cur.banque, ...patch.banque } };
  next.acompte = Math.max(0, Math.min(100, +next.acompte || 0));
  next.delaiPaiement = Math.max(0, Math.min(60, +next.delaiPaiement || 30));
  await db.setState('gestion', next);
  return next;
}

// Ce qui manque pour émettre une facture valable.
export function manquesFacture(g) {
  const m = [];
  if (!g.emetteur.nom) m.push('ton nom (ou nom commercial)');
  if (!g.emetteur.adresse) m.push('ton adresse');
  if (!/^\d{14}$/.test((g.emetteur.siret || '').replace(/\s/g, ''))) m.push('ton SIRET (14 chiffres)');
  return m;
}

// Informations publiques de l'émetteur (affichées sur les documents ; jamais la signature ni les réglages internes).
export const emetteurPublic = (g) => ({ emetteur: g.emetteur, banque: g.banque, tva: g.tva, ville: g.ville, delaiPaiement: g.delaiPaiement, preavisMois: g.preavisMois });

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
  };
  if (!clean.nom) throw fail(400, 'Le nom du client est obligatoire');
  return id ? db.store().cliUpdate(id, clean) : db.store().cliInsert({ ...clean, prospect_id: data.prospect_id || null });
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
export function totaux(lignes = []) {
  const ls = lignes.map((l) => ({ ...l, quantite: Number(l.quantite) || 0, prix: round2(l.prix), total: round2((Number(l.quantite) || 0) * (Number(l.prix) || 0)) }));
  return {
    lignes: ls,
    unique: round2(ls.filter((l) => l.mode !== 'mensuel').reduce((t, l) => t + l.total, 0)),
    mensuel: round2(ls.filter((l) => l.mode === 'mensuel').reduce((t, l) => t + l.total, 0)),
  };
}

// ---------- Documents ----------
export const listDocuments = (f) => db.store().docList(f);
export async function getDocument(id) {
  const d = await db.store().docGet(id);
  if (!d) throw fail(404, 'Document introuvable');
  return d;
}
async function numero(type) {
  const annee = new Date().getFullYear();
  const prefix = { devis: 'D', contrat: 'C', facture: 'F' }[type];
  const n = await db.store().nextNumero(`${type}-${annee}`);
  return `${prefix}-${annee}-${String(n).padStart(4, '0')}`;
}
// Facture émise et échéance passée = en retard (calculé à la lecture).
export const statutAffiche = (d) => (d.type === 'facture' && d.statut === 'emise' && d.echeance && d.echeance < today() ? 'en_retard' : d.statut);

// Devis (brouillon tant qu'il n'est pas envoyé).
export async function saveDevis(data, id = null) {
  const g = await gestionSettings();
  const client = await getClient(data.client_id);
  const t = totaux(data.lignes || []);
  if (!t.lignes.length) throw fail(400, 'Ajoute au moins une ligne au devis');
  const fields = {
    client_id: client.id,
    lignes: t.lignes,
    total_unique: t.unique,
    total_mensuel: t.mensuel,
    montant: t.unique,
    acompte_pct: data.acompte_pct != null ? Math.max(0, Math.min(100, +data.acompte_pct)) : g.acompte,
    validite_jours: +data.validite_jours || g.validiteDevis,
    delai: String(data.delai || '').trim(),
    notes: String(data.notes || '').trim(),
    objet: String(data.objet || '').trim() || 'Création et mise en place de vos outils numériques',
  };
  if (id) {
    const cur = await getDocument(id);
    if (cur.statut !== 'brouillon') throw fail(400, 'Un devis envoyé ne se modifie plus : duplique-le pour en faire un nouveau.');
    return db.store().docUpdate(id, fields);
  }
  return db.store().docInsert({ type: 'devis', statut: 'brouillon', date_doc: today(), ...fields });
}

export function lienPublic(doc, baseUrl) {
  return `${(baseUrl || '').replace(/\/$/, '')}/${doc.type === 'devis' ? 'signer' : 'doc'}/${doc.token}`;
}

// Devis refusé par le client : seulement tant qu'il n'est pas signé (un écran resté ouvert ne doit pas défaire
// un devis signé, dont le contrat et la facture d'acompte existent déjà).
export async function refuserDevis(id) {
  const d = await getDocument(id);
  if (d.type !== 'devis') throw fail(400, "Ce n'est pas un devis");
  if (!['brouillon', 'envoye'].includes(d.statut)) throw fail(409, d.statut === 'signe' ? 'Ce devis est déjà signé : recharge la page' : 'Ce devis est déjà classé');
  return db.store().docUpdate(d.id, { statut: 'refuse' });
}

// Envoi du devis : numéro définitif, lien privé de signature, e-mail au client si la boîte est branchée.
export async function sendDevis(id, { baseUrl, email = true } = {}) {
  let d = await getDocument(id);
  if (d.type !== 'devis') throw fail(400, "Ce n'est pas un devis");
  if (!['brouillon', 'envoye'].includes(d.statut)) throw fail(400, 'Ce devis est déjà signé ou refusé');
  const client = await getClient(d.client_id);
  const patch = {};
  if (!d.numero) patch.numero = await numero('devis');
  if (!d.token) patch.token = newToken();
  if (d.statut === 'brouillon') Object.assign(patch, { statut: 'envoye', date_doc: today(), envoye_at: new Date().toISOString(), expire_le: addDays(today(), d.validite_jours || 30) });
  d = await db.store().docUpdate(id, patch);
  const lien = lienPublic(d, baseUrl);
  let envoye = false;
  if (email && client.email && smtpConfigured()) {
    const g = await gestionSettings();
    await sendEmail({
      to: client.email,
      subject: `Votre devis ${d.numero} – ${g.emetteur.nom || 'SK Automation'}`,
      text: `Bonjour${client.contact ? ` ${client.contact.split(',')[0]}` : ''},\n\nVoici le devis ${d.numero} pour ${d.objet.toLowerCase()}.\n\nVous pouvez le consulter, lire le contrat de prestation et le signer en ligne ici :\n${lien}\n\nJe reste disponible pour toute question.\n\nBien cordialement,\n${g.emetteur.nom || 'SK Automation'}${g.emetteur.telephone ? `\n${g.emetteur.telephone}` : ''}`,
      senderName: g.emetteur.nom || 'SK Automation',
    });
    envoye = true;
  }
  await db.activity('facteur', `Devis ${d.numero} ${envoye ? `envoyé à ${client.nom} pour signature ✍️` : `prêt à envoyer à ${client.nom} (lien copié)`}`);
  return { ...d, lien, envoye };
}

export async function duplicateDevis(id) {
  const d = await getDocument(id);
  const { lignes, client_id, acompte_pct, validite_jours, delai, notes, objet } = d;
  return saveDevis({ lignes, client_id, acompte_pct, validite_jours, delai, notes, objet });
}

// ---------- Contrat de prestation (généré à partir du devis) ----------
export function articlesContrat(devis, g) {
  const acompte = Number(devis.acompte_pct) || 0;
  const unique = Number(devis.total_unique) || 0;
  const mensuel = Number(devis.total_mensuel) || 0;
  const tvaTxt = g.tva === 'franchise' ? 'TVA non applicable, article 293 B du CGI' : 'montants hors taxes, TVA en sus';
  const paiement = [];
  if (unique > 0) {
    paiement.push(acompte > 0
      ? `Les prestations de mise en place s'élèvent à ${euro(unique)} (${tvaTxt}). Un acompte de ${acompte} % (${euro((unique * acompte) / 100)}) est facturé à la signature ; le solde est facturé à la livraison.`
      : `Les prestations de mise en place s'élèvent à ${euro(unique)} (${tvaTxt}), facturées à la livraison.`);
  }
  if (mensuel > 0) paiement.push(`Les services mensuels s'élèvent à ${euro(mensuel)} par mois (${tvaTxt}), facturés le premier jour de chaque mois à compter de la mise en service, sans durée minimale d'engagement.`);
  paiement.push(`Les factures sont payables par virement sous ${g.delaiPaiement} jours. Tout retard de paiement entraîne des pénalités égales à trois fois le taux d'intérêt légal et une indemnité forfaitaire de 40 € pour frais de recouvrement (article L441-10 du Code de commerce).`);
  return [
    { titre: 'Objet', paras: [`Le présent contrat a pour objet ${devis.objet ? devis.objet.charAt(0).toLowerCase() + devis.objet.slice(1) : 'les prestations décrites dans le devis'}, telles que détaillées dans le devis ${devis.numero || 'joint'}, qui fait partie intégrante du contrat.`] },
    { titre: 'Prestations', puces: (devis.lignes || []).map((l) => `${l.quantite > 1 ? `${l.quantite} × ` : ''}${l.libelle}${l.mode === 'mensuel' ? ' (service mensuel)' : ''}`) },
    { titre: 'Délais et livraison', paras: [`${devis.delai ? `Délai de réalisation prévu : ${devis.delai}. ` : ''}Les délais courent à compter de la réception de l'acompte et des éléments nécessaires (textes, photos, logo, accès). Le Prestataire présente le travail au Client pour validation ; le Client dispose de 7 jours pour formuler ses demandes de corrections, comprises dans la limite de deux séries. Sans retour dans ce délai, la livraison est réputée acceptée.`] },
    { titre: 'Obligations du Client', paras: ['Le Client fournit en temps utile les contenus, informations et accès nécessaires, dont il garantit détenir les droits. Il désigne un interlocuteur et valide les étapes dans des délais raisonnables.'] },
    { titre: 'Prix et paiement', paras: paiement },
    { titre: 'Propriété et droits', paras: ["Après paiement complet des prestations de mise en place, le Client devient propriétaire des contenus et du site réalisés pour lui. Les outils, logiciels et services tiers (hébergement, CRM, plateformes d'automatisation) restent soumis à leurs propres conditions d'utilisation et abonnements. Le Prestataire peut mentionner la réalisation dans ses références, sauf refus écrit du Client."] },
    ...(mensuel > 0 ? [{ titre: 'Services mensuels et résiliation', paras: [`Les services mensuels (hébergement, maintenance, suivi, support) sont assurés tant que l'abonnement est actif. Chaque partie peut y mettre fin à tout moment par écrit, avec un préavis de ${g.preavisMois} mois. À la résiliation, le Prestataire remet au Client les éléments lui permettant de reprendre la gestion de ses outils.`] }] : []),
    { titre: 'Données personnelles', paras: ["Lorsque le Prestataire traite des données personnelles pour le compte du Client (contacts, formulaires, CRM), il agit en tant que sous-traitant au sens du RGPD : il ne les utilise que pour exécuter le contrat, en assure la sécurité et la confidentialité, et les restitue ou les supprime à la fin du contrat."] },
    { titre: 'Responsabilité', paras: ["Le Prestataire est tenu d'une obligation de moyens. Sa responsabilité est limitée aux dommages directs et plafonnée au montant payé par le Client au titre du contrat. Il ne peut être tenu responsable des interruptions ou défaillances des services tiers."] },
    { titre: 'Litiges', paras: [`Le contrat est soumis au droit français. Les parties recherchent d'abord une solution amiable. À défaut, le litige est porté devant les tribunaux compétents${g.ville ? ` de ${g.ville}` : ''}.`] },
  ];
}

// ---------- Factures ----------
export async function createFacture({ client_id, devis_id = null, kind = 'libre', lignes, libelle, periode = null }) {
  const client = await getClient(client_id);
  const t = totaux(lignes || [{ libelle: libelle || 'Prestation', quantite: 1, prix: 0, mode: 'unique' }]);
  const montant = round2(t.unique + t.mensuel);
  return db.store().docInsert({ type: 'facture', statut: 'brouillon', client_id: client.id, devis_id, kind, lignes: t.lignes, montant, periode, date_doc: today() });
}

export async function factureAcompte(devis) {
  const pct = Number(devis.acompte_pct) || 0;
  if (pct <= 0 || !(devis.total_unique > 0)) return null;
  return createFacture({ client_id: devis.client_id, devis_id: devis.id, kind: 'acompte', lignes: [{ libelle: `Acompte de ${pct} % sur le devis ${devis.numero} (${devis.objet})`, quantite: 1, prix: round2((devis.total_unique * pct) / 100), mode: 'unique' }] });
}

// Solde : total des prestations uniques moins les acomptes déjà facturés.
export async function factureSolde(devisId) {
  const devis = await getDocument(devisId);
  if (devis.statut !== 'signe') throw fail(400, 'Le devis doit être signé');
  const factures = await listDocuments({ type: 'facture', devis_id: devis.id });
  if (factures.some((f) => f.kind === 'solde' && f.statut !== 'annulee')) throw fail(409, 'La facture de solde existe déjà');
  const acomptes = round2(factures.filter((f) => f.kind === 'acompte' && f.statut !== 'annulee').reduce((t, f) => t + f.montant, 0));
  const lignes = (devis.lignes || []).filter((l) => l.mode !== 'mensuel').map((l) => ({ ...l }));
  if (acomptes > 0) lignes.push({ libelle: `Acompte déjà facturé (devis ${devis.numero})`, quantite: 1, prix: -acomptes, mode: 'unique' });
  return createFacture({ client_id: devis.client_id, devis_id: devis.id, kind: 'solde', lignes });
}

// Émission : numéro définitif (suite continue), échéance, lien de consultation, e-mail au client.
export async function emitFacture(id, { baseUrl, email = true } = {}) {
  const g = await gestionSettings();
  const manque = manquesFacture(g);
  if (manque.length) throw fail(400, `Impossible d'émettre une facture sans ${manque.join(', ')}. Complète-les dans Gestion → Réglages.`);
  let f = await getDocument(id);
  if (f.type !== 'facture') throw fail(400, "Ce n'est pas une facture");
  if (f.statut !== 'brouillon') throw fail(400, 'Cette facture est déjà émise');
  if (!(f.montant > 0)) throw fail(400, 'Le montant de la facture doit être positif');
  const client = await getClient(f.client_id);
  if (!client.adresse) throw fail(400, "L'adresse du client est obligatoire sur une facture : complète la fiche client.");
  f = await db.store().docUpdate(id, { numero: await numero('facture'), statut: 'emise', date_doc: today(), echeance: addDays(today(), g.delaiPaiement), token: newToken(), emise_at: new Date().toISOString(), emetteur: emetteurPublic(g) });
  const lien = lienPublic(f, baseUrl);
  let envoye = false;
  if (email && client.email && smtpConfigured()) {
    await sendEmail({
      to: client.email,
      subject: `Facture ${f.numero} – ${g.emetteur.nom}`,
      text: `Bonjour,\n\nVeuillez trouver votre facture ${f.numero} d'un montant de ${euro(f.montant)}, à régler avant le ${new Date(f.echeance).toLocaleDateString('fr-FR')} :\n${lien}\n\n${g.banque.iban ? `Paiement par virement : IBAN ${g.banque.iban}${g.banque.bic ? ` – BIC ${g.banque.bic}` : ''}\n\n` : ''}Merci pour votre confiance.\n\n${g.emetteur.nom}`,
      senderName: g.emetteur.nom,
    });
    envoye = true;
  }
  await db.activity('facteur', `Facture ${f.numero} (${euro(f.montant)}) ${envoye ? `envoyée à ${client.nom} 🧾` : `émise pour ${client.nom}`}`);
  return { ...f, lien, envoye };
}

export async function markPaid(id, date = today()) {
  const f = await getDocument(id);
  if (f.type !== 'facture' || !['emise'].includes(f.statut)) throw fail(400, 'Seule une facture émise peut être marquée payée');
  const out = await db.store().docUpdate(id, { statut: 'payee', paye_le: date });
  const client = await getClient(f.client_id).catch(() => null);
  await db.activity('standardiste', `Paiement reçu : ${f.numero} (${euro(f.montant)})${client ? ` de ${client.nom}` : ''} 💶`);
  return out;
}

// Une facture émise ne se supprime pas (numérotation continue) : on l'annule par un avoir… ici, un brouillon peut être supprimé.
export async function deleteBrouillon(id) {
  const d = await getDocument(id);
  if (d.statut !== 'brouillon') throw fail(400, 'Seul un brouillon peut être supprimé (une facture émise se corrige par un avoir).');
  await db.store().docUpdate(id, { statut: 'annulee' });
  return { ok: true };
}

// ---------- Signature en ligne (lien privé, sans compte) ----------
export async function publicDocument(token) {
  const d = await db.store().docByToken(token);
  if (!d || d.statut === 'annulee') throw fail(404, 'Document introuvable ou lien expiré');
  const g = await gestionSettings();
  const client = await getClient(d.client_id);
  const base = { document: d, client: { nom: client.nom, adresse: client.adresse, siren: client.siren, contact: client.contact }, ...emetteurPublic(d.emetteur ? { ...g, ...d.emetteur } : g) };
  if (d.type === 'devis') {
    return { ...base, articles: articlesContrat(d, g), signaturePrestataire: !!g.signature, expire: d.statut === 'envoye' && d.expire_le && d.expire_le < today() };
  }
  return base;
}

export async function signDevis(token, { nom, signature, accepte, ip = null, userAgent = null }) {
  const d = await db.store().docByToken(token);
  if (!d || d.type !== 'devis') throw fail(404, 'Devis introuvable');
  if (d.statut === 'signe') throw fail(409, 'Ce devis est déjà signé, merci !');
  if (d.statut !== 'envoye') throw fail(400, "Ce devis n'est plus disponible à la signature");
  if (d.expire_le && d.expire_le < today()) throw fail(400, 'Ce devis a expiré : demandez-en une nouvelle version.');
  if (!accepte) throw fail(400, 'Cochez « Bon pour accord » pour accepter le devis et le contrat');
  if (!String(nom || '').trim()) throw fail(400, 'Indiquez votre nom et prénom');
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]{200,}$/.test(signature || '') || signature.length > 400_000) throw fail(400, 'Signez dans le cadre prévu');
  const g = await gestionSettings();
  const signe = { nom: String(nom).trim().slice(0, 120), signature, signe_le: new Date().toISOString(), ip, user_agent: (userAgent || '').slice(0, 200) };
  const devis = await db.store().docUpdate(d.id, { statut: 'signe', signe_client: signe });
  // Contrat : figé tel qu'il a été lu et signé (articles, parties, signatures).
  const contrat = await db.store().docInsert({
    type: 'contrat', statut: 'signe', numero: await numero('contrat'), client_id: d.client_id, devis_id: d.id, date_doc: today(),
    montant: d.total_unique, total_mensuel: d.total_mensuel, objet: d.objet, devis_numero: d.numero, lignes: d.lignes, acompte_pct: d.acompte_pct,
    articles: articlesContrat(devis, g), emetteur: emetteurPublic(g), signe_client: signe,
    signe_prestataire: g.signature ? { nom: g.emetteur.nom, signature: g.signature, signe_le: new Date().toISOString() } : null,
    token: newToken(),
  });
  const acompte = await factureAcompte(devis);
  if (devis.total_mensuel > 0) await db.store().docUpdate(d.id, { abonnement: { actif: false, debut: null, montant: devis.total_mensuel } });
  const client = await getClient(d.client_id);
  if (client.prospect_id) {
    await db.updateProspect(client.prospect_id, { statut: 'signe', a_repondu: true }, `Devis ${d.numero} signé en ligne`).catch(() => {});
  }
  await db.activity('standardiste', `🎉 ${client.nom} a signé le devis ${d.numero} (${euro(d.total_unique)}${d.total_mensuel ? ` + ${euro(d.total_mensuel)}/mois` : ''}) !`);
  await db.log(`Devis ${d.numero} signé par ${signe.nom} (${client.nom}) ; contrat ${contrat.numero}${acompte ? ', facture d\'acompte préparée' : ''}`);
  if (smtpConfigured() && client.email) {
    await sendEmail({
      to: client.email,
      subject: `Devis ${d.numero} signé – merci !`,
      text: `Bonjour,\n\nMerci pour votre confiance : le devis ${d.numero} et le contrat de prestation ${contrat.numero} sont bien signés.\n\n${acompte ? "Vous recevrez la facture d'acompte très prochainement. " : ''}Nous revenons vers vous rapidement pour lancer le projet.\n\nBien cordialement,\n${g.emetteur.nom || 'SK Automation'}`,
      senderName: g.emetteur.nom || 'SK Automation',
    }).catch(() => {});
  }
  return { ok: true, contrat: contrat.numero };
}

// Démarrage de l'abonnement (à la mise en service) : la facturation mensuelle commence le mois suivant.
export async function setAbonnement(devisId, { actif, debut }) {
  const d = await getDocument(devisId);
  if (d.statut !== 'signe' || !(d.total_mensuel > 0)) throw fail(400, "Ce devis n'a pas de service mensuel signé");
  return db.store().docUpdate(d.id, { abonnement: { ...d.abonnement, actif: !!actif, debut: debut || d.abonnement?.debut || today(), montant: d.total_mensuel } });
}

// Factures d'abonnement du mois (appelé chaque jour par l'autopilote ; ne crée qu'une facture par mois et par abonnement).
export async function facturationMensuelle({ baseUrl, now = new Date() } = {}) {
  const g = await gestionSettings();
  const mois = now.toISOString().slice(0, 7);
  const devis = (await listDocuments({ type: 'devis', statut: 'signe' })).filter((d) => d.abonnement?.actif && d.abonnement.debut && d.abonnement.debut.slice(0, 7) < mois);
  const out = [];
  for (const d of devis) {
    const deja = (await listDocuments({ type: 'facture', devis_id: d.id })).some((f) => f.kind === 'mensuelle' && f.periode === mois && f.statut !== 'annulee');
    if (deja) continue;
    const lignes = (d.lignes || []).filter((l) => l.mode === 'mensuel').map((l) => ({ ...l, libelle: `${l.libelle} – ${new Date(`${mois}-01T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}` }));
    let f = await createFacture({ client_id: d.client_id, devis_id: d.id, kind: 'mensuelle', lignes, periode: mois });
    if (g.facturationAuto && !manquesFacture(g).length) f = await emitFacture(f.id, { baseUrl }).catch(() => f);
    out.push(f);
  }
  return out;
}

// Tableau de bord : encaissé, en attente, en retard, revenu mensuel récurrent.
export async function tableauDeBord() {
  const docs = await listDocuments({});
  const factures = docs.filter((d) => d.type === 'facture' && d.statut !== 'annulee');
  const annee = String(new Date().getFullYear());
  const mois = today().slice(0, 7);
  const sum = (l) => round2(l.reduce((t, f) => t + (f.montant || 0), 0));
  return {
    encaisseMois: sum(factures.filter((f) => f.statut === 'payee' && (f.paye_le || '').startsWith(mois))),
    encaisseAnnee: sum(factures.filter((f) => f.statut === 'payee' && (f.paye_le || '').startsWith(annee))),
    enAttente: sum(factures.filter((f) => f.statut === 'emise' && statutAffiche(f) !== 'en_retard')),
    enRetard: sum(factures.filter((f) => statutAffiche(f) === 'en_retard')),
    nbRetard: factures.filter((f) => statutAffiche(f) === 'en_retard').length,
    mrr: round2(docs.filter((d) => d.type === 'devis' && d.abonnement?.actif).reduce((t, d) => t + (d.abonnement.montant || 0), 0)),
    devisEnAttente: docs.filter((d) => d.type === 'devis' && d.statut === 'envoye').length,
    brouillons: factures.filter((f) => f.statut === 'brouillon').length,
  };
}

// Relance d'un devis envoyé et pas encore signé (validée par vous, via Inès).
export async function relancerDevis(id, { baseUrl } = {}) {
  const d = await getDocument(id);
  if (d.type !== 'devis' || d.statut !== 'envoye') throw fail(400, "Ce devis n'est pas en attente de signature");
  const client = await getClient(d.client_id);
  if (!client.email) throw fail(400, "Le client n'a pas d'adresse e-mail");
  if (!smtpConfigured()) throw fail(400, "La boîte d'envoi n'est pas configurée");
  const g = await gestionSettings();
  const lien = lienPublic(d, baseUrl);
  await sendEmail({
    to: client.email,
    subject: `Re: Votre devis ${d.numero}`,
    text: `Bonjour${client.contact ? ` ${client.contact.split(',')[0]}` : ''},\n\nJe me permets de revenir vers vous au sujet du devis ${d.numero}. Avez-vous eu le temps de le regarder ? Je peux l'ajuster si besoin, ou en parler de vive voix quelques minutes.\n\nPour le consulter et le signer : ${lien}\n\nBien cordialement,\n${g.emetteur.nom || 'SK Automation'}${g.emetteur.telephone ? `\n${g.emetteur.telephone}` : ''}`,
    senderName: g.emetteur.nom || 'SK Automation',
  });
  await db.store().docUpdate(id, { relances: [...(d.relances || []), now()] });
  await db.activity('facteur', `Relance du devis ${d.numero} envoyée à ${client.nom}`);
  return { ok: true };
}

// Rappel de paiement d'une facture échue.
export async function relancePaiement(id, { baseUrl } = {}) {
  const f = await getDocument(id);
  if (f.type !== 'facture' || f.statut !== 'emise') throw fail(400, "Cette facture n'est pas en attente de paiement");
  const client = await getClient(f.client_id);
  if (!client.email) throw fail(400, "Le client n'a pas d'adresse e-mail");
  if (!smtpConfigured()) throw fail(400, "La boîte d'envoi n'est pas configurée");
  const g = await gestionSettings();
  await sendEmail({
    to: client.email,
    subject: `Rappel : facture ${f.numero}`,
    text: `Bonjour,\n\nSauf erreur de notre part, la facture ${f.numero} de ${euro(f.montant)}, arrivée à échéance le ${new Date(f.echeance).toLocaleDateString('fr-FR')}, n'a pas encore été réglée.\n\nVous pouvez la consulter ici : ${lienPublic(f, baseUrl)}${g.banque.iban ? `\nRèglement par virement : IBAN ${g.banque.iban}${g.banque.bic ? ` – BIC ${g.banque.bic}` : ''}` : ''}\n\nSi le paiement est en cours, merci de ne pas tenir compte de ce message.\n\nBien cordialement,\n${g.emetteur.nom}`,
    senderName: g.emetteur.nom,
  });
  await db.store().docUpdate(id, { rappels: [...(f.rappels || []), now()] });
  await db.activity('facteur', `Rappel de paiement envoyé pour la facture ${f.numero}`);
  return { ok: true };
}
