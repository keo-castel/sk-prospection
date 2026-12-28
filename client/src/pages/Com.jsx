// Com : Zoé propose chaque semaine des posts LinkedIn, Instagram et Facebook tirés du vrai travail de l'équipe.
// Tu relis, tu modifies, tu copies et tu publies toi-même ; Zoé ne publie rien seule.
import React, { useCallback, useState } from 'react';
import { api } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Spinner, Empty, Pill, Chargement, copy } from '../ui.jsx';
import Chibi from '../office/Chibi.jsx';
import { BY_ID } from '../office/team.js';

const TONE = { propose: 'copper', valide: 'green', publie: 'green', ecarte: '' };
const LABEL = { propose: 'À relire', valide: 'Validé', publie: 'Publié', ecarte: 'Écarté' };

function Post({ p, reseaux, notify, load }) {
  const [texte, setTexte] = useState(p.texte);
  const maj = async (patch, msg) => { try { await api.patch(`/communication/posts/${p.id}`, patch); notify(msg); load(); } catch (e) { notify(e.message, true); } };
  const complet = `${texte}${p.hashtags?.length ? `\n\n${p.hashtags.join(' ')}` : ''}`;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between">
        <div><b>{reseaux[p.reseau] || p.reseau}</b> · {p.angle}</div>
        <Pill tone={TONE[p.statut]}>{LABEL[p.statut]}</Pill>
      </div>
      <textarea aria-label="Texte du post" rows={Math.min(14, Math.max(5, Math.ceil(texte.length / 70)))} value={texte} onChange={(e) => setTexte(e.target.value)} />
      {p.hashtags?.length > 0 && <div className="small">{p.hashtags.join(' ')}</div>}
      <div className="small">🖼️ {p.visuel} · 🕒 {p.moment}</div>
      {p.alertes?.length > 0 && p.statut === 'propose' && <div className="notice small">À vérifier avant de publier : {p.alertes.join(' ; ')}.</div>}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn sm" onClick={() => copy(complet, notify, 'Post copié : colle-le sur le réseau')}>Copier</button>
        {texte !== p.texte && <button className="btn sm" onClick={() => maj({ texte }, 'Post enregistré')}>Enregistrer</button>}
        {p.statut === 'propose' && <button className="btn sm primary" onClick={() => maj({ statut: 'valide', texte }, 'Post validé')}>Valider</button>}
        {p.statut !== 'publie' && <button className="btn sm" onClick={() => maj({ statut: 'publie', texte }, 'Noté comme publié')}>Je l'ai publié</button>}
        {p.statut === 'propose' && <button className="btn sm ghost" onClick={() => maj({ statut: 'ecarte' }, 'Post écarté')}>Écarter</button>}
      </div>
    </div>
  );
}

export default function Com({ notify }) {
  const [v, setV] = useState(null);
  const [theme, setTheme] = useState('');
  const [res, setRes] = useState(new Set(['linkedin', 'instagram', 'facebook']));
  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => api.get('/communication').then((r) => { setV(r); setErreur(null); }).catch(setErreur), []);
  useRafraichir(load, 15000);
  if (!v) return <Chargement erreur={erreur} onRetry={load} quoi="les posts" />;
  const zoe = BY_ID.communication;
  const demander = async () => {
    try { const r = await api.post('/communication/posts', { theme, reseaux: [...res], nombre: Math.max(3, res.size) }); notify(r.deja ? 'Zoé écrit déjà' : 'Zoé écrit les posts'); setTheme(''); load(); } catch (e) { notify(e.message, true); }
  };
  const actifs = v.posts.filter((p) => ['propose', 'valide'].includes(p.statut));
  const archives = v.posts.filter((p) => !['propose', 'valide'].includes(p.statut));
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row" style={{ gap: 14 }}>
        <div style={{ width: 64 }}><Chibi look={zoe.look} /></div>
        <div>
          <h1 className="title">La <em>communication</em></h1>
          <p className="subtitle" style={{ margin: 0 }}>Zoé écrit tes posts à partir de ce que l'équipe voit vraiment (sites analysés, projets livrés, prix du marché). Une fournée par semaine, ou à la demande.</p>
        </div>
      </div>
      <div className="card stack" style={{ gap: 10 }}>
        <div className="chips">
          {Object.entries(v.reseaux).map(([id, label]) => <button key={id} className={`chip ${res.has(id) ? 'on' : ''}`} onClick={() => setRes((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n.size ? n : s; })}>{label}</button>)}
        </div>
        <input placeholder="Un thème en tête ? (facultatif : ex. un projet livré, une astuce, une offre de rentrée)" value={theme} onChange={(e) => setTheme(e.target.value)} />
        <div className="row between">
          <span className="small">{v.dernier ? `Dernière fournée : ${new Date(v.dernier).toLocaleDateString('fr-FR')}` : 'Pas encore de fournée'}{v.ia.configured ? '' : ' · sans IA : posts modèles'}</span>
          <button className="btn primary" disabled={v.enCours} onClick={demander}>{v.enCours ? <><Spinner /> Zoé écrit…</> : 'Proposer des posts'}</button>
        </div>
      </div>
      {!actifs.length ? <Empty>Rien à relire pour l'instant.</Empty> : actifs.map((p) => <Post key={p.id} p={p} reseaux={v.reseaux} notify={notify} load={load} />)}
      {archives.length > 0 && (
        <details>
          <summary className="small" style={{ cursor: 'pointer' }}>Publiés ou écartés ({archives.length})</summary>
          <div className="stack" style={{ gap: 10, marginTop: 10 }}>{archives.map((p) => <Post key={p.id} p={p} reseaux={v.reseaux} notify={notify} load={load} />)}</div>
        </details>
      )}
    </div>
  );
}
