// Les appels clients :
// - Hugo prépare un brief avant chaque appel (qui, chiffres, ce qu'on a vu, offre conseillée, questions, objections) ;
// - Mei retranscrit l'appel (transcription Google Meet collée, fichier texte ou enregistrement audio court)
//   et en tire ce qui a été dit et ce que le client a accepté ; Karim s'en sert pour le développement.
import crypto from 'node:crypto';
import * as db from './db.js';
import * as gestion from './gestion.js';
import { generateJSON, aiInfo } from './ai/providers.js';
import { BESOINS } from './rules.js';
import { SECTEURS } from './sectors.js';
import { offreAdaptee, euros, PALIERS } from './finances.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();
const puces = (l = []) => l.map((x) => `- ${x}`).join('\n');
export const AUDIO_MAX = 4_000_000; // octets : limite d'une requête vers le serveur

// ---------- Contexte commun (prospect, client, documents, appels passés) ----------
export async function dossier({ prospect_id = null, client_id = null } = {}) {
  let prospect = prospect_id ? await db.getProspect(prospect_id).catch(() => null) : null;
  let client = client_id ? await gestion.getClient(client_id).catch(() => null) : null;
  if (!client && prospect) client = (await gestion.listClients()).find((c) => c.prospect_id === prospect.id) || null;
  if (!prospect && client?.prospect_id) prospect = await db.getProspect(client.prospect_id).catch(() => null);
  const docs = client ? (await gestion.listDocuments({})).filter((d) => d.client_id === client.id) : [];
  const appels = (await listAppels()).filter((a) => (prospect && a.prospect_id === prospect.id) || (client && a.client_id === client.id));
  return { prospect, client, docs, appels, nom: client?.nom || prospect?.nom || '' };
}

export function faitsDossier({ prospect: p, client, docs = [], appels = [] }) {
  const secteur = SECTEURS.find((s) => s.id === p?.secteur);
  const a = p?.audit && !p.audit.error ? p.audit : null;
  const f = p?.finances;
  return [
    `Entreprise : ${client?.nom || p?.nom}${p?.ville ? ` (${p.ville})` : ''}${secteur ? `, ${secteur.label}` : ''}${p?.effectif_label ? `, ${p.effectif_label}` : ''}`,
    p?.dirigeant ? `Dirigeant : ${typeof p.dirigeant === 'string' ? p.dirigeant : [p.dirigeant.prenom, p.dirigeant.nom].filter(Boolean).join(' ')}` : null,
    p?.date_creation ? `Créée le ${p.date_creation}` : null,
    f ? `Chiffres : ${f.ca != null ? `CA ${euros(f.ca)} (${f.annee})${f.resultat_net != null ? `, résultat net ${euros(f.resultat_net)}` : ''}` : 'CA non publié'} → palier ${PALIERS[f.palier]?.label || f.palier}` : null,
    p?.site ? `Site : ${p.site}` : 'Site : aucun trouvé',
    a ? `Audit du site : ${[a.mobile ? 'adapté au téléphone' : 'pas adapté au téléphone', a.https ? 'HTTPS' : 'pas de HTTPS', a.cms ? `CMS ${a.cms}` : null, a.copyrightYear ? `mis à jour vers ${a.copyrightYear}` : null, a.contactForm ? 'formulaire de contact' : 'pas de formulaire', a.devisCta ? 'demande de devis en ligne' : null, a.booking ? 'prise de RDV en ligne' : null].filter(Boolean).join(', ')}` : null,
    p?.besoins?.length ? `Besoins relevés : ${p.besoins.map((b) => BESOINS[b]?.label || b).join(' ; ')}` : null,
    p?.note_google ? `Avis Google : ${p.note_google}` : null,
    p?.statut ? `Où on en est : statut « ${p.statut} »${p.date_envoi ? `, premier e-mail le ${p.date_envoi.slice(0, 10)}` : ''}${p.a_repondu ? ', a répondu' : ''}` : null,
    p?.reponse?.texte ? `Sa réponse : """${String(p.reponse.texte).slice(0, 600)}"""` : null,
    ...docs.slice(0, 6).map((d) => `${d.type === 'devis' ? 'Devis' : 'Facture'} ${d.numero || ''} (${d.statut}) : ${d.objet || ''} ${d.total_unique != null ? `${d.total_unique} € HT` : ''}${d.total_mensuel ? ` + ${d.total_mensuel} €/mois` : ''}`),
    ...appels.filter((x) => x.analyse).slice(0, 3).map((x) => `Appel du ${x.date.slice(0, 10)} : ${x.analyse.resume}${x.analyse.accord?.accepte ? ` Accord : ${x.analyse.accord.offre}${x.analyse.accord.prix ? `, ${x.analyse.accord.prix}` : ''}.` : ''}`),
  ].filter(Boolean).join('\n');
}

// ---------- Hugo : brief avant appel ----------
const BRIEF = {
  type: 'object',
  properties: {
    objectif: { type: 'string', description: "but précis de l'appel (ex. obtenir un RDV de cadrage, faire valider le devis)" },
    en_bref: { type: 'string', description: "3 phrases : qui est l'entreprise et pourquoi on l'appelle" },
    ce_quon_a_vu: { type: 'array', items: { type: 'string' }, description: 'constats concrets et vérifiables (site, avis, chiffres)' },
    besoins_probables: { type: 'array', items: { type: 'string' } },
    accroche: { type: 'string', description: "phrase d'ouverture naturelle, au vouvoiement" },
    questions: { type: 'array', items: { type: 'string' }, description: 'questions de découverte, ouvertes, dans le bon ordre' },
    offre: { type: 'string', description: "offre conseillée et argument de valeur, avec les prix fournis (jamais d'autres prix)" },
    objections: { type: 'array', items: { type: 'object', properties: { objection: { type: 'string' }, reponse: { type: 'string' } }, required: ['objection', 'reponse'] } },
    a_eviter: { type: 'array', items: { type: 'string' } },
    conclusion: { type: 'string', description: "comment conclure l'appel (prochaine étape datée)" },
  },
  required: ['objectif', 'en_bref', 'ce_quon_a_vu', 'besoins_probables', 'accroche', 'questions', 'offre', 'objections', 'a_eviter', 'conclusion'],
};

const SYSTEM_BRIEF = `Tu prépares les appels commerciaux de Kéo et Samba, qui dirigent SK Automation (sites web qui ramènent des demandes, formulaires de devis connectés, CRM et automatisations pour TPE et PME françaises, avec maintenance mensuelle).
Tu écris une fiche courte, lisible en 2 minutes juste avant l'appel. Uniquement des faits fournis : n'invente ni chiffre, ni avis, ni nom. Prix : uniquement ceux de l'offre adaptée fournie. Ton direct, chaleureux, vouvoiement, pas de jargon (pas de « SEO », « UX », « lead »). Rappelle d'annoncer l'enregistrement de l'appel (Google Meet) et d'obtenir l'accord du client avant d'enregistrer.`;

function briefAppelModele(d, offre) {
  const p = d.prospect || {};
  const besoins = (p.besoins || []).map((b) => BESOINS[b]?.label || b);
  return {
    objectif: p.statut === 'devis' ? 'Faire valider le devis et fixer la date de démarrage' : 'Comprendre son organisation et décrocher un rendez-vous de cadrage (30 min sur Google Meet)',
    en_bref: `${d.nom}${p.ville ? `, à ${p.ville}` : ''}. ${p.finances?.ca != null ? `CA ${euros(p.finances.ca)} en ${p.finances.annee}. ` : ''}${besoins.length ? `On a relevé : ${besoins.slice(0, 2).join(', ').toLowerCase()}.` : ''}`.trim(),
    ce_quon_a_vu: besoins.length ? besoins : ['Rien de particulier relevé : partir de ses questions.'],
    besoins_probables: [...new Set((p.besoins || []).map((b) => ({ site: 'Être trouvé et inspirer confiance en ligne', automation: 'Recevoir et traiter les demandes sans y passer ses soirées', crm: 'Suivre ses clients et ses relances au même endroit' })[BESOINS[b]?.offre]).filter(Boolean))],
    accroche: `Bonjour, c'est [votre prénom], de SK Automation. Je me suis permis de regarder ${p.site ? 'votre site' : 'votre présence en ligne'} : est-ce que vous avez deux minutes ?`,
    questions: [
      "Aujourd'hui, comment vos nouveaux clients vous trouvent-ils ?",
      'Combien de demandes recevez-vous par semaine, et par quel canal ?',
      'Qui répond aux demandes et relance les devis ? Combien de temps ça prend ?',
      "Qu'est-ce qui vous ferait gagner le plus de temps dans la semaine ?",
      'Si on travaillait ensemble, qui déciderait, et pour quand ?',
    ],
    offre: `${offre.label} : ${offre.lignes.map((l) => `${l.libelle}${l.prix ? ` (${l.prix} €${l.mode === 'mensuel' ? '/mois' : ''})` : ''}`).join(' ; ')}. ${offre.idee}`,
    objections: [
      { objection: "C'est trop cher.", reponse: 'Un seul client de plus par an rembourse le site. On peut aussi démarrer par l\'essentiel et ajouter le reste ensuite.' },
      { objection: "J'ai déjà un site / un neveu qui s'en occupe.", reponse: "Très bien : je peux vous montrer en 2 minutes ce qu'il manque pour qu'il vous ramène des demandes." },
      { objection: "Je n'ai pas le temps.", reponse: "C'est justement le but : on s'occupe de tout, il vous faudra une heure pour valider." },
    ],
    a_eviter: ['Parler technique', "Donner un prix avant d'avoir compris le besoin", "Enregistrer l'appel sans avoir demandé l'accord"],
    conclusion: 'Proposer deux créneaux précis pour un rendez-vous Google Meet de 30 minutes (enregistré avec son accord) et envoyer l\'invitation tout de suite.',
  };
}

export async function demanderBriefAppel(prospectId) {
  const p = await db.getProspect(prospectId);
  if (!p) throw fail(404, 'Prospect introuvable');
  await db.addJobs([{ type: 'brief-appel', payload: { id: p.id }, priority: 3 }]);
  await db.activity('briefeur', `Je prépare l'appel avec ${p.nom}…`);
  return { ok: true };
}

export async function runBriefAppel(prospectId) {
  const d = await dossier({ prospect_id: prospectId });
  if (!d.prospect) throw fail(404, 'Prospect introuvable');
  if (!d.prospect.finances && d.prospect.siren) {
    await (await import('./finances.js')).runFinances(d.prospect.id).catch(() => {});
    d.prospect = await db.getProspect(prospectId);
  }
  const offre = await offreAdaptee(d.prospect);
  let brief = null;
  let modele = 'modèle';
  if (aiInfo().configured) {
    try {
      brief = await generateJSON({ tache: 'brief-appel', system: SYSTEM_BRIEF, schema: BRIEF, prompt: `${faitsDossier(d)}\n\nOffre adaptée (palier ${offre.label}) : ${offre.lignes.map((l) => `${l.libelle} : ${l.prix ? `${l.prix} €${l.mode === 'mensuel' ? '/mois' : ''}` : 'prix à fixer'}`).join(' ; ')}.${offre.budget ? ` Budget repère : ${offre.budget} €.` : ''}${offre.alerte ? ` ${offre.alerte}` : ''}\n\nExtrait de son site :\n"""${(d.prospect.audit?.excerpt || 'pas de site').slice(0, 1800)}"""\n\nPrépare le brief de l'appel.` });
      modele = aiInfo().label;
    } catch (err) {
      await db.activity('briefeur', `L'IA n'a pas répondu (${err.message.slice(0, 80)}) : je fais le brief à la main`, 'error');
    }
  }
  brief ||= briefAppelModele(d, offre);
  const brief_appel = { ...brief, offre_adaptee: offre, modele, date: now() };
  await db.updateProspect(prospectId, { brief_appel }, `Brief d'appel préparé (${modele})`);
  await db.activity('briefeur', `Brief d'appel prêt pour ${d.nom} 📞`);
  return brief_appel;
}

export function briefTexte(b, nom) {
  if (!b) return '';
  return [
    `BRIEF D'APPEL · ${nom}`, '', `Objectif : ${b.objectif}`, '', b.en_bref, '',
    "Ce qu'on a vu :", puces(b.ce_quon_a_vu), '', 'Besoins probables :', puces(b.besoins_probables), '',
    `Accroche : « ${b.accroche} »`, '', 'Questions :', puces(b.questions), '', `Offre : ${b.offre}`, '',
    'Objections :', ...b.objections.map((o) => `- « ${o.objection} » → ${o.reponse}`), '',
    'À éviter :', puces(b.a_eviter), '', `Pour conclure : ${b.conclusion}`,
  ].join('\n');
}

// Prospects avec un rendez-vous (ou un devis en cours) : ceux qu'on va appeler.
export async function aAppeler() {
  const all = await db.listProspects({ statut: ['rdv', 'devis', 'repondu'], light: true, limit: 5000 });
  return all.map((p) => ({
    id: p.id, nom: p.nom, ville: p.ville, statut: p.statut, telephone: p.telephone, email: p.email, site: p.site,
    rdv_le: p.rdv_le || null, finances: p.finances || null, brief_appel: p.brief_appel || null,
  }));
}

// ---------- Mei : retranscription et analyse de l'appel ----------
const ANALYSE = {
  type: 'object',
  properties: {
    resume: { type: 'string', description: "l'essentiel de l'appel en 3 à 5 phrases" },
    participants: { type: 'array', items: { type: 'string' } },
    besoins: { type: 'array', items: { type: 'string' }, description: 'besoins exprimés par le client, avec ses mots' },
    decisions: { type: 'array', items: { type: 'string' }, description: 'ce qui a été décidé pendant l\'appel' },
    accord: {
      type: 'object',
      properties: {
        accepte: { type: 'boolean', description: 'le client a-t-il clairement donné son accord ?' },
        offre: { type: 'string', description: "ce qu'il a accepté, précisément (vide si rien)" },
        prix: { type: 'string', description: 'prix ou budget évoqué et accepté (vide si rien)' },
        delai: { type: 'string' },
        conditions: { type: 'string', description: 'conditions, réserves, ce qui est exclu' },
        citation: { type: 'string', description: "la phrase exacte où il donne son accord (vide si aucune)" },
      },
      required: ['accepte', 'offre', 'prix', 'delai', 'conditions', 'citation'],
    },
    consignes_dev: { type: 'array', items: { type: 'string' }, description: 'consignes concrètes pour le développeur : pages, fonctions, contenus, couleurs, outils à connecter, exactement comme demandé par le client' },
    a_preciser: { type: 'array', items: { type: 'string' }, description: 'points restés flous à faire confirmer par écrit' },
    prochaines_etapes: { type: 'array', items: { type: 'string' } },
  },
  required: ['resume', 'participants', 'besoins', 'decisions', 'accord', 'consignes_dev', 'a_preciser', 'prochaines_etapes'],
};

const SYSTEM_ANALYSE = `Tu analyses la transcription d'un appel (Google Meet) entre SK Automation (Kéo et/ou Samba : sites, formulaires de devis, CRM et automatisations pour TPE et PME) et un client ou prospect.
Tu ne rapportes QUE ce qui a été dit : aucune invention, aucun ajout. « accord.accepte » n'est vrai que si le client a clairement dit oui (pas un « pourquoi pas », pas un « je vais réfléchir ») ; cite sa phrase. Les consignes pour le développeur reprennent fidèlement les demandes du client (pages, fonctions, contenus, couleurs, outils) : c'est la base du développement. Ce qui est ambigu va dans « a_preciser ». Français simple.`;

export async function listAppels() {
  return (await db.getState('appels')).list || [];
}
const sansTexte = (a) => ({ ...a, texte: undefined, longueur: (a.texte || '').length });

async function majAppel(id, patch) {
  const list = await listAppels();
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) throw fail(404, 'Appel introuvable');
  list[i] = { ...list[i], ...patch, maj: now() };
  await db.setState('appels', { list });
  return list[i];
}

// Transcription d'un enregistrement court avec Gemini (lit l'audio). Claude ne lit pas l'audio.
export async function transcrireAudio({ data, mime }) {
  if (!process.env.GEMINI_API_KEY) throw fail(400, "La transcription d'un fichier audio passe par Gemini (GEMINI_API_KEY). Sinon, colle la transcription Google Meet.");
  if (!/^(audio|video)\//.test(mime || '')) throw fail(400, 'Fichier audio ou vidéo attendu');
  if (Buffer.byteLength(data || '', 'base64') > AUDIO_MAX) throw fail(413, 'Enregistrement trop lourd (4 Mo max) : colle plutôt la transcription Google Meet');
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const r = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || 'gemini-flash-latest',
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime, data } }, { text: "Transcris fidèlement cet appel en français, mot pour mot, en indiquant qui parle (Kéo, Samba ou Client) au début de chaque prise de parole. N'ajoute rien d'autre." }] }],
  });
  const texte = (r.text || '').trim();
  if (texte.length < 40) throw fail(502, "La transcription est vide : vérifie le fichier ou colle la transcription Google Meet");
  return texte;
}

export async function ajouterAppel({ prospect_id = null, client_id = null, titre = '', texte = '', audio = null, date = null }) {
  const d = await dossier({ prospect_id, client_id });
  if (!d.prospect && !d.client) throw fail(400, 'Choisis le prospect ou le client concerné');
  const source = audio?.data ? 'audio' : 'texte';
  if (audio?.data) {
    // Vérifications tout de suite ; la transcription elle-même se fait en arrière-plan (elle peut être longue).
    if (!process.env.GEMINI_API_KEY) throw fail(400, "La transcription d'un fichier audio passe par Gemini (GEMINI_API_KEY). Sinon, colle la transcription Google Meet.");
    if (!/^(audio|video)\//.test(audio.mime || '')) throw fail(400, 'Fichier audio ou vidéo attendu');
    if (Buffer.byteLength(audio.data, 'base64') > AUDIO_MAX) throw fail(413, 'Enregistrement trop lourd (4 Mo max) : colle plutôt la transcription Google Meet');
    texte = '';
  } else {
    texte = String(texte || '').replace(/\r/g, '').trim();
    if (texte.length < 80) throw fail(400, 'Transcription trop courte : colle tout le texte de la transcription Google Meet');
  }
  if (texte.length > 200_000) texte = texte.slice(0, 200_000);
  const appel = {
    id: crypto.randomUUID(), prospect_id: d.prospect?.id || null, client_id: d.client?.id || null, nom: d.nom,
    titre: String(titre || '').slice(0, 140) || `Appel avec ${d.nom}`, date: date || now(), source, texte, statut: 'a_analyser', created_at: now(),
  };
  const list = await listAppels();
  await db.setState('appels', { list: [appel, ...list].slice(0, 300) });
  await db.addJobs([{ type: 'analyse-appel', payload: { id: appel.id, ...(audio?.data ? { audio: { data: audio.data, mime: audio.mime } } : {}) }, priority: 2 }]);
  await db.activity('scribe', source === 'audio' ? `J'écoute l'enregistrement de l'appel avec ${d.nom}…` : `Je retranscris l'appel avec ${d.nom}…`);
  return sansTexte(appel);
}

export async function runAnalyseAppel(id, { audio = null } = {}) {
  let appel = (await listAppels()).find((a) => a.id === id);
  if (!appel) throw fail(404, 'Appel introuvable');
  if (audio?.data) {
    try {
      appel = await majAppel(id, { texte: await transcrireAudio(audio), statut: 'a_analyser' });
    } catch (err) {
      await majAppel(id, { statut: 'erreur', erreur: err.message.slice(0, 300) });
      await db.activity('scribe', `Je n'ai pas pu écouter l'enregistrement de ${appel.nom} : ${err.message.slice(0, 100)}`, 'error');
      return appel;
    }
  }
  if (!appel.texte) {
    await majAppel(id, { statut: 'erreur', erreur: "Pas de transcription : colle le texte de la transcription Google Meet" });
    return appel;
  }
  if (!aiInfo().configured) {
    await majAppel(id, { statut: 'sans_ia' });
    await db.activity('scribe', `Transcription de l'appel avec ${appel.nom} enregistrée, mais sans IA je ne peux pas en tirer les décisions`, 'error');
    return appel;
  }
  const d = await dossier(appel);
  // Les longues réunions : on garde le début et la fin (où se disent souvent les accords).
  const t = appel.texte.length > 60_000 ? `${appel.texte.slice(0, 40_000)}\n[…]\n${appel.texte.slice(-20_000)}` : appel.texte;
  let analyse;
  try {
    analyse = await generateJSON({ tache: 'analyse-appel', system: SYSTEM_ANALYSE, schema: ANALYSE, prompt: `Ce qu'on savait avant l'appel :\n${faitsDossier({ ...d, appels: [] })}\n\nTranscription :\n"""${t}"""\n\nAnalyse l'appel.` });
  } catch (err) {
    // Sans cela, l'appel restait « en cours d'analyse » pour toujours (et « Réanalyser » restait caché).
    await majAppel(id, { statut: 'erreur', erreur: `L'analyse n'a pas abouti (${err.message.slice(0, 200)}). Clique sur « Réanalyser » pour réessayer.` });
    await db.activity('scribe', `Je n'ai pas réussi à analyser l'appel avec ${appel.nom}, il faudra relancer l'analyse`, 'error');
    throw err;
  }
  const out = await majAppel(id, { analyse, statut: 'analyse', modele: aiInfo().label });
  await db.activity('scribe', `Appel avec ${appel.nom} retranscrit : ${analyse.decisions.length} décision${analyse.decisions.length > 1 ? 's' : ''}${analyse.accord.accepte ? `, accord sur ${analyse.accord.offre.slice(0, 80)}` : ', pas encore d\'accord ferme'}`);
  if (d.prospect && analyse.accord.accepte && ['repondu', 'rdv', 'a_appeler', 'envoye', 'relance'].includes(d.prospect.statut)) {
    await db.updateProspect(d.prospect.id, { statut: 'devis' }, `Accord donné à l'appel du ${appel.date.slice(0, 10)}`).catch(() => {});
  }
  await versProjet(out).catch(() => {});
  return out;
}

export function appelTexte(a) {
  const x = a.analyse;
  if (!x) return '';
  return [
    `## Ce qui a été dit à l'appel du ${a.date.slice(0, 10)} (source de vérité : ce que le client a demandé et accepté)`,
    x.resume, '',
    `Accord du client : ${x.accord.accepte ? `OUI · ${x.accord.offre}${x.accord.prix ? ` · ${x.accord.prix}` : ''}${x.accord.delai ? ` · délai ${x.accord.delai}` : ''}` : 'pas encore donné'}`,
    x.accord.conditions ? `Conditions / exclusions : ${x.accord.conditions}` : null,
    x.accord.citation ? `Ses mots : « ${x.accord.citation} »` : null, '',
    'Consignes du client pour le développement :', puces(x.consignes_dev),
    ...(x.a_preciser.length ? ['', 'À faire confirmer (laisser un emplacement [À CONFIRMER]) :', puces(x.a_preciser)] : []),
  ].filter((l) => l !== null).join('\n');
}

// Ajoute ce qui a été dit au cahier des charges de Karim (s'il existe et n'est pas déjà livré).
export async function versProjet(appel) {
  if (!appel.analyse || !appel.client_id) return null;
  const projets = await import('./projets.js');
  const p = (await projets.listProjets()).find((x) => x.client_id === appel.client_id && !['livre', 'annule'].includes(x.statut));
  if (!p || p.statut === 'brief' || (p.appels_inclus || []).includes(appel.id)) return null;
  const full = await projets.getProjet(p.id);
  await projets.majTexte(p.id, { texte: `${full.texte}\n\n${appelTexte(appel)}`.slice(0, 30000) });
  await projets.marquerAppel(p.id, appel.id);
  await db.activity('developpeur', `J'ai ajouté ce qui s'est dit à l'appel au cahier des charges de ${p.client_nom} 📝`);
  return p.id;
}

export async function getAppel(id) {
  const a = (await listAppels()).find((x) => x.id === id);
  if (!a) throw fail(404, 'Appel introuvable');
  return a;
}

export async function supprimerAppel(id) {
  await db.setState('appels', { list: (await listAppels()).filter((a) => a.id !== id) });
  return { ok: true };
}

export async function vue() {
  const [list, rdv] = await Promise.all([listAppels(), aAppeler()]);
  return { appels: list.map(sansTexte), aAppeler: rdv, ia: aiInfo(), audio: !!process.env.GEMINI_API_KEY, audioMax: AUDIO_MAX };
}

export async function resume() {
  const [list, rdv] = await Promise.all([listAppels(), aAppeler()]);
  return { sansBrief: rdv.filter((p) => p.statut === 'rdv' && !p.brief_appel).length, aAnalyser: list.filter((a) => a.statut === 'a_analyser').length };
}
