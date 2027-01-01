// Le champ « Chercher » : une page, quelqu'un de l'équipe ou une entreprise, sans savoir à quel étage ça se trouve.
// Flèches et Entrée au clavier, un toucher sur le téléphone. Sert à l'annuaire de la tour et à la version simple.
import React, { useEffect, useId, useRef, useState } from 'react';
import { api } from './api.js';
import { StatutPill } from './ui.jsx';
import { chercherGens, chercherPages, classer } from './recherche.js';
import { PAGES_DE } from './office/siege/lieux.js';
import Tete from './office/siege/Tete.jsx';

const VIDE = { q: '', liste: [], erreur: false };
const MONTRER = 8;
// Ctrl K (Cmd K sur Mac) ou « / », n'importe où sauf « / » pendant une saisie.
export const MAC = /Mac|iP(hone|ad)/.test(navigator.platform || '');
export function useRaccourci(ouvrir) {
  const f = useRef(ouvrir); f.current = ouvrir;
  useEffect(() => {
    const k = (e) => {
      const saisie = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if (((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !e.ctrlKey && !e.metaKey && !saisie)) { e.preventDefault(); f.current(); }
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);
}

// viser : change de valeur pour mettre le curseur dans le champ. ouvrir(id) : quelqu'un de l'équipe. children : ce que
// l'on voit tant que rien n'est tapé.
export default function Recherche({ viser = 0, tour = false, go, ouvrir = null, fermer, children = null }) {
  const [q, setQ] = useState('');
  const [e, setE] = useState(VIDE);
  const [choix, setChoix] = useState(0);
  const champ = useRef(null); const boite = useRef(null); const id = useId();
  const texte = q.trim(); const serveur = texte.length >= 2;
  useEffect(() => { if (viser) { champ.current.focus({ preventScroll: true }); champ.current.select(); } }, [viser]);
  useEffect(() => { setChoix(0); }, [q]);
  useEffect(() => {
    if (!serveur) { setE(VIDE); return undefined; }
    let parti = false;
    const t = setTimeout(() => {
      api.get(`/prospects?limit=40&q=${encodeURIComponent(texte)}`).then((liste) => { if (!parti) setE({ q: texte, liste: classer(liste, texte), erreur: false }); })
        .catch(() => { if (!parti) setE({ q: texte, liste: [], erreur: true }); });
    }, 250);
    return () => { parti = true; clearTimeout(t); };
  }, [texte, serveur]);

  const pages = chercherPages(texte, tour).map((p) => ({ cle: p.id, nom: p.label, faire: () => go(p.id) }));
  const gens = chercherGens(texte).map((a) => ({ cle: a.id, nom: a.nom, sous: a.role, tete: a.id, faire: () => (ouvrir ? ouvrir(a.id) : go(PAGES_DE[a.id][0])) }));
  const fiches = serveur ? e.liste.slice(0, MONTRER).map((p) => ({ cle: p.id, nom: p.nom, sous: [p.ville, p.dirigeant?.nom].filter(Boolean).join(', '), statut: p.statut, faire: () => go('tracker', p.id) })) : [];
  const groupes = [['Pages', pages], ["L'équipe", gens], ['Entreprises', fiches]].filter(([, L]) => L.length);
  const tous = groupes.flatMap(([, L]) => L); const vise = Math.min(choix, tous.length - 1);
  const attend = serveur && e.q !== texte;
  useEffect(() => { boite.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [vise]);

  const clavier = (ev) => {
    if (ev.nativeEvent.isComposing) return;
    if (ev.key === 'Escape') { ev.preventDefault(); if (q) setQ(''); else fermer(); }
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); if (tous.length) setChoix((vise + (ev.key === 'ArrowDown' ? 1 : -1) + tous.length) % tous.length); }
    else if (ev.key === 'Enter' && tous[vise]) { ev.preventDefault(); tous[vise].faire(); }
  };
  let n = -1;
  return (
    <>
      <div className="cherche">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m12.8 12.8 4.4 4.4" /></svg>
        <input ref={champ} type="search" value={q} onChange={(ev) => setQ(ev.target.value)} onKeyDown={clavier} placeholder="Page, personne, entreprise…" aria-label="Chercher une page, quelqu'un de l'équipe ou une entreprise"
          role="combobox" aria-expanded={!!texte} aria-controls={`${id}l`} aria-autocomplete="list" aria-activedescendant={tous[vise] ? `${id}${vise}` : undefined} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" />
        {q && <button type="button" className="cherche-vider" onClick={() => { setQ(''); champ.current.focus(); }}>Effacer</button>}
      </div>
      {texte ? (
        <div ref={boite} className="cherche-liste">
          <div id={`${id}l`} role="listbox" aria-label="Résultats">
            {groupes.map(([titre, L]) => (
              <div key={titre} role="group" aria-label={titre}>
                <p className="cherche-titre" aria-hidden="true">{titre}</p>
                {L.map((x) => { n += 1; const i = n; return (
                  <div key={x.cle} id={`${id}${i}`} role="option" aria-selected={i === vise} className="cherche-ligne" onPointerMove={() => setChoix(i)} onClick={x.faire}>
                    {x.tete && <Tete id={x.tete} />}<span><b>{x.nom}</b>{x.sous && <small>{x.sous}</small>}</span>{x.statut && <StatutPill statut={x.statut} />}
                  </div>
                ); })}
              </div>
            ))}
          </div>
          <p className="cherche-note" role="status">
            {attend ? 'Je cherche dans les entreprises…' : e.erreur ? "La liste des entreprises n'a pas répondu. Vérifie ta connexion, puis retape un mot."
              : !tous.length ? `Rien trouvé pour « ${texte} ».${serveur ? ' Essaie une ville, un e-mail ou un numéro de téléphone.' : ''}` : e.liste.length > MONTRER ? 'Il y en a d\'autres : ajoute une lettre ou deux pour préciser.' : ''}
          </p>
        </div>
      ) : children}
    </>
  );
}

// La même recherche dans une fenêtre, pour la version simple.
export function FenetreRecherche({ go, fermer }) {
  const d = useRef(null);
  useEffect(() => { const x = d.current; x.showModal(); return () => x.close(); }, []);
  return (
    <dialog ref={d} className="cherche-fenetre" aria-label="Chercher dans le QG" onCancel={(e) => { e.preventDefault(); fermer(); }} onClick={(e) => { if (e.target === d.current) fermer(); }}>
      <div><Recherche viser={1} go={(...a) => { fermer(); go(...a); }} fermer={fermer}><p className="cherche-note">Tape un nom d'entreprise, une ville, un e-mail, un numéro de téléphone, ou ce que tu veux faire.</p></Recherche></div>
    </dialog>
  );
}
