import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Login from './Login.jsx';
import PublicDoc from './gestion/PublicDoc.jsx';
import { supabase, authEnabled, friendly, MDP_MIN } from './supabase.js';
import { Field } from './ui.jsx';
import './styles.css';

// Après le lien « mot de passe oublié » : choisir le nouveau mot de passe.
function NewPassword({ done }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) setErr(friendly(error)); else done();
  };
  return (
    <div className="shell" style={{ maxWidth: 440, paddingTop: '12vh' }}>
      <form className="card stack" onSubmit={save}>
        <h1 className="title" style={{ margin: 0 }}>Nouveau mot de passe</h1>
        <Field label={`Mot de passe (${MDP_MIN} caractères au moins)`}><input type="password" minLength={MDP_MIN} autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        {err && <div className="notice">{err}</div>}
        <button className="btn primary">Enregistrer</button>
      </form>
    </div>
  );
}

function Gate() {
  const [session, setSession] = useState(authEnabled ? undefined : null);
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    if (!authEnabled) return undefined;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (!authEnabled) return <App />;
  if (session === undefined) return null;
  if (recovering) return <NewPassword done={() => setRecovering(false)} />;
  if (!session) return <Login />;
  return <App user={session.user} onLogout={() => supabase.auth.signOut()} />;
}

// Lien envoyé au client (signature d'un devis, consultation d'une facture) : page publique, sans connexion.
const isPublic = /^\/(signer|doc)\/[A-Za-z0-9_-]+\/?$/.test(location.pathname);
createRoot(document.getElementById('root')).render(isPublic ? <PublicDoc /> : <Gate />);
