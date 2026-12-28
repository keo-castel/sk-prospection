// Raccourcir les premiers e-mails qui attendent en file : écrits avant la consigne « 45 à 75 mots », ils se lisent mal sur
// un téléphone. Lancé d'un clic (page Résultats). Un texte que tu as retouché à la main n'est jamais réécrit, et l'ancien
// message reste si le nouveau n'est pas plus court ou ne passe pas les contrôles.
import * as db from './db.js';
import { writeMessage, aiReady } from './ai/tasks.js';
import { mentionSource, resigner } from './rules.js';
import { validate } from './pipeline.js';
import { motsDuCoeur } from './resultats.js';

export const LONG = 90;
const fail = (status, message) => Object.assign(new Error(message), { status });

const duQg = (p, sender) => !!p.message_ia && resigner(p.message, sender) === resigner(p.message_ia, sender);
export const tropLong = (p, sender) => p.statut === 'approuve' && p.canal === 'email' && !p.date_envoi && !!p.message && !p.raccourci_le && duQg(p, sender) && motsDuCoeur(p.message) > LONG;
// L'ordre d'envoi d'abord : les prochains à partir sont raccourcis en premier.
export async function aRaccourcir() {
  const { sender } = await db.settings();
  return (await db.listProspects({ statut: 'approuve', order: 'score', limit: 1000 })).filter((p) => tropLong(p, sender));
}

export async function lancer() {
  if (!aiReady()) throw fail(400, "L'IA n'est pas branchée : sans elle, les messages ne peuvent pas être réécrits");
  const n = (await aRaccourcir()).length;
  if (!n) throw fail(409, 'Aucun message à raccourcir en file');
  if (!(await db.jobsPending('raccourcir'))) await db.addJobs([{ type: 'raccourcir', payload: {}, priority: 2 }]);
  await db.activity('redacteur', `Je raccourcis ${n} message${n > 1 ? 's' : ''} en file…`);
  return { ok: true, n };
}

// Renvoie { courts, gardes, reste } ; s'arrête avant `deadline` et laisse la suite au passage suivant.
export async function executer({ deadline = Date.now() + 8 * 60_000, ecrire = writeMessage } = {}) {
  const { sender } = await db.settings();
  let courts = 0; let gardes = 0; let panne = null;
  const liste = await aRaccourcir();
  for (const { id } of liste) {
    if (Date.now() > deadline) break;
    const p = await db.getProspect(id);
    if (!p || !tropLong(p, sender)) continue;
    const m = await ecrire(p);
    // Budget du mois atteint ou IA en panne : on s'arrête là, rien n'est remplacé par un modèle type.
    if (!m.ia) { panne = m.ia_erreur || 'IA indisponible'; break; }
    const corps = mentionSource(m.corps, p);
    // Seules les dérogations qui portent sur l'adresse valent encore : celles de style portaient sur l'ancien texte.
    const derogations = (p.derogations || []).filter((d) => d === 'domaine_email');
    const cible = { objet: m.objet, message: corps, message_ia: corps, sms: m.sms, accroche_detail: m.accroche_detail, ia: true, ia_erreur: null, derogations };
    const validation = await validate({ ...p, ...cible });
    const mieux = validation.ok && motsDuCoeur(corps) < motsDuCoeur(p.message) && motsDuCoeur(corps) <= LONG;
    // Relu juste avant d'écrire : parti, retiré de la file ou retouché entre-temps, on n'y touche plus.
    const frais = await db.getProspect(id);
    if (!frais || frais.message !== p.message || !tropLong(frais, sender)) continue;
    if (mieux) {
      await db.updateProspect(id, { ...cible, validation, raccourci_le: new Date().toISOString(), message_long: { objet: p.objet, message: p.message } }, `Message raccourci : ${motsDuCoeur(p.message)} mots, puis ${motsDuCoeur(corps)}`);
      courts++;
    } else {
      await db.updateProspect(id, { raccourci_le: new Date().toISOString() });
      gardes++;
    }
  }
  const reste = panne ? 0 : (await aRaccourcir()).length;
  await db.log(`Messages en file : ${courts} raccourci${courts > 1 ? 's' : ''}${gardes ? `, ${gardes} gardé${gardes > 1 ? 's' : ''} tel${gardes > 1 ? 's' : ''} quel${gardes > 1 ? 's' : ''}` : ''}${panne ? ` ; arrêt : ${panne}` : ''}`, panne ? 'error' : undefined);
  if (reste) await db.addJobs([{ type: 'raccourcir', payload: {}, priority: 2 }]);
  return { courts, gardes, reste, panne };
}
