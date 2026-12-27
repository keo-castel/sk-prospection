// Règles fiscales et légales qui changent avec le temps, réunies ici et nulle part ailleurs : mention de TVA,
// seuils de la micro-entreprise, échéances Urssaf, pénalités de retard. À relire au moins une fois par an.
// Tout est calculé à partir de dates AAAA-MM-JJ (jour de Paris) : aucun accès au réseau ni à la base.
import { localParts } from './calendrier.js';

const DAY = 86400_000;
const midi = (ymd) => new Date(`${ymd}T12:00:00Z`);
export const jourParis = (d = new Date()) => localParts(d instanceof Date ? d : new Date(d)).ymd;
export const plusJours = (ymd, n) => new Date(midi(ymd).getTime() + n * DAY).toISOString().slice(0, 10);
export const joursEntre = (de, a) => Math.round((midi(a) - midi(de)) / DAY);
export const finDeMois = (mois) => { const [y, m] = mois.split('-').map(Number); return new Date(Date.UTC(y, m, 0, 12)).toISOString().slice(0, 10); };
export const moisSuivant = (mois, n = 1) => { const [y, m] = mois.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1, 12)).toISOString().slice(0, 7); };
export const dateValide = (ymd) => /^\d{4}-\d{2}-\d{2}$/.test(ymd || '') && !Number.isNaN(midi(ymd).getTime()) && midi(ymd).toISOString().slice(0, 10) === ymd;
export const jourCourt = (ymd) => { const [y, m, j] = String(ymd || '').slice(0, 10).split('-'); return j ? `${j}/${m}/${y}` : ''; };
export const nomMois = (mois) => midi(`${mois}-01`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// ---------- Mention de TVA ----------
// La TVA passe du code général des impôts au code des impositions sur les biens et services (CIBS) le 1er janvier 2027 ;
// l'ancienne référence reste admise jusqu'au 30 juin 2028. La mention suit la DATE DU DOCUMENT, jamais la date du jour :
// un devis, un contrat ou une facture déjà faits gardent la leur. Seul endroit où elle est écrite (l'écran la reçoit d'ici).
// Sources : https://bofip.impots.gouv.fr/bofip/15140-PGP.html/ACTU-2026-00126 (7 octobre 2026)
//           https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000054524584 (art. L. 233-3 du CIBS)
export const TVA_CIBS_DES = '2027-01-01';
export function mentionTva(date, tva = 'franchise') {
  if (tva !== 'franchise') return 'Montants hors taxes';
  return (date || jourParis()) >= TVA_CIBS_DES
    ? 'TVA non applicable, article L. 233-3 du code des impositions sur les biens et services'
    : 'TVA non applicable, article 293 B du CGI';
}

// Nature de l'opération, SIREN du client : mentions demandées aux micro-entreprises à partir du 1er septembre 2027
// (https://entreprendre.service-public.gouv.fr/vosdroits/F31808). On les met dès maintenant ; le SIREN ne bloque
// l'émission qu'à partir de cette date.
export const NATURE_OPERATION = 'prestation de services';
export const SIREN_CLIENT_DES = '2027-09-01';

// ---------- Seuils de la micro-entreprise (prestations de services), par personne et par année civile ----------
// Franchise de TVA : https://entreprendre.service-public.gouv.fr/vosdroits/F21746
// Plafond de la micro-entreprise : https://entreprendre.service-public.gouv.fr/vosdroits/F23267
export const SEUILS = {
  2026: { tva: 37500, tvaMajore: 41250, micro: 83600 },
  // 2027 : annoncés sans changement, mais vus seulement sur des sites privés. À confirmer sur les deux pages ci-dessus.
  2027: { tva: 37500, tvaMajore: 41250, micro: 83600, aConfirmer: true },
};
export function seuilsDe(annee) {
  const connues = Object.keys(SEUILS).map(Number).sort((a, b) => a - b);
  const proche = connues.filter((a) => a <= annee).at(-1) ?? connues[0];
  return { annee: +annee, ...SEUILS[proche], aConfirmer: !!SEUILS[proche].aConfirmer || proche !== +annee };
}

// Où en est une personne : pour chaque seuil, le montant à ne pas dépasser et le niveau (proche dès 80 %, dépassé à 100 %).
// Année de démarrage : le seuil de base de TVA et le plafond micro sont ramenés aux jours d'activité ; le seuil majoré
// de TVA, qui fait perdre la franchise tout de suite, ne l'est pas.
export function etatSeuils({ annee, encaisse = 0, debut = '' }) {
  const s = seuilsDe(annee);
  const premier = `${annee}-01-01`; const dernier = `${annee}-12-31`;
  const total = joursEntre(premier, dernier) + 1;
  const actif = dateValide(debut) && debut > premier && debut <= dernier ? joursEntre(debut, dernier) + 1 : total;
  const prorata = (n) => Math.round((n * actif) / total);
  const ligne = (cle, label, seuil, annuel, consequence) => {
    const part = seuil > 0 ? encaisse / seuil : 0;
    return { cle, label, seuil, annuel, ramene: seuil !== annuel, encaisse, pct: Math.floor(part * 100), niveau: part >= 1 ? 'depasse' : part >= 0.8 ? 'proche' : 'ok', consequence, aConfirmer: s.aConfirmer };
  };
  return [
    ligne('tva', 'Franchise de TVA', prorata(s.tva), s.tva, 'au-dessus, la TVA est à facturer à partir du 1er janvier suivant'),
    ligne('tva_majore', 'Franchise de TVA, seuil majoré', s.tvaMajore, s.tvaMajore, 'au-dessus, la TVA est à facturer tout de suite, dès le jour du dépassement'),
    ligne('micro', 'Plafond de la micro-entreprise', prorata(s.micro), s.micro, 'au-dessus deux années de suite, on sort du régime de la micro-entreprise'),
  ];
}

// ---------- Urssaf ----------
// On déclare ce qui a été encaissé, même zéro : avant la fin du mois suivant (au mois), ou avant les 30 avril,
// 31 juillet, 31 octobre et 31 janvier (au trimestre). https://entreprendre.service-public.gouv.fr/vosdroits/F23257
export const PERIODICITES = ['', 'mensuel', 'trimestriel'];
// Dernière période terminée au jour donné, avec sa date limite.
export function periodeUrssaf(periodicite, jour = jourParis()) {
  if (!['mensuel', 'trimestriel'].includes(periodicite)) return null;
  const pas = periodicite === 'mensuel' ? 1 : 3;
  const [y, m] = jour.split('-').map(Number);
  const debutEnCours = `${y}-${String(Math.floor((m - 1) / pas) * pas + 1).padStart(2, '0')}`;
  const premier = moisSuivant(debutEnCours, -pas);
  const dernier = moisSuivant(premier, pas - 1);
  const trimestre = Math.floor((+premier.slice(5) - 1) / 3) + 1;
  return {
    cle: premier, du: `${premier}-01`, au: finDeMois(dernier), limite: finDeMois(moisSuivant(dernier)),
    libelle: pas === 1 ? nomMois(premier) : `${trimestre === 1 ? '1er' : `${trimestre}e`} trimestre ${premier.slice(0, 4)}`,
  };
}

// ---------- Retard de paiement (entre professionnels) ----------
// Trois fois le taux d'intérêt légal : 8,25 % par an, et 40 € par facture (art. L441-10 et D441-5 du code de commerce).
// Le taux légal change le 1er janvier et le 1er juillet : https://entreprendre.service-public.gouv.fr/vosdroits/F23211
export const PENALITES = { taux: 8.25, forfait: 40, valableJusquau: '2026-12-31' };
export function penalitesRetard({ montant, echeance, date = jourParis() }) {
  const jours = Math.max(0, joursEntre(echeance, date));
  const penalites = Math.round(((montant * PENALITES.taux) / 100) * (jours / 365) * 100) / 100;
  return { jours, taux: PENALITES.taux, penalites, forfait: PENALITES.forfait, total: Math.round((montant + penalites + PENALITES.forfait) * 100) / 100, aConfirmer: date > PENALITES.valableJusquau };
}

// ---------- Droit de rétractation (contrat signé après un rendez-vous sur place, client de 5 salariés ou moins) ----------
// Art. L221-3, L221-10 et L221-18 du code de la consommation. Textes à faire relire par un juriste avant de s'y fier.
export const RETRACTATION = { jours: 14, sansPaiement: 7 };
// Premier jour où un paiement peut être demandé, et dernier jour pour se rétracter (le jour de signature ne compte pas).
export const paiementPossibleLe = (signeLe) => plusJours(jourParis(signeLe), RETRACTATION.sansPaiement + 1);
export const retractationJusquau = (signeLe) => plusJours(jourParis(signeLe), RETRACTATION.jours);
export const CASE_DEMARRAGE = "Je demande expressément que les prestations commencent avant la fin du délai de rétractation et je reconnais perdre ce droit une fois la prestation entièrement exécutée.";
