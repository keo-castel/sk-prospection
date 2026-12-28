import React, { useState } from 'react';
import { supabase, friendly, MDP_MIN } from './supabase.js';
import { Field, Spinner } from './ui.jsx';

export default function Login() {
  const [mode, setMode] = useState('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'up') {
        const { error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
        if (error) throw error;
        setMsg({ ok: true, text: 'Compte créé : confirme ton adresse avec le lien reçu par e-mail, puis connecte-toi.' });
        setMode('in');
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
        if (error) throw error;
        setMsg({ ok: true, text: 'E-mail envoyé : suis le lien pour choisir un nouveau mot de passe.' });
      }
    } catch (err) {
      setMsg({ ok: false, text: friendly(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shell" style={{ maxWidth: 440, paddingTop: '12vh' }}>
      <div className="logo" style={{ marginBottom: 28 }}>
        <img src="/sk-mark.png" alt="SK Automation" />
        <span>Le QG</span>
      </div>
      <form className="card stack" onSubmit={submit}>
        <h1 className="title" style={{ margin: 0 }}>{mode === 'in' ? 'Connexion' : mode === 'up' ? 'Créer le compte' : 'Mot de passe oublié'}</h1>
        <Field label="E-mail"><input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {mode !== 'reset' && (
          <Field label={mode === 'up' ? `Mot de passe (${MDP_MIN} caractères au moins)` : 'Mot de passe'}><input type="password" required minLength={mode === 'up' ? MDP_MIN : undefined} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        )}
        {msg && <div className={`notice ${msg.ok ? 'ok' : ''}`}>{msg.text}</div>}
        <button className="btn primary" disabled={busy}>{busy ? <Spinner /> : null}{mode === 'in' ? 'Se connecter' : mode === 'up' ? 'Créer le compte' : 'Envoyer le lien'}</button>
        <div className="row between small">
          {mode !== 'in' ? <a href="#" onClick={(e) => { e.preventDefault(); setMode('in'); }}>J'ai un compte</a> : <a href="#" onClick={(e) => { e.preventDefault(); setMode('up'); }}>Créer le compte</a>}
          {mode === 'in' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('reset'); }}>Mot de passe oublié</a>}
        </div>
        <p className="small" style={{ margin: 0 }}>Seules les adresses autorisées (ALLOWED_EMAILS) accèdent aux données.</p>
      </form>
    </div>
  );
}
