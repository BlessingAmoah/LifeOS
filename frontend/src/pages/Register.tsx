import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import VerificationModal from '../components/VerificationModal';
import Footer from '../components/Footer';
import { authEmailRules, authRequestError } from '../utils/authForm';
import './Auth.css';

interface RegisterForm {
  email: string;
  password: string;
  confirmPassword: string;
}

const Register = () => {
  const navigate = useNavigate();
  const { setAuth } = useAuthStore();
  const { register, handleSubmit, reset, setFocus, formState: { errors, isSubmitting } } = useForm<RegisterForm>();
  const [error, setError] = useState('');
  const [showVerification, setShowVerification] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState('');
  const verificationButton = useRef<HTMLButtonElement>(null);
  const changeEmail = () => {
    setShowVerification(false);
    setRegisteredEmail('');
    requestAnimationFrame(() => setFocus('email'));
  };

  const openVerification = (email: string) => {
    reset();
    setRegisteredEmail(email);
    setShowVerification(true);
  };

  const onSubmit = async ({ email, password }: RegisterForm) => {
    setError('');
    try {
      await api.post('/auth/register', { email, password });
      openVerification(email);
    } catch (error) {
      const message = authRequestError(error, 'Could not create your account.');
      if (message.toLowerCase().includes('verification code already sent')) {
        openVerification(email);
      } else {
        setError(message);
      }
    }
  };

  return <div className="auth-page">
    <main className="auth-container">
      <div className="auth-card">
        <Link to="/" className="auth-brand">LifeOS</Link>
        <h1>Create account</h1>
        <p className="auth-intro">Start with one task. You can set up the rest later.</p>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {registeredEmail ? <>
          <p>Finish verifying <strong className="auth-email">{registeredEmail}</strong> to get started.</p>
          <button ref={verificationButton} type="button" className="auth-submit"
            onClick={() => setShowVerification(true)}>Enter verification code</button>
          <button type="button" className="auth-link-button" onClick={changeEmail}>Use a different email</button>
        </> : <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="form-group">
            <label htmlFor="signup-email">Email</label>
            <input id="signup-email" type="email" autoComplete="email" required
              aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'signup-email-error' : undefined}
              {...register('email', authEmailRules)} />
            {errors.email && <span id="signup-email-error" className="auth-field-error">{errors.email.message}</span>}
          </div>
          <div className="form-group">
            <label htmlFor="signup-password">Password</label>
            <input id="signup-password" type="password" autoComplete="new-password" required
              aria-invalid={Boolean(errors.password)} aria-describedby="signup-password-help"
              {...register('password', {
                required: 'Enter a password.',
                minLength: { value: 8, message: 'Use at least eight characters.' },
              })} />
            <span id="signup-password-help" className={errors.password ? 'auth-field-error' : 'auth-help'}>
              {errors.password?.message ?? 'Use at least eight characters.'}
            </span>
          </div>
          <div className="form-group">
            <label htmlFor="signup-confirm">Confirm password</label>
            <input id="signup-confirm" type="password" autoComplete="new-password" required
              aria-invalid={Boolean(errors.confirmPassword)}
              aria-describedby={errors.confirmPassword ? 'signup-confirm-error' : undefined}
              {...register('confirmPassword', {
                required: 'Confirm your password.',
                validate: (value, { password }) => value === password || 'Passwords do not match.',
              })} />
            {errors.confirmPassword &&
              <span id="signup-confirm-error" className="auth-field-error">{errors.confirmPassword.message}</span>}
          </div>
          <button type="submit" className="auth-submit" disabled={isSubmitting}>
            {isSubmitting ? 'Creating account…' : 'Sign Up'}
          </button>
        </form>}
        <p className="auth-link">Already have an account? <Link to="/login">Sign in</Link></p>
      </div>
      <VerificationModal isOpen={showVerification} onClose={() => {
        setShowVerification(false);
        requestAnimationFrame(() => verificationButton.current?.focus());
      }}
        email={registeredEmail} onChangeEmail={changeEmail} onSuccess={session => {
          if (session?.token && session.user?.id) {
            setAuth(session.user, session.token);
            navigate('/dashboard', { replace: true, state: { gettingStarted: true } });
          } else {
            navigate('/login', { replace: true, state: { gettingStarted: true } });
          }
        }} />
    </main>
    <Footer compact />
  </div>;
};

export default Register;
