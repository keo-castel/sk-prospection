// Lecture et audit d'un site web : ce qui se voit depuis l'extérieur (mobile, HTTPS, âge, formulaires,
// outils déjà en place) et les coordonnées publiées (e-mails, téléphones, SIREN).
import { FREE_MAIL, estPrestataire, adresseHorsEntreprise, adresseRessemble } from './adresses.js';
import { lire } from './reseau.js';
import { lireHtml, parcourir, borne, preparerLecture } from './html.js';
import { lienLinkedin } from '../partage/liens.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export function normalizeUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  try {
    const url = new URL(u);
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

export const domainOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; }
};

// Récupère une page ; en cas d'échec en HTTPS, réessaie en HTTP (un site sans certificat est justement un signal).
export async function fetchPage(url, { timeout = 12000 } = {}) {
  const started = Date.now();
  const tryOnce = async (u) => {
    const r = await lire(u, {
      timeout,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'fr-FR,fr;q=0.9' },
      entetes: (type) => { if (!/html|xml|text/i.test(type)) throw new Error(`Pas une page web (${type || 'type inconnu'})`); },
    });
    return { status: r.status, finalUrl: r.url, html: r.octets.toString('utf8'), bytes: r.octets.length };
  };
  try {
    return { ...(await tryOnce(url)), loadMs: Date.now() - started };
  } catch (err) {
    // Une adresse refusée le reste, en HTTP comme en HTTPS.
    if (url.startsWith('https://') && !err.interdit) {
      const page = await tryOnce(url.replace(/^https:/, 'http:'));
      return { ...page, loadMs: Date.now() - started, httpsFailed: true };
    }
    throw err;
  }
}

// ---------- Coordonnées ----------

const EMAIL_RE = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9.-]+\.[a-z]{2,}/gi;
const EMAIL_SEULE = /^[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9.-]+\.[a-z]{2,}$/i;
const BAD_EMAIL = /\.(png|jpe?g|gif|webp|svg|css|js)$|@(\d+x|sentry|wixpress|example|exemple|domain|domaine|email|votre-?site|monsite)\.|^(nom|prenom|votre|your|name|user|test)@|u003e/i;
const PHONE_RE = /(?:(?:\+|00)33[\s.-]?(?:\(0\)[\s.-]?)?|\b0)[1-9](?:[\s.-]?\d{2}){4}\b/g;

export function normalizePhone(raw) {
  const digits = raw.replace(/\(0\)/g, '').replace(/[^\d+]/g, '').replace(/^(?:\+|00)33/, '0');
  const d = digits.startsWith('0') ? digits : `0${digits}`;
  return d.length === 10 ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : null;
}

export function extractContacts(html, text, $ = lireHtml(html)) {
  const deobf = (text || '').replace(/\s*[[(]\s*(?:at|arobase)\s*[\])]\s*/gi, '@').replace(/\s*[[(]\s*(?:dot|point)\s*[\])]\s*/gi, '.');
  const emails = new Set();
  // Un lien « mailto: » peut être vide, mal écrit (« mailto:contact ») ou lister plusieurs adresses : on ne garde que de
  // vraies adresses (une fausse faisait échouer toute l'analyse de l'entreprise).
  $('a[href^="mailto:"]').each((_, a) => {
    let brut = ($(a).attr('href') || '').slice(7).split('?')[0];
    try { brut = decodeURIComponent(brut); } catch { /* « % » isolé : on garde le texte tel quel */ }
    for (const e of brut.toLowerCase().split(/[,;\s]+/)) if (EMAIL_SEULE.test(e)) emails.add(e);
  });
  for (const m of deobf.matchAll(EMAIL_RE)) emails.add(m[0].toLowerCase());
  const phones = new Set();
  $('a[href^="tel:"]').each((_, a) => {
    const p = normalizePhone(($(a).attr('href') || '').slice(4));
    if (p) phones.add(p);
  });
  for (const m of (text || '').matchAll(PHONE_RE)) {
    const p = normalizePhone(m[0]);
    if (p) phones.add(p);
  }
  const sirens = new Set();
  for (const m of (text || '').matchAll(/(?:siren|siret|rcs)[^\d]{0,40}((?:\d[\s.]?){9,14})/gi)) {
    const d = m[1].replace(/\D/g, '');
    if (d.length >= 9) sirens.add(d.slice(0, 9));
  }
  return {
    emails: [...emails].filter((e) => !BAD_EMAIL.test(e) && e.length < 80),
    phones: [...phones].filter((p) => !/^08 9/.test(p)),
    sirens: [...sirens],
  };
}

const GENERIC_LOCAL = /^(contact|info|infos|accueil|bonjour|hello|agence|commercial|devis|secretariat|administratif|direction|bureau)@/i;
const NO_PROSPECT = /^(no-?reply|ne-?pas-?repondre|rgpd|dpo|privacy|webmaster|support|recrutement|rh|jobs|compta|comptabilite|facturation)@/i;

// Classe les e-mails : adresse du domaine de l'entreprise d'abord, adresse « contact@ » ensuite, messageries grand public en dernier.
// Les adresses de prestataires (créateur du site, hébergeur…) sont écartées.
export function rankEmails(emails, domain, dirigeant, entreprise = {}) {
  const nomDir = dirigeant?.nom ? dirigeant.nom.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '') : null;
  const score = (e) => {
    if (NO_PROSPECT.test(e) || estPrestataire(e) || adresseHorsEntreprise(e)) return -10;
    let s = 0;
    const host = e.split('@')[1] || '';
    if (domain && (host === domain || host.endsWith(`.${domain}`))) s += 10;
    else if (FREE_MAIL.test(e)) s += adresseRessemble(e, { ...entreprise, dirigeant, audit: { domain } }) ? 5 : 3;
    if (nomDir && e.split('@')[0].includes(nomDir)) s += 4;
    // Adresse au nom de l'entreprise (« morvex@morvex.fr ») : quelqu'un l'a créée exprès, elle existe presque toujours,
    // alors qu'un « contact@ » affiché par le modèle du site n'a parfois jamais été ouvert.
    const marque = (domain || '').split('.')[0].replace(/^www$/, '');
    if (marque.length >= 3 && host === domain && e.split('@')[0].replace(/[.-]/g, '') === marque.replace(/-/g, '')) s += 3;
    if (GENERIC_LOCAL.test(e)) s += 2;
    return s;
  };
  return [...new Set((emails || []).filter((e) => typeof e === 'string' && EMAIL_SEULE.test(e)))].map((e) => ({ email: e, score: score(e) })).filter((x) => x.score >= 0).sort((a, b) => b.score - a.score).map((x) => x.email);
}

// ---------- Audit ----------

const CMS = [
  ['WordPress', /wp-content|wp-includes|<meta[^<>]{1,300}generator[^<>]{1,300}wordpress/i],
  ['Wix', /wix\.com|wixstatic|_wixCssImports/i],
  ['Jimdo', /jimdo/i],
  ['Squarespace', /squarespace/i],
  ['Webflow', /webflow/i],
  ['Shopify', /cdn\.shopify|shopify\.com/i],
  ['Joomla', /joomla/i],
  ['Drupal', /drupal/i],
  ['PrestaShop', /prestashop/i],
  ['e-monsite', /e-monsite/i],
  ['Site123', /site123/i],
  ['Google Sites', /sites\.google/i],
  ['Solocal (PagesJaunes)', /solocal|pagesjaunes\.fr\/pros/i],
  ['Duda', /dudaone|multiscreensite/i],
];
const CRM = [
  ['HubSpot', /js\.hs-scripts|hubspot|hsforms/i], ['Brevo', /sendinblue|brevo\.com|sibforms/i], ['Pipedrive', /pipedrive/i],
  ['Salesforce', /salesforce|pardot/i], ['Zoho', /zoho/i], ['Axonaut', /axonaut/i], ['Sellsy', /sellsy/i],
  ['Mailchimp', /mailchimp|list-manage\.com/i], ['ActiveCampaign', /activecampaign/i], ['noCRM', /nocrm/i],
  ['Hektor', /hektor/i], ['Apimo', /apimo/i], ['Netty', /netty\.fr/i], ['AC3', /ac3-distribution|immo-facile/i], ['La Boîte Immo', /laboiteimmo|la-boite-immo/i],
];
const CHAT = /crisp\.chat|tawk\.to|intercom|livechat|zendesk|drift\.com|tidio|smartsupp|wa\.me\/|api\.whatsapp|messenger\.com|chatbot/i;
const BOOKING = /calendly|zcal|cal\.com|doctolib|planity|simplybook|agenda\.?en ligne|prise de (?:rendez-vous|rdv) en ligne|r[ée]server en ligne|reservation|zenchef|thefork|lafourchette|booking/i;
const ANALYTICS = /googletagmanager|gtag\(|google-analytics|matomo|plausible|piwik/i;
const REVIEWS = /trustpilot|avis-verifies|guest-suite|opinion system|customer-alliance|immodvisor|elfsight|avis clients|ils nous font confiance|t[ée]moignages|google reviews/i;
const DEVIS = /devis/i;
const REALISATIONS = /r[ée]alisations|nos chantiers|nos projets|portfolio|galerie|r[ée]f[ée]rences|avant[\s/-]apr[èe]s/i;
const ESTIMATION = /estimation|estimer (?:mon|votre) bien|faire estimer|valeur de (?:mon|votre) bien/i;
const SOCIAL = { facebook: /facebook\.com\/(?!sharer|plugins|tr\b)/i, instagram: /instagram\.com\/(?!p\/)/i, linkedin: /linkedin\.com\/(?:company|in)\//i };

function latestYear(text) {
  const now = new Date().getFullYear();
  const copy = [...text.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)].map((m) => +m[1]).filter((y) => y > 1995 && y <= now);
  return copy.length ? Math.max(...copy) : null;
}

// Texte visible de la page, sans la modifier. Un espace sépare les blocs voisins (sinon « électriques.</p><p>contact@ »
// devient « électriques.contact@ »).
const INVISIBLES = new Set(['script', 'style', 'noscript', 'svg', 'iframe']);
const SEPARES = new Set(['p', 'div', 'li', 'br', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'span', 'footer', 'section', 'header', 'article', 'label', 'button']);
function visibleText($) {
  const corps = $('body')[0];
  if (!corps) return '';
  const bouts = [];
  parcourir(corps, (n) => {
    if (n.type === 'text') bouts.push(n.data);
    return n.type !== 'comment' && !INVISIBLES.has(n.name);
  }, (n) => { if (SEPARES.has(n.name)) bouts.push(' '); });
  return bouts.join('').replace(/\s+/g, ' ').trim();
}

// Liens internes utiles : page contact et mentions légales (on y trouve e-mail, téléphone et SIREN).
function usefulLinks($, base) {
  const out = {};
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') || '';
    const label = `${$(a).text()} ${href}`.toLowerCase();
    let abs;
    try { abs = new URL(href, base); } catch { return; }
    if (abs.hostname.replace(/^www\./, '') !== new URL(base).hostname.replace(/^www\./, '')) return;
    if (!out.contact && /contact/.test(label)) out.contact = abs.toString();
    if (!out.mentions && /mentions[\s-]*l[ée]gales|legal/.test(label)) out.mentions = abs.toString();
  });
  return out;
}

// Signaux bruts d'une page HTML (fonction pure, testée).
export function analyzeHtml(html, { url, finalUrl, loadMs = null, bytes = null, httpsFailed = false, $ = lireHtml(html) } = {}) {
  const raw = html || '';
  const title = $('title').first().text().trim().slice(0, 200);
  const metaDescription = ($('meta[name="description"]').attr('content') || '').trim().slice(0, 300);
  const viewport = $('meta[name="viewport"]').attr('content') || '';
  const forms = $('form');
  const contactForm = forms.toArray().some((f) => $(f).find('textarea, input[type="email"]').length > 0) || /wpcf7|gform_|wpforms|formulaire de contact|typeform|tally\.so|jotform/i.test(raw);
  const linksText = $('a, button').toArray().map((el) => `${$(el).text()} ${$(el).attr('href') || ''}`).join(' ');
  const text = visibleText($);
  const yearsText = `${text} ${raw.slice(-20000)}`;
  const cms = CMS.find(([, re]) => re.test(raw))?.[0] || null;
  const crm = CRM.filter(([, re]) => re.test(raw)).map(([n]) => n);
  const wpVersion = raw.match(/<meta[^<>]{1,300}generator[^<>]{1,300}WordPress\s{0,5}([\d.]{1,20})/i)?.[1] || null;
  const jquery = raw.match(/jquery[.-]?(1\.\d+(?:\.\d+)?)(?:\.min)?\.js/i)?.[1] || null;
  const final = finalUrl || url || '';
  return {
    url, finalUrl: final,
    https: final.startsWith('https://') && !httpsFailed,
    loadMs, bytes,
    title, metaDescription,
    h1: $('h1').first().text().replace(/\s+/g, ' ').trim().slice(0, 200),
    mobile: /width\s*=\s*device-width/i.test(viewport),
    cms, wpVersion,
    oldTech: !!(jquery || /<frameset|\.swf["']|<marquee|<font\s/i.test(raw)),
    copyrightYear: latestYear(yearsText),
    contactForm,
    devisCta: DEVIS.test(linksText),
    booking: BOOKING.test(raw),
    chat: CHAT.test(raw),
    crm,
    analytics: ANALYTICS.test(raw),
    reviews: REVIEWS.test(raw),
    realisations: REALISATIONS.test(linksText),
    estimation: ESTIMATION.test(linksText) || ESTIMATION.test(text.slice(0, 5000)),
    socials: Object.entries(SOCIAL).filter(([, re]) => re.test(raw)).map(([k]) => k),
    linkedinUrl: $('a[href*="linkedin.com/"]').toArray().map((x) => lienLinkedin($(x).attr('href'))).find(Boolean) || null,
    wordCount: text ? text.split(' ').length : 0,
    text,
    links: usefulLinks($, final || 'https://x.invalid'),
  };
}

// Audit complet : page d'accueil + page contact + mentions légales.
export async function auditSite(rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) throw new Error(`Adresse de site invalide : ${rawUrl}`);
  const [home] = await Promise.all([fetchPage(url), preparerLecture()]);
  if (home.status >= 400) throw new Error(`Le site répond ${home.status}`);
  let contacts;
  const a = borne(() => {
    const $ = lireHtml(home.html);
    const r = analyzeHtml(home.html, { url, finalUrl: home.finalUrl, loadMs: home.loadMs, bytes: home.bytes, httpsFailed: home.httpsFailed, $ });
    contacts = extractContacts(home.html, r.text, $);
    return r;
  });
  const extraTexts = [];
  for (const link of [a.links.contact, a.links.mentions].filter(Boolean)) {
    try {
      const p = await fetchPage(link, { timeout: 8000 });
      const chercherFormulaire = !a.contactForm && link === a.links.contact;
      const { t, c, formulaire } = borne(() => {
        const $ = lireHtml(p.html);
        const texte = visibleText($);
        return { t: texte, c: extractContacts(p.html, texte, $), formulaire: chercherFormulaire && analyzeHtml(p.html, { $ }).contactForm };
      });
      extraTexts.push(t.slice(0, 3000));
      contacts = {
        emails: [...new Set([...contacts.emails, ...c.emails])],
        phones: [...new Set([...contacts.phones, ...c.phones])],
        sirens: [...new Set([...contacts.sirens, ...c.sirens])],
      };
      if (formulaire) a.contactForm = true;
    } catch { /* page secondaire illisible : on garde l'accueil */ }
  }
  const { text, links, ...signals } = a;
  return {
    ...signals,
    domain: domainOf(a.finalUrl),
    emails: contacts.emails,
    phones: contacts.phones,
    sirens: contacts.sirens,
    // Extrait lu par l'IA pour trouver un détail concret à citer (et par le validateur pour vérifier qu'il existe).
    excerpt: [text.slice(0, 3500), ...extraTexts.map((t) => t.slice(0, 800))].join('\n---\n'),
    checked_at: new Date().toISOString(),
  };
}

export { matchScore } from './correspondance.js';
