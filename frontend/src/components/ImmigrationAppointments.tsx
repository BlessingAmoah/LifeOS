import { useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
import CardActions from './CardActions';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { isInHistoryYear } from '../utils/history';

type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';
type Appointment = {
  id: string;
  title: string;
  appointment_date: string;
  appointment_time: string | null;
  time_zone: string | null;
  location: string | null;
  notes: string | null;
  status: AppointmentStatus;
};
type Draft = Omit<Appointment, 'id'>;
const appointmentKey = ['immigration-appointments'];
export function useImmigrationAppointments(enabled = true) {
  return useQuery({
    queryKey: appointmentKey,
    queryFn: async ({ signal }) => (await api.get<Appointment[]>('/immigration-appointments', { signal })).data,
    enabled,
  });
}

export function isUpcomingAppointment(item: Appointment, today: string) {
  return item.status === 'scheduled' && item.appointment_date >= today;
}

const appointmentZoneLabels = new Map([
  ['America/Los_Angeles', 'PT'],
  ['America/Denver', 'MT'],
  ['America/Chicago', 'CT'],
  ['America/New_York', 'ET'],
]);

export function formatAppointmentTime({ appointment_time: time, time_zone: zone }: Appointment) {
  if (!time) return '';
  const [hours, minutes] = time.split(':');
  const hour = Number(hours);
  const label = zone ? appointmentZoneLabels.get(zone) ?? zone : '';
  return `${hour % 12 || 12}:${minutes} ${hour < 12 ? 'AM' : 'PM'}${label ? ` ${label}` : ''}`;
}

const defaultDraft = (today: string): Draft => ({
  title: '', appointment_date: today, appointment_time: '', time_zone: '', location: '', notes: '', status: 'scheduled',
});

const focusAppointment = (element: HTMLElement | null) => element?.focus();

export default function ImmigrationAppointments({ today, highlightedId, beforeEdit }: {
  today: string; highlightedId?: string | null; beforeEdit: (id: string, title: string, edit: () => void) => void;
}) {
  const client = useQueryClient();
  const [editor, setEditor] = useState<{ id?: string; draft: Draft } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const appointments = useImmigrationAppointments();
  const save = useMutation({
    mutationFn: async ({ id, draft }: { id?: string; draft: Draft }) => {
      const payload = { ...draft, title: draft.title.trim(), appointment_time: draft.appointment_time || null,
        time_zone: draft.appointment_time ? draft.time_zone : null };
      return id ? api.put(`/immigration-appointments/${id}`, payload) : api.post('/immigration-appointments', payload);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: appointmentKey });
      setEditor(null);
      setNotice('Appointment saved.');
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/immigration-appointments/${id}`),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: appointmentKey });
      setConfirmDelete(null);
      setNotice('Appointment deleted.');
    },
  });
  const open = (appointment?: Appointment) => {
    save.reset();
    remove.reset();
    setNotice('');
    setConfirmDelete(null);
    if (!appointment) {
      setEditor({ draft: defaultDraft(today) });
      return;
    }
    const { id, ...draft } = appointment;
    setEditor({ id, draft });
  };
  const change = <Field extends keyof Draft>(field: Field, value: Draft[Field]) =>
    setEditor(previous => previous && { ...previous, draft: { ...previous.draft, [field]: value } });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (editor && !save.isPending) save.mutate(editor);
  };
  const entries = appointments.data ?? [];
  const isUpcoming = (item: Appointment) => isUpcomingAppointment(item, today);
  const upcoming = entries.filter(isUpcoming);
  const year = useHistoryYear()?.year ?? null;
  const history = entries.filter(item => !isUpcoming(item) && isInHistoryYear(year, item.appointment_date)).reverse();
  const render = (item: Appointment) => <article key={item.id} className="deadline-card"
    tabIndex={item.id === highlightedId ? -1 : undefined}
    ref={item.id === highlightedId ? focusAppointment : undefined}
    data-highlighted={item.id === highlightedId || undefined}>
    <header className="deadline-header">
      <div>
        <h3>{item.title}</h3>
        <p className="deadline-meta"><time dateTime={item.appointment_date}>
          {format(parseISO(item.appointment_date), 'MMM d, yyyy')}</time>
          {item.appointment_time && ` · ${formatAppointmentTime(item)}`}</p>
      </div>
      <span>{item.status === 'scheduled' && item.appointment_date < today ? 'Past · scheduled' : item.status}</span>
    </header>
    {(item.location || item.notes) && <details><summary>{item.location ? 'Location and details' : 'Notes'}</summary>
      {item.location && <p>{item.location}</p>}
      {item.notes && <p>{item.notes}</p>}
    </details>}
    <div className="daily-actions deadline-actions">
      {confirmDelete === item.id ? <>
        <button type="button" className="btn-secondary" disabled={remove.isPending || !!editor}
          onClick={() => remove.mutate(item.id)}>Confirm delete</button>
        <button type="button" className="btn-secondary" disabled={remove.isPending}
          onClick={() => { remove.reset(); setConfirmDelete(null); }}>Keep appointment</button>
      </> : <CardActions name={item.title}>{close => <>
        <button type="button" className="btn-secondary" disabled={save.isPending || remove.isPending}
          onClick={() => { close(); beforeEdit(item.id, item.title, () => open(item)); }}>Edit</button>
        <button type="button" className="btn-secondary" disabled={remove.isPending || !!editor} onClick={() => {
          close(); remove.reset(); setNotice(''); setConfirmDelete(item.id);
        }}>Delete</button>
      </>}</CardActions>}
    </div>
    {confirmDelete === item.id && remove.isError && <p role="alert">Could not delete the appointment. Try again.</p>}
  </article>;

  return <section aria-label="Immigration appointments">
    <div className="daily-actions">
      <button type="button" className="btn-primary" disabled={!!editor || remove.isPending} onClick={() => open()}>Add appointment</button>
    </div>
    {editor && <form className="immigration-form" onSubmit={submit}>
      <h3>{editor.id ? 'Edit appointment' : 'New appointment'}</h3>
      <p className="immigration-view-hint">Use the time and time zone on your notice.</p>
      <fieldset className="deadline-form-grid appointment-fields" disabled={save.isPending}>
        <label className="form-group">Title <input required maxLength={160} value={editor.draft.title}
          onChange={event => change('title', event.target.value)} placeholder="e.g., Biometrics appointment" /></label>
        <label className="form-group">Date <input required type="date" value={editor.draft.appointment_date}
          onChange={event => change('appointment_date', event.target.value)} /></label>
        <label className="form-group">Time (optional) <input type="time" value={editor.draft.appointment_time ?? ''}
          onChange={event => change('appointment_time', event.target.value)} /></label>
        <label className="form-group">Time zone (optional) <input maxLength={80} disabled={!editor.draft.appointment_time}
          value={editor.draft.time_zone ?? ''} onChange={event => change('time_zone', event.target.value)} placeholder="e.g., Eastern Time" /></label>
        <label className="form-group">Location (optional) <input maxLength={255} value={editor.draft.location ?? ''}
          onChange={event => change('location', event.target.value)} /></label>
        <label className="form-group">Status <select value={editor.draft.status}
          onChange={event => change('status', event.target.value === 'completed' ? 'completed' : event.target.value === 'cancelled' ? 'cancelled' : 'scheduled')}>
          <option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
        </select></label>
        <label className="form-group">Notes (optional) <textarea rows={2} maxLength={4000} value={editor.draft.notes ?? ''}
          onChange={event => change('notes', event.target.value)} /></label>
      </fieldset>
      <div className="daily-actions">
        <button className="btn-primary" type="submit" disabled={save.isPending || !editor.draft.title.trim()}>
          {save.isPending ? 'Saving…' : 'Save appointment'}</button>
        <button className="btn-secondary" type="button" disabled={save.isPending} onClick={() => setEditor(null)}>Cancel</button>
      </div>
      {save.isError && <p role="alert">Could not save the appointment. Check the date and try again.</p>}
    </form>}
    <p role="status">{notice}</p>
    {appointments.isLoading && <LoadingSpinner message="Loading appointments..." />}
    {appointments.isError && <ErrorMessage message="Could not load appointments." onRetry={() => void appointments.refetch()} />}
    {appointments.isSuccess && <>
      <h2>Upcoming appointments</h2>
      {upcoming.length ? <div className="deadlines-list">{upcoming.map(render)}</div> : <p>No upcoming appointments.</p>}
      {history.length > 0 && <details className="deadline-group completed-deadlines"><summary>Past, completed or cancelled ({history.length})</summary>
        <div className="deadlines-list">{history.map(render)}</div>
      </details>}
      {year !== null && history.length === 0 && <p>No past appointments for {year}.</p>}
    </>}
  </section>;
}
