// Qualité des adresses e-mail : à qui appartient l'adresse, et son domaine reçoit-il des e-mails ?
// Une adresse invalide revient en erreur et abîme la réputation de la boîte d'envoi ; une adresse de prestataire
// (créateur du site, hébergeur, plateforme) fait écrire à la mauvaise entreprise.
import { promises as dnsPromises } from 'node:dns';

export const FREE_MAIL = /@(gmail|googlemail|hotmail|outlook|live|msn|yahoo|orange|wanadoo|free|sfr|laposte|neuf|icloud|me|aol|bbox|numericable|proton|protonmail)\./i;

// Créateurs de sites, hébergeurs, plateformes et logiciels métier dont l'adresse apparaît souvent dans le pied de page
// ou les mentions légales du site d'un client. On ne leur écrit jamais.
const PRESTATAIRES = [
  'linkeo.com', 'la-boite-immo.com', 'solocal.com', 'pagesjaunes.fr', 'local.fr', 'simplebo.fr', 'orixa-media.com',
  'wix.com', 'wixsite.com', 'jimdo.com', 'squarespace.com', 'shopify.com', 'webflow.io', 'e-monsite.com', 'site123.com',
  'wordpress.com', 'godaddy.com', 'ovh.com', 'ovh.net', 'ovhcloud.com', 'o2switch.fr', 'ionos.fr', 'ionos.com', '1and1.fr',
  'gandi.net', 'hostinger.com', 'hostinger.fr', 'lws.fr', 'infomaniak.com', 'planethoster.com',
  'hubspot.com', 'brevo.com', 'sendinblue.com', 'mailchimp.com',
  'apimo.net', 'ubiflow.net', 'adaptimmo.com', 'netty.fr',
];

export const domaineEmail = (email) => (String(email || '').split('@')[1] || '').toLowerCase().trim() || null;
const sousDomaineDe = (host, d) => host === d || host.endsWith(`.${d}`);

export function estPrestataire(email) {
  const host = domaineEmail(email);
  return !!host && PRESTATAIRES.some((d) => sousDomaineDe(host, d));
}

// Même entreprise ? Même domaine, sous-domaine, ou même nom de marque (francedebosselage.fr / .com,
// fev-pointclim.fr / pointclim.fr, groupeericmey.com / eric-mey.com).
export function memeEntreprise(email, siteDomaine) {
  const host = domaineEmail(email);
  const d = String(siteDomaine || '').toLowerCase().replace(/^www\./, '');
  if (!host || !d) return false;
  if (sousDomaineDe(host, d) || sousDomaineDe(d, host)) return true;
  const marque = (x) => x.split('.').slice(0, -1).join('').replace(/[^a-z0-9]/g, '');
  const a = marque(host);
  const b = marque(d);
  return a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a));
}

// Le domaine reçoit-il des e-mails ? true : oui ; false : sûrement pas (domaine inexistant, ni MX ni adresse, ou
// « MX nul ») ; null : on ne sait pas (DNS en panne, délai dépassé) : on ne bloque alors rien.
const cache = new Map();
export async function domaineRecoitMails(domaine, dns = dnsPromises) {
  const d = String(domaine || '').toLowerCase().trim();
  if (!d) return false;
  if (cache.has(d)) return cache.get(d);
  const absent = (e) => ['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes(e?.code);
  let res;
  try {
    const mx = await dns.resolveMx(d);
    // MX nul (RFC 7505) : le domaine déclare ne recevoir aucun e-mail.
    res = mx.some((m) => m.exchange && m.exchange !== '.');
  } catch (e) {
    if (e?.code === 'ENOTFOUND' || e?.code === 'NXDOMAIN') res = false;
    else if (e?.code === 'ENODATA') {
      // Sans MX, les serveurs d'envoi se rabattent sur l'adresse du domaine lui-même.
      try { res = (await dns.resolve4(d)).length > 0; } catch (e4) {
        if (!absent(e4)) res = null;
        else { try { res = (await dns.resolve6(d)).length > 0; } catch (e6) { res = absent(e6) ? false : null; } }
      }
    } else res = null;
  }
  // « N'existe pas » seulement si le DNS répond bien pour un domaine connu : un DNS en panne qui dit « introuvable » pour
  // tout ne doit pas bloquer tous les envois.
  if (res === false && !(await dnsFonctionne(dns))) res = null;
  if (res !== null) cache.set(d, res);
  return res;
}

let dnsOk = { at: 0, ok: false, dns: null };
async function dnsFonctionne(dns) {
  if (dnsOk.dns === dns && Date.now() - dnsOk.at < 10 * 60_000) return dnsOk.ok;
  let ok;
  try { ok = (await dns.resolveMx('gmail.com')).length > 0; } catch { ok = false; }
  dnsOk = { at: Date.now(), ok, dns };
  return ok;
}

// Retire d'une liste classée les adresses dont le domaine ne reçoit sûrement pas d'e-mails (les 5 premières seulement).
export async function garderJoignables(emails, dns = dnsPromises) {
  const out = [];
  for (const e of emails.slice(0, 5)) if ((await domaineRecoitMails(domaineEmail(e), dns)) !== false) out.push(e);
  return [...out, ...emails.slice(5)];
}

export const viderCacheDns = () => { cache.clear(); dnsOk = { at: 0, ok: false, dns: null }; };
