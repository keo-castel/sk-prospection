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

// Le guide de style vient des huit posts du kit LinkedIn de SK (décembre 2026), jugés « très très bien » par Kéo.
const SYSTEM = `Tu es Zoé, responsable communication de SK Automation : Kéo et Samba créent pour les TPE et PME françaises (artisans du BTP, agences immobilières, commerces, restaurants, PME de services) des sites qui ramènent des demandes, des formulaires de devis, un suivi client simple et des relances automatiques, avec maintenance mensuelle.

Tu écris comme un artisan sérieux parle à un autre : calme, concret, sans vendre. À la première personne du pluriel (« nous » : Kéo et Samba), en vouvoyant le lecteur.

LA FORME D'UN POST LINKEDIN (et Facebook) :
1. Une première ligne courte qui pose une situation ou un constat (« Un devis envoyé, puis plus rien. »).
2. Une scène vécue par le patron : le client qui écrit à 21 h, le téléphone qui sonne sur le chantier, le devis oublié. Pas de reproche : « ce n'est la faute de personne ».
3. Une solution simple, en deux ou trois gestes concrets, sous forme de liste avec des tirets « – » ou des numéros si c'est utile.
4. Une phrase qui dédramatise (« Ce n'est pas de la grande technique. C'est juste une chose de moins à garder en tête. »).
5. Une question finale, ouverte, sur le quotidien du lecteur. Le post se termine par cette question.
Entre 600 et 1 100 caractères. Paragraphes de une à trois phrases, séparés par une ligne vide. Pas de lien dans le texte.

LES CHIFFRES :
- Uniquement ceux des faits fournis, jamais d'autres. Si aucun chiffre ne sert le sujet, n'en mets pas.
- Ce sont des chiffres CUMULÉS depuis le début : n'écris jamais « cette semaine ».
- Préfère les formes simples données dans les faits (« 7 sur 10 », « 1 sur 3 », « près de 300 sites ») plutôt que les pourcentages.
- Un seul chiffre fort par post suffit, deux au plus.

INTERDIT : les émojis, les points d'exclamation en série, « Dans un monde où… », « Et si… ? » en accroche, le jargon (SEO, UX, lead, growth, booster, digital), les promesses chiffrées (« +30 % de clients »), « gratuit », nommer un client sans accord écrit, répéter « SK Automation » plus d'une fois.

Hashtags : 3 au plus pour LinkedIn et Facebook (par exemple #artisans #TPE #PME), 5 à 10 pour Instagram. Instagram : texte court (300 caractères au plus), visuel d'abord.

DEUX EXEMPLES DU TON ATTENDU (ne les recopie pas, n'en reprends pas les sujets déjà traités) :

« Un devis envoyé, puis plus rien.

La plupart du temps, le client n'a pas dit non. Il a été pris par autre chose, il compare, il attend le bon moment. Et de votre côté, relancer passe toujours après le chantier en cours.

Une relance polie, trois jours après, suffit souvent à rouvrir la discussion. Vous l'écrivez une fois, elle part ensuite toute seule, avec le nom du client et l'objet du devis.

Ce n'est pas de la grande technique. C'est juste une chose de moins à garder en tête.

Combien de devis attendent une réponse chez vous en ce moment ? »

« Le téléphone sonne. Vous êtes sur un toit, sous un évier ou en visite.

Vous rappelez le soir, ou le lendemain. Entre-temps, le client a appelé quelqu'un d'autre. Ce n'est la faute de personne : on ne peut pas répondre et travailler en même temps.

Ce qui aide, sans changer vos habitudes :
– un message d'accueil qui dit quand vous rappelez ;
– un formulaire sur le site, pour laisser sa demande à toute heure ;
– une liste des demandes du jour, que vous traitez en une fois.

Comment gérez-vous les appels pendant vos chantiers ? »`;

// « 294 » → « près de 300 » ; en dessous de 100, le nombre exact.
export function arrondi(n) {
  if (n < 100) return String(n);
  const pas = n < 1000 ? 50 : 100;
  const r = Math.round(n / pas) * pas;
  return r === n ? String(n) : `${r > n ? 'près de' : 'plus de'} ${r}`;
}

// 71 % → « 7 sur 10 » ; 34 % → « 1 sur 3 » (la forme la plus proche, avec « près de » ou « plus de »).
export function fraction(pct) {
  if (pct >= 98) return 'tous';
  if (pct >= 93) return 'presque tous';
  const cands = [[1, 2], [1, 3], [2, 3], [1, 4], [3, 4], [1, 5], ...[1, 2, 3, 4, 6, 7, 8, 9].map((k) => [k, 10])];
  let best = null;
  for (const [a, b] of cands) {
    const v = (a / b) * 100;
    const d = Math.abs(v - pct);
    if (!best || d < best.d - 0.01) best = { a, b, v, d };
  }
  const nom = `${best.a} sur ${best.b}`;
  if (best.d < 1.5) return nom;
  const de = best.a === 1 ? "d'" : 'de ';
  return best.v > pct ? `près ${de}${nom}` : `plus ${de}${nom}`;
}

const EMOJI = /\p{Extended_Pictographic}/u;
const JARGON = /\b(SEO|UX|leads?|growth|booster|digitali?s?)/i;

// Contrôle d'un post avant de le proposer à Kéo. `chiffres` : les pourcentages et fractions autorisés (tirés des faits).
export function verifierPost(p, chiffres = { pct: [], fractions: [] }) {
  const t = String(p.texte || '');
  const pb = [];
  const long = p.reseau === 'instagram' ? [0, 400] : [450, 1400];
  if (EMOJI.test(t)) pb.push('contient des émojis');
  if (/cette semaine/i.test(t)) pb.push('dit « cette semaine » alors que les chiffres sont cumulés');
  if (/dans un monde o[uù]/i.test(t)) pb.push('accroche « Dans un monde où »');
  if (JARGON.test(t)) pb.push('contient du jargon');
  if (/gratuit/i.test(t)) pb.push('parle de gratuit');
  if (t.length < long[0] || t.length > long[1]) pb.push(`fait ${t.length} caractères (attendu ${long[0]} à ${long[1]})`);
  if (p.reseau !== 'instagram' && !/\?\s*$/.test(t)) pb.push('ne se termine pas par une question');
  if (p.reseau !== 'instagram' && (p.hashtags || []).length > 3) pb.push('plus de 3 hashtags');
  for (const m of t.matchAll(/(\d+(?:[,.]\d+)?)\s?%/g)) {
    const v = Math.round(Number(m[1].replace(',', '.')));
    if (!chiffres.pct.some((x) => Math.abs(x - v) <= 1)) pb.push(`le chiffre « ${m[0]} » ne vient pas des faits`);
  }
  for (const m of t.matchAll(/\b(\d+)\s+sur\s+(\d+)\b/g)) {
    const v = (Number(m[1]) / Number(m[2])) * 100;
    if (Number(m[2]) > 1 && Number(m[2]) <= 10 && !chiffres.pct.some((x) => Math.abs(x - v) <= 6)) pb.push(`« ${m[0]} » ne correspond à aucun chiffre des faits`);
  }
  return pb;
}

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
  const forme = (n, d) => `${pct(n, d)} %, soit ${fraction(pct(n, d))}`;
  const chiffres = { pct: [] };
  if (analysees.length) chiffres.pct.push(pct(sansSite.length, analysees.length));
  for (const x of parBesoin) chiffres.pct.push(pct(x.n, audites.length));
  const texte = [
    analysees.length ? `Chiffres cumulés depuis le début de la prospection (jamais « cette semaine ») : ${analysees.length} entreprises étudiées (à écrire « ${arrondi(analysees.length)} entreprises »), dont ${sansSite.length} sans aucun site trouvé (${forme(sansSite.length, analysees.length)}).` : null,
    audites.length ? `Sites d'entreprises analysés par l'équipe : ${audites.length} (à écrire « ${arrondi(audites.length)} sites »). Problèmes les plus fréquents sur ces sites : ${parBesoin.map((x) => `${x.label} (${forme(x.n, audites.length)})`).join(' ; ')}.` : null,
    projets.length ? `Projets livrés récemment (anonymes) : ${projets.map((p) => `${p.titre}`).join(' ; ')}.` : null,
    marche.resume ? `Étude de marché de Malik (chiffres de prix utilisables seulement s'ils figurent ici) : ${String(marche.resume).slice(0, 600)}` : null,
  ].filter(Boolean).join('\n');
  // Les pourcentages de l'étude de marché sont autorisés aussi, s'il y en a.
  for (const m of String(marche.resume || '').matchAll(/(\d+)\s?%/g)) chiffres.pct.push(Number(m[1]));
  return { texte, chiffres };
}

function modele(reseaux, faits) {
  const m = /Problèmes les plus fréquents[^:]*: ([^;(]+) \((\d+) %, soit ([^)]+)\)/.exec(faits);
  const constat = m ? `Parmi les sites d'entreprises que nous avons analysés, ${m[3]} ont ce point en commun : ${m[1].trim().toLowerCase()}.` : "Beaucoup de sites d'artisans ne permettent pas de demander un devis depuis un téléphone.";
  const base = [
    { angle: 'Un constat de nos analyses', texte: `${constat}\n\nLe visiteur arrive le soir, depuis son téléphone. Il veut un prix ou un rendez-vous, et il ne trouve qu'un numéro. Le lendemain, il a oublié, ou il a écrit à quelqu'un d'autre.\n\nCe qui aide :\n– une page claire, lisible sur téléphone ;\n– un formulaire de devis qui arrive directement dans votre boîte ;\n– une réponse automatique qui dit quand vous rappelez.\n\nEt chez vous, comment arrivent les demandes de devis ?`, visuel: 'Capture avant/après d\'un formulaire de devis sur téléphone' },
    { angle: 'Les devis qui dorment', texte: "Un devis envoyé, puis plus rien.\n\nLa plupart du temps, le client n'a pas dit non. Il compare, il attend le bon moment. Et de votre côté, relancer passe toujours après le chantier en cours.\n\nUne relance polie, trois jours après, suffit souvent à rouvrir la discussion. Vous l'écrivez une fois, elle part ensuite toute seule.\n\nCe n'est pas de la grande technique. C'est juste une chose de moins à garder en tête.\n\nCombien de devis attendent une réponse chez vous en ce moment ?", visuel: 'Schéma en 3 étapes : devis → relance → réponse' },
    { angle: 'Les coulisses', texte: "Nous utilisons nous-mêmes ce que nous installons.\n\nChaque contact a sa fiche, chaque relance part à sa date, et rien ne dépend de notre mémoire. Nous avons construit cet outil pour nous avant de le proposer à d'autres.\n\nC'est ce qui nous permet de dire franchement ce qui sert, et ce qui complique pour rien. Un artisan n'a pas besoin d'un logiciel de plus. Il a besoin que la demande de lundi ne soit pas oubliée jeudi.\n\nQuel outil avez-vous abandonné parce qu'il vous prenait plus de temps qu'il n'en faisait gagner ?", visuel: 'Photo de vous deux au travail' },
  ];
  return base.slice(0, reseaux.length || 3).map((b, i) => ({ ...b, reseau: reseaux[i % reseaux.length] || 'linkedin', hashtags: ['#artisans', '#TPE', '#PME'], moment: ['mardi 8 h 30', 'jeudi 8 h 30', 'samedi 10 h'][i % 3] }));
}

export async function runPosts({ theme = '', reseaux = Object.keys(RESEAUX), nombre = 3 } = {}) {
  const { texte: faits, chiffres } = await matiere();
  const st = await db.getState('communication');
  const deja = (st.posts || []).slice(0, 12).map((p) => p.angle).join(' ; ');
  let posts = null;
  let source = 'modèle';
  if (aiInfo().configured) {
    try {
      const r = await generateJSON({ tache: 'posts', system: SYSTEM, schema: SCHEMA, prompt: `Faits de la semaine :\n${faits || "(pas encore de données : parle du métier et des problèmes courants des TPE, sans chiffre)"}\n\n${theme ? `Thème demandé par Kéo : ${theme}\n\n` : ''}Sujets déjà traités récemment (à ne pas répéter) : ${deja || 'aucun'}.\n\nÉcris ${nombre} posts, répartis sur : ${reseaux.map((r) => RESEAUX[r]).join(', ')}.` });
      posts = r.posts;
      source = aiInfo().label;
      // Relecture : un post qui ne respecte pas le guide est réécrit une fois, avec la liste de ses défauts.
      const defauts = posts.map((p) => verifierPost(p, chiffres));
      const aRevoir = posts.map((p, i) => ({ p, pb: defauts[i] })).filter((x) => x.pb.length);
      if (aRevoir.length) {
        try {
          const r2 = await generateJSON({ tache: 'posts', system: SYSTEM, schema: SCHEMA, prompt: `Faits :\n${faits}\n\nCes posts ne respectent pas le guide. Réécris chacun en corrigeant exactement les défauts listés, sans changer de sujet ni de réseau :\n\n${aRevoir.map((x, i) => `POST ${i + 1} (${x.p.reseau}, ${x.p.angle}) — défauts : ${x.pb.join(' ; ')}\n${x.p.texte}`).join('\n\n')}` });
          (r2.posts || []).slice(0, aRevoir.length).forEach((np, i) => {
            const k = posts.indexOf(aRevoir[i].p);
            if (k >= 0 && verifierPost(np, chiffres).length < aRevoir[i].pb.length) posts[k] = np;
          });
        } catch { /* on garde la première version, avec ses alertes */ }
      }
    } catch (err) {
      await db.activity('communication', `L'IA n'a pas répondu (${err.message.slice(0, 80)}) : je pars de mes modèles`, 'error');
    }
  }
  posts ||= modele(reseaux, faits);
  const neufs = posts.slice(0, nombre).map((p) => {
    const hashtags = (p.hashtags || []).slice(0, p.reseau === 'instagram' ? 10 : 3);
    const q = { ...p, hashtags };
    const alertes = verifierPost(q, chiffres);
    return { ...q, ...(alertes.length ? { alertes } : {}), id: crypto.randomUUID(), statut: 'propose', source, created_at: now() };
  });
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
