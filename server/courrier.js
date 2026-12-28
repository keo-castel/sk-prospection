// Lire un e-mail reçu : ce que la personne a écrit elle-même (sans la citation de notre message), demande d'arrêt,
// absence et date de retour, numéro de téléphone, avis d'échec. Aucun accès réseau ici : on reçoit le message brut.
import { apresJoursOuvres, jourOuvre, localParts } from './calendrier.js';

// ---------- Décodage ----------
const FINS = { acute: '\u0301', grave: '\u0300', circ: '\u0302', cedil: '\u0327', uml: '\u0308', tilde: '\u0303', ring: '\u030a' };
const ENTITES = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', euro: '€', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', oelig: 'œ', OElig: 'Œ', aelig: 'æ', deg: '°', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', zwnj: '', zwj: '', shy: '' };
const caractere = (n, m) => { try { return n > 8 ? String.fromCodePoint(n) : ' '; } catch { return m; } };
const entites = (s) => s.replace(/&(?:#(\d{2,7})|#x([0-9a-f]{2,6})|([a-z])(acute|grave|circ|cedil|uml|tilde|ring)|([a-z]{2,6}));/gi, (m, d, x, l, fin, nom) => (d ? caractere(+d, m)
  : x ? caractere(parseInt(x, 16), m) : l ? (l + FINS[fin.toLowerCase()]).normalize('NFC') : ENTITES[nom] ?? ENTITES[nom.toLowerCase()] ?? m));
const octets = (s) => s.replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

// Jeu de caractères annoncé (windows-1252, iso-8859-15…) ; sinon UTF-8, et à défaut celui de Windows.
function decoder(buf, jeu) {
  const nom = String(jeu || '').trim().toLowerCase();
  if (nom && !/^(utf-?8|us-ascii|ascii)$/.test(nom)) { try { return new TextDecoder(nom).decode(buf); } catch { /* jeu inconnu */ } }
  const t = buf.toString('utf8');
  return t.includes('\ufffd') ? new TextDecoder('windows-1252').decode(buf) : t;
}

export function enTetes(bloc) {
  const h = {};
  for (const l of bloc.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = l.match(/^([\w-]+):\s*(.*)$/);
    if (m && !(m[1].toLowerCase() in h)) h[m[1].toLowerCase()] = m[2];
  }
  return h;
}

// Mots encodés des en-têtes (« =?UTF-8?B?…?= ») : les morceaux qui se suivent sont recollés avant d'être décodés (une
// lettre accentuée peut être coupée entre deux morceaux). Sans mot encodé, l'en-tête est lu tel quel.
export function texteEnTete(brut) {
  const s = String(brut || '');
  if (!/=\?/.test(s)) return /[\x80-\xff]/.test(s) ? decoder(Buffer.from(s, 'latin1')) : s;
  return s.replace(/=\?[\w-]+(?:\*[\w-]+)?\?[BQ]\?[^?]*\?=(?:\s*=\?[\w-]+(?:\*[\w-]+)?\?[BQ]\?[^?]*\?=)*/gi, (suite) => {
    const morceaux = [];
    for (const [, cs, enc, t] of suite.matchAll(/=\?([\w-]+)(?:\*[\w-]+)?\?([BQ])\?([^?]*)\?=/gi)) {
      const buf = enc.toUpperCase() === 'B' ? Buffer.from(t, 'base64') : Buffer.from(octets(t.replace(/_/g, ' ')), 'latin1');
      const d = morceaux.at(-1);
      if (d && d.cs.toLowerCase() === cs.toLowerCase()) d.buf = Buffer.concat([d.buf, buf]); else morceaux.push({ cs, buf });
    }
    return morceaux.map((m) => decoder(m.buf, m.cs)).join('');
  });
}

const enBrut = (source) => (Buffer.isBuffer(source) ? source.toString('latin1') : Buffer.from(String(source), 'utf8').toString('latin1'));
function couper(brut) {
  const i = brut.search(/\r?\n\r?\n/);
  return { h: enTetes(i < 0 ? brut : brut.slice(0, i)), corps: i < 0 ? '' : brut.slice(i).replace(/^\r?\n\r?\n/, '') };
}
const MAX_TEXTE = 400_000;

// Toutes les parties d'un message : [{ type, texte, nom }] ; texte décodé pour ce qui se lit, nom pour les pièces jointes.
function parties(brut, niveau = 0) {
  const { h, corps } = couper(brut);
  const type = (h['content-type'] || 'text/plain').trim();
  const limite = type.match(/boundary="([^"]+)"|boundary=([^;\s]+)/i);
  if (/^multipart\//i.test(type) && limite && niveau < 6) {
    const out = [];
    for (const part of corps.split(`--${limite[1] || limite[2]}`).slice(1)) {
      if (part.startsWith('--')) break;
      out.push(...parties(part.replace(/^[ \t]*\r?\n/, ''), niveau + 1));
    }
    return out.map((p) => ({ ...p, famille: p.famille || type.match(/^multipart\/([\w-]+)/i)[1].toLowerCase() }));
  }
  const cte = (h['content-transfer-encoding'] || '').toLowerCase();
  const nom = texteEnTete((`${h['content-disposition'] || ''};${type}`.match(/(?:file)?name\*?=(?:utf-8'')?"?([^";]+)"?/i) || [])[1] || '');
  const jointe = /^attachment/i.test(h['content-disposition'] || '');
  const lisible = /^(text\/|message\/)/i.test(type);
  if (jointe || !lisible) return [{ type: type.split(';')[0].toLowerCase(), nom: nom || (jointe ? 'sans nom' : ''), jointe: jointe || /^application\//i.test(type) }];
  const buf = cte.includes('base64') ? Buffer.from(corps.slice(0, MAX_TEXTE * 2).replace(/\s+/g, ''), 'base64')
    : Buffer.from(cte.includes('quoted') ? octets(corps.slice(0, MAX_TEXTE * 3).replace(/=\r?\n/g, '')) : corps.slice(0, MAX_TEXTE), 'latin1');
  return [{ type: type.split(';')[0].toLowerCase(), texte: decoder(buf, (type.match(/charset="?([^";\s]+)/i) || [])[1]).slice(0, MAX_TEXTE) }];
}

// HTML → texte. Une citation (« blockquote ») devient une ligne « > » : ce que la personne a écrit dessous reste lisible.
function texteHtml(html) {
  let t = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/[\r\n]+/g, ' ');
  for (let i = 0; i < 40; i += 1) {
    const sans = t.replace(/<blockquote\b[^>]*>(?:(?!<\/?blockquote\b)[\s\S])*<\/blockquote\s*>/gi, '<br>&gt; <br>');
    if (sans === t) break;
    t = sans;
  }
  return t.replace(/<blockquote\b[\s\S]*$/i, '<br>&gt; ')
    .replace(/<(?:div|table|hr)\b[^>]*(?:id|class)="?[^">]*(?:divRplyFwdMsg|appendonsend|mail-editor-reference-message-container|yahoo_quoted|ms-outlook-mobile-reference-message)[^>]*>/gi, '<br>-----Message d\'origine-----<br>')
    .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h\d|blockquote)\s*>/gi, '\n').replace(/<\/td\s*>/gi, ' ').replace(/<[^>]*>/g, ' ');
}

// ---------- Ce que la personne a écrit, sans la citation ----------
const ECRIT = '(?:a [ée]crit|wrote|schrieb|escribi[óo]|ha scritto|schreef)';
// « Le lun. 28 déc. 2026 à 10:12, Kéo <…> a écrit : » : un jour ou une adresse, et deux-points (ou l'adresse) à la fin.
const ATTRIBUTION = [
  new RegExp(String.raw`^["“]?(?:Le|On|Am|El|Il|Op)\s(?=.*\d).{6,260}\s${ECRIT}\s*:\s*$`, 'i'),
  new RegExp(String.raw`^.{0,200}<[^<>\s]+@[^<>\s]+>.{0,80}\s${ECRIT}\s*:?\s*$`, 'i'),
  new RegExp(String.raw`^(?:\w+\.?,? )?\d{1,4}[\s/.-].{4,220}\s${ECRIT}\s*:\s*$`, 'i'),
];
const ATTRIBUTION_DANS_LIGNE = new RegExp(String.raw`(?:^|\s)(?:Le|On) (?:\p{L}{2,9}[.,]? )?(?:\p{L}{3,9}\.? )?\d{1,2}[^\n]{4,220}?\s${ECRIT}\s*:`, 'iu');
const MARQUE_ORIGINE = /^[-_=*\s]{2,}(?:message (?:d['’ ]?origine|original|initial|transf[ée]r[ée]|pr[ée]c[ée]dent)|original message|forwarded message|(?:(?:e-?)?mail|courriel) (?:original|d['’]origine|transf[ée]r[ée]))[-_=*\s]*$|^(?:d[ée]but du message (?:r[ée]exp[ée]di[ée]|transf[ée]r[ée])|begin forwarded message)\s*:?$/i;
const EN_TETE_DE = /^[*_\s]*(?:De|From|Von|Exp[ée]diteur)[*_\s]*:[*_\s]*\S/i;
const EN_TETE_SUITE = /^[*_\s]*(?:Envoy[ée](?: le)?|Sent|Date|[ÀA]|To|Pour|Destinataire|Objet|Sujet|Subject|Cc|R[ée]pondre [àa])[*_\s]*:/i;
const EN_TETE_LIGNE = /(?:^|\s)\*?(?:De|From)\s?:\*?\s.{2,160}?\s\*?(?:Envoy[ée]|Sent|Date)\s?:/i;
const LIGNE_MOBILE = /^\s*(?:envoy[ée] (?:de(?:puis)?|avec|via|[àa] partir de|par)\s.{2,60}|sent (?:from|with|via)\s.{2,60}|(?:obtenir|t[ée]l[ée]charger|get|download) (?:outlook|bluemail|spark)\b.{0,60}|(?:garanti )?sans virus.{0,40}|.{0,20}www\.avast\.com.{0,20}|_{8,}|-{8,})\s*$/i;
// Notre phrase de désinscription, si une citation nous a échappé : elle contient le mot « stop » et n'est pas de lui.
const NOTRE_MENTION = /(?:si ce n['’ ]est pas un sujet pour vous,?\s*)?r[ée]pondez\s+simplement\s*[«"“„]?\s*stop\s*[»"”]?(?:[^.\n]{0,60}\.)?/gi;

export function sansCitation(texte) {
  let t = String(texte || '').replace(/\r\n?/g, '\n').replace(/[\u00a0\u202f\u2007\u2009]/g, ' ').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '');
  let lignes = t.split('\n').map((l) => l.replace(/[ \t]+$/, ''));
  const citee = (l) => /^\s*[>|]/.test(l);
  const garde = [];
  for (let i = 0; i < lignes.length; i += 1) {
    const l = lignes[i];
    if (citee(l)) { garde.push('>'); continue; }
    if (MARQUE_ORIGINE.test(l.trim())) break;
    // Bloc « De : … Envoyé : … À : … Objet : … » (Outlook et les messageries des opérateurs).
    if (EN_TETE_DE.test(l)) {
      const suite = lignes.slice(i + 1, i + 9).filter((x) => x.trim()).slice(0, 5).filter((x) => EN_TETE_SUITE.test(x)).length;
      if (suite >= 2 || (suite && /@/.test(l))) break;
    }
    const enLigne = l.search(EN_TETE_LIGNE);
    if (enLigne >= 0) { garde.push(l.slice(0, enLigne)); break; }
    // Phrase d'attribution, parfois repliée sur plusieurs lignes.
    let fin = -1;
    if (l.trim()) {
      const attribution = (bout) => ATTRIBUTION.some((r) => r.test(bout.map((x) => x.trim()).join(' ')));
      for (let n = 1; n <= 4 && fin < 0; n += 1) {
        const bout = lignes.slice(i, i + n);
        if (bout.length < n || bout.some((x) => citee(x) || !x.trim())) break;
        if (!attribution(bout)) continue;
        // Si elle commence plus bas (« Oui, jeudi. » puis « Le 28… a écrit : »), cette ligne-ci est de lui.
        if (!bout.some((_, k) => k && attribution(bout.slice(k)))) fin = i + n - 1;
        else break;
      }
    }
    const milieu = fin < 0 ? l.search(ATTRIBUTION_DANS_LIGNE) : -1;
    if (milieu >= 0) { garde.push(l.slice(0, milieu)); fin = i; }
    if (fin >= 0) {
      const suivante = lignes.slice(fin + 1).find((x) => x.trim());
      // Citation marquée par des « > » : ce qui suit la citation peut être de lui. Sinon, tout le reste est la citation.
      if (suivante && citee(suivante)) { i = fin; continue; }
      break;
    }
    garde.push(l);
  }
  lignes = garde.filter((l) => l !== '>' && !LIGNE_MOBILE.test(l));
  t = lignes.map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(NOTRE_MENTION, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return t;
}

// ---------- Demande d'arrêt ----------
const bord = (corps) => String.raw`(?<![\p{L}\p{N}-])(?:${corps})(?![\p{L}\p{N}-])`;
const mots = (t) => t.split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length;
const MOT_STOP = String.raw`stop|unsubscribe|d[ée]sinscri\p{L}*|d[ée]sabonn\p{L}*`;
// Formules claires : « ne plus me contacter », « retirez-moi de votre liste », « arrêtez vos mails »…
const FORMULE_STOP = String.raw`ne (?:souhait\p{L}+ |veu\p{L}+ |d[ée]sir\p{L}+ )?(?:plus|pas) (?:me |m['’]|nous )?(?:contacter|[ée]crire|recevoir|solliciter|d[ée]marcher|relancer|[êe]tre (?:contact|sollicit|d[ée]march|relanc)[ée]e?s?)|ne (?:me|nous) (?:contact|[ée]criv|sollicit|relanc|d[ée]march)ez (?:plus|pas)|(?:me|nous) (?:retir|supprim|enlev|d[ée]sinscri|d[ée]sabonn)\p{L}*|(?:supprimez|enlevez|retirez)(?:-(?:moi|nous)| (?:moi|mon|mes|notre|nos|cette|mon adresse))|retirez|(?:arr[êe]tez|cessez)(?= (?:de |d['’]|vos |ces |tout|svp))`;
const REFUS_SEC = String.raw`pas int[ée]ress[ée]e?s?`;
const RE_MOT = new RegExp(bord(MOT_STOP), 'iu');
const RE_FORMULE = new RegExp(String.raw`(?<![\p{L}\p{N}-])(?:${FORMULE_STOP})(?![\p{L}\p{N}])`, 'iu');
const RE_REFUS = new RegExp(bord(REFUS_SEC), 'iu');
const EN_TETE_STOP = new RegExp(String.raw`^(?:(?:non|merci|donc|svp|ok|alors)[\s,]+)*(?:${MOT_STOP})(?![\p{L}\p{N}-])`, 'iu');
const REMPLISSAGE = /(?<![\p{L}])(?:merci(?: d['’]avance| beaucoup| bien)?|svp|stp|s['’]il vous pla[iî]t|non|tout de suite|imm[ée]diatement)(?![\p{L}])/giu;
// Ce qui nuance : une autre demande, une condition, un moment. Dans ce cas, ce n'est pas à une règle de trancher.
const NUANCE = new RegExp(String.raw`(?<![\p{L}])(?:mais|par contre|en revanche|cependant|toutefois|sauf|seulement|uniquement|plut[ôo]t|pour (?:le moment|l['’]instant)|en ce moment|actuellement|avant|apr[èe]s|jusqu\p{L}*|d['’]ici|cette semaine|ce mois|pendant|(?:r?appel|recontact|reven|[ée]criv|envoy|utilis)(?:ez|er)|contactez(?! (?:plus|pas))|devis|tarifs?|prix|rendez-vous|rdv|(?:par|au|le|de) t[ée]l[ée]phone|sur mon (?:portable|fixe|mobile)|int[ée]ress[ée]e?s? (?:par|[àa])(?! (?:votre|vos|cette|ce|ces|cela|[çc]a)(?![\p{L}]))|question)(?![\p{L}])`, 'iu');
const SALUTATION = /^\s*(?:(?:re)?bonjour|bonsoir|salut|hello|madame|monsieur|messieurs|mesdames|ch[èe]re?)\b[^,.!:\n]{0,60}[,.!:\n]+/i;
const FORMULE_FIN = /(?<![\p{L}])(?:(?:bien |tr[èe]s )?cordialement|cdlt|cdt|bien [àa] vous|(?:sinc[èe]res |mes )?salutations|sinc[èe]rement|bonne (?:journ[ée]e|soir[ée]e|continuation|r[ée]ception|fin de))(?![\p{L}])/iu;

// 'net' : la personne demande clairement qu'on arrête, dans un message court ou dès les premiers mots.
// 'doute' : les mots y sont, mais dans un texte plus long ou nuancé (« pas besoin de m'appeler, envoyez-moi… »).
export function demandeArret(texte) {
  let t = String(texte || '').split(/\n-- ?\n/)[0].replace(/[’‘]/g, "'").trim();
  t = t.replace(SALUTATION, '').split(FORMULE_FIN)[0].trim();
  if (!t) return null;
  const nuance = NUANCE.test(t);
  const phrases = t.split(/[.!?;\n]+/).map((x) => x.trim()).filter((x) => /[\p{L}\p{N}]/u.test(x));
  const p1 = phrases[0] || '';
  if (EN_TETE_STOP.test(p1)) {
    // « Stop » seul en première phrase : c'est ce que nous demandons d'écrire, la suite n'y change rien.
    if (mots(p1.replace(REMPLISSAGE, ' ')) <= 1) return 'net';
    if (mots(p1) <= 7 && !nuance) return 'net';
  }
  if (RE_FORMULE.test(t) && !nuance && (mots(t) <= 25 || (RE_FORMULE.test(p1) && mots(p1) <= 20))) return 'net';
  if (RE_REFUS.test(t) && !nuance && !t.includes('?') && mots(t) <= 12) return 'net';
  if (RE_MOT.test(t) && mots(t) <= 4 && !nuance) return 'net';
  return RE_MOT.test(t) || RE_FORMULE.test(t) || RE_REFUS.test(t) ? 'doute' : null;
}
// Objet réduit à un mot d'arrêt : c'est ce qu'envoie le bouton « Se désabonner » de Gmail ou d'Outlook (corps vide).
// Notre lien ajoute le début de l'identifiant de la fiche (« STOP-1a2b3c4d ») pour retrouver l'entreprise.
const OBJET_STOP = new RegExp(String.raw`^(?:(?:re|tr|fwd?)\s*:\s*)*(?:${MOT_STOP})(?:[\s-]+([0-9a-f]{8}))?[\s.!]*$`, 'iu');
export function objetStop(sujet) {
  const m = String(sujet || '').trim().match(OBJET_STOP);
  return m ? { ref: m[1]?.toLowerCase() || null } : null;
}
const REFUS = /(?<![\p{L}])(?:pas int[ée]ress|non merci|pas besoin|sans fa[çc]on|pas pour (?:le moment|l['’]instant)|d[ée]j[àa] (?:un|une|notre|nos) (?:site|prestataire|agence)|on a d[ée]j[àa]|nous avons d[ée]j[àa])/iu;
const RESERVE = /(?<![\p{L}])(?:mais|par contre|en revanche|cependant|sauf|plut[ôo]t|(?:r?appel|recontact|reven|[ée]criv|envoy)(?:ez|er)|devis|tarifs?|prix|rendez-vous|rdv|plus tard|en (?:janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre)|(?:dans|d['’]ici) \p{L}+ (?:mois|semaines?|jours?))(?![\p{L}])/iu;
// Refus simple et court, sans réserve ni question : se classe sans relire (« Non merci, pas besoin pour l'instant »).
export const refusNet = (texte) => {
  const t = String(texte || '').replace(SALUTATION, '').split(FORMULE_FIN)[0].trim();
  return REFUS.test(t) && !RESERVE.test(t) && !t.includes('?') && mots(t) <= 20;
};

// ---------- Absence et réponses automatiques ----------
const MOIS = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
const sansAccent = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").toLowerCase();
const DATE = String.raw`(?:(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lun|mar|mer|jeu|ven|sam|dim)\.?,? )?(\d{1,2})(?:er)?(?:(?: |-)?(janv|fevr?|mars|avr|mai|juin|juil|aout|sept|oct|nov|dec)[a-z]*\.?(?: (20\d\d))?|[/.-](\d{1,2})(?:[/.-](\d{2,4}))?)?(?![\dh/]| ?h(?:eures?)?\b)`;
function enDate(m, recu) {
  const jour = +m[1];
  const mois = m[2] ? MOIS.findIndex((x) => m[2].startsWith(x.slice(0, 3)) && (x !== 'juin' || m[2] === 'juin') && (x !== 'juil' || m[2] === 'juil')) + 1 : m[4] ? +m[4] : null;
  const an = m[3] ? +m[3] : m[5] ? (+m[5] < 100 ? 2000 + +m[5] : +m[5]) : null;
  if (jour < 1 || jour > 31 || (mois != null && (mois < 1 || mois > 12))) return null;
  const veille = new Date(recu - 86400_000).toISOString().slice(0, 10);
  // Sans mois ou sans année : la prochaine date possible à partir du message.
  const debut = new Date(recu);
  for (let n = 0; n < (mois ? 2 : 3); n += 1) {
    const d = mois ? new Date(Date.UTC(an || debut.getUTCFullYear() + n, mois - 1, jour, 12)) : new Date(Date.UTC(debut.getUTCFullYear(), debut.getUTCMonth() + n, jour, 12));
    const ymd = d.toISOString().slice(0, 10);
    if (d.getUTCDate() === jour && ymd >= veille) return d - recu < 150 * 86400_000 ? ymd : null;
    if (an) return null;
  }
  return null;
}
const RETOUR = new RegExp(String.raw`(?:retour|reprise|reprendr[a-z]*|reouvertures?|rouvr[a-z]*|reouvr[a-z]*|(?:a partir|des))\s(?:[^\d\n.]{0,30}?)${DATE}`, 'g');
const JUSQUAU = new RegExp(String.raw`(?:jusqu'?\s?(?:au|a)?|\bdu [^\n]{1,30}? au)\s(?:[^\d\n.]{0,15}?)${DATE}`, 'g');

// Date de retour (AAAA-MM-JJ, jour ouvré) écrite dans un message d'absence ; null si elle n'est pas lisible.
export function dateRetour(texte, recu = new Date()) {
  const t = sansAccent(texte).replace(/\s+/g, ' ');
  const dates = [];
  for (const m of t.matchAll(RETOUR)) { const d = enDate(m, recu); if (d) dates.push(jourOuvre(d) ? d : apresJoursOuvres(d, 1)); }
  for (const m of t.matchAll(JUSQUAU)) { const d = enDate(m, recu); if (d) dates.push(apresJoursOuvres(d, 1)); }
  const max = dates.sort().at(-1);
  return max && max > localParts(new Date(recu)).ymd ? max : null;
}

const SUJET_AUTO = /^(?:\[[^\]]*\]\s*)?(?:reponse automatique|reponse d'absence|automatic reply|auto(?:matic)?[ -]?(?:reply|response|reponse)|out of (?:the )?office|absen(?:ce|te?)\b|message d'absence|notification d'absence|(?:en )?conges?\b|vacances\b|fermeture\b|accuse (?:de )?reception|votre (?:message|demande|e-?mail|mail) a (?:bien )?ete recu)/;
const CORPS_AUTO = /(?:ceci est|il s'agit d')\s?une? (?:message|e-?mail|mail|reponse) automatique|(?:message|e-?mail|mail|reponse) (?:genere|envoye)e? automatiquement|(?:merci de )?ne pas repondre a ce (?:message|mail|e-?mail)|this is an automat/;
const CORPS_ABSENT = /(?:je suis|je serai|nous sommes|nous serons|suis|actuellement|etant) (?:actuellement |en ce moment |donc )?(?:absente?s?|en (?:conges?|vacances|deplacement|formation|arret)|hors (?:du|de mon) bureau|indisponibles?|fermee?s?)|(?:bureaux?|entreprise|societe|agence|etablissement|atelier|magasin|cabinet|locaux|equipe)s? (?:est|sont|sera|seront) (?:\w+ment )?(?:fermee?s?|en conges?|absente?s?)|absente?s? (?:du|jusqu|pour|le|ce)|out of (?:the )?office|(?:de|mon|notre) retour (?:le|au bureau|a partir)/;
const CORPS_RECU = /(?:bien recu|accusons? (?:bonne )?reception).{0,120}(?:reviendr|repondr|recontacter|traite|dans les (?:plus brefs|meilleurs) delais)/;
const HUMAIN = /(?:r?appelez|recontactez|contactez|relancez|revenez|ecrivez|envoyez)[- ](?:moi|nous|vers|votre|une?|des|vos)|interess|d'accord|\boui\b|volontiers|\bdevis\b|tarif|rendez-vous|\brdv\b|reparl|votre (?:proposition|offre|apercu)|je prefere/;

// { auto, absence } : absence = { retour } si la personne (ou l'entreprise) n'est pas là. Avec un en-tête de réponse
// automatique c'est sûr ; sans en-tête, il faut que le texte y ressemble et ne contienne pas de vraie réponse.
function automatique(h, sujet, texte, recu) {
  const s = sansAccent(sujet).replace(/^(?:(?:re|tr|fwd?)\s*:\s*)+/, '');
  const t = sansAccent(texte).replace(/\s+/g, ' ').slice(0, 2500);
  const parEnTete = /auto-(?:replied|generated|notified)/i.test(h['auto-submitted'] || '') || /auto[_-]?reply/i.test(h.precedence || '')
    || Object.keys(h).some((k) => /^x-(?:mail-?)?auto-?(?:reply|respond|responder|response)$/.test(k)) || /^\s*<>\s*$/.test(h['return-path'] || '');
  // Lettre d'information de l'entreprise : envoyée à une liste, pas à nous.
  const diffusion = !h['in-reply-to'] && ('list-id' in h || 'list-unsubscribe' in h || /bulk|list|junk/i.test(h.precedence || ''));
  const sansUrgence = t.split(/(?<=[.!?])\s/).filter((x) => !/urgen/.test(x)).join(' ');
  const parTexte = SUJET_AUTO.test(s) || CORPS_AUTO.test(t) || ((CORPS_ABSENT.test(t) || CORPS_RECU.test(t)) && !HUMAIN.test(sansUrgence));
  const auto = parEnTete || diffusion || parTexte;
  const absent = auto && !diffusion && (CORPS_ABSENT.test(t) || /absen|conge|vacances|out of|fermeture/.test(s));
  return { auto, absence: absent ? { retour: dateRetour(texte, recu) || dateRetour(sujet, recu) } : null };
}

// ---------- Numéro de téléphone laissé dans la réponse ----------
const FAX = /(?:fax|t[ée]l[ée]copie|\bf)\s*[:.]?\s*(?:\(0\)|\+33)?\s*$/i;
const NUMERO = /(?<![\d.,])(?:(?:\+|00)33[\s.-]?(?:\(0\)[\s.-]?)?|0)([1-9])((?:[\s.\-/]?\d{2}){4})(?![\d])/g;
export function telephonesDans(texte) {
  const out = [];
  const t = String(texte || '').replace(/[\u00a0\u202f]/g, ' ');
  for (const m of t.matchAll(NUMERO)) {
    if (FAX.test(t.slice(Math.max(0, m.index - 20), m.index))) continue;
    const d = `0${m[1]}${m[2].replace(/\D/g, '')}`;
    if (!/^08[19]/.test(d) && !out.includes(d)) out.push(d);
  }
  // Un portable d'abord : c'est la personne, pas le standard.
  return out.sort((a, b) => /^0[67]/.test(b) - /^0[67]/.test(a)).map((d) => d.replace(/(\d{2})(?=\d)/g, '$1 '));
}
// Demande-t-il qu'on l'appelle ? (« appelez-moi au… », « vous pouvez me joindre… », « mon numéro… »)
export const veutUnAppel = (texte) => /(?:r?appelez|joindre|joignable|mon (?:numero|portable|tel|06|07)|passe[zr]-?\s?moi un coup|(?:me|nous) r?appeler|disponible|telephonez|un appel|par telephone|au telephone)/.test(sansAccent(texte))
  && !/(?:ne|pas) (?:(?:me|nous|plus|pas|besoin de) ){0,3}(?:m')?r?appeler?z?/.test(sansAccent(texte));

// ---------- Une réponse ----------
const adresseDans = (v) => (String(v || '').match(/<([^<>\s]+@[^<>\s]+)>/) || String(v || '').match(/([^\s<>,;"]+@[^\s<>,;"]+)/) || [])[1]?.toLowerCase() || '';
export const identifiants = (v) => [...new Set(String(v || '').match(/<[^<>\s]+@[^<>\s]+>/g) || [])];

// Lit une réponse : objet, texte écrit par la personne, demande d'arrêt, réponse automatique, absence, numéros.
//  - stop : demande d'arrêt nette ; doute : mots d'arrêt dans un texte nuancé (à faire juger, jamais classé tout seul) ;
//  - illisible : rien à lire (image, pièce jointe seule, format inconnu) : la réponse existe quand même.
export function lireReponse(source, { recu = new Date() } = {}) {
  const brut = enBrut(source);
  const { h } = couper(brut);
  const sujet = texteEnTete(h.subject).replace(/\s+/g, ' ').trim();
  const toutes = parties(brut);
  const lisibles = toutes.filter((p) => p.texte != null && !p.type.startsWith('message/'));
  const clair = lisibles.filter((p) => p.type !== 'text/html' && p.texte.trim());
  const riche = lisibles.filter((p) => p.type === 'text/html');
  const lire = (l, html) => sansCitation(entites((html ? texteHtml(l.map((p) => p.texte).join('\n')) : l.map((p) => p.texte).join('\n')).slice(0, 60_000)));
  let texte = clair.length ? lire(clair, false) : '';
  if (!texte && riche.length) texte = lire(riche, true);
  const pieces = toutes.filter((p) => p.jointe && p.nom).map((p) => p.nom.slice(0, 80));
  const plat = texte.replace(/<[^>\n]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const objet = objetStop(sujet);
  const arret = objet ? 'net' : demandeArret(texte);
  const { auto, absence } = automatique(h, sujet, texte, new Date(recu));
  return {
    sujet, texte: texte.slice(0, 4000), extrait: plat.slice(0, 1200), stop: arret === 'net', doute: arret === 'doute', refStop: objet?.ref || null,
    auto, absence, illisible: !plat, pieces, telephones: telephonesDans(texte), veut_appel: veutUnAppel(texte),
    de: adresseDans(h.from), id: identifiants(h['message-id'])[0] || null, fil: identifiants(`${h['in-reply-to'] || ''} ${h.references || ''}`),
  };
}

// ---------- Avis d'échec (e-mail non distribué) ----------
// Formats connus des grands hébergeurs, quand l'avis n'est pas au format standard (multipart/report).
const AVIS_CONNU = /address not found|adresse introuvable|message (?:non distribu[ée]|not delivered|bloqu[ée]|blocked)|your message (?:wasn['’]t|was not|couldn['’]t be|could not be) delivered|votre message n['’]a pas (?:[ée]t[ée]|pu [êe]tre) (?:distribu|remis|livr)|this is the mail system at host|this message was created automatically by mail delivery software|this is the qmail-send program|delivery has failed to these recipients|[ée]chec de la remise|la remise [àa] ces destinataires|undelivered mail returned to sender|delivery status notification \(failure\)/i;
const RETARD = /delivery status notification \(delay\)|action:\s*delayed|delivery (?:is |has been )?(?:incomplete|delayed)|will (?:be )?retr(?:y|ied)|no action is required|remise (?:retard[ée]e|en attente)|nouvelles? tentatives?|n['’]a pas encore [ée]t[ée] (?:remis|distribu)|temporary (?:problem|failure|error)/i;
const ADRESSES = /[a-z0-9][a-z0-9._%+-]*@[a-z0-9.-]+\.[a-z]{2,}/gi;

// Retourne null si le message n'a pas la forme d'un vrai avis d'échec ; sinon { echecs: [{ adresse, code }], retard, ids, texte }.
// ids : identifiants de messages cités (le nôtre y figure quand l'avis est authentique).
export function lireAvis(source) {
  const brut = enBrut(source);
  const { h } = couper(brut);
  const toutes = parties(brut);
  const decode = toutes.filter((p) => p.texte != null);
  const rapport = /^multipart\/report/i.test(h['content-type'] || '') && (/report-type="?delivery-status/i.test(h['content-type']) || decode.some((p) => p.type === 'message/delivery-status'));
  const texte = decode.filter((p) => p.type !== 'message/rfc822' && p.type !== 'text/rfc822-headers').map((p) => (p.type === 'text/html' ? texteHtml(p.texte) : p.texte)).join('\n');
  const sujet = texteEnTete(h.subject);
  if (!rapport && !AVIS_CONNU.test(`${sujet}\n${texte}`)) return null;
  const echecs = new Map();
  let retard = false;
  const statut = decode.filter((p) => p.type === 'message/delivery-status').map((p) => p.texte).join('\n\n');
  if (statut) {
    for (const bloc of statut.split(/\r?\n\s*\r?\n/)) {
      const lignes = bloc.replace(/\r?\n[ \t]+/g, ' ');
      const pour = [...lignes.matchAll(/^(?:final|original)-recipient:\s*(?:[^;\n]*;)?\s*<?([^\s<>;]+@[^\s<>;]+)>?/gim)].map((m) => m[1].toLowerCase());
      if (!pour.length) continue;
      const action = (lignes.match(/^action:\s*(\w+)/im) || [])[1]?.toLowerCase();
      const code = (lignes.match(/^status:\s*(\d\.\d{1,3}\.\d{1,3})/im) || [])[1] || (lignes.match(/\b5\d\d\b/) || [])[0] || '';
      // « failed » avec un code 4 : le serveur a renoncé après plusieurs jours d'essais, c'est bien un échec.
      if (action === 'delayed' || (action !== 'failed' && code.startsWith('4'))) { retard = true; continue; }
      if (action && action !== 'failed') continue;
      for (const a of pour) echecs.set(a, { adresse: a, code, detail: (lignes.match(/^diagnostic-code:\s*(.+)$/im) || [])[1]?.slice(0, 200) || '' });
    }
  } else if (RETARD.test(`${sujet}\n${texte}`)) retard = true;
  else {
    // Avis en texte libre : il faut un code d'erreur définitive (5.x.x ou 5xx).
    const debut = texte.split(/-{3,}[^\n]*(?:original|copy of|below|ci-dessous|return-path)/i)[0];
    const code = (debut.match(/\b5\.\d{1,3}\.\d{1,3}\b/) || debut.match(/\b55\d\b/) || [])[0] || '';
    for (const [a] of debut.matchAll(ADRESSES)) echecs.set(a.toLowerCase(), { adresse: a.toLowerCase(), code, detail: '' });
  }
  const tout = [brut, ...decode.map((p) => p.texte)].join('\n');
  return { echecs: [...echecs.values()], retard: retard && !echecs.size, ids: new Set(identifiants(tout)), texte: tout.toLowerCase() };
}
// Refus du message (filtre anti-spam, règle du serveur) et non adresse inexistante : inutile d'essayer une autre adresse.
export const refusDeFiltre = (e) => /^5\.7\./.test(e?.code || '') || /spam|blacklist|blocklist|blocked|reputation|policy/i.test(e?.detail || '');
