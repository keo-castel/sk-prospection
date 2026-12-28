// Livre des recettes : ce que chaque micro-entreprise a réellement encaissé, dans l'ordre des dates, avec le mode de
// paiement et la référence de la facture. Sert aussi au tableau de bord, aux seuils et à la déclaration Urssaf.
// Contenu demandé : https://entreprendre.service-public.gouv.fr/vosdroits/F36018 (à garder 10 ans).
import { jourCourt } from './fiscal.js';

export const MODES_PAIEMENT = { virement: 'Virement', cheque: 'Chèque', especes: 'Espèces', carte: 'Carte', prelevement: 'Prélèvement', autre: 'Autre' };
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Une ligne par paiement reçu, et une ligne en moins par remboursement (avoir d'une facture déjà payée).
// Une facture payée puis annulée par un avoir reste dans le livre : l'argent est bien entré ce jour-là.
export function lignesRecettes(docs, { prestataire = null, du = '0000', au = '9999', clients = {} } = {}) {
  return docs
    .filter((d) => d.type === 'facture' && d.paye_le && d.montant && (d.statut === 'payee' || (d.statut === 'annulee' && d.numero)))
    .map((d) => ({
      id: d.id, prestataire: d.prestataire || 'principal', date: String(d.paye_le).slice(0, 10), reference: d.numero,
      client: d.client_fige?.nom || clients[d.client_id]?.nom || '',
      nature: `${d.kind === 'avoir' ? `Remboursement (annule ${d.annule?.numero || 'une facture'}) : ` : ''}${d.lignes?.[0]?.libelle || 'Prestation'}${(d.lignes || []).length > 1 ? ' et autres prestations' : ''}`,
      mode: d.mode_paiement || '', montant: round2(d.montant),
    }))
    .filter((l) => (!prestataire || l.prestataire === prestataire) && l.date >= du && l.date <= au)
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.reference).localeCompare(String(b.reference)));
}
export const totalRecettes = (lignes) => round2(lignes.reduce((t, l) => t + l.montant, 0));

// Fichier pour tableur français : point-virgule, virgule décimale, accents lus par Excel.
const nombre = (n) => round2(n).toFixed(2).replace('.', ',');
// Un texte qui commence par = + - @ serait lu comme une formule par le tableur.
const cellule = (v) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); const s = /^[=+\-@]/.test(t) ? `'${t}` : t; return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function csvRecettes(lignes) {
  const rang = (l) => [jourCourt(l.date), cellule(l.reference), cellule(l.client), cellule(l.nature), MODES_PAIEMENT[l.mode] || 'Non précisé', nombre(l.montant), l.mode === 'especes' ? nombre(l.montant) : ''].join(';');
  const especes = totalRecettes(lignes.filter((l) => l.mode === 'especes'));
  return `\uFEFF${['Date de paiement;Facture;Client;Prestation;Mode de paiement;Montant (€);Dont espèces (€)', ...lignes.map(rang), `;;;;Total;${nombre(totalRecettes(lignes))};${nombre(especes)}`].join('\n')}\n`;
}
