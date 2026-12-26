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
import CardActions from '../components/CardActions';
import ReadingPreview from '../components/ReadingPreview';
import ShortHelp from '../components/ShortHelp';
import WritingFocus from '../components/WritingFocus';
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
const growthNotes: { key: string; title: string; prompt: string; example?: string }[] = [
  { key: 'learning_themes', title: 'Learning Themes', prompt: 'What themes are shaping your learning in this season?' },
  { key: 'book_archive', title: 'Book Archive', prompt: 'Book titles, authors, insights, and reflections. No reading targets required.' },
  { key: 'relational_reflections', title: 'Relational Pattern Reflections', prompt: 'Notice patterns in relationships, communication, and boundaries.' },
  { key: 'character_notes', title: 'Character Formation Notes', prompt: 'Reflect on character, lessons learned, and who you are becoming.' },
];

const sectionGroups = {
  christian_life: [
    { title: 'Rule of Life', sections: ruleOfLife },
    { title: 'Faith Notes', sections: faithNotes },
  ],
  personal_growth: [
    { title: 'Growth reflections', sections: growthNotes },
  ],
};
const growthSections = [
  { id: 'identity', label: 'Identity' },
  { id: 'learning', label: 'Learning' },
  { id: 'books', label: 'Books' },
  { id: 'reflections', label: 'Reflections' },
] as const;
const faithCollections = [
  { id: 'all', label: 'All sections' }, { id: 'rule', label: 'Rule of Life' }, { id: 'notes', label: 'Faith Notes' },
] as const;
const faithHints: Record<string, string> = {
  upward: 'Prayer and worship', inward: 'Rest and formation', withward: 'Community and fellowship',
  outward: 'Service and generosity', scripture_anchors: 'Scripture and reflection',
  intercession_legacy: 'Prayer and legacy', work_altar: 'Work as service',
};
type ReflectionSection = typeof growthNotes[number];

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
  const title = christian ? 'Christian Life' : 'Personal Growth';
  const client = useQueryClient();
  const queryKey = ['growth-content', pillar, 'editor', userId];
  const groups = sectionGroups[pillar];
  const [editor, setEditor] = useState<({ key: string; value: string } & Baseline) | null>(null);
  const [collection, setCollection] = useState<typeof faithCollections[number]['id']>('all');
  const layoutKey = christian && userId ? `lifeos-christian-life-layout:${userId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [readingKey, setReadingKey] = useState<string | null>(null);
  const readerOrigin = useRef<HTMLElement | null>(null);
  const draftField = useRef<HTMLTextAreaElement>(null);
  const [faithNotice, setFaithNotice] = useState('');
  const faithEditorKey = christian ? editor?.key : undefined;
  useLayoutEffect(() => { if (faithEditorKey) draftField.current?.focus(); }, [faithEditorKey]);
  const { data, isLoading, isFetching, error, refetch } = useQuery<GrowthContent>({
    queryKey,
    queryFn: () => api.get(`/stewardship/growth/${pillar}`).then(response => response.data),
  });
  const save = useMutation({
    mutationFn: async ({ key, value, ...baseline }: { key: string; value: string | null } & Baseline) =>
      (await api.patch<GrowthContent>(`/stewardship/growth/${pillar}/${key}`, { value, ...baseline })).data,
    onSuccess: (saved, { key, value }) => {
      client.setQueryData(queryKey, saved);
      void client.invalidateQueries({ queryKey: ['growth-content', pillar, 'dashboard'] });
      setEditor(null);
      if (christian) {
        setReadingKey(value === null ? null : key);
        setFaithNotice(value === null ? 'Reflection deleted.' : 'Reflection saved.');
        if (value === null) restoreFaithFocus(key, false);
        else if (readingKey === key) requestAnimationFrame(() => document.getElementById('edit-faith-reflection')?.focus());
      } else requestAnimationFrame(() => document.getElementById(`reflection-${key}`)?.focus());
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
  const visibleGroups = groups.map(group => ({
    ...group, sections: group.sections.filter(item => christian || !section ||
      (section === 'learning' ? item.key === 'learning_themes' : section === 'books' ? item.key === 'book_archive'
        : section === 'reflections' && !['learning_themes', 'book_archive'].includes(item.key))),
  })).filter(group => group.sections.length);
  const writtenKeys = visibleGroups.flatMap(group => group.sections.map(item => item.key)).filter(isWritten);
  const editTime = (key: string) => data?.field_edit_times?.[key] ?? '';
  const [newest, nextNewest] = [...writtenKeys].sort((a, b) => editTime(b).localeCompare(editTime(a)));
  const latest = writtenKeys.length === 1 || (newest && nextNewest && editTime(newest) > editTime(nextNewest))
    ? newest : writtenKeys.find(key => key === data?.latest_section);
  const byResult = (key: string) => isWritten(key) ? key === latest ? 0 : 1 : 2;
  const orderedGroups = visibleGroups.map(group => ({
    ...group, sections: group.sections.sort((a, b) => byResult(a.key) - byResult(b.key)),
  })).sort((a, b) => byResult(a.sections[0].key) - byResult(b.sections[0].key));
  const hasChanges = editor && editor.value !== (editor.previous ?? '');
  const warning = hasChanges ? 'Discard unsaved reflections?' : null;
  const discard = () => { setEditor(null); save.reset(); };
  const restoreFaithFocus = (key: string, useOrigin = true) => requestAnimationFrame(() => {
    const origin = useOrigin && readerOrigin.current?.isConnected ? readerOrigin.current : null;
    (origin ?? document.getElementById(`reflection-${key}`) ?? document.getElementById(`faith-collection-${collection}`))?.focus();
  });
  const closeEditor = (key: string) => {
    discard();
    if (!christian) requestAnimationFrame(() => document.getElementById(`reflection-${key}`)?.focus());
    else if (readingKey) requestAnimationFrame(() => document.getElementById('edit-faith-reflection')?.focus());
    else restoreFaithFocus(key);
  };
  const cancelEditor = (key: string) => {
    if (!save.isPending) confirmDraftDiscard(warning, () => closeEditor(key));
  };
  const confirmDraftDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(save.isPending ? 'Wait for the reflection to finish saving.' : warning, discard,
    undefined, undefined, undefined, save.isPending);
  const editReflection = (key: string) => confirmDraftDiscard(warning, () => {
    save.reset();
    if (christian) setFaithNotice('');
    setReviewedVersion(null);
    setEditor({ key, value: savedContent[key] ?? '', ...baselineFor(key) });
  });
  if (isLoading) return <LoadingSpinner message={`Loading ${title}...`} />;
  if (error && !hasChanges) return <ErrorMessage message={`Failed to load ${title}`} onRetry={() => { void refetch(); }} />;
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
      {!christian && <p>Destination: Personal Growth · {title} · Reflection required.</p>}
      <DetailPanel title={example ? `Example: ${title}` : 'Example reflection'} trigger="See an example">{() => <>
        <strong>Fictional example</strong>
        <p>{example ?? 'Next time I will check my calendar before taking on another task.'}</p>
      </>}</DetailPanel>
      <p id={`prompt-${key}`} hidden>{prompt}</p>
      <textarea ref={christian ? draftField : undefined} autoFocus={!christian} aria-label={title} aria-describedby={`prompt-${key}`}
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
    }}>{christian ? content : <WritingFocus>{content}</WritingFocus>}</form>;
  };
  if (christian) {
    const entries = groups.flatMap(group => group.sections.map(item => ({ ...item, group: group.title })));
    const latestEntry = entries.find(item => item.key === latest);
    const reading = entries.find(item => item.key === readingKey);
    const writing = entries.find(item => item.key === editor?.key);
    const closeReader = (key: string) => {
      if (save.isPending) return;
      setReadingKey(null);
      save.reset();
      restoreFaithFocus(key);
    };
    return <div className="growth-pillar growth-pillar-christian">
      <header className="growth-hero">
        <h1>Christian Life</h1><p>Make space for your rhythms, prayers, and reflections.</p>
      </header>
      <section className="faith-panel faith-spotlight" aria-labelledby="faith-scripture">
        <h2 id="faith-scripture">Isaiah 43:19 (WEB)</h2>
        <blockquote>Behold, I will do a new thing. It springs out now. Don&apos;t you know it? I will even make a way in the wilderness, and rivers in the desert.</blockquote>
      </section>
      {latestEntry && <section className="faith-panel faith-spotlight faith-toolbar" aria-labelledby="faith-latest">
        <div><h2 id="faith-latest">Last reflection</h2><p>{latestEntry.group} · {latestEntry.title}</p></div>
        <button type="button" className="btn-primary" aria-haspopup="dialog" disabled={save.isPending} onClick={event => {
          readerOrigin.current = event.currentTarget;
          editReflection(latestEntry.key);
        }}>Resume reflection</button>
      </section>}
      <section className="faith-panel faith-workspace" aria-labelledby="faith-workspace">
        <h2 id="faith-workspace">Reflection workspace</h2>
        <div className="faith-toolbar">
          <div className="growth-actions" role="group" aria-label="Reflection collection">
            {faithCollections.map(item => <button key={item.id} id={`faith-collection-${item.id}`} type="button"
              className={item.id === collection ? 'btn-primary' : 'btn-secondary'} aria-pressed={item.id === collection}
              onClick={() => setCollection(item.id)}>{item.label}</button>)}
          </div>
          <div className="growth-actions" role="group" aria-label="Reflection layout">
            {(['list', 'grid'] as const).map(value => <button key={value} type="button"
              className={layout === value ? 'btn-primary' : 'btn-secondary'} aria-pressed={layout === value}
              onClick={() => { setLayout(value); writeLocalWorkspace(layoutKey, value); }}>{value === 'list' ? 'List' : 'Grid'}</button>)}
          </div>
        </div>
        {faithNotice && <p role="status">{faithNotice}</p>}
        {groups.map((group, index) => {
          const groupId = index === 0 ? 'rule' : 'notes';
          if (collection !== 'all' && collection !== groupId) return null;
          return <section className="faith-collection" key={groupId} aria-labelledby={`faith-${groupId}`}>
            <h3 id={`faith-${groupId}`}>{group.title}</h3>
            <div className="growth-grid faith-grid" data-layout={layout}>
              {group.sections.map(({ key, title, prompt }) => {
                const text = savedContent[key]?.trim();
                return <article className="growth-card" key={key} aria-labelledby={`title-${key}`}>
                  <div className="faith-toolbar">
                    <h4 id={`title-${key}`}>{title}</h4>
                    <DetailPanel title={`Prompt: ${title}`} trigger="ⓘ" triggerLabel={`Prompt for ${title}`} centered>{() => <p>{prompt}</p>}</DetailPanel>
                  </div>
                  <p className={text ? 'faith-excerpt' : 'faith-hint'}>{text ? `${text.slice(0, 180).trimEnd()}${text.length > 180 ? '…' : ''}` : faithHints[key]}</p>
                  <div className="growth-actions"><button type="button" className="btn-secondary" id={`reflection-${key}`} aria-haspopup="dialog"
                    aria-label={`${text ? 'Read' : 'Write'} reflection: ${title}`} disabled={save.isPending}
                    onClick={event => {
                      readerOrigin.current = event.currentTarget;
                      if (text) { save.reset(); setReadingKey(key); }
                      else editReflection(key);
                    }}>{text ? 'Read reflection' : 'Write reflection'}</button></div>
                </article>;
              })}
            </div>
          </section>;
        })}
      </section>
      <nav className="growth-related faith-panel" aria-labelledby="growth-related-title">
        <h2 id="growth-related-title">Keep reflecting</h2>
        <div>
          <Link to="/dashboard/quarterly-audit?pillar=christian_life"><strong>Quarterly Spiritual Audit</strong></Link>
          <Link to="/dashboard/evidence-of-grace?pillar=christian_life"><strong>Grace Log</strong></Link>
        </div>
      </nav>
      {reading && <RecordDialog title={`${reading.title} reflection`} className="faith-dialog"
        close={() => closeReader(reading.key)} focusTitle>
        <p className="faith-reflection">{savedContent[reading.key]}</p>
        {renderError(reading)}
        <div className="growth-actions">
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => closeReader(reading.key)}>Close reflection</button>
          <button type="button" className="btn-secondary" id="edit-faith-reflection" disabled={save.isPending} onClick={() => editReflection(reading.key)}>Edit reflection</button>
          <button type="button" className="btn-danger" disabled={save.isPending} aria-haspopup="dialog"
            onClick={() => setPendingDelete({ key: reading.key, ...baselineFor(reading.key) })}>Delete reflection</button>
        </div>
      </RecordDialog>}
      {writing && <RecordDialog title={`Write: ${writing.title}`} className="faith-dialog"
        close={() => cancelEditor(writing.key)}>
        <p className="faith-hint">{writing.group}</p>
        {renderError(writing)}
        {renderEditor(writing)}
      </RecordDialog>}
      {pendingDelete && reading && <ConfirmationDialog title={`Delete the saved ${reading.title} reflection?`}
        consequence="Other sections will not change." confirmLabel="Delete reflection" cancelLabel="Keep reflection"
        onCancel={() => setPendingDelete(null)} onConfirm={() => {
          setPendingDelete(null);
          setFaithNotice('');
          save.mutate({ ...pendingDelete, value: null });
        }} />}
    </div>;
  }
  return (
    <div className="growth-pillar growth-pillar-personal">
      <header className="growth-hero">
        <h1>{title}</h1>
      </header>
      <nav className="growth-section-picker" aria-label="Personal Growth sections">
        <label>Growth section <select value={section ?? ''} disabled={save.isPending} onChange={event => selectSection(event.target.value)}>
          <option value="">All sections</option>{growthSections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
      </nav>
      {section === 'identity' && <Identity embedded />}
      {orderedGroups.map(group => <section className="growth-group" key={group.title}>
        <h2>{group.title}</h2>
        <div className="growth-grid">{group.sections.map(item => {
          const { key, title, prompt } = item;
          const text = savedContent[key] ?? '';
          const written = isWritten(key);
          const featured = written && key === latest;
          const editing = editor?.key === key;
          const deleting = save.variables?.key === key && save.variables.value === null;
          return <article key={key} className={`growth-card${featured ? ' growth-card-featured' : ''}`} aria-labelledby={`title-${key}`}>
            {featured && <small>Latest saved reflection</small>}
            <div className="section-help">
              <h3 id={`title-${key}`}>{title}</h3>
              <ShortHelp term={title}>{prompt}</ShortHelp>
            </div>
            {editing ? renderEditor(item) : <>
              {written && <ReadingPreview text={text} title={`${title} reflection`} action="Read full reflection" />}
              <div className="growth-actions">
                {featured && <button type="button" className="btn-secondary" disabled={save.isPending}
                  onClick={() => editReflection(key)}>Resume {title}</button>}
                {written ? <CardActions name={title} triggerId={`reflection-${key}`}>{close => <>
                  <button type="button" className="btn-secondary" aria-label={`Edit ${title}`}
                    disabled={save.isPending} onClick={() => { close(); editReflection(key); }}>Edit</button>
                  <button type="button" className="btn-secondary" aria-label={`Delete ${title}`} aria-haspopup="dialog"
                    disabled={!!editor || save.isPending}
                    onClick={() => setPendingDelete({ key, ...baselineFor(key) })}>Delete</button>
                  {pendingDelete?.key === key && <ConfirmationDialog title={`Delete the saved ${title} reflection?`}
                    consequence="Other sections will not change." confirmLabel="Delete reflection" onCancel={() => setPendingDelete(null)}
                    onConfirm={() => {
                      setPendingDelete(null);
                      close();
                      save.mutate({ ...pendingDelete, value: null });
                    }} />}
                </>}</CardActions> : <button type="button" className="btn-secondary" id={`reflection-${key}`}
                  aria-label={`Create ${title}`} disabled={save.isPending} onClick={() => editReflection(key)}>Create</button>}
              </div>
              {save.variables?.key === key && <span role="status">{save.isPending ? 'Deleting…' :
                save.isSuccess && (deleting ? 'Reflection deleted.' : 'Reflection saved.')}</span>}
            </>}
            {renderError(item)}
          </article>;
        })}</div>
      </section>)}
      <nav className="growth-related" aria-labelledby="growth-related-title">
        <h2 id="growth-related-title">Keep reflecting</h2>
        <div>
          <Link to={`/dashboard/quarterly-audit?pillar=${pillar}`}>
            <strong>Quarterly Growth Audit</strong>
          </Link>
          <Link to={`/dashboard/evidence-of-grace?pillar=${pillar}`}>
            <strong>Evidence of Grace</strong>
          </Link>
        </div>
      </nav>
    </div>
  );
};

export default GrowthPillar;
