// Ce que montre la maquette d'un aperçu, métier par métier : le titre, l'action proposée aux visiteurs, une demande
// d'exemple et des prestations courantes. Rien ici ne parle d'une entreprise précise : quand son site ne dit pas ce
// qu'elle fait, ces prestations sont affichées comme des exemples à remplacer.
import { secteurById } from './sectors.js';

// [teinte principale, teinte foncée, fond clair] de la maquette.
const TEINTES = {
  brique: ['#b4532a', '#3b2017', '#fbf3ee'], bleu: ['#1f6fb2', '#10293f', '#eef5fb'], ambre: ['#c98a10', '#2b2413', '#fdf7e9'],
  bois: ['#8a5a2b', '#2f2115', '#faf4ec'], ardoise: ['#4b6478', '#1d2833', '#f0f4f7'], vert: ['#3c7a43', '#1a3320', '#eff7f0'],
  marine: ['#24508f', '#131f38', '#eff3fb'], sable: ['#9a7b3f', '#29241a', '#f9f6ee'], turquoise: ['#0f8583', '#0f2f33', '#ebf7f6'],
  rouge: ['#b3282d', '#2a1a1c', '#fbf0f0'], prune: ['#8b3f6b', '#2d1a27', '#fbf0f6'], orange: ['#cf5f17', '#33200f', '#fdf3ea'],
};

const DEVIS = { action: 'Demander un devis', suite: 'devis' };
const RDV = { action: 'Prendre rendez-vous', suite: 'rendez-vous' };

const PAR_SECTEUR = {
  maconnerie: { titre: 'Maçonnerie et gros œuvre', teinte: 'brique', ...DEVIS, exemple: 'Une dalle de 40 m² pour une extension', prestations: ['Fondations et dalles', 'Murs et élévations', 'Extensions', 'Ouvertures de murs', 'Terrasses', 'Reprise de façade'], photos: 'vos chantiers' },
  construction: { titre: 'Construction de maisons', teinte: 'sable', ...DEVIS, exemple: 'Une maison de plain-pied de 110 m²', prestations: ['Maisons sur mesure', 'Extensions', 'Surélévations', 'Rénovation complète', 'Suivi de chantier', 'Étude du terrain'], photos: 'vos constructions' },
  electricite: { titre: 'Électricité', teinte: 'ambre', ...DEVIS, exemple: 'La mise aux normes du tableau électrique', prestations: ['Mise aux normes', 'Tableau électrique', 'Dépannage', 'Éclairage', 'Borne de recharge', 'Installation neuve'], photos: 'vos installations' },
  plomberie: { titre: 'Plomberie et chauffage', teinte: 'bleu', ...DEVIS, exemple: 'Le remplacement d\'une chaudière', prestations: ['Dépannage', 'Chauffage', 'Salle de bain', 'Chauffe-eau', 'Entretien annuel', 'Pompe à chaleur'], photos: 'vos installations' },
  menuiserie: { titre: 'Menuiserie', teinte: 'bois', ...DEVIS, exemple: 'Le remplacement de cinq fenêtres', prestations: ['Fenêtres', 'Portes', 'Volets', 'Portails', 'Placards sur mesure', 'Escaliers'], photos: 'vos poses' },
  couverture: { titre: 'Couverture et charpente', teinte: 'ardoise', ...DEVIS, exemple: 'Une toiture à refaire, environ 90 m²', prestations: ['Réfection de toiture', 'Recherche de fuite', 'Zinguerie', 'Charpente', 'Fenêtres de toit', 'Nettoyage de toiture'], photos: 'vos toitures' },
  finitions: { titre: 'Peinture et rénovation intérieure', teinte: 'turquoise', ...DEVIS, exemple: 'La peinture d\'un salon et de deux chambres', prestations: ['Peinture intérieure', 'Peinture extérieure', 'Plâtrerie', 'Sols', 'Carrelage', 'Rénovation complète'], photos: 'vos chantiers' },
  isolation: { titre: 'Isolation', teinte: 'orange', ...DEVIS, exemple: 'L\'isolation des combles, 80 m²', prestations: ['Isolation des combles', 'Isolation par l\'extérieur', 'Isolation des murs', 'Planchers bas', 'Ventilation', 'Bilan avant travaux'], photos: 'vos chantiers' },
  paysagiste: { titre: 'Aménagement de jardins', teinte: 'vert', ...DEVIS, exemple: 'Une terrasse et une haie à planter', prestations: ['Création de jardins', 'Entretien', 'Terrasses', 'Clôtures et portails', 'Taille et élagage', 'Arrosage'], photos: 'vos jardins' },
  architecte: { titre: 'Architecture', teinte: 'ardoise', action: 'Parler de mon projet', suite: 'proposition', exemple: 'L\'extension d\'une maison de ville', prestations: ['Maisons neuves', 'Rénovation', 'Extensions', 'Permis de construire', 'Suivi de chantier', 'Locaux professionnels'], photos: 'vos projets' },
  agence_immo: { titre: 'Agence immobilière', teinte: 'marine', action: 'Estimer mon bien', suite: 'estimation', exemple: 'L\'estimation d\'un appartement de 62 m²', prestations: ['Estimation', 'Vente', 'Location', 'Gestion locative', 'Recherche de biens', 'Accompagnement'], photos: 'vos biens' },
  gestion_immo: { titre: 'Gestion et syndic', teinte: 'marine', action: 'Envoyer ma demande', suite: 'réponse', exemple: 'Une fuite signalée dans les parties communes', prestations: ['Syndic de copropriété', 'Gestion locative', 'Mise en location', 'Suivi des travaux', 'États des lieux', 'Assemblées générales'], photos: 'vos immeubles' },
  promoteur: { titre: 'Promotion immobilière', teinte: 'sable', action: 'Recevoir les plans', suite: 'rendez-vous', exemple: 'Un trois-pièces avec balcon', prestations: ['Programmes en cours', 'Appartements', 'Maisons', 'Investissement', 'Personnalisation', 'Accompagnement'], photos: 'vos programmes' },
  comptable: { titre: 'Expertise comptable', teinte: 'marine', ...RDV, exemple: 'La reprise de la comptabilité d\'une petite société', prestations: ['Tenue comptable', 'Bilan et liasse', 'Paie', 'Création d\'entreprise', 'Fiscalité', 'Tableaux de bord'], photos: 'votre équipe' },
  conseil: { titre: 'Conseil aux entreprises', teinte: 'ardoise', ...RDV, exemple: 'Un premier échange sur l\'organisation', prestations: ['Diagnostic', 'Accompagnement', 'Organisation', 'Stratégie', 'Formation', 'Suivi'], photos: 'vos missions' },
  nettoyage: { titre: 'Nettoyage professionnel', teinte: 'turquoise', ...DEVIS, exemple: 'L\'entretien de bureaux, 250 m², deux fois par semaine', prestations: ['Bureaux', 'Copropriétés', 'Vitres', 'Fin de chantier', 'Remise en état', 'Locaux commerciaux'], photos: 'vos interventions' },
  garage: { titre: 'Garage automobile', teinte: 'rouge', ...RDV, exemple: 'Une révision et deux pneus avant', prestations: ['Révision', 'Freins', 'Pneus', 'Climatisation', 'Diagnostic', 'Carrosserie'], photos: 'votre atelier' },
  demenagement: { titre: 'Déménagement', teinte: 'orange', ...DEVIS, exemple: 'Un appartement de trois pièces, deuxième étage', prestations: ['Particuliers', 'Entreprises', 'Garde-meubles', 'Emballage', 'Monte-meubles', 'Longue distance'], photos: 'vos équipes' },
  assurance: { titre: 'Assurance', teinte: 'marine', action: 'Demander un tarif', suite: 'proposition', exemple: 'L\'assurance d\'un local professionnel', prestations: ['Habitation', 'Auto', 'Professionnels', 'Santé', 'Prévoyance', 'Décennale'], photos: 'votre agence' },
  formation: { titre: 'Formation professionnelle', teinte: 'prune', action: 'Recevoir le programme', suite: 'inscription', exemple: 'Une formation pour trois salariés', prestations: ['Formations sur site', 'Formations à distance', 'Programmes sur mesure', 'Évaluation', 'Attestations', 'Suivi'], photos: 'vos sessions' },
  auto_ecole: { titre: 'Auto-école', teinte: 'rouge', action: 'M\'inscrire', suite: 'inscription', exemple: 'Une inscription au permis B', prestations: ['Permis B', 'Conduite accompagnée', 'Boîte automatique', 'Code', 'Heures de perfectionnement', 'Stages'], photos: 'vos véhicules' },
  location_materiel: { titre: 'Location de matériel', teinte: 'orange', ...DEVIS, exemple: 'Une mini-pelle pour trois jours', prestations: ['Terrassement', 'Élévation', 'Compactage', 'Outillage', 'Livraison', 'Location longue durée'], photos: 'votre matériel' },
  restaurant: { titre: 'Restaurant', teinte: 'brique', action: 'Réserver une table', suite: 'réservation', exemple: 'Une table pour quatre, samedi soir', prestations: ['La carte', 'Menu du midi', 'Groupes', 'À emporter', 'Terrasse', 'Privatisation'], photos: 'vos plats' },
  coiffure: { titre: 'Coiffure et beauté', teinte: 'prune', ...RDV, exemple: 'Une coupe et une couleur', prestations: ['Coupe', 'Couleur', 'Soins', 'Barbe', 'Mariage', 'Enfants'], photos: 'vos réalisations' },
  materiaux: { titre: 'Négoce de matériaux', teinte: 'ardoise', ...DEVIS, exemple: 'Du carrelage pour 35 m²', prestations: ['Gros œuvre', 'Isolation', 'Carrelage', 'Bois', 'Outillage', 'Livraison'], photos: 'votre dépôt' },
};
const DEFAUT = { titre: 'Votre activité', teinte: 'marine', action: 'Demander à être rappelé', suite: 'proposition', exemple: 'Une demande de renseignement', prestations: ['Première prestation', 'Deuxième prestation', 'Troisième prestation'], photos: 'vos réalisations' };

export function modeleSecteur(id) {
  const m = PAR_SECTEUR[id] || DEFAUT;
  return { ...m, connu: !!PAR_SECTEUR[id], groupe: secteurById(id)?.groupe || null, couleurs: TEINTES[m.teinte] };
}
