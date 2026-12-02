import { env } from './env.js';
// Envoi de SMS via Brevo (ex-Sendinblue), pour les entreprises sans e-mail mais avec un portable (artisans du BTP surtout).
// Type « marketing » : Brevo ajoute le numéro STOP officiel et n'envoie pas la nuit ni le dimanche.
export const smsConfigured = () => !!env('BREVO_API_KEY');

// 06 12 34 56 78 → +33612345678
export const toE164 = (tel) => `+33${(tel || '').replace(/\D/g, '').replace(/^0/, '')}`;

export async function sendSms({ to, content }) {
  if (!smsConfigured()) throw new Error('SMS non configurés : ajoute BREVO_API_KEY dans .env');
  const res = await fetch('https://api.brevo.com/v3/transactionalSMS/sms', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      // Nom d'expéditeur : 11 caractères alphanumériques au plus.
      sender: (process.env.SMS_SENDER || 'SKAutomat').replace(/[^A-Za-z0-9]/g, '').slice(0, 11),
      recipient: toE164(to),
      content,
      type: 'marketing',
    }),
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Brevo SMS : ${body.message || `erreur ${res.status}`}`);
  return { messageId: String(body.messageId || body.reference || '') };
}
