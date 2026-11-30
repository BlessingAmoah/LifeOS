import { useEffect, useRef, useState } from 'react';
import { authStorageKey, useAuthStore } from '../context/AuthContext';
import './IdleSessionWarning.css';

const idleMs = 5 * 60_000;
const warningMs = 60_000;
const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const;

export default function IdleSessionWarning() {
  const token = useAuthStore(state => state.token);
  const [seconds, setSeconds] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const extend = useRef<() => void>(() => {});
  const warning = seconds !== null;

  useEffect(() => {
    if (!token) {
      setSeconds(null);
      return;
    }

    const isCurrentSession = () => useAuthStore.getState().token === token;
    const remaining = () => {
      const { lastActivityAt } = useAuthStore.getState();
      return (lastActivityAt ?? Date.now()) + idleMs + warningMs - Date.now();
    };
    const check = () => {
      if (!isCurrentSession()) return;
      const ms = remaining();
      if (ms <= 0) useAuthStore.getState().logout();
      else setSeconds(ms <= warningMs ? Math.ceil(ms / 1000) : null);
    };
    const activity = (event: Event) => {
      if (!isCurrentSession()) return;
      if (remaining() <= warningMs) {
        check();
        return;
      }
      const { lastActivityAt, recordActivity } = useAuthStore.getState();
      const now = Date.now();
      if (event.type !== 'pointermove' || lastActivityAt === null || now - lastActivityAt >= 1000) {
        recordActivity(now);
      }
    };
    extend.current = () => {
      if (!isCurrentSession()) return;
      if (remaining() > 0) useAuthStore.getState().recordActivity(Date.now());
      check();
    };
    const sync = (event: StorageEvent) => {
      if (event.key !== authStorageKey || event.storageArea !== window.localStorage) return;
      void useAuthStore.persist.rehydrate();
      check();
    };

    if (useAuthStore.getState().lastActivityAt === null) useAuthStore.getState().recordActivity(Date.now());
    check();
    const interval = window.setInterval(check, 250);
    activityEvents.forEach(event => window.addEventListener(event, activity, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    window.addEventListener('storage', sync);
    return () => {
      window.clearInterval(interval);
      activityEvents.forEach(event => window.removeEventListener(event, activity, true));
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('storage', sync);
    };
  }, [token]);

  useEffect(() => {
    const element = dialog.current;
    if (warning && element && !element.open) element.showModal();
    if (!warning && element?.open) element.close();
  }, [warning]);

  return (
    <dialog
      ref={dialog}
      className="idle-session-dialog"
      role="alertdialog"
      aria-labelledby="idle-session-title"
      aria-describedby="idle-session-description"
      onCancel={event => event.preventDefault()}
    >
      <h2 id="idle-session-title">Still there?</h2>
      <p id="idle-session-description">You&apos;ve been inactive for five minutes. Stay signed in to continue, or you&apos;ll be signed out automatically.</p>
      <p role="timer" aria-label="Time remaining">
        {seconds ?? 0} {seconds === 1 ? 'second' : 'seconds'} until sign-out
      </p>
      <button className="btn-primary" type="button" onClick={() => extend.current()}>Stay signed in</button>
    </dialog>
  );
}
