import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import AuthDialog from '../components/AuthDialog';
import Footer from '../components/Footer';
import VerificationModal from '../components/VerificationModal';
import { authEmailRules, authRequestError } from '../utils/authForm';
import { signInDestination } from '../utils/signInDestination';
import './Auth.css';

interface LoginForm {
  email: string;
  password: string;
}

const Login = () => {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [params] = useSearchParams();
  const { setAuth } = useAuthStore();
  const { register, handleSubmit, getValues, trigger, setFocus, setValue,
    formState: { errors, isSubmitting } } = useForm<LoginForm>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [verificationEmail, setVerificationEmail] = useState('');
  const [showPasswordReset, setShowPasswordReset] = useState(false);
  const [verifiedHere, setVerifiedHere] = useState(false);

  const onSubmit = async (data: LoginForm) => {
    try {
      setError('');
      setNotice('');
      const response = await api.post('/auth/login', data);
      setAuth(response.data.user, response.data.token);
      const [pathname, search = ''] = (params.get('next') ?? '').split('?');
      navigate(signInDestination(pathname, search), {
        replace: true, state: { gettingStarted: Boolean(state?.gettingStarted || verifiedHere) },
      });
    } catch (error) {
      setError(authRequestError(error, 'Could not sign in. Try again.'));
    }
  };

  return <div className="auth-page">
    <main className="auth-container">
      <div className="auth-card">
        <Link to="/" className="auth-brand">LifeOS</Link>
        <h1>Sign In</h1>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {notice && <p className="auth-notice" role="status">{notice}</p>}
        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input type="email" id="email" autoComplete="username" required
              aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'signin-email-error' : undefined}
              {...register('email', authEmailRules)} />
            {errors.email && <span id="signin-email-error" className="auth-field-error">{errors.email.message}</span>}
          </div>
          <div className="form-group">
            <label htmlFor="password">Password</label>
            <input type="password" id="password" autoComplete="current-password" required
              aria-invalid={Boolean(errors.password)}
              aria-describedby={errors.password ? 'signin-password-error' : undefined}
              {...register('password', { required: 'Enter your password.' })} />
            {errors.password && <span id="signin-password-error" className="auth-field-error">{errors.password.message}</span>}
          </div>
          <button type="submit" className="auth-submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign In'}</button>
          <div className="auth-options">
            <button type="button" className="auth-link-button" disabled={isSubmitting}
              onClick={() => setShowPasswordReset(true)}>Forgot password?</button>
            <button type="button" className="auth-link-button" disabled={isSubmitting} onClick={async () => {
              if (await trigger('email', { shouldFocus: true })) setVerificationEmail(getValues('email'));
            }}>Verify email</button>
          </div>
        </form>
        <p className="auth-link">Don't have an account? <Link to="/register">Sign up</Link></p>
      </div>

      <VerificationModal isOpen={Boolean(verificationEmail)} email={verificationEmail}
        onClose={() => setVerificationEmail('')} onSuccess={() => {
          setVerificationEmail('');
          setVerifiedHere(true);
          setError('');
          setNotice('Email verified. Sign in to continue.');
        }} />
      {showPasswordReset && <PasswordResetModal initialEmail={getValues('email') ?? ''}
        onClose={() => setShowPasswordReset(false)} onSuccess={email => {
          setShowPasswordReset(false);
          setError('');
          setValue('email', email, { shouldValidate: true });
          setValue('password', '');
          setNotice('Password reset. Sign in with your new password.');
          requestAnimationFrame(() => setFocus('password'));
        }} />}
    </main>
    <Footer compact />
  </div>;
};

const PasswordResetModal = ({ initialEmail, onClose, onSuccess }: {
  initialEmail: string; onClose: () => void; onSuccess: (email: string) => void;
}) => {
  const [email, setEmail] = useState(initialEmail);
  const [confirm, setConfirm] = useState(false);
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
      {error && <p className="auth-error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <button type="submit" className="auth-submit" disabled={action !== null}>
        {confirm ? action === 'reset' ? 'Resetting…' : 'Reset password' : action === 'send' ? 'Sending…' : 'Send reset code'}
      </button>
      {confirm && <div className="auth-options">
        <button type="button" className="auth-link-button" disabled={action !== null} onClick={() => void sendCode()}>
          {action === 'send' ? 'Sending…' : 'Resend code'}
        </button>
        <button type="button" className="auth-link-button" disabled={action !== null} onClick={() => {
          setConfirm(false);
          setCode('');
          setNewPassword('');
          setError('');
          setNotice('');
        }}>Change email</button>
      </div>}
    </form>
  </AuthDialog>;
};

export default Login;
