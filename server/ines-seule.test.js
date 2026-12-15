// Inès tranche seule sur les messages à valider (réglage par défaut) : corriger, passer au téléphone ou écarter,
// sans te poser de question. Sans réseau : l'API Claude est simulée, stockage en mémoire. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-exemple.test';
process.env.SMTP_PASS = 'mdp-de-test-ines';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'TAVILY_API_KEY', 'GEMINI_API_KEY', 'BREVO_API_KEY', 'URL',
  'CLAUDE_MODEL', 'CLAUDE_EFFORT', 'CLAUDE_MODEL_RAPIDE', 'CLAUDE_MODEL_STANDARD', 'CLAUDE_MODEL_EXPERT']) delete process.env[k];
process.env.AI_PROVIDER = 'claude';
process.env.ANTHROPIC_API_KEY = 'cle-de-test';

// Fausse relecture : le verdict (et le texte corrigé) que renverra l'IA au prochain appel.
const requetes = [];
let verdict = null;
const reel = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url instanceof Request ? url.url : url);
  if (!u.startsWith('https://api.anthropic.com/v1/messages')) throw new Error(`réseau coupé dans les tests : ${u}`);
  const corps = JSON.parse(init.body || (url instanceof Request ? await url.text() : '{}'));
  requetes.push(corps);
  const v = typeof verdict === 'function' ? verdict(corps) : verdict;
  return new Response(JSON.stringify({
    id: 'msg_test', type: 'message', role: 'assistant', model: corps.model, stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'text', text: JSON.stringify(v) }], usage: { input_tokens: 1200, output_tokens: 200 },
  }), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } });
};
test.after(() => { globalThis.fetch = reel; });

let db; let ines; let adresses;
const SENDER = { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Co-Fondateur', email: 'keo@sk-exemple.test' };
const OPT = "Si ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.";
const msg = (nom, salut = 'Bonjour,') => [
  salut,
  `J'ai consulté le site de ${nom} : vos réalisations sont nombreuses et bien présentées, mais je n'ai pas trouvé de moyen de demander un devis en ligne, ce qui oblige vos clients à appeler aux heures d'ouverture.`,
  "Chez SK Automation, nous mettons en place un formulaire de demande de devis relié à votre boîte e-mail, avec un accusé de réception envoyé automatiquement au client, pour qu'aucune demande ne se perde.",
  'Seriez-vous disponible pour en parler 15 minutes au téléphone, quand cela vous arrange ?',
  `Bonne journée,\nKéo Castel\nCo-Fondateur · SK Automation`,
  OPT,
].join('\n\n');
const fiche = (nom, extra = {}) => ({ nom, ville: 'Rouen', canal: 'email', statut: 'a_valider', score: 70, email_source: 'site', objet: `Les demandes de devis chez ${nom}`, message: msg(nom), ...extra });
const ok = (p) => ({ verdict: 'ok', raison: 'Sans risque', objet_corrige: p.objet, corps_corrige: p.message });

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  ines = await import('./ines.js');
  adresses = await import('./adresses.js');
  await db.updateSettings({ sender: SENDER, warmup: false });
});

test('relecture : Inès décide seule (pas de verdict « demander »), consigne en conséquence', async () => {
  const p = await db.addProspect(fiche('Menuiserie Alvaro', { email: 'contact@menuiserie-alvaro.test', site: 'https://menuiserie-alvaro.test', audit: { domain: 'menuiserie-alvaro.test', excerpt: 'Menuiserie Alvaro, réalisations' } }));
  verdict = ok(p);
  assert.equal(await ines.revoirMessages(5), 1);
  const req = requetes.at(-1);
  assert.equal(req.model, 'claude-haiku-5-5');
  assert.deepEqual(req.output_config.format.schema.properties.verdict.enum, ['ok', 'corriger', 'telephoner', 'ecarter']);
  assert.match(req.system[0]?.text || req.system, /tu décides seule/);
  const a = await db.getProspect(p.id);
  assert.equal(a.statut, 'approuve');
  assert.equal(a.approuve_par, 'Inès');
  await db.deleteProspect(p.id);
});

test('« telephoner » : au téléphone avec un numéro, écartée sans ; « ecarter » : écartée même avec un numéro', async () => {
  const tel = await db.addProspect(fiche('Couverture Bastide', { email: 'contact@couverture-bastide.test', telephone: '02 35 00 00 11', score: 90 }));
  const sans = await db.addProspect(fiche('Couverture Dorval', { email: 'contact@couverture-dorval.test', score: 89 }));
  const autre = await db.addProspect(fiche('Plomberie Ferrand', { email: 'contact@plomberie-ferrand.test', telephone: '02 35 00 00 12', score: 88 }));
  verdict = (req) => {
    const texte = JSON.stringify(req.messages);
    if (texte.includes('Plomberie Ferrand')) return { verdict: 'ecarter', raison: "L'extrait décrit une autre entreprise.", objet_corrige: '', corps_corrige: '' };
    return { verdict: 'telephoner', raison: "L'adresse n'est pas sûrement la sienne.", objet_corrige: '', corps_corrige: '' };
  };
  await ines.revoirMessages(5);
  assert.equal((await db.getProspect(tel.id)).statut, 'a_appeler');
  const s = await db.getProspect(sans.id);
  assert.equal(s.statut, 'ecarte');
  assert.match(s.raison_ecart, /Écarté par Inès : L'adresse n'est pas sûrement la sienne/);
  const e = await db.getProspect(autre.id);
  assert.equal(e.statut, 'ecarte', 'autre entreprise : on ne l\'appelle pas non plus');
  assert.equal((await ines.questionsOuvertes()).length, 0, 'aucune question');
  for (const x of [tel, sans, autre]) await db.deleteProspect(x.id);
});

test('correction qui ne passe pas le contrôle : texte type conforme, approuvé, sans question', async () => {
  const p = await db.addProspect(fiche('Électricité Garnier', { email: 'contact@electricite-garnier.test', site: 'https://electricite-garnier.test', audit: { domain: 'electricite-garnier.test', excerpt: 'Électricité Garnier' } }));
  // La correction proposée tutoie : le contrôle la refuse, Inès prend le texte type.
  verdict = { verdict: 'corriger', raison: 'Supposition retirée.', objet_corrige: p.objet, corps_corrige: p.message.replace('Seriez-vous disponible', 'Es-tu disponible').replace('vos clients', 'tes clients') };
  await ines.revoirMessages(5);
  const a = await db.getProspect(p.id);
  assert.equal(a.statut, 'approuve');
  assert.doesNotMatch(a.message, /\btu\b|\btes\b/i);
  assert.match(a.historique.at(-1).action, /texte type/);
  assert.equal((await ines.questionsOuvertes()).length, 0);
  await db.deleteProspect(p.id);
});

test('adresse trouvée sur son site mais sur un autre domaine : la relecture juge si c\'est la même entreprise ; domaine sans e-mails écarté', async () => {
  // Domaines inventés : on répond à la place du DNS (le résultat est gardé en cache).
  await adresses.domaineRecoitMails('pm-services.test', { resolveMx: async () => [{ exchange: 'mx.exemple.fr', priority: 10 }] });
  await adresses.domaineRecoitMails('nulle-part.test', { resolveMx: async () => [] });
  await adresses.domaineRecoitMails('agence-pixel.test', { resolveMx: async () => [{ exchange: 'mx.exemple.fr', priority: 10 }] });
  const garde = await db.addProspect(fiche('Petitbois Multiservices', { email: 'contact@pm-services.test', site: 'https://petitbois-multiservices.test', audit: { domain: 'petitbois-multiservices.test', excerpt: 'Petitbois Multiservices' }, telephone: '02 35 00 00 21', score: 80 }));
  const presta = await db.addProspect(fiche('Corbel Rénovation', { email: 'contact@agence-pixel.test', site: 'https://corbel-renovation.test', audit: { domain: 'corbel-renovation.test', excerpt: 'Corbel Rénovation. Site réalisé par Agence Pixel.' }, telephone: '02 35 00 00 22', score: 78 }));
  const mort = await db.addProspect(fiche('Lambert Multiservices', { email: 'contact@nulle-part.test', site: 'https://lambert-multiservices.test', audit: { domain: 'lambert-multiservices.test', excerpt: 'Lambert Multiservices' }, score: 79 }));
  const prompts = [];
  verdict = (req) => {
    const texte = JSON.stringify(req.messages);
    prompts.push(texte);
    if (texte.includes('Corbel')) return { verdict: 'telephoner', raison: "agence-pixel.test est l'agence qui a fait le site, pas l'entreprise", objet_corrige: '', corps_corrige: '' };
    const nom = texte.includes('Petitbois') ? 'Petitbois Multiservices' : 'Lambert Multiservices';
    return { verdict: 'ok', raison: 'pm-services : initiales de Petitbois Multiservices', objet_corrige: `Les demandes de devis chez ${nom}`, corps_corrige: msg(nom) };
  };
  await ines.revoirMessages(5);
  assert.equal(prompts.length, 2, 'le domaine qui ne reçoit rien est écarté sans appel à l\'IA');
  assert.ok(prompts.every((x) => /Garde-la \(verdict ok ou corriger\) seulement si/.test(x)), 'la relecture est invitée à juger le domaine');
  const g = await db.getProspect(garde.id);
  assert.equal(g.statut, 'approuve', 'initiales de l\'entreprise et un numéro : l\'e-mail part quand même');
  assert.ok(g.derogations.includes('domaine_email'));
  assert.match(JSON.stringify(g.historique || g.history || ''), /gardée, même entreprise/);
  const pr = await db.getProspect(presta.id);
  assert.equal(pr.statut, 'a_appeler', 'adresse du prestataire du site : au téléphone');
  const m = await db.getProspect(mort.id);
  assert.equal(m.statut, 'ecarte');
  assert.match(m.raison_ecart, /nulle-part\.test ne reçoit pas d'e-mails/);
  for (const x of [garde, presta, mort]) await db.deleteProspect(x.id);
});

test('questions déjà posées sur des messages : retirées et tranchées à la ronde suivante', async () => {
  await ines.setReglages({ deciderMessages: false });
  const p = await db.addProspect(fiche('Maçonnerie Hervé', { email: 'contact@maconnerie-herve.test' }));
  verdict = { verdict: 'demander', raison: 'Je doute de la cible.', objet_corrige: '', corps_corrige: '' };
  await ines.revoirMessages(5);
  assert.equal((await ines.questionsOuvertes()).filter((q) => q.ref === p.id).length, 1, 'ancien réglage : une question');
  await ines.setReglages({ deciderMessages: true });
  verdict = ok(p);
  await ines.revoirMessages(5);
  assert.equal((await ines.questionsOuvertes()).length, 0, 'la question est retirée');
  assert.equal((await db.getProspect(p.id)).statut, 'approuve');
  await db.deleteProspect(p.id);
});
