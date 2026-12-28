// Téléphone, dates et agenda : partagé par la page Appels, Suivi, la fiche entreprise et l'accueil.
export const telHref = (t) => `tel:${String(t || '').replace(/[^\d+]/g, '')}`;
export const smsHref = (t, corps) => `sms:${String(t || '').replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(corps)}`;

export const quand = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/(?:,| à)? (\d\d):(\d\d)$/, (_, h, m) => ` à ${+h} h${m === '00' ? '' : ` ${m}`}`);
export const heure = (iso) => { const d = new Date(iso); return `${d.getHours()} h${d.getMinutes() ? ` ${String(d.getMinutes()).padStart(2, '0')}` : ''}`; };

// Valeur d'un champ date-heure, à l'heure de l'appareil.
export const champ = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const JOURS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
// Dans n jours, à cette heure, jamais un week-end.
export const dans = (jours, h, base = new Date()) => {
  const d = new Date(base); d.setDate(d.getDate() + jours);
  while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1);
  d.setHours(h, 0, 0, 0);
  return d;
};
// Rappels en une touche. Le bouton dit le vrai jour : un vendredi, « demain » devient « Lundi ».
export const raccourcis = (base = new Date()) => {
  const demain = new Date(base); demain.setDate(demain.getDate() + 1);
  const nom = (d) => (d.toDateString() === demain.toDateString() ? 'Demain' : JOURS[d.getDay()]);
  const ouvre = ![0, 6].includes(base.getDay());
  const matin = dans(1, 9, base); const aprem = dans(1, 14, base);
  return [
    ...(ouvre && base.getHours() < 12 ? [["Aujourd'hui 14 h", dans(0, 14, base)]] : []),
    ...(ouvre && base.getHours() < 16 ? [["Aujourd'hui 17 h", dans(0, 17, base)]] : []),
    [`${nom(matin)} 9 h`, matin], [`${nom(aprem)} 14 h`, aprem],
    ['Dans 3 jours', dans(3, 10, base)], ['Dans une semaine', dans(7, 10, base)], ['Dans un mois', dans(30, 10, base)],
  ];
};

// Rendez-vous à ajouter à l'agenda (Google Agenda, une heure).
export const agenda = (p) => {
  const f = (d) => new Date(d).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `RDV ${p.nom}`, dates: `${f(p.rdv_le)}/${f(new Date(p.rdv_le).getTime() + 3600_000)}`, details: [p.telephone, p.ville, (p.appels || []).at(-1)?.notes].filter(Boolean).join('\n') });
  return `https://calendar.google.com/calendar/render?${q}`;
};
