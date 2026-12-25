import { useEffect, useRef, useState, type RefObject } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { format, parseISO } from 'date-fns';
import { useForm } from 'react-hook-form';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { fetchHistory, isInHistoryYear } from '../utils/history';
import './CareerApplications.css';

export const pipelineStages = {
  applied: 'Applied', screening: 'Screening', interview: 'Interview', final: 'Final interview',
  offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn',
} as const;
const buckets = { all: 'All applications', active: 'In progress', offers: 'Offers', closed: 'Closed' } as const;
const stageOptions = Object.entries(pipelineStages).map(([stage, label]) => <option key={stage} value={stage}>{label}</option>);
type Stage = keyof typeof pipelineStages;
type Bucket = keyof typeof buckets;
type Sort = 'recent' | 'oldest' | 'company';
type Layout = 'list' | 'grid';
type ApplicationForm = {
  company: string; role: string; stage: Stage; application_date: string;
  job_url: string; notes: string; salary_range: string; location: string;
};
type Application = Omit<ApplicationForm, 'job_url' | 'notes' | 'salary_range' | 'location'> & {
  id: string; job_url: string | null; notes: string | null; salary_range: string | null; location: string | null;
};
type Editor = { mode: 'create' } | { mode: 'edit' | 'stage'; application: Application };
const createEditor = { mode: 'create' } as const;
const applicationsKey = ['applications'] as const;
export const careerApplicationsQuery = (year: number | null) => queryOptions({
  queryKey: [...applicationsKey, year],
  queryFn: ({ signal }) => fetchHistory<Application>('/applications', year, signal, { paginateAll: true }),
});

const nameOf = (app: Application) => `${app.role} at ${app.company}`;
const titleId = (id: string) => `career-application-title-${id}`;
const actionId = (id: string) => `career-application-actions-${id}`;
const bucketOf = (stage: Stage) => stage === 'offer' ? 'offers' :
  stage === 'rejected' || stage === 'withdrawn' ? 'closed' : 'active';
const matchesQuery = (app: Application, query: string) =>
  [app.role, app.company, app.location, app.notes].some(value => value?.toLocaleLowerCase().includes(query));
const dateOnly = (value: string) => value.slice(0, 10);
const mutationError = (error: unknown, fallback: string) => {
  const message = isAxiosError<{ error?: unknown }>(error) ? error.response?.data?.error : null;
  return typeof message === 'string' && message.trim() ? message : fallback;
};

function jobLink(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function ApplicationEditor({ editor, today, busy, error, onSubmit, onCancel }: {
  editor: Editor; today: string; busy: boolean; error: unknown;
  onSubmit: (data: Partial<ApplicationForm>) => void; onCancel: () => void;
}) {
  const app = editor.mode === 'create' ? undefined : editor.application;
  const stageOnly = editor.mode === 'stage';
  const dialog = useRef<HTMLDialogElement>(null);
  const { register, handleSubmit, formState: { errors, dirtyFields } } = useForm<ApplicationForm>({
    defaultValues: {
      company: app?.company ?? '', role: app?.role ?? '', stage: app?.stage ?? 'applied',
      application_date: app ? dateOnly(app.application_date) : today, job_url: app?.job_url ?? '',
      notes: app?.notes ?? '', salary_range: app?.salary_range ?? '', location: app?.location ?? '',
    },
  });
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    panel?.querySelector<HTMLElement>('input, select')?.focus();
    return () => panel?.close();
  }, []);

  return <dialog ref={dialog} className="detail-panel detail-panel-centered career-application-dialog"
    aria-labelledby="career-application-editor-title" onCancel={event => {
      event.preventDefault();
      if (!busy) onCancel();
    }}>
    <header className="detail-panel-heading">
      <h2 id="career-application-editor-title">{stageOnly ? 'Change stage' : app ? 'Edit application' : 'Add application'}</h2>
    </header>
    <form className="detail-panel-content" noValidate onSubmit={handleSubmit(data => {
      if (stageOnly) {
        onSubmit(dirtyFields.stage ? { stage: data.stage } : {});
      } else {
        const fields = { ...data, company: data.company.trim(), role: data.role.trim(), job_url: data.job_url.trim(),
          salary_range: data.salary_range.trim(), location: data.location.trim() };
        onSubmit(app ? Object.fromEntries(Object.entries(fields).filter(([field]) => dirtyFields[field as keyof ApplicationForm])) : fields);
      }
    })}>
      {stageOnly && app && <p className="career-application-muted">{nameOf(app)} · Currently {pipelineStages[app.stage]}</p>}
      <fieldset className="career-application-fields" disabled={busy}>
        <div className="career-application-field-grid">
          {!stageOnly && <>
            <label>Company * <input required maxLength={255} aria-invalid={Boolean(errors.company)} {...register('company', {
              validate: value => Boolean(value.trim()) || 'Enter the company.',
            })} />{errors.company && <span role="alert">{errors.company.message}</span>}</label>
            <label>Role * <input required maxLength={255} aria-invalid={Boolean(errors.role)} {...register('role', {
              validate: value => Boolean(value.trim()) || 'Enter the role.',
            })} />{errors.role && <span role="alert">{errors.role.message}</span>}</label>
          </>}
          <label><span id="career-application-stage-editor-label">{stageOnly ? 'New stage' : 'Stage'}</span>
            <select aria-labelledby="career-application-stage-editor-label" {...register('stage')}>{stageOptions}</select>
          </label>
          {!stageOnly && <>
            <label>Date applied * <input type="date" required aria-invalid={Boolean(errors.application_date)}
              {...register('application_date', { required: 'Enter the date you applied.' })} />
              {errors.application_date && <span role="alert">{errors.application_date.message}</span>}</label>
            <label>Location <input maxLength={255} {...register('location')} /></label>
            <label>Salary Range <input maxLength={100} placeholder="e.g., $100k–$120k" {...register('salary_range')} /></label>
          </>}
        </div>
        {!stageOnly && <>
          <label>Job URL <input type="url" aria-invalid={Boolean(errors.job_url)} {...register('job_url', { validate: value =>
            !dirtyFields.job_url || !value.trim() || Boolean(jobLink(value.trim())) || 'Enter an HTTP or HTTPS address.',
          })} />{errors.job_url && <span role="alert">{errors.job_url.message}</span>}</label>
          <label>Notes <textarea rows={3} {...register('notes')} /></label>
        </>}
      </fieldset>
      {Boolean(error) && <ErrorMessage message={mutationError(error, 'Could not save your application. Your changes are still here.')} />}
      <div className="career-application-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : stageOnly ? 'Save stage' : 'Save application'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export default function CareerApplications({ linkedId, adding, onCloseAdd, addButton }: {
  linkedId: string | null; adding: boolean; onCloseAdd: () => void; addButton: RefObject<HTMLButtonElement | null>;
}) {
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-career-application-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [bucket, setBucket] = useState<Bucket>('all');
  const [stage, setStage] = useState<Stage | ''>('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [selection, setSelection] = useState<Exclude<Editor, { mode: 'create' }> | null>(null);
  const [confirm, setConfirm] = useState<Application | null>(null);
  const [message, setMessage] = useState('');
  const [focusAfter, setFocusAfter] = useState<string | null>(null);
  const focusedLink = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const scope = useHistoryYear();
  const year = scope?.year ?? null;
  const today = useLocalCalendarDate();
  const cache = useQueryClient();
  const allApplications = careerApplicationsQuery(null);
  const applications = useQuery(allApplications);
  const key = allApplications.queryKey;
  const editor = adding ? createEditor : selection;
  const query = search.trim().toLocaleLowerCase();
  const years = [...new Set([Number(today.slice(0, 4)), ...(year === null ? [] : [year]),
    ...(applications.data ?? []).map(app => Number(app.application_date.slice(0, 4)))])].sort((a, b) => b - a);
  const matches = (applications.data ?? []).filter(app => isInHistoryYear(year, app.application_date) && matchesQuery(app, query));
  const visible = (app: Application) => (bucket === 'all' || bucketOf(app.stage) === bucket) && (!stage || app.stage === stage);
  const filtered = matches.filter(visible).sort((a, b) => {
    const dateOrder = dateOnly(a.application_date).localeCompare(dateOnly(b.application_date));
    const companyOrder = a.company.localeCompare(b.company);
    return (sort === 'company' ? companyOrder || a.role.localeCompare(b.role) :
      (sort === 'oldest' ? dateOrder : -dateOrder) || companyOrder) || a.id.localeCompare(b.id);
  });
  const clearFilters = () => {
    setBucket('all'); setSearch(''); setStage('');
    if (year !== null) scope?.selectYear(null);
  };
  const dismissEditor = () => { if (adding) onCloseAdd(); else setSelection(null); };
  const save = useMutation({
    mutationFn: async ({ app, data }: { app?: Application; data: Partial<ApplicationForm> }) => app
      ? (await api.put<Application>(`/applications/${app.id}`, data)).data
      : (await api.post<Application>('/applications', data)).data,
    onSuccess: saved => {
      cache.setQueryData<Application[]>(key, previous => previous?.some(item => item.id === saved.id)
        ? previous.map(item => item.id === saved.id ? saved : item) : previous ? [saved, ...previous] : undefined);
      void cache.invalidateQueries({ queryKey: applicationsKey });
      if (adding) clearFilters();
      const outside = !adding && !(isInHistoryYear(year, saved.application_date) && matchesQuery(saved, query) && visible(saved));
      const result = editor?.mode === 'stage' ? `Stage changed to ${pipelineStages[saved.stage]}.` :
        adding ? 'Application added.' : 'Application saved.';
      setMessage(`${result}${outside ? ' The application is outside the current filters.' : ''}`);
      setFocusAfter(actionId(saved.id));
      dismissEditor();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/applications/${id}`),
    onSuccess: (_, id) => {
      cache.setQueryData<Application[]>(key, previous => previous?.filter(app => app.id !== id));
      void cache.invalidateQueries({ queryKey: applicationsKey });
      setMessage('Application deleted.');
      setFocusAfter(actionId(id));
    },
    onError: (_, id) => setFocusAfter(actionId(id)),
  });
  const busy = save.isPending || remove.isPending;
  const resetFeedback = () => { setMessage(''); save.reset(); remove.reset(); };
  const cancelEditor = () => {
    setFocusAfter(editor && editor.mode !== 'create' ? actionId(editor.application.id) : 'application-add');
    dismissEditor();
  };
  useEffect(() => {
    if (editor || confirm || !focusAfter) return;
    const target = focusAfter === 'application-add' ? addButton.current : document.getElementById(focusAfter);
    (target ?? heading.current)?.focus();
    setFocusAfter(null);
  }, [editor, confirm, focusAfter, addButton]);
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || focusedLink.current === linkedId || editor || confirm) return;
    const app = applications.data?.find(item => item.id === linkedId);
    if (!app) return;
    if (!isInHistoryYear(year, app.application_date)) { scope?.selectYear(null); return; }
    if (!matchesQuery(app, query)) { setSearch(''); return; }
    if ((bucket !== 'all' && bucketOf(app.stage) !== bucket) || (stage && app.stage !== stage)) {
      setBucket('all'); setStage(''); return;
    }
    const title = document.getElementById(titleId(linkedId));
    if (title) { title.focus(); focusedLink.current = linkedId; }
  }, [linkedId, applications.data, year, scope, query, bucket, stage, editor, confirm]);

  return <section className="career-applications-panel" aria-labelledby="career-applications-title">
    <div className="career-application-bar">
      <h2 id="career-applications-title" tabIndex={-1} ref={heading}>Your applications</h2>
      {!!applications.data?.length && <div className="career-application-options" role="group" aria-label="Application layout">
        {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
          onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
      </div>}
    </div>
    {applications.isPending && <LoadingSpinner message="Loading applications..." />}
    {applications.isError && <ErrorMessage message={applications.data
      ? 'Could not refresh applications. Showing previously loaded records.' : 'Could not load applications.'}
      onRetry={() => void applications.refetch()} retrying={applications.isFetching} />}
    {!!applications.data?.length && <div className="career-application-buckets" role="group" aria-label="Pipeline filters">
      {(Object.keys(buckets) as Bucket[]).map(group => <button key={group} type="button" className="btn-secondary"
        aria-pressed={bucket === group && !stage} onClick={() => { setBucket(group); setStage(''); }}>
        {buckets[group]} <strong>{group === 'all' ? matches.length : matches.filter(app => bucketOf(app.stage) === group).length}</strong>
      </button>)}
    </div>}
    <div className="career-application-filters">
      {!!applications.data?.length && <>
        <label>Search applications <input ref={searchInput} type="search" value={search} placeholder="Role, company, location, or notes"
          onChange={event => setSearch(event.target.value)} /></label>
        <label><span id="career-application-stage-filter-label">Stage</span>
          <select aria-labelledby="career-application-stage-filter-label" value={stage} onChange={event => {
            setStage(event.target.value as Stage | ''); setBucket('all');
          }}><option value="">All stages</option>{stageOptions}</select>
        </label>
      </>}
      <label><span id="career-application-year-label">Year</span>
        <select aria-labelledby="career-application-year-label" value={year ?? ''}
          onChange={event => scope?.selectYear(event.target.value ? Number(event.target.value) : null)}>
          <option value="">All years</option>{years.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      {!!applications.data?.length && <label><span id="career-application-sort-label">Sort by</span>
        <select aria-labelledby="career-application-sort-label" value={sort} onChange={event => setSort(event.target.value as Sort)}>
          <option value="recent">Newest applied</option><option value="oldest">Oldest applied</option><option value="company">Company A–Z</option>
        </select>
      </label>}
    </div>
    {remove.isError && <ErrorMessage message={mutationError(remove.error, 'Could not delete the application.')} />}
    {linkedId && applications.isSuccess && focusedLink.current !== linkedId && !applications.data.some(app => app.id === linkedId) &&
      <p role="status">The application isn’t available in this list.</p>}
    {applications.data?.length === 0 && <EmptyState compact title="No applications yet" message="Add an application to start tracking it." />}
    {!!applications.data?.length && <>
      <p className="career-application-muted" role="status">
        Showing {filtered.length} of {applications.data.length} {applications.data.length === 1 ? 'application' : 'applications'}
      </p>
      {filtered.length ? <ul role="list" className={`applications-list${layout === 'grid' ? ' applications-grid' : ''}`}>
        {filtered.map(app => {
          const date = dateOnly(app.application_date);
          const href = app.job_url && jobLink(app.job_url);
          return <li key={app.id} className="application-card">
            <div className="application-header">
              <div><h3 id={titleId(app.id)} tabIndex={-1}>{app.role}</h3>
                <p className="career-application-muted">{app.company}</p></div>
              <CardActions name={nameOf(app)} triggerId={actionId(app.id)}>{close => <>
                <button type="button" className="btn-primary" disabled={busy}
                  onClick={() => { close(); resetFeedback(); setSelection({ mode: 'stage', application: app }); }}>Change stage</button>
                <button type="button" className="btn-secondary" disabled={busy}
                  onClick={() => { close(); resetFeedback(); setSelection({ mode: 'edit', application: app }); }}>Edit application</button>
                <button type="button" className="btn-secondary career-delete" disabled={busy}
                  aria-label={`Delete application: ${nameOf(app)}`}
                  onClick={() => { close(); resetFeedback(); setConfirm(app); }}>Delete application</button>
              </>}</CardActions>
            </div>
            <div className="career-application-options career-application-muted">
              <span className="career-application-badge" data-stage={app.stage}>{pipelineStages[app.stage]}</span>
              <time dateTime={date}>Applied {format(parseISO(date), 'PP')}</time>
              {app.location && <span>{app.location}</span>}
            </div>
            {(app.salary_range || app.notes || href) && <details>
              <summary>Application details</summary>
              {app.salary_range && <p><strong>Salary:</strong> {app.salary_range}</p>}
              {app.notes && <p className="career-application-notes">{app.notes}</p>}
              {href && <a href={href} target="_blank" rel="noopener noreferrer">View job posting</a>}
            </details>}
          </li>;
        })}
      </ul> : <div className="career-applications-empty">
        <p>No applications match these filters.</p>
        <button type="button" className="btn-secondary" onClick={() => { clearFilters(); searchInput.current?.focus(); }}>Clear filters</button>
      </div>}
    </>}
    <div role="status">{message}</div>
    {editor && <ApplicationEditor editor={editor} today={today} busy={save.isPending} error={save.error} onCancel={() => {
      save.reset(); cancelEditor();
    }} onSubmit={data => {
      if (busy) return;
      if (!Object.keys(data).length) { cancelEditor(); return; }
      if (adding) { setMessage(''); remove.reset(); }
      save.mutate({ data, app: editor.mode === 'create' ? undefined : editor.application });
    }} />}
    {confirm && <ConfirmationDialog title={`Delete application "${nameOf(confirm)}"?`}
      consequence="This permanently removes the application and its notes." confirmLabel="Delete application"
      onCancel={() => { setFocusAfter(actionId(confirm.id)); setConfirm(null); }}
      onConfirm={() => { remove.mutate(confirm.id); setConfirm(null); }} />}
  </section>;
}
