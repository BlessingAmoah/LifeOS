import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import DetailPanel from './DetailPanel';

export interface SnoozedReminder {
  id: string;
  date: string;
  title: string;
  until: number;
}

export const reminderKey = ({ id, date }: Pick<SnoozedReminder, 'id' | 'date'>) => `${id}:${date}`;

export function useReminderSnoozes(userId?: string) {
  const key = userId ? `lifeos-reminder-snoozes:${userId}` : null;
  const [entries, setEntries] = useState(() => readLocalWorkspace<SnoozedReminder[]>(key, []));
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState(false);
  useEffect(() => {
    const wake = () => setNow(Date.now());
    const next = Math.min(...entries.filter(entry => entry.until > now).map(entry => entry.until));
    const timer = Number.isFinite(next) ? window.setTimeout(wake, Math.min(2 ** 31 - 1, next - Date.now())) : undefined;
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
    };
  }, [entries, now]);
  const save = (next: SnoozedReminder[]) => {
    const success = writeLocalWorkspace(key, next);
    setError(!success);
    if (success) {
      setNow(Date.now());
      setEntries(next);
    }
    return success;
  };
  return { entries, save, now, error };
}

export default function ReminderSnooze({ reminders, save }: {
  reminders: Pick<SnoozedReminder, 'id' | 'date' | 'title'>[];
  save: (entry: SnoozedReminder) => boolean;
}) {
  return <DetailPanel title="Snooze a reminder" trigger="Snooze" triggerLabel="Snooze a reminder"
    triggerClassName="dashboard-snooze-trigger" centered>{close =>
      <SnoozeChoices reminders={reminders} save={entry => {
        const saved = save(entry);
        if (saved) close();
        return saved;
      }} />}
  </DetailPanel>;
}

function SnoozeChoices({ reminders, save }: {
  reminders: Pick<SnoozedReminder, 'id' | 'date' | 'title'>[]; save: (entry: SnoozedReminder) => boolean;
}) {
  const [selection, setSelection] = useState(() => reminders.length === 1 ? reminderKey(reminders[0]) : '');
  const reminder = reminders.find(item => reminderKey(item) === selection);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const lastMinute = new Date();
  lastMinute.setHours(23, 59, 0, 0);
  const untilTomorrow = () => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return date.setHours(8, 0, 0, 0);
  };
  const snooze = (until: number) => {
    if (reminder && !save({ ...reminder, until })) setError('Could not save this snooze in this browser.');
  };
  return <>
    <label>Reminder <select aria-label="Reminder" value={selection} onChange={event => setSelection(event.currentTarget.value)}>
      <option value="">Choose a reminder</option>
      {reminders.map(item => <option key={reminderKey(item)} value={reminderKey(item)}>{item.title} · {item.date}</option>)}
    </select></label>
    <div className="daily-actions">
      <button type="button" className="btn-secondary" disabled={!reminder || lastMinute.getTime() <= Date.now()}
        onClick={() => snooze(Math.min(Date.now() + 3 * 60 * 60 * 1000, lastMinute.getTime()))}>Later today</button>
      <button type="button" className="btn-secondary" disabled={!reminder} onClick={() => snooze(untilTomorrow())}>Tomorrow</button>
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      const date = new Date(custom);
      if (date.getTime() > Date.now() && format(date, "yyyy-MM-dd'T'HH:mm") === custom) snooze(date.getTime());
      else setError('Choose a future date and time that exists in your time zone.');
    }}>
      <label>Custom wake time <input type="datetime-local" required value={custom}
        onChange={event => { setCustom(event.currentTarget.value); setError(''); }} /></label>
      <button type="submit" className="btn-primary" disabled={!reminder}>Snooze until this time</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </>;
}
