// Zoé, la communication de SK Automation : chaque semaine, des posts LinkedIn, Instagram et Facebook tirés
// du vrai travail de l'équipe (projets livrés, constats des audits, prix du marché), à relire et publier soi-même.
import crypto from 'node:crypto';
import * as db from './db.js';
import { generateJSON, aiInfo } from './ai/providers.js';
import { BESOINS } from './rules.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();
const DAY = 86_400_000;
export const RESEAUX = { linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook' };

const SCHEMA = {
  type: 'object',
  properties: {
    posts: { type: 'array', items: { type: 'object', properties: {
      reseau: { type: 'string', enum: Object.keys(RESEAUX) },
      angle: { type: 'string', description: 'le sujet en quelques mots' },
      texte: { type: 'string', description: 'le post prêt à publier' },
      hashtags: { type: 'array', items: { type: 'string' } },
      visuel: { type: 'string', description: 'le visuel à préparer (photo, capture avant/après, carrousel…)' },
      moment: { type: 'string', description: 'jour et heure conseillés' },
    }, required: ['reseau', 'angle', 'texte', 'hashtags', 'visuel', 'moment'] } },
  },
  required: ['posts'],
};

const SYSTEM = `Tu es Zoé, responsable communication de SK Automation : Kéo et Samba créent pour les TPE et PME françaises (artisans du BTP, agences immobilières, commerces, restaurants, PME de services) des sites qui ramènent des demandes, des formulaires de devis, des CRM et des automatisations, avec maintenance mensuelle.
Tu écris des posts concrets et utiles, à la première personne du pluriel (« nous » : Kéo et Samba), tirés des faits fournis : constats réels des audits, projets livrés (sans nommer un client sauf s'il est indiqué qu'il est d'accord), chiffres du marché. Jamais de chiffre inventé, jamais de promesse chiffrée non fournie. Pas de jargon (pas de « SEO », « UX », « lead », « growth »), pas d'emoji à chaque ligne, pas de « Dans un monde où… ».
LinkedIn : 600 à 1200 caractères, une accroche forte en première ligne, une leçon concrète, une question finale. Instagram : court, visuel d'abord, 5 à 10 hashtags. Facebook : ton local et proche, pour les patrons de TPE.`;

export async function etat() {
  const st = await db.getState('communication');
  return { posts: st.posts || [], dernier: st.dernier || null, enCours: (await db.jobsPending('posts-semaine')) > 0, ia: aiInfo(), reseaux: RESEAUX };
}

async function savePosts(posts, extra = {}) {
  await db.setState('communication', { posts: posts.slice(0, 120), ...extra });
}

export async function demanderPosts({ theme = '', reseaux = Object.keys(RESEAUX), nombre = 3 } = {}) {
  if (await db.jobsPending('posts-semaine')) return { deja: true };
  await db.addJobs([{ type: 'posts-semaine', payload: { theme: String(theme || '').slice(0, 300), reseaux: reseaux.filter((r) => RESEAUX[r]), nombre: Math.min(6, Math.max(1, Number(nombre) || 3)) }, priority: 5 }]);
  await db.activity('communication', "J'écris les posts de la semaine…");
  return { ok: true };
}

// Matière première : ce que l'équipe a réellement vu et fait.
async function matiere() {
  const all = await db.listProspects({ light: true, limit: 5000 });
  const analysees = all.filter((p) => Array.isArray(p.besoins));
  const sansSite = analysees.filter((p) => p.besoins.includes('pas_de_site'));
  // Les pourcentages « des sites » se calculent sur les sites réellement analysés, pas sur toutes les entreprises
  // (avant : « 518 sites analysés » alors que 224 de ces entreprises n'avaient pas de site).
  const audites = analysees.filter((p) => !p.besoins.includes('pas_de_site') && (p.site_domain || p.site));
  const parBesoin = Object.entries(BESOINS).filter(([id]) => id !== 'pas_de_site').map(([id, b]) => ({ label: b.label, n: audites.filter((p) => p.besoins.includes(id)).length }))
    .filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 5);
  const pct = (n, d) => Math.round((n / d) * 100);
  const projets = ((await db.getState('projets')).list || []).filter((p) => p.statut === 'livre').slice(0, 5);
  const marche = await db.getState('marche');
  return [
    analysees.length ? `Chiffres cumulés depuis le début de la prospection (pas « cette semaine ») : ${analysees.length} entreprises étudiées, dont ${sansSite.length} sans site trouvé (${pct(sansSite.length, analysees.length)} %).` : null,
    audites.length ? `Sites d'entreprises analysés par l'équipe : ${audites.length}. Problèmes les plus fréquents, en pourcentage de ces ${audites.length} sites : ${parBesoin.map((x) => `${x.label} (${pct(x.n, audites.length)} %)`).join(' ; ')}.` : null,
    projets.length ? `Projets livrés récemment (anonymes) : ${projets.map((p) => `${p.titre}`).join(' ; ')}.` : null,
    marche.resume ? `Étude de marché de Malik : ${String(marche.resume).slice(0, 600)}` : null,
  ].filter(Boolean).join('\n');
}

function modele(reseaux, faits) {
  const m = /Problèmes les plus fréquents[^:]*: ([^;.(]+) \((\d+) %\)/.exec(faits);
  const constat = m ? `${m[2]} % des sites d'entreprises que nous avons analysés : ${m[1].toLowerCase()}.` : "Beaucoup de sites d'artisans ne permettent pas de demander un devis depuis un téléphone.";
  const base = [
    { angle: 'Le constat de la semaine', texte: `${constat}\n\nRésultat : des clients qui repartent chez le concurrent sans même appeler.\n\nLa bonne nouvelle, c'est que ça se corrige en quelques jours : une page claire, un formulaire de devis qui arrive directement dans votre boîte, une réponse automatique pour rassurer le client.\n\nEt chez vous, comment arrivent les demandes de devis ?`, visuel: 'Capture avant/après d\'un formulaire de devis sur téléphone' },
    { angle: 'Une automatisation simple', texte: "Un devis envoyé, puis plus rien… Combien de devis dorment dans vos e-mails ?\n\nUne relance automatique 3 jours après, polie et personnalisée, suffit souvent à relancer la discussion. Vous ne la rédigez qu'une fois.\n\nC'est le genre de petite automatisation que nous mettons en place pour les artisans et les PME : simple, et qui fait gagner des heures.", visuel: 'Schéma en 3 étapes : devis → relance → réponse' },
    { angle: 'Les coulisses', texte: "Les coulisses de SK Automation : une petite équipe d'agents qui analysent les sites, préparent les appels et suivent les projets, pendant que nous nous concentrons sur ce qui compte, parler avec vous.\n\nVous voulez savoir ce que votre site pourrait faire de plus ? Écrivez-nous, nous regardons gratuitement.", visuel: 'Capture du bureau virtuel de l\'équipe' },
  ];
  return base.slice(0, reseaux.length || 3).map((b, i) => ({ ...b, reseau: reseaux[i % reseaux.length] || 'linkedin', hashtags: ['#TPE', '#artisans', '#automatisation'], moment: ['mardi 8 h 30', 'jeudi 12 h 15', 'samedi 10 h'][i % 3] }));
}

export async function runPosts({ theme = '', reseaux = Object.keys(RESEAUX), nombre = 3 } = {}) {
  const faits = await matiere();
  const st = await db.getState('communication');
  const deja = (st.posts || []).slice(0, 12).map((p) => p.angle).join(' ; ');
  let posts = null;
  let source = 'modèle';
  if (aiInfo().configured) {
    try {
      const r = await generateJSON({ tache: 'posts', system: SYSTEM, schema: SCHEMA, prompt: `Faits de la semaine :\n${faits || "(pas encore de données : parle du métier et des problèmes courants des TPE, sans chiffre)"}\n\n${theme ? `Thème demandé par Kéo : ${theme}\n\n` : ''}Sujets déjà traités récemment (à ne pas répéter) : ${deja || 'aucun'}.\n\nÉcris ${nombre} posts, répartis sur : ${reseaux.map((r) => RESEAUX[r]).join(', ')}.` });
      posts = r.posts;
      source = aiInfo().label;
    } catch (err) {
      await db.activity('communication', `L'IA n'a pas répondu (${err.message.slice(0, 80)}) : je pars de mes modèles`, 'error');
    }
  }
  posts ||= modele(reseaux, faits);
  const neufs = posts.slice(0, nombre).map((p) => ({ ...p, id: crypto.randomUUID(), statut: 'propose', source, created_at: now() }));
  await savePosts([...neufs, ...(st.posts || [])], { dernier: now() });
  await db.activity('communication', `${neufs.length} post${neufs.length > 1 ? 's' : ''} proposé${neufs.length > 1 ? 's' : ''} pour la semaine ✍️`);
  return neufs;
}

export async function majPost(id, { texte, statut, hashtags }) {
  const st = await db.getState('communication');
  const posts = st.posts || [];
  const i = posts.findIndex((p) => p.id === id);
  if (i < 0) throw fail(404, 'Post introuvable');
  if (statut && !['propose', 'valide', 'publie', 'ecarte'].includes(statut)) throw fail(400, 'Statut inconnu');
  posts[i] = { ...posts[i], ...(texte != null ? { texte: String(texte).slice(0, 5000) } : {}), ...(hashtags ? { hashtags } : {}), ...(statut ? { statut, [`date_${statut}`]: now() } : {}) };
  await savePosts(posts);
  return posts[i];
}

export async function supprimerPost(id) {
  const st = await db.getState('communication');
  await savePosts((st.posts || []).filter((p) => p.id !== id));
  return { ok: true };
}

// Ronde d'Inès : une fournée par semaine (si l'IA est branchée et que rien n'attend déjà d'être relu).
export async function surveiller() {
  if (!aiInfo().configured) return null;
  const st = await db.getState('communication');
  const enAttente = (st.posts || []).filter((p) => p.statut === 'propose').length;
  if (enAttente >= 3) return null;
  if (st.dernier && Date.now() - new Date(st.dernier) < 7 * DAY) return null;
  return demanderPosts();
}

export async function resume() {
  const st = await db.getState('communication');
  return { aRelire: (st.posts || []).filter((p) => p.statut === 'propose').length };
}
