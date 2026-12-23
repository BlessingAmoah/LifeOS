import { useState } from 'react';
import api from '../services/api';
import { authRequestError } from '../utils/authForm';
import AuthDialog from './AuthDialog';

export default function PasswordResetModal({ initialEmail, onClose, onSuccess, codeAlreadySent = false }: {
  initialEmail: string; onClose: () => void; onSuccess: (email: string) => void; codeAlreadySent?: boolean;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [confirm, setConfirm] = useState(codeAlreadySent);
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<'send' | 'reset' | null>(null);

  const sendCode = async () => {
    setError('');
    setNotice('');
    setAction('send');
    try {
      await api.post('/auth/password-reset/request', { email });
      setCode('');
      setConfirm(true);
      setNotice('If a reset is available for this address, check your email for the latest code.');
    } catch (error) {
      setError(authRequestError(error, 'Could not request a reset code.'));
    } finally {
      setAction(null);
    }
  };

  const resetPassword = async () => {
    setError('');
    setNotice('');
    setAction('reset');
    try {
      await api.post('/auth/password-reset/confirm', { email, code, newPassword });
      onSuccess(email);
    } catch (error) {
      setError(authRequestError(error, 'Could not reset your password.'));
    } finally {
      setAction(null);
    }
  };

  return <AuthDialog title="Reset password" onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      if (!action) void (confirm ? resetPassword() : sendCode());
    }}>
      {!confirm ? <div className="form-group">
        <label htmlFor="reset-email">Email</label>
        <input id="reset-email" type="email" autoComplete="email" value={email} required
          onChange={event => setEmail(event.target.value)} />
      </div> : <>
        <p>Reset code for <strong>{email}</strong></p>
        <div className="form-group">
          <label htmlFor="reset-code">Verification code</label>
          <input id="reset-code" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus
            value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            pattern="[0-9]{6}" required />
        </div>
        <div className="form-group">
          <label htmlFor="new-password">New password</label>
          <input id="new-password" type="password" autoComplete="new-password" value={newPassword} required minLength={8}
            aria-describedby="reset-password-help" onChange={event => setNewPassword(event.target.value)} />
          <span className="auth-help" id="reset-password-help">Use at least eight characters.</span>
        </div>
      </>}
      {codeAlreadySent && <p>After resetting your password, you’ll need to sign in again.</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <button type="submit" className="auth-submit" disabled={action !== null}>
        {confirm ? action === 'reset' ? 'Resetting…' : 'Reset password' : action === 'send' ? 'Sending…' : 'Send reset code'}
      </button>
      {confirm && <div className="auth-options">
        <button type="button" className="auth-link-button" disabled={action !== null} onClick={() => void sendCode()}>
          {action === 'send' ? 'Sending…' : 'Resend code'}
        </button>
        {!codeAlreadySent && <button type="button" className="auth-link-button" disabled={action !== null} onClick={() => {
          setConfirm(false);
          setCode('');
          setNewPassword('');
          setError('');
          setNotice('');
        }}>Change email</button>}
      </div>}
    </form>
  </AuthDialog>;
}
