import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { useForm, useWatch } from 'react-hook-form';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { fetchHistory } from '../utils/history';
import './CareerRoles.css';

const types = { current: 'Current', next: 'Next', dream: 'Dream' } as const;
const typeNames = Object.keys(types) as (keyof typeof types)[];
const descriptions = { current: 'Your work today', next: 'Roles you’re actively exploring', dream: 'Your longer-term direction' };
const statuses = {
  employed: 'Employed', 'not started': 'Not started', applying: 'Applying', interviewing: 'Interviewing',
  'offer received': 'Offer received', 'on leave': 'On leave', ended: 'Ended',
} as const;
const roleStatusChoices = Object.entries(statuses);
export const roleStatusLabel = (value: string) => roleStatusChoices.find(([status]) => status === value.toLocaleLowerCase())?.[1] ?? value;
export function CurrentRoleStatusOptions({ value }: { value?: string }) {
  return <>
    <option value="">Not set</option>
    {roleStatusChoices.map(([status, label]) => <option key={status} value={status}>{label}</option>)}
    {!!value && !roleStatusChoices.some(([status]) => status === value) && <option value={value}>{value} (saved)</option>}
  </>;
}

type RoleType = keyof typeof types;
type Filter = 'all' | RoleType;
type RoleForm = { title: string; company: string; role_type: RoleType; description: string; requirements: string;
  salary_range: string; location: string; status: string; start_date: string; end_date: string; notes: string };
export type Role = Pick<RoleForm, 'title' | 'role_type'> & {
  id: string; company: string | null; description: string | null; requirements: string[] | null; salary_range: string | null;
  location: string | null; status: string | null; start_date: string | null; end_date: string | null;
  notes: string | null; created_at: string; updated_at: string;
};
type RolePatch = Partial<Omit<RoleForm, 'requirements' | 'start_date' | 'end_date'> &
  { requirements: string[]; start_date: string | null; end_date: string | null }>;
export type RoleDraft = { row?: Role; values: Pick<RoleForm, 'title' | 'company' | 'status'> };
export const careerRolesQuery = queryOptions({
  queryKey: ['roles'],
  queryFn: ({ signal }) => fetchHistory<Role>('/roles', null, signal, { paginateAll: true }),
});
const roleHeading = (id: string) => `career-role-title-${id}`;
const roleActions = (id: string) => `career-role-actions-${id}`;
const dateOnly = (value?: string | null) => value?.slice(0, 10) ?? '';
const labelDate = (date: string) => format(parseISO(dateOnly(date)), 'PP');
export const isActiveCurrentRole = (row: Role, today: string) => row.role_type === 'current' &&
  row.status?.toLocaleLowerCase() !== 'ended' && (!row.end_date || dateOnly(row.end_date) >= today);
const byUpdate = (a: Role, b: Role) => (b.updated_at ?? b.created_at ?? '').localeCompare(a.updated_at ?? a.created_at ?? '') ||
  a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

function RoleDialog({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="detail-panel detail-panel-centered career-roles-dialog" aria-labelledby="career-role-dialog-title"
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <header className="detail-panel-heading"><h2 id="career-role-dialog-title">{title}</h2></header>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}

function RoleEditor({ role, draft, initialType, busy, error, onSave, onClose }: {
  role?: Role; draft?: RoleDraft | null; initialType: RoleType; busy: boolean; error: boolean;
  onSave: (patch: RolePatch) => void; onClose: () => void;
}) {
  const { control, register, handleSubmit, formState: { errors } } = useForm<RoleForm>({
    defaultValues: {
      title: draft?.values.title || role?.title || '', company: draft?.values.company || role?.company || '',
      role_type: draft ? 'current' : role?.role_type ?? initialType, location: role?.location ?? '',
      status: draft?.values.status ?? role?.status ?? '', start_date: dateOnly(role?.start_date), end_date: dateOnly(role?.end_date),
      salary_range: role?.salary_range ?? '', description: role?.description ?? '', notes: role?.notes ?? '',
      requirements: role?.requirements?.join('\n') ?? '',
    },
  });
  const type = useWatch({ control, name: 'role_type' });
  const status = useWatch({ control, name: 'status' });
  return <RoleDialog title={role ? 'Edit role' : 'Add role'} onCancel={() => { if (!busy) onClose(); }}>
    <form className="career-role-stack" onSubmit={handleSubmit(data => {
      const patch: RolePatch = {
        ...data, title: data.title.trim(), company: data.company.trim(), location: data.location.trim(),
        salary_range: data.salary_range.trim(), status: data.status.trim(), start_date: data.start_date || null, end_date: data.end_date || null,
        requirements: data.requirements.split(/\r?\n/).map(entry => entry.trim()).filter(Boolean),
      };
      if (!role) { onSave(patch); return; }
      const changed = (Object.keys(data) as (keyof RoleForm)[]).filter(field => {
        if (field === 'start_date' || field === 'end_date') return dateOnly(role[field]) !== data[field];
        if (field === 'requirements') return (role.requirements?.join('\n') ?? '') !== data.requirements;
        return (role[field] ?? '') !== data[field];
      });
      onSave(Object.fromEntries(changed.map(field => [field, patch[field]])));
    })}>
      <fieldset className="career-role-editor-fields career-role-stack" disabled={busy}>
        <label>Title * <input required maxLength={255} aria-invalid={!!errors.title}
          aria-describedby={errors.title ? 'career-role-title-error' : undefined}
          {...register('title', { validate: value => !!value.trim() || 'Enter a role title.' })} /></label>
        {errors.title && <p role="alert" id="career-role-title-error">{errors.title.message}</p>}
        <div className="career-role-field-grid">
          <label>Company <input maxLength={255} {...register('company')} /></label>
          <label>Location <input maxLength={255} {...register('location')} /></label>
          <label>Role type <select aria-label="Role type" {...register('role_type')}>
            {typeNames.map(type => <option key={type} value={type}>{types[type]}</option>)}
          </select></label>
          <label>Status {type === 'current' ? <select key="select" aria-label="Status" {...register('status')}>
            <CurrentRoleStatusOptions value={status} />
          </select> : <input key="input" maxLength={50} placeholder="e.g., Researching" {...register('status')} />}</label>
          <label>Start date <input type="date" {...register('start_date', { deps: 'end_date' })} /></label>
          <label>End date <input type="date" aria-invalid={!!errors.end_date} aria-describedby={errors.end_date ? 'career-role-date-error' : undefined}
            {...register('end_date', { validate: (value, form) => !value || !form.start_date || value >= form.start_date ||
              'End date must be on or after the start date.' })} /></label>
          {errors.end_date && <p role="alert" id="career-role-date-error">{errors.end_date.message}</p>}
          <label>Salary <input maxLength={100} placeholder="e.g., $120,000 per year" {...register('salary_range')} /></label>
        </div>
        <label>Description <textarea rows={3} {...register('description')} /></label>
        <label>Requirements, one per line <textarea rows={3} {...register('requirements')} /></label>
        <label>Private notes <textarea rows={3} {...register('notes')} /></label>
      </fieldset>
      {error && <ErrorMessage message="Could not save your role. Your changes are still here." />}
      <div className="career-role-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save role'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </RoleDialog>;
}

export default function CareerRoles({ linkedId, adding, onCloseAdd, addButton, draft, onCloseDraft }: {
  linkedId: string | null; adding: boolean; onCloseAdd: () => void; addButton: RefObject<HTMLButtonElement | null>;
  draft: RoleDraft | null; onCloseDraft: () => void;
}) {
  const account = useAuthStore(state => state.user?.id);
  const layoutKey = account ? `lifeos-career-role-layout:${account}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('path');
  const [editing, setEditing] = useState<Role | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const focusedLink = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const cache = useQueryClient();
  const today = useLocalCalendarDate();
  const library = useQuery(careerRolesQuery);
  const rows = library.data;
  const editor = editing ?? draft?.row;
  const editorOpen = !!editor || adding || !!draft;
  const query = search.trim().toLocaleLowerCase();
  const statusOptions = new Map<string, string>();
  for (const row of rows ?? []) {
    if (row.status) statusOptions.set(row.status.toLocaleLowerCase(), roleStatusLabel(row.status));
    else statusOptions.set('unset:', 'Not set');
  }
  const searched = (rows ?? []).filter(row => (!status || (row.status?.toLocaleLowerCase() || 'unset:') === status) &&
    [row.title, row.company, row.location, ...(row.requirements ?? [])].some(text => (text ?? '').toLocaleLowerCase().includes(query)));
  const matchType = (row: Role, mode: Filter) => mode === 'all' || row.role_type === mode;
  const visible = searched.filter(row => matchType(row, filter)).sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title) || byUpdate(a, b);
    if (sort === 'start') return dateOnly(b.start_date).localeCompare(dateOnly(a.start_date)) || byUpdate(a, b);
    if (sort === 'path') return typeNames.indexOf(a.role_type) - typeNames.indexOf(b.role_type) ||
      Number(isActiveCurrentRole(b, today)) - Number(isActiveCurrentRole(a, today)) || byUpdate(a, b);
    return byUpdate(a, b);
  });
  const clear = (mode: Filter = 'all') => { setSearch(''); setStatus(''); setFilter(mode); };
  const dismiss = () => { if (adding) onCloseAdd(); if (draft) onCloseDraft(); setEditing(null); };
  const save = useMutation({
    mutationFn: async (patch: RolePatch) => editor ? (await api.put<Role>(`/roles/${editor.id}`, patch)).data
      : (await api.post<Role>('/roles', patch)).data,
    onSuccess: saved => {
      cache.setQueryData<Role[]>(careerRolesQuery.queryKey, previous => [saved, ...(previous ?? []).filter(row => row.id !== saved.id)]);
      void cache.invalidateQueries({ queryKey: careerRolesQuery.queryKey });
      if (!editor) clear();
      setNotice(editor ? 'Role updated.' : 'Role added.');
      setFocus(roleHeading(saved.id));
      dismiss();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/roles/${id}`),
    onSuccess: (_, id) => {
      cache.setQueryData<Role[]>(careerRolesQuery.queryKey, previous => previous?.filter(row => row.id !== id));
      void cache.invalidateQueries({ queryKey: careerRolesQuery.queryKey });
      setNotice('Role deleted.');
      setFocus('heading');
    },
    onError: (_, id) => setFocus(roleActions(id)),
  });
  const closeEditor = () => {
    setFocus(editor ? roleActions(editor.id) : 'add');
    save.reset(); dismiss();
  };
  useEffect(() => {
    if (!focus || editorOpen || deleting) return;
    const target = focus === 'add' ? addButton.current : document.getElementById(focus);
    (target ?? heading.current)?.focus();
    setFocus(null);
  }, [focus, editorOpen, deleting, addButton]);
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || editorOpen || deleting || linkedId === focusedLink.current || !rows?.some(row => row.id === linkedId)) return;
    const target = document.getElementById(roleHeading(linkedId));
    if (!target) { setFilter('all'); setSearch(''); setStatus(''); return; }
    focusedLink.current = linkedId;
    target.focus();
  }, [linkedId, rows, editorOpen, deleting, filter, query, status]);

  return <>
    <section className="career-role-panel" aria-labelledby="career-role-path">
      <h2 id="career-role-path">Your career path</h2>
      {library.isPending && <LoadingSpinner message="Loading roles…" />}
      {library.isError && <ErrorMessage message={rows ? 'Could not refresh roles. Showing the last loaded data.' : 'Could not load roles.'}
        onRetry={() => void library.refetch()} retrying={library.isFetching} />}
      {rows && <div className="career-role-path">{typeNames.map(type => {
        const group = rows.filter(row => row.role_type === type);
        const lead = group.filter(row => type !== 'current' || isActiveCurrentRole(row, today)).sort(byUpdate)[0];
        return <div key={type} className="career-role-tile career-role-stack" data-type={type}>
          <h3>{types[type]} roles</h3><small>{descriptions[type]}</small>
          {lead ? <><p><strong>{lead.title}</strong></p><div className="career-role-options">
            {lead.status && <span className="career-role-badge">{roleStatusLabel(lead.status)}</span>}
            {lead.company && <span>{lead.company}</span>}
          </div></> : <p>{type === 'current' ? 'No active current role.' : `No ${type} roles saved.`}</p>}
          <div><button type="button" className="btn-secondary" onClick={() => { clear(type); heading.current?.focus(); }}>
            View {types[type].toLowerCase()} roles ({group.length})
          </button></div>
        </div>;
      })}</div>}
    </section>
    <section className="career-role-panel" aria-labelledby="career-role-library">
      <div className="career-role-bar"><h2 id="career-role-library" ref={heading} tabIndex={-1}>Role library</h2>
        <div className="career-role-options" role="group" aria-label="Role layout">{(['list', 'grid'] as const).map(mode =>
          <button key={mode} type="button" className="btn-secondary" aria-pressed={mode === layout}
            onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
      </div>
      {rows?.length === 0 && <EmptyState compact title="No roles yet" message="Add a role to start your career path." />}
      {!!rows?.length && <>
        <div className="career-role-options" role="group" aria-label="Filter by role type">{(['all', ...typeNames] as Filter[]).map(mode =>
          <button key={mode} type="button" className="btn-secondary" aria-pressed={filter === mode} onClick={() => setFilter(mode)}>
            {mode === 'all' ? 'All roles' : types[mode]} <strong>{searched.filter(row => matchType(row, mode)).length}</strong>
          </button>)}</div>
        <div className="career-role-filters">
          <label>Search roles <input type="search" ref={searchInput} value={search} placeholder="Title, company, location, or skill"
            onChange={event => setSearch(event.target.value)} /></label>
          <label>Status <select aria-label="Status" value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {[...statusOptions].sort((a, b) => a[1].localeCompare(b[1])).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label>
          <label>Sort by <select aria-label="Sort by" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="path">Career path order</option><option value="updated">Recently updated</option>
            <option value="start">Newest start date</option><option value="title">Title A–Z</option>
          </select></label>
        </div>
        <p role="status">Showing {visible.length} of {rows.length} {rows.length === 1 ? 'role' : 'roles'}</p>
        {!visible.length ? <div className="career-role-stack"><p>No roles match this view.</p>
          <div><button type="button" className="btn-secondary" onClick={() => { clear(); searchInput.current?.focus(); }}>Clear filters</button></div>
        </div> : <ul className="career-role-list" data-layout={layout} role="list">
          {visible.map(row => <li key={row.id} className="role-card career-role-stack" data-type={row.role_type}>
            <div className="role-header">
              <div><h3 id={roleHeading(row.id)} tabIndex={-1}>{row.title}</h3>
                {(row.company || row.location) && <p>{[row.company, row.location].filter(Boolean).join(' · ')}</p>}
              </div>
              <CardActions name={row.title} triggerId={roleActions(row.id)}>{close => <>
                <button type="button" className="btn-secondary" disabled={remove.isPending}
                  onClick={() => { close(); save.reset(); setNotice(''); setEditing(row); }}>Edit role</button>
                <button type="button" className="btn-secondary career-delete" disabled={remove.isPending}
                  onClick={() => { close(); remove.reset(); setNotice(''); setDeleting(row); }}>Delete role</button>
              </>}</CardActions>
            </div>
            <div className="career-role-options">
              <span className="career-role-badge">{types[row.role_type]} role</span>
              {row.status && <span>{roleStatusLabel(row.status)}</span>}
            </div>
            {(row.start_date || row.end_date) && <div className="career-role-options">
              {row.start_date && <span>Start: <time dateTime={dateOnly(row.start_date)}>{labelDate(row.start_date)}</time></span>}
              {row.end_date && <span>End: <time dateTime={dateOnly(row.end_date)}>{labelDate(row.end_date)}</time></span>}
            </div>}
            {(row.description || !!row.requirements?.length || row.salary_range || row.notes) && <details>
              <summary>Role details</summary>
              <div className="career-role-details career-role-stack">
                {row.description && <p><strong>Description:</strong> {row.description}</p>}
                {!!row.requirements?.length && <p><strong>Requirements:</strong> {row.requirements.join(' · ')}</p>}
                {row.salary_range && <p><strong>Salary:</strong> {row.salary_range}</p>}
                {row.notes && <p><strong>Private notes:</strong> {row.notes}</p>}
              </div>
            </details>}
          </li>)}
        </ul>}
      </>}
      {linkedId && library.isSuccess && !rows?.some(row => row.id === linkedId) && <p role="status">The linked role isn’t available.</p>}
      {notice && <p role="status">{notice}</p>}
      {remove.isError && <ErrorMessage message="Could not delete the role." />}
    </section>
    {editorOpen && <RoleEditor role={editor} draft={draft} initialType={filter === 'all' ? 'next' : filter}
      busy={save.isPending} error={save.isError} onClose={closeEditor} onSave={patch => {
        if (!Object.keys(patch).length) { closeEditor(); return; }
        save.mutate(patch);
      }} />}
    {deleting && <ConfirmationDialog title="Delete role?" consequence={`“${deleting.title}” and its details will be removed from Role Tracking.`}
      confirmLabel="Delete role" onCancel={() => { setFocus(roleActions(deleting.id)); setDeleting(null); }}
      onConfirm={() => { remove.mutate(deleting.id); setDeleting(null); }} />}
  </>;
}
