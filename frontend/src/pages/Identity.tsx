import { useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import LoadingSpinner from '../components/LoadingSpinner';
import { confirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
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

export default function Identity() {
  const client = useQueryClient();
  const { state, hash } = useLocation();
  const { data: profile, isLoading, error, refetch } = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<Profile>('/profiles').then(response => response.data),
  });
  const statement = profile?.identityStatement ?? profile?.identity_statement ?? '';
  useEffect(() => {
    if (!isLoading && hash.startsWith('#identity-') && !state?.editStatement)
      document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'nearest' });
  }, [hash, isLoading, state]);
  const [draft, setStatementDraft] = useState<string | null | undefined>(() => state?.editStatement ? undefined : null);
  const statementDraft = draft === undefined ? statement : draft;
  const [editing, setEditing] = useState<Edit | null>(null);
  const [notice, setNotice] = useState('');
  const save = useMutation({
    mutationFn: (patch: Patch) => api.put<Profile>('/profiles', patch).then(response => response.data),
    onSuccess: saved => {
      client.setQueryData(['profile'], saved);
      setStatementDraft(null);
      setEditing(null);
      setNotice('Changes saved.');
    },
  });
  const begin = () => { save.reset(); setNotice(''); };
  const items = (section: Section) => (profile?.[section.alias] ?? profile?.[section.field] ?? [])
    .map(item => typeof item === 'string' ? { value: item } : item);
  const editedSection = editing && sections.find(section => section.field === editing.field);
  const originalItem = editedSection && items(editedSection)[editing.index];
  const itemChanged = editing && (['value', 'title', 'description'] as const).some(field =>
    (editing.item[field] ?? '').trim() !== (originalItem?.[field] ?? '').trim());
  const warning = (statementDraft !== null && statementDraft.trim() !== statement.trim()) || itemChanged
    ? 'Discard unsaved identity changes?' : null;
  const discard = () => { begin(); setStatementDraft(null); setEditing(null); };
  useDraftNavigationWarning(warning, discard);
  const cancel = () => { if (confirmDraftDiscard(warning)) discard(); };
  const submit = (patch: Patch) => {
    if (save.isPending) return;
    setNotice('');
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

  const renderSection = (section: Section) => {
    const entries = items(section);
    const editor = editing?.field === section.field ? editing : null;
    return (
      <section key={section.field} className="identity-panel" aria-labelledby={`identity-${section.field}`}>
        <div className="identity-heading">
          <h2 id={`identity-${section.field}`}>{section.label}</h2>
          <button type="button" className="btn-secondary" disabled={!!editing || statementDraft !== null || save.isPending}
            onClick={() => { begin(); setEditing({ field: section.field, index: -1, item: { value: '' } }); }}>
            Add {section.singular}
          </button>
        </div>
        {entries.length > 0 && <details>
          <summary>{entries.length} saved · {entries[0].title || entries[0].value}</summary>
          <ul className="identity-items dashboard-card-list" role="list">{entries.map((item, index) => (
          <li key={index}>
            <div className="identity-heading">
              <strong>{item.title || item.value}</strong>
              <div className="identity-actions">
                <button type="button" className="btn-secondary" disabled={!!editing || statementDraft !== null || save.isPending}
                  aria-label={`Edit ${item.title || item.value}`}
                  onClick={() => { begin(); setEditing({ field: section.field, index, item }); }}>Edit</button>
                <ConfirmButton className="btn-secondary" disabled={!!editing || statementDraft !== null || save.isPending}
                  aria-label={`Delete ${item.title || item.value}`}
                  confirmationTitle={`Delete "${item.title || item.value}"?`}
                  consequence="This entry will be removed from your Identity page."
                  confirmLabel="Delete entry"
                  onConfirm={() => submit({ [section.field]: entries.filter((_, position) => position !== index) })}>Delete</ConfirmButton>
              </div>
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
                <button type="submit" className="btn-primary" disabled={!editor.item.value.trim()}>Save {section.singular}</button>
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
      <div className="identity-feedback" role="status">{save.isPending ? 'Saving changes…' : notice}</div>
      {save.isError && <ErrorMessage message="Could not save your identity changes."
        onRetry={editing || statementDraft !== null ? undefined : () => { if (save.variables) submit(save.variables); }} />}
      <div className="identity-grid">
      <section className="identity-panel" aria-labelledby="identity-statement">
        <div className="identity-heading">
          <h2 id="identity-statement">Identity statement</h2>
          {statementDraft === null && <button type="button" className="btn-secondary" disabled={!!editing || save.isPending}
            onClick={() => { begin(); setStatementDraft(statement); }}>Edit statement</button>}
        </div>
        {statementDraft === null ? (statement && <details><summary>Read statement</summary>
          <p className="identity-statement">{statement}</p></details>) : (
          <form onSubmit={event => { event.preventDefault(); submit({ identity_statement: statementDraft.trim() }); }}>
            <fieldset disabled={save.isPending} className="identity-fields">
              <label>Statement <textarea autoFocus rows={4} value={statementDraft} placeholder="I am the kind of person who…"
                onChange={event => setStatementDraft(event.target.value)} /></label>
              <div className="identity-actions">
                <button type="submit" className="btn-primary">Save statement</button>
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
