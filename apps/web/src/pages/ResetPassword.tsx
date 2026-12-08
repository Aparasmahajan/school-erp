import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorText, setToken } from '../lib/api';
import { Notice, Spinner } from '../components/ui';

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const reset = useQuery({
    queryKey: ['reset', token],
    queryFn: () => api<{ name: string; email: string; schoolName: string }>(`/api/auth/reset?token=${encodeURIComponent(token)}`),
    enabled: !!token,
    retry: false,
  });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError('Use at least 8 characters.');
    if (password !== confirm) return setError('The two passwords are different.');
    setBusy(true);
    setError('');
    try {
      const res = await api<{ token: string }>('/api/auth/reset', { method: 'POST', body: { token, password } });
      setToken(res.token);
      qc.clear();
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Set a new password</h1>
        {!token && <Notice tone="bad">This link is missing its code. Open the full link from your message.</Notice>}
        {reset.isPending && token && <Spinner label="Checking your link" />}
        {reset.error && (
          <>
            <Notice tone="bad">{errorText(reset.error)}</Notice>
            <Link to="/forgot-password">Ask for a new link</Link>
          </>
        )}
        {reset.data && (
          <>
            <p>
              {reset.data.name}, set a new password for <strong>{reset.data.email}</strong> at {reset.data.schoolName}. You'll be signed out on every
              other device.
            </p>
            {error && <Notice tone="bad">{error}</Notice>}
            <label className="field">
              New password <span className="hint">At least 8 characters</span>
              <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            <label className="field">
              Type it again
              <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </label>
            <button className="btn btn-primary btn-big" disabled={busy}>
              {busy ? 'Saving…' : 'Save password and sign in'}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
