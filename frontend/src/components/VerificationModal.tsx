import { useRef, useState } from 'react';
import type { User } from '../context/AuthContext';
import api from '../services/api';
import { authRequestError } from '../utils/authForm';
import AuthDialog from './AuthDialog';

interface VerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  email: string;
  onSuccess: (session?: { token?: string; user?: User }) => void;
  title?: string;
  message?: string;
  onSubmitCode?: (code: string) => Promise<void>;
  onResendCode?: () => Promise<unknown>;
  onChangeEmail?: () => void;
}

function VerificationForm({
  onClose, email, onSuccess, title = 'Verify your email',
  message = 'Enter the six-digit code sent to:', onSubmitCode, onResendCode, onChangeEmail,
}: Omit<VerificationModalProps, 'isOpen'>) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<'verify' | 'resend' | null>(null);
  const codeField = useRef<HTMLInputElement>(null);

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setAction('verify');
    try {
      if (onSubmitCode) {
        await onSubmitCode(code);
        onSuccess();
      } else {
        const { data } = await api.post<{ token?: string; user?: User }>('/auth/verify', { email, code });
        onSuccess(data);
      }
    } catch (error) {
      setError(authRequestError(error, 'Could not verify the code. Try again.'));
    } finally {
      setAction(null);
    }
  };

  const resend = async () => {
    setAction('resend');
    setError('');
    setNotice('');
    try {
      if (onResendCode) await onResendCode();
      else await api.post('/auth/resend-verification', { email });
      setCode('');
      setNotice('A new code was requested. Check your email and use the latest code.');
      codeField.current?.focus();
    } catch (error) {
      setError(authRequestError(error, 'Could not resend your verification code.'));
    } finally {
      setAction(null);
    }
  };

  return <AuthDialog title={title} onClose={onClose}>
    <p>{message} <strong>{email}</strong></p>
    <form onSubmit={verify}>
      <div className="form-group">
        <label htmlFor="verification-code">Verification code</label>
        <input ref={codeField} id="verification-code" type="text" inputMode="numeric" autoComplete="one-time-code"
          value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          required pattern="[0-9]{6}" aria-invalid={Boolean(error) && code.length === 6}
          aria-describedby={error ? 'verification-error' : undefined} />
      </div>
      {error && <p id="verification-error" className="auth-error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="auth-options">
        {(!onSubmitCode || onResendCode) && <button type="button" className="auth-link-button" onClick={resend}
          disabled={action !== null || !email}>{action === 'resend' ? 'Sending…' : 'Resend code'}</button>}
        {onChangeEmail && <button type="button" className="auth-link-button" onClick={onChangeEmail}
          disabled={action !== null}>Change email</button>}
      </div>
      <button type="submit" className="auth-submit" disabled={action !== null || code.length !== 6}>
        {action === 'verify' ? 'Verifying…' : 'Verify'}
      </button>
    </form>
  </AuthDialog>;
}

export default function VerificationModal({ isOpen, ...props }: VerificationModalProps) {
  return isOpen ? <VerificationForm key={props.email} {...props} /> : null;
}
