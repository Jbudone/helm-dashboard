import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Me } from '../../shared/types';
import { api, errorText } from '../api';
import { useAuthStatus } from '../hooks';
import { Logo } from '../ui';

export function Login() {
  const status = useAuthStatus();
  const [params] = useSearchParams();
  const invite = params.get('invite');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mode = status.data?.needsSetup ? 'setup' : invite ? 'join' : 'login';
  const registering = mode !== 'login';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const me = registering
        ? await api<Me>('/auth/register', { body: { username, password, displayName: displayName || undefined, invite: invite ?? undefined } })
        : await api<Me>('/auth/login', { body: { username, password } });
      qc.setQueryData(['me'], me);
      qc.invalidateQueries({ queryKey: ['auth-status'] });
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <main className="auth">
      <form className="panel rise" onSubmit={submit}>
        <div className="row">
          <Logo size={40} />
          <div className="col" style={{ gap: 2 }}>
            <h1 className="brand-name">HELM</h1>
            <span className="tag">
              {mode === 'setup' ? 'First run · create the admin account' : mode === 'join' ? 'You were invited · create your account' : 'Sign in'}
            </span>
          </div>
        </div>
        {status.error ? (
          <p className="error">Can't reach the server. {errorText(status.error)}</p>
        ) : (
          <>
            <label className="field">
              <span>Username</span>
              <input className="input" autoFocus required autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} />
            </label>
            {registering && (
              <label className="field">
                <span>Display name (optional)</span>
                <input className="input" maxLength={60} autoComplete="name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </label>
            )}
            <label className="field">
              <span>{registering ? 'Password (10+ characters)' : 'Password'}</span>
              <input
                className="input"
                type="password"
                required
                minLength={registering ? 10 : undefined}
                autoComplete={registering ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy || status.isLoading}>
              {registering ? 'Create account' : 'Sign in'}
            </button>
            {mode === 'login' && <p className="dim small">New here? Ask the admin for an invite link.</p>}
          </>
        )}
      </form>
    </main>
  );
}
