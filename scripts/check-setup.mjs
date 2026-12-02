// Vérifie les connexions sans afficher aucune clé : node scripts/check-setup.mjs
import 'dotenv/config';
import { aiInfo, generateJSON } from '../server/ai/providers.js';
import { smtpConfigured, imapConfigured, verifySmtp } from '../server/mailer.js';
import { searchConfigured, refreshQuota } from '../server/websearch.js';
import { smsConfigured } from '../server/sms.js';

const ok = (m) => console.log(`✓ ${m}`);
const ko = (m) => console.log(`✕ ${m}`);
const info = (m) => console.log(`· ${m}`);

const ai = aiInfo();
if (!ai.configured) info(`IA : ${ai.keyName} manquante (les modèles de messages seront utilisés)`);
else {
  try {
    const r = await generateJSON({ system: 'Réponds en JSON.', prompt: 'Dis bonjour en un mot.', schema: { type: 'object', properties: { mot: { type: 'string' } }, required: ['mot'] } });
    ok(`IA ${ai.label} (${ai.model}) répond : « ${r.mot} »`);
  } catch (err) { ko(`IA ${ai.label} : ${err.message}`); }
}

try {
  const r = await fetch('https://recherche-entreprises.api.gouv.fr/search?q=renault&per_page=1');
  r.ok ? ok('Annuaire des entreprises joignable') : ko(`Annuaire des entreprises : ${r.status}`);
} catch (err) { ko(`Annuaire des entreprises : ${err.message}`); }

if (searchConfigured()) {
  const q = await refreshQuota();
  q.limit != null ? ok(`Tavily : ${q.used} / ${q.limit} recherches ce mois-ci`) : ko('Tavily : clé refusée ou injoignable');
} else info('Tavily : pas de clé (recherche de sites par l\'IA, profils LinkedIn non cherchés)');

if (smtpConfigured()) {
  try { await verifySmtp(); ok(`Boîte d'envoi : connexion OK (${process.env.SMTP_HOST})`); } catch (err) { ko(`Boîte d'envoi : ${err.message}`); }
} else ko("Boîte d'envoi : SMTP_HOST, SMTP_USER, SMTP_PASS manquants (rien ne pourra partir)");

imapConfigured() ? ok('Lecture des réponses : IMAP configuré') : info('Lecture des réponses : IMAP non configuré (réponses à saisir à la main)');
smsConfigured() ? ok('SMS : Brevo configuré') : info('SMS : non configuré (optionnel)');
