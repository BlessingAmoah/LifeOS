import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useForm } from 'react-hook-form';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import ConfirmButton from '../components/ConfirmButton';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { fetchHistory, isInHistoryYear } from '../utils/history';
import { CareerScheduleTime, changeInterviewFollowUp, interviewOutcomes, interviewTypes, scheduleInput, type InterviewPrep } from './careerInterviewSchedule';
import './CareerInterviews.css';

const key = ['interview-prep'] as const;
const libraryKey = [...key, 'library'] as const;
const views = { all: 'All', upcoming: 'Upcoming', followup: 'Follow-ups', history: 'History' } as const;
const panels = { prep: 'Prep', practice: 'Practice Q&A', followup: 'Debrief & follow-up' } as const;
const zones = ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London',
  'Europe/Paris', 'Africa/Accra', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'];
type View = keyof typeof views;
type Panel = keyof typeof panels;
type InterviewForm = {
  company: string; role: string; interview_date: string; interview_time: string; interview_time_zone: string;
  follow_up_local: string; follow_up_time_zone: string; interview_type: keyof typeof interviewTypes | '';
  stage: string; preparation_notes: string; questions_prepared: string; answers_prepared: string;
  feedback: string; outcome: InterviewPrep['outcome']; follow_up_actions: string;
};
type InterviewPatch = Partial<{ [Field in keyof InterviewForm]:
  Field extends 'questions_prepared' | 'answers_prepared' | 'follow_up_actions' ? string[] : InterviewForm[Field] | null }>;
const titleId = (id: string) => `career-interview-title-${id}`;
const actionId = (id: string) => `career-interview-actions-${id}`;
const workspaceId = (id: string) => `career-interview-workspace-${id}`;
const interviewName = (row: InterviewPrep) => `${row.role} at ${row.company}`;
const calendarDay = (row: InterviewPrep) => row.interview_date?.slice(0, 10);
const openFollowUp = (row: InterviewPrep) => !!row.follow_up_at && !row.follow_up_completed_at && row.outcome !== 'withdrawn';
const upcomingInterview = (row: InterviewPrep, now: number, today: string) => row.outcome === 'pending' &&
  (row.interview_at ? Date.parse(row.interview_at) >= now : (calendarDay(row) ?? '') >= today);
const interviewOrder = (row: InterviewPrep) =>
  row.interview_at ? Date.parse(row.interview_at) : calendarDay(row) ? Date.parse(`${calendarDay(row)}T23:59:59.999`) : -Infinity;
const errorText = (error: unknown, fallback: string) => {
  const message = isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : null;
  return message || fallback;
};
const lines = (text: string) => text.split(/\r?\n/).map(line => line.trim());
function practiceLines(text: string) {
  const result = lines(text);
  while (result[result.length - 1] === '') result.pop();
  return result;
}

function InterviewTime({ row }: { row: InterviewPrep }) {
  return row.interview_at ? <CareerScheduleTime date={row.interview_at} zone={row.interview_time_zone} includeYear />
    : row.interview_date ? <><CareerScheduleTime date={row.interview_date.slice(0, 10)} includeYear /> · Time not set</>
      : <>Not scheduled</>;
}

function InterviewDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="detail-panel detail-panel-centered career-interview-dialog" aria-labelledby="career-interview-dialog-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="detail-panel-heading"><h2 id="career-interview-dialog-title">{title}</h2></header>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}

function InterviewEditor({ row, openAtFollowUp, busy, error, onSave, onClose }: {
  row?: InterviewPrep; openAtFollowUp?: boolean; busy: boolean; error: unknown;
  onSave: (patch: InterviewPatch) => void; onClose: () => void;
}) {
  const { register, handleSubmit, formState: { dirtyFields, errors } } = useForm<InterviewForm>({
    defaultValues: {
      company: row?.company ?? '', role: row?.role ?? '', interview_date: row ? calendarDay(row) ?? '' : '',
      interview_time: scheduleInput(row?.interview_at, row?.interview_time_zone).slice(11),
      interview_time_zone: row?.interview_time_zone ?? '', follow_up_local: scheduleInput(row?.follow_up_at, row?.follow_up_time_zone),
      follow_up_time_zone: row?.follow_up_time_zone ?? '', interview_type: row?.interview_type ?? '',
      stage: row?.stage ?? '', outcome: row?.outcome ?? 'pending', preparation_notes: row?.preparation_notes ?? '',
      questions_prepared: row?.questions_prepared?.join('\n') ?? '', answers_prepared: row?.answers_prepared?.join('\n') ?? '',
      feedback: row?.feedback ?? '', follow_up_actions: row?.follow_up_actions?.join('\n') ?? '',
    },
  });
  const followUpInput = useRef<HTMLInputElement | null>(null);
  const followUpField = register('follow_up_local');
  useEffect(() => { if (openAtFollowUp) followUpInput.current?.focus(); }, [openAtFollowUp]);
  return <InterviewDialog title={row ? 'Edit interview' : 'Add interview'} onClose={() => { if (!busy) onClose(); }}>
    <form className="career-interview-stack" onSubmit={handleSubmit(data => {
      const patch: InterviewPatch = {};
      for (const field of ['company', 'role', 'stage', 'preparation_notes', 'feedback', 'outcome'] as const) {
        if (!row || dirtyFields[field]) Object.assign(patch, { [field]: data[field].trim() });
      }
      if (!row || dirtyFields.interview_type) patch.interview_type = data.interview_type || null;
      if (!row || dirtyFields.questions_prepared) patch.questions_prepared = practiceLines(data.questions_prepared);
      if (!row || dirtyFields.answers_prepared) patch.answers_prepared = practiceLines(data.answers_prepared);
      if (!row || dirtyFields.follow_up_actions) patch.follow_up_actions = lines(data.follow_up_actions).filter(Boolean);
      if (!row || dirtyFields.interview_date || dirtyFields.interview_time || dirtyFields.interview_time_zone) {
        patch.interview_date = data.interview_date || null;
        patch.interview_time = data.interview_time || null;
        patch.interview_time_zone = data.interview_time ? data.interview_time_zone.trim() || null : null;
      }
      if (!row || dirtyFields.follow_up_local || dirtyFields.follow_up_time_zone) {
        patch.follow_up_local = data.follow_up_local || null;
        patch.follow_up_time_zone = data.follow_up_local ? data.follow_up_time_zone.trim() || null : null;
      }
      onSave(patch);
    })}>
      <fieldset className="career-interview-fields" disabled={busy}>
        <div className="career-interview-field-grid">
          <label>Company * <input required maxLength={255} aria-invalid={!!errors.company}
            {...register('company', { validate: value => !!value.trim() || 'Enter a company.' })} /></label>
          <label>Role * <input required maxLength={255} aria-invalid={!!errors.role}
            {...register('role', { validate: value => !!value.trim() || 'Enter a role.' })} /></label>
          <label>Type <select aria-label="Type" {...register('interview_type')}><option value="">Not set</option>
            {Object.entries(interviewTypes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label>
          <label>Round / stage <input maxLength={50} placeholder="e.g., Infrastructure deep dive" {...register('stage')} /></label>
          <label>Interview date <input type="date" {...register('interview_date')} /></label>
          <label>Interview time <input type="time" {...register('interview_time', {
            validate: (time, values) => !time || !!values.interview_date || 'Add an interview date or remove the time.',
          })} /></label>
          <label>Interview time zone <input list="career-interview-zones" placeholder="America/New_York" {...register('interview_time_zone', {
            validate: (zone, values) => !values.interview_time || !!zone.trim() || 'Choose a time zone for the interview time.',
          })} /></label>
          <label>Outcome <select aria-label="Outcome" {...register('outcome')}>
            {Object.entries(interviewOutcomes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label>
        </div>
        <label>Prep notes <textarea rows={3} {...register('preparation_notes')} /></label>
        <div className="career-interview-field-grid">
          <label>Questions, one per line <textarea rows={4} {...register('questions_prepared')} /></label>
          <label>Answers, on matching lines <textarea rows={4} {...register('answers_prepared')} /></label>
        </div>
        <label>Interview feedback <textarea rows={3} {...register('feedback')} /></label>
        <label>Follow-up actions, one per line <textarea rows={2} {...register('follow_up_actions')} /></label>
        <div className="career-interview-field-grid">
          <label>Follow-up date and time <input type="datetime-local" {...followUpField}
            ref={input => { followUpField.ref(input); followUpInput.current = input; }} /></label>
          <label>Follow-up time zone <input list="career-interview-zones" placeholder="America/New_York" {...register('follow_up_time_zone', {
            validate: (zone, values) => !values.follow_up_local || !!zone.trim() || 'Choose a time zone for the follow-up.',
          })} /></label>
        </div>
        <datalist id="career-interview-zones">{zones.map(zone => <option key={zone} value={zone} />)}</datalist>
      </fieldset>
      {Object.entries(errors).map(([field, issue]) => <p role="alert" key={field}>{issue.message}</p>)}
      {!!error && <ErrorMessage message={errorText(error, 'Could not save your interview. Your changes are still here.')} />}
      <div className="career-interview-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save interview'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </InterviewDialog>;
}

function InterviewWorkspace({ row, panel, onPanel, onClose, onEdit, complete, busy, error, completed }: {
  row: InterviewPrep; panel: Panel; onPanel: (panel: Panel) => void; onClose: () => void;
  onEdit: () => void; complete: () => void; busy: boolean; error: unknown; completed: boolean;
}) {
  const questions = row.questions_prepared ?? [];
  const answers = row.answers_prepared ?? [];
  const completedStatus = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (completed) completedStatus.current?.focus(); }, [completed]);
  return <InterviewDialog title={`${row.company} · ${row.role}`} onClose={onClose}>
    <div className="career-interview-stack">
      <div className="career-interview-bar">
        <p>{row.stage && `${row.stage} · `}<InterviewTime row={row} /></p>
        <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
      </div>
      <div className="career-interview-options" role="group" aria-label="Interview workspace panels">
        {(Object.keys(panels) as Panel[]).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={mode === panel}
          onClick={() => onPanel(mode)}>{panels[mode]}</button>)}
      </div>
      <div className="career-interview-workspace career-interview-stack" key={panel}>
        {panel === 'prep' && <><h3>Prep notes</h3><p className="career-interview-copy">{row.preparation_notes || 'No prep notes yet.'}</p></>}
        {panel === 'practice' && <><h3>Practice questions</h3>
          {!questions.length && !answers.length && <p>No practice questions or answers yet.</p>}
          {Array.from({ length: Math.max(questions.length, answers.length) }, (_, index) =>
            (questions[index] || answers[index]) && <details className="career-interview-question" key={index}>
              <summary>{questions[index] || `Answer ${index + 1} · No question entered`}</summary>
              <p className="career-interview-copy">{answers[index] || 'No answer drafted yet.'}</p>
            </details>)}
        </>}
        {panel === 'followup' && <>
          <h3>Debrief</h3><p>Outcome: {interviewOutcomes[row.outcome]}</p>
          <p className="career-interview-copy">{row.feedback || 'No interview feedback yet.'}</p>
          <h3>Follow-up</h3>
          {row.follow_up_at ? <p><CareerScheduleTime date={row.follow_up_at} zone={row.follow_up_time_zone} includeYear />
            {row.follow_up_completed_at ? ' · Completed' : row.outcome === 'withdrawn' ? ' · Interview withdrawn' : ''}</p>
            : <p>No follow-up scheduled.</p>}
          {!!row.follow_up_actions?.length && <ul>
            {row.follow_up_actions.map((action, index) => <li key={index}>{action}</li>)}
          </ul>}
          {openFollowUp(row) && <div><ConfirmButton className="btn-secondary" disabled={busy}
            confirmationTitle="Mark this follow-up complete?" consequence="The original schedule and interview outcome will be kept."
            confirmLabel="Mark complete" onConfirm={complete}>Mark follow-up complete</ConfirmButton></div>}
          {completed && <p ref={completedStatus} tabIndex={-1} role="status">Follow-up completed.</p>}
          {!!error && <ErrorMessage message={errorText(error, 'Could not update the follow-up.')} />}
          {!!row.follow_up_history?.length && <details>
            <summary>Previous follow-up times</summary>
            <ul>{row.follow_up_history.map((item, index) => <li key={`${item.scheduled_at}:${index}`}>
              <CareerScheduleTime date={item.scheduled_at} zone={item.time_zone} includeYear />{item.completed_at ? ' · Completed' : ' · Replaced'}
            </li>)}</ul>
          </details>}
        </>}
        <div><button type="button" className="btn-secondary" disabled={busy} onClick={onEdit}>
          {panel === 'followup' ? 'Edit debrief or follow-up' : 'Edit interview'}
        </button></div>
      </div>
    </div>
  </InterviewDialog>;
}

export default function CareerInterviews({ linkedId, linkedPanel, adding, onCloseAdd, addButton, editFromOverview, onCloseOverviewEdit }: {
  linkedId: string | null; linkedPanel?: Panel; adding: boolean; onCloseAdd: () => void; addButton: RefObject<HTMLButtonElement | null>;
  editFromOverview: InterviewPrep | null; onCloseOverviewEdit: () => void;
}) {
  const account = useAuthStore(state => state.user?.id);
  const layoutKey = account ? `lifeos-career-interview-layout:${account}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [view, setView] = useState<View>('all');
  const [sort, setSort] = useState('priority');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(Date.now);
  const [workspace, setWorkspace] = useState<{ row: InterviewPrep; panel: Panel; trigger: string } | null>(null);
  const [editing, setEditing] = useState<InterviewPrep | null>(null);
  const [deleting, setDeleting] = useState<InterviewPrep | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const handledLink = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const today = useLocalCalendarDate();
  const scope = useHistoryYear();
  const year = scope?.year ?? null;
  const cache = useQueryClient();
  const library = useQuery({ queryKey: libraryKey, queryFn: ({ signal }) =>
    fetchHistory<InterviewPrep>('/interview-prep', null, signal, { paginateAll: true }) });
  const rows = library.data;
  const editor = editing ?? editFromOverview;
  const text = search.trim().toLocaleLowerCase();
  const isUpcoming = (row: InterviewPrep) => upcomingInterview(row, now, today);
  const history = (row: InterviewPrep) => row.outcome !== 'pending' || (row.interview_at ? Date.parse(row.interview_at) < now
    : !!calendarDay(row) && (calendarDay(row) ?? '') < today);
  const inView = (row: InterviewPrep, mode: View) => mode === 'all' || (mode === 'upcoming' ? isUpcoming(row) : mode === 'followup' ? openFollowUp(row) : history(row));
  const searched = (rows ?? []).filter(row => isInHistoryYear(year, row.interview_date) && (!type || row.interview_type === type) &&
    [row.company, row.role, row.stage].some(value => (value ?? '').toLocaleLowerCase().includes(text)));
  const followUpOrder = (a: InterviewPrep, b: InterviewPrep) => Date.parse(a.follow_up_at ?? '') - Date.parse(b.follow_up_at ?? '');
  const tie = (a: InterviewPrep, b: InterviewPrep) => a.company.localeCompare(b.company) || a.role.localeCompare(b.role) || a.id.localeCompare(b.id);
  const visible = searched.filter(row => inView(row, view)).sort((a, b) => {
    if (sort === 'company') return tie(a, b);
    if (sort === 'priority') {
      if (view === 'followup') return followUpOrder(a, b) || tie(a, b);
      if (isUpcoming(a) && isUpcoming(b)) return interviewOrder(a) - interviewOrder(b) || tie(a, b);
      if (isUpcoming(a) !== isUpcoming(b)) return Number(isUpcoming(b)) - Number(isUpcoming(a));
    }
    return interviewOrder(b) - interviewOrder(a) || tie(a, b);
  });
  const next = rows?.filter(isUpcoming).sort((a, b) => interviewOrder(a) - interviewOrder(b) || tie(a, b))[0];
  const followUp = rows?.filter(openFollowUp).sort((a, b) => followUpOrder(a, b) || tie(a, b))[0];
  const overdue = followUp?.follow_up_at && Date.parse(followUp.follow_up_at) < now;
  const years = [...new Set([Number(today.slice(0, 4)), ...(year === null ? [] : [year]),
    ...(rows ?? []).flatMap(row => row.interview_date ? [Number(row.interview_date.slice(0, 4))] : [])])].sort((a, b) => b - a);
  const clear = () => { setType(''); setSearch(''); setView('all'); if (year !== null) scope?.selectYear(null); };
  const dismissEditor = () => { if (adding) onCloseAdd(); if (editFromOverview) onCloseOverviewEdit(); setEditing(null); };
  const putInCache = (row: InterviewPrep) => {
    cache.setQueryData<InterviewPrep[]>(libraryKey, previous => [row, ...(previous ?? []).filter(item => item.id !== row.id)]);
    void cache.invalidateQueries({ queryKey: key });
  };
  const save = useMutation({
    mutationFn: async (patch: InterviewPatch) => editor
      ? (await api.put<InterviewPrep>(`/interview-prep/${editor.id}`, patch)).data
      : (await api.post<InterviewPrep>('/interview-prep', patch)).data,
    onSuccess: row => {
      putInCache(row);
      if (adding) clear();
      if (workspace) setWorkspace({ ...workspace, row });
      else setFocus(actionId(row.id));
      setMessage(adding ? 'Interview added.' : 'Interview updated.');
      dismissEditor();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/interview-prep/${id}`),
    onSuccess: (_, id) => {
      cache.setQueryData<InterviewPrep[]>(libraryKey, previous => previous?.filter(row => row.id !== id));
      void cache.invalidateQueries({ queryKey: key });
      setMessage('Interview deleted.');
      setFocus('heading');
    },
    onError: (_, id) => setFocus(actionId(id)),
  });
  const complete = useMutation({
    mutationFn: (row: InterviewPrep) => changeInterviewFollowUp(row),
    onSuccess: row => { putInCache(row); setWorkspace(current => current?.row.id === row.id ? { ...current, row } : current); },
    onError: () => { void cache.invalidateQueries({ queryKey: key }); },
  });
  const resetCompletion = complete.reset;
  const workspaceRow = workspace && (rows?.find(row => row.id === workspace.row.id) ?? workspace.row);
  const closeEditor = () => {
    if (!workspace) setFocus(editor ? actionId(editor.id) : 'add');
    save.reset(); dismissEditor();
  };
  const openWorkspace = (row: InterviewPrep, panel: Panel, trigger: string) => {
    complete.reset(); setWorkspace({ row, panel, trigger });
  };
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, []);
  useEffect(() => {
    if (!focus || workspace || editor || adding || deleting) return;
    const target = focus === 'add' ? addButton.current : document.getElementById(focus);
    (target ?? heading.current)?.focus();
    setFocus(null);
  }, [focus, workspace, editor, adding, deleting, addButton]);
  useEffect(() => {
    if (!linkedId) handledLink.current = null;
    const linkKey = `${linkedId}:${linkedPanel ?? ''}`;
    if (!linkedId || handledLink.current === linkKey || workspace || editor || adding || !rows) return;
    const row = rows.find(row => row.id === linkedId);
    if (!row) return;
    if (!isInHistoryYear(year, row.interview_date)) { scope?.selectYear(null); return; }
    const target = document.getElementById(titleId(linkedId));
    if (!target) { setView('all'); setType(''); setSearch(''); return; }
    handledLink.current = linkKey;
    if (linkedPanel) {
      resetCompletion();
      setWorkspace({ row, panel: linkedPanel, trigger: titleId(linkedId) });
    } else target.focus();
  }, [linkedId, linkedPanel, rows, workspace, editor, adding, year, scope, view, type, text, resetCompletion]);

  return <>
    <section className="career-interview-panel" aria-labelledby="career-interview-priorities">
      <h2 id="career-interview-priorities">Up next</h2>
      {library.isPending && <LoadingSpinner message="Checking your schedule…" />}
      {library.isError && <ErrorMessage message={rows ? 'Could not refresh interviews. Showing the last loaded schedule.' : 'Could not load interviews.'}
        onRetry={() => void library.refetch()} retrying={library.isFetching} />}
      {rows && <div className="career-interview-priorities">
        <div className="career-interview-priority career-interview-stack">
          <h3>Next interview</h3>
          {next ? <><p><strong>{interviewName(next)}</strong></p><p><InterviewTime row={next} /></p>
            <div><button id="career-interview-next-prep" type="button" className="btn-primary"
              onClick={event => openWorkspace(next, 'prep', event.currentTarget.id)}>Open prep</button></div></>
            : <p>No upcoming interviews.</p>}
        </div>
        <div className="career-interview-priority career-interview-stack" data-overdue={!!overdue || undefined}>
          <h3>Next follow-up</h3>
          {followUp?.follow_up_at ? <><p><strong>{interviewName(followUp)}</strong></p>
            <div className="career-interview-options">{overdue && <span className="career-interview-badge is-overdue">Overdue</span>}
              <CareerScheduleTime date={followUp.follow_up_at} zone={followUp.follow_up_time_zone} includeYear />
            </div>
            <div><button id="career-interview-next-follow-up" type="button" className="btn-primary"
              onClick={event => openWorkspace(followUp, 'followup', event.currentTarget.id)}>Open follow-up</button></div></>
            : <p>No open follow-ups.</p>}
        </div>
      </div>}
    </section>
    <section className="career-interview-panel" aria-labelledby="career-interview-library">
      <div className="career-interview-bar">
        <h2 id="career-interview-library" tabIndex={-1} ref={heading}>Interview library</h2>
        <div className="career-interview-options" role="group" aria-label="Interview layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={mode === layout}
            onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
      </div>
      {rows?.length === 0 && <EmptyState compact title="No interviews yet" message="Add an interview to plan a round or save your prep before it’s scheduled." />}
      {!!rows?.length && <>
        <div className="career-interview-options" role="group" aria-label="Interview views">
          {(Object.keys(views) as View[]).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={mode === view}
            onClick={() => setView(mode)}>{views[mode]} <strong>{searched.filter(row => inView(row, mode)).length}</strong></button>)}
        </div>
        <div className="career-interview-filters">
          <label>Search interviews <input ref={searchInput} type="search" placeholder="Company, role, or round" value={search}
            onChange={event => setSearch(event.target.value)} /></label>
          <label>Year <select aria-label="Year" value={year ?? ''} onChange={event => scope?.selectYear(Number(event.target.value) || null)}>
            <option value="">All years</option>{years.map(year => <option key={year} value={year}>{year}</option>)}
          </select></label>
          <label>Interview type <select aria-label="Interview type" value={type} onChange={event => setType(event.target.value)}>
            <option value="">All types</option>
            {Object.entries(interviewTypes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label>
          <label>Sort by <select aria-label="Sort by" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="priority">Upcoming first</option><option value="recent">Newest date first</option><option value="company">Company A–Z</option>
          </select></label>
        </div>
        <p role="status">Showing {visible.length} of {rows.length} {rows.length === 1 ? 'interview' : 'interviews'}</p>
        {visible.length === 0 ? <div className="career-interview-stack"><p>No interviews match this view.</p>
          <div><button type="button" className="btn-secondary" onClick={() => { clear(); searchInput.current?.focus(); }}>Clear filters</button></div>
        </div> : <ul role="list" className="career-interview-list" data-layout={layout}>
          {visible.map(row => {
            const questions = row.questions_prepared?.filter(Boolean).length ?? 0;
            return <li key={row.id} className="interview-card career-interview-stack">
              <div className="interview-header">
                <div><h3 id={titleId(row.id)} tabIndex={-1}>{row.company} · {row.role}</h3>
                  <div className="career-interview-options">
                    <span className="career-interview-badge">{interviewOutcomes[row.outcome]}</span>
                    {row.interview_type && <span>{interviewTypes[row.interview_type]}</span>}
                    {row.stage && <span>{row.stage}</span>}
                  </div>
                </div>
                <CardActions name={interviewName(row)} triggerId={actionId(row.id)}>{close => <>
                  <button type="button" className="btn-secondary" disabled={remove.isPending}
                    onClick={() => { close(); save.reset(); setEditing(row); }}>Edit interview</button>
                  <button type="button" className="btn-secondary career-delete" disabled={remove.isPending}
                    onClick={() => { close(); remove.reset(); setDeleting(row); }}>Delete interview</button>
                </>}</CardActions>
              </div>
              <p><InterviewTime row={row} /></p>
              {questions > 0 && <small>{questions} practice {questions === 1 ? 'question' : 'questions'}</small>}
              {openFollowUp(row) && row.follow_up_at && <small>Follow-up {Date.parse(row.follow_up_at) < now ? 'overdue' : 'scheduled'} ·{' '}
                <CareerScheduleTime date={row.follow_up_at} zone={row.follow_up_time_zone} includeYear /></small>}
              <div><button id={workspaceId(row.id)} type="button" className="btn-secondary" aria-label={`Open workspace for ${interviewName(row)}`}
                onClick={event => openWorkspace(row, 'prep', event.currentTarget.id)}>Open workspace</button></div>
            </li>;
          })}
        </ul>}
      </>}
      {linkedId && library.isSuccess && !rows?.some(row => row.id === linkedId) && <p role="status">The linked interview isn’t available.</p>}
      {message && <p role="status">{message}</p>}
      {remove.isError && <ErrorMessage message="Could not delete the interview." />}
    </section>
    {workspace && workspaceRow && !editor && !adding && <InterviewWorkspace row={workspaceRow} panel={workspace.panel}
      onPanel={panel => setWorkspace({ ...workspace, panel })} busy={complete.isPending} error={complete.error} completed={complete.isSuccess}
      onClose={() => { setFocus(workspace.trigger); setWorkspace(null); }}
      onEdit={() => { save.reset(); complete.reset(); setEditing(workspaceRow); }} complete={() => complete.mutate(workspaceRow)} />}
    {(adding || editor) && <InterviewEditor row={editor ?? undefined} busy={save.isPending} error={save.error}
      openAtFollowUp={workspace?.panel === 'followup'} onClose={closeEditor} onSave={patch => {
        if (!Object.keys(patch).length) { closeEditor(); return; }
        save.mutate(patch);
      }} />}
    {deleting && <ConfirmationDialog title="Delete interview?"
      consequence={`Prep, feedback, and follow-up history for ${interviewName(deleting)} will be deleted.`}
      confirmLabel="Delete interview" onCancel={() => { setFocus(actionId(deleting.id)); setDeleting(null); }}
      onConfirm={() => { remove.mutate(deleting.id); setDeleting(null); }} />}
  </>;
}
