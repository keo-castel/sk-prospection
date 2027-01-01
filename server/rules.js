// Règles de prospection de SK Automation : besoins détectés, score, messages types, validateur, relances, script d'appel.
// Tout est déterministe (pas d'IA ici) : l'outil marche même sans clé IA.
import { secteurById, OFFRES } from './sectors.js';
import { adresseValide, adresseGenerique, estPrestataire, memeEntreprise, domaineEmail, FREE_MAIL, adresseHorsEntreprise, adresseRessemble, RAISONS_HORS_ENTREPRISE } from './adresses.js';
import { adresseWeb, domainesCites, domainesEtrangers } from '../partage/liens.js';
import { dirigeantSur } from './sirene.js';
import { siteDouteux } from './correspondance.js';
import { SOURCES_PUBLIQUES } from './annuaires.js';

// ---------- Besoins ----------
// poids : importance dans le score. mention : le besoin peut servir d'accroche dans le premier message.
export const BESOINS = {
  pas_de_site: { label: 'Aucun site trouvé', offre: 'site', poids: 30, mention: true },
  site_injoignable: { label: 'Site en panne ou injoignable', offre: 'site', poids: 30, mention: true },
  site_non_mobile: { label: "Site non adapté au téléphone", offre: 'site', poids: 25, mention: true },
  site_ancien: { label: 'Site pas mis à jour depuis 3 ans ou plus', offre: 'site', poids: 20, mention: true },
  pas_https: { label: 'Site non sécurisé (pas de HTTPS)', offre: 'site', poids: 15, mention: true },
  site_lent: { label: 'Site lent à charger (plus de 4 s)', offre: 'site', poids: 10, mention: true },
  pas_realisations: { label: 'Pas de page réalisations / photos de chantiers', offre: 'site', poids: 10, mention: true },
  pas_formulaire: { label: 'Aucun formulaire de contact', offre: 'automation', poids: 15, mention: true },
  pas_devis_en_ligne: { label: 'Pas de demande de devis en ligne', offre: 'automation', poids: 15, mention: true },
  pas_estimation: { label: "Pas d'estimation en ligne pour capter des vendeurs", offre: 'automation', poids: 18, mention: true },
  pas_rdv_en_ligne: { label: 'Pas de prise de rendez-vous en ligne', offre: 'automation', poids: 10, mention: true },
  pas_avis: { label: "Avis clients absents du site", offre: 'automation', poids: 6, mention: false },
  pas_crm: { label: 'Aucun outil de suivi client visible', offre: 'crm', poids: 12, mention: false },
  site_gratuit: { label: 'Site fait avec un outil grand public (Wix, Jimdo…)', offre: 'site', poids: 5, mention: false },
};

// Secteurs où la prise de rendez-vous en ligne compte vraiment.
const RDV_SECTEURS = new Set(['garage', 'coiffure', 'auto_ecole', 'comptable', 'conseil', 'assurance', 'agence_immo', 'demenagement', 'restaurant']);
const DEVIS_GROUPES = new Set(['btp']);
const DEVIS_SECTEURS = new Set(['nettoyage', 'demenagement', 'location_materiel']);
const BUILDERS_GRATUITS = new Set(['Wix', 'Jimdo', 'e-monsite', 'Site123', 'Google Sites']);
const ANS_ANCIEN = 3;

// Déduit les besoins d'une fiche à partir de l'audit du site. Retourne les codes triés du plus important au moins important.
export function detectBesoins(p, now = new Date()) {
  const s = secteurById(p.secteur);
  const groupe = s?.groupe;
  const a = p.audit;
  const out = [];
  if (!p.site) out.push('pas_de_site');
  else if (!a || a.error) out.push('site_injoignable');
  else {
    if (!a.mobile) out.push('site_non_mobile');
    if (a.copyrightYear && now.getFullYear() - a.copyrightYear >= ANS_ANCIEN) out.push('site_ancien');
    else if (a.oldTech) out.push('site_ancien');
    if (!a.https) out.push('pas_https');
    if (a.loadMs && a.loadMs > 4000) out.push('site_lent');
    if (groupe === 'btp' && !a.realisations) out.push('pas_realisations');
    if (!a.contactForm) out.push('pas_formulaire');
    if ((DEVIS_GROUPES.has(groupe) || DEVIS_SECTEURS.has(p.secteur)) && !a.devisCta) out.push('pas_devis_en_ligne');
    if (p.secteur === 'agence_immo' && !a.estimation) out.push('pas_estimation');
    if (RDV_SECTEURS.has(p.secteur) && !a.booking) out.push('pas_rdv_en_ligne');
    if (!a.reviews) out.push('pas_avis');
    if (BUILDERS_GRATUITS.has(a.cms)) out.push('site_gratuit');
  }
  // CRM : seulement pour les structures qui ont une équipe (3 salariés et plus) ou l'immobilier, et si rien n'est détecté.
  const equipe = ['02', '03', '11', '12', '21', '22'].includes(p.effectif) || groupe === 'immo';
  if (equipe && !(a?.crm || []).length) out.push('pas_crm');
  return out.sort((x, y) => BESOINS[y].poids - BESOINS[x].poids);
}

export const besoinPrincipal = (besoins = []) => besoins.find((b) => BESOINS[b]?.mention) || besoins[0] || null;

// Offres à proposer, dans l'ordre d'importance des besoins.
export const offresPour = (besoins = []) => [...new Set(besoins.map((b) => BESOINS[b]?.offre).filter(Boolean))];

// ---------- Score ----------
const EFFECTIF_BONUS = { NN: 0, '00': 0, '01': 6, '02': 12, '03': 15, 11: 15, 12: 12, 21: 8, 22: 5 };

export function scoreProspect(p) {
  const besoins = p.besoins || [];
  let s = Math.min(55, besoins.reduce((t, b) => t + (BESOINS[b]?.poids || 0), 0));
  s += EFFECTIF_BONUS[p.effectif] ?? 5;
  if (p.email) s += p.email_source === 'site' ? 15 : 10;
  else if (p.telephone) s += 5;
  else s -= 25;
  if (p.site && !(p.audit?.error)) s += 5; // un site existe : le dirigeant est déjà sensible au digital
  return Math.max(0, Math.min(100, s));
}

export const temperature = (score) => (score >= 60 ? 'chaud' : score >= 35 ? 'tiede' : 'froid');

// ---------- Messages ----------

export const DEFAULT_SENDER = {
  nom: '',
  societe: 'SK Automation',
  fonction: 'Fondateur',
  telephone: '',
  site: '',
  email: '',
  appelant: '',
  base: '',
};

export function salutation(p) {
  const d = dirigeantSur(p.dirigeant);
  return d?.prenom && d?.nom ? `Bonjour ${d.prenom} ${d.nom},` : 'Bonjour,';
}

// « 0612345678 » → « 06 12 34 56 78 » : plus lisible, et plus humain qu'une suite de chiffres collés.
export const telLisible = (tel) => {
  const d = String(tel || '').replace(/[\s.-]/g, '');
  return /^0\d{9}$/.test(d) ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : String(tel || '').trim();
};

// Un numéro tapé dans la recherche, quelle que soit son écriture (+33 2 35…, 02.35…) : ses chiffres, ou null.
export const chiffresTel = (q) => {
  const d = String(q || '').replace(/\(0\)/g, '').replace(/[\s.()-]/g, '').replace(/^(?:\+|00)33/, '0');
  return /^\d{6,}$/.test(d) ? d : null;
};

export function signature(sender = DEFAULT_SENDER) {
  return [sender.nom, [sender.fonction, sender.societe].filter(Boolean).join(' · '), telLisible(sender.telephone), sender.site].filter(Boolean).join('\n');
}

export const OPT_OUT = "Si ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.";

// D'où vient l'adresse, quand elle sort d'une liste publique : dit une fois, juste après la phrase de désinscription.
// L'information est due à la personne (RGPD, article 14), et une source connue rassure.
const MENTION_SITE = 'Votre adresse figure sur votre site internet.';
const MENTIONS = [...new Set([...Object.values(SOURCES_PUBLIQUES).map((x) => x.mention), 'Votre adresse figure dans la liste publique des entreprises RGE.', MENTION_SITE])];
export function mentionSource(corps, p) {
  if (typeof corps !== 'string') return corps;
  // Adresse au nom d'une personne, lue sur le site : on le dit aussi. Une adresse contact@ n'est pas une donnée personnelle.
  const mention = SOURCES_PUBLIQUES[p?.sources_contact?.[String(p?.email || '').toLowerCase()]]?.mention
    || (p?.email_source === 'site' && p.email && !adresseGenerique(p.email) ? MENTION_SITE : null);
  let t = corps;
  for (const m of MENTIONS) if (m !== mention) t = t.replace(` ${m}`, '');
  if (!mention || t.includes(mention) || !t.includes(OPT_OUT)) return t;
  return t.replace(OPT_OUT, `${OPT_OUT} ${mention}`);
}

// Message pas encore parti dont la signature n'est plus celle de Réglages (écrit avant que tu renseignes ton nom, ou
// avant un changement de téléphone ou de site) : on remet le bloc de signature à jour, sans toucher au reste.
// Seulement le bloc produit par le QG (« Bonne journée, » suivi de la phrase de désinscription) : une signature
// écrite à la main, ailleurs dans le message, est laissée telle quelle.
export function resigner(corps, sender = DEFAULT_SENDER) {
  if (!sender.nom || typeof corps !== 'string') return corps;
  const paras = corps.split(/\n\s*\n/);
  const i = paras.findIndex((x) => x.startsWith('Bonne journée,'));
  if (i < 1 || !paras[i + 1]?.startsWith(OPT_OUT.slice(0, 30))) return corps;
  const bloc = `Bonne journée,\n${signature(sender)}`;
  if (paras[i] === bloc) return corps;
  paras[i] = bloc;
  return paras.join('\n\n');
}

// Question finale d'un premier e-mail : proposer un aperçu, facile à accepter, plutôt qu'un rendez-vous téléphonique.
// Les messages rédigés avant ce choix demandent encore « 15 minutes au téléphone » : leur question est remplacée au
// moment de partir, sans repayer l'IA. Le reste du message (l'accroche, le constat, la solution) ne bouge pas.
export const QUESTION_APERCU = 'Voulez-vous que je vous envoie un aperçu de ce que cela donnerait pour vous, sans engagement ?';
const DEMANDE_APPEL = /\b(?:10|15|20|30|dix|quinze|vingt|trente) (?:petites )?min(?:utes)?\b|au t[ée]l[ée]phone|\b(?:bref|court|petit|rapide)? ?(?:[ée]change|appel|cr[ée]neau|rendez-vous)\b|en (?:parler|discuter|[ée]changer)/i;
export function proposerApercu(corps) {
  if (typeof corps !== 'string') return corps;
  const paras = corps.split(/\n\s*\n/);
  const i = paras.findIndex((x) => x.startsWith('Bonne journée,'));
  if (i < 2) return corps;
  const para = paras[i - 1].trim();
  // Seule la dernière phrase change, et seulement si elle demande un appel (« Seriez-vous disponible… ? », « je vous propose… »).
  const phrases = para.match(/[^.?!]+[.?!]+/g) || [];
  const question = (phrases.at(-1) || '').trim();
  if (!(question.endsWith('?') || /je vous propose/i.test(question)) || !para.endsWith(question) || /aper[çc]u|maquette/i.test(para) || !DEMANDE_APPEL.test(question)) return corps;
  paras[i - 1] = [para.slice(0, -question.length).trim(), QUESTION_APERCU].filter(Boolean).join(' ');
  return paras.join('\n\n');
}

// Phrases d'accroche par besoin : constats prudents (« je n'ai pas trouvé » plutôt que « vous n'avez pas »).
const CONSTATS = {
  pas_de_site: (p, v) => `En cherchant une entreprise de ${v.metier} à ${p.ville || 'votre secteur'}, je suis tombé sur ${p.nom}, mais je n'ai pas trouvé de site internet à votre nom.`,
  site_injoignable: (p) => `J'ai voulu consulter le site de ${p.nom}, mais il ne s'affiche pas en ce moment.`,
  site_non_mobile: (p) => `J'ai consulté le site de ${p.nom} depuis mon téléphone : il s'affiche comme sur ordinateur, ce qui oblige à zoomer pour lire.`,
  site_ancien: (p) => `J'ai consulté le site de ${p.nom} : il semble ne pas avoir été mis à jour depuis plusieurs années.`,
  pas_https: (p) => `En ouvrant le site de ${p.nom}, mon navigateur l'a signalé comme « non sécurisé », ce qui peut faire fuir certains visiteurs.`,
  site_lent: (p) => `J'ai consulté le site de ${p.nom} : il met un peu de temps à s'afficher, surtout sur téléphone.`,
  pas_realisations: (p, v) => `J'ai consulté le site de ${p.nom} et je n'y ai pas vu de photos de vos ${v.projets}, alors que c'est souvent ce que les clients regardent en premier.`,
  pas_formulaire: (p) => `J'ai consulté le site de ${p.nom} : il n'y a pas de formulaire pour vous laisser une demande, seulement vos coordonnées.`,
  pas_devis_en_ligne: (p) => `J'ai consulté le site de ${p.nom} : un visiteur qui veut un devis doit vous appeler ou vous écrire, il ne peut pas faire sa demande en ligne.`,
  pas_estimation: (p) => `J'ai consulté le site de ${p.nom} : je n'y ai pas trouvé de demande d'estimation en ligne, qui est souvent la première porte d'entrée des vendeurs.`,
  pas_rdv_en_ligne: (p) => `J'ai consulté le site de ${p.nom} : pour prendre rendez-vous, il faut vous appeler.`,
  pas_crm: (p, v) => `Je m'intéresse aux entreprises de ${v.metier} comme ${p.nom}, où le suivi de ${v.clients} repose souvent sur des tableurs et des carnets.`,
};

const SOLUTIONS = {
  site: (v) => `Chez SK Automation, nous créons des sites clairs et rapides sur téléphone, qui mettent en avant vos ${v.projets} et transforment les visites en demandes de contact.`,
  automation: () => `Chez SK Automation, nous mettons en place des automatisations simples : chaque demande arrive au bon endroit, reçoit une réponse immédiate, et les relances partent toutes seules.`,
  crm: (v) => `Chez SK Automation, nous installons des CRM simples où retrouver ${v.clients}, vos devis et vos relances au même endroit.`,
};

const OBJETS = {
  site: (p) => `Le site de ${p.nom}`,
  automation: (p) => `Les demandes de contact de ${p.nom}`,
  crm: (p) => `Le suivi client chez ${p.nom}`,
};

// Message de secours (sans IA) : 3 courts paragraphes + appel à l'action + signature + désinscription.
export function buildMessage(p, sender = DEFAULT_SENDER) {
  const v = secteurById(p.secteur)?.vocab || { metier: 'votre activité', clients: 'vos clients', projets: 'réalisations' };
  const b = besoinPrincipal(p.besoins) || 'pas_crm';
  const offre = BESOINS[b]?.offre || 'automation';
  const corps = [
    salutation(p),
    CONSTATS[b] ? CONSTATS[b](p, v) : CONSTATS.pas_crm(p, v),
    SOLUTIONS[offre](v),
    'Voulez-vous que je vous envoie un aperçu de ce que cela donnerait pour vous ? Quelques captures, sans engagement : vous jugerez sur pièce.',
    `Bonne journée,\n${signature(sender)}`,
    OPT_OUT,
  ].join('\n\n');
  return { objet: OBJETS[offre](p), corps, besoin_principal: b, offre };
}

// ---------- Relances ----------
export const RELANCE_JOURS = [4, 10]; // J+4 puis J+10 après le premier envoi
export const STOP_APRES_JOURS = 17;

// lien : adresse de l'aperçu préparé pour cette entreprise (server/apercu.js). Sans lien, on propose de le préparer.
export function relanceText(p, n, sender = DEFAULT_SENDER, { lien = null } = {}) {
  const le = p.date_envoi ? ` du ${new Date(p.date_envoi).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' })}` : '';
  const textes = lien ? [
    `Je me permets de revenir vers vous au sujet de mon message${le}.\n\nPlutôt que de longues explications, j'ai préparé une page qui montre ce que cela donnerait pour ${p.nom}. Vous pouvez la regarder et l'essayer sur votre téléphone, sans rien installer :\n${lien}\n\nDites-moi ce que vous en pensez, même en deux mots : il suffit de répondre à cet e-mail.`,
    `Dernier petit message de ma part : si le moment n'est pas le bon, aucun souci, je ne vous relancerai plus.\n\nL'aperçu préparé pour ${p.nom} reste en ligne si vous voulez y jeter un œil :\n${lien}\n\nEt si le sujet vous intéresse plus tard, il vous suffit de répondre à cet e-mail.`,
  ] : [
    `Je me permets de revenir vers vous au sujet de mon message${le}. Avez-vous eu le temps d'y jeter un œil ?\n\nSi vous voulez, je vous prépare un aperçu de ce que cela donnerait pour vous : il suffit de répondre « oui » à cet e-mail.`,
    `Dernier petit message de ma part : si le moment n'est pas le bon, aucun souci, je ne vous relancerai plus.\n\nEt si le sujet vous intéresse plus tard, il vous suffit de répondre à cet e-mail.`,
  ];
  return [salutation(p), textes[Math.min(n, textes.length) - 1], `Bonne journée,\n${signature(sender)}`].join('\n\n');
}

// Numéro de la prochaine relance due (1 ou 2), ou 0.
function joursDepuisDerniereRelance(p, now) {
  const d = (p.relances || []).at(-1)?.date;
  return d ? (now - new Date(d)) / 86400000 : Infinity;
}

// Un « mon message du 22 décembre » relancé des mois plus tard n'a plus de sens : passé 30 jours sans relance (boîte
// arrêtée, longue pause), on n'insiste pas, la conversation passe en fin de séquence. Une absence annoncée ne compte pas.
export const RELANCE_PERIMEE_JOURS = 30;
const dernierMessage = (p) => Math.max(new Date(p.date_envoi || 0).getTime(), ...(p.relances || []).map((r) => new Date(r.date).getTime() || 0));
const reprise = (p) => new Date(p.pas_avant || 0).getTime();
export function relancePerimee(p, now = new Date()) {
  return ['envoye', 'relance'].includes(p.statut) && !!p.date_envoi && !p.a_repondu && (p.relances || []).length < RELANCE_JOURS.length
    && now - Math.max(dernierMessage(p), reprise(p)) > RELANCE_PERIMEE_JOURS * 86400000;
}
export function relanceDue(p, now = new Date()) {
  // relance_suspendue : le site trouvé n'était sans doute pas celui de l'entreprise, tu dois trancher sur la fiche.
  if (!['envoye', 'relance'].includes(p.statut) || !p.date_envoi || p.a_repondu || p.relance_suspendue || relancePerimee(p, now)) return 0;
  const n = (p.relances || []).length;
  if (n >= RELANCE_JOURS.length) return 0;
  const jours = (now - new Date(p.date_envoi)) / 86400000;
  if (jours < RELANCE_JOURS[n]) return 0;
  // Après une pause (vacances, arrêt de sécurité), les relances ne s'enchaînent pas : l'écart prévu est respecté.
  if (n && joursDepuisDerniereRelance(p, now) < RELANCE_JOURS[n] - RELANCE_JOURS[n - 1]) return 0;
  return n + 1;
}

// Plus de réponse après la dernière relance : on arrête.
export function doitStopper(p, now = new Date()) {
  return ['envoye', 'relance'].includes(p.statut) && !p.a_repondu && (p.relances || []).length >= RELANCE_JOURS.length
    && (now - new Date(p.date_envoi)) / 86400000 >= STOP_APRES_JOURS
    // Absent annoncé après la dernière relance : on lui laisse le temps de répondre à son retour.
    && (now - reprise(p)) / 86400000 >= STOP_APRES_JOURS - RELANCE_JOURS.at(-1)
    && joursDepuisDerniereRelance(p, now) >= STOP_APRES_JOURS - RELANCE_JOURS.at(-1);
}

// ---------- Script d'appel (prospects sans e-mail, ou restés sans réponse à nos e-mails) ----------
// Les artisans reçoivent beaucoup d'appels d'arnaques : le script s'appuie sur un premier contact écrit quand il y en
// a un, dit tout de suite qui on est et d'où, ne parle jamais de prix au téléphone et propose de passer en personne.
// Trois cas : déjà écrit sans réponse (fin de séquence ou autre), e-mail revenu, jamais contacté.
const siteAffichable = (site) => (/\./.test(site || '') ? String(site).replace(/^https?:\/\//, '').replace(/\/$/, '') : '');

// lien : son aperçu est prêt à être envoyé pendant l'appel (SMS ou e-mail).
export function callScript(p, sender = DEFAULT_SENDER, { lien = null } = {}) {
  const v = secteurById(p.secteur)?.vocab || { metier: 'votre activité', clients: 'vos clients', projets: 'réalisations' };
  const b = besoinPrincipal(p.besoins);
  const d = dirigeantSur(p.dirigeant);
  const qui = p.demande_site?.nom || (d ? `${d.prenom} ${d.nom}` : 'le ou la responsable');
  const moi = (sender.appelant || sender.nom || '').trim().split(/\s+/)[0] || '[ton prénom]';
  const ou = sender.base ? `, on est basés à ${sender.base}` : '';
  const site = siteAffichable(sender.site);
  const constat = CONSTATS[b] ? CONSTATS[b](p, v).replace(/^J'ai consulté/, "J'ai regardé") : `J'ai regardé ce que ${p.nom} montre en ligne, et je pense qu'il y a des choses simples à améliorer.`;
  const revenu = !!(p.bounce || p.adresse_hors);
  const ecrit = !!(p.fin_sequence || p.date_envoi);
  const rappel = p.rappel_demande; const vu = p.apercu?.premiere_vue; const joint = (p.appels || []).some((a) => a.resultat === 'rappeler');
  const site_ = p.demande_site && !(p.appels || []).some((a) => a.date > p.demande_site.date && a.resultat !== 'injoignable') ? p.demande_site : null;
  const cas = site_ ? 'site' : rappel ? 'demande' : joint ? 'suite' : p.a_repondu ? 'repondu' : vu ? 'vu' : revenu ? 'revenu' : ecrit ? 'ecrit' : 'froid';
  const ouverture = {
    site: `« Vous nous avez laissé une demande sur notre site${site_?.besoin ? ` (« ${site_.besoin} »)` : ''}, merci. C'est un bon moment pour en parler ? »\nPuis : « Racontez-moi ce qui vous a donné envie de nous écrire. » et l'écouter jusqu'au bout.${site_?.message ? `\nSon message : « ${site_.message} »` : ''}`,
    demande: `« Vous avez demandé à être rappelé après avoir regardé l'aperçu qu'on a préparé pour ${p.nom}. C'est un bon moment ? »\nPuis : « Qu'est-ce qui vous a plu, et qu'est-ce que vous changeriez ? »`,
    suite: `« On s'était parlé il y a quelques jours et vous m'aviez dit de vous rappeler. C'est un bon moment ? »`,
    repondu: `« Vous avez répondu à notre e-mail au sujet de votre site, merci. Je préférais vous appeler, c'est plus simple de vive voix : c'est un bon moment ? »`,
    vu: `« On vous a envoyé une page qui montre ce que donnerait votre site. Vous avez eu le temps d'y jeter un œil ? »\n• Oui → « Qu'est-ce que vous en avez pensé ? » puis l'écouter jusqu'au bout.\n• Non → « Pas de souci, je vous la renvoie pendant qu'on parle, elle s'ouvre sur le téléphone. »`,
    ecrit: `« Je vous ai écrit${p.fin_sequence ? ' il y a quelques semaines' : ' récemment'}${p.objet ? ` (« ${p.objet} »)` : ''} au sujet de votre site. Je me permets d'appeler pour en parler de vive voix, ça prend deux minutes : c'est un bon moment ? »`,
    revenu: `« J'ai essayé de vous écrire au sujet de votre site, mais mon e-mail m'est revenu : l'adresse ne doit plus fonctionner. Du coup je vous appelle directement, ça prend deux minutes : c'est un bon moment ? »`,
    froid: `« On fait des sites et des outils pour les entreprises de ${v.metier} du coin. Je ne vous appelle pas pour vous vendre quelque chose au téléphone : j'ai regardé ${p.nom} en ligne et j'ai remarqué un point précis. Je peux vous le dire en deux minutes ? »`,
  }[cas];
  return [
    `Avant d'appeler\n• Numéro visible (jamais masqué), toujours le même.\n• Aucun prix au téléphone : le but est seulement d'obtenir un rendez-vous.`,
    `1. Présentation (15 s)\n« Bonjour, ${moi}, de ${sender.societe}${ou}. Je souhaiterais parler à ${qui}, s'il vous plaît. »\nPuis, avec la bonne personne :\n${ouverture}`,
    `2. Ce que j'ai vu\n« ${constat} »`,
    `3. Deux questions\n• Aujourd'hui, comment vos nouveaux clients vous trouvent-ils ?\n• Qu'est-ce qui vous prend le plus de temps chaque semaine, à côté de votre métier ?`,
    lien
      ? `4. Proposition\n« J'ai préparé une page qui montre ce que ça donnerait pour ${p.nom}. Je vous l'envoie tout de suite, par SMS ou par e-mail ? » → bouton « Envoyer l'aperçu », pendant l'appel.\n« Vous la regardez tranquillement, et on en reparle dix minutes. Plutôt mardi ou jeudi ? »`
      : `4. Proposition\n« Je peux passer vous montrer ce que ça donnerait chez vous, 10 minutes, sans engagement. Ou je vous l'envoie par écrit avec des captures, comme vous préférez. Plutôt mardi ou jeudi ? »`,
    `5. S'il se méfie (« c'est une arnaque ? », « où avez-vous eu mon numéro ? »)\n« Je comprends, vous devez recevoir beaucoup d'appels de ce genre. Votre numéro est sur votre fiche publique. ${site ? `Vous pouvez regarder qui on est sur ${site}, ` : 'On est une vraie entreprise, immatriculée, '}et je ne vous demanderai jamais de payer quoi que ce soit au téléphone : tout passe par un devis écrit. »`,
    `6. S'il demande le prix\n« Ça dépend vraiment de ce dont vous avez besoin. Je préfère vous montrer d'abord, puis vous envoyer un devis écrit. Rien n'est à payer avant signature. »`,
    ['froid', 'revenu', 'vu'].includes(cas)
      ? `7. Si « pas le temps » / « pas intéressé »\n« Pas de souci. Je peux vous envoyer un message de 5 lignes, pour que vous le lisiez quand vous aurez un moment ? » → noter l'adresse e-mail (ou le portable pour un SMS).`
      : `7. Si « pas le temps » / « pas intéressé »\n« Je comprends, je ne vous relancerai pas. Si le sujet revient plus tard, il vous suffit de répondre à mon e-mail. » → « Pas intéressé ».`,
  ].join('\n\n');
}

// ---------- Validateur ----------
const SPAM_ERR = /cliquez ici|offre exceptionnelle|derni[èe]re chance|!!|100\s?%\s?garanti|argent facile|sans engagement et gratuit/i;
const SPAM_WARN = /\bgratuit|\bpromo|urgent|garanti|incroyable|r[ée]volutionnaire|n[°o]\s?1\b|leader/i;
// Mots entiers seulement, lettres accentuées comprises : « vous êtes », « boîtes » ou « côtes » ne sont pas du tutoiement.
// « ton » après un déterminant (« le ton », « votre ton ») est le nom commun, pas le possessif.
const TUTOIEMENT = /(?<![\p{L}\p{N}])(?:tu|toi|ta|tes|t['’]as|t['’]es|(?<!(?:^|[^\p{L}])(?:le|un|ce|du|au|votre|notre|son|mon|leur|quel|bon|même)\s)ton)(?![\p{L}\p{N}])/iu;
const PLACEHOLDER = /\{\{|\}\}|\[(?:pr[ée]nom|nom|entreprise|soci[ée]t[ée]|ville|secteur|lien)[^\]]*\]|XXX|lorem ipsum/i;
const AFFIRMATION_ABSENCE = /vous n'avez (?:pas|aucun)(?: de)? site/i;

const words = (t) => (t || '').split(/\s+/).filter(Boolean).length;
const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[’']/g, "'").replace(/\s+/g, ' ');

// Mots trop courants pour prouver qu'un message parle bien de cette entreprise-là (formes juridiques, métiers, hébergeurs).
const MOTS_COURANTS = new Set(('sarl sas sasu eurl sci scp selarl selas snc scop ste societe entreprise entreprises etablissement etablissements ets '
  + 'groupe cabinet agence agences association compagnie cie holding france services service conseil conseils immobilier immobiliere travaux '
  + 'batiment renovation expertise comptable comptables gestion etudes maison atelier garage centre and the les des aux pour par sur chez '
  + 'asso gouv wixsite jimdofree jimdosite wordpress webnode business site sites google eatbu').split(' '));
const motsDe = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);

// Par quels mots un message peut-il nommer l'entreprise ? Son nom d'usage, sa raison sociale ou le nom de son site
// (« BETA » pour beta-ingenierie-exemple.fr) : on cite souvent la marque, rarement la raison sociale entière.
export function motsDuNom(p) {
  let hote = p.audit?.domain || '';
  if (!hote) { try { hote = new URL(p.site).hostname; } catch { /* pas de site */ } }
  const parties = String(hote).replace(/^www\./, '').split('.');
  const marque = parties.length >= 2 ? parties[parties.length - 2] : parties[0];
  const mots = [...motsDe(p.nom), ...motsDe(p.raison_sociale), ...motsDe(marque).filter((m) => m.length >= 4)];
  const utiles = [...new Set(mots.filter((m) => m.length >= 3 && !MOTS_COURANTS.has(m)))];
  // Nom fait de mots courants ou d'un sigle (« Q.z.i. ») : faute de mieux, le premier mot du nom tel quel.
  return utiles.length ? utiles : [norm(p.nom).trim().split(' ')[0]].filter(Boolean);
}
const citeMot = (texte, mot) => new RegExp(`(?<![a-z0-9])${mot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(texte);

// Contrôles que tu peux lever en approuvant « quand même » : ils portent sur le style. Les autres protègent l'envoi
// lui-même (adresse, liste d'opposition, désinscription, champ oublié, signature) et ne se lèvent jamais.
export const DEROGEABLES = new Set(['objet', 'longueur', 'vouvoiement', 'nom', 'spam', 'liens', 'lien_etranger', 'prudence', 'domaine_email']);

// Le détail cité vient-il vraiment du site ? (au moins 60 % de ses mots significatifs s'y retrouvent)
export function groundedIn(detail, text) {
  if (!detail) return false;
  const hay = norm(text);
  const toks = norm(detail).split(/[^a-z0-9]+/).filter((t) => t.length > 3);
  if (!toks.length) return false;
  return toks.filter((t) => hay.includes(t)).length / toks.length >= 0.6;
}

// Adresse à laquelle on peut écrire : ni revenue en erreur, ni étrangère à l'entreprise. rdv_revenu : celle d'où est revenue
// une confirmation de RDV (à part de « bounce », qui ne parle que des e-mails de prospection et peut arrêter l'autopilote).
export const adresseSure = (p) => (p.email && !p.bounce && !p.adresse_hors && p.email.toLowerCase() !== p.rdv_revenu ? p.email : '');

// Demande laissée sur notre site, à laquelle personne n'a encore donné suite (ni appel, ni visite, ni e-mail).
export const demandeOuverte = (p) => {
  const d = p?.demande_site;
  if (!d) return false;
  const apres = (x) => !!x && x > d.date;
  return !apres(p.suite_le) && ![...(p.appels || []).filter((a) => a.resultat !== 'mauvais_numero'), ...(p.visites || [])].some((x) => apres(x.date));
};

// Écartées seulement parce qu'on n'a pas pu les joindre : on peut encore aller les voir.
export const ECARTS_SANS_CONTACT = /^(Aucun e-mail ni téléphone|Mauvais numéro|Injoignable)/;

export { adresseValide };

// Adresses web citées qui ne sont ni à l'entreprise ni à nous. Le texte est rédigé à partir du site du prospect : une
// adresse glissée là pour être recopiée ne doit pas partir sous notre nom. Permis : son site, son domaine e-mail, le
// nôtre, et un nom d'entreprise qui est lui-même une adresse (« renov.fr »).
const hoteDe = (u) => { const a = adresseWeb(u); return a ? new URL(a).hostname : ''; };
const adressesEtrangeres = (texte, p, sender) => domainesEtrangers(texte, [p.audit?.domain, hoteDe(p.site), String(p.email || '').split('@')[1],
  hoteDe(sender?.site), String(sender?.email || '').split('@')[1], ...domainesCites(`${p.nom || ''} ${p.raison_sociale || ''}`)]);
export function validateMessage({ objet, corps }, p, { sender = DEFAULT_SENDER, opposition = [] } = {}) {
  const checks = [];
  const add = (id, ok, label, severity = 'error') => checks.push({ id, ok: !!ok, label, severity });
  const body = corps || '';
  const sansSignature = body.split(/\n\s*\n/).filter((para) => !(sender.nom && para.includes(sender.nom)) && !para.includes(OPT_OUT.slice(0, 30))).join('\n');
  const n = words(body);

  add('destinataire', !!p.email, p.email ? `Destinataire : ${p.email}` : 'Aucune adresse e-mail (passer en « À appeler » ou en saisir une)');
  if (p.email && !adresseValide(p.email)) add('adresse_forme', false, `« ${p.email} » n'est pas une adresse e-mail complète : corrige-la (exemple : contact@entreprise.fr)`);
  const domaine = (p.email || '').split('@')[1];
  add('opposition', !opposition.some((o) => o === p.email || o === domaine), "Adresse absente de la liste d'opposition");
  if (p.email) {
    add('prestataire', !estPrestataire(p.email), estPrestataire(p.email)
      ? `Adresse d'un prestataire du site (${domaineEmail(p.email)}), pas de l'entreprise : chercher la bonne adresse ou passer en « À appeler »`
      : "Adresse de l'entreprise, pas d'un prestataire du site");
    // Adresse d'exemple, de médiateur, de service ou mal tapée : jamais celle de l'entreprise, quoi qu'on approuve.
    const hors = adresseHorsEntreprise(p.email);
    add('adresse', !hors, hors
      ? `${p.email} : ${RAISONS_HORS_ENTREPRISE[hors]}. Corrige l'adresse sur la fiche ou passe-la en « À appeler »`
      : "Adresse plausible pour l'entreprise");
    // Adresse trouvée sur le site mais sur un autre domaine que celui du site : souvent une autre agence du groupe, un
    // partenaire ou un tiers. Deux des quatre premiers e-mails revenus étaient dans ce cas. Bloque l'envoi tant que tu
    // n'as pas confirmé (« Approuver quand même ») ou corrigé l'adresse ; une adresse saisie à la main passe.
    // Boîte gratuite (gmail…) sans rapport visible avec l'entreprise : relecture avant l'envoi, jamais d'approbation seule.
    if (p.email_source === 'site' && FREE_MAIL.test(p.email) && !hors) {
      const sienne = adresseRessemble(p.email, p);
      add('adresse_gratuite', sienne, sienne
        ? "Adresse de messagerie au nom de l'entreprise ou de son dirigeant"
        : `${p.email}, trouvée sur le site, ne rappelle ni l'entreprise ni son dirigeant : vérifie que c'est bien la sienne`, 'warning');
    }
    const siteDomaine = p.audit?.domain || (() => { try { return new URL(p.site).hostname.replace(/^www\./, ''); } catch { return null; } })();
    if (p.email_source === 'site' && siteDomaine && !FREE_MAIL.test(p.email) && !estPrestataire(p.email) && !hors) {
      add('domaine_email', memeEntreprise(p.email, siteDomaine), memeEntreprise(p.email, siteDomaine)
        ? `Adresse sur le domaine du site (${siteDomaine})`
        : `Adresse hors du site de l'entreprise (${domaineEmail(p.email)} ≠ ${siteDomaine}) : vérifie que c'est bien la sienne avant d'approuver`);
    }
  }
  // Site attribué par la recherche : si ce n'est pas celui de cette entreprise, l'adresse et le message visent quelqu'un
  // d'autre. « Approuver quand même » ne lève pas ce point : il faut confirmer le site sur la fiche, ou le corriger.
  if (p.site && p.audit && !p.audit.error && p.site_source !== 'manuel') {
    const douteux = siteDouteux(p);
    add('site', !douteux, douteux
      ? `Le site trouvé (${p.audit.domain}) n'est sans doute pas celui de cette entreprise : sur la fiche, confirme « C'est bien son site », corrige le site, ou écarte la fiche (« Mauvais site associé »)`
      : `Site reconnu comme celui de l'entreprise (${p.audit.domain})`);
  }
  add('objet_absent', !!String(objet || '').trim(), 'Objet présent');
  if (String(objet || '').trim()) add('objet', objet.length <= 70 && objet !== objet.toUpperCase(), 'Objet court (70 caractères max), pas en majuscules');
  add('longueur', n >= 50 && n <= 170, `Longueur : ${n} mots (50 à 170)`);
  add('vouvoiement', !TUTOIEMENT.test(body), 'Vouvoiement');
  add('placeholder', !PLACEHOLDER.test(`${objet} ${body}`), 'Aucun champ à compléter oublié ([Prénom], {{…}})');
  // Cité dans l'objet ou dans le corps, sous son nom, sa raison sociale ou sa marque (nom du site).
  const texte = norm(`${objet || ''}\n${body}`);
  const dir = dirigeantSur(p.dirigeant);
  add('nom', motsDuNom(p).some((m) => citeMot(texte, m)) || (dir?.nom && texte.includes(norm(dir.nom))), "Le nom de l'entreprise ou du dirigeant est cité");
  add('signature', !!sender.nom && body.includes(sender.nom), sender.nom ? `Signature (${sender.nom})` : 'Signature : renseigne ton nom dans Réglages');
  // Refus noté au registre national : jamais de message automatique. Reste possible à la main si c'est elle qui t'a contacté.
  if (p.opposition_prospection) add('registre', false, "Cette entreprise refuse la prospection (registre national) : n'écris que si c'est elle qui t'a contacté", 'warning');
  add('optout', /stop|ne (?:plus )?(?:vous )?(?:recevoir|écrire|écrirai)|désinscri/i.test(body), 'Possibilité de ne plus être contacté (RGPD)');
  add('spam', !SPAM_ERR.test(`${objet} ${body}`), 'Aucune formule de spam (« cliquez ici », « !! »…)');
  add('spam_doux', !SPAM_WARN.test(`${objet} ${body}`), 'Pas de mots qui déclenchent les filtres (gratuit, promo, urgent…)', 'warning');
  add('liens', (body.match(/https?:\/\//g) || []).length <= 1, 'Un lien au plus');
  const etrangers = adressesEtrangeres(`${objet || ''}\n${body}`, p, sender);
  add('lien_etranger', !etrangers.length, etrangers.length
    ? `Adresse web étrangère à l'entreprise dans le message (${etrangers.slice(0, 2).join(', ')}) : à retirer`
    : "Aucune adresse web étrangère à l'entreprise");
  add('prudence', !(AFFIRMATION_ABSENCE.test(body)), "Pas d'affirmation invérifiable (« vous n'avez pas de site » → « je n'ai pas trouvé »)");
  const chiffres = sansSignature.match(/\d+\s?%|\d{2,}\s?(?:€|euros|clients|visiteurs|demandes)/gi);
  add('chiffres', !chiffres, chiffres ? `Chiffre à vérifier : ${chiffres.slice(0, 2).join(', ')}` : 'Aucun chiffre non vérifié', 'warning');
  if (p.accroche_detail) {
    add('ancrage', groundedIn(p.accroche_detail, p.audit?.excerpt), `Détail cité retrouvé sur le site : « ${p.accroche_detail.slice(0, 80)} »`, 'warning');
  }
  // Points de style que tu as levés en approuvant « quand même » : ils restent affichés, mais ne bloquent plus l'envoi.
  const leves = new Set((p.derogations || []).filter((id) => DEROGEABLES.has(id)));
  const rates = checks.filter((c) => !c.ok && c.severity === 'error');
  const errors = rates.filter((c) => !leves.has(c.id));
  return {
    ok: errors.length === 0,
    checks,
    errors: errors.map((c) => c.label),
    warnings: checks.filter((c) => !c.ok && c.severity === 'warning').map((c) => c.label),
    // Ce qui empêche l'envoi quoi qu'il arrive, ce qu'un « approuver quand même » peut lever, ce qui l'a déjà été.
    fermes: errors.filter((c) => !DEROGEABLES.has(c.id)).map((c) => c.label),
    derogeables: errors.filter((c) => DEROGEABLES.has(c.id)).map((c) => c.id),
    leves: rates.filter((c) => leves.has(c.id)).map((c) => c.label),
  };
}

// ---------- Réponse à un prospect envoyée par Inès ----------
// Ce qu'Inès peut envoyer seule (après ton délai de veto) : court, vouvoyé, signé, sans champ oublié ; aucun montant qui
// ne figure pas mot pour mot dans tes prix, aucun lien, site, adresse ou numéro autre que les nôtres, aucun engagement
// (cadeau, remise, accord, garantie, délai), et aucun jour ni heure précis si tu n'as pas donné tes disponibilités
// (Réglages). Le texte vient d'une IA qui a lu l'e-mail du prospect : il est contrôlé comme s'il pouvait avoir été dicté
// par lui. Retourne la liste des problèmes ; vide : envoyable.
const JOUR_HEURE = /(?<![\p{L}])(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain)(?![\p{L}])|\b\d{1,2}\s?h(?:\s?\d{2})?\b|\b\d{1,2}:\d{2}\b/iu;
const GRAND_NOMBRE = /\d[\d\s.,]*\d/g;
const ENGAGEMENT = /(?<![\p{L}])(?:offert\p{L}*|(?:vous|leur) offr\p{L}*|offrons|gratuit\p{L}*|gracieu\p{L}*|cadeau\p{L}*|sans frais|[àa] nos frais|remise|r[ée]duction|rabais|ristourne|geste commercial|promo\p{L}*|rembours\p{L}*|confirm(?:e|ons|é|ée|ées|és)|garanti\p{L}*|(?:je m['’]|nous nous )engage\p{L}*|(?<!sans )engagements?|d['’]accord|accord ferme|(?:nous )?acceptons|j['’]accepte|validons|je valide|contrat\p{L}*|bon de commande|exclusivit[ée]|p[ée]nalit[ée]\p{L}*)(?![\p{L}])/iu;
const DELAI_PROMIS = /(?<![\p{L}])(?:en|sous|d['’]ici|dans(?: les?)?)\s+(?:moins d['’]?e?\s?)?(?:\d+|une?|deux|trois|quatre|cinq|six|sept|huit|dix|quinze)\s+(?:h|heures?|jours?|semaines?|mois)(?![\p{L}])/iu;
const DOMAINE = /[\p{L}\d-]{2,}\.[a-z]{2,24}(?![\p{L}])|(?<![\p{L}])point (?:fr|com|net|org|eu|io|co)(?![\p{L}])/iu;
// lien : l'aperçu de ce prospect, seul lien autorisé dans une réponse automatique. sender : ta signature et ton numéro.
export function controleReponse(texte, { prix = {}, disponibilites = '', nom = '', lien = '', sender = null } = {}) {
  const entier = String(texte || '');
  // L'aperçu exact, seul dans sa phrase : « lien.exemple.com » ou « lien/autre » ne sont pas notre aperçu.
  const sansLien = lien ? entier.replace(new RegExp(String.raw`(?<![^\s(«])${lien.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[.,;:!?)»]*(?:\s|$))`, 'g'), ' ') : entier;
  // Ta signature exacte (numéro et site compris) ne compte pas comme un numéro ou un lien ajouté.
  const lignes = new Set((sender ? signature(sender) : '').split('\n').map((l) => norm(l).trim()).filter(Boolean));
  const t = sansLien.split('\n').filter((l) => !lignes.has(norm(l).trim())).join('\n');
  const pb = [];
  const n = words(sansLien);
  if (n < 20 || n > 140) pb.push(`longueur (${n} mots)`);
  if (TUTOIEMENT.test(t)) pb.push('tutoiement');
  if (PLACEHOLDER.test(t) || /\[[^\]\n]{2,40}\]/.test(t)) pb.push('champ à compléter');
  if (/https?:|www\.|:\/\//i.test(t) || DOMAINE.test(t) || /@/.test(t)) pb.push('lien');
  if (SPAM_ERR.test(t)) pb.push('formule commerciale');
  // Numéros : seulement le tien. Retirés ensuite, pour ne pas les prendre pour des montants.
  const monNumero = String(sender?.telephone || '').replace(/\D/g, '');
  let reste = t;
  for (const m of t.match(/(?:\+33\s?(?:\(0\)\s?)?|0)[1-9](?:[\s.-]?\d{2}){4}(?!\d)/g) || []) {
    if (!monNumero || m.replace(/\(0\)/, '').replace(/\D/g, '').replace(/^33/, '0') !== monNumero) pb.push('numéro de téléphone');
    reste = reste.replace(m, ' ');
  }
  // Montants : seulement tes prix, recopiés mot pour mot (« à partir de », « HT », « par mois » compris) ; pas d'autre
  // nombre à trois chiffres, pas de pourcentage, pas de prix en toutes lettres.
  const tarifs = Object.values(prix || {}).map((v) => norm(v).replace(/\s+/g, ' ').trim()).filter((v) => /\d/.test(v)).sort((a, b) => b.length - a.length);
  const horsTarifs = tarifs.reduce((x, v) => x.replace(new RegExp(String.raw`(?<![\d\p{L}])(?<!\d[\s.,])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\d\p{L}])(?!\s*k)`, 'gu'), ' ; '), norm(reste).replace(/\s+/g, ' '));
  if (/%|pour cent|€|(?<![\p{L}])(?:euros?|eur|ht|ttc)(?![\p{L}])/iu.test(horsTarifs) || (horsTarifs.match(GRAND_NOMBRE) || []).some((x) => x.replace(/\D/g, '').length >= 3)) pb.push('prix');
  if (ENGAGEMENT.test(reste)) pb.push('engagement');
  if (DELAI_PROMIS.test(reste)) pb.push('délai promis');
  if (!String(disponibilites || '').trim() && JOUR_HEURE.test(t)) pb.push('créneau précis');
  if (nom && !entier.includes(nom.split(' ')[0])) pb.push('signature');
  return [...new Set(pb)];
}

// ---------- Retours de relecture ----------
export const RAISONS_ECART = [
  'Pas la bonne cible (trop petit, trop gros, hors secteur)',
  'Déjà bien équipé (site récent, outils en place)',
  'Mauvais site associé',
  'Entreprise fermée ou en sommeil',
  'Déjà client ou déjà en contact',
  'Autre',
];

export const RAISONS_MODIF = [
  'Trop long',
  'Trop commercial',
  'Mauvais besoin mis en avant',
  'Détail inexact',
  'Ton pas naturel',
  'Autre',
];

export { OFFRES };

// ---------- Canal ----------
// Le plus adapté pour chaque entreprise : e-mail (B2B, le plus accepté), sinon SMS sur un portable, sinon appel.
export const isMobile = (tel) => /^0[67]/.test((tel || '').replace(/\s/g, ''));

export function chooseCanal(p, { smsEnabled = false } = {}) {
  if (p.email) return 'email';
  if (smsEnabled && (p.phones || []).some(isMobile)) return 'sms';
  return 'appel';
}

export const mobileOf = (p) => (p.phones || []).find(isMobile) || null;

// SMS : court (2 SMS au plus), identité de l'expéditeur, « STOP » obligatoire.
export const SMS_MAX = 300;

export function buildSms(p, sender = DEFAULT_SENDER) {
  const v = secteurById(p.secteur)?.vocab || { metier: 'votre activité', projets: 'réalisations' };
  const b = besoinPrincipal(p.besoins);
  const offre = BESOINS[b]?.offre || 'site';
  const d = dirigeantSur(p.dirigeant);
  const qui = d?.prenom ? `Bonjour ${d.prenom} ${d.nom}` : 'Bonjour';
  const constat = {
    site: b === 'pas_de_site' ? `je n'ai pas trouvé de site pour ${p.nom}` : `j'ai vu le site de ${p.nom}`,
    automation: `j'ai vu le site de ${p.nom}`,
    crm: `j'accompagne des entreprises de ${v.metier} comme ${p.nom}`,
  }[offre];
  const propo = { site: 'nous créons des sites qui ramènent des demandes de devis', automation: 'nous automatisons les demandes et relances clients', crm: 'nous installons des outils simples de suivi client' }[offre];
  return `${qui}, ${sender.nom || 'SK Automation'} de ${sender.societe} : ${constat}, ${propo}. 15 min pour en parler ? Répondez OUI et je vous appelle. STOP pour ne plus recevoir.`;
}

export function validateSms(text, p, { sender = DEFAULT_SENDER, opposition = [] } = {}) {
  const checks = [];
  const add = (id, ok, label, severity = 'error') => checks.push({ id, ok: !!ok, label, severity });
  const mob = mobileOf(p);
  add('destinataire', !!mob, mob ? `Portable : ${mob}` : 'Aucun numéro de portable');
  add('opposition', !opposition.includes((mob || '').replace(/\s/g, '')), "Numéro absent de la liste d'opposition");
  add('longueur', text && text.length <= SMS_MAX, `Longueur : ${(text || '').length} caractères (${SMS_MAX} max)`);
  add('stop', /\bSTOP\b/.test(text || ''), 'Mention « STOP » (obligatoire)');
  add('identite', /SK Automation/i.test(text || ''), "L'expéditeur est identifié (SK Automation)");
  add('vouvoiement', !TUTOIEMENT.test(text || ''), 'Vouvoiement');
  add('placeholder', !PLACEHOLDER.test(text || ''), 'Aucun champ à compléter oublié');
  add('lien_etranger', !adressesEtrangeres(text, p, sender).length, "Aucune adresse web étrangère à l'entreprise");
  const errors = checks.filter((c) => !c.ok && c.severity === 'error');
  return { ok: errors.length === 0, checks, errors: errors.map((c) => c.label), warnings: [], fermes: errors.map((c) => c.label), derogeables: [], leves: [] };
}

// ---------- LinkedIn (semi-automatique : l'outil prépare, la personne clique) ----------
// Note d'invitation sans pitch (on vend après l'acceptation). LinkedIn gratuit : 200 caractères au plus pour la note d'invitation (et quelques notes seulement par mois).
export const LINKEDIN_NOTE_MAX = 200;

// Mise en forme des noms venus de l'annuaire (« Verneuil D'Avre Et D'Iton », « CHRISTOPHE ») pour une note écrite à la main.
const PETITS_MOTS = /^(?:de|du|des|d|la|le|les|l|et|sur|sous|en|aux|au|lès|lez)$/i;
function joliNom(t) {
  return String(t || '').toLowerCase()
    .replace(/[\p{L}]+/gu, (m, i) => (i > 0 && PETITS_MOTS.test(m) ? m : m.charAt(0).toUpperCase() + m.slice(1)));
}
const DEPS_PROCHES = new Set(['27', '76']);

// Note d'invitation : courte, au ton d'une vraie personne, sans pitch (on parle travail après l'acceptation).
// Plusieurs tournures, choisies selon la fiche, pour ne pas envoyer cinquante fois la même phrase.
export function buildLinkedInNote(p, sender = DEFAULT_SENDER) {
  const v = secteurById(p.secteur)?.vocab || { metier: 'votre secteur' };
  const d = dirigeantSur(p.dirigeant);
  const bonjour = d?.prenom ? `Bonjour ${joliNom(d.prenom)}` : 'Bonjour';
  const moi = (sender.nom || '').trim().split(/\s+/)[0] || '';
  const nom = p.nom ? joliNom(p.nom).replace(/\b(Sarl|Sas|Sasu|Eurl|Sa|Snc)\b/g, (x) => x.toUpperCase()) : '';
  const ville = p.ville ? joliNom(p.ville) : '';
  const proche = DEPS_PROCHES.has(String(p.departement || p.code_postal || '').slice(0, 2));
  const base = sender.base || '';
  const choix = [...String(p.siren || p.id || nom)].reduce((n, c) => n + c.charCodeAt(0), 0);
  const tournures = proche && base
    ? [
      `${bonjour}, je suis à ${base.split(/\s+et\s+/)[0]}, pas très loin de ${ville || 'chez vous'}. Je suis tombé sur ${nom} et je serais content d'échanger avec vous. Belle journée, ${moi}`,
      `${bonjour}, on est presque voisins : je travaille entre ${base}. Ravi de me connecter avec un dirigeant du coin ! ${moi}`,
    ]
    : [
      `${bonjour}, je suis tombé sur ${nom} en regardant les entreprises de ${v.metier}. Je serais content de vous compter dans mon réseau. Belle journée, ${moi}`,
      `${bonjour}, je travaille avec des entreprises de ${v.metier} et je suis tombé sur ${nom}. Ravi de me connecter avec vous ! ${moi}`,
    ];
  const versions = [tournures[choix % tournures.length], ...tournures, `${bonjour}, ravi de me connecter avec vous ! ${moi}`]
    .map((t) => t.replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').replace(/\b(de|que) ([aeiouyhéèêàâîôûAEIOUYHÉÈÊÀÂÎÔÛ])/g, (_, m, c) => `${m.charAt(0)}'${c}`).trim());
  return versions.find((t) => t.length <= LINKEDIN_NOTE_MAX) || versions.at(-1).slice(0, LINKEDIN_NOTE_MAX);
}

// Message envoyé une fois l'invitation acceptée : le constat et la proposition, en court.
export function buildLinkedInMessage(p, sender = DEFAULT_SENDER) {
  const v = secteurById(p.secteur)?.vocab || { metier: 'votre activité', clients: 'vos clients', projets: 'réalisations' };
  const b = besoinPrincipal(p.besoins);
  const offre = BESOINS[b]?.offre || 'automation';
  const prenom = dirigeantSur(p.dirigeant)?.prenom ? ` ${p.dirigeant.prenom}` : '';
  return [
    `Merci pour la connexion${prenom}.`,
    CONSTATS[b] ? CONSTATS[b](p, v) : CONSTATS.pas_crm(p, v),
    SOLUTIONS[offre](v),
    "Est-ce qu'un échange de 15 minutes vous dirait, cette semaine ou la suivante ?",
    sender.nom || '',
  ].filter(Boolean).join('\n\n');
}

export const LINKEDIN_STATUTS = { a_inviter: 'À inviter', invite: 'Invitation envoyée', connecte: 'Connecté', message: 'Message envoyé', repondu: 'A répondu', introuvable: 'Profil introuvable' };
