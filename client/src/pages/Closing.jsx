import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { copy } from '../ui.jsx';

const DECOUVERTE = [
  'Aujourd\'hui, comment vos nouveaux clients vous trouvent-ils ? (bouche-à-oreille, Google, annuaires, réseaux)',
  'Combien de demandes recevez-vous par semaine, et par quel canal ?',
  'Comment suivez-vous vos devis envoyés ? Qui relance, et quand ?',
  'Où sont vos contacts clients aujourd\'hui ? (téléphone, Excel, carnet, logiciel)',
  'Qu\'est-ce qui vous prend le plus de temps chaque semaine, en dehors de votre métier ?',
  'Si on règle un seul problème cette année, lequel ?',
  'Qui décide, et avez-vous une idée du budget ou du délai ?',
];

const OBJECTIONS = [
  ['« J\'ai déjà un site »', 'Très bien. La question est surtout : combien de demandes vous apporte-t-il chaque mois ? S\'il vous en apporte peu, c\'est souvent qu\'il n\'est pas fait pour être trouvé ou lu sur téléphone. Je peux vous montrer en 15 minutes ce qui bloque.'],
  ['« Je n\'ai pas le temps »', 'Justement, ce qu\'on met en place sert à vous en faire gagner : demandes triées automatiquement, relances de devis qui partent seules. 15 minutes suffisent pour voir si ça vaut le coup.'],
  ['« C\'est trop cher »', 'Je comprends. On commence souvent par une seule automatisation, celle qui rapporte le plus vite (en général les relances de devis), et on ne va plus loin que si ça marche.'],
  ['« J\'ai assez de travail »', 'Tant mieux. Dans ce cas l\'enjeu n\'est pas d\'avoir plus de clients mais de mieux choisir vos chantiers et de passer moins de temps sur l\'administratif. C\'est exactement ce que fait un CRM bien réglé.'],
  ['« Envoyez-moi une plaquette »', 'Avec plaisir. Pour qu\'elle vous serve vraiment, deux questions rapides : aujourd\'hui, comment arrivent vos demandes, et comment suivez-vous vos devis ?'],
  ['« Mon neveu s\'en occupe »', 'C\'est très bien d\'avoir quelqu\'un de proche. Notre travail va plus loin que le site : relier les demandes, les devis et les relances pour que rien ne se perde. On peut même travailler avec lui.'],
];

export default function Closing({ rules, notify }) {
  const [prix, setPrix] = useState({});
  // Sans réponse du serveur, la page reste utile : seuls les prix manquent.
  useEffect(() => { api.get('/settings').then((s) => setPrix(s.prix)).catch((e) => notify(`Prix non chargés : ${e.message}`, true)); }, [notify]);

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">Arguments</h1>
        <p className="subtitle">Les offres, les questions à poser au premier rendez-vous et quoi répondre aux hésitations les plus fréquentes chez les artisans, les agences et les PME.</p>
      </div>

      <div className="grid g3">
        {Object.entries(rules.OFFRES).map(([k, o]) => (
          <div key={k} className="card">
            <p className="eyebrow">{o.label}</p>
            <p style={{ lineHeight: 1.55 }}>{o.pitch[0].toUpperCase() + o.pitch.slice(1)}.</p>
            <p className="small">Prix : <b>{prix[k] || 'à fixer dans Réglages'}</b></p>
          </div>
        ))}
      </div>

      <div className="split">
        <div className="card">
          <p className="eyebrow">Premier rendez-vous (15 min)</p>
          <ol style={{ lineHeight: 1.8, paddingLeft: 18, margin: 0 }}>{DECOUVERTE.map((q) => <li key={q}>{q}</li>)}</ol>
          <hr className="rule" style={{ margin: '16px 0' }} />
          <p className="small">Termine toujours par une date : « Je vous prépare une proposition, on la regarde ensemble jeudi à 10 h ou vendredi à 14 h ? »</p>
        </div>
        <div className="card">
          <p className="eyebrow">S'il hésite</p>
          <div className="stack">
            {OBJECTIONS.map(([o, r]) => (
              <div key={o}>
                <div className="row between"><b>{o}</b><button className="btn sm ghost" onClick={() => copy(r, notify)}>Copier</button></div>
                <div className="small" style={{ lineHeight: 1.55, marginTop: 4 }}>{r}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
