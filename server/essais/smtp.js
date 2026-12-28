// Serveur SMTP local pour les tests (jamais de réseau) : garde ce qu'il reçoit et se comporte selon `mode` :
// ok, auth-ko (mot de passe refusé), quota (refus définitif de l'expéditeur), quota4 (refus temporaire),
// coupe (le message est accepté puis la connexion tombe avant l'accusé de réception).
import net from 'node:net';

export async function fauxSmtp() {
  const s = { recus: [], mode: 'ok', port: 0 };
  const serveur = net.createServer((c) => {
    let tampon = ''; let donnees = null; let vers = [];
    const dire = (t) => c.write(`${t}\r\n`);
    c.on('error', () => {});
    dire('220 local ESMTP');
    c.on('data', (d) => {
      tampon += d;
      for (let i = tampon.indexOf('\r\n'); i >= 0; i = tampon.indexOf('\r\n')) {
        const ligne = tampon.slice(0, i);
        tampon = tampon.slice(i + 2);
        if (donnees) {
          if (ligne !== '.') { donnees.push(ligne); continue; }
          s.recus.push({ to: vers, source: donnees.join('\r\n') });
          donnees = null; vers = [];
          if (s.mode === 'coupe') { c.destroy(); return; }
          dire('250 2.0.0 OK');
          continue;
        }
        const u = ligne.toUpperCase();
        if (u.startsWith('EHLO')) dire('250-local\r\n250 AUTH PLAIN');
        else if (u.startsWith('AUTH')) dire(s.mode === 'auth-ko' ? '535 5.7.8 Authentication failed' : '235 ok');
        else if (u.startsWith('MAIL')) dire(s.mode === 'quota' ? '550 5.4.5 Daily user sending limit exceeded' : s.mode === 'quota4' ? '451 4.7.1 Too many messages, try later' : '250 ok');
        else if (u.startsWith('RCPT')) { vers.push(ligne.match(/<(.*)>/)[1]); dire('250 ok'); } else if (u.startsWith('DATA')) { donnees = []; dire('354 go'); } else if (u.startsWith('QUIT')) { dire('221 bye'); c.end(); } else dire('250 ok');
      }
    });
  });
  await new Promise((r) => { serveur.listen(0, '127.0.0.1', r); });
  s.port = serveur.address().port;
  s.fermer = () => new Promise((r) => { serveur.close(r); });
  return s;
}
