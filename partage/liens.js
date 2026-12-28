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

// ---------- Adresses citées dans un texte ----------
// Extensions courantes : au-delà, « M.Dupont » ou « S.A.S. » passeraient pour des sites.
const EXTENSIONS = 'com|fr|net|org|eu|io|info|biz|pro|immo|paris|alsace|bzh|corsica|shop|store|site|online|website|web|app|dev|ai|co|me|tv|cc|xyz|top|club|live|life|link|click|page|blog|news|tech|agency|media|digital|studio|group|company|services|solutions|win|vip|buzz|icu|cyou|rest|bar|fun|space|world|today|email|support|cloud|host|be|ch|lu|de|es|it|pt|nl|uk|ie|pl|cz|ro|bg|gr|at|se|no|fi|dk|us|ca|ru|cn|in|br|ma|tn|dz|sn|ci|re|gp|mq|gf|nc|pf|mu|to|ly|gl|gd|gg|is|st|sh|so|ws|la|tk|ml|ga|cf|gq|pw|su|ms|am|fm|im|id|vn|tr|ua|za|jp|kr|hk|sg|au|nz|mx|ar|cl';
const DOMAINE = new RegExp(`(?<![\\p{L}\\d.-])(?:[\\p{L}\\d](?:[\\p{L}\\d-]{0,61}[\\p{L}\\d])?\\.){1,8}(?:${EXTENSIONS})(?![\\p{L}\\d-])`, 'giu');
// « 7j/7.De plus », « vos client.es » : un point oublié ou une écriture inclusive, pas un site.
const PAS_UN_SITE = /^(?:\d+\.(?!com$|fr$|net$|org$)[a-z]+|(?:client|artisan|patient|habitant|commerçant|adhérent|étudiant|employé|salarié|intéressé|particulier|associé|gérant|dirigeant|voisin)\.es)$/iu;
// Tous les noms de domaine d'un texte (liens, adresses e-mail, « exemple.fr » tapé tel quel), sans doublon.
export function domainesCites(texte) {
  // Caractères invisibles ou pleine largeur : un lien déguisé reste un lien.
  const t = String(texte || '').normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '').slice(0, 20_000);
  const out = new Set();
  for (const m of t.matchAll(/\bhttps?:\/\/[^\s<>"'»)\]]+/gi)) { try { out.add(new URL(m[0]).hostname); } catch { out.add(m[0].slice(0, 80)); } }
  for (const m of t.matchAll(DOMAINE)) if (!PAS_UN_SITE.test(m[0])) out.add(m[0].toLowerCase());
  return [...new Set([...out].map((h) => h.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')))];
}
// Ceux qui n'appartiennent ni à l'un des domaines permis, ni à un de leurs sous-domaines.
export function domainesEtrangers(texte, permis) {
  const ok = permis.map((d) => String(d || '').toLowerCase().replace(/^www\./, '')).filter((d) => d.includes('.'));
  return domainesCites(texte).filter((h) => !ok.some((d) => h === d || h.endsWith(`.${d}`) || d.endsWith(`.${h}`)));
}
