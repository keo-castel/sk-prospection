// Demandes laissées sur skautomation.fr : le formulaire du site prévient le QG (webhook Netlify signé), qui crée une fiche
// toute chaude, prévient l'équipe dans la minute et confirme la réception au client. Une demande rappelée dans l'heure
// a bien plus de chances d'aboutir qu'une demande lue le lendemain dans une boîte mail.
import crypto from 'node:crypto';
import * as db from './db.js';
import { prevenir, reessayer, panne } from './prevenir.js';
import { sendEmail, smtpConfigured, nosIdentifiants } from './mailer.js';
import { searchCompanies } from './sirene.js';
import { refresh, entrepriseDuSite, cleNom } from './pipeline.js';
import { normalizeUrl } from './site.js';
import { domaineRecoitMails, domaineEmail, adresseValide } from './adresses.js';
import { isOfficialCandidate } from './websearch.js';
import { emailPropre, telFr } from './annuaires.js';
import { signature, telLisible, demandeOuverte, adresseSure } from './rules.js';
import { interlocuteur } from './apercu.js';
import { adresseDonnee } from './telephone.js';

// ---------- Signature du webhook (JWS HS256 : en-tête X-Webhook-Signature) ----------
export function signatureValide(jws, corps, secret) {
  if (!secret || typeof jws !== 'string') return false;
  const [tete, donnees, sceau] = jws.split('.');
  if (!sceau) return false;
  const attendu = crypto.createHmac('sha256', secret).update(`${tete}.${donnees}`).digest();
  const recu = Buffer.from(sceau, 'base64url');
  if (recu.length !== attendu.length || !crypto.timingSafeEqual(recu, attendu)) return false;
  try {
    const lire = (x) => JSON.parse(Buffer.from(x, 'base64url').toString('utf8'));
    const d = lire(donnees);
    return lire(tete).alg === 'HS256' && d.iss === 'netlify' && d.sha256 === crypto.createHash('sha256').update(corps).digest('hex');
  } catch { return false; }
}

// ---------- Lecture du formulaire ----------
// Netlify neutralise les balises (&lt;, &#39;…) : on remet le texte tel qu'il a été écrit. Il est toujours affiché en texte.
const ENTITES = { lt: '<', gt: '>', amp: '&', quot: '"', '#39': "'", '#x27': "'", '#34': '"' };
const texte = (v, max) => String(v ?? '').replace(/&(lt|gt|quot|#39|#x27|#34|amp);/g, (_, e) => ENTITES[e]).replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

export function lireDemande(payload) {
  const d = payload?.data || {};
  const site = texte(d.site, 200);
  let url = null;
  try { url = /\./.test(site) ? normalizeUrl(site) : null; } catch { /* pas une adresse */ }
  const tel = texte(d.telephone, 30);
  const brut = texte(d.email, 120).toLowerCase();
  return {
    id: String(payload?.id || '').slice(0, 80),
    // Jamais dans le futur (horloges décalées) : l'appel qui suit doit toujours être « après » la demande.
    date: new Date(Math.min(Date.parse(payload?.created_at) || Date.now(), Date.now())).toISOString(),
    nom: texte(d.nom, 80).replace(/\n/g, ' '),
    entreprise: texte(d.entreprise, 120).replace(/\n/g, ' '),
    telephone: telFr(tel) || tel || null,
    email: emailPropre(d.email) || (adresseValide(brut) ? brut : null),
    // Adresse mal tapée : jamais utilisée pour écrire, mais montrée, pour ne pas perdre la demande.
    ...(brut && !emailPropre(d.email) && !adresseValide(brut) ? { email_a_corriger: brut } : {}),
    site: url,
    besoin: texte(d.besoin, 120),
    message: texte(d.message, 3000),
  };
}

// Client, affaire en cours ou prospect déjà en conversation : on garde ses coordonnées. Le formulaire est public : n'importe
// qui peut y écrire le nom d'un client. Celles du formulaire restent à côté, « à confirmer ».
const AVANCEES = ['rdv', 'devis', 'signe'];
const uniques = (l) => [...new Set(l.filter(Boolean))];

function fiche(p, d) {
  const garde = AVANCEES.includes(p.statut);
  const connu = garde || (!!p.a_repondu && !!(p.email || p.telephone));
  const autre = (a, b) => !!a && !!b && a !== b;
  const aConfirmer = connu && (autre(d.email, p.email) || autre(d.telephone, p.telephone));
  // Un numéro ou une adresse donnés par la personne elle-même valent mieux que ceux trouvés en ligne.
  const email = connu && adresseSure(p) ? p.email : d.email || p.email;
  const texteRecu = [d.besoin, d.message].filter(Boolean).join(' · ') || 'Demande laissée sur le formulaire du site';
  return {
    // etape : où l'on en était déjà. Un client qui remplit le formulaire n'a pas été amené par le site, sauf s'il était
    // venu par là la première fois.
    demande_site: { ...d, ...(aConfirmer ? { a_confirmer: true } : {}), ...(garde && (!p.demande_site || p.demande_site.etape) ? { etape: p.statut } : {}) }, rappel_le: null,
    rappel_demande: d.telephone ? { date: d.date, moment: 'peu_importe' } : null,
    telephone: (connu ? p.telephone || d.telephone : d.telephone || p.telephone) || null,
    phones: uniques([...(connu ? [p.telephone, d.telephone] : [d.telephone, p.telephone]), ...(p.phones || [])]),
    phones_ko: (p.phones_ko || []).filter((t) => t !== d.telephone),
    ...(d.email ? { emails: uniques([email, d.email, p.email, ...(p.emails || [])]) } : {}),
    ...(email && email !== p.email ? { email, email_source: 'demande', adresse_hors: null, reponse_de: null } : {}),
    ...(d.email && email === d.email ? { bounce: false, rdv_revenu: null } : {}), // la personne vient de la donner elle-même
    a_repondu: true, relance_suspendue: null,
    // C'est une nouvelle prise de contact : un ancien « stop » ou « pas intéressé » n'est plus ce qu'il faut lire.
    date_reponse: d.date, reponse_extrait: texteRecu.slice(0, 2000), analyse_reponse: null, ines_vu: true, fin_sequence: false,
    ...(garde ? {} : { statut: 'repondu', raison_ecart: null }),
  };
}

// Sans e-mail ni site, la même personne se reconnaît à son numéro.
async function parNumero(tel) {
  if (!telFr(tel)) return null;
  return (await db.listProspects({ light: true, limit: 5000 })).find((p) => [p.telephone, ...(p.phones || [])].some((t) => telFr(t) === telFr(tel))) || null;
}

const VIEILLE = 10 * 86400_000; // Netlify réessaie quelques heures, pas des jours : au-delà, c'est une demande rejouée
const ALERTES_JOUR = 15;
export async function recevoirDemande(payload, { now = Date.now() } = {}) {
  const d = lireDemande(payload);
  if (!d.telephone && !d.email && !d.email_a_corriger) return { ignoree: 'ni téléphone ni e-mail' };
  if (now - new Date(d.date) > VIEILLE) return { ignoree: 'trop ancienne' };
  const nom = d.entreprise || d.nom || d.email || d.telephone || 'Demande du site';
  // Netlify peut renvoyer deux fois la même demande.
  if (d.id && !(await db.lock(`demande:${d.id}`, (2 * VIEILLE) / 1000))) return { ignoree: 'déjà reçue' };
  let p;
  try {
    let connue = await db.findDuplicate({ site: d.site, email: d.email }) || await parNumero(d.telephone);
    // Fiche rangée parce qu'elle faisait double : la demande va sur celle qui continue.
    if (connue?.doublon_de && connue.statut === 'ecarte') connue = await db.getProspect(connue.doublon_de) || connue;
    p = connue
      ? await db.updateProspect(connue.id, (cur) => fiche(cur, d), 'A rempli le formulaire de notre site')
      : await db.addProspect({ nom, contact: d.nom, site: d.site, source: 'site', score: 100, canal: d.email ? 'email' : 'appel', ...fiche({}, d), historique: [{ date: d.date, action: 'Demande reçue depuis notre site' }] });
    await db.addJobs([{ type: 'demande', payload: { id: p.id }, priority: 20 }]);
  } catch (err) {
    if (d.id) await db.unlock(`demande:${d.id}`).catch(() => {}); // Netlify réessaiera
    throw err;
  }
  await db.activity('standardiste', `Nouvelle demande depuis le site : ${nom} 🔥`).catch(() => {});
  await db.log(`Demande reçue depuis le site : ${nom}${d.besoin ? ` (${d.besoin})` : ''}`);
  await db.countSend('demande').catch(() => {});
  const n = await db.sentToday('demande').catch(() => 1);
  if (n <= ALERTES_JOUR) {
    await prevenir(`Nouvelle demande : ${nom}`, [
      `${d.nom || nom} vient de remplir le formulaire du site. Plus on rappelle vite, plus on a de chances de signer.`,
      [`Entreprise : ${nom}`, d.telephone && `Téléphone : ${d.telephone}`, d.email && `E-mail : ${d.email}`, d.email_a_corriger && `E-mail mal tapé, à deviner : ${d.email_a_corriger}`, d.site && `Site : ${d.site}`, d.besoin && `Besoin : ${d.besoin}`].filter(Boolean).join('\n'),
      d.message && `Son message :\n${d.message}`,
      p.demande_site?.a_confirmer && "Attention : ce client est déjà dans le QG avec d'autres coordonnées. Vérifie que c'est bien lui avant de les remplacer.",
    ].filter(Boolean).join('\n\n'), { page: 'calls', equipe: true });
  } else if (n === ALERTES_JOUR + 1 || n % 50 === 0) {
    await prevenir(`${n} demandes reçues aujourd'hui`, "C'est beaucoup : le formulaire du site reçoit peut-être des messages automatiques. Je ne t'écris plus à chaque demande aujourd'hui, elles sont toutes dans « À appeler ».", { page: 'calls', equipe: true });
  }
  await accuserReception(p, d).catch(async (err) => {
    await db.log(`Accusé de réception de ${nom} : ${err.message}`, 'error');
    if (panne(err)) await reessayer({ accuse: p.id });
  });
  return { id: p.id, nouvelle: p.source === 'site' };
}

// ---------- Accusé de réception ----------
// Texte fixe : rien de ce qui a été tapé dans le formulaire n'y figure (sinon, il servirait à écrire à n'importe qui).
// Une seule fois par adresse et par semaine, trente par jour au plus.
export async function accuserReception(p, d) {
  const s = await db.settings();
  if (!d.email || !smtpConfigured() || s.dryRun || !s.sender.nom || !emailPropre(d.email)) return false;
  if (await db.isOpposed(d.email) || (await domaineRecoitMails(domaineEmail(d.email))) === false) return false;
  if ((await db.sentToday('accuse')) >= 30 || !(await db.lock(`accuse:${d.email}`, 7 * 86400))) return false;
  const qui = await interlocuteur(s);
  const corps = [
    'Bonjour,',
    'Votre demande est bien arrivée, merci. Nous regardons votre situation et nous vous rappelons rapidement.',
    `Si vous préférez nous appeler : ${qui.prenom}, ${telLisible(qui.telephone)}. Vous pouvez aussi répondre à cet e-mail pour ajouter une précision.`,
    `Bonne journée,\n${signature(s.sender)}`,
    "Vous recevez ce message parce que cette adresse a été indiquée dans le formulaire de notre site. Si ce n'est pas vous, ignorez-le : nous n'écrirons pas d'autre message automatique.",
  ].join('\n\n');
  let r;
  try {
    r = await sendEmail({ to: d.email, subject: 'Votre demande est bien arrivée', text: corps, senderName: [s.sender.nom, s.sender.societe].filter(Boolean).join(' · '), interne: true });
  } catch (err) {
    if (panne(err)) await db.unlock(`accuse:${d.email}`).catch(() => {}); // pas parti : on pourra le refaire
    throw err;
  }
  await db.countSend('accuse');
  await db.updateProspect(p.id, (cur) => ({ demande_site: { ...cur.demande_site, accuse: new Date().toISOString() }, message_id: cur.message_id || r.messageId, message_ids: [...(cur.message_ids || []), r.messageId].filter(Boolean).slice(-30), boite: cur.boite || r.boite, ecrit_le: new Date().toISOString() }), 'Accusé de réception envoyé');
  return true;
}
// Accusé resté en plan (boîte en panne) : repris par la tâche planifiée, sauf si l'on a déjà rappelé la personne.
export async function refaireAccuse(id) {
  const p = await db.getProspect(id);
  if (!p?.demande_site || p.demande_site.accuse || !demandeOuverte(p)) return false;
  return accuserReception(p, p.demande_site);
}

// ---------- Compléter la fiche (tâche de fond) ----------
// Registre national et analyse du site, sans IA : de quoi préparer l'appel. L'entreprise n'est reconnue que sans ambiguïté.
const cle = cleNom;
export async function completerDemande(id) {
  let p = await db.getProspect(id);
  if (!p?.demande_site) return null;
  // Une page Facebook ou une fiche d'annuaire ne s'analyse pas comme un site.
  if (p.site && isOfficialCandidate(p.site)) p = await refresh(p.id, { reaudit: true });
  if (p.siren) return p;
  let c = await entrepriseDuSite(p.audit, p.nom);
  if (!c && cle(p.nom).length >= 4) {
    const { results } = await searchCompanies({ q: p.nom }).catch(() => ({ results: [] }));
    const memes = results.filter((r) => cle(r.nom) === cle(p.nom) || cle(r.raison_sociale) === cle(p.nom));
    if (memes.length === 1) [c] = memes;
  }
  if (!c) return p;
  // Entreprise déjà suivie sous une autre fiche : la demande y est rattachée, la fiche créée à l'instant disparaît. On relit
  // d'abord : l'analyse a pris une minute, et quelqu'un a pu l'appeler ou prendre rendez-vous entre-temps.
  const autre = await db.findDuplicate({ siren: c.siren }, p.id);
  if (autre) {
    const neuve = await db.getProspect(p.id);
    if (!neuve) return null;
    // Déjà un devis ou un client sur cette fiche : c'est elle qui continue. L'autre sort de la prospection, pour ne pas
    // relancer comme un inconnu quelqu'un avec qui on travaille.
    if (['devis', 'signe'].includes(neuve.statut)) {
      if (AVANCEES.includes(autre.statut)) return neuve;
      let avant = null;
      await db.updateProspect(autre.id, (cur) => { avant = AVANCEES.includes(cur.statut) ? null : cur; return avant && doublonDe(neuve); }, `Même entreprise que « ${neuve.nom} » : la suite est sur l'autre fiche`);
      if (!avant) return neuve;
      // Une réponse aux e-mails déjà envoyés depuis l'autre fiche arrive ici ; une demande plus récente aussi.
      return db.updateProspect(neuve.id, (cur) => {
        const f = plusRecente(avant.demande_site, cur.demande_site) ? fiche(cur, avant.demande_site) : {};
        return { ...f, ...courrier({ ...cur, ...f }, avant) };
      });
    }
    const q = await db.updateProspect(autre.id, (cur) => rattacher(cur, neuve), 'A rempli le formulaire de notre site');
    // Une fiche qui existait avant la demande n'est pas effacée : elle est rangée, sans rendez-vous ni rappel (ils sont sur l'autre).
    if (neuve.source === 'site' && !neuve.brief_appel) await db.deleteProspect(p.id);
    else await db.updateProspect(p.id, doublonDe(q), `Même entreprise que « ${q.nom} » : la suite est sur l'autre fiche`);
    // Accusé de réception encore en attente (boîte en panne) : il suit la demande.
    await db.setState('alertes', (st) => ({ attente: (st.attente || []).map((x) => (x.accuse === p.id ? { ...x, accuse: q.id } : x)) }));
    return q;
  }
  const { telephone, email, phones, emails, ...reste } = c;
  await db.updateProspect(p.id, (cur) => ({ ...reste, nom: cur.nom, registre_vu: new Date().toISOString() }), 'Entreprise reconnue au registre');
  return refresh(p.id);
}
// Ce qui s'est passé sur la fiche neuve (appels, rendez-vous, rappel, e-mails) suit la demande sur l'ancienne.
const parDate = (a, b) => String(a.date).localeCompare(String(b.date));
const CHAMPS_RDV = ['rdv_le', 'rdv_mode', 'rdv_confirmer', 'rdv_confirme', 'rdv_ecrit', 'rdv_revenu', 'rdv_note_le', 'rdv_origine', 'rdv_rappele', 'rdv_remplace', 'rdv_essais', 'rdv_a_decommander'];
// De quoi reconnaître une réponse à l'un des e-mails envoyés depuis l'une ou l'autre fiche.
const plusRecente = (a, b) => !!a && (!b || a.date > b.date);
const dernierEcrit = (...fiches) => fiches.flatMap((p) => [p.ecrit_le, p.date_envoi, ...(p.relances || []).map((r) => r.date)]).filter(Boolean).sort().at(-1) || null;
// L'adresse de l'autre fiche dépanne celle qui n'en a pas, sauf si on la sait fausse ou étrangère à l'entreprise.
const depanne = (cur, autre) => (!cur.email && adresseSure(autre) ? { email: autre.email, email_source: autre.email_source || null } : {});
// Messages déjà lus : ils ne sont pas relus comme des nouveaux.
const lus = (...fiches) => (fiches.some((p) => p.messages_vus) ? { messages_vus: uniques(fiches.flatMap((p) => p.messages_vus || [])).slice(-60) } : {});
const courrier = (cur, autre) => ({
  ...depanne(cur, autre), ...lus(autre, cur),
  message_ids: uniques([...nosIdentifiants(autre), ...nosIdentifiants(cur)]).slice(-30), emails: uniques([cur.email, ...(cur.emails || []), autre.email, ...(autre.emails || [])]),
  ecrit_le: dernierEcrit(cur, autre), boite: cur.boite || autre.boite || null,
});
// doublon_de : son courrier est lu depuis l'autre fiche, celle-ci ne se rouvre pas toute seule.
const doublonDe = (p) => ({ statut: 'ecarte', doublon_de: p.id, raison_ecart: `Même entreprise que « ${p.nom} »`, demande_site: null, rappel_le: null, rappel_demande: null, ines_vu: true, ...Object.fromEntries(CHAMPS_RDV.map((k) => [k, null])) });
// Le rendez-vous pris à l'instant est le bon, même chez un client. S'il en avait un autre, déjà confirmé par écrit, la
// personne doit l'apprendre : dans la confirmation si elle n'est pas encore partie, sinon par un mot à part.
function rdvRattache(cur, neuve, now = new Date()) {
  const aVenir = (d) => !!d && new Date(d) > now;
  // Un vieux rendez-vous, déjà passé, n'efface pas celui qui est prévu.
  const pris = !!neuve.rdv_le && (aVenir(neuve.rdv_le) || !cur.rdv_le);
  if (!pris) return aVenir(neuve.rdv_a_decommander?.le) ? { rdv_a_decommander: neuve.rdv_a_decommander } : {};
  const ecrit = cur.rdv_confirme || cur.rdv_ecrit;
  const ancien = aVenir(ecrit?.le) && ecrit.le !== neuve.rdv_le ? { ...ecrit, email: ecrit.email || cur.email } : null;
  return {
    ...Object.fromEntries(CHAMPS_RDV.map((k) => [k, neuve[k] ?? null])), rdv_revenu: neuve.rdv_revenu || cur.rdv_revenu || null, rdv_ecrit: neuve.rdv_ecrit || ancien,
    ...(ancien && neuve.rdv_confirmer ? { rdv_remplace: ancien.le } : {}),
    ...(ancien && neuve.rdv_confirme ? { rdv_a_decommander: ancien } : {}),
  };
}
function rattacher(cur, neuve) {
  // Deux demandes à quelques minutes d'écart : la plus récente est celle à lire.
  const base = fiche(cur, plusRecente(cur.demande_site, neuve.demande_site) ? cur.demande_site : neuve.demande_site);
  const nu = ({ avant, ...x }) => x; // l'ancienne fiche ne peut pas revenir à l'état de la neuve
  const bouge = (neuve.appels || []).length || (neuve.visites || []).length || neuve.statut !== 'repondu';
  // Adresse ou numéro donnés de vive voix entre-temps : ce sont les bons. Chez un client, ils restent à côté, à confirmer.
  const client = ['devis', 'signe'].includes(cur.statut);
  const dit = ['appel', 'visite'].includes(neuve.email_source) && neuve.email && neuve.email !== base.email ? neuve.email : null;
  const vus = { emails: uniques([...(base.emails || cur.emails || []), neuve.email]), phones: uniques([...(base.phones || []), neuve.telephone, ...(neuve.phones || [])]), phones_ko: uniques([...(base.phones_ko || []), ...(neuve.phones_ko || [])]) };
  // Sauf s'il a été changé depuis, ou si la personne en a tapé un autre plus tard dans le formulaire.
  const { numero: note, date: noteLe } = neuve.telephone_dit || {}; const d = base.demande_site;
  const tel = note && note === neuve.telephone && !vus.phones_ko.includes(note) && !(d.telephone && d.date > noteLe) ? note : null;
  // Numéro essayé et faux : le suivant.
  const numero = base.telephone && vus.phones_ko.includes(base.telephone) ? { telephone: vus.phones.find((t) => !vus.phones_ko.includes(t)) || null } : {};
  const vive = client ? { ...vus, ...numero } : { ...vus, ...numero, ...(dit ? { ...adresseDonnee(cur, dit, neuve.email_source), emails: uniques([dit, ...vus.emails]) } : {}), ...(tel ? { telephone: tel, phones: uniques([tel, ...vus.phones]) } : {}) };
  return {
    ...base, ...(base.email ? {} : depanne(cur, neuve)), ...vive, ...lus(cur, neuve),
    message_id: neuve.message_id || cur.message_id || null, message_ids: uniques([...nosIdentifiants(cur), ...nosIdentifiants(neuve)]).slice(-30), ecrit_le: neuve.date_envoi || neuve.ecrit_le ? dernierEcrit(cur, neuve) : cur.ecrit_le || null, boite: neuve.boite || cur.boite || null,
    ...(neuve.appels?.length ? { appels: [...(cur.appels || []), ...neuve.appels].map(nu).sort(parDate) } : {}),
    ...(neuve.visites?.length ? { visites: [...(cur.visites || []), ...neuve.visites].map(nu).sort(parDate) } : {}),
    ...(bouge && !AVANCEES.includes(cur.statut) ? { statut: neuve.statut, raison_ecart: neuve.raison_ecart || null, injoignable: neuve.injoignable || 0 } : {}),
    ...(neuve.rappel_le ? { rappel_le: neuve.rappel_le } : {}), ...(neuve.suite_le ? { suite_le: neuve.suite_le } : {}),
    ...rdvRattache(cur, neuve),
  };
}
