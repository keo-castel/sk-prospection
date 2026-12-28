// Awa, chargée de comptes : pour un client ou un prospect (ou une entreprise tapée à la main, ex. un restaurant
// repéré sur Instagram), elle rassemble tout ce qu'on sait (fiche, audit du site, chiffres de Samir, devis,
// appels retranscrits, liens fournis, recherche web) et dit ce qu'on peut lui proposer, dans quel ordre et à quel prix.
import crypto from 'node:crypto';
import * as db from './db.js';
import * as gestion from './gestion.js';
import { generateJSON, searchJSON, aiInfo } from './ai/providers.js';
import { auditSite, normalizeUrl } from './site.js';
import { searchCompanies } from './sirene.js';
import { dossier, faitsDossier } from './appels.js';
import { fetchFinances, palierDe, offreAdaptee, PALIERS, euros } from './finances.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();
const CATALOGUE_IDS = ['site-vitrine', 'site-devis', 'crm', 'automatisation', 'maintenance', 'crm-abonnement', 'autre'];

const SCHEMA = {
  type: 'object',
  properties: {
    resume: { type: 'string', description: "qui est l'entreprise et où elle en est, en 3 phrases" },
    forces: { type: 'array', items: { type: 'string' } },
    manques: { type: 'array', items: { type: 'string' }, description: 'ce qui lui fait perdre des clients ou du temps, constaté' },
    pistes: { type: 'array', items: { type: 'object', properties: {
      offre: { type: 'string' },
      catalogue: { type: 'string', enum: CATALOGUE_IDS },
      pourquoi: { type: 'string', description: 'le constat précis qui justifie la piste' },
      valeur: { type: 'string', description: 'ce que ça lui rapporte, en mots simples' },
      prix: { type: 'number', description: 'prix HT en euros (0 si à chiffrer)' },
      mode: { type: 'string', enum: ['unique', 'mensuel'] },
      priorite: { type: 'number', description: '1 = à proposer en premier' },
    }, required: ['offre', 'catalogue', 'pourquoi', 'valeur', 'prix', 'mode', 'priorite'] } },
    premier_pas: { type: 'string', description: 'la première offre à proposer et comment' },
    message: { type: 'string', description: "message d'approche court (DM ou e-mail), vouvoiement, sans jargon" },
    questions: { type: 'array', items: { type: 'string' }, description: 'ce qu\'il faut lui demander pour affiner' },
  },
  required: ['resume', 'forces', 'manques', 'pistes', 'premier_pas', 'message', 'questions'],
};

const SYSTEM = `Tu es Awa, chargée de comptes chez SK Automation (sites qui ramènent des demandes, formulaires de devis et de réservation, CRM, automatisations : relances, réponses, prise de RDV, avis Google, commandes ; maintenance mensuelle) pour les TPE et PME françaises, commerces et restaurants compris.
À partir des faits fournis, tu dis ce qu'on peut proposer à cette entreprise : des pistes concrètes, classées, chacune justifiée par un constat réel. Tu n'inventes rien (si une info manque, pose la question). Prix : pars de l'offre adaptée fournie (catalogue ajusté au chiffre d'affaires) ; pour une piste hors catalogue, mets 0. Ton simple, vouvoiement, pas de jargon (pas de « SEO », « UX », « lead », « funnel »).`;

export async function listAnalyses() {
  return (await db.getState('comptes')).list || [];
}

async function majAnalyse(id, patch) {
  const list = await listAnalyses();
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) throw fail(404, 'Analyse introuvable');
  list[i] = { ...list[i], ...patch, maj: now() };
  await db.setState('comptes', { list });
  return list[i];
}

const liensDe = (raw) => String(raw || '').split(/[\s,;]+/).map((x) => x.trim()).filter((x) => /^(https?:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,})/i.test(x)).slice(0, 5);

export async function demanderAnalyse({ prospect_id = null, client_id = null, nom = '', liens = '', notes = '' }) {
  let d = null;
  if (prospect_id || client_id) {
    d = await dossier({ prospect_id, client_id });
    if (!d.prospect && !d.client) throw fail(404, 'Client ou prospect introuvable');
  }
  const titre = d?.nom || String(nom || '').trim();
  if (!titre) throw fail(400, "Choisis un client ou un prospect, ou tape le nom de l'entreprise");
  const a = {
    id: crypto.randomUUID(), prospect_id: d?.prospect?.id || null, client_id: d?.client?.id || null, nom: titre.slice(0, 120),
    liens: liensDe(liens), notes: String(notes || '').slice(0, 3000), statut: 'en_cours', created_at: now(),
  };
  await db.setState('comptes', { list: [a, ...(await listAnalyses())].slice(0, 200) });
  await db.addJobs([{ type: 'analyse-compte', payload: { id: a.id }, priority: 3 }]);
  await db.activity('comptes', `J'analyse le compte ${a.nom}…`);
  return a;
}

// Entreprise tapée à la main : on la cherche dans l'annuaire officiel pour avoir ses chiffres.
async function trouverEntreprise(nom) {
  try {
    const { results } = await searchCompanies({ q: nom });
    return results[0] || null;
  } catch {
    return null;
  }
}

export async function runAnalyse(id) {
  const a = (await listAnalyses()).find((x) => x.id === id);
  if (!a) throw fail(404, 'Analyse introuvable');
  try {
    const d = a.prospect_id || a.client_id ? await dossier(a) : { prospect: null, client: null, docs: [], appels: [], nom: a.nom };
    let p = d.prospect;
    const sources = [];
    // Chiffres : ceux de Samir, ou lecture directe de l'annuaire pour une entreprise hors base.
    if (p && !p.finances && p.siren) {
      await (await import('./finances.js')).runFinances(p.id).catch(() => {});
      p = await db.getProspect(p.id);
      d.prospect = p;
    }
    let entreprise = null;
    if (!p) {
      entreprise = await trouverEntreprise(a.nom);
      if (entreprise) {
        const f = await fetchFinances(entreprise.siren).catch(() => null);
        const palier = palierDe({ ca: f?.ca ?? null, effectif: f?.effectif || entreprise.effectif });
        entreprise.finances = { ...(f || {}), palier, coef: PALIERS[palier].coef };
        sources.push(`Annuaire des entreprises : ${entreprise.raison_sociale} (SIREN ${entreprise.siren}), ${entreprise.ville || ''}`);
      }
    }
    // Liens fournis (site, page Instagram ou Facebook) : on lit ce qui est lisible.
    const lus = [];
    for (const raw of a.liens) {
      const url = normalizeUrl(raw);
      if (!url) continue;
      try {
        const audit = await auditSite(url);
        lus.push(`${url} : ${audit.title || ''} ${audit.mobile === false ? '(pas adapté au téléphone)' : ''} ${audit.booking ? '(réservation en ligne)' : ''}\n"""${String(audit.excerpt || audit.text || '').slice(0, 1200)}"""`);
        sources.push(url);
      } catch (err) {
        lus.push(`${url} : illisible (${err.message.slice(0, 60)})`);
      }
    }
    const base = p || entreprise ? { ...(p || {}), ...(p ? {} : { nom: entreprise.nom, ville: entreprise.ville, effectif_label: entreprise.effectif_label, finances: entreprise.finances, siren: entreprise.siren }) } : null;
    const offre = await offreAdaptee(base || {});
    const faits = [
      d.prospect || d.client ? faitsDossier(d) : `Entreprise : ${a.nom}`,
      entreprise ? `Annuaire : ${entreprise.raison_sociale}, ${entreprise.ville || ''}, ${entreprise.effectif_label || 'effectif inconnu'}, créée le ${entreprise.date_creation || '?'}${entreprise.finances?.ca != null ? `, CA ${euros(entreprise.finances.ca)} (${entreprise.finances.annee})` : ', CA non publié'}` : null,
      a.notes ? `Notes de l'équipe (Kéo et Samba) : ${a.notes}` : null,
      lus.length ? `Pages fournies :\n${lus.join('\n')}` : null,
      `Offre adaptée (palier ${offre.label}, ${offre.idee}) : ${offre.lignes.map((l) => `${l.id} = ${l.libelle} : ${l.prix ? `${l.prix} €${l.mode === 'mensuel' ? '/mois' : ''}` : 'prix à fixer'}`).join(' ; ')}${offre.budget ? `. Budget repère : ${offre.budget} €` : ''}`,
    ].filter(Boolean).join('\n\n');

    let r = null;
    let modele = 'modèle';
    if (aiInfo().configured) {
      // Avec recherche web si possible (avis, réseaux sociaux, actualité), sinon sur les seuls faits.
      try {
        r = await searchJSON({ tache: 'compte', system: SYSTEM, maxSearches: 4, prompt: `${faits}\n\nCherche sur le web ce qu'on peut savoir de « ${a.nom} »${base?.ville ? ` (${base.ville})` : ''} : site, réseaux sociaux (Instagram, Facebook, TikTok), avis Google, réservation ou commande en ligne, actualité. Puis réponds UNIQUEMENT en JSON avec ce format : ${JSON.stringify(SCHEMA.properties)}` });
        if (!Array.isArray(r?.pistes)) throw new Error('réponse incomplète');
        modele = `${aiInfo().label} + recherche web`;
      } catch {
        r = await generateJSON({ tache: 'compte', system: SYSTEM, schema: SCHEMA, prompt: `${faits}\n\nQue peut-on lui proposer ?` });
        modele = aiInfo().label;
      }
    }
    r ||= {
      resume: `${a.nom}${base?.ville ? `, à ${base.ville}` : ''}. Palier ${offre.label}${base?.finances?.ca != null ? ` (CA ${euros(base.finances.ca)})` : ''}.`,
      forces: [], manques: (p?.besoins || []).map((b) => b),
      pistes: offre.lignes.map((l, i) => ({ offre: l.libelle, catalogue: l.id, pourquoi: offre.idee, valeur: offre.idee, prix: l.prix, mode: l.mode, priorite: i + 1 })),
      premier_pas: `Proposer d'abord : ${offre.lignes[0]?.libelle || 'un rendez-vous de découverte'}.`,
      message: `Bonjour, ici l'équipe SK Automation. ${offre.idee} Seriez-vous d'accord pour en parler 15 minutes cette semaine ?`,
      questions: ['Comment vos clients vous trouvent-ils aujourd\'hui ?', 'Qu\'est-ce qui vous prend le plus de temps dans la semaine ?'],
    };
    r.pistes = (r.pistes || []).sort((x, y) => x.priorite - y.priorite).slice(0, 8);
    const out = await majAnalyse(id, { statut: 'pret', analyse: r, offre, sources, modele, siren: base?.siren || null, palier: offre.label });
    await db.activity('comptes', `Compte ${a.nom} : ${r.pistes.length} piste${r.pistes.length > 1 ? 's' : ''} à proposer 💡`);
    return out;
  } catch (err) {
    await majAnalyse(id, { statut: 'erreur', erreur: err.message.slice(0, 300) });
    await db.activity('comptes', `Analyse de ${a.nom} interrompue : ${err.message.slice(0, 100)}`, 'error');
    throw err;
  }
}

// Devis brouillon à partir des pistes choisies (client créé au besoin).
export async function creerDevis(id, { pistes = null } = {}) {
  const a = (await listAnalyses()).find((x) => x.id === id);
  if (!a?.analyse) throw fail(409, "L'analyse n'est pas prête");
  let clientId = a.client_id;
  if (!clientId && a.prospect_id) clientId = (await gestion.clientFromProspect(a.prospect_id)).id;
  if (!clientId) clientId = (await gestion.saveClient({ nom: a.nom, siren: a.siren || '' })).id;
  const choisies = a.analyse.pistes.filter((_, i) => !pistes || pistes.includes(i));
  const g = await gestion.gestionSettings();
  const lignes = choisies.map((x) => {
    const cat = g.catalogue.find((c) => c.id === x.catalogue);
    return { libelle: cat ? cat.libelle : x.offre, quantite: 1, prix: Math.round(Number(x.prix) || 0), mode: x.mode === 'mensuel' ? 'mensuel' : 'unique', prestataire: g.cotraitant.actif ? gestion.PARTAGE : gestion.PRINCIPAL };
  });
  // Le conseil d'Awa reste entre vous (note interne) : l'objet et les remarques du devis sont lus par le client.
  const devis = await gestion.saveDevis({ client_id: clientId, lignes, note_interne: `Préparé par Awa à partir de l'analyse du compte : vérifie les prix avant l'envoi.${a.analyse.premier_pas ? `\nSon conseil : ${a.analyse.premier_pas}` : ''}` });
  await majAnalyse(id, { client_id: clientId, devis_id: devis.id });
  await db.activity('comptes', `Devis brouillon ${devis.numero || ''} préparé pour ${a.nom} 🧾`);
  return devis;
}

export async function supprimer(id) {
  await db.setState('comptes', { list: (await listAnalyses()).filter((a) => a.id !== id) });
  return { ok: true };
}

export async function vue() {
  const [list, clients, prospects] = await Promise.all([listAnalyses(), gestion.listClients(), db.listProspects({ statut: ['repondu', 'rdv', 'devis', 'signe', 'a_appeler', 'envoye', 'relance'], light: true, limit: 10000 })]);
  return {
    analyses: list,
    clients: clients.map((c) => ({ id: c.id, nom: c.nom })),
    prospects: prospects.map((p) => ({ id: p.id, nom: p.nom, ville: p.ville, statut: p.statut })),
    ia: aiInfo(),
  };
}
