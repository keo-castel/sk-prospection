// Lecture des e-mails reçus : ce que la personne a écrit elle-même, demande d'arrêt, absence, numéro, avis d'échec.
// Aucun réseau. Tous les noms, adresses et numéros sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

let mailer; let courrier;
before(async () => { mailer = await import('./mailer.js'); courrier = await import('./courrier.js').catch(() => ({})); });

const OPT = "Si ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.";
const NOTRE = ['Bonjour,', "J'ai consulté le site d'Alphéa et je n'ai pas trouvé de demande de devis en ligne.", 'Bonne journée,', 'Kéo Castel', OPT];
const cite = NOTRE.map((l) => `> ${l}`).join('\n');
const nu = NOTRE.join('\n');
const courriel = (corps, { entetes = [], type = 'text/plain; charset=UTF-8', sujet = "Re: Le site d'Alphéa" } = {}) => Buffer.from(['From: contact@alphea-exemple.fr', `Subject: ${sujet}`, `Content-Type: ${type}`, ...entetes, '', corps].join('\r\n'), 'utf8');
const lire = (corps, o) => mailer.lireReponse(courriel(corps, o));

// ---------- Citation ----------
const OUI = 'Bonjour, oui cela nous intéresse, pouvez-vous me rappeler jeudi ?';
const CITATIONS = {
  'Gmail replié sur deux lignes': `${OUI}\n\nLe lun. 28 déc. 2026 à 10:12, Kéo Castel · SK Automation <\ncontact@sk-exemple.test> a écrit :\n\n${cite}`,
  'Gmail sur une ligne': `${OUI}\n\nLe lun. 28 déc. 2026 à 10:12, Kéo Castel <contact@sk-exemple.test> a écrit :\n${cite}`,
  'iPhone (attribution elle-même citée)': `${OUI}\n\nEnvoyé de mon iPhone\n\n> Le 28 déc. 2026 à 10:12, Kéo Castel <contact@sk-exemple.test> a écrit :\n> \n${cite}`,
  'Outlook, espace insécable': `${OUI}\n\nDe\u00a0: Kéo Castel <contact@sk-exemple.test>\nEnvoyé\u00a0: lundi 28 décembre 2026 10:12\nÀ\u00a0: contact@alphea-exemple.fr\nObjet\u00a0: Le site d'Alphéa\n\n${nu}`,
  'Outlook, en gras et trait': `${OUI}\n\n________________________________\n*De :* Kéo Castel <contact@sk-exemple.test>\n*Envoyé :* lundi 28 décembre 2026 10:12\n*À :* contact@alphea-exemple.fr\n*Objet :* Le site d'Alphéa\n\n${nu}`,
  "Message d'origine": `${OUI}\n\n-----Message d'origine-----\nDe : Kéo Castel\nObjet : Le site\n\n${nu}`,
  'Original Message': `${OUI}\n\n-------- Original Message --------\nSubject: Le site\n\n${nu}`,
  'Mail original (Free, SFR)': `${OUI}\n\n----- Mail original -----\nDe: "Kéo Castel" <contact@sk-exemple.test>\nÀ: contact@alphea-exemple.fr\n\n${nu}`,
  Thunderbird: `${OUI}\n\nLe 28/12/2026 à 10:12, Kéo Castel a écrit :\n${cite}`,
  'Roundcube': `${OUI}\n\nLe 2026-12-28 10:12, Kéo Castel a écrit :\n${nu}`,
  Anglais: `${OUI}\n\nOn Mon, Dec 28, 2026 at 10:12 AM Kéo Castel <contact@sk-exemple.test> wrote:\n\n${cite}`,
  'Anglais, date américaine': `${OUI}\n\nOn 12/28/26 10:12 AM, Kéo Castel wrote:\n${nu}`,
  'Orange (citation préfixée)': `${OUI}\n\n> Message du 28/12/26 10:12\n> De : "Kéo Castel" <contact@sk-exemple.test>\n> A : contact@alphea-exemple.fr\n> Objet : Le site d'Alphéa\n${cite}`,
  'Outlook mobile': `${OUI}\n\nObtenir Outlook pour iOS\n________________________________\nDe : Kéo Castel <contact@sk-exemple.test>\nEnvoyé : lundi 28 décembre 2026 10:12\nObjet : Le site\n\n${nu}`,
  'format inconnu, notre phrase de désinscription reste': `${OUI}\n\nKéo Castel, 28.12 :\n${OPT}`,
};
for (const [nom, corps] of Object.entries(CITATIONS)) {
  test(`citation retirée, et notre « stop » n'est pas pris pour le sien : ${nom}`, () => {
    const r = lire(corps);
    assert.equal(r.stop, false, r.extrait);
    assert.ok(r.extrait.startsWith(OUI), r.extrait);
    if (!/inconnu/.test(nom)) assert.equal(r.extrait, OUI);
    assert.ok(!r.doute);
  });
}

test('citation retirée dans un message HTML seul : Gmail, Outlook (style de plusieurs pages), texte écrit dessous', () => {
  const html = (b, tete = '') => `<html><head>${tete}</head><body>${b}</body></html>`;
  const o = { type: 'text/html; charset=UTF-8' };
  const bloc = `<blockquote class="gmail_quote"><div>${NOTRE.join('</div><div>')}</div></blockquote>`;
  const gmail = lire(html(`<div dir="ltr">${OUI}</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">Le lun. 28 déc. 2026 à 10:12, Kéo Castel &lt;<a href="mailto:contact@sk-exemple.test">contact@sk-exemple.test</a>&gt; a écrit&nbsp;:<br></div>${bloc}</div>`), o);
  assert.equal(gmail.extrait, OUI);
  assert.equal(gmail.stop, false);
  const outlook = lire(html(`<p>${OUI}</p><div id="divRplyFwdMsg"><b>De&nbsp;:</b> Kéo Castel<br><b>Envoyé&nbsp;:</b> lundi<br><b>Objet&nbsp;:</b> Le site</div><div>${NOTRE.join('<br>')}</div>`, `<style>${'p.MsoNormal{margin:0;font-size:11pt} '.repeat(900)}</style>`), o);
  assert.equal(outlook.extrait, OUI, 'le texte est après 30 000 caractères de style');
  assert.equal(outlook.stop, false);
  const dessous = lire(html(`<div>Le 28/12/2026 à 10:12, Kéo Castel a écrit&nbsp;:</div>${bloc}<p>${OUI}</p>`), o);
  assert.equal(dessous.extrait, OUI, 'réponse écrite sous la citation');
});

test('réponse écrite sous la citation ou entre deux citations : elle est lue', () => {
  assert.equal(lire(`Le 28/12/2026 à 10:12, Kéo Castel a écrit :\n${cite}\n\n${OUI}`).extrait, OUI);
  assert.equal(lire(`> Avez-vous un site ?\nNon, pas encore.\n> Voulez-vous un aperçu ?\nOui, avec plaisir.`).extrait, 'Non, pas encore. Oui, avec plaisir.');
});

test('réponse collée à la phrase « Le … a écrit : » : elle est gardée', () => {
  const t = 'On peut se voir le 12 ?';
  assert.equal(lire(`${t}\nLe lun. 28 déc. 2026 à 10:12, Kéo Castel <\ncontact@sk-exemple.test> a écrit :\n${cite}`).extrait, t);
});

test('une phrase ordinaire qui ressemble à une citation ne coupe pas la réponse', () => {
  const t = "Bonjour,\nLe 12 mars mon associé vous a écrit au sujet de nos chantiers.\nDisponible\nDe : 14 h\nVoilà, à bientôt.";
  assert.match(lire(t).extrait, /à bientôt/);
});

// ---------- Demande d'arrêt ----------
test('« stop » écrit par la personne, court ou en tête : arrêt immédiat', () => {
  for (const t of ['STOP', 'Stop.', 'stop merci', 'Stop svp', 'Non merci, stop', 'Bonjour,\nStop\nCordialement\nPaul Exemple\nTél : 01 23 45 67 89', 'Stop.\n\nMais comment avez-vous eu mon adresse ? Je vais en parler à mon avocat, je reçois trop de courriers de ce genre.',
    'Stop\n\nEnvoyé de mon iPhone', 'Désinscription svp', 'Merci de ne plus nous solliciter.', 'Pas intéressée, merci.', 'Merci de me retirer de votre liste', 'Ne me contactez plus', 'Merci de ne plus me contacter par mail',
    'Merci de ne plus me contacter, sinon je ferai un signalement à la CNIL.', 'Arrêtez de m\'écrire !', 'Bonjour, merci de supprimer mon adresse. Supprimez-moi de votre liste.', 'Nous ne sommes pas intéressés par votre proposition, bonne journée.']) {
    assert.equal(lire(`${t}\n\nLe 28/12/2026 à 10:12, Kéo Castel a écrit :\n${cite}`).stop, true, t);
  }
});

test('refus ou « stop » dans un texte nuancé : jamais classé tout seul en arrêt', () => {
  for (const t of ["Pas intéressé par un nouveau site, mais avez-vous un outil pour nos devis ?", 'Merci de ne pas me contacter par téléphone, je préfère les e-mails.', 'Stop au téléphone, écrivez-moi plutôt.',
    "Merci de ne pas me contacter avant le 15 janvier, nous sommes en inventaire.", "Pas intéressé pour le moment, revenez vers moi en mars.",
    "Nous avions dit stop à notre ancien prestataire parce que ses délais étaient trop longs et que rien n'avançait sur nos chantiers en cours."]) {
    const r = lire(t);
    assert.equal(r.stop, false, t);
    assert.equal(r.doute, true, t);
  }
  assert.equal(lire('Nous travaillons non-stop cette semaine, rappelez lundi.').doute, false);
});

test('bouton « Se désabonner » : objet seul, avec la référence de la fiche', () => {
  const r = lire('', { sujet: 'STOP-1a2b3c4d' });
  assert.equal(r.stop, true);
  assert.equal(r.refStop, '1a2b3c4d');
  assert.equal(lire('', { sujet: 'Stop' }).stop, true);
  assert.equal(lire('Bonjour, appelez-moi.', { sujet: 'Non-stop' }).stop, false);
});

// ---------- Texte illisible, encodages ----------
test('réponse sans texte lisible : signalée, avec le nom des pièces jointes', () => {
  const corps = ['--b', 'Content-Type: text/plain; charset=UTF-8', '', '', '--b', 'Content-Type: application/pdf; name="demande.pdf"', 'Content-Disposition: attachment; filename="demande.pdf"', 'Content-Transfer-Encoding: base64', '', 'JVBERi0=', '--b--'].join('\r\n');
  const r = lire(corps, { type: 'multipart/mixed; boundary=b' });
  assert.equal(r.illisible, true);
  assert.deepEqual(r.pieces, ['demande.pdf']);
});

test('jeu de caractères de Windows : apostrophes et « œ » lisibles ; objet en plusieurs morceaux', () => {
  const brut = Buffer.concat([Buffer.from('From: a@b.fr\r\nSubject: =?UTF-8?Q?Re:_Votre_aper=C3?= =?UTF-8?Q?=A7u?=\r\nContent-Type: text/plain; charset=windows-1252\r\n\r\n', 'latin1'), Buffer.from('J\x92ai jet\xe9 un \x9cil, merci de ne plus m\x92\xe9crire.', 'latin1')]);
  const r = mailer.lireReponse(brut);
  assert.equal(r.extrait, 'J’ai jeté un œil, merci de ne plus m’écrire.');
  assert.equal(r.stop, true);
  assert.equal(r.sujet, 'Re: Votre aperçu');
});

// ---------- Absence ----------
const recu = new Date('2026-12-28T10:00:00Z');
const absence = (corps, o = {}) => courrier.lireReponse(courriel(corps, o), { recu });
test('absence : avec ou sans en-tête, la date de retour est lue', () => {
  const cas = [
    ["Je suis absent jusqu'au 4 janvier inclus. En cas d'urgence, contactez-nous au 01 23 45 67 89.", '2027-01-05'],
    ['Nos bureaux sont fermés du 24 décembre au 3 janvier. Bonnes fêtes !', '2027-01-04'],
    ['Actuellement en congés, je serai de retour le lundi 11 janvier 2027.', '2027-01-11'],
    ["Bonjour, je suis en congés jusqu'au 05/01/2027. Je prendrai connaissance de votre message à mon retour.", '2027-01-06'],
    ["À partir du 24 décembre, l'entreprise est fermée. Réouverture le 4 janvier.", '2027-01-04'],
    ["Je suis absent jusqu'au 15.", '2027-01-18'],
    ['Je suis absente pour le moment.', null],
    ["Je suis absent jusqu'au 31 février.", null],
  ];
  for (const [t, retour] of cas) {
    for (const o of [{ sujet: 'Réponse automatique : Le site', entetes: ['Auto-Submitted: auto-replied'] }, { sujet: 'Re: Le site' }]) {
      const r = absence(t, o);
      assert.equal(r.auto, true, t);
      assert.deepEqual(r.absence, { retour }, t);
      assert.equal(r.stop, false);
    }
  }
});

test('une vraie réponse qui parle de congés reste une réponse', () => {
  for (const t of ["Oui, votre proposition m'intéresse, mais je suis en congés jusqu'au 5 janvier : rappelez-moi ensuite.", 'Bonjour, nous sommes fermés le lundi, pouvez-vous nous envoyer un devis ?']) {
    assert.equal(absence(t).auto, false, t);
  }
});

test('accusé de réception et lettre d\'information : ni réponse, ni absence', () => {
  const a = absence('Nous avons bien reçu votre message et reviendrons vers vous dans les meilleurs délais.');
  assert.equal(a.auto, true);
  assert.equal(a.absence, null);
  const l = absence('Nos offres de janvier', { sujet: 'Les offres de janvier', entetes: ['List-Unsubscribe: <mailto:x@alphea-exemple.fr>'] });
  assert.equal(l.auto, true);
  assert.equal(l.absence, null);
});

// ---------- Téléphone ----------
test('numéro laissé dans la réponse : repris, portable d\'abord', () => {
  const r = lire('Bonjour, appelez-moi au 06.12.34.56.78, je suis disponible le matin.\n\nPaul Exemple\nStandard : +33 (0)1 23 45 67 89\nSIRET 123 456 789 00012');
  assert.deepEqual(r.telephones, ['06 12 34 56 78', '01 23 45 67 89']);
  assert.equal(r.veut_appel, true);
  assert.equal(lire("Pas besoin de m'appeler, envoyez-moi un exemple.").veut_appel, false);
});

// ---------- Avis d'échec ----------
const NOTRE_ID = '<0a1b2c@sk-exemple.test>';
const rapport = ({ action = 'failed', statut = '5.1.1', a = 'contact@alphea-exemple.fr', id = NOTRE_ID } = {}) => Buffer.from([
  'From: MAILER-DAEMON@mx.exemple.test', 'Subject: Undelivered Mail Returned to Sender', 'Content-Type: multipart/report; report-type=delivery-status; boundary="r"', '',
  '--r', 'Content-Type: text/plain; charset=UTF-8', '', `This is the mail system at host mx.exemple.test.\n\n<${a}>: host mx refused`, '--r', 'Content-Type: message/delivery-status', '',
  'Reporting-MTA: dns; mx.exemple.test', '', `Final-Recipient: rfc822; ${a}`, `Action: ${action}`, `Status: ${statut}`, 'Diagnostic-Code: smtp; 550 5.1.1 user unknown', '--r', 'Content-Type: text/rfc822-headers', '', 'From: contact@sk-exemple.test', `To: ${a}`, `Message-ID: ${id}`, '--r--'].join('\r\n'));
test('avis d\'échec : vrai rapport, simple retard, faux avis', () => {
  const vrai = courrier.lireAvis(rapport());
  assert.deepEqual(vrai.echecs.map((e) => [e.adresse, e.code]), [['contact@alphea-exemple.fr', '5.1.1']]);
  assert.ok(vrai.ids.has(NOTRE_ID));
  const retard = courrier.lireAvis(rapport({ action: 'delayed', statut: '4.4.1' }));
  assert.deepEqual(retard.echecs, []);
  assert.equal(retard.retard, true);
  assert.equal(courrier.lireAvis(courriel('Bonjour, voici la liste : contact@alphea-exemple.fr, contact@betaline-exemple.fr', { sujet: 'Information' })), null, 'un message ordinaire de postmaster@ n\'est pas un avis');
  const gmail = courrier.lireAvis(courriel('Address not found\nYour message wasn\'t delivered to contact@alphea-exemple.fr because the address couldn\'t be found.\nThe response was: 550 5.1.1 The email account does not exist', { sujet: 'Delivery Status Notification (Failure)' }));
  assert.equal(gmail.echecs[0].adresse, 'contact@alphea-exemple.fr');
  assert.equal(gmail.echecs[0].code, '5.1.1');
});
