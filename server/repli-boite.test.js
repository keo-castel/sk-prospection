// Message du QG à l'équipe : refusé par une boîte, il part de l'autre ; mais jamais deux fois si l'on ne sait pas s'il est parti.
// Boîtes factices, aucun envoi réel.
import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) delete process.env[k];
Object.assign(process.env, { SMTP_HOST: 'smtp.origine', SMTP_USER: 'origine@exemple.test', SMTP_PASS: 'x', SK_SMTP_HOST: 'smtp.sk', SK_SMTP_USER: 'sk@exemple.test', SK_SMTP_PASS: 'x' });
const nodemailer = (await import('nodemailer')).default;
const essais = []; let comportement = {};
nodemailer.createTransport = (c) => ({ use: () => {}, sendMail: async (m) => { essais.push(c.auth.user); return comportement[c.auth.user](m); } });
const { sendEmail } = await import('./mailer.js');
const refuse = () => { throw Object.assign(new Error('identifiants refusés'), { code: 'EAUTH' }); };
const coupe = (m) => { m.suivi.transmis = true; throw Object.assign(new Error('connexion coupée'), { code: 'ESOCKET' }); };
const envoyer = () => sendEmail({ to: 'equipe@exemple.test', subject: 'Alerte', text: 'Bonjour', interne: true });

test('première boîte refusée, seconde coupée après transmission : on ne sait pas, donc on ne réessaie pas', async () => {
  comportement = { 'sk@exemple.test': refuse, 'origine@exemple.test': coupe };
  await assert.rejects(envoyer(), (err) => err.incertain === true && /coupée/.test(err.message));
  assert.deepEqual(essais.splice(0), ['sk@exemple.test', 'origine@exemple.test']);
});

test('les deux boîtes refusent : la première erreur, et rien d\'incertain', async () => {
  comportement = { 'sk@exemple.test': refuse, 'origine@exemple.test': () => { throw new Error('autre raison'); } };
  await assert.rejects(envoyer(), (err) => !err.incertain && /identifiants/.test(err.message));
  essais.length = 0;
});

test('coupure sur la première : la seconde n\'est pas essayée', async () => {
  comportement = { 'sk@exemple.test': coupe, 'origine@exemple.test': () => ({ messageId: 'x' }) };
  await assert.rejects(envoyer(), (err) => err.incertain === true);
  assert.deepEqual(essais.splice(0), ['sk@exemple.test']);
});
