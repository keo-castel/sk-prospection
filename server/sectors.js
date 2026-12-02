// Cibles de SK Automation : secteurs (codes NAF de l'INSEE), tranches d'effectif et offres.
// Les codes NAF servent à interroger l'annuaire officiel des entreprises (recherche-entreprises.api.gouv.fr).

export const GROUPES = {
  btp: 'BTP & artisans du bâtiment',
  immo: 'Immobilier',
  pme: 'PME de services',
  commerce: 'Commerce & proximité',
};

// vocab : mots employés dans les messages pour parler du métier du prospect.
export const SECTEURS = [
  // ---------- BTP ----------
  { id: 'maconnerie', groupe: 'btp', label: 'Maçonnerie & gros œuvre', naf: ['43.99C', '43.99A', '43.11Z', '43.12A'], vocab: { metier: 'maçonnerie', clients: 'vos clients', projets: 'chantiers' } },
  { id: 'construction', groupe: 'btp', label: 'Constructeurs de maisons & bâtiments', naf: ['41.20A', '41.20B'], vocab: { metier: 'construction', clients: 'vos futurs propriétaires', projets: 'chantiers' } },
  { id: 'electricite', groupe: 'btp', label: 'Électriciens', naf: ['43.21A'], vocab: { metier: 'électricité', clients: 'vos clients', projets: 'interventions' } },
  { id: 'plomberie', groupe: 'btp', label: 'Plombiers & chauffagistes', naf: ['43.22A', '43.22B'], vocab: { metier: 'plomberie et chauffage', clients: 'vos clients', projets: 'interventions' } },
  { id: 'menuiserie', groupe: 'btp', label: 'Menuisiers & serruriers', naf: ['43.32A', '43.32B', '43.32C'], vocab: { metier: 'menuiserie', clients: 'vos clients', projets: 'chantiers' } },
  { id: 'couverture', groupe: 'btp', label: 'Couvreurs & charpentiers', naf: ['43.91A', '43.91B'], vocab: { metier: 'couverture', clients: 'vos clients', projets: 'chantiers' } },
  { id: 'finitions', groupe: 'btp', label: 'Plâtrerie, peinture & revêtements', naf: ['43.31Z', '43.33Z', '43.34Z'], vocab: { metier: 'rénovation intérieure', clients: 'vos clients', projets: 'chantiers' } },
  { id: 'isolation', groupe: 'btp', label: 'Isolation & rénovation énergétique', naf: ['43.29A'], vocab: { metier: 'isolation', clients: 'vos clients', projets: 'chantiers' } },
  { id: 'paysagiste', groupe: 'btp', label: 'Paysagistes', naf: ['81.30Z'], vocab: { metier: 'aménagement paysager', clients: 'vos clients', projets: 'réalisations' } },
  { id: 'architecte', groupe: 'btp', label: "Architectes & maîtres d'œuvre", naf: ['71.11Z'], vocab: { metier: 'architecture', clients: 'vos clients', projets: 'projets' } },

  // ---------- Immobilier ----------
  { id: 'agence_immo', groupe: 'immo', label: 'Agences immobilières', naf: ['68.31Z'], vocab: { metier: 'transaction immobilière', clients: 'vos vendeurs et acquéreurs', projets: 'mandats' } },
  { id: 'gestion_immo', groupe: 'immo', label: 'Syndics & gestion locative', naf: ['68.32A'], vocab: { metier: 'gestion immobilière', clients: 'vos copropriétaires et locataires', projets: 'dossiers' } },
  { id: 'promoteur', groupe: 'immo', label: 'Promoteurs immobiliers', naf: ['41.10A', '41.10B', '41.10C', '41.10D'], vocab: { metier: 'promotion immobilière', clients: 'vos acquéreurs', projets: 'programmes' } },

  // ---------- PME de services ----------
  { id: 'comptable', groupe: 'pme', label: 'Experts-comptables', naf: ['69.20Z'], vocab: { metier: 'expertise comptable', clients: 'vos clients', projets: 'dossiers' } },
  { id: 'conseil', groupe: 'pme', label: 'Conseil aux entreprises', naf: ['70.22Z'], vocab: { metier: 'conseil', clients: 'vos clients', projets: 'missions' } },
  { id: 'nettoyage', groupe: 'pme', label: 'Entreprises de nettoyage', naf: ['81.21Z', '81.22Z'], vocab: { metier: 'nettoyage', clients: 'vos clients', projets: 'contrats' } },
  { id: 'garage', groupe: 'pme', label: 'Garages automobiles', naf: ['45.20A'], vocab: { metier: 'entretien automobile', clients: 'vos clients', projets: 'rendez-vous atelier' } },
  { id: 'demenagement', groupe: 'pme', label: 'Déménageurs', naf: ['49.42Z'], vocab: { metier: 'déménagement', clients: 'vos clients', projets: 'déménagements' } },
  { id: 'assurance', groupe: 'pme', label: "Courtiers & agents d'assurance", naf: ['66.22Z'], vocab: { metier: 'assurance', clients: 'vos assurés', projets: 'dossiers' } },
  { id: 'formation', groupe: 'pme', label: 'Organismes de formation', naf: ['85.59A'], vocab: { metier: 'formation', clients: 'vos stagiaires', projets: 'sessions' } },
  { id: 'auto_ecole', groupe: 'pme', label: 'Auto-écoles', naf: ['85.53Z'], vocab: { metier: 'auto-école', clients: 'vos élèves', projets: 'leçons' } },
  { id: 'location_materiel', groupe: 'pme', label: 'Location de matériel BTP', naf: ['77.32Z'], vocab: { metier: 'location de matériel', clients: 'vos clients', projets: 'locations' } },

  // ---------- Commerce & proximité ----------
  { id: 'restaurant', groupe: 'commerce', label: 'Restaurants', naf: ['56.10A'], vocab: { metier: 'restauration', clients: 'vos clients', projets: 'réservations' } },
  { id: 'coiffure', groupe: 'commerce', label: 'Coiffeurs & instituts de beauté', naf: ['96.02A', '96.02B'], vocab: { metier: 'coiffure et beauté', clients: 'vos clientes et clients', projets: 'rendez-vous' } },
  { id: 'materiaux', groupe: 'commerce', label: 'Négoce de matériaux', naf: ['46.73A', '47.52B'], vocab: { metier: 'négoce de matériaux', clients: 'vos clients', projets: 'commandes' } },
];

export const secteurById = (id) => SECTEURS.find((s) => s.id === id);

// Retrouve le secteur à partir d'un code NAF (fiches ajoutées à la main).
export function secteurFromNaf(naf) {
  if (!naf) return null;
  return SECTEURS.find((s) => s.naf.includes(naf)) || null;
}

// Tranches d'effectif salarié de l'INSEE (code → libellé).
export const TRANCHES = {
  NN: 'Sans salarié (non employeur)',
  '00': '0 salarié',
  '01': '1 ou 2 salariés',
  '02': '3 à 5 salariés',
  '03': '6 à 9 salariés',
  11: '10 à 19 salariés',
  12: '20 à 49 salariés',
  21: '50 à 99 salariés',
  22: '100 à 199 salariés',
};

// Ordre d'affichage (les clés numériques d'un objet JS ne gardent pas l'ordre).
export const TRANCHES_ORDRE = ['NN', '00', '01', '02', '03', '11', '12', '21', '22'];

// Cible par défaut : des TPE et PME qui ont des clients à suivre et un budget (1 à 49 salariés).
export const TRANCHES_DEFAUT = ['01', '02', '03', '11', '12'];

// Les offres de SK Automation. Les prix se règlent dans l'onglet Réglages (rien n'est inventé ici).
export const OFFRES = {
  site: {
    label: 'Site web',
    pitch: 'un site clair, rapide sur téléphone, qui présente vos réalisations et transforme les visites en demandes de contact',
  },
  crm: {
    label: 'CRM',
    pitch: "un outil simple où retrouver tous vos contacts, devis et relances au même endroit, sans tableur ni post-it",
  },
  automation: {
    label: 'Automatisations',
    pitch: 'des automatisations qui font les tâches répétitives à votre place : réponses aux demandes, relances de devis, demandes d\'avis, prises de rendez-vous',
  },
};
