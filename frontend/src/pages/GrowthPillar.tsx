import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useAuthStore } from '../context/AuthContext';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import DetailPanel from '../components/DetailPanel';
import ConfirmationDialog from '../components/ConfirmationDialog';
import RecordDialog from '../components/RecordDialog';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import Identity from './Identity';
import './GrowthPillar.css';

type Pillar = 'christian_life' | 'personal_growth';
type Baseline = { previous: string | null; previousEdit: string | null };
interface GrowthContent {
  content: Record<string, string>;
  latest_section?: string | null;
  field_edit_times?: Record<string, string>;
  updated_at: string | null;
}

const ruleOfLife = [
  { key: 'upward', title: 'Upward', prompt: 'Prayer, worship, and your relationship with God.',
    example: 'After breakfast on weekdays, I will read one Psalm and spend five minutes praying before opening my messages.' },
  { key: 'inward', title: 'Inward', prompt: 'Rest, examination, and inner formation.',
    example: 'On Sunday evening, I will put my phone away and ask where I felt hurried, what I am grateful for, and what I need to let go.' },
  { key: 'withward', title: 'Withward', prompt: 'Community, fellowship, and shared spiritual rhythms.',
    example: 'I will meet with my small group twice this month. After each meeting, I will check in with someone who asked for prayer.' },
  { key: 'outward', title: 'Outward', prompt: 'Service, generosity, and love of neighbor.',
    example: 'On the first Saturday of the month, I will volunteer at the food pantry and ask what supplies are most useful before donating.' },
];
const faithNotes = [
  { key: 'scripture_anchors', title: 'Scripture Anchors', prompt: 'Scripture references and reflections for this season.',
    example: 'James 1:19 reminds me to listen before replying. This week, I will ask one clarifying question before offering advice in a difficult conversation.' },
  { key: 'intercession_legacy', title: 'Intercession & Legacy Log', prompt: 'People you are praying for and the legacy you hope to leave.',
    example: 'Prayer: A friend is caring for a parent. I will pray for rest and practical support, then check in on Friday. Legacy: I want to be someone who follows through when I offer help.' },
  { key: 'work_altar', title: 'Work-Altar Note (Avodah)', prompt: 'Reflect on work as service and worship.',
    example: 'I noticed a teammate struggling with our handoff, so I wrote a checklist and walked through it with them. Next week I will ask what still feels unclear.' },
];
const growthNotes = [
  { section: 'learning', group: 'Learning', key: 'learning_themes', title: 'Learning Themes',
    prompt: 'What theme has your attention, and what is one way you can apply what you learn?',
    example: 'I’m learning how to ask clearer questions. This week I’ll write down what I need to know before each planning conversation.' },
  { section: 'books', group: 'Books', key: 'book_archive', title: 'Book Archive',
    prompt: 'Record a book, its author, and an idea you want to keep. No reading targets required.',
    example: 'A sample book: The Quiet Morning, by Avery Morgan. My takeaway: choose tomorrow’s first task before ending the day.' },
  { section: 'reflections', group: 'Reflections', key: 'relational_reflections', title: 'Relational Pattern Reflections',
    prompt: 'What pattern did you notice in a conversation, and how would you like to respond next time?',
    example: 'I agreed to help before checking my time. Next time I’ll ask when the help is needed before I commit.' },
  { section: 'reflections', group: 'Reflections', key: 'character_notes', title: 'Character Formation Notes',
    prompt: 'What quality are you practicing, and where did you notice progress or room to grow?',
    example: 'I’m practicing patience. When our plans changed, I asked what would make the new plan easier instead of rushing to fix it.' },
];

const faithGroups = [
  { id: 'rule', title: 'Rule of Life', sections: ruleOfLife },
  { id: 'notes', title: 'Faith Notes', sections: faithNotes },
];
const faithEntries = faithGroups.flatMap(group => group.sections.map(item => ({ ...item, group: group.title })));
const growthSections = [
  { id: 'identity', label: 'Identity' },
  { id: 'learning', label: 'Learning' },
  { id: 'books', label: 'Books' },
  { id: 'reflections', label: 'Reflections' },
] as const;
const faithCollections = [
  { id: 'all', label: 'All sections' }, { id: 'rule', label: 'Rule of Life' }, { id: 'notes', label: 'Faith Notes' },
] as const;
const reflectionHints: Record<string, string> = {
  upward: 'Prayer and worship', inward: 'Rest and formation', withward: 'Community and fellowship',
  outward: 'Service and generosity', scripture_anchors: 'Scripture and reflection',
  intercession_legacy: 'Prayer and legacy', work_altar: 'Work as service',
  learning_themes: 'What you’re exploring now', book_archive: 'Books, ideas, and takeaways',
  relational_reflections: 'Communication, relationships, and boundaries', character_notes: 'Character, lessons, and growth',
};
type ReflectionSection = typeof faithEntries[number];

const GrowthPillar = ({ pillar }: { pillar: Pillar }) => {
  const userId = useAuthStore(state => state.user?.id);
  const [params, setParams] = useSearchParams();
  const section = pillar === 'personal_growth' ? growthSections.find(item => item.id === params.get('section'))?.id : undefined;
  return <GrowthSection key={`${userId}:${pillar}:${section ?? ''}`} userId={userId} pillar={pillar} section={section}
    selectSection={value => {
      const next = new URLSearchParams(params);
      if (value) next.set('section', value);
      else next.delete('section');
      setParams(next);
    }} />;
};

function GrowthSection({ userId, pillar, section, selectSection }: {
  userId?: string; pillar: Pillar; section?: typeof growthSections[number]['id']; selectSection: (value: string) => void;
}) {
  const christian = pillar === 'christian_life';
  const identityOnly = section === 'identity';
  const title = christian ? 'Christian Life' : 'Personal Growth';
  const client = useQueryClient();
  const queryKey = ['growth-content', pillar, 'editor', userId];
  const [editor, setEditor] = useState<({ key: string; value: string } & Baseline) | null>(null);
  const [collection, setCollection] = useState<typeof faithCollections[number]['id']>('all');
  const layoutKey = userId ? `lifeos-${christian ? 'christian-life' : 'personal-growth'}-layout:${userId}` : null;
  const defaultLayout = christian ? 'list' : 'grid';
  const [layout, setLayout] = useState(() => {
    const saved = readLocalWorkspace<string>(layoutKey, defaultLayout);
    return saved === 'grid' || saved === 'list' ? saved : defaultLayout;
  });
  const [readingKey, setReadingKey] = useState<string | null>(null);
  const readerOrigin = useRef<HTMLElement | null>(null);
  const draftField = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState('');
  const editingKey = editor?.key;
  useLayoutEffect(() => { if (editingKey) draftField.current?.focus(); }, [editingKey]);
  const { data, isLoading, isFetching, error, refetch } = useQuery<GrowthContent>({
    queryKey,
    enabled: !identityOnly,
    queryFn: () => api.get(`/stewardship/growth/${pillar}`).then(response => response.data),
  });
  const save = useMutation({
    mutationFn: async ({ key, value, ...baseline }: { key: string; value: string | null } & Baseline) =>
      (await api.patch<GrowthContent>(`/stewardship/growth/${pillar}/${key}`, { value, ...baseline })).data,
    onSuccess: (saved, { key, value }) => {
      client.setQueryData(queryKey, saved);
      void client.invalidateQueries({ queryKey: ['growth-content', pillar, 'dashboard'] });
      setEditor(null);
      setReadingKey(value === null ? null : key);
      setNotice(value === null ? 'Reflection deleted.' : 'Reflection saved.');
      if (value === null) restoreFocus(key, false);
      else if (readingKey === key) requestAnimationFrame(() => document.getElementById('edit-growth-reflection')?.focus());
    },
  });

  const savedContent = data?.content ?? {};
  const baselineFor = (key: string): Baseline => ({
    previous: savedContent[key] ?? null, previousEdit: data?.field_edit_times?.[key] ?? null,
  });
  const conflict = isAxiosError(save.error) && save.error.response?.status === 409;
  const [reviewedVersion, setReviewedVersion] = useState<Baseline | null>(null);
  const [pendingDelete, setPendingDelete] = useState<({ key: string } & Baseline) | null>(null);
  const isWritten = (key: string) => !!savedContent[key]?.trim();
  const entries = christian ? faithEntries : growthNotes.filter(item => !section || item.section === section);
  const writtenKeys = entries.map(item => item.key).filter(isWritten);
  const editTime = (key: string) => data?.field_edit_times?.[key] ?? '';
  const [newest, nextNewest] = [...writtenKeys].sort((a, b) => editTime(b).localeCompare(editTime(a)));
  const latest = writtenKeys.length === 1 || (newest && nextNewest && editTime(newest) > editTime(nextNewest))
    ? newest : writtenKeys.find(key => key === data?.latest_section);
  const hasChanges = editor && editor.value !== (editor.previous ?? '');
  const warning = hasChanges ? 'Discard unsaved reflections?' : null;
  const discard = () => { setEditor(null); save.reset(); };
  const restoreFocus = (key: string, useOrigin = true) => requestAnimationFrame(() => {
    const origin = useOrigin && readerOrigin.current?.isConnected ? readerOrigin.current : null;
    (origin ?? document.getElementById(`reflection-${key}`) ??
      document.getElementById(christian ? `faith-collection-${collection}` : 'growth-section'))?.focus();
  });
  const closeEditor = (key: string) => {
    discard();
    if (readingKey) requestAnimationFrame(() => document.getElementById('edit-growth-reflection')?.focus());
    else restoreFocus(key);
  };
  const cancelEditor = (key: string) => {
    if (!save.isPending) confirmDraftDiscard(warning, () => closeEditor(key));
  };
  const confirmDraftDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(save.isPending ? 'Wait for the reflection to finish saving.' : warning, discard,
    undefined, undefined, undefined, save.isPending);
  const editReflection = (key: string) => confirmDraftDiscard(warning, () => {
    save.reset();
    setNotice('');
    setReviewedVersion(null);
    setEditor({ key, value: savedContent[key] ?? '', ...baselineFor(key) });
  });
  if (isLoading) return <LoadingSpinner message={`Loading ${title}...`} />;
  if (error && !hasChanges && !identityOnly) return <ErrorMessage message={`Failed to load ${title}`} onRetry={() => { void refetch(); }} />;
  const renderError = ({ key }: ReflectionSection) => {
    if (!save.isError || save.variables.key !== key) return null;
    const deleting = save.variables.value === null;
    return <ErrorMessage message={conflict
      ? 'This reflection changed in another tab. Review the latest saved version before trying again.'
      : deleting ? 'Could not delete this reflection. Try again.' : 'Not saved. Your draft is still here. Try again.'}
      onRetry={conflict && deleting ? () => void refetch().then(result => { if (result.isSuccess) save.reset(); }) : undefined} />;
  };
  const renderEditor = ({ key, title, prompt, example }: ReflectionSection) => {
    if (!editor || editor.key !== key) return null;
    const content = <>
      <DetailPanel title={`Example: ${title}`} trigger="See an example">{() => <>
        <strong>Fictional example</strong>
        <p>{example}</p>
      </>}</DetailPanel>
      <p id={`prompt-${key}`} hidden>{prompt}</p>
      <textarea ref={draftField} aria-label={title} aria-describedby={`prompt-${key}`}
        rows={5} maxLength={5000} required disabled={save.isPending} value={editor.value}
        onChange={event => { if (!conflict) save.reset(); setEditor({ ...editor, value: event.target.value }); }} />
      <div role="status">{save.isPending ? 'Saving…' : hasChanges ? 'Unsaved changes' : isWritten(key) ? 'Saved' : 'Not saved yet'}</div>
      {editor.value.length >= 4750 && <small>{editor.value.length.toLocaleString()} / 5,000 characters</small>}
      {hasChanges && !editor.value.trim() && <p>Enter a reflection to save.</p>}
      <div className="growth-actions">
        <button type="submit" className="btn-primary" disabled={!hasChanges || !editor.value.trim() || save.isPending || conflict}>Save reflection</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => cancelEditor(key)}>Cancel</button>
      </div>
      {conflict && <div>
        <button type="button" className="btn-secondary" disabled={isFetching} onClick={async () => {
          const result = await refetch();
          if (result.isSuccess) setReviewedVersion({
            previous: result.data.content[key] ?? null, previousEdit: result.data.field_edit_times?.[key] ?? null,
          });
        }}>Review latest saved version</button>
        {reviewedVersion && <>
          <p><strong>Latest saved version:</strong> {reviewedVersion.previous ?? 'No saved reflection.'}</p>
          <button type="button" className="btn-secondary" disabled={isFetching} onClick={() => {
            setEditor({ ...editor, ...reviewedVersion });
            setReviewedVersion(null);
            save.reset();
          }}>Keep editing my draft</button>
          <button type="button" className="btn-secondary" disabled={isFetching} onClick={() =>
            confirmDraftDiscard('Use the saved reflection and discard your draft?', async () => {
              const result = await refetch();
              if (!result.isSuccess) return;
              const latest = { previous: result.data.content[key] ?? null,
                previousEdit: result.data.field_edit_times?.[key] ?? null };
              if (latest.previous !== reviewedVersion.previous || latest.previousEdit !== reviewedVersion.previousEdit) {
                setReviewedVersion(latest);
                return;
              }
              closeEditor(key);
            })}>Use latest saved version</button>
        </>}
      </div>}
    </>;
    return <form onSubmit={event => {
      event.preventDefault();
      if (hasChanges && editor.value.trim() && !save.isPending && !conflict) save.mutate(editor);
    }}>{content}</form>;
  };
  const latestEntry = entries.find(item => item.key === latest);
  const reading = entries.find(item => item.key === readingKey);
  const writing = entries.find(item => item.key === editingKey);
  const closeReader = (key: string) => {
    if (save.isPending) return;
    setReadingKey(null);
    save.reset();
    restoreFocus(key);
  };
  const layoutControl = <div className="growth-actions" role="group" aria-label="Reflection layout">
    {(['list', 'grid'] as const).map(value => <button key={value} type="button"
      className={layout === value ? 'btn-primary' : 'btn-secondary'} aria-pressed={layout === value}
      onClick={() => { setLayout(value); writeLocalWorkspace(layoutKey, value); }}>{value === 'list' ? 'List' : 'Grid'}</button>)}
  </div>;
  const renderCards = (items: (Omit<ReflectionSection, 'group'> & { group?: string })[]) =>
    <div className="growth-grid reflection-grid" data-layout={layout}>
      {items.map(({ key, title, prompt, group }) => {
        const text = savedContent[key]?.trim();
        return <article className="growth-card" key={key} aria-labelledby={`title-${key}`}>
          {group && <small className="reflection-category">{group}</small>}
          <div className="reflection-toolbar">
            {christian ? <h4 id={`title-${key}`}>{title}</h4> : <h3 id={`title-${key}`}>{title}</h3>}
            <DetailPanel title={`Prompt: ${title}`} trigger="ⓘ" triggerLabel={`Prompt for ${title}`} centered>{() => <p>{prompt}</p>}</DetailPanel>
          </div>
          <p className={text ? 'reflection-excerpt' : 'reflection-hint'}>{text ? `${text.slice(0, 180).trimEnd()}${text.length > 180 ? '…' : ''}` : reflectionHints[key]}</p>
          <div className="growth-actions"><button type="button" className="btn-secondary" id={`reflection-${key}`} aria-haspopup="dialog"
            aria-label={`${text ? 'Read' : 'Write'} reflection: ${title}`} disabled={save.isPending}
            onClick={event => {
              readerOrigin.current = event.currentTarget;
              if (text) { save.reset(); setReadingKey(key); }
              else editReflection(key);
            }}>{text ? 'Read reflection' : 'Write reflection'}</button></div>
        </article>;
      })}
    </div>;
  return <div className={`growth-pillar growth-pillar-${christian ? 'christian' : 'personal'}`}>
      <header className="growth-hero">
        <h1>{title}</h1><p>{christian ? 'Make space for your rhythms, prayers, and reflections.' :
          'Reflect on what you’re learning and who you’re becoming.'}</p>
      </header>
      {!christian && <div className="reflection-panel reflection-toolbar">
        <div className="reflection-picker"><label className="reflection-hint" htmlFor="growth-section">Growth section</label>
          <select id="growth-section" value={section ?? ''} disabled={save.isPending} onChange={event => selectSection(event.target.value)}>
            <option value="">All sections</option>{growthSections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </div>
        {!identityOnly && layoutControl}
      </div>}
      {christian && <section className="reflection-panel reflection-spotlight" aria-labelledby="faith-scripture">
        <h2 id="faith-scripture">Isaiah 43:19 (WEB)</h2>
        <blockquote>Behold, I will do a new thing. It springs out now. Don&apos;t you know it? I will even make a way in the wilderness, and rivers in the desert.</blockquote>
      </section>}
      {latestEntry && <section className="reflection-panel reflection-spotlight reflection-toolbar" aria-labelledby="growth-latest">
        <div><h2 id="growth-latest">Last reflection</h2><p>{latestEntry.group} · {latestEntry.title}</p></div>
        <button type="button" className="btn-primary" aria-haspopup="dialog" disabled={save.isPending} onClick={event => {
          readerOrigin.current = event.currentTarget;
          editReflection(latestEntry.key);
        }}>Resume reflection</button>
      </section>}
      {!christian && !section && <section className="reflection-panel reflection-toolbar" aria-labelledby="growth-identity">
        <div><h2 id="growth-identity">Core Identity</h2><p className="reflection-hint">Your statement, values, pillars, principles, strengths, and growth areas.</p></div>
        <button type="button" className="btn-secondary" onClick={() => {
          selectSection('identity');
          requestAnimationFrame(() => document.getElementById('growth-section')?.focus());
        }}>Open Core Identity</button>
      </section>}
      {identityOnly && <Identity embedded />}
      {!identityOnly && <section className="reflection-panel reflection-workspace" aria-labelledby="growth-workspace">
        <h2 id="growth-workspace">{christian ? 'Reflection workspace' : 'Growth workspace'}</h2>
        {christian && <div className="reflection-toolbar">
          <div className="growth-actions" role="group" aria-label="Reflection collection">
            {faithCollections.map(item => <button key={item.id} id={`faith-collection-${item.id}`} type="button"
              className={item.id === collection ? 'btn-primary' : 'btn-secondary'} aria-pressed={item.id === collection}
              onClick={() => setCollection(item.id)}>{item.label}</button>)}
          </div>
          {layoutControl}
        </div>}
        {notice && <p role="status">{notice}</p>}
        {christian ? faithGroups.filter(group => collection === 'all' || collection === group.id).map(group =>
          <section className="reflection-collection" key={group.id} aria-labelledby={`faith-${group.id}`}>
            <h3 id={`faith-${group.id}`}>{group.title}</h3>
            {renderCards(group.sections)}
          </section>) : renderCards(entries)}
      </section>}
      <nav className="growth-related reflection-panel" aria-labelledby="growth-related-title">
        <h2 id="growth-related-title">Keep reflecting</h2>
        <div>
          <Link to={`/dashboard/quarterly-audit?pillar=${pillar}`}><strong>{christian ? 'Quarterly Spiritual Audit' : 'Quarterly Growth Audit'}</strong></Link>
          <Link to={`/dashboard/evidence-of-grace?pillar=${pillar}`}><strong>{christian ? 'Grace Log' : 'Evidence of Grace'}</strong></Link>
        </div>
      </nav>
      {reading && <RecordDialog title={`${reading.title} reflection`} className="reflection-dialog"
        close={() => closeReader(reading.key)} focusTitle>
        <p className="reflection-body">{savedContent[reading.key]}</p>
        {!writing && renderError(reading)}
        <div className="growth-actions">
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => closeReader(reading.key)}>Close reflection</button>
          <button type="button" className="btn-secondary" id="edit-growth-reflection" disabled={save.isPending} onClick={() => editReflection(reading.key)}>Edit reflection</button>
          <button type="button" className="btn-danger" disabled={save.isPending} aria-haspopup="dialog"
            onClick={() => setPendingDelete({ key: reading.key, ...baselineFor(reading.key) })}>Delete reflection</button>
        </div>
      </RecordDialog>}
      {writing && <RecordDialog title={`${christian || !editor?.previous?.trim() ? 'Write' : 'Edit'}: ${writing.title}`} className="reflection-dialog"
        close={() => cancelEditor(writing.key)}>
        <p className="reflection-hint">{writing.group}</p>
        {renderError(writing)}
        {renderEditor(writing)}
      </RecordDialog>}
      {pendingDelete && reading && <ConfirmationDialog title={`Delete the saved ${reading.title} reflection?`}
        consequence="Other sections will not change." confirmLabel="Delete reflection" cancelLabel="Keep reflection"
        onCancel={() => setPendingDelete(null)} onConfirm={() => {
          setPendingDelete(null);
          setNotice('');
          save.mutate({ ...pendingDelete, value: null });
        }} />}
    </div>;
};

export default GrowthPillar;
