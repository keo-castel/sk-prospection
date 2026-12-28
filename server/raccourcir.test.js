import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SKP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'raccourcir-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY']) delete process.env[k];
const db = await import('./db.js');
const { tropLong, executer } = await import('./raccourcir.js');
const { motsDuCoeur } = await import('./resultats.js');
const { buildMessage, DEFAULT_SENDER, OPT_OUT, signature } = await import('./rules.js');

const SENDER = { ...DEFAULT_SENDER, nom: 'Alix Morel', societe: 'SK Automation' };
const texte = (coeur) => ['Bonjour Camille EXEMPLE,', coeur, `Bonne journée,\n${signature(SENDER)}`, OPT_OUT].join('\n\n');
const COURT = "J'ai regardé le site de Plomberie Exemplaire et vos chantiers de salles de bain à Vernon.\n\nIl semble qu'on ne puisse pas y demander un devis en ligne. Un formulaire court avec photos vous ferait gagner des demandes le soir et le week-end.\n\nVoulez-vous que je vous envoie un aperçu de ce que cela donnerait pour vous ?";
const LONG = `${COURT}\n\n${'Nous créons des sites clairs, rapides et faciles à lire sur un téléphone. '.repeat(8)}`;
let id = 0;
const fiche = (x = {}) => {
  id += 1;
  const message = texte(x.coeur || LONG);
  return db.store().pInsert({ nom: 'Plomberie Exemplaire', siren: String(900000000 + id), secteur: 'plomberie', ville: 'Vernon', code_postal: '27200', statut: 'approuve', canal: 'email', email: `contact@plomberie-exemplaire${id}.fr`, email_source: 'manuel',
    besoins: ['pas_devis_en_ligne'], dirigeant: { prenom: 'Camille', nom: 'EXEMPLE' }, objet: 'Le site de Plomberie Exemplaire', message, message_ia: message, score: 50, ...x });
};
const ia = (coeur = COURT) => async () => ({ objet: 'Vos demandes de devis', corps: texte(coeur), sms: 'Bonjour', accroche_detail: null, ia: true });

before(async () => { await db.updateSettings({ sender: SENDER }); });

test('seuls les messages longs, écrits par le QG et encore en file sont concernés', async () => {
  const ok = await fiche();
  assert.equal(tropLong(ok, SENDER), true);
  assert.equal(tropLong({ ...ok, message: `${ok.message} Retouché.` }, SENDER), false, 'texte retouché à la main');
  assert.equal(tropLong({ ...ok, date_envoi: new Date().toISOString() }, SENDER), false, 'déjà parti');
  assert.equal(tropLong({ ...ok, statut: 'a_valider' }, SENDER), false);
  assert.equal(tropLong({ ...ok, message: texte(COURT), message_ia: texte(COURT) }, SENDER), false, 'déjà court');
  assert.equal(tropLong({ ...ok, raccourci_le: '2027-01-04' }, SENDER), false, 'déjà fait');
  await db.updateProspect(ok.id, { statut: 'ecarte' });
});

test('le message court remplace le long, qui reste gardé sur la fiche', async () => {
  const p = await fiche();
  const r = await executer({ ecrire: ia() });
  assert.deepEqual([r.courts, r.gardes, r.reste], [1, 0, 0]);
  const f = await db.getProspect(p.id);
  assert.equal(f.statut, 'approuve');
  assert.ok(motsDuCoeur(f.message) < 70);
  assert.equal(f.message, f.message_ia);
  assert.equal(f.message_long.message, p.message);
  assert.equal((await executer({ ecrire: ia() })).courts, 0, 'une seule fois');
});

test("un nouveau texte refusé par les contrôles, ou pas plus court, laisse l'ancien", async () => {
  const a = await fiche(); const b = await fiche();
  let k = 0;
  const r = await executer({ ecrire: async () => { k += 1; return (k === 1 ? ia("Cliquez ici !! C'est gratuit pour Plomberie Exemplaire.") : ia(LONG))(); } });
  assert.deepEqual([r.courts, r.gardes], [0, 2]);
  for (const p of [a, b]) { const f = await db.getProspect(p.id); assert.equal(f.message, p.message); assert.ok(f.raccourci_le); }
});

test("IA en panne ou budget atteint : on s'arrête, aucun modèle type ne remplace un message", async () => {
  const p = await fiche();
  const r = await executer({ ecrire: async () => ({ ...buildMessage(p, SENDER), ia: false, ia_erreur: 'budget atteint' }) });
  assert.equal(r.panne, 'budget atteint');
  assert.equal(r.reste, 0, 'pas de nouvel essai en boucle');
  assert.equal((await db.getProspect(p.id)).message, p.message);
  await db.updateProspect(p.id, { statut: 'ecarte' });
});

test('message parti ou retouché pendant la réécriture : on ne touche plus à rien', async () => {
  const p = await fiche();
  const r = await executer({ ecrire: async () => { await db.updateProspect(p.id, { statut: 'envoye', date_envoi: new Date().toISOString() }); return ia()(); } });
  assert.equal(r.courts, 0);
  assert.equal((await db.getProspect(p.id)).message, p.message);
});
