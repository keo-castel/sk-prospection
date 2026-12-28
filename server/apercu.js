// L'aperçu promis à un prospect : une page privée qui montre ce que SK Automation ferait pour lui (maquette de son
// site, puis une demande de client suivie de bout en bout). Préparée par le QG à partir de ce que l'on sait vraiment :
// rien n'est inventé sur l'entreprise, les emplacements vides le disent, et la page affiche clairement que c'est une
// maquette de SK Automation. Seul le lien y mène ; elle n'est pas référencée.
// Le QG note quand elle est ouverte (vraie visite, pas un robot de messagerie) : c'est le bon moment pour appeler.
import crypto from 'node:crypto';
import * as db from './db.js';
import { modeleSecteur } from './apercu-secteurs.js';
import { pageApercu, pageAbsente } from './apercu-page.js';
import { telLisible } from './rules.js';
import { siteDouteux } from './correspondance.js';
import { extraireActivite } from './ai/tasks.js';
import { prevenir } from './prevenir.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();

// ---------- Lien privé ----------
// La clé contient l'identifiant de la fiche (retrouvée sans parcourir la base) et 96 bits de hasard, comparés à ceux
// enregistrés sur la fiche : impossible à deviner, et un lien annulé ne marche plus.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLE = /^[A-Za-z0-9_-]{38}$/;
export function cleApercu(id, secret) {
  return Buffer.from(String(id).replace(/-/g, ''), 'hex').toString('base64url') + secret;
}
function idDeCle(cle) {
  if (!CLE.test(cle || '')) return null;
  const h = Buffer.from(cle.slice(0, 22), 'base64url').toString('hex');
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return UUID.test(id) ? id : null;
}
const memeSecret = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Adresse publique des aperçus (Réglages) : « https://skautomation.fr/apercu ». Sans elle, le lien passe par le QG :
// il marche pour toi, mais aucun e-mail automatique ne le contient (une adresse inconnue n'inspire pas confiance).
export const baseApercu = (s) => (/^https:\/\/[a-z0-9.-]+(?:\/[\w-]+)*\/?$/i.test(s.apercu?.base || '') ? s.apercu.base.replace(/\/$/, '') : '');
const baseQg = () => `${process.env.URL || ''}/api/public/apercu`;
export const lienApercu = (p, s) => (p.apercu?.secret ? `${baseApercu(s) || baseQg()}/${cleApercu(p.id, p.apercu.secret)}` : null);

// ---------- Contenu ----------
// Constats prudents, tirés du relevé du site. Trois au plus, et rien si l'on n'a pas pu lire le site.
const CONSTATS = {
  site_non_mobile: "Sur téléphone, votre site s'affiche comme sur un ordinateur : il faut zoomer pour lire.",
  site_ancien: 'Votre site ne semble pas avoir été mis à jour depuis plusieurs années.',
  pas_https: 'Le navigateur signale votre site comme « non sécurisé ».',
  site_lent: 'La page met plusieurs secondes à s\'afficher.',
  pas_realisations: 'Nous n\'avons pas trouvé de page qui montre vos réalisations.',
  pas_formulaire: 'Nous n\'avons pas trouvé de formulaire pour vous laisser une demande.',
  pas_devis_en_ligne: 'Nous n\'avons pas trouvé de demande de devis en ligne.',
  pas_estimation: 'Nous n\'avons pas trouvé de demande d\'estimation en ligne.',
  pas_rdv_en_ligne: 'Nous n\'avons pas trouvé de prise de rendez-vous en ligne.',
};
const SANS_SITE = 'Nous n\'avons pas trouvé de site à votre nom : un client qui vous cherche tombe sur des annuaires.';

const propre = (t, max) => {
  const x = String(t || '').replace(/\s+/g, ' ').trim();
  return x.length > max ? `${x.slice(0, max).replace(/\s+\S*$/, '')}…` : x;
};
// Lu sur le site, et pas à peu près : tous les mots d'une prestation s'y trouvent, la phrase y est telle quelle.
const simple = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
const MENU = /^(accueil|contact|mentions|cookies|actualit|menu|devis|bienvenue|en savoir|nos (services|prestations)|qui sommes|voir |appele)/;
export const prestationSure = (t, extrait) => {
  if (typeof t !== 'string' || t.trim().length < 4 || t.length > 60 || /[<>{}[\]]|https?:|@|\d{4}/.test(t) || MENU.test(simple(t))) return false;
  const texte = simple(extrait);
  const mots = simple(t).split(/[^a-z0-9]+/).filter((m) => m.length > 2);
  return mots.length > 0 && mots.every((m) => texte.includes(m));
};
const phraseSure = (t, extrait) => typeof t === 'string' && t.trim().length >= 30 && t.length <= 200 && !/https?:|@/.test(t) && simple(extrait).includes(simple(t));

export async function contenuApercu(p, { ia = true } = {}) {
  const m = modeleSecteur(p.secteur);
  // Un site qui n'est sans doute pas le sien ne sert à rien ici : on ne montre que ce que dit l'annuaire public.
  const siteLu = !!(p.audit && !p.audit.error && !siteDouteux(p));
  const extrait = siteLu ? `${p.audit.title || ''}\n${p.audit.metaDescription || ''}\n${p.audit.excerpt || ''}` : '';
  let prestations = [];
  let phrase = '';
  if (ia && extrait.length > 200) {
    try {
      const r = await extraireActivite(p, extrait);
      prestations = [...new Set((r?.prestations || []).filter((t) => prestationSure(t, extrait)).map((t) => propre(t, 48)))].slice(0, 6);
      if (phraseSure(r?.phrase, extrait)) phrase = propre(r.phrase, 200);
    } catch { /* IA indisponible : on s'en tient au modèle du métier */ }
  }
  const duSite = prestations.length >= 3;
  const tel = p.telephone || (p.phones || [])[0] || '';
  const annee = p.date_creation ? +String(p.date_creation).slice(0, 4) : null;
  const constats = siteLu ? (p.besoins || []).map((b) => CONSTATS[b]).filter(Boolean).slice(0, 3) : !p.site ? [SANS_SITE] : [];
  return {
    nom: propre(p.nom, 60),
    ville: propre(p.ville, 40),
    telephone: tel ? telLisible(tel) : '',
    depuis: annee && annee > 1900 && annee <= new Date().getFullYear() - 3 ? annee : null,
    titre: m.titre, action: m.action, suite: m.suite, exemple: m.exemple, photos: m.photos, couleurs: m.couleurs,
    prestations: duSite ? prestations : m.prestations,
    prestations_exemple: !duSite,
    phrase,
    constats,
    releve_le: siteLu ? (p.audit.checked_at || '').slice(0, 10) : '',
  };
}

// Prépare l'aperçu d'une fiche (ou le reprend s'il existe). refaire : contenu recalculé, même lien.
export async function preparerApercu(id, { refaire = false, ia = true } = {}) {
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  if (['stop', 'refuse'].includes(p.statut)) throw fail(409, "Cette entreprise ne veut plus être contactée : pas d'aperçu");
  if (p.apercu?.contenu && !refaire) return p;
  const contenu = await contenuApercu(p, { ia });
  const secret = p.apercu?.secret || crypto.randomBytes(12).toString('base64url');
  return db.updateProspect(p.id, { apercu: { vues: 0, cree_at: now(), ...p.apercu, secret, contenu, maj_at: now() } }, p.apercu ? 'Aperçu mis à jour' : 'Aperçu préparé');
}

// Lien à mettre dans un e-mail automatique : seulement si l'adresse publique est réglée, que l'on connaît le métier et
// que la fiche ne porte aucun doute. En cas de pépin, null : le message part sans lien, comme avant.
export async function lienPourEmail(p, s) {
  if (!baseApercu(s) || s.apercu?.actif === false || !modeleSecteur(p.secteur).connu || siteDouteux(p)) return null;
  try {
    const frais = await preparerApercu(p.id);
    return lienApercu(frais, s);
  } catch (err) {
    await db.log(`Aperçu de ${p.nom} impossible : ${err.message}`, 'error');
    return null;
  }
}

// ---------- Page publique ----------
async function parCle(cle, { fermee = false } = {}) {
  const id = idDeCle(cle);
  if (!id) return null;
  const p = await db.getProspect(id).catch(() => null);
  if (!p?.apercu?.secret || !p.apercu.contenu || !memeSecret(p.apercu.secret, cle.slice(22))) return null;
  // Refus ou opposition : la page disparaît (seul « ne plus me contacter » marche encore depuis une page restée ouverte).
  return !fermee && ['stop', 'refuse'].includes(p.statut) ? null : p;
}

// Qui appeler ? L'interlocuteur des clients (Samba) s'il a un numéro, sinon l'expéditeur.
export async function interlocuteur(s) {
  const g = (await db.getState('gestion')) || {};
  const prenom = (s.sender.appelant || '').trim().split(/\s+/)[0] || '';
  const co = g.cotraitant || {};
  if (prenom && co.telephone && String(co.nom || '').toLowerCase().includes(prenom.toLowerCase())) return { prenom, telephone: telLisible(co.telephone) };
  return { prenom: (s.sender.nom || '').split(/\s+/)[0] || 'SK Automation', telephone: telLisible(s.sender.telephone) };
}

export async function afficher(cle) {
  const p = await parCle(cle);
  const nonce = crypto.randomBytes(16).toString('base64');
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  };
  if (!p) return { status: 404, html: pageAbsente(), headers };
  const s = await db.settings();
  return { status: 200, html: pageApercu(p.apercu.contenu, { sender: s.sender, contact: await interlocuteur(s), nonce }), headers };
}

// Vraie visite : la page ne l'annonce qu'après quelques secondes à l'écran et un geste (défilement, toucher). Les
// robots des messageries, qui ouvrent les liens pour les vérifier, ne font ni l'un ni l'autre.
export async function noterVue(cle, { essai = false } = {}) {
  const p = await parCle(cle);
  if (!p) throw fail(404, "Cet aperçu n'est plus disponible");
  if (!(await db.lock(`apercu-vu:${p.id}`, essai ? 5 : 60))) return { ok: true };
  const premiere = !p.apercu.premiere_vue;
  const apercu = { ...p.apercu, vues: (p.apercu.vues || 0) + (essai ? 0 : 1), premiere_vue: p.apercu.premiere_vue || now(), derniere_vue: now(), ...(essai ? { essaye: true } : {}) };
  await db.updateProspect(p.id, { apercu }, premiere ? 'A ouvert son aperçu' : null);
  if (premiere) {
    const tel = p.telephone || (p.phones || [])[0];
    await db.log(`${p.nom} a ouvert son aperçu`);
    await db.activity('standardiste', `👀 ${p.nom} regarde son aperçu !`);
    await prevenir(`👀 ${p.nom} vient d'ouvrir son aperçu`, `${p.nom}${p.ville ? ` (${p.ville})` : ''} est en train de regarder la page préparée pour lui.\n\n${tel ? `C'est le bon moment pour l'appeler : ${telLisible(tel)}\nLa fiche est en tête de « À appeler », avec son script. Commence par lui demander s'il a eu le temps de regarder l'aperçu.` : "Pas de numéro sur la fiche : la relance suivante partira comme prévu."}`, { page: 'calls', equipe: true });
  }
  return { ok: true };
}

// Moments proposés sur la page. Object.hasOwn : « constructor » ou « toString » ne sont pas des moments.
export const MOMENTS = { matin: 'le matin', midi: 'entre midi et deux', aprem: "l'après-midi", soir: 'en fin de journée', peu_importe: 'quand vous voulez' };
export const momentValide = (m) => (typeof m === 'string' && Object.hasOwn(MOMENTS, m) ? m : 'peu_importe');

// Le lien peut circuler (transféré, ouvert par n'importe qui) : au plus trois demandes par jour et par fiche, sinon une
// personne malveillante enverrait une alerte à l'équipe toutes les trente secondes.
export const RAPPELS_PAR_JOUR = 3;
// Numéros surtaxés ou à revenus partagés : personne ne demande à être rappelé dessus.
const SURTAXE = /^08[129]/;
// Une adresse web ou e-mail dans le message d'un inconnu ne part pas dans l'e-mail d'alerte de l'équipe : c'est la porte
// d'un hameçonnage. Le texte complet reste sur la fiche.
const ADRESSE = /(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+\.[a-z]{2,}|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?/gi;
export const sansLiens = (t) => String(t || '').replace(ADRESSE, '[adresse retirée, visible sur la fiche]');

// « Rappelez-moi » en bas de la page : la fiche devient une réponse chaude, en tête des appels.
export async function demanderRappel(cle, { telephone = '', moment = '', message = '' } = {}) {
  const p = await parCle(cle);
  if (!p) throw fail(404, "Cet aperçu n'est plus disponible");
  const texte = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');
  const chiffres = texte(telephone, 40).replace(/\(0\)/g, '').replace(/[^\d+]/g, '').replace(/^(?:\+|00)33/, '0');
  if (!/^0[1-9]\d{8}$/.test(chiffres)) throw fail(400, 'Ce numéro ne semble pas complet : dix chiffres, par exemple 06 12 34 56 78');
  if (SURTAXE.test(chiffres)) throw fail(400, 'Ce numéro est surtaxé : indiquez un fixe ou un mobile');
  if (!(await db.lock(`apercu-rappel:${p.id}`, 30))) return { ok: true };
  const hier = new Date(Date.now() - 86400_000).toISOString();
  const recentes = (Array.isArray(p.apercu.rappels) ? p.apercu.rappels : []).filter((d) => d > hier);
  if (recentes.length >= RAPPELS_PAR_JOUR) throw fail(429, 'Votre demande est déjà bien notée : nous vous rappelons');
  const tel = telLisible(chiffres);
  const choix = momentValide(moment);
  const quand = MOMENTS[choix];
  const note = propre(texte(message, 2000).replace(/[<>]/g, ''), 500);
  await db.updateProspect(p.id, {
    telephone: tel, phones: [...new Set([tel, ...(p.phones || [])])].slice(0, 10),
    apercu: { ...p.apercu, rappels: [...recentes, now()] },
    rappel_demande: { date: now(), moment: choix, message: note },
    ...(['rdv', 'devis', 'signe'].includes(p.statut) ? {} : { statut: 'repondu' }),
    a_repondu: true, date_reponse: now(), ines_vu: true, rappel_le: null,
    reponse_extrait: `Demande à être rappelé ${quand} au ${tel} (depuis son aperçu)${note ? ` : ${note}` : ''}`,
  }, `Demande à être rappelé ${quand} (depuis son aperçu)`);
  await db.log(`🔥 ${p.nom} demande à être rappelé (aperçu)`);
  await db.activity('standardiste', `🔥 ${p.nom} demande à être rappelé !`);
  await prevenir(`🔥 ${p.nom} demande à être rappelé`, `${p.nom}${p.ville ? ` (${p.ville})` : ''} a regardé son aperçu et demande un appel ${quand}.\n\nNuméro : ${tel}${note ? `\nSon message : « ${sansLiens(note)} »` : ''}\n\nLa fiche est en tête de « À appeler ».`, { page: 'calls', equipe: true });
  return { ok: true };
}

// « Supprimer cet aperçu et ne plus me contacter » : opposition immédiate, la page n'existe plus. Un devis envoyé ou un
// client signé garde son statut (un clic d'inconnu sur un lien transféré ne doit pas défaire une affaire) : l'équipe est
// prévenue et voit avec lui.
export async function refuserApercu(cle) {
  const p = await parCle(cle, { fermee: true });
  if (!p) return { ok: true };
  if (p.email) await db.addOpposition(p.email);
  const affaire = ['devis', 'signe'].includes(p.statut);
  await db.updateProspect(p.id, { ...(affaire ? {} : { statut: 'stop' }), apercu: null, rappel_demande: null, rappel_le: null }, 'Ne veut plus être contacté (depuis son aperçu)');
  await db.log(`${p.nom} ne veut plus être contacté (depuis son aperçu)`);
  if (affaire) await prevenir(`${p.nom} a supprimé son aperçu`, `${p.nom} a cliqué sur « Supprimer cette page et ne plus me contacter ». Sa fiche garde son statut (${p.statut === 'signe' ? 'signé' : 'devis envoyé'}), mais plus aucun e-mail de prospection ne partira à son adresse. Appelle-le pour savoir s'il s'agit d'une erreur.`, { page: 'calls', equipe: true });
  return { ok: true };
}

// Réglages › Tester les connexions : l'adresse publique mène-t-elle bien au QG ?
export async function testerLien(s) {
  const base = baseApercu(s);
  if (!base) throw new Error("adresse publique des aperçus non réglée : les relances partent sans lien");
  const res = await fetch(`${base}/verification`, { signal: AbortSignal.timeout(12000), redirect: 'manual' });
  const texte = await res.text();
  if (!texte.includes('sk-apercu')) throw new Error(`${base} ne mène pas au QG (réponse ${res.status})`);
  return `${base.replace('https://', '')} mène bien au QG`;
}
