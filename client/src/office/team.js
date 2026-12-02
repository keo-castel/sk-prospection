// L'équipe du bureau : un personnage par étape de l'outil.
export const TEAM = [
  { id: 'chasseur', nom: 'Amine', role: "Chasseur · fouille l'annuaire", color: '#c99272',
    look: { skin: '#c99a6e', hair: 'receding', hairColor: '#2a1d15', beard: true, glasses: true, bigForehead: true, shirt: '#c99272', pants: '#2c3142' } },
  { id: 'enqueteur', nom: 'Fatou', role: 'Enquêtrice · trouve les sites', color: '#8fb3e6',
    look: { skin: '#5c3a24', hair: 'puffs', hairColor: '#1a120c', shirt: '#8fb3e6', pants: '#3a3550' } },
  { id: 'auditeur', nom: 'Kenji', role: 'Auditeur · analyse les sites', color: '#b59be6',
    look: { skin: '#f1cfae', hair: 'short', hairColor: '#141414', shirt: '#b59be6', pants: '#2b2f3d' } },
  { id: 'linkedin', nom: 'Sofia', role: 'Agente LinkedIn · trouve les dirigeants', color: '#6fa8dc',
    look: { skin: '#d9a47c', hair: 'long', hairColor: '#5a3420', shirt: '#6fa8dc', pants: '#353a4a' } },
  { id: 'redacteur', nom: 'Yasmine', role: 'Rédactrice · écrit avec Claude', color: '#e2b866',
    look: { skin: '#e0ae86', hijab: '#2f6f68', shirt: '#e2b866', pants: '#2c3142' } },
  { id: 'validateur', nom: 'Moussa', role: 'Validateur · relit avant envoi', color: '#7fbf95',
    look: { skin: '#4a2c1a', hair: 'buzz', hairColor: '#120c08', shirt: '#7fbf95', pants: '#263238' } },
  { id: 'facteur', nom: 'Léa', role: 'Factrice · envoie les e-mails', color: '#e08a7e',
    look: { skin: '#f6d5bf', hair: 'bun', hairColor: '#b5562b', shirt: '#e08a7e', pants: '#2f3448' } },
  { id: 'superviseur', nom: 'Inès', role: "Superviseure · veille sur l'équipe", color: '#f0a3c0',
    look: { skin: '#a0694a', hair: 'curly', hairColor: '#2b1a12', shirt: '#f0a3c0', pants: '#3b3248' } },
  { id: 'analyste', nom: 'Malik', role: 'Analyste marché · prix et besoins', color: '#f2a65a',
    look: { skin: '#6b4126', hair: 'locs', hairColor: '#1c120c', glasses: true, shirt: '#f2a65a', pants: '#2e3646' } },
  { id: 'standardiste', nom: 'Nour', role: 'Standardiste · relève les réponses', color: '#9fd3c7',
    look: { skin: '#b7835a', hijab: '#7a2e3b', headset: true, shirt: '#9fd3c7', pants: '#2c3142' } },
];
export const BY_ID = Object.fromEntries(TEAM.map((a) => [a.id, a]));
