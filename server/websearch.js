import { env } from './env.js';
import { profilLinkedin } from '../partage/liens.js';
// Recherche du site officiel d'une entreprise via Tavily (clé TAVILY_API_KEY, 1 000 recherches gratuites par mois).
// Sans clé, la chasse demande le site à l'IA (Claude ou Gemini avec recherche web) ou laisse la case vide.

export const searchConfigured = () => !!env('TAVILY_API_KEY');

const quota = { used: null, limit: null, empty: false, at: null };
export const searchQuota = () => ({ ...quota });

export async function refreshQuota() {
  if (!searchConfigured()) return searchQuota();
  try {
    const res = await fetch('https://api.tavily.com/usage', { headers: { Authorization: `Bearer ${process.env.TAVILY_API_KEY}` }, signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const { account = {}, key = {} } = await res.json();
      const limit = key.limit ?? account.plan_limit ?? null;
      const used = key.limit != null ? key.usage : account.plan_usage;
      const paygoLeft = account.paygo_limit != null && account.paygo_usage < account.paygo_limit;
      Object.assign(quota, { used: used ?? null, limit, empty: limit != null && used >= limit && !paygoLeft, at: new Date().toISOString() });
    }
  } catch { /* hors ligne : on garde le dernier état connu */ }
  return searchQuota();
}

// Annuaires, réseaux sociaux et registres : jamais le site de l'entreprise.
export const NOT_OFFICIAL = [
  'pagesjaunes.fr', 'societe.com', 'pappers.fr', 'verif.com', 'infogreffe.fr', 'annuaire-entreprises.data.gouv.fr', 'manageo.fr',
  'kompass.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'youtube.com', 'tiktok.com',
  'google.com', 'maps.google.com', 'yelp.fr', 'tripadvisor.fr', 'houzz.fr', 'habitatpresto.com', 'travaux.com', 'starofservice.com',
  'meilleursagents.com', 'seloger.com', 'leboncoin.fr', 'bienici.com', 'logic-immo.com', 'figaro.fr', 'lefigaro.fr', 'ouest-france.fr',
  'actu.fr', 'mappy.com', 'cylex-france.fr', 'hoodspot.fr', 'infobel.com', 'europages.fr', 'b-reputation.com', 'entreprises.lefigaro.fr',
  'corporama.com', 'score3.fr', 'dirigeant.societe.com', 'bodacc.fr', 'qualibat.com', 'rge.ademe.fr', 'france-renov.gouv.fr', 'doctrine.fr',
  'net-entreprises.fr', 'wikipedia.org', 'indeed.com', 'hellowork.com', 'welcometothejungle.com', 'trustpilot.com', 'avis-verifies.com',
  'ootravaux.fr', 'artisans-du-batiment.com', 'lesbonsartisans.fr', 'annuaire-mairie.fr', 'justacote.com', '118712.fr', 'local.fr',
  // Vus en production comme « site de l'entreprise » : annuaires, presse, registres et le moteur de recherche lui-même.
  'compteo.fr', 'e-pro.fr', 'leguichetdesformalites.fr', 'zoominfo.com', 'annuairefrancais.fr', 'lagazettefrance.fr', 'repreneurs.com',
  'travaux-rge.com', 'lemonde.fr', 'tavily.com', 'pple.fr', 'entreprises.gouv.fr', 'data.gouv.fr', 'dnb.com', 'rubypayeur.com', 'northdata.com',
  'northdata.fr', 'bilansgratuits.fr', 'lagazette.fr', 'leparisien.fr', 'bfmtv.com', 'lesechos.fr', 'gowork.fr', 'glassdoor.fr', 'malt.fr',
  'apple.com', 'play.google.com', 'waze.com', 'pagespro.com', 'telephone.city', 'annuaire.com', 'tel.fr', 'allovoisins.com',
  // Annuaires et mises en relation (artisans, auto-écoles, garages, beauté, restaurants).
  'artizo.fr', 'auto-ecole.info', 'vroomvroom.fr', 'plus-que-pro.fr', 'eldotravo.fr', 'quotatis.fr', '123devis.com', 'travauxavenue.com',
  'needhelp.com', 'frizbiz.com', 'mesdepanneurs.fr', 'izi-by-edf.fr', 'gensdeconfiance.com', 'yoojo.fr', 'superprof.fr', '118000.fr', '118218.fr',
  'bottin.fr', 'gralon.net', 'hotfrog.fr', 'petitfute.com', 'horairesdouverture24.fr', 'cylex.fr', 'foursquare.com', 'yelp.com', 'tripadvisor.com',
  'houzz.com', 'idgarages.com', 'vroomly.com', 'lacentrale.fr', 'largus.fr', 'autoscout24.fr', 'doctolib.fr', 'planity.com', 'treatwell.fr',
  'balinea.com', 'thefork.fr', 'thefork.com', 'lafourchette.com', 'restaurantguru.com', 'ubereats.com', 'deliveroo.fr', 'just-eat.fr',
  // Portails immobiliers.
  'valorissimo.com', 'superimmo.com', 'paruvendu.fr', 'avendrealouer.fr', 'ouestfrance-immo.com', 'explorimmo.com', 'selogerneuf.com',
  'bellesdemeures.com', 'lux-residence.com', 'green-acres.fr', 'green-acres.com', 'pap.fr', 'immostreet.com', 'etreproprio.com', 'repimmo.com',
  'properstar.fr', 'acheter-louer.fr', 'topannonces.fr', 'lesclesdumidi.com', 'residences-immobilier.com', 'trouver-un-logement-neuf.com',
  'immobilier.notaires.fr', 'fnaim.fr', 'immodvisor.com', 'opinionsystem.fr',
  // Registres, qualifications et organismes ; tout ce qui finit par gouv.fr.
  'gouv.fr', 'insee.fr', 'inpi.fr', 'service-public.fr', 'infonet.fr', 'societeinfo.com', 'societe.ninja', 'opencorporates.com', 'creditsafe.com',
  'pappers.com', 'ellisphere.com', 'qualit-enr.org', 'qualifelec.fr', 'capeb.fr', 'ffbatiment.fr', 'artisanat.fr', 'cci.fr', 'experts-comptables.fr',
  // Emploi, presse, réseaux, moteurs et documents.
  'francetravail.fr', 'pole-emploi.fr', 'apec.fr', 'cadremploi.fr', 'meteojob.com', 'jobijoba.com', 'monster.fr', 'optioncarriere.com', 'jooble.org',
  'glassdoor.com', 'indeed.fr', '20minutes.fr', 'francetvinfo.fr', 'francebleu.fr', 'ladepeche.fr', 'sudouest.fr', 'lavoixdunord.fr',
  'paris-normandie.fr', 'letelegramme.fr', 'midilibre.fr', 'nicematin.com', 'laprovence.com', 'leprogres.fr', 'ledauphine.com', 'batiactu.com',
  'lemoniteur.fr', 'usinenouvelle.com', 'latribune.fr', 'pinterest.com', 'pinterest.fr', 'threads.net', 'viadeo.com', 'linktr.ee', 'vimeo.com',
  'dailymotion.com', 'google.fr', 'g.page', 'bing.com', 'qwant.com', 'duckduckgo.com', 'calameo.com', 'issuu.com', 'scribd.com', 'slideshare.net',
  'amazon.fr', 'ebay.fr', 'etsy.com', 'airbnb.fr', 'booking.com',
];

export const isOfficialCandidate = (url) => {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    // Un nom de domaine qui se dit lui-même annuaire n'est jamais le site d'une entreprise.
    if (/annuaire/.test(host)) return false;
    return !NOT_OFFICIAL.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
};

async function tavily(body) {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify({ search_depth: 'basic', ...body }),
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 401) throw new Error('Clé Tavily invalide : vérifie TAVILY_API_KEY dans .env');
  if ([429, 432, 433].includes(res.status)) {
    Object.assign(quota, { empty: true, at: new Date().toISOString() });
    throw new Error('Crédits Tavily épuisés pour ce mois');
  }
  if (!res.ok) throw new Error(`Recherche Tavily indisponible (${res.status})`);
  if (quota.used != null) quota.used += 1;
  return res.json();
}

// Sites candidats pour une entreprise (1 crédit Tavily) : on garde les domaines qui ne sont pas des annuaires.
export async function findWebsiteCandidates(company) {
  const query = `${company.nom} ${company.ville || ''} ${company.code_postal || ''}`.trim();
  const data = await tavily({ query, max_results: 8 });
  const seen = new Set();
  const out = [];
  for (const r of data.results || []) {
    if (!r.url || !isOfficialCandidate(r.url)) continue;
    const origin = new URL(r.url).origin;
    if (seen.has(origin)) continue;
    seen.add(origin);
    out.push({ url: origin, title: r.title || '', snippet: (r.content || '').slice(0, 300) });
  }
  return out.slice(0, 3);
}

// Profil LinkedIn du dirigeant (1 crédit Tavily). On ne garde qu'un profil personnel (/in/) dont le titre contient son nom.
export async function findLinkedIn(p) {
  if (!searchConfigured() || quota.empty || !p.dirigeant?.nom) return null;
  const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const data = await tavily({ query: `${p.dirigeant.prenom} ${p.dirigeant.nom} ${p.nom} ${p.ville || ''} LinkedIn`, max_results: 5, include_domains: ['linkedin.com'] });
  for (const r of data.results || []) {
    const lien = profilLinkedin(r.url);
    if (!lien) continue;
    const title = norm(r.title);
    if (title.includes(norm(p.dirigeant.nom)) && (!p.dirigeant.prenom || title.includes(norm(p.dirigeant.prenom)))) {
      return `https://www.linkedin.com/in/${new URL(lien).pathname.split('/')[2]}`;
    }
  }
  return null;
}

// Test de la clé (Réglages → Tester les connexions) : lit le compteur de crédits, gratuit.
export async function checkTavily() {
  if (!searchConfigured()) throw new Error('TAVILY_API_KEY absente');
  const res = await fetch('https://api.tavily.com/usage', { headers: { Authorization: `Bearer ${process.env.TAVILY_API_KEY}` }, signal: AbortSignal.timeout(10000) });
  if (res.status === 401 || res.status === 403) throw new Error('clé refusée par Tavily (vérifie TAVILY_API_KEY)');
  if (!res.ok) throw new Error(`Tavily répond ${res.status}`);
  await refreshQuota();
  const q = searchQuota();
  return q.limit != null ? `${q.used} / ${q.limit} recherches utilisées ce mois-ci` : 'clé acceptée';
}

// Recherche web ordinaire (étude de marché) : 1 crédit Tavily par requête.
export async function searchWeb(query, maxResults = 5) {
  const data = await tavily({ query, max_results: maxResults });
  return (data.results || []).map((r) => ({ url: r.url || '', title: r.title || '', content: (r.content || '').slice(0, 1500) }));
}
