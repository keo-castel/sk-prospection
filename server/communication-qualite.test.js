// Qualité des posts de Zoé : chiffres simples, et relecture des défauts avant de proposer un post.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrondi, fraction, verifierPost } from './communication.js';

const BON = "Un devis envoyé, puis plus rien.\n\nLa plupart du temps, le client n'a pas dit non. Il a été pris par autre chose, il compare, il attend le bon moment. Et de votre côté, relancer passe toujours après le chantier en cours.\n\nSur près de 300 sites que nous avons analysés, 7 sur 10 n'affichent aucun avis client.\n\nUne relance polie, trois jours après, suffit souvent à rouvrir la discussion. Vous l'écrivez une fois, elle part ensuite toute seule.\n\nCombien de devis attendent une réponse chez vous en ce moment ?";
const CHIFFRES = { pct: [71, 34, 19] };

test('arrondi : formes lisibles des totaux', () => {
  assert.equal(arrondi(42), '42');
  assert.equal(arrondi(294), 'près de 300');
  assert.equal(arrondi(518), 'plus de 500');
  assert.equal(arrondi(1240), 'plus de 1200');
});

test('fraction : la forme simple la plus proche', () => {
  assert.equal(fraction(70), '7 sur 10');
  assert.equal(fraction(71), '7 sur 10');
  assert.equal(fraction(34), '1 sur 3');
  assert.equal(fraction(19), '1 sur 5');
  assert.equal(fraction(27), "plus d'1 sur 4");
  assert.equal(fraction(66), '2 sur 3');
  assert.equal(fraction(50), '1 sur 2');
  assert.equal(fraction(100), 'tous');
});

test('verifierPost : un post dans le ton du guide passe', () => {
  assert.deepEqual(verifierPost({ reseau: 'linkedin', texte: BON, hashtags: ['#artisans', '#TPE', '#PME'] }, CHIFFRES), []);
});

test('verifierPost : relève les défauts des anciens posts', () => {
  const t = "Sur 518 sites d'entreprises analysés cette semaine, 45 % n'affichent aucun avis client. 👇\n\n" + BON.slice(0, 500) + '\n\nÉcrivez-nous, nous regardons gratuitement.';
  const pb = verifierPost({ reseau: 'linkedin', texte: t, hashtags: ['#a', '#b', '#c', '#d'] }, CHIFFRES);
  for (const attendu of ['émojis', 'cette semaine', 'gratuit', 'question', '3 hashtags', '« 45 % »']) {
    assert.ok(pb.some((x) => x.includes(attendu)), `défaut attendu : ${attendu} — reçu : ${pb.join(' | ')}`);
  }
});

test('verifierPost : une fraction inventée est signalée, une juste ne l’est pas', () => {
  const faux = BON.replace('7 sur 10', '9 sur 10');
  assert.ok(verifierPost({ reseau: 'linkedin', texte: faux, hashtags: [] }, CHIFFRES).some((x) => x.includes('9 sur 10')));
  const juste = BON.replace('7 sur 10', '1 sur 3');
  assert.deepEqual(verifierPost({ reseau: 'linkedin', texte: juste, hashtags: [] }, CHIFFRES), []);
});

test('verifierPost : Instagram court, sans exigence de question', () => {
  assert.deepEqual(verifierPost({ reseau: 'instagram', texte: 'Vos chantiers terminés méritent mieux que le fond de votre téléphone. Une photo avant, une après, la ville en légende.', hashtags: ['#artisans'] }, CHIFFRES), []);
});
