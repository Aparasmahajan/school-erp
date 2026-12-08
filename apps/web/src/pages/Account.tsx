import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { roleLabel } from '@school/core/browser';
import { api, errorText, setToken } from '../lib/api';
import { useMe } from '../lib/session';
import { Avatar, Notice, Page } from '../components/ui';

/** The signed-in person's own login: change password, sign out on every device. */
export function Account() {
  const { data: me } = useMe();
  if (!me) return null;
  return (
    <Page title="My account">
      <section className="card stack" style={{ maxWidth: 560 }}>
        <div className="name-cell">
          <Avatar name={me.user.name} large />
          <div>
            <p className="strong">{me.user.name}</p>
            <p className="small muted">{me.user.email}</p>
            <p className="tiny muted">{me.roles.map(roleLabel).join(', ') || 'No role yet'}</p>
          </div>
        </div>
      </section>
      <ChangePassword />
      <SignOutEverywhere />
    </Page>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setDone(false);
    if (next.length < 8) return setError('Use at least 8 characters.');
    if (next !== confirm) return setError('The two new passwords are different.');
    setBusy(true);
    setError('');
    try {
      const res = await api<{ token: string }>('/api/auth/password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      setToken(res.token);
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack" style={{ maxWidth: 560 }} onSubmit={submit}>
      <h2>Change password</h2>
      {done && <Notice tone="ok">Password changed. You stay signed in here; every other device is signed out.</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      <label className="field">
        Current password
        <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      </label>
      <label className="field">
        New password <span className="hint">At least 8 characters</span>
        <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
      </label>
      <label className="field">
        Type the new one again
        <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
      </label>
      <div>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </div>
    </form>
  );
}

function SignOutEverywhere() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [sure, setSure] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signOutAll() {
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/sign-out-everywhere', { method: 'POST', body: {} });
      setToken(null);
      qc.clear();
      navigate('/login', { replace: true });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <section className="card stack" style={{ maxWidth: 560 }}>
      <h2>Sign out everywhere</h2>
      <p className="small">
        Ends your session on every phone, computer and browser, including this one. Use it if you signed in on a shared computer or lost a phone.
      </p>
      {error && <Notice tone="bad">{error}</Notice>}
      {sure ? (
        <div className="row-center" style={{ gap: 8 }}>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={signOutAll}>{busy ? 'Signing out…' : 'Yes, sign out everywhere'}</button>
          <button type="button" className="btn" onClick={() => setSure(false)}>Cancel</button>
        </div>
      ) : (
        <div>
          <button type="button" className="btn" onClick={() => setSure(true)}>Sign out everywhere</button>
        </div>
      )}
    </section>
  );
}
