// Adresses affichées en lien, au serveur comme à l'écran (module sans dépendance). Beaucoup viennent de sites inconnus
// ou d'une recherche : « javascript:… » ou un faux LinkedIn ne deviennent jamais un lien cliquable.

// Adresse web ordinaire (http ou https), complétée si le début manque ; sinon null.
export function adresseWeb(u) {
  let t = typeof u === 'string' ? u.trim() : '';
  if (!t || t.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t)) t = `https://${t.replace(/^\/\//, '')}`;
  try {
    const x = new URL(t);
    return /^https?:$/.test(x.protocol) && x.hostname.includes('.') && !x.username && !x.password ? x.toString() : null;
  } catch {
    return null;
  }
}

// Vraie page LinkedIn : le site lui-même (ou fr.linkedin.com…), un profil (/in/) ou une entreprise (/company/).
// Renvoyée en https et sans ses paramètres de suivi ; tout le reste (linkedin.com.piege.fr, ?x=linkedin.com/in/…) : null.
export function lienLinkedin(u) {
  const a = adresseWeb(u);
  if (!a) return null;
  const x = new URL(a);
  if (x.port || !/^(?:[a-z0-9-]+\.)?linkedin\.com$/.test(x.hostname) || !/^\/(?:in|company)\/[^/]+/i.test(x.pathname)) return null;
  return `https://${x.hostname}${x.pathname}`;
}
export const profilLinkedin = (u) => { const l = lienLinkedin(u); return l && /^https:\/\/[^/]+\/in\//i.test(l) ? l : null; };
