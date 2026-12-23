import { useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import LoadingSpinner from '../components/LoadingSpinner';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { useAuthStore } from '../context/AuthContext';
import './Identity.css';

const sections = [
  { field: 'core_values', alias: 'coreValues', label: 'Core values', singular: 'value' },
  { field: 'life_pillars', alias: 'lifePillars', label: 'Life pillars', singular: 'pillar' },
  { field: 'personal_rules', alias: 'personalRules', label: 'Rules and principles', singular: 'rule' },
  { field: 'strengths', alias: 'strengths', label: 'Strengths', singular: 'strength' },
  { field: 'growth_areas', alias: 'growthAreas', label: 'Growth areas', singular: 'growth area' },
] as const;
type Section = typeof sections[number];
type Item = { value: string; title?: string; description?: string };
type Profile = Partial<Record<Section['field'] | Section['alias'], (Item | string)[] | null>> & {
  identityStatement?: string | null;
  identity_statement?: string | null;
};
type Edit = { field: Section['field']; index: number; item: Item };
type Patch = Partial<Record<Section['field'], Item[]>> & { identity_statement?: string };
const periods = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' } as const;
type Period = keyof typeof periods;
type RecordDraft = { period: Period; date: string; snapshot: Patch };
type IdentityRecord = { id: string; period: Period; starts_on: string; created_at: string; snapshot: Patch };

export default function Identity() {
  const client = useQueryClient();
  const { state, hash } = useLocation();
  const today = useLocalCalendarDate();
  const userId = useAuthStore(store => store.user?.id);
  const recordsKey = ['core-identity-records', userId] as const;
  const { data: profile, isLoading, error, refetch } = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<Profile>('/profiles').then(response => response.data),
  });
  const records = useQuery({
    queryKey: recordsKey,
    queryFn: ({ signal }) => api.get<IdentityRecord[]>('/profiles/identity-records', { signal }).then(response => response.data),
  });
  const [selectedRecord, setSelectedRecord] = useState('');
  const [recordDraft, setRecordDraft] = useState<RecordDraft | null>(null);
  const selected = records.data?.find(record => record.id === selectedRecord);
  const displayed: Profile | undefined = recordDraft?.snapshot ?? selected?.snapshot ?? profile;
  const readOnly = !!selected && !recordDraft;
  const statement = displayed?.identityStatement ?? displayed?.identity_statement ?? '';
  useEffect(() => {
    if (!isLoading && hash.startsWith('#identity-') && !state?.editStatement)
      document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'nearest' });
  }, [hash, isLoading, state]);
  const [draft, setStatementDraft] = useState<string | null | undefined>(() => state?.editStatement ? undefined : null);
  const statementDraft = draft === undefined ? statement : draft;
  const [editing, setEditing] = useState<Edit | null>(null);
  const [notice, setNotice] = useState('');
  const saveRecord = useMutation({
    mutationFn: ({ period, date, snapshot }: RecordDraft) => api.post<IdentityRecord>('/profiles/identity-records',
      { period, date, ...snapshot }).then(response => response.data),
    onSuccess: saved => {
      client.setQueryData<IdentityRecord[]>(recordsKey, previous => [saved, ...(previous ?? [])]);
      void client.invalidateQueries({ queryKey: recordsKey });
      setSelectedRecord(saved.id);
      setRecordDraft(null);
      setNotice('Core Identity record saved.');
    },
  });
  const save = useMutation({
    mutationFn: (patch: Patch) => api.put<Profile>('/profiles', patch).then(response => response.data),
    onSuccess: saved => {
      client.setQueryData(['profile'], saved);
      setStatementDraft(null);
      setEditing(null);
      setNotice('Changes saved.');
    },
  });
  const begin = () => { save.reset(); saveRecord.reset(); setNotice(''); };
  const items = (section: Section) => (displayed?.[section.alias] ?? displayed?.[section.field] ?? [])
    .map(item => typeof item === 'string' ? { value: item } : item);
  const editedSection = editing && sections.find(section => section.field === editing.field);
  const originalItem = editedSection && items(editedSection)[editing.index];
  const itemChanged = editing && (['value', 'title', 'description'] as const).some(field =>
    (editing.item[field] ?? '').trim() !== (originalItem?.[field] ?? '').trim());
  const warning = (statementDraft !== null && statementDraft.trim() !== statement.trim()) || itemChanged
    ? 'Discard unsaved identity changes?' : null;
  const discard = () => { begin(); setStatementDraft(null); setEditing(null); };
  const confirmDraftDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(warning ?? (recordDraft ? 'Discard this unsaved Core Identity record?' : null),
    () => { discard(); setRecordDraft(null); });
  const cancel = () => confirmDraftDiscard(warning, discard);
  const submit = (patch: Patch) => {
    if (save.isPending || saveRecord.isPending || readOnly) return;
    setNotice('');
    if (recordDraft) {
      setRecordDraft({ ...recordDraft, snapshot: { ...recordDraft.snapshot, ...patch } });
      setStatementDraft(null);
      setEditing(null);
      return;
    }
    save.mutate(patch);
  };
  const saveItem = (event: FormEvent<HTMLFormElement>, section: Section) => {
    event.preventDefault();
    if (!editing) return;
    const value = editing.item.value.trim();
    if (!value) return;
    const updated = items(section);
    const item = { value, title: editing.item.title?.trim(), description: editing.item.description?.trim() };
    if (editing.index < 0) updated.push(item);
    else updated[editing.index] = item;
    submit({ [section.field]: updated });
  };

  if (isLoading) return <LoadingSpinner message="Loading identity..." />;
  if (error) return <ErrorMessage message="Could not load identity." onRetry={() => void refetch()} />;

  const editingDetails = !!editing || statementDraft !== null;
  const busy = save.isPending || saveRecord.isPending;
  const startRecord = () => {
    begin();
    setRecordDraft({
      period: selected?.period ?? 'quarterly',
      date: today,
      snapshot: { identity_statement: statement, ...Object.fromEntries(sections.map(section => [section.field, items(section)])) },
    });
  };
  const renderSection = (section: Section) => {
    const entries = items(section);
    const editor = editing?.field === section.field ? editing : null;
    return (
      <section key={section.field} className="identity-panel" aria-labelledby={`identity-${section.field}`}>
        <div className="identity-heading">
          <h2 id={`identity-${section.field}`}>{section.label}</h2>
          {!readOnly && <button type="button" className="btn-secondary" disabled={editingDetails || busy}
            onClick={() => { begin(); setEditing({ field: section.field, index: -1, item: { value: '' } }); }}>
            Add {section.singular}
          </button>}
        </div>
        {entries.length > 0 && <details open={readOnly || undefined}>
          <summary>{entries.length} saved · {entries[0].title || entries[0].value}</summary>
          <ul className="identity-items dashboard-card-list" role="list">{entries.map((item, index) => (
          <li key={index}>
            <div className="identity-heading">
              <strong>{item.title || item.value}</strong>
              {!readOnly && <div className="identity-actions">
                <button type="button" className="btn-secondary" disabled={editingDetails || busy}
                  aria-label={`Edit ${item.title || item.value}`}
                  onClick={() => { begin(); setEditing({ field: section.field, index, item }); }}>Edit</button>
                <ConfirmButton className="btn-secondary" disabled={editingDetails || busy}
                  aria-label={`Delete ${item.title || item.value}`}
                  confirmationTitle={`Delete "${item.title || item.value}"?`}
                  consequence="This entry will be removed from your Identity page."
                  confirmLabel="Delete entry"
                  onConfirm={() => submit({ [section.field]: entries.filter((_, position) => position !== index) })}>Delete</ConfirmButton>
              </div>}
            </div>
            {item.title && item.title !== item.value && <p>{item.value}</p>}
            {item.description && <p>{item.description}</p>}
          </li>
        ))}</ul></details>}
        {editor && (
          <form onSubmit={event => saveItem(event, section)} aria-label={`${editor.index < 0 ? 'Add' : 'Edit'} ${section.singular}`}>
            <fieldset disabled={save.isPending} className="identity-fields">
              <label>Name <input autoFocus required value={editor.item.value}
                onChange={event => setEditing({ ...editor, item: { ...editor.item, value: event.target.value } })} /></label>
              <label>Title (optional) <input value={editor.item.title ?? ''}
                onChange={event => setEditing({ ...editor, item: { ...editor.item, title: event.target.value } })} /></label>
              <label>Description (optional) <textarea rows={3} value={editor.item.description ?? ''}
                onChange={event => setEditing({ ...editor, item: { ...editor.item, description: event.target.value } })} /></label>
              <div className="identity-actions">
                <button type="submit" className="btn-primary" disabled={!editor.item.value.trim()}>
                  {recordDraft ? 'Apply' : 'Save'} {section.singular}
                </button>
                <button type="button" className="btn-secondary" onClick={cancel}>Cancel</button>
              </div>
            </fieldset>
          </form>
        )}
      </section>
    );
  };

  return (
    <div className="identity-workspace">
      <header>
        <h1>Core Identity</h1>
      </header>
      <div className="identity-feedback" role="status">{busy ? 'Saving changes…' : notice}</div>
      {records.isError && <ErrorMessage message="Could not load Core Identity records." onRetry={() => void records.refetch()} />}
      {saveRecord.isError && <ErrorMessage message="Could not save this Core Identity record. Your draft is still here." />}
      {save.isError && <ErrorMessage message="Could not save your identity changes."
        onRetry={editing || statementDraft !== null ? undefined : () => { if (save.variables) submit(save.variables); }} />}
      <section className="identity-panel" aria-label="Core Identity records">
        {recordDraft ? <form onSubmit={event => {
          event.preventDefault();
          if (!busy && !editingDetails) saveRecord.mutate(recordDraft);
        }}>
          <h2>New Core Identity record</h2>
          <p>Update the details below, then save them as a new record. Earlier records won’t change.</p>
          <fieldset className="identity-fields" disabled={busy}>
            <label>Period <select value={recordDraft.period}
              onChange={event => {
                const period = (Object.keys(periods) as Period[]).find(key => key === event.target.value);
                if (period) setRecordDraft({ ...recordDraft, period });
              }}>
              {Object.entries(periods).map(([period, label]) => <option key={period} value={period}>{label}</option>)}
            </select></label>
            <label>Date in this period <input type="date" required min="1900-01-01" max="9998-12-31" value={recordDraft.date}
              onChange={event => setRecordDraft({ ...recordDraft, date: event.target.value })} /></label>
            {editingDetails && <p>Apply or cancel the detail edit before saving the record.</p>}
            <div className="identity-actions">
              <button type="submit" className="btn-primary" disabled={editingDetails}>Save Core Identity record</button>
              <button type="button" className="btn-secondary" onClick={() =>
                confirmDraftDiscard('Discard this unsaved Core Identity record?', () => {
                  discard(); setRecordDraft(null);
                })}>Cancel record</button>
            </div>
          </fieldset>
        </form> : <div className="identity-fields">
          <label>View Core Identity <select value={selected?.id ?? ''} disabled={editingDetails || busy}
            onChange={event => { begin(); setSelectedRecord(event.target.value); }}>
            <option value="">Current profile identity</option>
            {records.data?.map(record => <option key={record.id} value={record.id}>
              {periods[record.period]} · starts {record.starts_on} · saved {new Date(record.created_at).toLocaleString()}
            </option>)}
          </select></label>
          <div className="identity-actions">
            <button type="button" className="btn-primary" disabled={editingDetails || busy} onClick={startRecord}>Add Core Identity record</button>
          </div>
          {selected && <p>Viewing saved details. Add a new record to use these details as a starting point.</p>}
        </div>}
      </section>
      <div className="identity-grid">
      <section className="identity-panel" aria-labelledby="identity-statement">
        <div className="identity-heading">
          <h2 id="identity-statement">Identity statement</h2>
          {!readOnly && statementDraft === null && <button type="button" className="btn-secondary" disabled={!!editing || busy}
            onClick={() => { begin(); setStatementDraft(statement); }}>Edit statement</button>}
        </div>
        {statementDraft === null ? (statement && <details open={readOnly || undefined}><summary>Read statement</summary>
          <p className="identity-statement">{statement}</p></details>) : (
          <form onSubmit={event => { event.preventDefault(); submit({ identity_statement: statementDraft.trim() }); }}>
            <fieldset disabled={save.isPending} className="identity-fields">
              <label>Statement <textarea autoFocus rows={4} value={statementDraft} placeholder="I am the kind of person who…"
                onChange={event => setStatementDraft(event.target.value)} /></label>
              <div className="identity-actions">
                <button type="submit" className="btn-primary">{recordDraft ? 'Apply statement' : 'Save statement'}</button>
                <button type="button" className="btn-secondary" onClick={cancel}>Cancel</button>
              </div>
            </fieldset>
          </form>
        )}
      </section>
      {sections.map(renderSection)}
      </div>
    </div>
  );
}
