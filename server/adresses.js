// Qualité des adresses e-mail : à qui appartient l'adresse, et son domaine reçoit-il des e-mails ?
// Une adresse invalide revient en erreur et abîme la réputation de la boîte d'envoi ; une adresse de prestataire
// (créateur du site, hébergeur, plateforme) fait écrire à la mauvaise entreprise.
import { promises as dnsPromises } from 'node:dns';

// Messageries grand public : le domaine ne dit rien de l'entreprise.
export const FREE_MAIL = /@(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|orange|wanadoo|free|sfr|laposte|neuf|cegetel|club-internet|icloud|me|mac|aol|bbox|numericable|noos|libertysurf|aliceadsl|gmx|proton|protonmail|mailo)\.[a-z.]{2,6}$/i;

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

// Une adresse e-mail complète : quelque chose, @, un domaine et sa fin (.fr, .com…). « contact@entreprise » ou
// « contact entreprise.fr » ne partiraient jamais : on le dit à la saisie plutôt qu'au retour en erreur.
export const adresseValide = (e) => /^[^\s@,;:<>()"']+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[a-z]{2,}$/iu.test(String(e || '')) && !/\.\.|\.@|^\./.test(e);
// Les adresses d'une ligne « Paul <paul@exemple.fr>, autre@exemple.fr », sans leur décor.
export const adressesNues = (ligne) => (String(ligne || '').match(/[^\s<>,;:()"']+@[^\s<>,;:()"']+/g) || []).map((x) => x.toLowerCase().replace(/^mailto:/, ''));
// Boîte de l'entreprise (contact@…) ou adresse d'une personne ?
export const adresseGenerique = (e) => /^(contact|info|infos|accueil|bonjour|hello|commercial|secretariat|administration|administratif|admin|agence|direction|devis|sav|service|gestion|compta|mairie|office|bureau)\b/i.test(String(e || ''));
// Pages hébergées chez quelqu'un d'autre : deux entreprises avec une page Facebook n'ont pas « le même site ».
export const domainePartage = (host) => /^(?:[\w-]+\.)?(?:facebook|fb|instagram|linkedin|tiktok|youtube|youtu|twitter|x|pinterest|google|goo|g|linktr|wa|whatsapp|pagesjaunes|solocal|leboncoin|societe|pappers|houzz|travaux|habitatpresto|planity|treatwell|doctolib|tripadvisor|thefork|lafourchette)\.[a-z]{2,4}$/i.test(String(host || ''));

export const domaineEmail = (email) => (String(email || '').split('@')[1] || '').toLowerCase().trim() || null;
const sousDomaineDe = (host, d) => host === d || host.endsWith(`.${d}`);

export function estPrestataire(email) {
  const host = domaineEmail(email);
  return !!host && PRESTATAIRES.some((d) => sousDomaineDe(host, d));
}

// Adresses qui ne sont pas celles d'une entreprise prospectée, même si elles figurent sur son site :
//  - « exemple » : texte d'exemple d'un formulaire ou d'un modèle de site (contact@ex.com, info@website.com) ;
//  - « mediateur » : médiateur de la consommation, que les mentions légales doivent citer (agences immobilières) ;
//  - « service » : boîte d'un service qui ne répond pas aux propositions (protection des données, référencement) ;
//  - « faute » : faute de frappe probable sur une adresse courante (contac@, contcat@).
// Retourne la raison, ou null si l'adresse peut être celle de l'entreprise.
const DOMAINES_EXEMPLE = new Set([
  'ex.com', 'ex.fr', 'example.com', 'example.fr', 'example.org', 'example.net', 'exemple.com', 'exemple.fr',
  'domain.com', 'domain.fr', 'domaine.com', 'domaine.fr', 'mondomaine.fr', 'mondomaine.com', 'votredomaine.fr',
  'votredomaine.com', 'nomdedomaine.fr', 'nomdedomaine.com', 'yourdomain.com', 'website.com', 'site.com', 'site.fr',
  'monsite.fr', 'monsite.com', 'votresite.fr', 'votresite.com', 'votre-site.fr', 'votre-site.com', 'yoursite.com',
  'mysite.com', 'test.com', 'test.fr', 'email.com', 'email.fr', 'e-mail.com', 'mail.example', 'societe.fr',
  'entreprise.fr', 'entreprise.com', 'company.com', 'acme.com', 'xxx.fr', 'xxx.com', 'localhost',
]);
const LOCAUX_EXEMPLE = /^(nom|prenom|prenom\.nom|nom\.prenom|votre|votrenom|vous|your|yourname|name|user|test|email|e-mail|adresse|exemple|example|xxx|john\.doe|jean\.dupont)@/;
const MEDIATEURS = /(^|[.-])(medimmoconso|medimoconso|anmconso|mcpmediation|medicys|cm2c|cnpm|mediateur[a-z-]*|mediation[a-z-]*|[a-z-]*mediation)\./;
const SERVICES = /^(dpo|dpd|rgpd|gdpr|privacy|cnil|seo|sea|referencement|webmaster|hostmaster|postmaster|abuse|noreply|no-reply)@/;
const COURANTES = ['contact', 'accueil', 'info', 'bonjour', 'commercial', 'secretariat', 'agence', 'direction'];
const VARIANTES = new Set(['infos', 'contacts', 'agences']);

function unPres(a, b) {
  // Distance d'édition égale à 1 (une lettre en trop, en moins, changée, ou deux lettres voisines échangées).
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diff = [...a].map((c, i) => (c !== b[i] ? i : -1)).filter((i) => i >= 0);
    return diff.length === 1 || (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]);
  }
  const [court, long] = a.length < b.length ? [a, b] : [b, a];
  for (let i = 0; i < long.length; i++) if (long.slice(0, i) + long.slice(i + 1) === court) return true;
  return false;
}

export function adresseHorsEntreprise(email) {
  const e = String(email || '').toLowerCase().trim();
  const host = domaineEmail(e);
  if (!host) return null;
  const local = e.split('@')[0];
  if (DOMAINES_EXEMPLE.has(host) || LOCAUX_EXEMPLE.test(e)) return 'exemple';
  if (MEDIATEURS.test(`.${host}`)) return 'mediateur';
  if (SERVICES.test(e)) return 'service';
  if (local.length >= 4 && !VARIANTES.has(local) && COURANTES.some((c) => unPres(local, c))) return 'faute';
  return null;
}

export const RAISONS_HORS_ENTREPRISE = {
  exemple: "adresse d'exemple recopiée d'un formulaire ou d'un modèle de site, pas une vraie boîte",
  mediateur: "adresse d'un médiateur de la consommation cité dans les mentions légales, pas de l'entreprise",
  service: "boîte d'un service (données personnelles, référencement, technique) qui ne répond pas aux propositions",
  faute: 'faute de frappe probable dans l\'adresse',
};

// Boîte gratuite (gmail, orange…) trouvée sur un site : est-elle au nom de l'entreprise ou de son dirigeant ? N'importe
// quel site peut afficher l'adresse d'un tiers ; sans ce lien, le message n'est pas approuvé tout seul.
const NOM_VIDE = new Set(['sarl', 'sasu', 'eurl', 'selarl', 'societe', 'entreprise', 'etablissement', 'etablissements', 'groupe', 'france', 'monsieur', 'madame', 'contact', 'chez', 'pour', 'dans', 'avec']);
export function adresseRessemble(email, { nom = '', raison_sociale: raison = '', dirigeant = null, site = '', audit = null } = {}) {
  const simple = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const lettres = (t) => simple(t).replace(/[^a-z]/g, '');
  const brut = simple(String(email || '').split('@')[0]);
  const local = lettres(brut);
  if (local.length < 3) return false;
  const hote = audit?.domain || (() => { try { return new URL(site).hostname; } catch { return ''; } })();
  const marque = String(hote).replace(/^www\./, '').split('.').slice(0, -1).join('-');
  const mots = [nom, raison, marque, dirigeant?.prenom].flatMap((t) => simple(t).split(/[^a-z]+/)).filter((m) => m.length >= 4 && !NOM_VIDE.has(m));
  const famille = simple(dirigeant?.nom).split(/[^a-z]+/).filter((m) => m.length >= 3);
  if ([...mots, ...famille].some((m) => local.includes(m))) return true;
  // Nom écrit d'un bloc (« A.B.C. Elec » et abcelec@…), ou sigle (« Durand Rénovation Toiture » et drt76@…).
  if (local.length >= 4 && [nom, raison, marque].map(lettres).some((x) => x.length >= 4 && (x.includes(local) || local.includes(x)))) return true;
  const sigles = [nom, raison].map((t) => simple(t).split(/[^a-z]+/).filter((m) => m && !NOM_VIDE.has(m)).map((m) => m[0]).join('')).filter((x) => x.length >= 3);
  return brut.split(/[^a-z]+/).some((m) => sigles.includes(m));
}

// Même entreprise ? Même domaine, sous-domaine, ou même nom de marque (toutdebosselage.fr / .com,
// lmv-froidzen.fr / froidzen.fr, groupelucorvan.com / luc-orvan.com).
export function memeEntreprise(email, siteDomaine) {
  const host = domaineEmail(email);
  const d = String(siteDomaine || '').toLowerCase().replace(/^www\./, '');
  if (!host || !d) return false;
  if (sousDomaineDe(host, d) || sousDomaineDe(d, host)) return true;
  const marque = (x) => x.split('.').slice(0, -1).join('').replace(/[^a-z0-9]/g, '');
  const a = marque(host);
  const b = marque(d);
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return true;
  // Un mot distinctif en commun (valbrune-btp.fr / valbrune-etancheite.fr, kinagest-immobilier.com /
  // kinagest-developpement.com, renovim21france.fr / renovim21-pontoise.com) : même entreprise ou même réseau. Les mots du métier ne comptent pas.
  const mots = (x) => x.split('.').slice(0, -1).join('-').split(/[^a-z]+/).filter((m) => m.length >= 5 && !MOTS_COMMUNS.has(m));
  const ma = mots(host);
  const mb = mots(d);
  return ma.some((m) => b.includes(m)) || mb.some((m) => a.includes(m));
}

// Mots trop courants dans les noms de domaine pour désigner une entreprise précise.
const MOTS_COMMUNS = new Set(['groupe', 'group', 'cabinet', 'agence', 'agences', 'immobilier', 'immobiliere', 'maison', 'maisons',
  'energie', 'energies', 'france', 'paris', 'services', 'service', 'conseil', 'conseils', 'expert', 'experts', 'expertise',
  'bureau', 'solutions', 'habitat', 'renovation', 'batiment', 'travaux', 'electricite', 'plomberie', 'chauffage', 'contact',
  'infos', 'global', 'international', 'monsitemedia', 'wixsite', 'odoo', 'construction', 'constructions', 'etancheite',
  'menuiserie', 'peinture', 'nettoyage', 'transport', 'transports', 'logistique', 'logistics', 'immo', 'patrimoine',
  'courtage', 'assurance', 'assurances', 'comptable', 'comptables', 'expertcomptable', 'avocats', 'notaires', 'garage',
  'automobile', 'auto', 'energy', 'home', 'house', 'homes', 'design', 'digital', 'media', 'communication', 'consulting',
  'protection', 'securite', 'secure', 'climatisation', 'clim', 'solaire', 'nord', 'ouest', 'sud-est']);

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
