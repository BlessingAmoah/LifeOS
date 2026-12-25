import { useEffect, useRef, useState } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { fetchHistory } from '../utils/history';

const levels = ['beginner', 'intermediate', 'advanced', 'expert'] as const;
const levelNames = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', expert: 'Expert' } as const;
const targets = { all: 'All skills', gap: 'Needs development', met: 'Target met', none: 'No target' } as const;
type Level = typeof levels[number];
type Target = keyof typeof targets;
type Layout = 'list' | 'grid';
type SkillForm = { name: string; category: string; proficiency_level: Level; target_level: Level | ''; notes: string; resources: string };
type Skill = Omit<SkillForm, 'category' | 'notes' | 'resources' | 'target_level'> & {
  id: string; category: string | null; notes: string | null; resources: string[] | null; target_level: Level | null;
};
type SkillPatch = Partial<Omit<SkillForm, 'resources' | 'target_level'> & { resources: string[]; target_level: Level | null }>;
type Editor = { mode: 'create' } | { mode: 'update' | 'edit'; skill: Skill };

const skillsKey = ['skills'] as const;
export const careerSkillsQuery = queryOptions({
  queryKey: [...skillsKey, 'all'],
  queryFn: ({ signal }) => fetchHistory<Skill>('/skills', null, signal, { paginateAll: true }),
});

const titleId = (id: string) => `career-skill-title-${id}`;
const actionId = (id: string) => `career-skill-actions-${id}`;
const resourcesFor = (skill?: Skill) => (skill?.resources ?? []).filter(resource => typeof resource === 'string' && resource.trim());
const categoryKey = (skill: Skill) => `category:${skill.category?.trim() ?? ''}`;
const categoryName = (key: string) => key.slice('category:'.length) || 'Uncategorized';
const gap = (skill: Skill) => skill.target_level ? levels.indexOf(skill.target_level) - levels.indexOf(skill.proficiency_level) : 0;
export const needsSkillDevelopment = (skill: Skill) => gap(skill) > 0;
const targetStatus = (skill: Skill) => !skill.target_level ? 'none' : gap(skill) > 0 ? 'gap' : 'met';
const roadmapOrder = (skill: Skill) => targetStatus(skill) === 'met' ? 1 : -Math.max(0, gap(skill));
const match = (skill: Skill, query: string, category: string) => (!category || categoryKey(skill) === category) &&
  [skill.name, skill.category, skill.notes, ...resourcesFor(skill)].some(value => value?.toLocaleLowerCase().includes(query));

function resourceLink(resource: string) {
  try {
    const url = new URL(resource);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function SkillEditor({ editor, busy, error, onSubmit, onCancel }: {
  editor: Editor; busy: boolean; error: boolean; onSubmit: (data: SkillPatch) => void; onCancel: () => void;
}) {
  const skill = editor.mode === 'create' ? undefined : editor.skill;
  const quick = editor.mode === 'update';
  const dialog = useRef<HTMLDialogElement>(null);
  const { register, handleSubmit, formState: { errors, dirtyFields } } = useForm<SkillForm>({
    defaultValues: {
      name: skill?.name ?? '', category: skill?.category ?? '', proficiency_level: skill?.proficiency_level ?? 'beginner',
      target_level: skill?.target_level ?? '', notes: skill?.notes ?? '', resources: resourcesFor(skill).join('\n'),
    },
  });
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    panel?.querySelector<HTMLElement>('input, select')?.focus();
    return () => panel?.close();
  }, []);

  return <dialog ref={dialog} className="detail-panel detail-panel-centered career-skill-dialog" aria-labelledby="career-skill-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <header className="detail-panel-heading">
      <h2 id="career-skill-editor-title">{quick ? `Update proficiency: ${skill?.name}` : skill ? 'Edit Skill' : 'Add Skill'}</h2>
    </header>
    <form className="detail-panel-content" onSubmit={handleSubmit(data => {
      if (quick) {
        onSubmit(dirtyFields.proficiency_level ? { proficiency_level: data.proficiency_level } : {});
        return;
      }
      const fields: SkillPatch = {
        ...data, name: data.name.trim(), category: data.category.trim(), notes: data.notes.trim(),
        target_level: data.target_level || (skill ? null : undefined),
        resources: data.resources.split(/\r?\n/).map(resource => resource.trim()).filter(Boolean),
      };
      onSubmit(skill ? Object.fromEntries(Object.entries(fields).filter(([field]) => dirtyFields[field as keyof SkillForm])) : fields);
    })}>
      {quick && <p>Update your current level without changing your target, notes, or resources.</p>}
      <fieldset className="career-skill-fields" disabled={busy}>
        {!quick && <div className="career-skill-controls">
          <label>Skill name * <input required maxLength={255} aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'career-skill-name-error' : undefined}
            {...register('name', { validate: value => Boolean(value.trim()) || 'Enter a skill name.' })} /></label>
          <label>Category <input maxLength={100} {...register('category')} /></label>
          {errors.name && <p role="alert" id="career-skill-name-error">{errors.name.message}</p>}
        </div>}
        <div className="career-skill-controls">
          <label><span id="career-skill-current-label">Current proficiency</span>
            <select aria-labelledby="career-skill-current-label" {...register('proficiency_level')}>
            {levels.map(level => <option key={level} value={level}>{levelNames[level]}</option>)}
          </select></label>
          {!quick && <label><span id="career-skill-target-label">Target level</span>
            <select aria-labelledby="career-skill-target-label" {...register('target_level')}>
            <option value="">No target</option>
            {levels.map(level => <option key={level} value={level}>{levelNames[level]}</option>)}
          </select></label>}
        </div>
        {!quick && <>
          <label>Notes <textarea rows={3} {...register('notes')} /></label>
          <label>Resources <textarea rows={2} placeholder="One course, book, or link per line" {...register('resources')} /></label>
        </>}
      </fieldset>
      {error && <ErrorMessage message="Could not save your skill. Your changes are still here." />}
      <div className="career-skill-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : quick ? 'Save proficiency' : 'Save skill'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export default function CareerSkills({ linkedId }: { linkedId: string | null }) {
  const [filter, setFilter] = useState<Target>('all');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-career-skill-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [confirm, setConfirm] = useState<Skill | null>(null);
  const [message, setMessage] = useState('');
  const [focusAfter, setFocusAfter] = useState<string | null>(null);
  const focusedLink = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const cache = useQueryClient();
  const skills = useQuery(careerSkillsQuery);
  const key = careerSkillsQuery.queryKey;
  const categories = [...new Set((skills.data ?? []).map(categoryKey))].sort((a, b) => categoryName(a).localeCompare(categoryName(b)));
  const selectedCategory = categories.includes(category) ? category : '';
  const query = search.trim().toLocaleLowerCase();
  const matches = (skills.data ?? []).filter(skill => match(skill, query, selectedCategory));
  const filtered = matches.filter(skill => filter === 'all' || targetStatus(skill) === filter)
    .sort((a, b) => roadmapOrder(a) - roadmapOrder(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const save = useMutation({
    mutationFn: async ({ skill, data }: { skill?: Skill; data: SkillPatch }) => skill
      ? (await api.put<Skill>(`/skills/${skill.id}`, data)).data
      : (await api.post<Skill>('/skills', data)).data,
    onSuccess: saved => {
      cache.setQueryData<Skill[]>(key, previous => previous?.some(item => item.id === saved.id)
        ? previous.map(item => item.id === saved.id ? saved : item) : [saved, ...(previous ?? [])]);
      void cache.invalidateQueries({ queryKey: skillsKey });
      if (editor?.mode === 'create') {
        setSearch('');
        setCategory('');
        setFilter('all');
      }
      setMessage(editor?.mode === 'update' ? 'Proficiency updated.' : 'Skill saved.');
      setEditor(null);
      setFocusAfter(actionId(saved.id));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/skills/${id}`),
    onSuccess: (_, id) => {
      cache.setQueryData<Skill[]>(key, previous => previous?.filter(skill => skill.id !== id));
      void cache.invalidateQueries({ queryKey: skillsKey });
      setMessage('Skill deleted.');
      setFocusAfter(actionId(id));
    },
    onError: (_, id) => setFocusAfter(actionId(id)),
  });
  const busy = save.isPending || remove.isPending;
  const resetFeedback = () => { setMessage(''); save.reset(); remove.reset(); };
  const openNew = () => { resetFeedback(); setEditor({ mode: 'create' }); };
  const closeEditor = () => {
    setFocusAfter(editor && editor.mode !== 'create' ? actionId(editor.skill.id) : 'career-add-skill');
    setEditor(null);
    save.reset();
  };

  useEffect(() => {
    if (editor || confirm || !focusAfter) return;
    const target = focusAfter === 'career-add-skill' ? addButton.current : document.getElementById(focusAfter);
    (target ?? heading.current)?.focus();
    setFocusAfter(null);
  }, [editor, confirm, focusAfter]);
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || linkedId === focusedLink.current || editor || confirm) return;
    const linked = skills.data?.find(skill => skill.id === linkedId);
    if (!linked) return;
    if (filter !== 'all' && filter !== targetStatus(linked)) { setFilter('all'); return; }
    if (!match(linked, query, selectedCategory)) { setSearch(''); setCategory(''); return; }
    document.getElementById(titleId(linkedId))?.focus();
    focusedLink.current = linkedId;
  }, [linkedId, skills.data, editor, confirm, filter, query, selectedCategory]);

  return <section className="career-skills-panel" aria-labelledby="career-skills-title">
    <div className="career-skill-bar"><h2 id="career-skills-title" tabIndex={-1} ref={heading}>Your skills</h2>
      {!!skills.data?.length && <div className="career-skill-options career-skill-layout" role="group" aria-label="Skill layout">
        {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
          onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
      </div>}
      {!skills.isPending && skills.data?.length !== 0 &&
        <button ref={addButton} type="button" className="btn-primary" disabled={busy} onClick={openNew}>Add Skill</button>}
    </div>
    {!!skills.data?.length && <>
      <div className="career-skill-controls">
        <label>Search skills <input ref={searchInput} type="search" value={search} placeholder="Skill name, notes, or resource"
          onChange={event => setSearch(event.target.value)} /></label>
        <label><span id="career-skill-category-label">Category</span>
          <select aria-labelledby="career-skill-category-label" value={selectedCategory} onChange={event => setCategory(event.target.value)}>
          <option value="">All categories</option>
          {categories.map(value => <option key={value} value={value}>{categoryName(value)}</option>)}
        </select></label>
      </div>
      <div className="career-skill-options career-skill-filters" role="group" aria-label="Target status">
        {(Object.keys(targets) as Target[]).map(status => <button key={status} type="button" className="btn-secondary"
          aria-pressed={status === filter} onClick={() => setFilter(status)}>{targets[status]} ({status === 'all' ? matches.length :
            matches.filter(skill => targetStatus(skill) === status).length})</button>)}
      </div>
      <p className="career-skill-muted" role="status">Showing {filtered.length} of {skills.data.length} {skills.data.length === 1 ? 'skill' : 'skills'}</p>
    </>}
    {skills.isPending && <LoadingSpinner message="Loading skills..." />}
    {skills.isError && <ErrorMessage message={skills.data ? 'Could not refresh skills. Showing previously loaded skills.' : 'Could not load skills.'}
      onRetry={() => void skills.refetch()} retrying={skills.isFetching} />}
    {remove.isError && <ErrorMessage message="Could not delete the skill." />}
    {linkedId && skills.isSuccess && !skills.data.some(skill => skill.id === linkedId) &&
      <p role="status">The skill isn’t available in this list.</p>}
    {skills.data?.length === 0 && !editor && <EmptyState compact title="No skills yet"
      message="Add a skill you want to develop or track." actionLabel="Add Skill" onAction={openNew} actionRef={addButton} />}
    {!!skills.data?.length && (filtered.length ? <ul role="list" className={`career-skills-list${layout === 'grid' ? ' career-skills-grid' : ''}`}>
      {filtered.map(skill => {
        const status = targetStatus(skill);
        const difference = gap(skill);
        const resources = resourcesFor(skill);
        return <li key={skill.id} className="skill-card">
          <div className="skill-header">
            <div><h3 id={titleId(skill.id)} tabIndex={-1}>{skill.name}</h3>
              <p className="career-skill-muted">{categoryName(categoryKey(skill))}</p></div>
            <CardActions name={skill.name} triggerId={actionId(skill.id)}>{close => <>
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => { close(); resetFeedback(); setEditor({ mode: 'update', skill }); }}>Update proficiency</button>
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => { close(); resetFeedback(); setEditor({ mode: 'edit', skill }); }}>Edit skill</button>
              <button type="button" className="btn-danger" disabled={busy}
                onClick={() => { close(); resetFeedback(); setConfirm(skill); }}>Delete skill</button>
            </>}</CardActions>
          </div>
          <div className="career-skill-options">
            <span className="career-skill-badge">Current: {levelNames[skill.proficiency_level]}</span>
            {skill.target_level && <span className="career-skill-badge">Target: {levelNames[skill.target_level]}</span>}
            <span className="career-skill-badge" data-tone={status}>{status === 'gap'
              ? `${difference} ${difference === 1 ? 'level' : 'levels'} to target` : targets[status]}</span>
          </div>
          <ol className="career-skill-ladder" aria-hidden="true">
            {levels.map(level => <li key={level} data-current={level === skill.proficiency_level || undefined}
              data-target={level !== skill.proficiency_level && level === skill.target_level || undefined}>{levelNames[level]}</li>)}
          </ol>
          {(skill.notes || resources.length > 0) && <details>
            <summary>{resources.length ? `Notes and resources (${resources.length})` : 'Notes'}</summary>
            {skill.notes && <p className="career-skill-notes">{skill.notes}</p>}
            {resources.length > 0 && <ul className="career-skill-resources">{resources.map((resource, index) => {
              const href = resourceLink(resource);
              return <li key={`${resource}-${index}`}>{href
                ? <a href={href} target="_blank" rel="noopener noreferrer">{resource}</a> : resource}</li>;
            })}</ul>}
          </details>}
        </li>;
      })}
    </ul> : <div className="career-skills-empty">
      <p>No skills match these filters.</p>
      <button type="button" className="btn-secondary" onClick={() => {
        setFilter('all'); setCategory(''); setSearch(''); searchInput.current?.focus();
      }}>Clear filters</button>
    </div>)}
    <div role="status">{message}</div>
    {editor && <SkillEditor editor={editor} busy={save.isPending} error={save.isError} onCancel={closeEditor} onSubmit={data => {
      if (busy) return;
      if (!Object.keys(data).length) closeEditor();
      else save.mutate({ skill: editor.mode === 'create' ? undefined : editor.skill, data });
    }} />}
    {confirm && <ConfirmationDialog title={`Delete “${confirm.name}”?`} consequence="This skill and its notes and resources will be permanently removed."
      confirmLabel="Delete skill" onCancel={() => { setFocusAfter(actionId(confirm.id)); setConfirm(null); }}
      onConfirm={() => { remove.mutate(confirm.id); setConfirm(null); }} />}
  </section>;
}
