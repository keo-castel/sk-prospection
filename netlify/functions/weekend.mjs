// Le week-end, le QG ne prospecte pas : ni envoi, ni relève, ni chasse. Il tient seulement ses promesses : confirmer par
// écrit un rendez-vous pris le samedi, et faire partir une alerte restée en attente.
import { suivis } from '../../server/autopilot.js';

export default async () => { await suivis().catch((err) => console.error('week-end :', err.message)); };

export const config = { schedule: '*/15 7-19 * * 0,6' };
