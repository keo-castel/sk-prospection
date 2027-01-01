// 19 pages rangées en rubriques : une ligne de rubriques, puis les pages de la rubrique ouverte.
// Les identifiants de page restent ceux d'avant (#review, #hunt…) : les liens et go('…') ne changent pas.
export const SECTIONS = [
  { id: 'accueil', label: 'Accueil', pages: [['home', 'Accueil']] },
  { id: 'equipe', label: 'Équipe', pages: [
    ['office', 'Bureau', (s) => (s?.hunt.running ? '●' : null)],
    ['ines', 'Inès', (s) => s?.ines?.questions || null],
  ] },
  { id: 'prospection', label: 'Prospection', pages: [
    ['hunt', 'Chasse', (s) => (s?.hunt.running ? '…' : null)],
    ['review', 'À valider', (s) => s?.stats.aValider],
    ['linkedin', 'LinkedIn', (s) => s?.stats.linkedinAInviter],
    ['calls', 'À appeler', (s, n) => n ?? s?.stats.aAppeler],
    ['visits', 'À visiter'],
    ['tracker', 'Suivi', (s) => s?.stats.aTraiter || null],
    ['autopilot', 'Autopilote', (s) => (s?.autopilot.running ? 'ON' : null)],
    ['results', 'Résultats'],
  ] },
  { id: 'ventes', label: 'Ventes', pages: [
    ['appels', 'Rendez-vous', (s) => (s?.appels ? (s.appels.sansBrief + s.appels.aAnalyser) || null : null)],
    ['comptes', 'Comptes'],
    ['closing', 'Arguments'],
  ] },
  { id: 'clients', label: 'Clients', pages: [
    ['gestion', 'Gestion'],
    ['projets', 'Projets', (s) => (s?.projets ? (s.projets.aLancer + s.projets.aRelire) || null : null)],
  ] },
  { id: 'marketing', label: 'Marketing', pages: [
    ['com', 'Communication', (s) => s?.communication?.aRelire || null],
    ['marche', 'Marché'],
  ] },
];

// Hors rubriques : les réglages (en haut de l'écran), et la liste du jour, qui est l'accueil de la version simple.
const HORS = [['jour', 'À faire'], ['settings', 'Réglages']];
const PAR_PAGE = Object.fromEntries([...SECTIONS.flatMap((sec) => sec.pages), ...HORS].map(([id, label, badge]) => [id, { id, label, badge }]));
// Nom d'une page et sa pastille du moment (null : rien à montrer).
export const pageDuQG = (id, status, nbAppels = null) => { const p = PAR_PAGE[id]; const n = p?.badge?.(status, nbAppels); return { id, label: p?.label || id, n: n || null }; };
export const toutesLesPages = () => Object.keys(PAR_PAGE);
