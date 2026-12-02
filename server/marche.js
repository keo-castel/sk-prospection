// Malik, l'analyste marché : besoins réels des clients (calculés sur les entreprises déjà analysées)
// et prix pratiqués en France pour les offres de SK Automation (recherche web + synthèse par l'IA).
import * as db from './db.js';
import { generateJSON, searchJSON, aiInfo } from './ai/providers.js';
import { searchConfigured, searchWeb } from './websearch.js';
import { BESOINS } from './rules.js';
import { SECTEURS, GROUPES } from './sectors.js';

const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

// Besoins par groupe de secteurs, à partir des audits de sites (données réelles de l'outil).
export async function besoinsReels() {
  const all = await db.listProspects({ light: true, limit: 1000 });
  const groupeOf = (p) => SECTEURS.find((s) => s.id === p.secteur)?.groupe || 'autre';
  const out = {};
  for (const [g, label] of Object.entries(GROUPES)) {
    const list = all.filter((p) => groupeOf(p) === g);
    if (!list.length) continue;
    const contactes = list.filter((p) => p.date_envoi);
    const besoins = Object.keys(BESOINS).map((b) => {
      const avec = list.filter((p) => (p.besoins || []).includes(b));
      const envoyes = contactes.filter((p) => p.besoin_principal === b);
      return { id: b, label: BESOINS[b].label, offre: BESOINS[b].offre, part: pct(avec.length, list.length), contactes: envoyes.length, reponses: pct(envoyes.filter((p) => p.a_repondu).length, envoyes.length) };
    }).filter((b) => b.part > 0).sort((a, b) => b.part - a.part);
    out[g] = { label, entreprises: list.length, sansSite: pct(list.filter((p) => !p.site).length, list.length), contactes: contactes.length, tauxReponse: pct(contactes.filter((p) => p.a_repondu).length, contactes.length), besoins };
  }
  return out;
}

const SCHEMA = {
  type: 'object',
  properties: {
    offres: { type: 'array', items: { type: 'object', properties: {
      offre: { type: 'string' }, mode: { type: 'string', enum: ['unique', 'mensuel'] }, bas: { type: 'number' }, median: { type: 'number' }, haut: { type: 'number' },
      commentaire: { type: 'string' }, sources: { type: 'array', items: { type: 'string' } },
    }, required: ['offre', 'mode', 'bas', 'median', 'haut', 'commentaire', 'sources'] } },
    besoins: { type: 'array', items: { type: 'object', properties: { segment: { type: 'string' }, besoin: { type: 'string' }, argument: { type: 'string' } }, required: ['segment', 'besoin', 'argument'] } },
    recommandations: { type: 'array', items: { type: 'object', properties: {
      catalogue: { type: 'string', enum: ['site-vitrine', 'site-devis', 'crm', 'automatisation', 'maintenance', 'crm-abonnement'] }, prix: { type: 'number' }, justification: { type: 'string' },
    }, required: ['catalogue', 'prix', 'justification'] } },
    resume: { type: 'string' },
  },
  required: ['offres', 'besoins', 'recommandations', 'resume'],
};

const SYSTEM = `Tu es analyste marché pour SK Automation, une micro-entreprise française qui vend aux TPE et PME (artisans du BTP, agences immobilières, PME de services) : sites vitrines, formulaires de devis connectés, CRM simples et automatisations (relances, réponses, prise de RDV), avec maintenance mensuelle.
Tu donnes des prix en euros, pratiqués en France, en distinguant freelances et agences quand c'est utile. Tu ne cites que des chiffres trouvés dans les sources fournies ou la recherche ; si une source manque, dis-le dans le commentaire. Tu restes réaliste pour un indépendant qui démarre : prix d'entrée compétitifs, sans brader.`;

const QUERIES = [
  'prix site vitrine artisan freelance 2026 tarif',
  'tarif création site internet TPE agence web France',
  'prix mise en place CRM petite entreprise freelance',
  'tarif automatisation no-code Make Zapier freelance France',
  'prix maintenance site internet mensuelle TPE',
  'besoins digitaux artisans BTP site internet devis en ligne',
  'agence immobilière besoins outils estimation en ligne CRM',
];

// Étude complète (appelée par le worker : la recherche web prend jusqu'à une minute).
export async function runEtude() {
  if (!aiInfo().configured) throw new Error("Aucune IA configurée pour l'étude de marché");
  await db.activity('analyste', 'Je compare les prix du marché : sites, CRM, automatisations, maintenance…');
  const besoins = await besoinsReels();
  const donnees = `Données réelles de nos prospects (part des entreprises analysées qui ont ce besoin) :\n${Object.values(besoins).map((g) => `${g.label} (${g.entreprises} entreprises, ${g.sansSite} % sans site) : ${g.besoins.slice(0, 5).map((b) => `${b.label} ${b.part} %`).join(', ')}`).join('\n') || 'pas encore de données'}`;
  let r;
  let sources = [];
  if (searchConfigured()) {
    const results = [];
    for (const q of QUERIES) {
      try { results.push(...(await searchWeb(q, 5)).map((x) => ({ ...x, q }))); } catch (err) { await db.activity('analyste', `Recherche « ${q} » impossible (${err.message.slice(0, 60)})`, 'error'); }
    }
    await db.activity('analyste', `${results.length} pages lues, je fais la synthèse…`);
    sources = [...new Set(results.map((x) => x.url))];
    r = await generateJSON({ system: SYSTEM, schema: SCHEMA, prompt: `${donnees}\n\nRésultats de recherche :\n${results.map((x, i) => `[${i + 1}] ${x.title} (${x.url})\n${x.content.slice(0, 700)}`).join('\n\n')}\n\nDonne les fourchettes de prix par offre (avec les URL des sources utilisées), les besoins clés par segment avec un argument de vente, et un prix conseillé pour chaque entrée du catalogue (site-vitrine, site-devis, crm, automatisation, maintenance, crm-abonnement).` });
  } else {
    if (aiInfo().provider === 'ollama') throw new Error("L'étude de marché a besoin de TAVILY_API_KEY ou d'une IA avec recherche web (Claude, Gemini)");
    const out = await searchJSON({ system: SYSTEM, maxSearches: 8, prompt: `${donnees}\n\nRecherche sur le web les prix pratiqués en France (2026) pour : site vitrine pour artisan ou TPE, formulaire de devis connecté, mise en place d'un CRM, automatisations no-code, maintenance mensuelle d'un site, abonnement CRM/automatisations. Puis réponds UNIQUEMENT en JSON avec ce format : ${JSON.stringify(SCHEMA.properties)} (offres avec bas/median/haut en euros et sources, besoins par segment, recommandations de prix pour le catalogue, résumé).` });
    r = out.data;
    sources = out.sources.map((x) => x.url);
  }
  const etude = { date: new Date().toISOString(), modele: aiInfo().label, ...r, sources: sources.slice(0, 40), besoinsReels: besoins };
  await db.setState('marche', etude);
  const site = (r.offres || []).find((o) => /vitrine/i.test(o.offre));
  await db.activity('analyste', `Étude terminée 📈${site ? ` Site vitrine : ${site.bas}–${site.haut} € (médiane ${site.median} €).` : ''} ${(r.resume || '').slice(0, 140)}`);
  return etude;
}

export async function etude() {
  const [st, besoins, enCours] = await Promise.all([db.getState('marche'), besoinsReels(), db.jobsPending('etude-marche')]);
  return { ...st, besoinsReels: besoins, enCours: enCours > 0, iaPrete: aiInfo().configured };
}

export async function demanderEtude() {
  if (await db.jobsPending('etude-marche')) return { deja: true };
  await db.addJobs([{ type: 'etude-marche', payload: {}, priority: 5 }]);
  await db.activity('analyste', "C'est noté, je lance l'étude de marché 🔎");
  return { ok: true };
}
