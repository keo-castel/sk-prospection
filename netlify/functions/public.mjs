// Routes sans compte : documents à lire et signer, aperçus des prospects, retour de Karim, état du QG. N'importe qui
// peut les appeler : la limite par adresse IP est bien plus basse que celle de l'équipe.
import { traiter } from '../lib/passerelle.mjs';

export default (req, context) => traiter(req, context);

// 180 demandes en trois minutes : un client qui signe en fait moins de dix ; Karim lit les images d'un site une à une.
export const config = {
  path: '/api/public/*',
  rateLimit: { windowSize: 180, windowLimit: 180, aggregateBy: ['ip', 'domain'] },
};
