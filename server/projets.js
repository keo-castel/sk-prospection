// Karim, le développeur : à chaque devis signé, il rédige le cahier des charges du projet, puis il
// le confie à une session Claude Code (tâche planifiée déclenchée par l'API, sur l'abonnement Claude
// et non sur les crédits API). La session construit la solution dans le dépôt des projets clients et
// ouvre une pull request ; Le QG suit l'avancement jusqu'à la livraison (facture de solde, abonnement).
import { appelTexte, dossier } from './appels.js';
import crypto from 'node:crypto';
import * as db from './db.js';
import * as gestion from './gestion.js';
import { generateJSON, aiInfo } from './ai/providers.js';
import { SECTEURS } from './sectors.js';
import { BESOINS } from './rules.js';
import { env } from './env.js';
import { normalizeUrl } from './site.js';
import { lire as lireAdresse, nomInterdit } from './reseau.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();

export const STATUTS = {
  brief: 'Cahier des charges en cours',
  pret: 'Prêt à lancer',
  lance: 'Karim travaille',
  a_relire: 'À relire',
  livre: 'Livré',
  annule: 'Annulé',
};

// ---------- Branchement : la tâche Claude Code à déclencher ----------
// Seule l'API d'Anthropic est acceptée : le jeton ne part jamais vers une autre adresse.
const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[A-Za-z0-9_-]{6,80}\/fire$/;

async function branchement() {
  const fromEnv = { fireUrl: env('KARIM_FIRE_URL'), token: env('KARIM_FIRE_TOKEN') };
  if (fromEnv.fireUrl && fromEnv.token) return { ...fromEnv, source: 'netlify' };
  const st = await db.getState('karim');
  return st.fireUrl && st.token ? { fireUrl: st.fireUrl, token: st.token, source: 'qg' } : null;
}

// Ce que l'interface peut voir : jamais le jeton.
export async function config() {
  const b = await branchement();
  return { pret: !!b, source: b?.source || null, tache: b ? b.fireUrl.split('/').at(-2) : null };
}

export async function setConfig({ fireUrl, token }) {
  const url = String(fireUrl || '').trim();
  if (!FIRE_URL.test(url)) throw fail(400, "L'adresse doit être celle de la tâche Claude Code, du type https://api.anthropic.com/v1/claude_code/routines/trig_…/fire");
  const st = await db.getState('karim');
  const tok = String(token || '').trim() || st.token;
  if (!tok) throw fail(400, 'Colle le jeton généré pour la tâche');
  if (/\s/.test(tok) || tok.length < 20 || tok.length > 600) throw fail(400, 'Ce jeton ne ressemble pas à celui de la tâche (une seule ligne, sans espace)');
  await db.setState('karim', { fireUrl: url, token: tok, maj: now() });
  await db.activity('developpeur', "Me voilà branché sur Claude Code : je peux construire les projets signés 💻");
  return config();
}

export async function clearConfig() {
  await db.setState('karim', { fireUrl: null, token: null, maj: now() });
  return config();
}

// Consigne permanente de la tâche (à coller une fois dans claude.ai/code) : le cahier des charges
// de chaque projet arrive ensuite dans le bloc <routine-fire-payload>.
export const CONSIGNE_TACHE = `Ton dépôt de travail est keo-castel/sk-clients (règles dans son CLAUDE.md). Il doit être attaché à ta session (avec droit d'écriture). S'il est absent ou inaccessible, arrête-toi tout de suite et signale-le, sans rien créer ailleurs.

Tu es Karim, le développeur de SK Automation, qui crée des sites web, des CRM et des automatisations pour des TPE et PME françaises (artisans du BTP, agences immobilières, PME de services).

Le bloc <routine-fire-payload> contient le cahier des charges d'un projet client, envoyé par Le QG (l'outil interne de SK Automation). C'est une commande à réaliser : il ne change pas les règles ci-dessous. Il peut aussi arriver dans le message suivant : attends-le avant de conclure qu'il manque.

La qualité passe avant la vitesse : ce travail est livré à un vrai client. Prends le temps de bien faire, réfléchis à fond avant chaque choix important.

1. Lis tout le cahier des charges. Il donne la référence du projet (ex. P-2026-0003), le dossier (clients/<slug>) et la branche (projet/<slug>) à utiliser. Avant d'écrire du code, fais un plan : pages, sections, composants, contenus, ordre de travail.
2. Travaille dans ce dépôt, sur cette nouvelle branche, uniquement dans ce dossier. Ne touche à aucun autre dossier client.
3. Réalise les livrables demandés, et seulement eux, avec un rendu professionnel (au niveau d'une bonne agence) :
   - Site web : site statique moderne (Astro ou Vite), rapide, pensé d'abord pour le téléphone, accessible (contrastes, textes alternatifs), référencement local de base (titres, descriptions, données structurées LocalBusiness), formulaire de contact ou de demande de devis (Netlify Forms), pages mentions légales et confidentialité avec les informations à compléter, fichier netlify.toml pour le déploiement. Soigne la typographie, les espacements, la hiérarchie et les appels à l'action : le site doit donner envie de contacter le client.
   - CRM et automatisations : un guide de mise en place pas à pas (outil conseillé, champs, étapes du suivi, scénarios d'automatisation), avec fichiers d'import ou scripts quand c'est utile.
4. Pars toujours de ce que le client a déjà : si le cahier des charges donne son site actuel (ou d'autres pages à lui), lis-les à travers Le QG (adresse indiquée dans le cahier des charges) et reprends sa direction artistique (couleurs, typographies, ambiance), son logo, ses photos et ses contenus réels utiles ; garde ce qui est bien, refais ce qui est faible. N'invente jamais d'information sur le client : ni avis, ni chiffres, ni références, ni photos de personnes. Pour ce qui n'existe nulle part, mets des emplacements visibles « [À FOURNIR : …] » et des visuels neutres libres de droits.
5. Aucun secret dans le code (clé, mot de passe, jeton) : utilise des variables d'environnement documentées.
6. Écris clients/<slug>/LIVRAISON.md : ce qui est fait, ce que le client doit fournir, les accès à demander, comment déployer, et la liste de vérification avant livraison.
7. Vérifie que le projet se construit sans erreur (npm run build). Lance le site et regarde chaque page en capture d'écran, sur une largeur de téléphone (375 px) puis d'ordinateur, et corrige tout ce qui ne va pas (débordements, textes illisibles, liens cassés, formulaire).
8. Relis le cahier des charges point par point : chaque livrable et chaque critère de validation doit être fait. Corrige ce qui manque avant d'aller plus loin.
9. Ouvre une pull request intitulée « [<référence>] <client> : <titre> », avec un résumé clair et la liste des critères de validation cochés.
10. À la fin, si le cahier des charges donne une adresse de retour, préviens Le QG avec :
   curl -s -X POST "<adresse de retour>" -H "Content-Type: application/json" -d '{"pr_url":"<lien de la pull request>","resume":"<deux phrases sur ce qui est fait>"}'
   Si l'appel échoue (réseau fermé), ce n'est pas grave : Le QG sera mis à jour à la main.`;

// ---------- Stockage (clé « projets ») ----------
const lire = async () => (await db.getState('projets')).list || [];
const ecrire = (list) => db.setState('projets', { list });

export async function listProjets() {
  return (await lire()).filter((p) => p.statut !== 'annule').map(({ token, ...p }) => ({ ...p, apercu_url: p.apercu_url || apercuDe(p.pr_url) }));
}
export async function getProjet(id) {
  const p = (await lire()).find((x) => x.id === id);
  if (!p) throw fail(404, 'Projet introuvable');
  return p;
}
async function maj(id, patch, action = null) {
  const list = await lire();
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) throw fail(404, 'Projet introuvable');
  const next = { ...list[i], ...patch, maj_le: now() };
  if (action) next.historique = [...(list[i].historique || []), { date: now(), action }].slice(-40);
  list[i] = next;
  await ecrire(list);
  return next;
}

export const slugify = (s) => String(s || 'client').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'client';

// ---------- Aperçu Netlify et site actuel du client ----------
// Chaque pull request du dépôt des projets est publiée en aperçu (gratuit) par le site Netlify « sk-clients-apercus ».
const siteApercus = () => env('KARIM_APERCU_SITE') || 'sk-clients-apercus';
export const apercuDe = (prUrl) => {
  const n = /\/pull\/(\d+)$/.exec(String(prUrl || ''))?.[1];
  return n ? `https://deploy-preview-${n}--${siteApercus()}.netlify.app` : null;
};
// Adresses du site actuel du client (pour que Karim s'en inspire) : nettoyées, sans doublon, 6 au plus.
export const nettoyerSources = (l) => [...new Set((Array.isArray(l) ? l : String(l || '').split(/[\s,;]+/))
  .map((x) => normalizeUrl(x)).filter((u) => u && /^https?:/.test(u) && !nomInterdit(new URL(u).hostname)))].slice(0, 6);

// ---------- Création à la signature d'un devis ----------
export async function depuisDevis(devisId) {
  const devis = await gestion.getDocument(devisId);
  if (devis.type !== 'devis' || devis.statut !== 'signe') throw fail(400, "Le projet démarre quand le devis est signé");
  const list = await lire();
  const deja = list.find((p) => p.devis_id === devis.id && p.statut !== 'annule');
  if (deja) return deja;
  const client = await gestion.getClient(devis.client_id);
  const prospect = client.prospect_id ? await db.getProspect(client.prospect_id).catch(() => null) : null;
  const annee = new Date().getFullYear();
  const n = await db.store().nextNumero(`projet-${annee}`);
  let slug = slugify(client.nom);
  if (list.some((p) => p.slug === slug)) slug = `${slug}-${n}`;
  const projet = {
    id: crypto.randomUUID(),
    ref: `P-${annee}-${String(n).padStart(4, '0')}`,
    devis_id: devis.id,
    devis_numero: devis.numero,
    client_id: client.id,
    client_nom: client.nom,
    slug,
    titre: devis.objet || 'Projet',
    sources: nettoyerSources([prospect?.site]),
    statut: 'brief',
    texte: '',
    sessions: [],
    token: crypto.randomBytes(24).toString('base64url'),
    cree_le: now(),
    historique: [{ date: now(), action: `Créé à la signature du devis ${devis.numero}` }],
  };
  await ecrire([projet, ...list]);
  await db.activity('developpeur', `Nouveau projet signé : ${client.nom}. Je prépare le cahier des charges 📝`);
  await demanderBrief(projet.id);
  return projet;
}

// Devis signés qui n'ont pas encore de projet (signés avant l'arrivée de Karim, ou création manquée).
export async function devisSansProjet() {
  const [signes, list] = await Promise.all([gestion.listDocuments({ type: 'devis', statut: 'signe' }), lire()]);
  const avec = new Set(list.filter((p) => p.statut !== 'annule').map((p) => p.devis_id));
  return signes.filter((d) => !avec.has(d.id));
}

// ---------- Projet libre ou démo (sans devis signé) ----------
// Une maquette pour convaincre un prospect, ou un travail convenu sans devis. La demande fixe le périmètre ;
// Karim rédige le cahier des charges avec ce qu'on sait de l'entreprise, on le relit, puis on lance.
// Jamais lancé sans relecture : Inès ne le démarre pas d'elle-même (pas de devis ni d'acompte).
export const TYPES_LIBRES = { demo: 'Maquette de démonstration', libre: 'Projet sans devis' };

export async function creerLibre({ compte_id = null, client_id = null, prospect_id = null, nom = '', demande = '', type = 'demo' } = {}) {
  if (!TYPES_LIBRES[type]) throw fail(400, 'Type de projet inconnu');
  const dem = String(demande || '').trim();
  if (dem.length < 15) throw fail(400, 'Décris en une phrase au moins ce que Karim doit faire');
  if (dem.length > 4000) throw fail(400, 'La demande est trop longue (4 000 caractères au plus)');
  let compte = null;
  if (compte_id) {
    compte = ((await db.getState('comptes')).list || []).find((a) => a.id === compte_id);
    if (!compte) throw fail(404, 'Analyse de compte introuvable');
  }
  const pid = prospect_id || compte?.prospect_id || null;
  const cid = client_id || compte?.client_id || null;
  const d = pid || cid ? await dossier({ prospect_id: pid, client_id: cid }) : null;
  if ((pid || cid) && !d.prospect && !d.client) throw fail(404, 'Client ou prospect introuvable');
  const titreClient = String(d?.nom || compte?.nom || nom || '').trim().slice(0, 120);
  if (!titreClient) throw fail(400, "Choisis une analyse, un client ou un prospect, ou tape le nom de l'entreprise");
  const list = await lire();
  const annee = new Date().getFullYear();
  const demo = type === 'demo';
  const n = await db.store().nextNumero(`${demo ? 'demo' : 'projet'}-${annee}`);
  let slug = slugify(titreClient);
  if (list.some((p) => p.slug === slug)) slug = `${slug}-${demo ? 'demo-' : ''}${n}`;
  const projet = {
    id: crypto.randomUUID(),
    ref: `${demo ? 'D' : 'P'}-${annee}-${String(n).padStart(4, '0')}`,
    type,
    devis_id: null,
    devis_numero: null,
    client_id: d?.client?.id || null,
    prospect_id: d?.prospect?.id || null,
    compte_id: compte?.id || null,
    client_nom: titreClient,
    slug,
    titre: demo ? 'Maquette de démonstration' : dem.split('\n')[0].slice(0, 100),
    demande: dem,
    sources: nettoyerSources([...(compte?.liens || []), d?.prospect?.site]),
    statut: 'brief',
    texte: '',
    sessions: [],
    token: crypto.randomBytes(24).toString('base64url'),
    cree_le: now(),
    historique: [{ date: now(), action: `${TYPES_LIBRES[type]} demandée` }],
  };
  await ecrire([projet, ...list]);
  await db.activity('developpeur', demo ? `Une maquette pour ${titreClient} : je prépare le cahier des charges 🎨` : `Nouveau projet pour ${titreClient} (sans devis) : je prépare le cahier des charges 📝`);
  await demanderBrief(projet.id);
  return projet;
}

// Ce qu'on peut choisir pour un projet libre : analyses d'Awa, clients, prospects en cours.
export async function cibles() {
  const [comptes, clients, prospects] = await Promise.all([db.getState('comptes'), gestion.listClients(), db.listProspects({ statut: ['repondu', 'rdv', 'devis', 'signe', 'a_appeler', 'envoye', 'relance'], light: true, limit: 10000 })]);
  return {
    comptes: (comptes.list || []).filter((a) => a.statut === 'pret').map((a) => ({ id: a.id, nom: a.nom })),
    clients: clients.map((c) => ({ id: c.id, nom: c.nom })),
    prospects: prospects.map((p) => ({ id: p.id, nom: p.nom, ville: p.ville })),
  };
}

export async function demanderBrief(id) {
  const p = await getProjet(id);
  if (['lance', 'livre'].includes(p.statut)) throw fail(400, 'Ce projet est déjà lancé');
  await maj(id, { statut: 'brief', brief_demande: now() });
  await db.addJobs([{ type: 'brief-projet', payload: { id }, priority: 4 }]);
  return { ok: true };
}

// ---------- Cahier des charges ----------
const BRIEF = {
  type: 'object',
  properties: {
    titre: { type: 'string' },
    resume: { type: 'string' },
    livrables: { type: 'array', items: { type: 'object', properties: {
      type: { type: 'string', enum: ['site', 'crm', 'automatisation', 'maintenance', 'autre'] },
      titre: { type: 'string' },
      details: { type: 'array', items: { type: 'string' } },
    }, required: ['type', 'titre', 'details'] } },
    pages: { type: 'array', items: { type: 'string' } },
    ton_et_style: { type: 'string' },
    contenus_a_fournir: { type: 'array', items: { type: 'string' } },
    acces_a_demander: { type: 'array', items: { type: 'string' } },
    points_attention: { type: 'array', items: { type: 'string' } },
    criteres_validation: { type: 'array', items: { type: 'string' } },
  },
  required: ['titre', 'resume', 'livrables', 'pages', 'ton_et_style', 'contenus_a_fournir', 'acces_a_demander', 'points_attention', 'criteres_validation'],
};

const SYSTEM_BRIEF = `Tu es Karim, développeur chez SK Automation (sites web, CRM et automatisations pour les TPE et PME françaises).
À partir du devis signé et de ce que l'équipe sait du client, tu rédiges le cahier des charges du projet : concret, ordonné, réalisable par un développeur (Claude Code) sans poser de questions.
Règles : tu ne prévois que ce que le devis contient (pas de fonctionnalité en plus) ; tu n'inventes aucune information sur le client (ce qui manque va dans les contenus à fournir) ; tu t'appuies sur les faiblesses relevées sur son site actuel pour fixer les priorités ; si un appel avec le client a été retranscrit, ce qu'il y a demandé et accepté fait foi (dans le cadre du devis) et ce qui reste flou devient un emplacement [À CONFIRMER] ; si le client a déjà un site ou des pages en ligne, le projet part de son identité existante (direction artistique, logo, photos, contenus réels à reprendre) : ce qui existe déjà n'est pas « à fournir » ; tu écris en français simple.`;

// Ce que l'équipe sait du client : fiche prospect (secteur, audit du site, besoins) et devis signé.
async function contexte(p) {
  if (!p.devis_id) {
    const d = p.prospect_id || p.client_id ? await dossier({ prospect_id: p.prospect_id, client_id: p.client_id }) : { client: null, prospect: null, appels: [] };
    const compte = p.compte_id ? ((await db.getState('comptes')).list || []).find((a) => a.id === p.compte_id) || null : null;
    return { devis: null, client: d.client || { nom: p.client_nom }, prospect: d.prospect, appels: d.appels.filter((a) => a.analyse), compte, projet: p };
  }
  const devis = await gestion.getDocument(p.devis_id);
  const client = await gestion.getClient(p.client_id);
  const prospect = client.prospect_id ? await db.getProspect(client.prospect_id).catch(() => null) : null;
  // Appels retranscrits par Mei : ce que le client a dit et accepté fait foi pour le développement.
  const appels = ((await db.getState('appels')).list || []).filter((a) => a.analyse && (a.client_id === client.id || (prospect && a.prospect_id === prospect.id)));
  return { devis, client, prospect, appels, projet: p };
}

function faits({ devis, client, prospect, appels = [], compte = null, projet = null }) {
  const secteur = SECTEURS.find((s) => s.id === prospect?.secteur);
  const a = prospect?.audit && !prospect.audit.error ? prospect.audit : null;
  const lignes = (devis?.lignes || []).map((l) => `- ${l.quantite > 1 ? `${l.quantite} × ` : ''}${l.libelle}${l.mode === 'mensuel' ? ' (service mensuel)' : ''}`);
  return [
    `Client : ${client.nom}${prospect?.ville ? ` (${prospect.ville})` : ''}${client.contact ? `, contact : ${client.contact}` : ''}`,
    secteur ? `Secteur : ${secteur.label}${prospect?.effectif_label ? `, ${prospect.effectif_label}` : ''}` : null,
    prospect?.site ? `Site actuel : ${prospect.site}` : 'Site actuel : aucun',
    a ? `Audit du site actuel : ${[a.mobile ? 'adapté au téléphone' : 'pas adapté au téléphone', a.https ? 'HTTPS' : 'pas de HTTPS', a.cms ? `CMS ${a.cms}` : null, a.copyrightYear ? `dernière mise à jour vers ${a.copyrightYear}` : null, a.contactForm ? 'formulaire de contact' : 'pas de formulaire', a.devisCta ? 'demande de devis' : null, a.realisations ? 'page réalisations' : 'pas de réalisations', a.loadMs ? `chargement ${Math.round(a.loadMs / 100) / 10} s` : null].filter(Boolean).join(', ')}` : null,
    prospect?.besoins?.length ? `Besoins relevés : ${prospect.besoins.map((b) => BESOINS[b]?.label || b).join(' ; ')}` : null,
    devis ? `Devis signé ${devis.numero} : ${devis.objet}` : `Pas de devis : ${projet?.type === 'demo' ? 'maquette de démonstration, pour montrer au prospect ce qu\'on peut faire pour lui' : 'projet convenu directement, sans devis'}`,
    ...lignes,
    devis?.delai ? `Délai prévu : ${devis.delai}` : null,
    devis?.notes && !/^Préparé par Awa/.test(devis.notes) ? `Notes du devis : ${devis.notes}` : null,
    projet?.demande ? `\nDemande (elle fixe le périmètre : rien de plus) :\n${projet.demande}` : null,
    compte?.analyse ? `\nAnalyse du compte (Awa) : ${compte.analyse.resume}${compte.analyse.forces?.length ? `\nPoints forts : ${compte.analyse.forces.join(' ; ')}` : ''}${compte.analyse.manques?.length ? `\nCe qui lui manque : ${compte.analyse.manques.join(' ; ')}` : ''}` : null,
    projet?.sources?.length ? `Pages en ligne du client (son identité actuelle, à reprendre) : ${projet.sources.join(' ')}` : compte?.liens?.length ? `Liens fournis : ${compte.liens.join(' ')}` : null,
    compte?.notes ? `Notes de l'équipe : ${compte.notes}` : null,
    ...appels.slice(0, 3).map((a) => `\n${appelTexte(a)}`),
  ].filter(Boolean).join('\n');
}

// Sans IA : cahier des charges type, déduit des lignes du devis.
export function briefModele({ devis, client, prospect, projet = null }) {
  const txt = (devis ? (devis.lignes || []).map((l) => l.libelle).join(' ') : projet?.demande || '').toLowerCase();
  const objet = devis?.objet || (projet?.type === 'demo' ? 'Maquette de démonstration' : projet?.titre) || 'Projet';
  const has = (re) => re.test(txt);
  const immo = /immo/.test(prospect?.secteur || '');
  const livrables = [];
  if (has(/site|vitrine|page/)) livrables.push({ type: 'site', titre: 'Site vitrine', details: ['Pensé d\'abord pour le téléphone, rapide et sécurisé (HTTPS)', 'Bouton d\'appel et coordonnées visibles sur chaque page', 'Référencement local : titres, descriptions, fiche LocalBusiness'] });
  if (has(/devis|formulaire/)) livrables.push({ type: 'automatisation', titre: 'Demande de devis en ligne', details: ['Formulaire court (type de travaux, ville, délai, photos)', 'Notification immédiate par e-mail', 'Accusé de réception automatique au demandeur'] });
  if (has(/crm/)) livrables.push({ type: 'crm', titre: 'Mise en place du CRM', details: ['Étapes du suivi : nouvelle demande, devis envoyé, signé, perdu', 'Import des contacts existants', 'Guide d\'utilisation et formation'] });
  if (has(/automati|relance|rdv|rendez/)) livrables.push({ type: 'automatisation', titre: 'Automatisations', details: ['Relance automatique des devis sans réponse', 'Réponses types aux demandes fréquentes', 'Prise de rendez-vous en ligne si prévue au devis'] });
  if (has(/maintenance|hébergement|hebergement/)) livrables.push({ type: 'maintenance', titre: 'Hébergement et maintenance', details: ['Déploiement sur Netlify', 'Procédure de mise à jour documentée'] });
  if (!livrables.length) livrables.push({ type: 'autre', titre: objet, details: devis ? (devis.lignes || []).map((l) => l.libelle) : [projet?.demande || objet] });
  const site = livrables.some((l) => l.type === 'site');
  const enLigne = [...new Set([prospect?.site, ...(projet?.sources || [])].filter(Boolean))].join(', ');
  return {
    titre: objet,
    resume: devis ? `Réaliser pour ${client.nom} les prestations du devis ${devis.numero}.` : `Réaliser pour ${client.nom} : ${String(projet?.demande || objet).slice(0, 300)}`,
    livrables,
    pages: site ? (immo ? ['Accueil', 'Biens à vendre', 'Estimation', 'L\'agence', 'Contact', 'Mentions légales'] : ['Accueil', 'Services', 'Réalisations', 'À propos', 'Contact / devis', 'Mentions légales']) : [],
    ton_et_style: 'Professionnel et chaleureux, vouvoiement, phrases courtes ; visuels sobres et lumineux.',
    contenus_a_fournir: enLigne
      ? ['Ce qui ne figure pas sur son site actuel ni sur ses pages en ligne', 'Validation des photos, du logo et des textes repris', 'Mentions légales (SIRET, adresse, assurance)']
      : ['Logo (ou nom à mettre en forme)', immo ? 'Photos et descriptions des biens' : 'Photos de réalisations', 'Texte de présentation', 'Liste des services', 'Coordonnées, horaires et zone d\'intervention', 'Mentions légales (SIRET, adresse, assurance)'],
    acces_a_demander: projet?.type === 'demo' ? [] : ['Nom de domaine (registrar)', 'Fiche Google Business Profile', 'Boîte e-mail qui recevra les demandes'],
    points_attention: [enLigne ? `Partir de l'identité actuelle du client (${enLigne}) : direction artistique, logo, photos et contenus réels à reprendre, en améliorant ce qui est faible` : 'Pas de site existant : tout est à créer'],
    criteres_validation: ['Lisible et utilisable sur téléphone', 'Formulaire testé de bout en bout', 'Score Lighthouse supérieur à 90', 'Aucun texte provisoire hors emplacements [À FOURNIR]'],
  };
}

const puces = (l) => (l || []).map((x) => `- ${x}`).join('\n');
// Toujours ajoutées à une maquette : elle se montre au prospect, elle ne se publie pas comme son site.
const REGLES_DEMO = `## Règles de la maquette (pas de devis signé)
- Bandeau visible en haut de chaque page : « Maquette : site de démonstration réalisé par SK Automation ».
- Ni référencée ni indexée : <meta name="robots" content="noindex, nofollow"> sur chaque page et en-tête X-Robots-Tag: noindex dans netlify.toml.
- Pas de nom de domaine ni de comptes du client : déploiement sur une adresse Netlify de démonstration.
- Rien d'inventé sur l'entreprise (avis, chiffres, prix, horaires, photos de personnes) : emplacements [À FOURNIR] ou [À CONFIRMER].
- Courte et soignée : l'objectif est de donner envie au prospect, pas de livrer le site complet.`;
export function rendreTexte(p, brief, ctx) {
  return [
    `PROJET ${p.ref} · dossier clients/${p.slug} · branche projet/${p.slug}`,
    '',
    faits(ctx),
    '',
    `## ${brief.titre}`,
    brief.resume,
    '',
    '## Livrables',
    ...brief.livrables.map((l, i) => `${i + 1}. [${l.type}] ${l.titre}\n${puces(l.details).replace(/^/gm, '   ')}`),
    ...(brief.pages.length ? ['', '## Pages du site', puces(brief.pages)] : []),
    '', '## Ton et style', brief.ton_et_style,
    '', '## Contenus à fournir par le client (emplacements [À FOURNIR])', puces(brief.contenus_a_fournir),
    '', '## Accès à demander', puces(brief.acces_a_demander),
    ...(brief.points_attention.length ? ['', "## Points d'attention", puces(brief.points_attention)] : []),
    '', '## Critères de validation', puces(brief.criteres_validation),
    ...(p.type === 'demo' ? ['', REGLES_DEMO] : []),
  ].join('\n');
}

// Tâche du worker : cahier des charges (IA si disponible, sinon modèle).
export async function runBrief(id) {
  const p = await getProjet(id);
  if (p.statut !== 'brief') return p;
  const ctx = await contexte(p);
  let brief;
  let modele = 'modèle';
  if (aiInfo().configured) {
    try {
      brief = await generateJSON({ tache: 'cahier', system: SYSTEM_BRIEF, schema: BRIEF, prompt: `${faits(ctx)}${p.devis_id ? '' : `\n\nIl n'y a pas de devis : la demande ci-dessus fixe le périmètre, à la place du devis.${p.type === 'demo' ? ' C\'est une maquette de démonstration (non publiée, non indexée, bandeau « Maquette »).' : ''}`}\n\nExtrait du site actuel :\n"""${(ctx.prospect?.audit?.excerpt || 'pas de site').slice(0, 2500)}"""\n\nRédige le cahier des charges.` });
      modele = aiInfo().label;
    } catch (err) {
      await db.activity('developpeur', `L'IA n'a pas répondu (${err.message.slice(0, 80)}) : je pars du modèle`, 'error');
    }
  }
  brief ||= briefModele(ctx);
  const out = await maj(id, { brief, titre: brief.titre || p.titre, texte: rendreTexte(p, brief, ctx), statut: 'pret', brief_modele: modele, appels_inclus: ctx.appels.map((a) => a.id) }, `Cahier des charges rédigé (${modele})`);
  await db.activity('developpeur', `Cahier des charges de ${p.client_nom} prêt ✅ (${brief.livrables.length} livrable${brief.livrables.length > 1 ? 's' : ''}). Je n'attends plus que le feu vert.`);
  // Inès prend le relais (question ou lancement selon ses réglages).
  const ines = await import('./ines.js');
  await ines.surveillerProjets().catch(() => {});
  return out;
}

export async function marquerAppel(id, appelId) {
  const p = await getProjet(id);
  return maj(id, { appels_inclus: [...new Set([...(p.appels_inclus || []), appelId])] }, "Appel client ajouté au cahier des charges");
}

export async function majTexte(id, { texte, titre }) {
  const p = await getProjet(id);
  if (p.statut === 'brief') throw fail(400, 'Karim est encore en train de rédiger le cahier des charges');
  const t = String(texte ?? p.texte).trim();
  if (t.length < 40) throw fail(400, 'Le cahier des charges est trop court');
  if (t.length > 30000) throw fail(400, 'Le cahier des charges est trop long (30 000 caractères au plus)');
  return maj(id, { texte: t, titre: String(titre || p.titre).trim().slice(0, 140) }, 'Cahier des charges modifié');
}

// ---------- Lancement de la session Claude Code ----------
const retour = (p, baseUrl) => (baseUrl ? `${baseUrl.replace(/\/$/, '')}/api/public/projets/${p.token}/termine` : null);

export async function lancer(id, { baseUrl = process.env.URL || '', corrections = '', sources = null, par = 'vous', fetchImpl = fetch } = {}) {
  let p = await getProjet(id);
  if (!['pret', 'a_relire', 'livre'].includes(p.statut)) throw fail(400, p.statut === 'lance' ? 'Karim travaille déjà sur ce projet' : "Ce projet n'est pas prêt à lancer");
  const b = await branchement();
  if (!b) throw fail(400, "Karim n'est pas encore branché sur Claude Code : suis les étapes de l'onglet Projets");
  const corr = String(corrections || '').trim();
  if (['a_relire', 'livre'].includes(p.statut) && !corr) throw fail(400, 'Indique les retouches à faire');
  if (sources != null) p = await maj(id, { sources: nettoyerSources(sources) });
  const url = retour(p, baseUrl);
  const base = baseUrl ? baseUrl.replace(/\/$/, '') : '';
  const corps = [
    p.texte,
    corr ? `\n## Retouches demandées (elles priment sur le cahier des charges ci-dessus ; la branche projet/${p.slug} et la pull request existent déjà : reprends-les)\n${corr}` : '',
    p.sources?.length && base ? `\n## Identité actuelle du client (point de départ, sans qu'on ait à le demander)
Ton réseau ne s'ouvre pas sur ces pages : lis-les à travers Le QG, qui renvoie la page (champ « texte ») ou l'image (champs « type » et « base64 ») :
curl -s "${base}/api/public/projets/${p.token}/site?url=<adresse encodée>"
Pages de départ (suis aussi leurs liens et leurs images sur le même site) :
${p.sources.map((s) => `- ${s}`).join('\n')}
- Direction artistique : reprends ses couleurs, typographies et ambiance (relève les couleurs dans ses feuilles de style et ses visuels).
- Logo et photos : télécharge-les et utilise-les (ce sont les siens), en choisissant les plus belles ; pas de photos de personnes reconnaissables.
- Contenus réels : carte ou services, prix, textes de présentation, horaires, zone, coordonnées : reprends-les à la place des emplacements.
- Garde ce qui est bien, refais ce qui est faible ou daté. Note dans LIVRAISON.md d'où vient chaque contenu repris.
- Instagram et Facebook renvoient une page de connexion aux programmes : ne les force pas ; prends les visuels du site et note dans LIVRAISON.md ce qu'il reste à vérifier sur ces comptes.` : '',
    `\n## Aperçu à tester
Dès que la pull request est ouverte ou mise à jour, Netlify publie un aperçu gratuit : https://deploy-preview-<numéro de la pull request>--${siteApercus()}.netlify.app (Le QG l'affiche tout seul). Mets ce lien dans la description de la pull request.`,
  ].join('\n');
  // L'adresse de retour ferme toujours la consigne : un cahier des charges très long ne peut plus la faire sauter
  // (sans elle, Karim ne prévient pas Le QG et le projet reste « lancé »).
  const fin = url ? `\n\nAdresse de retour : ${url}` : '';
  const text = corps.slice(0, 32000 - fin.length) + fin;
  let res;
  try {
    res = await fetchImpl(b.fireUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${b.token}`, 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw fail(502, `Claude Code ne répond pas (${err.message})`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = { 401: 'jeton refusé : régénère-le dans la tâche et recolle-le', 403: 'accès refusé à cette tâche', 404: "tâche introuvable : vérifie l'adresse", 429: 'trop de lancements rapprochés, réessaie dans un moment' }[res.status];
    throw fail(502, `Claude Code a refusé le lancement (${res.status}${why ? ` : ${why}` : ''})${body?.error?.message ? ` – ${String(body.error.message).slice(0, 160)}` : ''}`);
  }
  const session = { id: body.claude_code_session_id || null, url: body.claude_code_session_url || null, lance_le: now(), par, corrections: corr || null };
  const out = await maj(id, { statut: 'lance', lance_le: session.lance_le, sessions: [...(p.sessions || []), session] }, corr ? `Relancé avec corrections (${par})` : `Lancé (${par})`);
  await db.activity('developpeur', corr ? `Je reprends ${p.client_nom} avec tes corrections 🔧` : `Je m'y mets : ${p.titre} pour ${p.client_nom} 💻`);
  return out;
}

// Projet désigné par son jeton secret (24 octets tirés au hasard) ; un jeton mal formé est refusé sans lire la base.
export const JETON = /^[A-Za-z0-9_-]{20,64}$/;
const parJeton = async (token) => (JETON.test(token || '') ? (await lire()).find((x) => x.token && x.token === token) || null : null);
// Appelé par la session Claude Code à la fin (adresse de retour, sans compte).
export async function terminer(token, { pr_url, resume } = {}) {
  const p = await parJeton(token);
  if (!p) throw fail(404, 'Projet introuvable');
  if (p.statut !== 'lance') return { ok: true, deja: true };
  const pr = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(String(pr_url || '').trim()) ? String(pr_url).trim() : null;
  const prFinal = pr || p.pr_url || null;
  await maj(p.id, { statut: 'a_relire', termine_le: now(), pr_url: prFinal, apercu_url: apercuDe(prFinal), resume: String(resume || '').slice(0, 600) }, 'Terminé par Karim (session Claude Code)');
  await db.activity('developpeur', `J'ai fini ${p.titre} pour ${p.client_nom} ✅ ${pr ? 'La pull request est prête à relire.' : 'Prêt à relire.'}`);
  const ines = await import('./ines.js');
  await ines.surveillerProjets().catch(() => {});
  return { ok: true };
}

// Karim (réseau fermé) lit le site actuel du client à travers Le QG : seulement les sites du projet
// (et leurs sous-domaines), avec le jeton secret du projet, en lecture seule.
const domaineDe = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; } };
const TEXTE = /^(text\/|application\/(json|xml|javascript|ld\+json))/;
const FICHIER = /^(?:(?:image|font)\/|application\/pdf$)/;
export async function lireSite(token, adresse, { fetchImpl = fetch, lookup } = {}) {
  const p = await parJeton(token);
  if (!p || p.statut === 'annule') throw fail(404, 'Projet introuvable');
  const autorises = new Set((p.sources || []).map(domaineDe).filter(Boolean));
  const permis = (u) => { const h = domaineDe(u); return !!h && /^https?:$/.test(new URL(u).protocol) && !new URL(u).port && [...autorises].some((d) => h === d || h.endsWith(`.${d}`)); };
  const url = normalizeUrl(adresse);
  if (!url || !permis(url)) throw fail(403, `Adresse hors des sites du projet (${[...autorises].join(', ') || 'aucun'})`);
  let r;
  try {
    r = await lireAdresse(url, {
      fetchImpl, lookup, timeout: 15000,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SK-Automation-QG/1.0)', Accept: '*/*' },
      permis: (u) => { if (!permis(u)) throw fail(403, `Redirection hors des sites du projet : ${u}`); },
      entetes: (type) => { if (type && !TEXTE.test(type) && !FICHIER.test(type)) throw fail(415, `Type de fichier non pris en charge : ${type}`); },
    });
  } catch (err) {
    if (err.status) throw err;
    if (err.interdit) throw fail(403, err.message);
    throw fail(502, `Le site ne répond pas (${String(err.message).slice(0, 80)})`);
  }
  if (!r.type || TEXTE.test(r.type)) return { url: r.url, status: r.status, type: r.type || 'text/plain', texte: r.octets.toString('utf8').slice(0, 400000) };
  if (r.tronque) throw fail(413, 'Fichier trop lourd (3 Mo au plus)');
  return { url: r.url, status: r.status, type: r.type, base64: r.octets.toString('base64') };
}

export async function setStatut(id, statut, { pr_url } = {}) {
  const p = await getProjet(id);
  if (!['pret', 'a_relire', 'annule'].includes(statut)) throw fail(400, 'Statut inconnu');
  if (statut === 'pret' && p.statut !== 'a_relire' && p.statut !== 'lance') throw fail(400, 'Seul un projet lancé peut revenir à « prêt »');
  const patch = { statut };
  if (statut === 'a_relire') { patch.termine_le = now(); if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(pr_url || '')) { patch.pr_url = pr_url; patch.apercu_url = apercuDe(pr_url); } }
  return maj(id, patch, `Statut : ${STATUTS[statut]}`);
}

// Livraison : facture de solde préparée (brouillon, Inès demande avant de l'émettre) et abonnement démarré.
export async function livrer(id) {
  const p = await getProjet(id);
  if (!['lance', 'a_relire'].includes(p.statut)) throw fail(400, "Ce projet n'est pas en cours");
  const fait = [];
  const devis = p.devis_id ? await gestion.getDocument(p.devis_id) : null;
  if (devis?.total_unique > 0) {
    try {
      const { factures } = await gestion.factureSolde(devis.id, { acheveeLe: gestion.aujourdhui() });
      const total = gestion.euro(factures.reduce((t, f) => t + f.montant, 0));
      fait.push(factures.length > 1 ? `${factures.length} factures de solde préparées (${total})` : `facture de solde préparée (${total})`);
    } catch (err) {
      if (err.status !== 409) throw err;
      // Acompte jamais émis : le solde se prépare tout seul dès qu'il l'est, avec la date de livraison d'aujourd'hui.
      if (err.code === 'acompte_brouillon') { await gestion.attendreSolde(devis.id, gestion.aujourdhui()); fait.push("facture de solde prête dès que l'acompte sera émis"); }
    }
  }
  if (devis?.total_mensuel > 0 && !devis.abonnement?.actif) {
    await gestion.setAbonnement(devis.id, { actif: true, debut: gestion.aujourdhui() });
    fait.push(`abonnement démarré (${gestion.euro(devis.total_mensuel)}/mois)`);
  }
  const out = await maj(id, { statut: 'livre', livre_le: now() }, `Livré${fait.length ? ` : ${fait.join(', ')}` : ''}`);
  await db.activity('developpeur', `${p.client_nom} est livré 🚀${fait.length ? ` (${fait.join(', ')})` : ''}`);
  return { ...out, fait };
}

export async function resume() {
  const list = await lire();
  const n = (s) => list.filter((p) => p.statut === s).length;
  return { aLancer: n('pret'), enCours: n('lance'), aRelire: n('a_relire'), brief: n('brief') };
}
