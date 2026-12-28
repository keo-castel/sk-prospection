// Quel modèle Claude et quel effort pour chaque tâche : le moins cher qui fait bien le travail.
// - rapide (Haiku 5.5, ≈ 40 × moins cher qu'Opus) : tâches courtes et répétées, sans recherche web.
// - standard (Sonnet 5.5, 2 × moins cher qu'Opus) : gros volumes qui demandent du style ou une recherche web.
// - expert (Opus 5.5) : peu d'appels, mais ce qui en sort engage SK Automation (accord client, cahier des charges…).
// Chaque niveau peut être changé sur Netlify : CLAUDE_MODEL_RAPIDE, CLAUDE_MODEL_STANDARD, CLAUDE_MODEL_EXPERT
// (à défaut CLAUDE_MODEL). CLAUDE_EFFORT ne vaut plus que pour un appel sans tâche.

export const NIVEAUX = {
  rapide: { label: 'Haiku 5.5', env: 'CLAUDE_MODEL_RAPIDE', defaut: 'claude-haiku-5-5' },
  standard: { label: 'Sonnet 5.5', env: 'CLAUDE_MODEL_STANDARD', defaut: 'claude-sonnet-5-5' },
  expert: { label: 'Opus 5.5', env: 'CLAUDE_MODEL_EXPERT', defaut: 'claude-opus-5-5' },
};

// Haiku 5.5 fait de la recherche web, dans sa version de base (web_search_20250305, sans filtrage par code) :
// assez pour retrouver le site officiel d'une entreprise, vérifié ensuite par correspondance.js.
// Mesuré en décembre : la recherche de site sur Sonnet pesait environ la moitié de la facture.
export const TACHES = {
  // Prospection : des centaines d'appels par mois.
  site: { niveau: 'rapide', effort: 'low', qui: 'Enquêteur', quoi: 'retrouver le site officiel (recherche web)' },
  message: { niveau: 'standard', effort: 'medium', qui: 'Rédacteur', quoi: 'écrire le premier message' },
  relecture: { niveau: 'rapide', effort: 'medium', qui: 'Inès', quoi: 'relire chaque message avant envoi' },
  apercu: { niveau: 'rapide', effort: 'low', qui: 'Rédacteur', quoi: "relever les prestations du site pour l'aperçu" },
  // Peu d'appels, beaucoup d'enjeu.
  reponse: { niveau: 'expert', effort: 'medium', qui: 'Standardiste', quoi: 'proposer une réponse à un prospect' },
  'analyse-appel': { niveau: 'expert', effort: 'high', qui: 'Mei', quoi: "analyser l'appel et l'accord du client" },
  cahier: { niveau: 'expert', effort: 'high', qui: 'Karim', quoi: 'rédiger le cahier des charges' },
  compte: { niveau: 'expert', effort: 'medium', qui: 'Awa', quoi: "analyser un compte (recherche web)" },
  // Préparation et contenus.
  'brief-appel': { niveau: 'standard', effort: 'medium', qui: 'Hugo', quoi: "préparer l'appel" },
  marche: { niveau: 'standard', effort: 'medium', qui: 'Malik', quoi: 'étude de marché (recherche web)' },
  // Trois posts par semaine : quelques centimes sur Opus, et c'est l'image publique de SK.
  posts: { niveau: 'expert', effort: 'medium', qui: 'Zoé', quoi: 'écrire les posts de la semaine' },
  // Bouton « Tester » des réglages : un appel minuscule à chaque modèle.
  'test-rapide': { niveau: 'rapide', effort: 'low', test: true },
  'test-standard': { niveau: 'standard', effort: 'low', test: true },
  'test-expert': { niveau: 'expert', effort: 'low', test: true },
};

export function modeleDe(niveau) {
  const n = NIVEAUX[niveau] || NIVEAUX.expert;
  return process.env[n.env] || (niveau === 'expert' || !NIVEAUX[niveau] ? process.env.CLAUDE_MODEL : '') || n.defaut;
}

// Réglage Claude d'une tâche : modèle, effort, et repli serveur (pas sur Haiku 5.5, qui n'en a pas).
export function reglage(tache) {
  const t = TACHES[tache];
  const model = t ? modeleDe(t.niveau) : modeleDe('expert');
  const effort = t ? t.effort : process.env.CLAUDE_EFFORT || 'medium';
  return { model, effort, fallbacks: !/haiku/i.test(model) };
}

// Pour l'écran Réglages : qui utilise quoi.
export function tableau() {
  return Object.entries(TACHES).filter(([, t]) => !t.test).map(([id, t]) => ({ id, ...t, modele: modeleDe(t.niveau), niveauLabel: NIVEAUX[t.niveau].label }));
}
