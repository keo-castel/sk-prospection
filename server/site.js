// Lecture et audit d'un site web : ce qui se voit depuis l'extérieur (mobile, HTTPS, âge, formulaires,
// outils déjà en place) et les coordonnées publiées (e-mails, téléphones, SIREN).
import * as cheerio from 'cheerio';
import { estPrestataire } from './adresses.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX_BYTES = 3_000_000;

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
    const res = await fetch(u, {
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'fr-FR,fr;q=0.9' },
      signal: AbortSignal.timeout(timeout),
    });
    const type = res.headers.get('content-type') || '';
    if (!/html|xml|text/i.test(type)) throw new Error(`Pas une page web (${type || 'type inconnu'})`);
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, finalUrl: res.url || u, html: buf.subarray(0, MAX_BYTES).toString('utf8'), bytes: buf.length, headers: res.headers };
  };
  try {
    return { ...(await tryOnce(url)), loadMs: Date.now() - started };
  } catch (err) {
    if (url.startsWith('https://')) {
      const page = await tryOnce(url.replace(/^https:/, 'http:'));
      return { ...page, loadMs: Date.now() - started, httpsFailed: true };
    }
    throw err;
  }
}

// ---------- Coordonnées ----------

const EMAIL_RE = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9.-]+\.[a-z]{2,}/gi;
const BAD_EMAIL = /\.(png|jpe?g|gif|webp|svg|css|js)$|@(\d+x|sentry|wixpress|example|exemple|domain|domaine|email|votre-?site|monsite)\.|^(nom|prenom|votre|your|name|user|test)@|u003e/i;
const PHONE_RE = /(?:(?:\+|00)33[\s.-]?(?:\(0\)[\s.-]?)?|\b0)[1-9](?:[\s.-]?\d{2}){4}\b/g;

export function normalizePhone(raw) {
  const digits = raw.replace(/\(0\)/g, '').replace(/[^\d+]/g, '').replace(/^(?:\+|00)33/, '0');
  const d = digits.startsWith('0') ? digits : `0${digits}`;
  return d.length === 10 ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : null;
}

export function extractContacts(html, text) {
  const deobf = (text || '').replace(/\s*[[(]\s*(?:at|arobase)\s*[\])]\s*/gi, '@').replace(/\s*[[(]\s*(?:dot|point)\s*[\])]\s*/gi, '.');
  const emails = new Set();
  const $ = cheerio.load(html || '');
  $('a[href^="mailto:"]').each((_, a) => {
    const e = decodeURIComponent(($(a).attr('href') || '').slice(7).split('?')[0]).trim().toLowerCase();
    if (e) emails.add(e);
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

const FREE_MAIL = /@(gmail|hotmail|outlook|live|yahoo|orange|wanadoo|free|sfr|laposte|neuf|icloud|aol|bbox|numericable)\./i;
const GENERIC_LOCAL = /^(contact|info|infos|accueil|bonjour|hello|agence|commercial|devis|secretariat|administratif|direction|bureau)@/i;
const NO_PROSPECT = /^(no-?reply|ne-?pas-?repondre|rgpd|dpo|privacy|webmaster|support|recrutement|rh|jobs|compta|comptabilite|facturation)@/i;

// Classe les e-mails : adresse du domaine de l'entreprise d'abord, adresse « contact@ » ensuite, messageries grand public en dernier.
// Les adresses de prestataires (créateur du site, hébergeur…) sont écartées.
export function rankEmails(emails, domain, dirigeant) {
  const nomDir = dirigeant?.nom ? dirigeant.nom.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '') : null;
  const score = (e) => {
    if (NO_PROSPECT.test(e) || estPrestataire(e)) return -10;
    let s = 0;
    const host = e.split('@')[1];
    if (domain && (host === domain || host.endsWith(`.${domain}`))) s += 10;
    else if (FREE_MAIL.test(e)) s += 3;
    if (nomDir && e.split('@')[0].includes(nomDir)) s += 4;
    if (GENERIC_LOCAL.test(e)) s += 2;
    return s;
  };
  return [...new Set(emails)].map((e) => ({ email: e, score: score(e) })).filter((x) => x.score >= 0).sort((a, b) => b.score - a.score).map((x) => x.email);
}

// ---------- Audit ----------

const CMS = [
  ['WordPress', /wp-content|wp-includes|<meta[^>]+generator[^>]+wordpress/i],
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

function visibleText($) {
  $('script, style, noscript, svg, iframe').remove();
  // Sépare le texte des blocs voisins (sinon « électriques.</p><p>contact@ » devient « électriques.contact@ »).
  $('p, div, li, br, td, th, h1, h2, h3, h4, h5, h6, a, span, footer, section, header, article, label, button').after(' ');
  return $('body').text().replace(/\s+/g, ' ').trim();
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
export function analyzeHtml(html, { url, finalUrl, loadMs = null, bytes = null, httpsFailed = false } = {}) {
  const raw = html || '';
  const $ = cheerio.load(raw);
  const title = $('title').first().text().trim().slice(0, 200);
  const metaDescription = ($('meta[name="description"]').attr('content') || '').trim().slice(0, 300);
  const viewport = $('meta[name="viewport"]').attr('content') || '';
  const forms = $('form');
  const contactForm = forms.toArray().some((f) => $(f).find('textarea, input[type="email"]').length > 0) || /wpcf7|gform_|wpforms|formulaire de contact|typeform|tally\.so|jotform/i.test(raw);
  const linksText = $('a, button').map((_, el) => `${$(el).text()} ${$(el).attr('href') || ''}`).get().join(' ');
  const text = visibleText(cheerio.load(raw));
  const yearsText = `${text} ${raw.slice(-20000)}`;
  const cms = CMS.find(([, re]) => re.test(raw))?.[0] || null;
  const crm = CRM.filter(([, re]) => re.test(raw)).map(([n]) => n);
  const wpVersion = raw.match(/<meta[^>]+generator[^>]+WordPress\s*([\d.]+)/i)?.[1] || null;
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
    linkedinUrl: $('a[href*="linkedin.com/in/"], a[href*="linkedin.com/company/"]').first().attr('href') || null,
    wordCount: text ? text.split(' ').length : 0,
    text,
    links: usefulLinks($, final || 'https://x.invalid'),
  };
}

// Audit complet : page d'accueil + page contact + mentions légales.
export async function auditSite(rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) throw new Error(`Adresse de site invalide : ${rawUrl}`);
  const home = await fetchPage(url);
  if (home.status >= 400) throw new Error(`Le site répond ${home.status}`);
  const a = analyzeHtml(home.html, { url, finalUrl: home.finalUrl, loadMs: home.loadMs, bytes: home.bytes, httpsFailed: home.httpsFailed });
  let contacts = extractContacts(home.html, a.text);
  const extraTexts = [];
  for (const link of [a.links.contact, a.links.mentions].filter(Boolean)) {
    try {
      const p = await fetchPage(link, { timeout: 8000 });
      const $ = cheerio.load(p.html);
      const t = visibleText($);
      extraTexts.push(t.slice(0, 3000));
      const c = extractContacts(p.html, t);
      contacts = {
        emails: [...new Set([...contacts.emails, ...c.emails])],
        phones: [...new Set([...contacts.phones, ...c.phones])],
        sirens: [...new Set([...contacts.sirens, ...c.sirens])],
      };
      if (!a.contactForm && link === a.links.contact) a.contactForm = analyzeHtml(p.html).contactForm;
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

// Proximité entre une entreprise et une page : sert à confirmer qu'un résultat de recherche est bien son site.
export function matchScore(company, page) {
  const hay = `${page.title || ''} ${page.h1 || ''} ${page.domain || ''} ${page.excerpt || page.text || ''}`.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  let s = 0;
  if (company.siren && (page.sirens || []).includes(company.siren)) s += 100;
  const stop = new Set(['sarl', 'sas', 'sasu', 'eurl', 'sa', 'sci', 'et', 'de', 'des', 'du', 'la', 'le', 'les', 'l', 'd', 'entreprise', 'societe', 'ets', 'etablissements', 'groupe', 'france', 'immobilier', 'agence', 'batiment']);
  const tokens = (company.nom || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !stop.has(t));
  const hits = tokens.filter((t) => hay.includes(t)).length;
  if (tokens.length) s += Math.round((hits / tokens.length) * 50);
  if (company.ville && hay.includes(company.ville.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''))) s += 15;
  if (company.code_postal && hay.includes(company.code_postal)) s += 15;
  return s;
}
