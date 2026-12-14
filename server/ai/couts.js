// Coût réel de chaque appel à Claude, calculé à partir des jetons que renvoie l'API (msg.usage).
// Grille officielle (platform.claude.com/docs/en/about-claude/pricing), en dollars par million de jetons :
// [entrée, sortie, écriture de cache (5 min), lecture de cache]. La recherche web coûte 10 $ les 1 000 recherches.
// La facture qui fait foi reste celle de la console Anthropic : ce calcul sert à suivre au jour le jour.
export const PRIX = {
  opus: [4, 20, 5, 0.2],
  sonnet: [2, 10, 2.5, 0.1],
  haiku: [0.1, 0.5, 0.125, 0.01],
  haikuLong: [0.5, 2.5, 0.625, 0.05], // Haiku 5.5 au-delà de 100 000 jetons d'entrée dans la requête
};
export const PRIX_RECHERCHE = 0.01;
const HAIKU_SEUIL = 100_000;

// Modèle inconnu (nouvelle version) : on compte au prix d'Opus, le plus cher, pour ne jamais sous-estimer.
const famille = (model = '') => (/haiku/i.test(model) ? 'haiku' : /sonnet/i.test(model) ? 'sonnet' : 'opus');

export function coutAppel(model, usage = {}) {
  const entree = usage.input_tokens || 0;
  const sortie = usage.output_tokens || 0;
  const ecriture = usage.cache_creation_input_tokens || 0;
  const lecture = usage.cache_read_input_tokens || 0;
  const recherches = usage.server_tool_use?.web_search_requests || 0;
  let f = famille(model);
  if (f === 'haiku' && entree + ecriture + lecture > HAIKU_SEUIL) f = 'haikuLong';
  const [pe, ps, pw, pr] = PRIX[f];
  const usd = (entree * pe + sortie * ps + ecriture * pw + lecture * pr) / 1e6 + recherches * PRIX_RECHERCHE;
  return { entree, sortie, cache: ecriture + lecture, recherches, usd };
}

// Résumé pour l'écran Réglages et le bilan du soir. rows : lignes jour × tâche × modèle (micro-dollars).
export function resumeCouts(rows, jour) {
  const usd = (r) => (Number(r.micro_usd) || 0) / 1e6;
  const j = (r) => String(r.jour).slice(0, 10);
  const mois = jour.slice(0, 7);
  const duMois = rows.filter((r) => j(r).startsWith(mois));
  const parTache = {};
  for (const r of duMois) {
    const t = (parTache[r.tache] ||= { tache: r.tache, appels: 0, recherches: 0, usd: 0, essais: 0, succes: 0 });
    for (const k of ['appels', 'recherches', 'essais', 'succes']) t[k] += Number(r[k]) || 0;
    t.usd += usd(r);
  }
  const parJour = {};
  for (const r of rows) parJour[j(r)] = (parJour[j(r)] || 0) + usd(r);
  const site = parTache.site || { essais: 0, succes: 0 };
  return {
    aujourdhui: parJour[jour] || 0,
    mois: duMois.reduce((a, r) => a + usd(r), 0),
    depuis: duMois.length ? duMois.map(j).sort()[0] : null,
    parTache: Object.values(parTache).filter((t) => t.usd > 0 || t.appels).sort((a, b) => b.usd - a.usd),
    parJour: Object.entries(parJour).sort(([a], [b]) => a.localeCompare(b)).map(([jour, v]) => ({ jour, usd: v })),
    site: { essais: site.essais, succes: site.succes },
  };
}
