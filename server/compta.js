// Comptabilité de chaque micro-entreprise : livre des recettes (à l'écran et en fichier), seuils à surveiller et rappel de
// déclaration Urssaf. Tout part de ce qui a été réellement encaissé (recettes.js) et des règles de fiscal.js.
import * as db from './db.js';
import * as gestion from './gestion.js';
import { lignesRecettes, totalRecettes, csvRecettes } from './recettes.js';
import { etatSeuils, finDeMois, jourCourt, joursEntre, periodeUrssaf, plusJours } from './fiscal.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const minuscule = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const RAPPEL_AVANT = 7; // jours avant la date limite de déclaration
const suiviKv = () => db.getState('gestion_suivi'); // { seuils: { clé: date }, urssaf: { clé: date de déclaration } }

const contexte = async () => {
  const [g, docs, clients] = await Promise.all([gestion.gestionSettings(), gestion.listDocuments({ type: 'facture' }), gestion.listClients()]);
  return { g, docs, clients: Object.fromEntries(clients.map((c) => [c.id, c])) };
};
// Toi, et ton associé s'il est actif ou s'il a déjà facturé.
const personnes = (g, docs) => [gestion.PRINCIPAL, ...(g.cotraitant.actif || docs.some((d) => d.prestataire === gestion.COTRAITANT && d.numero) ? [gestion.COTRAITANT] : [])]
  .map((id) => ({ id, nom: gestion.prestataire(g, id).nom || (id === gestion.COTRAITANT ? 'Ton associé' : 'Toi') }));

export async function livreRecettes({ annee = null, prestataire = gestion.PRINCIPAL } = {}) {
  const { g, docs, clients } = await contexte();
  const an = /^\d{4}$/.test(String(annee || '')) ? String(annee) : gestion.aujourdhui().slice(0, 4);
  const pid = prestataire === gestion.COTRAITANT ? gestion.COTRAITANT : gestion.PRINCIPAL;
  const toutes = lignesRecettes(docs, { prestataire: pid, clients });
  const lignes = toutes.filter((l) => l.date.startsWith(an));
  return {
    annee: an, prestataire: pid, nom: gestion.prestataire(g, pid).nom || '', personnes: personnes(g, docs), lignes, total: totalRecettes(lignes),
    especes: totalRecettes(lignes.filter((l) => l.mode === 'especes')), sansMode: lignes.filter((l) => !l.mode).length,
    annees: [...new Set([gestion.aujourdhui().slice(0, 4), an, ...toutes.map((l) => l.date.slice(0, 4))])].sort().reverse(),
  };
}
export async function fichierRecettes(q) {
  const r = await livreRecettes(q);
  const nom = (r.nom || r.prestataire).normalize('NFD').replace(/[^A-Za-z0-9]+/g, ' ').trim().replace(/ /g, '-').toLowerCase();
  return { csv: csvRecettes(r.lignes), filename: `livre-des-recettes-${nom}-${r.annee}.csv` };
}

// Dernier jour de la période en cours.
const finDePeriode = (periodicite, jour) => { const m = +jour.slice(5, 7); return finDeMois(`${jour.slice(0, 5)}${String(periodicite === 'mensuel' ? m : Math.ceil(m / 3) * 3).padStart(2, '0')}`); };

// Par personne : encaissé de l'année, seuils, et prochaine déclaration Urssaf (si la périodicité est choisie).
export async function suivi({ jour = gestion.aujourdhui() } = {}) {
  const { g, docs } = await contexte();
  const st = await suiviKv();
  const annee = +jour.slice(0, 4);
  return personnes(g, docs).map(({ id, nom }) => {
    const { debut, urssaf } = g.suivi[id];
    const mes = lignesRecettes(docs, { prestataire: id });
    const entre = (du, au) => totalRecettes(mes.filter((l) => l.date >= du && l.date <= au));
    const encaisse = entre(`${annee}-01-01`, `${annee}-12-31`);
    const p = periodeUrssaf(urssaf, jour);
    const cle = p && `${id}:${urssaf}:${p.cle}`;
    return {
      id, nom, annee, encaisse, debut, periodicite: urssaf,
      seuils: etatSeuils({ annee, encaisse, debut }),
      // Activité démarrée après la période : rien à déclarer pour elle.
      declaration: p && !(debut && debut > p.au) ? { ...p, cle, montant: entre(p.du, p.au), fait: st.urssaf?.[cle] || null, passee: jour > p.limite } : null,
      // Période en cours : ce qui est déjà encaissé, et quand il faudra le déclarer.
      enCours: p ? (({ libelle, du, au, limite }) => ({ libelle, limite, montant: entre(du, au) }))(periodeUrssaf(urssaf, plusJours(finDePeriode(urssaf, jour), 1))) : null,
    };
  });
}

// « C'est déclaré » : le rappel s'arrête pour cette période.
export async function declarer(cle, fait = true) {
  if (!/^(principal|cotraitant):(mensuel|trimestriel):\d{4}-\d{2}$/.test(cle || '')) throw fail(400, 'Déclaration inconnue');
  const st = await suiviKv();
  const urssaf = { ...st.urssaf, [cle]: gestion.aujourdhui() };
  if (!fait) delete urssaf[cle];
  await db.setState('gestion_suivi', { urssaf });
  return suivi();
}

// Ce qu'Inès doit te dire aujourd'hui : seuils proches ou dépassés (une seule fois chacun) et déclarations à faire.
export async function rappels({ jour = gestion.aujourdhui() } = {}) {
  const st = await suiviKv();
  const out = [];
  for (const p of await suivi({ jour })) {
    for (const s of p.seuils.filter((x) => x.niveau !== 'ok')) {
      const cle = `seuil:${p.id}:${p.annee}:${s.cle}:${s.niveau}`;
      if (st.seuils?.[cle] || (s.niveau === 'proche' && st.seuils?.[`seuil:${p.id}:${p.annee}:${s.cle}:depasse`])) continue;
      out.push({
        type: 'seuil', ref: p.id, cle, urgence: s.niveau === 'depasse' ? 'haute' : 'normale',
        titre: s.niveau === 'depasse' ? `${p.nom} a dépassé un seuil : ${minuscule(s.label)} (${gestion.euro(s.seuil)})` : `${p.nom} approche d'un seuil : ${minuscule(s.label)} (${s.pct} % de ${gestion.euro(s.seuil)})`,
        detail: `Encaissé en ${p.annee} : ${gestion.euro(p.encaisse)}. Seuil : ${gestion.euro(s.seuil)}${s.ramene ? ` (${gestion.euro(s.annuel)} pour une année entière, ramené aux jours d'activité depuis le ${jourCourt(p.debut)})` : ''} ; ${s.consequence}. ${s.niveau === 'depasse' ? "Appelle ton comptable ou le service des impôts avant d'émettre d'autres factures : Le QG ne sait pas facturer avec TVA." : 'Parle-en à ton comptable pour décider de la suite.'}${s.aConfirmer ? ` Montants ${p.annee} à confirmer sur service-public.gouv.fr.` : ''}`,
      });
    }
    const d = p.declaration;
    if (d && !d.fait) {
      const reste = joursEntre(jour, d.limite);
      // Une semaine avant, et jusqu'à deux semaines après si ce n'est toujours pas fait.
      if (reste <= RAPPEL_AVANT && reste >= -14) {
        out.push({
          type: 'urssaf', ref: d.cle, cle: `urssaf:${d.cle}`, urgence: 'haute',
          titre: `Urssaf : ${p.nom} ${reste >= 0 ? `déclare ${gestion.euro(d.montant)} avant le ${jourCourt(d.limite)}` : `devait déclarer ${gestion.euro(d.montant)} avant le ${jourCourt(d.limite)}`}`,
          detail: `Encaissé sur le ${d.libelle.replace(/^(\p{L}+) (\d{4})$/u, 'mois de $1 $2')} (du ${jourCourt(d.du)} au ${jourCourt(d.au)}) : ${gestion.euro(d.montant)}, sur autoentrepreneur.urssaf.fr.${d.montant === 0 ? ' La déclaration est obligatoire même à zéro.' : ''} Vérifie dans Gestion → Recettes que tous les paiements reçus y sont. Pour une toute première déclaration, suis la date indiquée sur le compte Urssaf.`,
        });
      }
    }
  }
  return out;
}
export async function seuilSignale(cle) {
  const st = await suiviKv();
  await db.setState('gestion_suivi', { seuils: { ...st.seuils, [cle]: gestion.aujourdhui() } });
}
