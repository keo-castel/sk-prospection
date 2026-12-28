// Lecture d'une adresse écrite par quelqu'un d'autre (site d'un prospect, site actuel d'un client) : jamais une machine
// du réseau interne, jamais plus que prévu en mémoire, jamais plus long que prévu.
import dns from 'node:dns';
import net from 'node:net';

// Ce que l'on garde d'une page ou d'un fichier, une fois décompressé. Une page compressée de 1 Mo peut en faire 1 Go :
// la lecture s'arrête net à cette taille, le reste n'est ni décompressé ni téléchargé.
export const MAX_OCTETS = 3_000_000;
const REDIRECTIONS = 5;

// ---------- Adresses internes ----------
const INTERNES = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) INTERNES.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 96], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32], ['2001::', 32], ['2002::', 16]]) INTERNES.addSubnet(a, n, 'ipv6');
export const ipInterne = (ip) => {
  const v = net.isIP(ip);
  return !v || INTERNES.check(ip, v === 6 ? 'ipv6' : 'ipv4');
};
// Un site d'entreprise a un vrai nom de domaine : ni adresse IP, ni nom de machine, ni suffixe réservé aux réseaux privés.
export const nomInterdit = (h) => {
  const x = String(h || '').toLowerCase().replace(/\.$/, '');
  return !x || x.startsWith('[') || net.isIP(x) > 0 || !x.includes('.') || /\.(?:localhost|local|internal|intranet|lan|home|corp|private|arpa|test|invalid)$/.test(x);
};

const interdit = (message) => Object.assign(new Error(message), { interdit: true });

export async function verifierAdresse(url, { lookup = dns.promises.lookup, delai = 3000 } = {}) {
  let u;
  try { u = new URL(url); } catch { throw interdit(`Adresse invalide : ${String(url).slice(0, 80)}`); }
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password || nomInterdit(u.hostname)) throw interdit(`Adresse refusée : ${u.host.slice(0, 80)}`);
  let minuterie;
  const adresses = await Promise.race([
    // Nom introuvable : la lecture échouera d'elle-même, avec son propre message.
    lookup(u.hostname.replace(/\.$/, ''), { all: true }).catch(() => []),
    new Promise((_, non) => { minuterie = setTimeout(() => non(interdit(`Nom de domaine trop lent à répondre : ${u.hostname}`)), delai); }),
  ]).finally(() => clearTimeout(minuterie));
  if (adresses.some((a) => ipInterne(a.address))) throw interdit(`Adresse refusée : ${u.hostname} mène à un réseau interne`);
}

// Lit le corps morceau par morceau, et s'arrête net au plafond.
async function corps(res, max) {
  if (!res.body) return { octets: Buffer.alloc(0), tronque: false };
  const morceaux = [];
  let total = 0;
  // Sortir de la boucle annule le flux : la connexion est coupée, la suite n'est jamais décompressée.
  for await (const m of res.body) {
    const reste = max - total;
    if (m.length > reste) { morceaux.push(m.subarray(0, reste)); return { octets: Buffer.concat(morceaux), tronque: true }; }
    morceaux.push(m);
    total += m.length;
  }
  return { octets: Buffer.concat(morceaux), tronque: false };
}

// permis(url) : refus propre à l'appelant (lève une erreur), appliqué à l'adresse demandée et à chaque redirection.
// entetes(type, status) : appelé avant de lire le corps ; une erreur levée ici évite de le télécharger.
export async function lire(adresse, { max = MAX_OCTETS, timeout = 12000, headers = {}, permis = null, entetes = null, fetchImpl = fetch, lookup } = {}) {
  const signal = AbortSignal.timeout(timeout);
  let url = adresse;
  for (let i = 0; i <= REDIRECTIONS; i += 1) {
    permis?.(url);
    await verifierAdresse(url, { lookup });
    const res = await fetchImpl(url, { redirect: 'manual', headers, signal });
    const suite = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (suite) {
      await res.body?.cancel().catch(() => {});
      try { url = new URL(suite, url).toString(); } catch { throw new Error('Redirection illisible'); }
      continue;
    }
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    try { entetes?.(type, res.status); } catch (err) { await res.body?.cancel().catch(() => {}); throw err; }
    return { status: res.status, url, type, ...(await corps(res, max)) };
  }
  throw new Error('Trop de redirections');
}
