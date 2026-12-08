import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { Notice } from '../components/ui';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/forgot', { method: 'POST', body: { email } });
      setSentTo(email.trim());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Forgot your password?</h1>
        {sentTo ? (
          <>
            <Notice tone="ok">
              If <strong>{sentTo}</strong> has a login, a link to set a new password is on its way by email or SMS. It works for 1 hour.
            </Notice>
            <p className="small muted">No message after 10 minutes? Check the email address, or ask the school office to send you a reset link.</p>
          </>
        ) : (
          <>
            <p className="small">Type the email you sign in with. We'll send a link to set a new password to your email, or to your phone if the school sends SMS.</p>
            {error && <Notice tone="bad">{error}</Notice>}
            <label className="field">
              Email
              <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </label>
            <button className="btn btn-primary btn-big" disabled={busy}>
              {busy ? 'Sending…' : 'Send reset link'}
            </button>
          </>
        )}
        <Link to="/login">Back to sign in</Link>
      </form>
    </div>
  );
}
