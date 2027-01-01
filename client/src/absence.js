// Depuis quand n'a-t-on pas ouvert le QG sur cet appareil ? Après quelques heures d'absence, l'accueil dit ce qui s'est
// passé entre-temps ; la phrase reste une heure, puis laisse la place.
const VU = 'qg-vu'; const RETOUR = 'qg-retour';
export const ABSENCE = 4 * 3600_000;
const AFFICHE = 3600_000;

// Appelé à chaque lecture de l'état, onglet visible. Rend la date de la visite d'avant (ISO), ou null.
export function noterVisite(now = Date.now(), ou = globalThis.localStorage) {
  try {
    const vu = +ou.getItem(VU) || 0; ou.setItem(VU, String(now));
    if (vu && now - vu > ABSENCE) ou.setItem(RETOUR, JSON.stringify({ avant: vu, le: now }));
    const r = JSON.parse(ou.getItem(RETOUR));
    return r && now - r.le < AFFICHE ? new Date(r.avant).toISOString() : null;
  } catch { return null; } // navigation privée
}

const minuit = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
// « 9 h 05 » le jour même, « hier, 18 h 12 », « mardi, 18 h 12 » dans la semaine, sinon « le 24 décembre ».
export function dire(iso, now = new Date()) {
  const d = new Date(iso); const jours = Math.round((minuit(now) - minuit(d)) / 86400_000);
  const h = `${d.getHours()} h${d.getMinutes() ? ` ${String(d.getMinutes()).padStart(2, '0')}` : ''}`;
  if (jours <= 0) return h;
  if (jours === 1) return `hier, ${h}`;
  return jours < 7 ? `${d.toLocaleDateString('fr-FR', { weekday: 'long' })}, ${h}` : `le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
}

const s = (n) => (n > 1 ? 's' : '');
// La phrase, ou null quand il ne s'est rien passé.
export function resume(a, now = new Date()) {
  if (!a) return null;
  const L = [
    a.reponses && `${a.reponses} réponse${s(a.reponses)} reçue${s(a.reponses)}`,
    a.rdv && `${a.rdv} rendez-vous noté${s(a.rdv)}`,
    a.messages && `${a.messages} message${s(a.messages)} parti${s(a.messages)}`,
  ].filter(Boolean);
  return L.length ? `Depuis ${dire(a.depuis, now)} : ${L.join(', ').replace(/, ([^,]*)$/, ' et $1')}.` : null;
}
