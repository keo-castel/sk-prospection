// Relances d'une facture en retard, de la plus douce à la plus ferme : rappel, relance, mise en demeure (avec les
// pénalités et les 40 € calculés). Le premier rappel peut partir seul ; les suivants sont toujours relus et décidés par vous.
import { jourCourt, jourParis, penalitesRetard, joursEntre } from './fiscal.js';

const euro = (n) => `${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
export const NIVEAUX = { 1: 'rappel', 2: 'relance ferme', 3: 'mise en demeure' };
// Prochaine étape selon les messages déjà partis ; null après la mise en demeure : la suite se passe hors du QG.
export const niveauSuivant = (f) => { const n = (f.rappels || []).length + 1; return n <= 3 ? n : null; };

export function texteRelance({ facture: f, niveau, lien, banque, signature, particulier = false, date = jourParis() }) {
  const p = penalitesRetard({ montant: f.montant, echeance: f.echeance, date });
  const jours = `${p.jours} jour${p.jours > 1 ? 's' : ''}`;
  const virement = banque?.iban ? `Règlement par virement : IBAN ${banque.iban}${banque.bic ? `, BIC ${banque.bic}` : ''}${banque.titulaire ? ` (titulaire ${banque.titulaire})` : ''}` : '';
  const fin = `${lien ? `La facture : ${lien}\n` : ''}${virement ? `${virement}\n` : ''}`;
  const rappels = (f.rappels || []).map((r) => jourCourt(jourParis(r)));
  if (niveau === 1) {
    return {
      objet: `Rappel : facture ${f.numero}`,
      texte: `Bonjour,\n\nSauf erreur de notre part, la facture ${f.numero} de ${euro(f.montant)}, arrivée à échéance le ${jourCourt(f.echeance)}, n'a pas encore été réglée.\n\n${lien ? `Vous pouvez la consulter ici : ${lien}\n` : ''}${virement ? `${virement}\n` : ''}\nSi le paiement est en cours, merci de ne pas tenir compte de ce message.\n\nBien cordialement,\n${signature}`,
      penalites: p,
    };
  }
  if (niveau === 2) {
    return {
      objet: `Deuxième rappel : facture ${f.numero} à régler`,
      texte: `Bonjour,\n\nMalgré notre rappel${rappels.length ? ` du ${rappels.at(-1)}` : ''}, la facture ${f.numero} de ${euro(f.montant)}, à régler avant le ${jourCourt(f.echeance)}, reste impayée à ce jour, soit ${jours} de retard.\n\nMerci de faire le virement sous 8 jours, ou de nous dire dès maintenant s'il y a une difficulté : nous trouverons une solution ensemble.\n\n${fin}\nSans règlement de votre part, nous serons amenés à vous adresser une mise en demeure${particulier ? '' : ', avec les pénalités de retard et l\'indemnité de 40 € prévues par la loi'}.\n\nCordialement,\n${signature}`,
      penalites: p,
    };
  }
  const somme = particulier
    ? `la somme de ${euro(f.montant)}, montant de la facture ${f.numero}.`
    : `la somme de ${euro(p.total)} :\n- facture ${f.numero} : ${euro(f.montant)}\n- pénalités de retard : ${euro(p.penalites)} (${String(p.taux).replace('.', ',')} % par an, ${jours} de retard, arrêtées au ${jourCourt(date)})\n- indemnité forfaitaire pour frais de recouvrement : ${euro(p.forfait)}\n\nCes sommes sont prévues par les articles L441-10 et D441-5 du code de commerce. Les pénalités continuent de courir jusqu'au paiement complet.`;
  return {
    objet: `Mise en demeure de payer : facture ${f.numero}`,
    texte: `Madame, Monsieur,\n\nMalgré ${rappels.length > 1 ? `nos rappels du ${rappels.slice(0, -1).join(', du ')} et du ${rappels.at(-1)}` : 'notre rappel'}, la facture ${f.numero} de ${euro(f.montant)}, à régler avant le ${jourCourt(f.echeance)}, n'est toujours pas payée.\n\nNous vous mettons en demeure de régler, sous 8 jours, ${somme}\n\nSans règlement dans ce délai, nous engagerons une procédure de recouvrement devant le tribunal compétent.\n\n${fin}\n${signature}`,
    penalites: p,
  };
}
export const joursDeRetard = (f, date = jourParis()) => Math.max(0, joursEntre(f.echeance, date));
