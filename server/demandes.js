// Demandes laissées sur skautomation.fr : le formulaire du site prévient le QG (webhook Netlify signé), qui crée une fiche
// toute chaude, prévient l'équipe dans la minute et confirme la réception au client. Une demande rappelée dans l'heure
// a bien plus de chances d'aboutir qu'une demande lue le lendemain dans une boîte mail.
import crypto from 'node:crypto';
import * as db from './db.js';
import { prevenir } from './prevenir.js';
import { sendEmail, smtpConfigured } from './mailer.js';
import { getCompany, searchCompanies } from './sirene.js';
import { refresh } from './pipeline.js';
import { normalizeUrl } from './site.js';
import { domaineRecoitMails, domaineEmail } from './adresses.js';
import { emailPropre, telFr } from './annuaires.js';
import { signature, telLisible } from './rules.js';
import { interlocuteur } from './apercu.js';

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
  return {
    id: String(payload?.id || '').slice(0, 80),
    // Jamais dans le futur (horloges décalées) : l'appel qui suit doit toujours être « après » la demande.
    date: new Date(Math.min(Date.parse(payload?.created_at) || Date.now(), Date.now())).toISOString(),
    nom: texte(d.nom, 80).replace(/\n/g, ' '),
    entreprise: texte(d.entreprise, 120).replace(/\n/g, ' '),
    telephone: telFr(tel) || tel || null,
    email: emailPropre(d.email) || texte(d.email, 120).toLowerCase() || null,
    site: url,
    besoin: texte(d.besoin, 120),
    message: texte(d.message, 3000),
  };
}

// Client ou affaire en cours : la demande est notée sans bousculer l'étape où en est la fiche.
const AVANCEES = ['rdv', 'devis', 'signe'];
const enRappel = (demande) => ({ demande_site: demande, rappel_demande: { date: demande.date, moment: 'peu_importe' }, rappel_le: null });

function fiche(p, d) {
  const garde = AVANCEES.includes(p.statut);
  return {
    ...enRappel(d),
    // Un numéro ou une adresse donnés par la personne elle-même valent mieux que ceux trouvés en ligne.
    telephone: d.telephone || p.telephone, phones: [...new Set([d.telephone, ...(p.phones || [])].filter(Boolean))],
    ...(d.email ? { email: d.email, email_source: 'demande', emails: [...new Set([d.email, ...(p.emails || [])])], bounce: false, adresse_hors: null } : {}),
    a_repondu: true, relance_suspendue: null, ...(garde ? {} : { statut: 'repondu', raison_ecart: null }),
  };
}

export async function recevoirDemande(payload) {
  const d = lireDemande(payload);
  if (!d.telephone && !d.email) return { ignoree: 'ni téléphone ni e-mail' };
  const nom = d.entreprise || d.nom || d.email || d.telephone;
  // Netlify peut renvoyer deux fois la même demande.
  if (d.id && !(await db.lock(`demande:${d.id}`, 3 * 86400))) return { ignoree: 'déjà reçue' };
  let p;
  try {
    const connue = await db.findDuplicate({ site: d.site, email: d.email });
    p = connue
      ? await db.updateProspect(connue.id, fiche(await db.getProspect(connue.id), d), 'A rempli le formulaire de notre site')
      : await db.addProspect({ nom, contact: d.nom, site: d.site, source: 'site', score: 100, canal: d.email ? 'email' : 'appel', ...fiche({}, d), historique: [{ date: d.date, action: 'Demande reçue depuis notre site' }] });
    await db.addJobs([{ type: 'demande', payload: { id: p.id }, priority: 20 }]);
  } catch (err) {
    if (d.id) await db.unlock(`demande:${d.id}`).catch(() => {}); // Netlify réessaiera
    throw err;
  }
  await db.activity('standardiste', `Nouvelle demande depuis le site : ${nom} 🔥`).catch(() => {});
  await db.log(`Demande reçue depuis le site : ${nom}${d.besoin ? ` (${d.besoin})` : ''}`);
  await prevenir(`Nouvelle demande : ${nom}`, [
    `${d.nom || nom} vient de remplir le formulaire du site. Plus on rappelle vite, plus on a de chances de signer.`,
    [`Entreprise : ${nom}`, d.telephone && `Téléphone : ${d.telephone}`, d.email && `E-mail : ${d.email}`, d.site && `Site : ${d.site}`, d.besoin && `Besoin : ${d.besoin}`].filter(Boolean).join('\n'),
    d.message && `Son message :\n${d.message}`,
  ].filter(Boolean).join('\n\n'), { page: 'calls', equipe: true });
  await accuserReception(p, d).catch((err) => db.log(`Accusé de réception de ${nom} : ${err.message}`, 'error'));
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
  const r = await sendEmail({ to: d.email, subject: 'Votre demande est bien arrivée', text: corps, senderName: [s.sender.nom, s.sender.societe].filter(Boolean).join(' · '), interne: true });
  await db.countSend('accuse');
  await db.updateProspect(p.id, { demande_site: { ...d, accuse: new Date().toISOString() }, message_id: p.message_id || r.messageId, boite: p.boite || r.boite, ecrit_le: new Date().toISOString() }, 'Accusé de réception envoyé');
  return true;
}

// ---------- Compléter la fiche (tâche de fond) ----------
// Registre national et analyse du site, sans IA : de quoi préparer l'appel. L'entreprise n'est reconnue que sans ambiguïté.
const cle = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\b(sarl|sas|sasu|eurl|sci|ets|entreprise|societe)\b/g, '').replace(/[^a-z0-9]/g, '');
export async function completerDemande(id) {
  let p = await db.getProspect(id);
  if (!p?.demande_site) return null;
  if (p.site) p = await refresh(p.id, { reaudit: true });
  if (p.siren) return p;
  let c = p.audit?.sirens?.[0] ? await getCompany(p.audit.sirens[0]).catch(() => null) : null;
  if (!c && cle(p.nom).length >= 4) {
    const { results } = await searchCompanies({ q: p.nom }).catch(() => ({ results: [] }));
    const memes = results.filter((r) => cle(r.nom) === cle(p.nom) || cle(r.raison_sociale) === cle(p.nom));
    if (memes.length === 1) [c] = memes;
  }
  if (!c) return p;
  // Entreprise déjà suivie sous une autre fiche : la demande y est rattachée, la fiche créée à l'instant disparaît.
  const autre = await db.findDuplicate({ siren: c.siren }, p.id);
  if (autre) {
    const q = await db.updateProspect(autre.id, { ...fiche(await db.getProspect(autre.id), p.demande_site), message_id: p.message_id || autre.message_id || null }, 'A rempli le formulaire de notre site');
    if (p.source === 'site' && !(p.appels || []).length) await db.deleteProspect(p.id);
    return q;
  }
  const { telephone, email, phones, emails, ...reste } = c;
  await db.updateProspect(p.id, { ...reste, nom: p.nom, registre_vu: new Date().toISOString() }, 'Entreprise reconnue au registre');
  return refresh(p.id);
}
