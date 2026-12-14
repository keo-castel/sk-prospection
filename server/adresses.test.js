import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estPrestataire, memeEntreprise, domaineRecoitMails, garderJoignables, viderCacheDns } from './adresses.js';
import { rankEmails } from './site.js';
import { validateMessage } from './rules.js';

// Faux DNS : domaines connus seulement.
const erreur = (code) => Object.assign(new Error(code), { code });
const fauxDns = (zones) => ({
  resolveMx: async (d) => { const z = zones[d]; if (!z) throw erreur('ENOTFOUND'); if (!z.mx) throw erreur('ENODATA'); return z.mx; },
  resolve4: async (d) => { const z = zones[d]; if (!z) throw erreur('ENOTFOUND'); if (!z.a) throw erreur('ENODATA'); return z.a; },
  resolve6: async (d) => { const z = zones[d]; if (!z) throw erreur('ENOTFOUND'); throw erreur('ENODATA'); },
});
const zones = {
  'gmail.com': { mx: [{ exchange: 'gmail-smtp-in.l.google.com', priority: 5 }] },
  'immo-pierreval.com': { mx: [{ exchange: 'mx.immo-pierreval.com', priority: 10 }] },
  'sans-mx.fr': { a: ['192.0.2.1'] },
  'mx-nul.fr': { mx: [{ exchange: '', priority: 0 }] },
};

test('domaine inexistant : ne reçoit pas d\'e-mails (le rebond de Pierreval)', async () => {
  viderCacheDns();
  const dns = fauxDns(zones);
  assert.equal(await domaineRecoitMails('medimoconso.fr', dns), false);
  assert.equal(await domaineRecoitMails('immo-pierreval.com', dns), true);
  assert.equal(await domaineRecoitMails('sans-mx.fr', dns), true, 'sans MX, le serveur se rabat sur l\'adresse du domaine');
  assert.equal(await domaineRecoitMails('mx-nul.fr', dns), false, 'MX nul : le domaine refuse les e-mails');
});

test('DNS en panne (tout « introuvable ») : on ne bloque rien', async () => {
  viderCacheDns();
  const dnsCasse = fauxDns({});
  assert.equal(await domaineRecoitMails('medimoconso.fr', dnsCasse), null);
  assert.deepEqual(await garderJoignables(['contact@medimoconso.fr'], dnsCasse), ['contact@medimoconso.fr']);
  const timeout = { resolveMx: async () => { throw erreur('ETIMEOUT'); } };
  assert.equal(await domaineRecoitMails('lent.fr', timeout), null);
});

test('chasse : l\'adresse au domaine inexistant est retirée, la suivante prend sa place', async () => {
  viderCacheDns();
  const dns = fauxDns(zones);
  assert.deepEqual(await garderJoignables(['contact@medimoconso.fr', 'agence@immo-pierreval.com'], dns), ['agence@immo-pierreval.com']);
});

test('adresses de prestataires du site : jamais retenues', () => {
  assert.ok(estPrestataire('service@linkeo.com'));
  assert.ok(estPrestataire('contact@la-boite-immo.com'));
  assert.ok(estPrestataire('support@mail.ovh.net'));
  assert.ok(!estPrestataire('contact@dupont-batiment.fr'));
  assert.deepEqual(rankEmails(['service@linkeo.com', 'contact@terrassement-tpa.fr'], 'terrassement-tpa.fr'), ['contact@terrassement-tpa.fr']);
  assert.deepEqual(rankEmails(['service@linkeo.com'], 'groupelocarim.com'), []);
});

test('même entreprise : domaine, sous-domaine ou même marque', () => {
  assert.ok(memeEntreprise('contact@francedebosselage.fr', 'francedebosselage.com'));
  assert.ok(memeEntreprise('didier@pointclim.fr', 'fev-pointclim.fr'));
  assert.ok(memeEntreprise('info@eric-mey.com', 'groupeericmey.com'));
  assert.ok(memeEntreprise('a@agence.dupont.fr', 'dupont.fr'));
  assert.ok(!memeEntreprise('contact@toulouseimmo9.com', 'bordeauximmo9.com'));
  assert.ok(!memeEntreprise('contact@medimoconso.fr', 'immo-pierreval.com'));
});

const sender = { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Fondateur', telephone: '06 00 00 00 00', site: '' };
const corps = `Bonjour,\n\nJ'ai regardé le site de Pierreval et ses agences. ${'Un texte assez long pour passer la règle de longueur du validateur. '.repeat(5)}\n\nKéo Castel\n\nSi vous ne souhaitez plus recevoir de message, répondez STOP.`;

test('validateur : prestataire et médiateur bloquants, adresse hors du site à confirmer', () => {
  const p = { nom: 'Pierreval', site: 'https://www.immo-pierreval.com/', email_source: 'site' };
  const prest = validateMessage({ objet: 'Vos agences', corps }, { ...p, email: 'service@linkeo.com' }, { sender });
  assert.equal(prest.ok, false);
  assert.match(prest.errors.join(), /prestataire/);
  const mediateur = validateMessage({ objet: 'Vos agences', corps }, { ...p, email: 'contact@medimoconso.fr' }, { sender });
  assert.equal(mediateur.ok, false);
  assert.match(mediateur.fermes.join(), /médiateur/, 'adresse du médiateur cité dans les mentions légales : jamais');
  const hors = validateMessage({ objet: 'Vos agences', corps }, { ...p, email: 'contact@autre-groupe-exemple.fr' }, { sender });
  assert.equal(hors.ok, false, 'autre domaine : bloqué tant que ce n\'est pas confirmé');
  assert.deepEqual(hors.derogeables, ['domaine_email']);
  const bon = validateMessage({ objet: 'Vos agences', corps }, { ...p, email: 'contact@immo-pierreval.com' }, { sender });
  assert.ok(!bon.errors.some((w) => /hors du site/.test(w)));
  const saisie = validateMessage({ objet: 'Vos agences', corps }, { ...p, email: 'm.lebris@autre.fr', email_source: 'manuel' }, { sender });
  assert.ok(!saisie.errors.some((w) => /hors du site/.test(w)), 'adresse saisie à la main : rien à confirmer');
});
