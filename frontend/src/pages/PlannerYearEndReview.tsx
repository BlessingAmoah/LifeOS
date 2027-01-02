import ShortHelp from '../components/ShortHelp';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { journalApi, journalError, type JournalEntry } from '../api/journal';
import ErrorMessage from '../components/ErrorMessage';
import { useAuthStore } from '../context/AuthContext';
import { plannerTasksPath, usePlannerTasks, type Task } from '../hooks/usePlannerTasks';
import { isLifeArea, lifeAreas, type LifeArea } from '../utils/lifeAreas';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { fetchHistory, isInHistoryYear } from '../utils/history';
import { gracePillarLabel } from '../utils/graceEntries';
import { plannerPaths } from '../utils/planner';
import { reviewWriteupDraft, reviewWriteupId } from '../utils/reviewWriteup';
import { applyPreparation, emptyPreparation, goalKey, hasGoal, lifeAreaEntries, preparationGoals, preparationHeading,
  prioritySlots, readPreparation, type YearPreparation } from '../utils/yearEndReview';
import type { LearningEntry } from './LearningLog';
import type { Prayer } from './PrayerRequests';
import './PlannerYearEndReview.css';

type ImpactNote = { id: string; title: string; impact_type: string | null; date_achieved: string };
type CareerMilestone = { id: string; title: string; achieved_date: string };
type GraceEntry = { id: string | number; title: string; pillar: string; description: string; testimony: string | null; created_at: string };
const showDate = (value: string) => format(parseISO(value.slice(0, 10)), 'PP');
// created_at is a timestamp: show the user's local day so a Dec 31 evening entry is not shown as Jan 1.
const showLocalDate = (value: string) => format(new Date(value), 'PP');
const localYear = (value: string | null | undefined) => value ? new Date(value).getFullYear() : undefined;
const goalsLink = (year: number, id?: string) =>
  `${plannerPaths.today}?${new URLSearchParams({ view: 'goals', year: String(year), ...(id && { goal: id }) })}`;
// A goal belongs to its goal year, even when it was ticked off early the next January.
const completedIn = (goal: Task, year: number) => !!goal.completed_at && (goal.goal_year ?? localYear(goal.completed_at)) === year;
// Goals without a year are listed too, so they are not silently missed.
const unfinishedIn = (goal: Task, year: number) => !goal.completed_at && (goal.goal_year === year || goal.goal_year == null);
const resolutionLink = (id: string) => `${plannerPaths.tasks}?view=resolution&task=${encodeURIComponent(id)}`;
const outcomeLabel = (goal: Task) => goal.goal_status === 'partial' ? 'Partial'
  : goal.goal_status === 'not_completed' ? 'Not completed' : goal.goal_status === 'released' ? 'Released' : 'In progress';
// Ignores a repeat click that arrives before React re-renders the disabled button.
function useSingleFlight() {
  const running = useRef(false);
  return {
    start: (run: () => void) => { if (!running.current) { running.current = true; run(); } },
    done: () => { running.current = false; },
  };
}
const goalBody = (title: string, lifeArea: Task['life_area'], year: number, annualTarget: string | null = null) => ({
  title, notes: '', period: 'resolution', date: `${year}-01-01`, life_area: lifeArea ?? null, goal_year: year, annual_target: annualTarget,
});

function Source<T>({ title, query, rows, loading, empty, source, help, children }: {
  title: string; query: UseQueryResult<unknown>; rows: T[] | undefined; loading: string; empty: string;
  source?: ReactNode; help?: string; children: (rows: T[]) => ReactNode;
}) {
  const id = useId();
  return <section className="planner-year-end-source" aria-labelledby={id}>
    <h5 id={id}>{title} ({rows && query.isSuccess ? rows.length : '…'})</h5>
    {help && <ShortHelp term={title}>{help}</ShortHelp>}
    {query.isPending && <p role="status">{loading}</p>}
    {query.isError && <ErrorMessage message={`Could not load ${title.toLowerCase()}.`} retryLabel={`Retry ${title.toLowerCase()}`}
      retrying={query.isFetching} onRetry={() => void query.refetch()} />}
    {query.isSuccess && rows && (rows.length ? <ul className="planner-review-list">{children(rows)}</ul> : <p>{empty}</p>)}
    {source}
  </section>;
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const id = useId();
  return <section className="planner-panel planner-year-end-section" aria-labelledby={id}>
    <h4 id={id} tabIndex={-1}>{title}</h4>
    <p>{description}</p>
    {children}
  </section>;
}

const focusHints: Record<LifeArea, string> = {
  christian_life: 'Prayer, Scripture, church', career: 'Work, promotion, skills', finance: 'Budget, savings, debt',
  personal_development: 'Learning, books, habits', immigration: 'Cases, status, travel', health: 'Fitness, sleep, food',
  identity: 'Character, values', hobbies: 'Music, travel, play', relationships: 'Family, friends, community',
  service: 'Giving, volunteering', life_systems: 'Home, admin, tools',
};
const minFocus = 3;
const maxFocus = 4;
// Focus areas first, keeping each group's original order.
const focusFirst = (goals: Task[] | undefined, focus: LifeArea[]) => goals && [
  ...goals.filter(goal => goal.life_area && focus.includes(goal.life_area)),
  ...goals.filter(goal => !goal.life_area || !focus.includes(goal.life_area)),
];

function useWriteup(start: string, end: string) {
  const userId = useAuthStore(auth => auth.user?.id);
  const id = reviewWriteupId('yearly', start);
  const entry = useQuery({
    queryKey: ['planner-review-writeup', userId, id],
    queryFn: async ({ signal }) => (await journalApi.optionalEntry(id, signal)) ?? reviewWriteupDraft('yearly', start, end),
  });
  return { id, entry };
}

export default function PlannerYearEndReview({ start, end }: { start: string; end: string }) {
  const year = Number(start.slice(0, 4));
  const next = year + 1;
  const userId = useAuthStore(auth => auth.user?.id);
  const resolutions = usePlannerTasks('resolution', start);
  const { entry } = useWriteup(start, end);
  const focusKey = userId ? `lifeos-year-end-focus:${userId}:${year}` : null;
  const [chosen, setChosen] = useState<LifeArea[] | null>(() => {
    const stored = readLocalWorkspace<unknown>(focusKey, null);
    return Array.isArray(stored) ? stored.filter(isLifeArea).slice(0, maxFocus) : null;
  });
  // Until areas are chosen, start from the areas that already have saved priorities.
  const saved = entry.data && readPreparation(entry.data.content, next);
  const focus = chosen ?? (saved ? lifeAreaEntries.map(([area]) => area)
    .filter(area => saved.priorities[area].some(value => value.trim())).slice(0, maxFocus) : []);
  const choose = (areas: LifeArea[]) => { setChosen(areas); writeLocalWorkspace(focusKey, areas); };
  const steps = ['Focus areas', 'Lessons', 'Testimonies', 'Achievements', 'Unfinished goals', `${next} preparation`]
    .slice(0, next <= 9998 ? undefined : -1);
  const [step, setStep] = useState(0);
  const ready = focus.length >= minFocus;
  const body = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    const heading = body.current?.querySelector<HTMLElement>('h4:not([hidden] h4)');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'nearest' });
  }, [step]);
  const go = (to: number) => { moved.current = true; setStep(to); };
  const last = steps.length - 1;
  return <section className="planner-year-end" aria-labelledby="planner-year-end-title">
    <header className="planner-panel planner-panel-accent planner-year-end-header">
      <h3 id="planner-year-end-title">{year} review & {next} preparation</h3>
      <p>Choose {minFocus}–{maxFocus} focus areas, then step through {year} with evidence and decide what comes with you into {next}. The annual prompts follow below.</p>
      <div className="planner-year-end-progress">
        <p id="planner-year-end-step">Step {step + 1} of {steps.length} · <strong>{steps[step]}</strong></p>
        <progress aria-labelledby="planner-year-end-step" value={step} max={last} />
      </div>
      <ol className="planner-year-end-steps" aria-label="Review steps">
        {steps.map((name, index) => <li key={name}>
          <button type="button" aria-current={index === step ? 'step' : undefined} data-done={index < step || undefined}
            disabled={index > 0 && !ready} onClick={() => go(index)}>
            <span className="planner-year-end-step-number" aria-hidden="true">{index < step ? '✓' : index + 1}</span>
            <span className="planner-year-end-step-name">{name}</span>
          </button>
        </li>)}
      </ol>
    </header>
    <div ref={body} className="planner-year-end-body">
      {step === 0 && <FocusAreas year={year} focus={focus} onChange={choose} />}
      {step === 1 && <Lessons year={year} focus={focus} />}
      {step === 2 && <Testimonies year={year} />}
      {step === 3 && <Achievements year={year} focus={focus} resolutions={resolutions} />}
      {step === 4 && <UnfinishedGoals year={year} next={next} focus={focus} resolutions={resolutions} />}
      {/* Stays mounted so an unsaved preparation draft survives moving between steps. */}
      <div hidden={step !== 5}><Preparation start={start} end={end} next={next} focus={focus} resolutions={resolutions} /></div>
      <nav className="planner-year-end-nav" aria-label="Review step navigation">
        {step > 0 && <button type="button" className="btn-secondary" onClick={() => go(step - 1)}>Back</button>}
        {step < last && <button type="button" className="btn-primary" disabled={!ready} onClick={() => go(step + 1)}>
          {step === 0 ? 'Continue' : `Next: ${steps[step + 1]}`}</button>}
      </nav>
    </div>
  </section>;
}

function FocusAreas({ year, focus, onChange }: { year: number; focus: LifeArea[]; onChange: (areas: LifeArea[]) => void }) {
  const full = focus.length >= maxFocus;
  const more = minFocus - focus.length;
  return <Section title="Focus areas" description={`Pick ${minFocus}–${maxFocus} areas that mattered most in ${year}. Later steps put these first; the rest stay optional.`}>
    <fieldset className="planner-year-end-pick">
      <legend className="visually-hidden">Focus areas for {year}</legend>
      {lifeAreaEntries.map(([area, label]) => {
        const checked = focus.includes(area);
        return <label key={area}>
          <input type="checkbox" checked={checked} disabled={!checked && full}
            onChange={event => onChange(event.target.checked ? [...focus, area] : focus.filter(item => item !== area))} />
          <span><strong>{label}</strong><span className="planner-goal-meta">{focusHints[area]}</span></span>
        </label>;
      })}
    </fieldset>
    <p role="status"><strong>{focus.length} of {maxFocus}</strong> selected
      {more > 0 ? ` — choose ${more} more` : full ? ' — maximum reached' : ''}</p>
  </Section>;
}

function Lessons({ year, focus }: { year: number; focus: LifeArea[] }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const writeup = reviewWriteupId('yearly', `${year}-01-01`);
  const query = useQuery({
    queryKey: ['learning-log', 'applied-year', year, userId],
    queryFn: ({ signal }) => api.get<LearningEntry[]>('/learning-log', { signal, params: { year } }).then(response => response.data),
  });
  return <Section title="Lessons" description={`What you learned and put into practice in ${year}.`}>
    <div className="planner-year-end-prompts">
      <p>For each focus area, ask: what did {year} teach me here?</p>
      <ul className="planner-review-list">{focus.map(area => <li key={area}>{lifeAreas[area]}</li>)}</ul>
      <Link to={`/dashboard/journal?entry=${writeup}`}>Write your lessons in the annual write-up</Link>
    </div>
    <Source title="Lessons applied" query={query} rows={query.data} loading="Loading lessons…"
      empty={`No learning-log entries were applied in ${year}.`}
      source={<Link to="/dashboard/personal?section=learning">Open Learning log</Link>}>
      {rows => rows.map(entry => <li key={entry.id}>
        <Link to="/dashboard/personal?section=learning"><strong>{entry.title}</strong></Link>
        {entry.applied_on && <> · Applied <time dateTime={entry.applied_on}>{showDate(entry.applied_on)}</time></>}
        {entry.key_lesson && <p>Key lesson: {entry.key_lesson}</p>}
        {entry.application && <p>How I applied it: {entry.application}</p>}
      </li>)}
    </Source>
  </Section>;
}

function Testimonies({ year }: { year: number }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const prayers = useQuery({
    queryKey: ['prayer-requests', 'answered-year', year, userId],
    queryFn: ({ signal }) => api.get<Prayer[]>('/prayer-requests', { signal, params: { status: 'answered', year } })
      .then(response => response.data),
  });
  const grace = useQuery({
    queryKey: ['evidence-of-grace', 'year', year, userId],
    queryFn: ({ signal }) => api.get<GraceEntry[]>('/stewardship/evidence-of-grace', { signal, params: { year } })
      .then(response => response.data),
  });
  return <Section title="Testimonies" description={`Answered prayers and Evidence of Grace from ${year}.`}>
    <Source title="Answered prayers" query={prayers} rows={prayers.data} loading="Loading answered prayers…"
      empty={`No prayers were marked answered in ${year}.`}
      source={<Link to="/dashboard/christian-life?section=notes">Open Prayer requests</Link>}>
      {rows => rows.map(prayer => <li key={prayer.id}>
        <Link to="/dashboard/christian-life?section=notes"><strong>{prayer.title}</strong></Link>
        {prayer.answered_on && <> · Answered <time dateTime={prayer.answered_on}>{showDate(prayer.answered_on)}</time></>}
        {prayer.answer && <p>{prayer.answer}</p>}
      </li>)}
    </Source>
    <Source title="Evidence of Grace" query={grace} rows={grace.data} loading="Loading Evidence of Grace…"
      empty={`No Evidence of Grace entries are dated in ${year}.`}
      source={<Link to="/dashboard/evidence-of-grace">Open Evidence of Grace</Link>}>
      {rows => rows.map(entry => <li key={entry.id}>
        <Link to={`/dashboard/evidence-of-grace?pillar=${encodeURIComponent(entry.pillar)}`}><strong>{entry.title}</strong></Link>
        {' · '}{gracePillarLabel(entry.pillar)} · <time dateTime={format(new Date(entry.created_at), 'yyyy-MM-dd')}>{showLocalDate(entry.created_at)}</time>
        {(entry.testimony || entry.description) && <p>{entry.testimony || entry.description}</p>}
      </li>)}
    </Source>
  </Section>;
}

const accomplishmentTypes = new Set(['achievement', 'recognition']);

function Achievements({ year, focus, resolutions }: { year: number; focus: LifeArea[]; resolutions: UseQueryResult<Task[]> }) {
  // Same cache keys and requests as useCareerImpact and careerMilestonesQuery; importing those pages
  // would split the lazy Career chunk and grow the dashboard's initial preload map.
  const impact = useQuery({ queryKey: ['impact-notes', year],
    queryFn: ({ signal }) => fetchHistory<ImpactNote>('/impact-notes', year, signal, { paginateAll: true }) });
  const milestones = useQuery({ queryKey: ['career-milestones', year],
    queryFn: ({ signal }) => fetchHistory<CareerMilestone>('/career-milestones', year, signal, { paginateAll: true }) });
  const completed = focusFirst(resolutions.data?.filter(goal => completedIn(goal, year)), focus);
  const accomplishments = impact.data?.filter(note => accomplishmentTypes.has(note.impact_type ?? '')
    && isInHistoryYear(year, note.date_achieved));
  const careerMilestones = milestones.data?.filter(row => isInHistoryYear(year, row.achieved_date));
  return <Section title="Achievements" description={`Goals you completed and Employment accomplishments from ${year}.`}>
    <Source title={`My goals completed for ${year}`} query={resolutions} rows={completed} loading="Loading completed goals…"
      help={`Goals set for ${year}, including ones you finished early the next January. Goals without a year count by the day they were completed.`}
      empty={`No ${year} goals are completed yet.`} source={<Link to={goalsLink(year)}>Open My goals</Link>}>
      {rows => rows.map(goal => <li key={goal.id}>
        <Link to={resolutionLink(goal.id)}><strong>{goal.title}</strong></Link>
        {goal.life_area && ` · ${lifeAreas[goal.life_area]}`}
        {goal.completed_at && <> · Completed <time dateTime={goal.completed_at}>{format(new Date(goal.completed_at), 'PP')}</time></>}
      </li>)}
    </Source>
    <Source title="Employment accomplishments" query={impact} rows={accomplishments} loading="Loading accomplishments…"
      empty={`No achievements or recognition were recorded in ${year}.`}
      source={<Link to="/dashboard/employment?view=impact">Open Impact notes</Link>}>
      {rows => rows.map(note => <li key={note.id}>
        <Link to={`/dashboard/employment?view=impact&record=${encodeURIComponent(note.id)}`}><strong>{note.title}</strong></Link>
        {' · '}{note.impact_type === 'recognition' ? 'Recognition' : 'Achievement'}
        {' · '}<time dateTime={note.date_achieved.slice(0, 10)}>{showDate(note.date_achieved)}</time>
      </li>)}
    </Source>
    <Source title="Career milestones" query={milestones} rows={careerMilestones} loading="Loading career milestones…"
      empty={`No career milestones are dated in ${year}.`}
      source={<Link to="/dashboard/employment?view=milestones">Open Career milestones</Link>}>
      {rows => rows.map(row => <li key={row.id}>
        <Link to={`/dashboard/employment?view=milestones&record=${encodeURIComponent(row.id)}`}><strong>{row.title}</strong></Link>
        {' · '}<time dateTime={row.achieved_date.slice(0, 10)}>{showDate(row.achieved_date)}</time>
      </li>)}
    </Source>
  </Section>;
}

function UnfinishedGoals({ year, next, focus, resolutions }: { year: number; next: number; focus: LifeArea[]; resolutions: UseQueryResult<Task[]> }) {
  const open = resolutions.data?.filter(goal => unfinishedIn(goal, year));
  const unfinished = focusFirst(open?.filter(goal => goal.goal_status !== 'released'), focus);
  const released = open?.filter(goal => goal.goal_status === 'released').length ?? 0;
  return <Section title="Unfinished goals" description={`Decide what happens to each ${year} goal that did not finish: carry it into ${next}, rework it, or let it go.`}>
    <Source title={`${year} goals not completed`} query={resolutions} rows={unfinished} loading="Loading goals…"
      help="Goals without a year are listed too, marked No year set. Released goals are counted below instead."
      empty={`Every goal for ${year} is complete or released, or none were set.`} source={<>
        {released > 0 && <p className="planner-goal-meta">Released ({released}) · <Link to={goalsLink(year)}>view</Link></p>}
        <Link to={goalsLink(year)}>Open My goals</Link></>}>
      {rows => rows.map(goal => <UnfinishedGoal key={goal.id} goal={goal} year={year} next={next} resolutions={resolutions} />)}
    </Source>
  </Section>;
}

function UnfinishedGoal({ goal, year, next, resolutions }: { goal: Task; year: number; next: number; resolutions: UseQueryResult<Task[]> }) {
  const client = useQueryClient();
  const carried = hasGoal(resolutions.data, { title: goal.title, life_area: goal.life_area, goal_year: next });
  const refresh = () => client.invalidateQueries({ queryKey: ['planner-tasks'] });
  const once = useSingleFlight();
  const carry = useMutation({
    mutationFn: async () => {
      const latest = await resolutions.refetch({ throwOnError: true });
      if (hasGoal(latest.data, { title: goal.title, life_area: goal.life_area, goal_year: next })) return;
      await api.post(plannerTasksPath, goalBody(goal.title, goal.life_area, next, goal.annual_target ?? null));
    },
    onSettled: () => { once.done(); return refresh(); },
  });
  const release = useMutation({
    mutationFn: () => api.patch(`${plannerTasksPath}/${goal.id}/goal-status`, { status: 'released' }),
    onSuccess: refresh,
  });
  const busy = carry.isPending || release.isPending;
  return <li className="planner-year-end-goal">
    <Link to={resolutionLink(goal.id)}><strong>{goal.title}</strong></Link>
    {' · '}{goal.life_area ? lifeAreas[goal.life_area] : 'No life area'}{goal.goal_year == null && ' · No year set'} · {outcomeLabel(goal)}
    {goal.annual_target && <p>Annual target: {goal.annual_target}</p>}
    <div className="planner-add-actions" role="group" aria-label={`Decide on ${goal.title}`}>
      <button type="button" className="btn-secondary" disabled={carried || busy} onClick={() => once.start(() => carry.mutate())}>
        {carried ? `Carried into ${next}` : carry.isPending ? 'Carrying…' : `Carry into ${next}`}</button>
      <Link className="btn-secondary" to={goalsLink(year, goal.id)}>Rework</Link>
      <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => release.mutate()}>{release.isPending ? 'Letting go…' : 'Let go'}</button>
    </div>
    {carry.isError && <p role="alert">Could not carry this goal into {next}. Try again.</p>}
    {release.isError && <p role="alert">Could not let this goal go. Try again.</p>}
  </li>;
}

function Preparation({ start, end, next, focus, resolutions }: {
  start: string; end: string; next: number; focus: LifeArea[]; resolutions: UseQueryResult<Task[]>;
}) {
  const { id, entry } = useWriteup(start, end);
  const [notice, setNotice] = useState(false);
  return <Section title={`${next} preparation`}
    description={`Choose one theme for ${next} and up to ${prioritySlots} priorities for each focus area. This saves to the annual review write-up in Journal.`}>
    {entry.isPending && <p role="status">Loading {next} preparation…</p>}
    {entry.isError && <ErrorMessage message={`Could not load your ${next} preparation.`} retryLabel={`Retry ${next} preparation`}
      retrying={entry.isFetching} onRetry={() => void entry.refetch()} />}
    {entry.isSuccess && <PreparationForm key={entry.data.revision} entry={entry.data}
      id={id} start={start} end={end} next={next} focus={focus} resolutions={resolutions} onSaved={setNotice} />}
    {notice && <p role="status">Saved under “{preparationHeading(next)}” in the annual review write-up.</p>}
  </Section>;
}

function PreparationForm({ entry, id, start, end, next, focus, resolutions, onSaved }: {
  entry: JournalEntry; id: string; start: string; end: string; next: number; focus: LifeArea[]; resolutions: UseQueryResult<Task[]>;
  onSaved: (saved: boolean) => void;
}) {
  const userId = useAuthStore(auth => auth.user?.id);
  const client = useQueryClient();
  const formId = useId();
  const saved = readPreparation(entry.content, next);
  const [draft, setDraft] = useState<YearPreparation>(() => saved ?? emptyPreparation());
  const [allAreas, setAllAreas] = useState(false);
  // Saved or drafted priorities always stay visible, even for an area that is no longer a focus area.
  const keptAreas = lifeAreaEntries.filter(([area]) => focus.includes(area)
    || saved?.priorities[area].some(value => value.trim()) || draft.priorities[area].some(value => value.trim()));
  const shownAreas = allAreas ? lifeAreaEntries : keptAreas;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ?? emptyPreparation());
  const save = useMutation({
    mutationFn: async (value: YearPreparation) => {
      const latest = (await journalApi.optionalEntry(id)) ?? reviewWriteupDraft('yearly', start, end);
      if (latest.trashed_at) throw new Error('trashed');
      const { folder_id, kind, title, subtitle } = latest;
      return journalApi.save(id, latest.revision, { folder_id, kind, title, subtitle,
        content: applyPreparation(latest.content, value, next) });
    },
    onSuccess: summary => {
      onSaved(true);
      if (summary.revision === 1) void client.invalidateQueries({ queryKey: ['journal', userId, 'folders'] });
      void client.invalidateQueries({ queryKey: ['journal', userId, 'entries'] });
      void client.invalidateQueries({ queryKey: ['journal', userId, 'entry', id] });
      void client.invalidateQueries({ queryKey: ['journal', userId, 'review-history', 'yearly'] });
      void client.invalidateQueries({ queryKey: ['planner-review-writeup', userId, id] });
    },
  });
  const once = useSingleFlight();
  const create = useMutation({
    mutationFn: async (value: YearPreparation) => {
      const latest = await resolutions.refetch({ throwOnError: true });
      const existing = new Set((latest.data ?? []).map(goalKey));
      let created = 0;
      let skipped = 0;
      for (const goal of preparationGoals(value, next)) {
        if (existing.has(goalKey(goal))) { skipped++; continue; }
        await api.post(plannerTasksPath, goalBody(goal.title, goal.life_area, next));
        existing.add(goalKey(goal));
        created++;
      }
      return { created, skipped };
    },
    onSettled: () => { once.done(); return client.invalidateQueries({ queryKey: ['planner-tasks'] }); },
  });
  const planned = saved ? preparationGoals(saved, next) : [];
  const remaining = planned.filter(goal => !hasGoal(resolutions.data, goal)).length;
  const edit = (change: (current: YearPreparation) => YearPreparation) => { onSaved(false); setDraft(change); };
  const setPriority = (area: keyof YearPreparation['priorities'], index: number, value: string) => edit(current => ({
    ...current, priorities: { ...current.priorities, [area]: current.priorities[area].map((item, slot) => slot === index ? value : item) },
  }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.reset();
    save.mutate(draft);
  };
  const saveError = save.error instanceof Error && save.error.message === 'trashed'
    ? 'This write-up is in Journal Trash. Restore it in Journal before saving.'
    : journalError(save.error, `Could not save your ${next} preparation. Try again.`);
  return <>
    <form className="planner-year-end-prep" aria-label={`${next} preparation`} onSubmit={submit}>
      <label htmlFor={`${formId}-theme`}>Theme for {next}</label>
      <input id={`${formId}-theme`} value={draft.theme} maxLength={200} placeholder="e.g. Rooted and steady"
        onChange={event => edit(current => ({ ...current, theme: event.target.value }))} />
      <div className="planner-year-end-areas">
        {shownAreas.map(([area, label]) => <fieldset key={area} data-focus={focus.includes(area) || undefined}>
          <legend>{label}</legend>
          {draft.priorities[area].map((value, index) => <input key={index} value={value} maxLength={160}
            aria-label={`${label} priority ${index + 1}`} placeholder={`Priority ${index + 1}${index ? ' (optional)' : ''}`}
            onChange={event => setPriority(area, index, event.target.value)} />)}
        </fieldset>)}
      </div>
      {keptAreas.length < lifeAreaEntries.length && <button type="button" className="btn-secondary planner-year-end-all"
        aria-expanded={allAreas} onClick={() => setAllAreas(value => !value)}>
        {allAreas ? 'Show focus areas only' : `Show all ${lifeAreaEntries.length} life areas`}</button>}
      <div className="planner-add-actions">
        <button type="submit" className="btn-primary" disabled={save.isPending || !dirty}>
          {save.isPending ? 'Saving…' : `Save ${next} preparation`}</button>
        <Link to={`/dashboard/journal?entry=${id}`}>Open the annual write-up in Journal</Link>
      </div>
      {save.isError && <p role="alert">{saveError}</p>}
    </form>
    <div className="planner-year-end-create">
      <button type="button" className="btn-secondary" disabled={dirty || create.isPending || !planned.length || resolutions.isPending}
        onClick={() => once.start(() => create.mutate(saved ?? emptyPreparation()))}>
        {create.isPending ? 'Creating goals…' : `Create ${next} goals from this review`}</button>
      <p className="planner-goal-meta">
        {dirty ? 'Save your preparation first.' : !planned.length ? 'Add at least one priority, then save.'
          : resolutions.isSuccess ? `${remaining} of ${planned.length} priorities are not yet ${next} goals.` : ''}
        {' '}<Link to={goalsLink(next)}>Open {next} goals</Link>
      </p>
      {create.isSuccess && <p role="status">Created {create.data.created} {create.data.created === 1 ? 'goal' : 'goals'}
        {create.data.skipped ? `; ${create.data.skipped} already existed` : ''}.</p>}
      {create.isError && <p role="alert">Could not create every {next} goal. Try again; existing goals are not duplicated.</p>}
    </div>
  </>;
}
