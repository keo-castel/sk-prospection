// Dates à l'heure de Paris, jours fériés et jours ouvrés, quel que soit le fuseau du serveur.
// Heure locale (Europe/Paris par défaut), quel que soit le fuseau du serveur.
export function localParts(date, timeZone = 'Europe/Paris') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return {
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday),
    hour: +parts.hour + +parts.minute / 60,
    ymd: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

// Jours fériés français (AAAA-MM-JJ) : huit dates fixes, et trois qui suivent Pâques (calcul de Meeus).
const FERIES_FIXES = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'];
export function jourFerie(ymd) {
  if (FERIES_FIXES.includes(ymd.slice(5))) return true;
  const y = +ymd.slice(0, 4);
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  const paques = Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1);
  // Lundi de Pâques, Ascension, lundi de Pentecôte.
  return [1, 39, 50].some((j) => new Date(paques + j * 86400_000).toISOString().slice(0, 10) === ymd);
}

// Jour ouvré : du lundi au vendredi, hors jours fériés.
export function jourOuvre(ymd) {
  const jour = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return jour !== 0 && jour !== 6 && !jourFerie(ymd);
}
// n jours ouvrés plus tard (AAAA-MM-JJ).
export function apresJoursOuvres(ymd, n) {
  const d = new Date(`${ymd}T12:00:00Z`);
  let reste = n;
  while (reste > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (jourOuvre(d.toISOString().slice(0, 10))) reste -= 1;
  }
  return d.toISOString().slice(0, 10);
}
// Date et heure de Paris → instant précis (heure d'été comprise).
export function instant(ymd, heure = 9, minute = 0, timeZone = 'Europe/Paris') {
  const vise = Date.UTC(...ymd.split('-').map((x, i) => +x - (i === 1 ? 1 : 0)), heure, minute);
  const vu = localParts(new Date(vise), timeZone);
  const decalage = Date.UTC(...vu.ymd.split('-').map((x, i) => +x - (i === 1 ? 1 : 0)), 0, Math.round(vu.hour * 60)) - vise;
  return new Date(vise - decalage);
}
// Lundi de la semaine d'un jour (AAAA-MM-JJ).
export function lundiDe(ymd) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export const jourFr = (d, timeZone = 'Europe/Paris') => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone });
export const heureFr = (d, timeZone = 'Europe/Paris') => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone }).replace(':', ' h ');
