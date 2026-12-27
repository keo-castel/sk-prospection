// Serveur local : il n'a pas de connexion, il ne répond donc qu'à cet ordinateur. Écoute limitée à 127.0.0.1, et une
// page web ouverte dans le même navigateur ne peut ni l'appeler (Origin) ni se faire passer pour lui (Host).
export const ECOUTE = '127.0.0.1';
const LOCAUX = new Set(['localhost', '127.0.0.1', '[::1]']);
const nom = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

export function demandeEtrangere({ host = '', origin = null, site = null } = {}) {
  if (!LOCAUX.has(nom(`http://${host}`))) return true;
  if (origin && !LOCAUX.has(nom(origin))) return true;
  return site === 'cross-site';
}

export const seulementCetOrdinateur = (req, res, next) => (demandeEtrangere({ host: req.headers.host, origin: req.headers.origin, site: req.headers['sec-fetch-site'] })
  ? res.status(403).json({ error: 'Le QG local ne répond qu\'à cet ordinateur' })
  : next());
