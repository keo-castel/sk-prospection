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
      catalogue: { type: 'string', enum: ['site-vitrine', 'site-devis', 'crm', 'automatisation', 'maintenance', 'crm-abonnement'] }, prix: { type: 'number' }, median_marche: { type: 'number', description: 'médiane du marché pour cette offre' }, justification: { type: 'string' },
    }, required: ['catalogue', 'prix', 'median_marche', 'justification'] } },
    resume: { type: 'string' },
  },
  required: ['offres', 'besoins', 'recommandations', 'resume'],
};

const SYSTEM = `Tu es analyste marché pour SK Automation, qui vend aux TPE et PME françaises (artisans du BTP, agences immobilières, PME de services) : sites vitrines, formulaires de devis connectés, CRM et automatisations (relances, réponses, prise de RDV), avec maintenance mensuelle.
Tu donnes des fourchettes de prix en euros pratiquées en France (bas, médian, haut), en distinguant freelances et agences, à partir des sources fournies ou de ta recherche ; si une source manque, dis-le.
Pour les prix conseillés, tu raisonnes sur la VALEUR pour le client, pas sur le coût : un seul chantier, un seul mandat ou quelques clients de plus par an remboursent largement l'investissement, et les automatisations font gagner des heures chaque semaine. SK Automation ne vend pas un site seul mais un outil qui ramène des demandes et fait gagner du temps : ses prix se situent au niveau des bonnes agences, jamais au niveau des offres « low cost » ni des plateformes à 10 € par mois. Ne conseille jamais un prix sous la médiane du marché. Justifie chaque prix par un argument de valeur que l'on peut dire au client.`;

// Positionnement choisi dans l'onglet Marché : niveau visé dans la fourchette du marché.
export const POSITIONNEMENTS = {
  marche: { label: 'Dans le marché', consigne: 'entre la médiane et le haut de la fourchette, plutôt vers le milieu', plancher: 1 },
  premium: { label: 'Haut de gamme', consigne: 'dans le haut de la fourchette, au niveau des agences reconnues', plancher: 1.3 },
};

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
// Plancher appliqué par le code : jamais sous la médiane (× le coefficient du positionnement), arrondi « commercial ».
export function appliquerPlancher(recos = [], positionnement = 'premium') {
  const k = (POSITIONNEMENTS[positionnement] || POSITIONNEMENTS.premium).plancher;
  // Arrondi commercial vers le haut (1 590 €, 149 €, 59 €), jamais vers le bas.
  const arrondi = (n) => (n >= 300 ? Math.ceil((n + 10) / 50) * 50 - 10 : Math.ceil((n + 1) / 10) * 10 - 1);
  return recos.map((r) => {
    const plancher = (Number(r.median_marche) || 0) * k;
    if (!(r.prix < plancher)) return { ...r, prix: arrondi(r.prix) };
    return { ...r, prix: arrondi(plancher), justification: `${r.justification} (relevé au niveau visé : ${POSITIONNEMENTS[positionnement].label.toLowerCase()})` };
  });
}

export async function runEtude() {
  if (!aiInfo().configured) throw new Error("Aucune IA configurée pour l'étude de marché");
  const positionnement = (await db.getState('marche')).positionnement || 'premium';
  const pos = POSITIONNEMENTS[positionnement] || POSITIONNEMENTS.premium;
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
    r = await generateJSON({ tache: 'marche', system: SYSTEM, schema: SCHEMA, prompt: `${donnees}\n\nRésultats de recherche :\n${results.map((x, i) => `[${i + 1}] ${x.title} (${x.url})\n${x.content.slice(0, 700)}`).join('\n\n')}\n\nDonne les fourchettes de prix par offre (avec les URL des sources utilisées), les besoins clés par segment avec un argument de vente, et un prix conseillé pour chaque entrée du catalogue (site-vitrine, site-devis, crm, automatisation, maintenance, crm-abonnement), avec sa médiane de marché. Positionnement voulu : ${pos.label}, soit ${pos.consigne}.` });
  } else {
    if (aiInfo().provider === 'ollama') throw new Error("L'étude de marché a besoin de TAVILY_API_KEY ou d'une IA avec recherche web (Claude, Gemini)");
    const out = await searchJSON({ tache: 'marche', system: SYSTEM, maxSearches: 8, prompt: `${donnees}\n\nRecherche sur le web les prix pratiqués en France (2026) pour : site vitrine pour artisan ou TPE, formulaire de devis connecté, mise en place d'un CRM, automatisations no-code, maintenance mensuelle d'un site, abonnement CRM/automatisations. Positionnement voulu pour les prix conseillés : ${pos.label}, soit ${pos.consigne}. Puis réponds UNIQUEMENT en JSON avec ce format : ${JSON.stringify(SCHEMA.properties)} (offres avec bas/median/haut en euros et sources, besoins par segment, recommandations de prix pour le catalogue, résumé).` });
    r = out.data;
    sources = out.sources.map((x) => x.url);
  }
  r.recommandations = appliquerPlancher(r.recommandations, positionnement);
  const etude = { date: new Date().toISOString(), modele: aiInfo().label, positionnement, ...r, sources: sources.slice(0, 40), besoinsReels: besoins };
  await db.setState('marche', etude);
  const site = (r.offres || []).find((o) => /vitrine/i.test(o.offre));
  await db.activity('analyste', `Étude terminée 📈${site ? ` Site vitrine : ${site.bas}–${site.haut} € (médiane ${site.median} €).` : ''} ${(r.resume || '').slice(0, 140)}`);
  return etude;
}

export async function etude() {
  const [st, besoins, enCours] = await Promise.all([db.getState('marche'), besoinsReels(), db.jobsPending('etude-marche')]);
  return { ...st, positionnement: st.positionnement || 'premium', positionnements: POSITIONNEMENTS, besoinsReels: besoins, enCours: enCours > 0, iaPrete: aiInfo().configured };
}

export async function demanderEtude() {
  if (await db.jobsPending('etude-marche')) return { deja: true };
  await db.addJobs([{ type: 'etude-marche', payload: {}, priority: 5 }]);
  await db.activity('analyste', "C'est noté, je lance l'étude de marché 🔎");
  return { ok: true };
}

// Changer de positionnement : recalcule tout de suite les prix conseillés existants (sans nouvelle recherche).
export async function setPositionnement(positionnement) {
  if (!POSITIONNEMENTS[positionnement]) throw Object.assign(new Error('Positionnement inconnu'), { status: 400 });
  const st = await db.getState('marche');
  const recommandations = appliquerPlancher(st.recommandations || [], positionnement);
  await db.setState('marche', { positionnement, recommandations });
  return etude();
}
