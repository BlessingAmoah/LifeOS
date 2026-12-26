import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
import ConfirmButton from './ConfirmButton';
import DetailPanel from './DetailPanel';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { isInHistoryYear } from '../utils/history';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { appointmentKey, formatAppointmentTime, isUpcomingAppointment, useImmigrationAppointments, type Appointment } from '../hooks/useImmigrationAppointments';

type Draft = Omit<Appointment, 'id'>;

const defaultDraft = (today: string): Draft => ({
  title: '', appointment_date: today, appointment_time: '', time_zone: '', location: '', notes: '', status: 'scheduled',
});

const focusAppointment = (element: HTMLElement | null) => element?.focus();
const calendarLabel = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const noticeTime = (item: Appointment) => !item.appointment_time ? 'Time not recorded'
  : `${formatAppointmentTime(item)}${item.time_zone ? '' : ' · Time zone not recorded'}`;
const statusLabel = (item: Appointment, today: string) => item.status === 'scheduled'
  ? item.appointment_date < today ? 'Past · still scheduled' : 'Scheduled'
  : item.status === 'completed' ? 'Completed' : 'Cancelled';
const compareAppointments = (a: Appointment, b: Appointment) => a.appointment_date.localeCompare(b.appointment_date)
  || (a.appointment_time || '99:99').localeCompare(b.appointment_time || '99:99') || a.id.localeCompare(b.id);
const noSharedAppointments: ReadonlySet<string> = new Set();

export default function ImmigrationAppointments({ today, highlightedId, beforeEdit, sharedIds = noSharedAppointments }: {
  today: string; highlightedId?: string | null; beforeEdit: (id: string, title: string, edit: () => void) => void;
  sharedIds?: ReadonlySet<string>;
}) {
  const client = useQueryClient();
  const userId = useAuthStore(auth => auth.user?.id);
  const layoutKey = userId ? `lifeos-immigration-appointments-layout:${userId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const year = useHistoryYear()?.year ?? null;
  const [selectedPeriod, setPeriod] = useState<'upcoming' | 'history'>();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editor, setEditor] = useState<{ id?: string; draft: Draft } | null>(null);
  const [notice, setNotice] = useState('');
  const [savedId, setSavedId] = useState<string>();
  const [focusSavedId, setFocusSavedId] = useState<string>();
  const agendaTitle = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const editorDialog = useRef<HTMLDialogElement>(null);
  const editorTitle = useRef<HTMLInputElement>(null);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const editorOpen = !!editor;
  const appointments = useImmigrationAppointments();
  const resetFilters = () => { setSearch(''); setStatusFilter(''); };
  const save = useMutation({
    mutationFn: async ({ id, draft }: { id?: string; draft: Draft }) => {
      const payload = { ...draft, title: draft.title.trim(), appointment_time: draft.appointment_time || null,
        time_zone: draft.appointment_time ? draft.time_zone : null };
      return (id ? await api.put<Appointment>(`/immigration-appointments/${id}`, payload)
        : await api.post<Appointment>('/immigration-appointments', payload)).data;
    },
    onSuccess: async appointment => {
      await client.invalidateQueries({ queryKey: appointmentKey });
      resetFilters();
      setPeriod(isUpcomingAppointment(appointment, today) ? 'upcoming' : 'history');
      setSavedId(appointment.id);
      setFocusSavedId(appointment.id);
      editorTrigger.current = null;
      setEditor(null);
      setNotice('Appointment saved.');
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/immigration-appointments/${id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: appointmentKey });
      setNotice('Appointment deleted.');
    },
  });
  useEffect(() => {
    if (!editorOpen) return;
    const dialog = editorDialog.current;
    dialog?.showModal();
    editorTitle.current?.focus();
    return () => { dialog?.close(); };
  }, [editorOpen]);
  useEffect(() => {
    if (editorOpen || !focusSavedId) return;
    const target = document.getElementById(`immigration-appointment-${focusSavedId}`);
    (target ?? agendaTitle.current)?.focus();
    setFocusSavedId(undefined);
  }, [editorOpen, focusSavedId]);
  const open = (appointment: Appointment | undefined, trigger: HTMLButtonElement | null) => {
    save.reset();
    remove.reset();
    setNotice('');
    editorTrigger.current = trigger;
    if (!appointment) {
      setEditor({ draft: defaultDraft(today) });
      return;
    }
    const { id, ...draft } = appointment;
    setEditor({ id, draft });
  };
  const closeEditor = () => {
    if (save.isPending) return;
    editorDialog.current?.close();
    setEditor(null);
    (editorTrigger.current?.isConnected ? editorTrigger.current : agendaTitle.current)?.focus();
    editorTrigger.current = null;
  };
  const change = <Field extends keyof Draft>(field: Field, value: Draft[Field]) =>
    setEditor(previous => previous && { ...previous, draft: { ...previous.draft, [field]: value } });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (editor && !save.isPending) save.mutate(editor);
  };
  const entries = [...(appointments.data ?? [])].sort(compareAppointments);
  const isUpcoming = (item: Appointment) => isUpcomingAppointment(item, today);
  const upcoming = entries.filter(isUpcoming);
  const history = entries.filter(item => !isUpcoming(item)
    && (item.id === highlightedId || item.id === savedId || isInHistoryYear(year, item.appointment_date))).reverse();
  const period = selectedPeriod ?? (history.some(item => item.id === highlightedId) ? 'history' : 'upcoming');
  const keyword = search.trim().toLowerCase();
  const activeStatus = period === 'history' ? statusFilter : '';
  const filtered = (period === 'upcoming' ? upcoming : history).filter(item =>
    (!activeStatus || item.status === activeStatus) && `${item.title} ${item.location ?? ''}`.toLowerCase().includes(keyword));
  const agenda = new Map<string, Appointment[]>();
  for (const item of filtered) {
    const day = agenda.get(item.appointment_date) ?? [];
    day.push(item);
    agenda.set(item.appointment_date, day);
  }
  const renderDetails = (item: Appointment, close: () => void, triggerId: string) => <>
    <p className="deadline-meta"><time dateTime={item.appointment_date}>{calendarLabel(item.appointment_date)}</time> · {noticeTime(item)}</p>
    <p className="appointment-badge">{statusLabel(item, today)}</p>
    <div><h4>Location</h4><p>{item.location || 'Location not recorded'}</p></div>
    <div><h4>Notes</h4><p className="appointment-notes">{item.notes || 'No notes recorded.'}</p></div>
    {remove.isError && remove.variables === item.id && <p role="alert">Could not delete the appointment. Try again.</p>}
    <div className="appointment-actions">
      <button type="button" className="btn-secondary" disabled={save.isPending || remove.isPending}
        onClick={() => {
          const button = document.getElementById(triggerId) as HTMLButtonElement | null;
          close();
          beforeEdit(item.id, item.title, () => open(item, button));
        }}>Edit appointment</button>
      <ConfirmButton className="btn-secondary" disabled={remove.isPending}
        confirmationTitle={`Delete "${item.title}"?`}
        consequence="This permanently removes the appointment and its links to any cases." confirmLabel="Delete appointment"
        onConfirm={() => remove.mutate(item.id, { onSuccess: () => {
          close();
          agendaTitle.current?.focus();
        } })}>Delete appointment</ConfirmButton>
    </div>
  </>;
  const detailButton = (item: Appointment, spotlight = false) => {
    const id = `immigration-appointment-${spotlight ? 'next' : 'details'}-${item.id}`;
    return <DetailPanel title={item.title} trigger={spotlight ? 'View appointment' : 'Details'}
      triggerLabel={spotlight ? undefined : `Details: ${item.title}`} triggerId={id}
      onOpen={() => { if (!remove.isPending) remove.reset(); }}>
      {close => renderDetails(item, close, id)}
    </DetailPanel>;
  };
  const render = (item: Appointment) => <article key={item.id} id={`immigration-appointment-${item.id}`} className="deadline-card appointment-card"
    tabIndex={-1} aria-labelledby={`appointment-title-${item.id}`} aria-describedby={`appointment-date-${item.appointment_date}`}
    ref={item.id === highlightedId ? focusAppointment : undefined}
    data-highlighted={item.id === highlightedId || undefined}>
    <header className="deadline-header">
      <div>
        <h3 id={`appointment-title-${item.id}`}>{item.title}</h3>
        <p className="deadline-meta">{noticeTime(item)}</p>
        <p className="deadline-meta">{item.location || 'Location not recorded'}</p>
        <div className="appointment-actions"><span className="appointment-badge">{statusLabel(item, today)}</span>
          {sharedIds.has(item.id) && <span className="appointment-badge">Shared step</span>}
        </div>
      </div>
    </header>
    <div className="appointment-card-actions">{detailButton(item)}</div>
  </article>;

  return <section className="immigration-appointments" aria-labelledby="appointments-title">
    <header className="appointment-bar appointment-intro">
      <div><h2 id="appointments-title">Appointments</h2><p className="deadline-meta">Keep the date, time zone, and location from your notice together.</p></div>
      <button type="button" className="btn-primary" disabled={editorOpen || remove.isPending}
        onClick={event => open(undefined, event.currentTarget)}>Add appointment</button>
    </header>
    {editor && <dialog ref={editorDialog} className="detail-panel detail-panel-centered appointment-editor"
      aria-labelledby="appointment-editor-title" onCancel={event => { event.preventDefault(); closeEditor(); }}>
      <header className="detail-panel-heading"><h3 id="appointment-editor-title">{editor.id ? 'Edit appointment' : 'New appointment'}</h3></header>
      <form className="detail-panel-content immigration-form" onSubmit={submit}>
      <p className="immigration-view-hint">Use the time and time zone on your notice.</p>
      <fieldset className="deadline-form-grid appointment-fields" disabled={save.isPending}>
        <label className="form-group">Title <input ref={editorTitle} required maxLength={160} value={editor.draft.title}
          onChange={event => change('title', event.target.value)} placeholder="e.g., Biometrics appointment" /></label>
        <label className="form-group">Date <input required type="date" value={editor.draft.appointment_date}
          onChange={event => change('appointment_date', event.target.value)} /></label>
        <label className="form-group">Time (optional) <input type="time" value={editor.draft.appointment_time ?? ''}
          onChange={event => change('appointment_time', event.target.value)} /></label>
        <label className="form-group">Time zone (optional) <input maxLength={80} disabled={!editor.draft.appointment_time}
          value={editor.draft.time_zone ?? ''} onChange={event => change('time_zone', event.target.value)} placeholder="e.g., Eastern Time" /></label>
        <label className="form-group">Location (optional) <input maxLength={255} value={editor.draft.location ?? ''}
          onChange={event => change('location', event.target.value)} /></label>
        <label className="form-group"><span id="appointment-editor-status-label">Status</span> <select aria-labelledby="appointment-editor-status-label" value={editor.draft.status}
          onChange={event => change('status', event.target.value === 'completed' ? 'completed' : event.target.value === 'cancelled' ? 'cancelled' : 'scheduled')}>
          <option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
        </select></label>
        <label className="form-group">Notes (optional) <textarea rows={2} maxLength={4000} value={editor.draft.notes ?? ''}
          onChange={event => change('notes', event.target.value)} /></label>
      </fieldset>
      <div className="daily-actions">
        <button className="btn-primary" type="submit" disabled={save.isPending || !editor.draft.title.trim()}>
          {save.isPending ? 'Saving…' : 'Save appointment'}</button>
        <button className="btn-secondary" type="button" disabled={save.isPending} onClick={closeEditor}>Cancel</button>
      </div>
      {save.isError && <p role="alert">Could not save the appointment. Check the date and try again.</p>}
      </form>
    </dialog>}
    {notice && <p role="status">{notice}</p>}
    {appointments.isLoading && <LoadingSpinner message="Loading appointments..." />}
    {appointments.isError && <ErrorMessage message="Could not load appointments." onRetry={() => void appointments.refetch()} />}
    {appointments.data && <>
      {upcoming[0] && <section className="appointment-bar appointment-spotlight" aria-labelledby="next-appointment-title">
        <div>
          <p className="appointment-eyebrow">Next appointment</p>
          <h3 id="next-appointment-title">{upcoming[0].title}</h3>
          <p className="deadline-meta"><time dateTime={upcoming[0].appointment_date}>{calendarLabel(upcoming[0].appointment_date)}</time> · {noticeTime(upcoming[0])}</p>
          <p>{upcoming[0].location || 'Location not recorded'}</p>
        </div>
        {detailButton(upcoming[0], true)}
      </section>}
      <section className="appointment-agenda" aria-labelledby="appointment-agenda-title" data-layout={layout}>
        <header className="appointment-bar">
          <h3 id="appointment-agenda-title" tabIndex={-1} ref={agendaTitle}>Appointment agenda</h3>
          <div className="appointment-actions" role="group" aria-label="Appointment layout">
            {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
              aria-pressed={layout === mode} onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>
              {mode === 'list' ? 'List' : 'Grid'}
            </button>)}
          </div>
        </header>
        <div className="appointment-actions" role="group" aria-label="Appointment period">
          <button type="button" className="btn-secondary" aria-pressed={period === 'upcoming'}
            onClick={() => setPeriod('upcoming')}>Upcoming ({upcoming.length})</button>
          <button type="button" className="btn-secondary" aria-pressed={period === 'history'}
            onClick={() => setPeriod('history')}>History ({history.length})</button>
        </div>
        <div className="appointment-filters">
          <label>Search appointments<input ref={searchInput} type="search" value={search} placeholder="Search title or location"
            onChange={event => setSearch(event.target.value)} /></label>
          {period === 'history' && <label><span id="appointment-history-status-label">History status</span>
            <select aria-labelledby="appointment-history-status-label" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option><option value="scheduled">Past, still scheduled</option>
              <option value="completed">Completed</option><option value="cancelled">Cancelled</option>
            </select>
          </label>}
        </div>
        <div className="appointment-bar"><p role="status" className="deadline-meta">
          {filtered.length} {filtered.length === 1 ? 'appointment' : 'appointments'} shown
        </p>{(keyword || activeStatus) && <button type="button" className="btn-secondary" onClick={() => {
          resetFilters(); searchInput.current?.focus();
        }}>Clear filters</button>}</div>
        {[...agenda].map(([date, items]) => <section className="appointment-day" key={date}>
          <h4 id={`appointment-date-${date}`}>{date === today ? 'Today · ' : ''}<time dateTime={date}>{calendarLabel(date)}</time></h4>
          <div className="deadlines-list">{items.map(render)}</div>
        </section>)}
        {!filtered.length && <p>{keyword || activeStatus ? 'No appointments match these filters.' :
          period === 'upcoming' ? 'No upcoming appointments.' : year === null ? 'No past appointments yet.' : `No past appointments for ${year}.`}</p>}
      </section>
    </>}
  </section>;
}
