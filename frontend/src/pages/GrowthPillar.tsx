import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, endOfMonth, endOfQuarter, endOfWeek, endOfYear, format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';
import { isAxiosError } from 'axios';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import DetailPanel from '../components/DetailPanel';
import RecordDialog from '../components/RecordDialog';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import Identity from './Identity';
import PrayerRequests from './PrayerRequests';
import SermonNotes from './SermonNotes';
import LearningLog from './LearningLog';
import './GrowthPillar.css';

type Pillar = 'christian_life' | 'personal_growth';
type Section = { key: string; title: string; group: string; prompt: string; example: string };
const faith: Section[] = [
  { group: 'Rule of life', key: 'upward', title: 'Upward', prompt: 'Prayer, worship, and your relationship with God.',
    example: 'After breakfast on weekdays, I will read one Psalm and spend five minutes praying before opening my messages.' },
  { group: 'Rule of life', key: 'inward', title: 'Inward', prompt: 'Rest, examination, and inner formation.',
    example: 'On Sunday evening, I will put my phone away and ask where I felt hurried, what I am grateful for, and what I need to let go.' },
  { group: 'Rule of life', key: 'withward', title: 'Withward', prompt: 'Community, fellowship, and shared spiritual rhythms.',
    example: 'I will meet with my small group twice this month. After each meeting, I will check in with someone who asked for prayer.' },
  { group: 'Rule of life', key: 'outward', title: 'Outward', prompt: 'Service, generosity, and love of neighbor.',
    example: 'On the first Saturday of the month, I will volunteer at the food pantry and ask what supplies are most useful before donating.' },
  { group: 'Faith notes', key: 'scripture_anchors', title: 'Scripture anchors', prompt: 'Scripture references and reflections for this season.',
    example: 'James 1:19 reminds me to listen before replying. This week, I will ask one clarifying question before offering advice in a difficult conversation.' },
  { group: 'Faith notes', key: 'intercession_legacy', title: 'Intercession & legacy log', prompt: 'People you are praying for and the legacy you hope to leave.',
    example: 'Prayer: A friend is caring for a parent. I will pray for rest and practical support, then check in on Friday. Legacy: I want to be someone who follows through when I offer help.' },
  { group: 'Faith notes', key: 'work_altar', title: 'Work-altar note (Avodah)', prompt: 'Reflect on work as service and worship.',
    example: 'I noticed a teammate struggling with our handoff, so I wrote a checklist and walked through it with them. Next week I will ask what still feels unclear.' },
];
const growth: Section[] = [
  { group: 'Learning', key: 'learning_themes', title: 'Learning themes', prompt: 'What theme has your attention, and what is one way you can apply what you learn?',
    example: 'I’m learning how to ask clearer questions. This week I’ll write down what I need to know before each planning conversation.' },
  { group: 'Books', key: 'book_archive', title: 'Book archive', prompt: 'Record a book, its author, and an idea you want to keep. No reading targets required.',
    example: 'A sample book: The Quiet Morning, by Avery Morgan. My takeaway: choose tomorrow’s first task before ending the day.' },
  { group: 'Reflections', key: 'relational_reflections', title: 'Relational pattern reflections',
    prompt: 'What pattern did you notice in a conversation, and how would you like to respond next time?',
    example: 'I agreed to help before checking my time. Next time I’ll ask when the help is needed before I commit.' },
  { group: 'Reflections', key: 'character_notes', title: 'Character formation notes',
    prompt: 'What quality are you practicing, and where did you notice progress or room to grow?',
    example: 'I’m practicing patience. When our plans changed, I asked what would make the new plan easier instead of rushing to fix it.' },
];
const growthSections = [['identity', 'Identity'], ['learning', 'Learning'], ['books', 'Books'], ['reflections', 'Reflections']] as const;
const faithSections = [['rule', 'Rule of life'], ['notes', 'Faith notes']] as const;
const faithTabs = [['prayer', 'Prayer'], ['sermons', 'Sermon notes'], ...faithSections] as const;
type SectionKey = typeof growthSections[number][0] | typeof faithTabs[number][0];
const periods = {
  current: 'Current · Latest per card', all: 'All dates', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly',
} as const;
type Period = keyof typeof periods;
type Reflection = { id: string; field: string; body: string; created_at: string | null; updated_at: string | null; version: string; legacy: boolean };
type Editor = { field: string; body: string; original?: Reflection };
type Write = { field: string; body: string; original?: Reflection } | { remove: Reflection };
type Layout = 'list' | 'grid';
const calendarFormat = 'yyyy-MM-dd';
const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function rangeFor(period: Period, date: string) {
  if (period === 'current' || period === 'all' || !date) return null;
  const parsed = parseISO(date);
  if (!Number.isFinite(parsed.getTime()) || date < '1900-01-01' || date > '9998-12-31') return null;
  const bounds = {
    weekly: [startOfWeek(parsed, { weekStartsOn: 1 }), endOfWeek(parsed, { weekStartsOn: 1 })],
    monthly: [startOfMonth(parsed), endOfMonth(parsed)], quarterly: [startOfQuarter(parsed), endOfQuarter(parsed)],
    yearly: [startOfYear(parsed), endOfYear(parsed)],
  }[period];
  return { start: format(bounds[0], calendarFormat), end: format(addDays(bounds[1], 1), calendarFormat),
    label: `${shortDate.format(bounds[0])} – ${shortDate.format(bounds[1])}` };
}

function dateLabel(record: Reflection) {
  if (!record.created_at) return 'Legacy entry · original date unknown';
  return `${record.legacy ? 'Previously saved · ' : ''}${shortDate.format(new Date(record.created_at))}`;
}

function ReflectionDate({ record }: { record: Reflection }) {
  return <div className="reflection-hint reflection-dates">
    {record.created_at ? <time dateTime={record.created_at}>{dateLabel(record)}</time> : <span>{dateLabel(record)}</span>}
    {record.updated_at && record.updated_at !== record.created_at
      && <span>Edited <time dateTime={record.updated_at}>{shortDate.format(new Date(record.updated_at))}</time></span>}
  </div>;
}

export default function GrowthPillar({ pillar }: { pillar: Pillar }) {
  const userId = useAuthStore(state => state.user?.id);
  const [params, setParams] = useSearchParams();
  const section = (pillar === 'personal_growth' ? growthSections : faithTabs).find(([id]) => id === params.get('section'))?.[0];
  // Personal sections swap whole views (Identity), so they remount; Christian Life filters keep the chosen period.
  return <GrowthWorkspace key={`${userId}:${pillar}:${pillar === 'personal_growth' ? section ?? '' : ''}`} userId={userId} pillar={pillar} section={section}
    selectSection={value => {
      const next = new URLSearchParams(params);
      if (value) next.set('section', value); else next.delete('section');
      setParams(next);
    }} />;
}

function GrowthWorkspace({ userId, pillar, section, selectSection }: {
  userId?: string; pillar: Pillar; section?: SectionKey; selectSection: (value: string) => void;
}) {
  const christian = pillar === 'christian_life';
  const identityOnly = section === 'identity';
  const prayerOnly = section === 'prayer';
  const sermonsOnly = section === 'sermons';
  const showArchive = !identityOnly && !prayerOnly && !sermonsOnly;
  const title = christian ? 'Christian life' : 'Personal growth';
  const endpoint = `/stewardship/growth/${pillar}/reflections`;
  const today = useLocalCalendarDate();
  const client = useQueryClient();
  const queryKey = ['growth-reflections', pillar, userId];
  const query = useQuery({
    queryKey, enabled: !identityOnly,
    queryFn: ({ signal }) => api.get<Reflection[]>(endpoint, { signal }).then(response => response.data),
  });
  const [editor, setEditor] = useState<Editor | null>(null);
  const [readingId, setReadingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Reflection | null>(null);
  const [reviewed, setReviewed] = useState<Reflection | null | undefined>();
  const [notice, setNotice] = useState('');
  const [period, setPeriod] = useState<Period>('current');
  const [date, setDate] = useState<string | null>(null);
  const layoutKey = userId ? `lifeos-${christian ? 'christian-life' : 'personal-growth'}-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => {
    const stored = readLocalWorkspace<string>(layoutKey, christian ? 'list' : 'grid');
    return stored === 'grid' ? 'grid' : 'list';
  });
  const origin = useRef<HTMLElement | null>(null);
  const focusRecord = useRef<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const readerEdit = useRef<HTMLButtonElement>(null);
  const editorField = editor?.field;
  const range = rangeFor(period, date ?? today);
  useLayoutEffect(() => { if (editorField) input.current?.focus(); }, [editorField]);
  function restore(field: string) {
    requestAnimationFrame(() => {
      const record = focusRecord.current ? document.getElementById(`reflection-entry-${focusRecord.current}`) : null;
      (record ?? (origin.current?.isConnected ? origin.current : null) ?? document.getElementById(`reflection-${field}`))?.focus();
      focusRecord.current = null;
    });
  }
  const save = useMutation({
    mutationFn: async (change: Write) => {
      if ('remove' in change) {
        await api.delete(`${endpoint}/${change.remove.id}`, { data: { version: change.remove.version } });
        return null;
      }
      return change.original
        ? (await api.patch<Reflection>(`${endpoint}/${change.original.id}`, { body: change.body, version: change.original.version })).data
        : (await api.post<Reflection>(endpoint, { field: change.field, body: change.body })).data;
    },
    onSuccess: async (saved, change) => {
      await client.cancelQueries({ queryKey, exact: true });
      const oldId = 'remove' in change ? change.remove.id : change.original?.id;
      client.setQueryData<Reflection[]>(queryKey, previous => [
        ...(saved ? [saved] : []), ...(previous ?? []).filter(record => record.id !== oldId && record.id !== saved?.id),
      ]);
      void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: ['growth-content', pillar, 'dashboard'] });
      setEditor(null);
      setPendingDelete(null);
      if (saved) {
        if (!('remove' in change) && !change.original && period !== 'all' && period !== 'current') {
          const created = saved.created_at ? format(parseISO(saved.created_at), calendarFormat) : '';
          if (!range || created < range.start || created >= range.end) setPeriod('current');
        }
        focusRecord.current = saved.id;
        setReadingId(saved.id);
        setNotice(oldId ? 'Reflection updated.' : 'New reflection saved. Earlier entries were kept.');
        if (readingId === saved.id) requestAnimationFrame(() => readerEdit.current?.focus());
      } else if ('remove' in change) {
        focusRecord.current = null;
        setReadingId(null);
        setNotice('Reflection deleted.');
        restore(change.remove.field);
      }
    },
  });
  const hasChanges = !!editor && editor.body !== (editor.original?.body ?? '');
  const warning = hasChanges ? 'Discard unsaved reflections?' : null;
  const confirmDiscard = useConfirmDraftDiscard();
  const discard = () => { setEditor(null); setReviewed(undefined); save.reset(); };
  useDraftNavigationWarning(save.isPending ? 'Wait for the reflection to finish saving.' : warning, discard,
    undefined, undefined, undefined, save.isPending);

  const cards = christian ? faith : growth;
  const sectionOptions: readonly (readonly [SectionKey, string])[] = christian ? faithTabs : growthSections;
  const selectedGroup = sectionOptions.find(([key]) => key === section)?.[1];
  const activeCards = cards.filter(card => !section || selectedGroup === card.group);
  const cardGroups = christian ? faithSections.filter(([key]) => !section || section === key)
    .map(([key, label]) => ({ key, label, cards: activeCards.filter(card => card.group === label) }))
    : [{ key: 'personal', label: '', cards: activeCards }];
  const activeKeys = new Set(activeCards.map(card => card.key));
  const records = [...(query.data ?? [])].sort((a, b) => Date.parse(b.created_at ?? '') - Date.parse(a.created_at ?? '')
    || Number(!!b.created_at) - Number(!!a.created_at) || b.id.localeCompare(a.id));
  const scopedRecords = records.filter(record => activeKeys.has(record.field));
  const knownLatest = scopedRecords.find(record => record.created_at) ?? (scopedRecords.length === 1 ? scopedRecords[0] : undefined);
  const latestCard = activeCards.find(card => card.key === knownLatest?.field);
  const reading = records.find(record => record.id === readingId);
  const readingCard = cards.find(card => card.key === reading?.field);
  const writingCard = cards.find(card => card.key === editor?.field);
  const conflict = isAxiosError(save.error) && save.error.response?.status === 409;

  function openEditor(field: string, original?: Reflection) {
    save.reset();
    setNotice('');
    setReviewed(undefined);
    setEditor({ field, original, body: original?.body ?? '' });
  }
  function writeNew(field: string, trigger: HTMLButtonElement) {
    origin.current = trigger;
    openEditor(field);
  }
  function cancelEditor() {
    if (!editor || save.isPending) return;
    confirmDiscard(warning, () => {
      discard();
      if (reading) requestAnimationFrame(() => readerEdit.current?.focus());
      else restore(editor.field);
    });
  }
  function closeReader() {
    if (save.isPending) return;
    setReadingId(null);
    save.reset();
    if (reading) restore(reading.field);
  }

  const layoutControl = <div className="growth-actions growth-layout-toggle" role="group" aria-label="Reflection layout">
    {(['list', 'grid'] as const).map(value => <button key={value} type="button" className={layout === value ? 'btn-primary' : 'btn-secondary'}
      aria-pressed={layout === value} onClick={() => { setLayout(value); writeLocalWorkspace(layoutKey, value); }}>
      {value === 'list' ? 'List' : 'Grid'}</button>)}
  </div>;

  return <div className={`growth-pillar growth-pillar-${christian ? 'christian' : 'personal'}`}>
    <header className="growth-hero">
      <h1>{title}</h1><p>{christian ? 'Keep a dated record of your rhythms, prayers, and reflections.' :
        'Reflect on what you’re learning and who you’re becoming.'}</p>
    </header>
    <nav className="growth-tabs" aria-label={`${christian ? 'Faith' : 'Growth'} sections`}>
      {([['', 'Overview'], ...sectionOptions] as const).map(([id, label]) => <Link key={id || 'overview'} id={`growth-tab-${id || 'overview'}`}
        to={{ search: id ? `?section=${id}` : '' }} aria-current={(section ?? '') === id ? 'page' : undefined}
        aria-disabled={save.isPending || undefined} onClick={event => {
          event.preventDefault();
          if (!save.isPending && (section ?? '') !== id) selectSection(id);
        }}>{label}</Link>)}
      {christian && <Link to="/dashboard/evidence-of-grace?pillar=christian_life">Grace Log</Link>}
    </nav>
    {christian && !section && <section className="reflection-panel reflection-spotlight" aria-labelledby="faith-scripture">
      <h2 id="faith-scripture">Isaiah 43:19 (WEB)</h2>
      <blockquote>Behold, I will do a new thing. It springs out now. Don&apos;t you know it? I will even make a way in the wilderness, and rivers in the desert.</blockquote>
    </section>}
    {christian && (!section || prayerOnly) && <PrayerRequests layout={layout} actions={layoutControl} />}
    {sermonsOnly && <SermonNotes layout={layout} actions={layoutControl} />}
    {!christian && (!section || section === 'learning' || section === 'books') && <LearningLog layout={layout} actions={layoutControl} />}
    {showArchive && period === 'current' && latestCard && knownLatest && <section className="reflection-panel reflection-spotlight reflection-toolbar" aria-labelledby="growth-latest">
      <div><h2 id="growth-latest">Last reflection</h2><p id="growth-latest-category">{latestCard.group} · {latestCard.title}</p>
        <small>{dateLabel(knownLatest)}</small>
        <p className="reflection-hint reflection-note">A new entry in this category keeps earlier reflections unchanged.</p></div>
      <div className="growth-actions">
        <button type="button" className="btn-secondary" aria-haspopup="dialog" aria-label="Read latest reflection"
          disabled={save.isPending} onClick={event => {
            origin.current = event.currentTarget;
            save.reset();
            setReadingId(knownLatest.id);
          }}>Read<span className="growth-label-extra"> latest reflection</span></button>
        <button type="button" className="btn-primary" aria-haspopup="dialog" aria-describedby="growth-latest-category"
          disabled={save.isPending} onClick={event => writeNew(latestCard.key, event.currentTarget)}>Write another</button>
      </div>
    </section>}
    {!christian && !section && <section className="reflection-panel reflection-toolbar" aria-labelledby="growth-identity">
      <div><h2 id="growth-identity">Core identity</h2><p className="reflection-hint">Your statement, values, pillars, principles, strengths, and growth areas.</p></div>
      <button type="button" className="btn-secondary" onClick={() => {
        selectSection('identity');
        requestAnimationFrame(() => document.getElementById('growth-tab-identity')?.focus());
      }}>Open core identity</button>
    </section>}
    {identityOnly && <Identity embedded />}
    {showArchive && <section className="reflection-panel reflection-workspace" aria-labelledby="growth-workspace">
      <div className="reflection-toolbar"><h2 id="growth-workspace">Reflection archive</h2>
        {(christian ? section : section === 'reflections') && layoutControl}</div>
      <div className="reflection-filters">
        <div className="reflection-picker"><label className="reflection-period-label" htmlFor="reflection-period">View entries</label>
          <select id="reflection-period" value={period} onChange={event => {
            setNotice('');
            setPeriod(event.target.value as Period);
          }}>{Object.entries(periods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </div>
        {period !== 'current' && period !== 'all' && <div className="reflection-picker"><label htmlFor="reflection-date">Choose a date in the period</label>
          <input id="reflection-date" type="date" min="1900-01-01" max="9998-12-31" value={date ?? today}
            onChange={event => { setDate(event.target.value); setNotice(''); }} />
        </div>}
      </div>
      <p className="reflection-hint reflection-period-hint" role="status">{period === 'current' ? <>
        <span className="reflection-hint-full">Current shows the latest saved entry on each card. Choose All dates or a period for earlier entries.</span>
        <span className="reflection-hint-short">Latest entry on each card. Pick All dates or a period for earlier ones.</span></>
        : period === 'all' ? 'All dates · newest first' : range ? `${periods[period]} · ${range.label}` : 'Choose a valid date.'}</p>
      {notice && <p role="status">{notice}</p>}
      {query.isLoading && <LoadingSpinner message="Loading reflections…" />}
      {query.isError && <ErrorMessage message="Could not load reflections." onRetry={() => void query.refetch()} />}
      {query.data && cardGroups.map(group => <section key={group.key} className="reflection-collection" aria-labelledby={group.label ? `faith-${group.key}` : undefined}>
        {group.label && <h3 id={`faith-${group.key}`}>{group.label}</h3>}
        <div className="growth-grid reflection-grid reflection-card-grid" data-layout={layout}>
        {group.cards.map(card => {
        const all = scopedRecords.filter(record => record.field === card.key);
        const shown = period === 'current' ? all.slice(0, 1) : period === 'all' ? all : all.filter(record => {
          const day = record.created_at ? format(parseISO(record.created_at), calendarFormat) : '';
          return range && day >= range.start && day < range.end;
        });
        return <article className="growth-card" key={card.key} aria-labelledby={`title-${card.key}`}>
          <div className="reflection-toolbar">
            <div>{!christian && <small className="reflection-category">{card.group}</small>}
              {christian ? <h4 id={`title-${card.key}`}>{card.title}</h4> : <h3 id={`title-${card.key}`}>{card.title}</h3>}</div>
            <div className="growth-actions">
              <DetailPanel title={`Prompt: ${card.title}`} trigger="ⓘ" triggerLabel={`Prompt for ${card.title}`} centered>{() => <p>{card.prompt}</p>}</DetailPanel>
              <button type="button" id={`reflection-${card.key}`} className="btn-primary" aria-haspopup="dialog"
                aria-label={`Write new: ${card.title}`} disabled={save.isPending}
                onClick={event => writeNew(card.key, event.currentTarget)}>Write new</button>
            </div>
          </div>
          <p className="reflection-hint reflection-count"><span className="reflection-count-full">{shown.length} shown · {all.length} saved</span>
            {period === 'current' && <span className="reflection-count-short">{all.length ? `${all.length} saved` : 'No entries yet'}</span>}</p>
          {shown.length ? <ul className="growth-grid reflection-grid reflection-history" data-layout={layout} role="list">
            {shown.map(record => <li className="growth-card" key={record.id}>
              <ReflectionDate record={record} />
              <p className="reflection-excerpt">{record.body.length > 180 ? `${record.body.slice(0, 180).trimEnd()}…` : record.body}</p>
              <div className="growth-actions"><button type="button" id={`reflection-entry-${record.id}`} className="btn-secondary"
                aria-haspopup="dialog" aria-label={`Read reflection: ${card.title}, ${dateLabel(record)}`}
                onClick={event => { origin.current = event.currentTarget; save.reset(); setReadingId(record.id); }}>Read reflection</button></div>
            </li>)}
          </ul> : <p className="reflection-hint reflection-empty">No entries in this view.</p>}
        </article>;
        })}
        </div>
      </section>)}
    </section>}
    <nav className="growth-related reflection-panel" aria-labelledby="growth-related-title">
      <h2 id="growth-related-title">Keep reflecting</h2>
      <div>
        <Link to={`/dashboard/quarterly-audit?pillar=${pillar}`}><strong>Quarterly audit</strong></Link>
        <Link to={`/dashboard/evidence-of-grace?pillar=${pillar}`}><strong>Grace Log</strong></Link>
      </div>
    </nav>
    {reading && readingCard && <RecordDialog key={reading.id} title={`${readingCard.title} reflection`} className="reflection-dialog"
      close={closeReader} focusTitle>
      <ReflectionDate record={reading} />
      <p className="reflection-body">{reading.body}</p>
      {!editor && save.isError && save.variables && 'remove' in save.variables && <ErrorMessage
        message={conflict ? 'This reflection changed or is no longer available. Review the latest entries before deleting.'
          : 'Could not delete this reflection. Try again.'}
        onRetry={conflict ? () => void query.refetch().then(result => { if (result.isSuccess) save.reset(); }) : undefined} />}
      <div className="growth-actions">
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={closeReader}>Close reflection</button>
        <button ref={readerEdit} type="button" className="btn-secondary" disabled={save.isPending}
          onClick={() => openEditor(reading.field, reading)}>Edit reflection</button>
        <button type="button" className="btn-danger" aria-haspopup="dialog" disabled={save.isPending || conflict}
          onClick={() => setPendingDelete(reading)}>Delete reflection</button>
      </div>
    </RecordDialog>}
    {editor && writingCard && <RecordDialog title={`${editor.original ? 'Edit' : 'Write'}: ${writingCard.title}`} className="reflection-dialog" close={cancelEditor}>
      <form onSubmit={event => {
        event.preventDefault();
        if (editor.body.trim() && hasChanges && !conflict && !save.isPending) save.mutate({ ...editor, body: editor.body.trim() });
      }}>
        <p className="reflection-hint">{editor.original ? `${dateLabel(editor.original)}. Editing keeps the entry’s date.`
          : 'A new entry gets today’s date and does not replace earlier entries.'}</p>
        <DetailPanel title={`Example: ${writingCard.title}`} trigger="See an example">{() => <>
          <strong>Fictional example</strong><p>{writingCard.example}</p>
        </>}</DetailPanel>
        <p id="growth-reflection-prompt" hidden>{writingCard.prompt}</p>
        <textarea ref={input} aria-label={writingCard.title} aria-describedby="growth-reflection-prompt" required rows={5}
          maxLength={5000} disabled={save.isPending} value={editor.body}
          onChange={event => { if (!conflict) save.reset(); setEditor({ ...editor, body: event.target.value }); }} />
        <div role="status">{save.isPending ? 'Saving…' : hasChanges ? 'Unsaved changes' : editor.original ? 'Saved' : 'Not saved yet'}</div>
        {editor.body.length >= 4750 && <small>{editor.body.length.toLocaleString()} / 5,000 characters</small>}
        {save.isError && <ErrorMessage message={conflict ? 'This reflection changed in another tab. Review the latest saved version before trying again.'
          : 'Not saved. Your draft is still here. Try again.'} />}
        <div className="growth-actions">
          <button type="submit" className="btn-primary" disabled={!hasChanges || !editor.body.trim() || conflict || save.isPending}>Save reflection</button>
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={cancelEditor}>Cancel</button>
        </div>
        {conflict && <div>
          <button type="button" className="btn-secondary" disabled={query.isFetching} onClick={async () => {
            const result = await query.refetch();
            if (result.isSuccess) setReviewed(result.data.find(record => record.id === editor.original?.id) ?? null);
          }}>Review latest saved version</button>
          {reviewed !== undefined && <>
            <p><strong>Latest saved version:</strong> {reviewed?.body ?? 'This entry no longer exists.'}</p>
            <button type="button" className="btn-secondary" disabled={query.isFetching} onClick={() => {
              setEditor({ ...editor, original: reviewed ?? undefined });
              setReviewed(undefined);
              save.reset();
            }}>{reviewed ? 'Keep editing my draft' : 'Keep draft as a new entry'}</button>
            <button type="button" className="btn-secondary" disabled={query.isFetching} onClick={cancelEditor}>Discard my draft</button>
          </>}
        </div>}
      </form>
    </RecordDialog>}
    {pendingDelete && <RecordDialog title="Delete this reflection?" className="reflection-dialog"
      close={() => setPendingDelete(null)}>
      <p>Only this entry will be deleted. Other reflections on this card will stay.</p>
      <div className="growth-actions">
        <button type="button" className="btn-secondary" autoFocus onClick={() => setPendingDelete(null)}>Keep reflection</button>
        <button type="button" className="btn-danger" onClick={() => { setPendingDelete(null); save.mutate({ remove: pendingDelete }); }}>Delete reflection</button>
      </div>
    </RecordDialog>}
  </div>;
}
