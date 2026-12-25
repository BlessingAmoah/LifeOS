import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { useForm, useWatch } from 'react-hook-form';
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
import { paper, prepareResumePdf, resumeFields, type ResumeContent } from '../utils/resumePdf';
import './CareerResumes.css';

type VersionFields = {
  version_name: string; target_role: string; last_updated: string; file_url: string;
  description: string; notes: string; is_current: boolean; resume_content: ResumeContent;
};
type Resume = Pick<VersionFields, 'version_name' | 'last_updated' | 'is_current'> & {
  id: string; target_role: string | null; description: string | null; notes: string | null;
  file_url: string | null; has_resume_content: boolean;
};
type ResumeDetail = Resume & Pick<VersionFields, 'resume_content'>;
type Status = 'all' | 'current' | 'other';
const statuses = { all: 'All versions', current: 'Current', other: 'Other versions' } as const;
const key = ['resume-versions'] as const;
const libraryKey = [...key, null] as const;
const titleId = (id: string) => `career-resume-title-${id}`;
const actionId = (id: string) => `career-resume-action-${id}`;
const safeLink = (value: string) => {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
};

function ResumeDialog({ title, children, onClose, wide }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className={`detail-panel detail-panel-centered career-resume-dialog${wide ? ' career-resume-wide' : ''}`}
    aria-labelledby="career-resume-dialog-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="detail-panel-heading"><h2 id="career-resume-dialog-title">{title}</h2></header>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}

function PdfPreview({ content, download }: { content: ResumeContent; download?: boolean }) {
  const serialized = JSON.stringify(content);
  const [result, setResult] = useState<{ source: string; page: Awaited<ReturnType<typeof prepareResumePdf>> | null }>();
  const [downloadError, setDownloadError] = useState(false);
  useEffect(() => {
    let active = true;
    if (serialized !== '{}') {
      void prepareResumePdf(JSON.parse(serialized) as ResumeContent).then(page => {
        if (active) setResult({ source: serialized, page });
      }, () => {
        if (active) setResult({ source: serialized, page: null });
      });
    }
    return () => { active = false; };
  }, [serialized]);
  const page = result?.page;
  const pending = result?.source !== serialized;
  if (serialized === '{}') return <p>Enter your application resume to see it here.</p>;
  return <div className="career-resume-preview">
    {page && <svg viewBox={`0 0 ${paper.width} ${page.previewHeight}`} role="img" aria-label="Resume page layout"
      className="career-resume-paper" fontFamily="Helvetica, Arial, sans-serif">
      {page.rules.map(y => <line key={y} x1={paper.margin} x2={paper.width - paper.margin} y1={y} y2={y} stroke="#aeb9c4" />)}
      {page.lines.map((line, index) => <text key={index} x={line.x} y={line.y} fontSize={line.size}
        fontWeight={line.bold ? 'bold' : 'normal'} fill={line.color}>{line.text}</text>)}
    </svg>}
    <p role={download ? 'status' : undefined}>
      {pending ? 'Preparing preview…' : !page ? 'Could not prepare the PDF.' : page.issue ?? 'Fits on one US Letter page at 10.5 pt body text.'}
    </p>
    {download && <button type="button" className="btn-primary" disabled={pending || !page || !!page.issue} onClick={() => {
      try { page?.download(); setDownloadError(false); } catch { setDownloadError(true); }
    }}>Download PDF</button>}
    {downloadError && <ErrorMessage message="Could not download the PDF. Try again." />}
  </div>;
}

function ResumeEditor({ version, today, busy, error, onSave, onClose }: {
  version?: ResumeDetail; today: string; busy: boolean; error: boolean;
  onSave: (fields: Partial<VersionFields>) => void; onClose: () => void;
}) {
  const { register, control, handleSubmit, formState: { dirtyFields, errors } } = useForm<VersionFields>({
    defaultValues: {
      version_name: version?.version_name ?? '', target_role: version?.target_role ?? '',
      last_updated: version?.last_updated.slice(0, 10) ?? today, file_url: version?.file_url ?? '',
      description: version?.description ?? '', notes: version?.notes ?? '', is_current: !!version?.is_current,
      resume_content: version?.resume_content ?? {},
    },
  });
  const content = useWatch({ control, name: 'resume_content' });
  const current = useWatch({ control, name: 'is_current' });
  return <ResumeDialog title={version ? 'Edit resume version' : 'Add resume version'} wide onClose={() => { if (!busy) onClose(); }}>
    <form className="career-resume-stack" onSubmit={handleSubmit(data => {
      const fields = { ...data, version_name: data.version_name.trim(), file_url: data.file_url.trim() };
      onSave(version ? Object.fromEntries(Object.entries(fields).filter(([field]) => dirtyFields[field as keyof VersionFields])) : fields);
    })}>
      <fieldset className="career-resume-fields" disabled={busy}>
        <label>Version name * <input required maxLength={255} {...register('version_name', {
          validate: value => !!value.trim() || 'Enter a version name.',
        })} /></label>
        {errors.version_name && <p role="alert">{errors.version_name.message}</p>}
        <div className="career-resume-field-grid">
          <label>Target role <input maxLength={255} {...register('target_role')} /></label>
          <label>Last updated * <input type="date" required {...register('last_updated')} /></label>
        </div>
        <label>Resume link <input type="url" placeholder="https://" aria-describedby={errors.file_url ? 'resume-link-error' : undefined}
          {...register('file_url', { validate: value => !value || safeLink(value) || 'Use an HTTP or HTTPS address.' })} /></label>
        {errors.file_url && <p id="resume-link-error" role="alert">{errors.file_url.message}</p>}
        <label>Description <textarea rows={2} {...register('description')} /></label>
        <label>Private notes <textarea rows={2} {...register('notes')} /></label>
        <label className="career-resume-check"><input type="checkbox" {...register('is_current')} /> Set as current resume</label>
        {current && <small>The previous current version stays in the library.</small>}
        <h3>Application resume</h3>
        <p>Only these fields appear on the PDF. Lead with outcomes, then name the systems and tools you used.</p>
        <div className="career-resume-builder">
          <div className="career-resume-stack">{resumeFields.map(({ key, label, rows, max }) => {
            const hint = key === 'summary' ? 'In 2–3 sentences, cover your experience, technical specialty, and the impact you bring.'
              : key === 'experience' || key === 'projects' ? 'Put each role or project on its own line. Start achievement bullets with a hyphen.' : '';
            return <label key={key}>{label}
              {rows ? <textarea rows={rows} maxLength={max} aria-describedby={hint ? `resume-field-${key}` : undefined}
                {...register(`resume_content.${key}`)} /> : <input maxLength={max} {...register(`resume_content.${key}`)} />}
              {hint && <small id={`resume-field-${key}`}>{hint}</small>}
            </label>;
          })}</div>
          <div className="career-resume-stack"><h4>Live document preview</h4>
            <PdfPreview content={Object.fromEntries(Object.entries(content ?? {}).filter(([, value]) => value?.trim()))} />
          </div>
        </div>
      </fieldset>
      {error && <ErrorMessage message="Could not save your resume version. Your changes are still here." />}
      <div className="career-resume-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save version'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </ResumeDialog>;
}

export default function CareerResumes({ linkedId, adding, onCloseAdd, addButton }: {
  linkedId: string | null; adding: boolean; onCloseAdd: () => void; addButton: RefObject<HTMLButtonElement | null>;
}) {
  const account = useAuthStore(state => state.user?.id);
  const layoutKey = account ? `lifeos-career-resume-layout:${account}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<Status>('all');
  const [sort, setSort] = useState('current');
  const [dialog, setDialog] = useState<{ mode: 'edit' | 'preview' | 'current' | 'delete'; row: Resume } | null>(null);
  const [message, setMessage] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const handledLink = useRef<string | null>(null);
  const scope = useHistoryYear();
  const year = scope?.year ?? null;
  const today = useLocalCalendarDate();
  const cache = useQueryClient();
  const library = useQuery({ queryKey: libraryKey, queryFn: ({ signal }) =>
    fetchHistory<Resume>('/resume-versions', null, signal, { paginateAll: true }) });
  const detail = useQuery({ queryKey: [...key, 'detail', dialog?.row.id], enabled: dialog?.mode === 'edit' || dialog?.mode === 'preview',
    queryFn: ({ signal }) => api.get<ResumeDetail>(`/resume-versions/${dialog?.row.id}`, { signal }).then(res => res.data) });
  const rows = library.data;
  const query = search.trim().toLocaleLowerCase();
  const years = [...new Set([Number(today.slice(0, 4)), ...(year === null ? [] : [year]),
    ...(rows ?? []).map(row => Number(row.last_updated.slice(0, 4)))])].sort((a, b) => b - a);
  const matches = (row: Resume) => isInHistoryYear(year, row.last_updated) &&
    [row.version_name, row.target_role, row.description, row.notes].some(text => (text ?? '').toLocaleLowerCase().includes(query));
  const inStatus = (row: Resume, mode: Status) => mode === 'all' || !!row.is_current === (mode === 'current');
  const searched = (rows ?? []).filter(matches);
  const filtered = searched.filter(row => inStatus(row, status)).sort((a, b) =>
    (sort === 'name' ? a.version_name.localeCompare(b.version_name) : 0) ||
    (sort === 'current' ? Number(!!b.is_current) - Number(!!a.is_current) : 0) ||
    b.last_updated.localeCompare(a.last_updated) || a.version_name.localeCompare(b.version_name) || a.id.localeCompare(b.id));
  const clearFilters = () => { setSearch(''); setStatus('all'); if (year !== null) scope?.selectYear(null); };
  const mutation = useMutation({
    mutationFn: async ({ id, fields }: { id?: string; fields?: Partial<VersionFields> }) => {
      if (id && !fields) { await api.delete(`/resume-versions/${id}`); return null; }
      return id ? (await api.put<Resume>(`/resume-versions/${id}`, fields)).data
        : (await api.post<Resume>('/resume-versions', fields)).data;
    },
    onSuccess: (saved, { id }) => {
      cache.setQueryData<Resume[]>(libraryKey, previous => {
        const remaining = (previous ?? []).filter(row => row.id !== (saved?.id ?? id));
        if (!saved) return remaining;
        return [saved, ...remaining.map(row => saved.is_current && row.is_current ? { ...row, is_current: false } : row)];
      });
      if (id) void cache.invalidateQueries({ queryKey: [...key, 'detail', id] });
      void cache.invalidateQueries({ queryKey: libraryKey });
      if (adding) { clearFilters(); onCloseAdd(); }
      setMessage(!saved ? 'Resume version deleted.' : dialog?.mode === 'current' ? 'Current resume updated.'
        : id ? 'Version saved.' : 'Version added.');
      setFocus(saved ? actionId(saved.id) : 'heading');
      setDialog(null);
    },
    onError: () => {
      if (dialog?.mode === 'delete' || dialog?.mode === 'current') {
        setFocus(actionId(dialog.row.id));
        setDialog(null);
      }
    },
  });
  const open = (mode: NonNullable<typeof dialog>['mode'], row: Resume) => {
    mutation.reset(); setMessage(''); setDialog({ mode, row });
  };
  const close = () => {
    setFocus(dialog ? actionId(dialog.row.id) : 'add');
    setDialog(null); if (adding) onCloseAdd(); mutation.reset();
  };
  useEffect(() => {
    if (!focus || dialog || adding) return;
    const target = focus === 'add' ? addButton.current : document.getElementById(focus);
    (target ?? heading.current)?.focus();
    setFocus(null);
  }, [focus, dialog, adding, addButton]);
  useEffect(() => {
    if (!linkedId) handledLink.current = null;
    if (!linkedId || adding || dialog || handledLink.current === linkedId) return;
    const row = rows?.find(row => row.id === linkedId);
    if (!row) return;
    if (!isInHistoryYear(year, row.last_updated)) { scope?.selectYear(null); return; }
    const target = document.getElementById(titleId(linkedId));
    if (!target) { setSearch(''); setStatus('all'); return; }
    handledLink.current = linkedId;
    target.focus();
  }, [linkedId, rows, adding, dialog, year, scope, query, status]);

  return <section className="career-resume-panel" aria-labelledby="career-resume-library">
    <div className="career-resume-bar"><h2 id="career-resume-library" tabIndex={-1} ref={heading}>Your resume library</h2>
      <div className="career-resume-options" role="group" aria-label="Resume layout">
        {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
          onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
      </div>
    </div>
    {!!rows?.length && <>
      <div className="career-resume-filters">
        <label>Search versions <input ref={searchInput} type="search" value={search} placeholder="Version name, target role, or notes"
          onChange={event => setSearch(event.target.value)} /></label>
        <label><span id="resume-year-label">Year updated</span>
          <select aria-labelledby="resume-year-label" value={year ?? ''} onChange={event => scope?.selectYear(Number(event.target.value) || null)}>
            <option value="">All years</option>{years.map(year => <option key={year} value={year}>{year}</option>)}
          </select>
        </label>
        <label><span id="resume-sort-label">Sort by</span>
          <select aria-labelledby="resume-sort-label" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="current">Current first</option><option value="recent">Most recently updated</option><option value="name">Name A–Z</option>
          </select>
        </label>
      </div>
      <div className="career-resume-options" role="group" aria-label="Version status">
        {(Object.keys(statuses) as Status[]).map(mode => <button key={mode} type="button" className="btn-secondary"
          aria-pressed={status === mode} onClick={() => setStatus(mode)}>
          {statuses[mode]} <strong>{searched.filter(row => inStatus(row, mode)).length}</strong>
        </button>)}
      </div>
      <p role="status">Showing {filtered.length} of {rows.length} {rows.length === 1 ? 'version' : 'versions'}</p>
      {!filtered.length ? <div className="career-resume-stack">
        <p>{status === 'current' && !rows.some(row => row.is_current) ? 'No current resume. Choose Set as current from a version’s actions.' : 'No versions match these filters.'}</p>
        <div><button type="button" className="btn-secondary" onClick={() => { clearFilters(); searchInput.current?.focus(); }}>Clear filters</button></div>
      </div> : <ul role="list" className="career-resume-list" data-layout={layout}>
        {filtered.map(row => <li className="resume-card" key={row.id} data-current={row.is_current || undefined}>
          <div className="resume-header">
            <div className="career-resume-stack">
              <h3 id={titleId(row.id)} tabIndex={-1}>{row.version_name}</h3>
              <div className="career-resume-options">
                {row.is_current && <span className="career-resume-badge">Current</span>}
                <time dateTime={row.last_updated.slice(0, 10)}>Updated {format(parseISO(row.last_updated.slice(0, 10)), 'PP')}</time>
                {row.target_role && <span>{row.target_role}</span>}
              </div>
            </div>
            <CardActions name={row.version_name} triggerId={actionId(row.id)}>{dismiss => <>
              {!row.is_current && <button type="button" className="btn-secondary" disabled={mutation.isPending}
                onClick={() => { dismiss(); open('current', row); }}>Set as current</button>}
              <button type="button" className="btn-secondary" disabled={mutation.isPending}
                onClick={() => { dismiss(); open('edit', row); }}>Edit version</button>
              <button type="button" className="btn-secondary career-delete" disabled={mutation.isPending}
                onClick={() => { dismiss(); open('delete', row); }}>Delete version</button>
            </>}</CardActions>
          </div>
          <div className="career-resume-options">
            {row.has_resume_content ? <button type="button" className="btn-secondary" onClick={() => open('preview', row)}>Preview application PDF</button>
              : <small>No application resume yet. Add content in Edit version.</small>}
            {row.file_url && safeLink(row.file_url) && <a href={row.file_url} target="_blank" rel="noopener noreferrer">Open resume link</a>}
          </div>
          {(row.description || row.notes) && <details>
            <summary>Version details</summary>
            {row.description && <p><strong>Description:</strong> {row.description}</p>}
            {row.notes && <p><strong>Private notes:</strong> {row.notes}</p>}
          </details>}
        </li>)}
      </ul>}
    </>}
    {library.isPending && <LoadingSpinner message="Loading resume versions…" />}
    {library.isError && <ErrorMessage message={rows ? 'Could not refresh resume versions.' : 'Could not load resume versions.'}
      onRetry={() => void library.refetch()} retrying={library.isFetching} />}
    {rows?.length === 0 && <EmptyState compact title="No resume versions yet" message="Add a version to build your application resume." />}
    {linkedId && library.isSuccess && !rows?.some(row => row.id === linkedId) && <p role="status">This version isn’t available in the library.</p>}
    {message && <p role="status">{message}</p>}
    {!dialog && !adding && mutation.isError && <ErrorMessage message="Could not update the resume library." />}
    {(adding || (dialog?.mode === 'edit' && detail.data)) && <ResumeEditor version={adding ? undefined : detail.data} today={today}
      busy={mutation.isPending} error={mutation.isError} onClose={close} onSave={fields => {
        if (!Object.keys(fields).length) { close(); return; }
        mutation.mutate({ id: dialog?.row.id, fields });
      }} />}
    {(dialog?.mode === 'preview' || (dialog?.mode === 'edit' && !detail.data)) &&
      <ResumeDialog title={dialog.mode === 'preview' ? 'Application PDF preview' : 'Edit resume version'} onClose={close}>
        <div className="career-resume-stack">
          {detail.isPending && <LoadingSpinner message="Loading resume…" />}
          {detail.isError && <ErrorMessage message="Could not load this version." onRetry={() => void detail.refetch()} retrying={detail.isFetching} />}
          {dialog.mode === 'preview' && detail.data && <>
            <p>US Letter · Private notes and version details are excluded.</p>
            <PdfPreview content={detail.data.resume_content} download />
          </>}
          <div><button type="button" className="btn-secondary" onClick={close}>Close</button></div>
        </div>
      </ResumeDialog>}
    {(dialog?.mode === 'current' || dialog?.mode === 'delete') && !mutation.isPending && <ConfirmationDialog
      title={dialog.mode === 'current' ? 'Set this as the current resume?' : 'Delete resume version?'}
      consequence={dialog.mode === 'current' ? `“${dialog.row.version_name}” will be current. The previous version stays in the library.`
        : `“${dialog.row.version_name}” and its saved content will be deleted.${dialog.row.file_url ? ' The linked file will not be deleted.' : ''}`}
      confirmLabel={dialog.mode === 'current' ? 'Set as current' : 'Delete version'} onCancel={close}
      onConfirm={() => mutation.mutate({ id: dialog.row.id, fields: dialog.mode === 'current' ? { is_current: true } : undefined })} />}
  </section>;
}
