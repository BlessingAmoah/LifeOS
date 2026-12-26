import { useId, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { isInHistoryYear } from '../utils/history';
import { statusDate } from '../utils/immigrationStatus';
import ConfirmationDialog from './ConfirmationDialog';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import EmptyState from './EmptyState';
import ErrorMessage from './ErrorMessage';
import HistoryYearPicker from './HistoryYearPicker';
import ImmigrationRecordDialog from './ImmigrationRecordDialog';
import LoadingSpinner from './LoadingSpinner';
import './ImmigrationMilestones.css';

const statusNames = { pending: 'Pending', completed: 'Completed', cancelled: 'Cancelled' };
type MilestoneStatus = keyof typeof statusNames;
type MilestoneView = 'open' | 'history';
type MilestoneFields = {
  milestone_type: string;
  milestone_date: string;
  title: string;
  description: string;
  status: MilestoneStatus;
  next_steps: string;
  notes: string;
};
export type VisaMilestone = Omit<MilestoneFields, 'description' | 'next_steps' | 'notes'> & {
  id: string;
  description: string | null;
  next_steps: string | null;
  notes: string | null;
};

const viewOf = (item: VisaMilestone): MilestoneView => item.status === 'pending' ? 'open' : 'history';
const byDate = (a: VisaMilestone, b: VisaMilestone) => statusDate(a.milestone_date).localeCompare(statusDate(b.milestone_date));
const discardMessage = 'Discard your unsaved changes to this milestone?';
const discardLabels = { cancel: 'Keep editing', confirm: 'Discard changes' };
const queryKey = ['visa-milestones'];

function mutationMessage(error: unknown, fallback: string) {
  const message = isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : null;
  return typeof message === 'string' && message.trim() ? message : fallback;
}

export default function ImmigrationMilestones({ milestones, loading, readError, today, calendarLabel, userId }: {
  milestones: VisaMilestone[]; loading: boolean; readError: ReactNode; today: string;
  calendarLabel: (date: string) => string; userId?: string;
}) {
  const history = useHistoryYear();
  const queryClient = useQueryClient();
  const layoutKey = userId ? `lifeos-immigration-milestones-layout:${userId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [view, setView] = useState<MilestoneView>(() => history?.year ? 'history' : 'open');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [historyStatus, setHistoryStatus] = useState<'' | 'completed' | 'cancelled'>('');
  const [readingId, setReadingId] = useState<string>();
  const [editor, setEditor] = useState<{ id?: string }>();
  const [confirmation, setConfirmation] = useState<'discard' | 'delete'>();
  const [notice, setNotice] = useState('');
  const id = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const readerTrigger = useRef<HTMLButtonElement | null>(null);
  const { register, reset, handleSubmit, formState: { isDirty, errors } } = useForm<MilestoneFields>();

  const openCount = milestones.filter(item => viewOf(item) === 'open').length;
  const records = milestones.filter(item => viewOf(item) === view);
  const types = [...new Set(records.map(item => item.milestone_type).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const selectedType = types.includes(type) ? type : '';
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = !!(terms.length || selectedType || (view === 'history' && (history?.year || historyStatus)));
  const shown = records.filter(item => (!selectedType || item.milestone_type === selectedType)
    && (view === 'open' || ((!historyStatus || item.status === historyStatus) && isInHistoryYear(history?.year ?? null, item.milestone_date)))
    && terms.every(term => [item.title, item.milestone_type, item.next_steps, item.description, item.notes].join(' ').toLowerCase().includes(term)));
  const planned = view === 'open' ? shown.filter(item => statusDate(item.milestone_date) >= today).sort(byDate) : [];
  const next = filtered ? undefined : planned[0];
  const reading = milestones.find(item => item.id === readingId);
  const detailButtonId = (itemId: string) => `${id}-item-${itemId}`;
  const resetFilters = () => { setSearch(''); setType(''); setHistoryStatus(''); };
  const clearFilters = () => {
    resetFilters();
    if (view === 'history' && history?.year) history.selectYear(null);
    searchField.current?.focus();
  };
  const closeEditor = () => {
    setEditor(undefined);
    requestAnimationFrame(() => (editButton.current ?? addButton.current)?.focus());
  };
  const closeReader = (deleted = false) => {
    setReadingId(undefined);
    requestAnimationFrame(() => {
      const origin = readerTrigger.current?.isConnected ? readerTrigger.current : null;
      const row = readingId ? document.getElementById(detailButtonId(readingId)) : null;
      (deleted ? document.getElementById(`${id}-${view}`) : origin ?? row ?? document.getElementById(`${id}-${view}`))?.focus();
    });
  };
  const applySaved = (item: VisaMilestone, message: string) => {
    queryClient.setQueryData<VisaMilestone[]>(queryKey, (previous = milestones) =>
      [item, ...previous.filter(record => record.id !== item.id)].sort((a, b) => byDate(b, a)));
    void queryClient.invalidateQueries({ queryKey });
    const updatedView = viewOf(item);
    if (updatedView !== view) {
      setView(updatedView);
      resetFilters();
    }
    if (updatedView === 'history' && !isInHistoryYear(history?.year ?? null, item.milestone_date)) history?.selectYear(null);
    if (reading?.id !== item.id || updatedView !== view) readerTrigger.current = null;
    setEditor(undefined);
    setReadingId(item.id);
    setNotice(message);
    if (reading) requestAnimationFrame(() => editButton.current?.focus());
  };
  const save = useMutation({
    mutationFn: async ({ fields, recordId }: { fields: MilestoneFields; recordId?: string }) => {
      const payload = {
        ...fields, title: fields.title.trim(), milestone_type: fields.milestone_type.trim(),
        description: fields.description.trim(), next_steps: fields.next_steps.trim(), notes: fields.notes.trim(),
      };
      return (recordId
        ? await api.put<VisaMilestone>(`/visa-milestones/${recordId}`, payload)
        : await api.post<VisaMilestone>('/visa-milestones', payload)).data;
    },
    onSuccess: item => applySaved(item, 'Milestone saved.'),
  });
  const complete = useMutation({
    mutationFn: async (recordId: string) => (await api.put<VisaMilestone>(`/visa-milestones/${recordId}`, { status: 'completed' })).data,
    onSuccess: item => applySaved(item, 'Milestone marked complete.'),
  });
  const remove = useMutation({
    mutationFn: (recordId: string) => api.delete(`/visa-milestones/${recordId}`),
    onSuccess: (_, recordId) => {
      queryClient.setQueryData<VisaMilestone[]>(queryKey, (previous = milestones) => previous.filter(item => item.id !== recordId));
      void queryClient.invalidateQueries({ queryKey });
      setNotice('Milestone deleted.');
      closeReader(true);
    },
  });
  const readerBusy = complete.isPending || remove.isPending;
  const askToClose = () => {
    if (save.isPending) return;
    if (isDirty) setConfirmation('discard');
    else closeEditor();
  };
  useDraftNavigationWarning(editor && (isDirty || save.isPending) ? discardMessage : null,
    closeEditor, undefined, undefined, discardLabels, save.isPending);

  const startEditor = (item?: VisaMilestone) => {
    save.reset();
    complete.reset();
    remove.reset();
    setNotice('');
    reset({
      milestone_date: item ? statusDate(item.milestone_date) : today,
      title: item?.title ?? '', milestone_type: item?.milestone_type ?? '', status: item?.status ?? 'pending',
      description: item?.description ?? '', next_steps: item?.next_steps ?? '', notes: item?.notes ?? '',
    });
    setEditor({ id: item?.id });
  };
  const openReader = (item: VisaMilestone, trigger: HTMLButtonElement) => {
    complete.reset();
    remove.reset();
    readerTrigger.current = trigger;
    setReadingId(item.id);
  };
  const metadata = (item: VisaMilestone) => <div className="milestone-actions">
    <time className="deadline-meta" dateTime={statusDate(item.milestone_date)}>{calendarLabel(statusDate(item.milestone_date))}</time>
    <span className="deadline-meta">{item.milestone_type}</span>
    <span className="milestone-status" data-status={item.status}>{statusNames[item.status]}</span>
  </div>;
  const renderGroup = (key: string, title: string, items: VisaMilestone[], help?: string) => items.length > 0 &&
    <section className="milestone-group" aria-labelledby={`${id}-${key}`}>
      <h4 id={`${id}-${key}`}>{title} ({items.length})</h4>
      {help && <p className="deadline-meta">{help}</p>}
      <ul className="milestones-list milestone-results" data-layout={layout} role="list">
        {items.map(item => <li className="milestone-card" key={item.id}>
          <h5>{item.title}</h5>{metadata(item)}
          {item.next_steps && <p className="milestone-excerpt"><strong>Next:</strong> {item.next_steps}</p>}
          <div><button id={detailButtonId(item.id)} type="button" className="btn-secondary" aria-haspopup="dialog"
            aria-label={`View milestone: ${item.title}`} onClick={event => openReader(item, event.currentTarget)}>View milestone</button></div>
        </li>)}
      </ul>
    </section>;

  return <section className="immigration-milestones" aria-labelledby={`${id}-heading`}>
    <div className="milestone-toolbar">
      <div><h2 id={`${id}-heading`}>Milestones</h2><p className="deadline-meta">Track major steps and what to do next.</p></div>
      <button ref={addButton} type="button" className="btn-primary" aria-haspopup="dialog" disabled={loading || !!readError}
        onClick={() => { readerTrigger.current = null; startEditor(); }}>Add milestone</button>
    </div>
    {readError}
    {notice && <p role="status">{notice}</p>}
    {next && <section className="milestone-spotlight milestone-toolbar" aria-labelledby={`${id}-next`}>
      <div><h3 id={`${id}-next`}>Next planned milestone</h3><p><strong>{next.title}</strong></p>{metadata(next)}
        {next.next_steps && <p className="milestone-excerpt"><strong>Next:</strong> {next.next_steps}</p>}</div>
      <button type="button" className="btn-secondary" aria-haspopup="dialog"
        onClick={event => openReader(next, event.currentTarget)}>Review next milestone</button>
    </section>}
    {loading ? <LoadingSpinner message="Loading milestones..." size="large" /> : <section className="immigration-document-controls" aria-labelledby={`${id}-tracker`}>
      <h3 id={`${id}-tracker`}>Milestone tracker</h3>
      <div className="milestone-toolbar">
        <div className="milestone-actions" role="group" aria-label="Milestone view">
          {(['open', 'history'] as const).map(value => <button id={`${id}-${value}`} key={value} type="button" aria-pressed={view === value}
            className={view === value ? 'btn-primary' : 'btn-secondary'} onClick={() => {
              if (value !== view) { resetFilters(); setView(value); }
            }}>{value === 'open' ? `Open (${openCount})` : `History (${milestones.length - openCount})`}</button>)}
        </div>
        <div className="milestone-actions" role="group" aria-label="Milestone layout">
          {(['list', 'grid'] as const).map(value => <button key={value} type="button" aria-pressed={layout === value}
            className={layout === value ? 'btn-primary' : 'btn-secondary'}
            onClick={() => { setLayout(value); writeLocalWorkspace(layoutKey, value); }}>{value === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
      </div>
      <div className="immigration-document-filters milestone-filters" data-view={view}>
        <label htmlFor={`${id}-search`}>Search milestones<input ref={searchField} id={`${id}-search`} type="search" value={search}
          placeholder="Title, type, or next step" onChange={event => setSearch(event.target.value)} /></label>
        <div className="milestone-field"><label htmlFor={`${id}-type`}>Milestone type</label>
          <select id={`${id}-type`} value={selectedType} onChange={event => setType(event.target.value)}>
            <option value="">All types</option>{types.map(value => <option key={value}>{value}</option>)}
          </select></div>
        {view === 'history' && <>
          <HistoryYearPicker label="History year" />
          <div className="milestone-field"><label htmlFor={`${id}-status`}>History status</label>
            <select id={`${id}-status`} value={historyStatus} onChange={event => setHistoryStatus(event.target.value as typeof historyStatus)}>
              <option value="">All statuses</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
            </select></div>
        </>}
      </div>
      <div className="milestone-toolbar"><p className="deadline-meta" role="status">
        {shown.length} of {records.length} {view === 'open' ? 'open' : 'history'} {records.length === 1 ? 'milestone' : 'milestones'}
      </p>{filtered && <button type="button" className="btn-secondary" onClick={clearFilters}>Clear filters</button>}</div>
      {view === 'open' ? <>
        {renderGroup('past', 'Past date, still pending', shown.filter(item => statusDate(item.milestone_date) < today).sort((a, b) => byDate(b, a)),
          'Check the outcome or update the date. These aren’t overdue deadlines.')}
        {renderGroup('planned', 'Today and upcoming', planned)}
      </> : <>
        {renderGroup('completed', 'Completed', shown.filter(item => item.status === 'completed').sort((a, b) => byDate(b, a)))}
        {renderGroup('cancelled', 'Cancelled', shown.filter(item => item.status === 'cancelled').sort((a, b) => byDate(b, a)))}
      </>}
      {!shown.length && !readError && !editor && <EmptyState compact title={filtered ? 'No matching milestones' : view === 'open' ? 'No open milestones' : 'No milestone history yet'}
        message={filtered ? 'Clear the filters or try a different search.' :
          view === 'open' ? 'Add a milestone when you have a step to track.' : 'Completed and cancelled milestones appear here.'} />}
    </section>}

    {reading && <ImmigrationRecordDialog title={reading.title} close={() => { if (!readerBusy) closeReader(); }} focusTitle>
      {metadata(reading)}
      {(reading.next_steps || reading.description || reading.notes) && <dl className="milestone-details">
        {reading.next_steps && <><dt>Next step</dt><dd>{reading.next_steps}</dd></>}
        {reading.description && <><dt>Description</dt><dd>{reading.description}</dd></>}
        {reading.notes && <><dt>Notes</dt><dd>{reading.notes}</dd></>}
      </dl>}
      {complete.isError && <ErrorMessage message={mutationMessage(complete.error, 'Failed to mark milestone complete')} />}
      {remove.isError && <ErrorMessage message={mutationMessage(remove.error, 'Failed to delete milestone')} />}
      <div className="milestone-toolbar">
        <button type="button" className="btn-secondary" disabled={readerBusy} onClick={() => closeReader()}>Close milestone</button>
        <div className="milestone-actions">
          {reading.status === 'pending' && <button type="button" className="btn-primary" disabled={readerBusy}
            onClick={() => { remove.reset(); complete.mutate(reading.id); }}>{complete.isPending ? 'Completing…' : 'Mark complete'}</button>}
          <button ref={editButton} type="button" className="btn-secondary" disabled={readerBusy} onClick={() => startEditor(reading)}>Edit milestone</button>
          <button type="button" className="btn-danger" disabled={readerBusy} onClick={() => setConfirmation('delete')}>
            {remove.isPending ? 'Deleting…' : 'Delete milestone'}</button>
        </div>
      </div>
    </ImmigrationRecordDialog>}
    {editor && <ImmigrationRecordDialog title={editor.id ? 'Edit milestone' : 'Add milestone'} close={askToClose}>
      <form className="immigration-form" onSubmit={handleSubmit(fields => save.mutate({ fields, recordId: editor.id }))} aria-busy={save.isPending}>
        {save.isError && <ErrorMessage message={mutationMessage(save.error, 'Failed to save milestone')} />}
        <fieldset disabled={save.isPending}>
          <div className="form-group"><label htmlFor={`${id}-title`}>Title *</label>
            <input id={`${id}-title`} type="text" autoFocus required aria-invalid={!!errors.title}
              aria-describedby={errors.title ? `${id}-title-error` : undefined}
              {...register('title', { validate: value => !!value.trim() || 'Enter a milestone title.' })} />
            {errors.title && <p id={`${id}-title-error`} role="alert">{errors.title.message}</p>}
          </div>
          <div className="status-form-grid">
            <div className="form-group"><label htmlFor={`${id}-edit-type`}>Milestone type *</label>
              <input id={`${id}-edit-type`} placeholder="e.g., Filing" required aria-invalid={!!errors.milestone_type}
                aria-describedby={errors.milestone_type ? `${id}-type-error` : undefined}
                {...register('milestone_type', { validate: value => !!value.trim() || 'Enter a milestone type.' })} />
              {errors.milestone_type && <p id={`${id}-type-error`} role="alert">{errors.milestone_type.message}</p>}
            </div>
            <div className="form-group"><label htmlFor={`${id}-date`}>Milestone date *</label>
              <input id={`${id}-date`} type="date" required {...register('milestone_date', { required: true })} /></div>
          </div>
          <div className="form-group"><label htmlFor={`${id}-edit-status`}>Status</label>
            <select id={`${id}-edit-status`} {...register('status')}>
              {Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></div>
          <div className="form-group"><label htmlFor={`${id}-description`}>Description</label>
            <textarea id={`${id}-description`} rows={2} {...register('description')} /></div>
          <div className="form-group"><label htmlFor={`${id}-next-step`}>Next step</label>
            <textarea id={`${id}-next-step`} rows={3} {...register('next_steps')} /></div>
          <div className="form-group"><label htmlFor={`${id}-notes`}>Notes</label>
            <textarea id={`${id}-notes`} rows={3} {...register('notes')} /></div>
          <div className="milestone-actions">
            <button type="submit" className="btn-primary">{save.isPending ? 'Saving…' : 'Save milestone'}</button>
            <button type="button" className="btn-secondary" onClick={askToClose}>Cancel</button>
          </div>
        </fieldset>
      </form>
    </ImmigrationRecordDialog>}
    {confirmation === 'discard' && <ConfirmationDialog title="Unsaved changes" consequence={discardMessage}
      cancelLabel={discardLabels.cancel} confirmLabel={discardLabels.confirm}
      onCancel={() => setConfirmation(undefined)} onConfirm={() => { setConfirmation(undefined); closeEditor(); }} />}
    {confirmation === 'delete' && reading && <ConfirmationDialog title="Delete milestone?"
      consequence={`“${reading.title}” will be permanently deleted.`} cancelLabel="Keep milestone" confirmLabel="Delete milestone"
      onCancel={() => setConfirmation(undefined)} onConfirm={() => { setConfirmation(undefined); complete.reset(); remove.mutate(reading.id); }} />}
  </section>;
}
