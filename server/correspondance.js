// Le site trouvé est-il bien celui de cette entreprise ? Module sans dépendance : il sert à la chasse (choix du site),
// au validateur (avant l'envoi) et à l'autopilote (avant une relance).

// En dessous de ce score, le site n'est pas attribué à l'entreprise.
export const SEUIL_SITE = 45;

// Proximité entre une entreprise et une page : sert à confirmer qu'un résultat de recherche est bien son site.
// Les mots du nom doivent apparaître en entier (« format » ne reconnaît pas « information »), et sans numéro SIREN il faut
// un second indice : le nom de domaine reprend le nom, ou la page cite la ville ou le code postal. Sinon un seul mot
// courant suffisait à attribuer à une entreprise le site d'une autre, et le message partait à la mauvaise adresse.
const sansAccent = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const MOTS_VIDES = new Set(['sarl', 'sas', 'sasu', 'eurl', 'sa', 'sci', 'et', 'de', 'des', 'du', 'la', 'le', 'les', 'l', 'd', 'entreprise', 'societe', 'ets', 'etablissements', 'groupe', 'france', 'immobilier', 'agence', 'batiment']);
const PETITS_MOTS = new Set(['et', 'de', 'des', 'du', 'la', 'le', 'les', 'l', 'd', 'en', 'au', 'aux', 'a']);
// Mots de métier : présents sur tous les sites du secteur, ils ne prouvent pas que la page parle de cette entreprise.
const MOTS_METIER = new Set(['agences', 'immo', 'immobiliere', 'immobiliers', 'transaction', 'transactions', 'gestion', 'conseil', 'conseils', 'audit',
  'expertise', 'expert', 'experts', 'comptable', 'comptables', 'cabinet', 'construction', 'constructions', 'renovation', 'renov', 'travaux', 'services',
  'service', 'energie', 'energies', 'economies', 'solaire', 'habitat', 'plomberie', 'chauffage', 'electricite', 'elec', 'maconnerie', 'menuiserie',
  'peinture', 'couverture', 'depannage', 'nettoyage', 'proprete', 'transports', 'transport', 'demenagement', 'garage', 'auto', 'ecole', 'paysage',
  'paysagiste', 'architecte', 'architecture', 'developpement', 'investissement', 'patrimoine', 'finance', 'holding', 'pro', 'plus', 'contact',
  'particuliers', 'hotels', 'maison', 'maisons', 'associes', 'fils', 'pere', 'freres', 'idf', 'paris', 'ile']);
export function matchScore(company, page) {
  const texte = sansAccent(`${page.title || ''} ${page.h1 || ''} ${page.excerpt || page.text || ''}`);
  const mots = new Set(texte.split(/[^a-z0-9]+/).filter(Boolean));
  // « durand-toiture-exemple.fr » → « durandtoiture » : le nom de domaine sans son extension ni ses tirets.
  const label = sansAccent(page.domain).replace(/^www\./, '').split('.').slice(0, -1).join('').replace(/[^a-z0-9]/g, '');
  const tous = sansAccent(company.nom).split(/[^a-z0-9]+/).filter((t) => t && !MOTS_VIDES.has(t));
  // Les mots propres à l'entreprise d'abord ; un nom fait seulement de mots de métier (« Expertise Comptable et
  // Conseil ») ne se reconnaît qu'à son SIREN ou à son nom de domaine.
  const propres = tous.filter((t) => t.length > 2 && !MOTS_METIER.has(t));
  const banal = !propres.length && tous.some((t) => t.length > 2);
  const tokens = banal ? tous.filter((t) => t.length > 2) : propres;
  const slug = tous.join('');
  const brut = sansAccent(company.nom).replace(/[^a-z0-9]/g, '');
  let s = 0;
  const siren = !!company.siren && (page.sirens || []).includes(company.siren);
  if (siren) s += 100;
  const hits = tokens.filter((t) => mots.has(t) || (t.length >= 4 && label.includes(t))).length;
  // Le nom entier dans le nom de domaine (« J.B. Elec » → jbelec-exemple.fr) vaut tous les mots retrouvés ;
  // un nom fait de lettres seules (« A B C ») se retrouve au moins comme sigle dans le domaine.
  const nomEntier = (slug.length >= 5 && label.includes(slug)) || (brut.length >= 5 && label.includes(brut)) || (slug.length >= 3 && label === slug);
  s += Math.max(tokens.length ? Math.round((hits / tokens.length) * 50) : 0, nomEntier ? 50 : 0, !tokens.length && slug.length >= 3 && label.includes(slug) ? 35 : 0);
  // Le nom de domaine reprend le nom (durand-toiture-exemple.fr), son début (luri-na.fr pour « Lurina Conseil »), un de ses mots,
  // ou son sigle (beta-ingenierie-exemple.fr pour « Bureau d'Études et de Travaux Alpins »).
  const sigle = sansAccent(company.nom).split(/[^a-z0-9]+/).filter((t) => t && !PETITS_MOTS.has(t)).map((t) => (/^\d+$/.test(t) ? t : t[0])).join('');
  const domaine = !!label && (
    nomEntier
    || (slug.length >= 4 && label.startsWith(slug))
    || (label.length >= 4 && slug.startsWith(label))
    || tokens.some((t) => t.length >= 5 && label.includes(t))
    || (sigle.length >= 3 && (label.startsWith(sigle) || (label.length >= 4 && sigle.startsWith(label))))
  );
  if (domaine) s += 20;
  const ville = !!company.ville && texte.includes(sansAccent(company.ville));
  const cp = !!company.code_postal && texte.includes(company.code_postal);
  if (ville) s += 15;
  if (cp) s += 15;
  if (!siren && !domaine && (banal || (!ville && !cp))) s = Math.min(s, 40);
  return s;
}

// Combien de mots propres à l'entreprise dans son nom (« Durand Chauffage » : un ; « Agence du Fleuve » : un ; « Atelier Martin Leroy » : trois).
export const motsPropres = (nom) => new Set(sansAccent(nom).split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !MOTS_VIDES.has(t) && !MOTS_METIER.has(t))).size;

// Fiche dont le site, attribué automatiquement, ne correspond sans doute pas à l'entreprise (fiches d'avant la règle
// renforcée, ou page changée depuis). Un site saisi à la main ou confirmé sur la fiche (« C'est bien son site »)
// porte site_source « manuel », et un site déclaré par l'entreprise dans un annuaire public (retrouvé par son SIREN)
// « annuaire » : ils ne sont jamais douteux.
export const siteDouteux = (p) => !!(p?.site && p.audit && !p.audit.error && !['manuel', 'annuaire'].includes(p.site_source)
  && matchScore(p, p.audit) < SEUIL_SITE);
