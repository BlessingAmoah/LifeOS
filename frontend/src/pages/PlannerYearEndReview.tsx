import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { format, parseISO } from 'date-fns';
import { journalApi, journalError, type JournalEntry } from '../api/journal';
import ErrorMessage from '../components/ErrorMessage';
import { useAuthStore } from '../context/AuthContext';
import { plannerTasksPath, usePlannerTasks, type Task } from '../hooks/usePlannerTasks';
import { lifeAreas } from '../utils/lifeAreas';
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

function Source<T>({ title, query, rows, loading, empty, source, children }: {
  title: string; query: UseQueryResult<unknown>; rows: T[] | undefined; loading: string; empty: string;
  source?: ReactNode; children: (rows: T[]) => ReactNode;
}) {
  const id = useId();
  return <section className="planner-year-end-source" aria-labelledby={id}>
    <h5 id={id}>{title} ({rows && query.isSuccess ? rows.length : '…'})</h5>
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
    <h4 id={id}>{title}</h4>
    <p>{description}</p>
    {children}
  </section>;
}

export default function PlannerYearEndReview({ start, end }: { start: string; end: string }) {
  const year = Number(start.slice(0, 4));
  const next = year + 1;
  const resolutions = usePlannerTasks('resolution', start);
  return <section className="planner-year-end" aria-labelledby="planner-year-end-title">
    <header className="planner-panel planner-panel-accent">
      <h3 id="planner-year-end-title">{year} review & {next} preparation</h3>
      <p>Look back with evidence from {year}, then decide what comes with you into {next}. The annual prompts follow below.</p>
    </header>
    <Lessons year={year} />
    <Testimonies year={year} />
    <Achievements year={year} resolutions={resolutions} />
    <UnfinishedGoals year={year} next={next} resolutions={resolutions} />
    {next <= 9998 && <Preparation start={start} end={end} next={next} resolutions={resolutions} />}
  </section>;
}

function Lessons({ year }: { year: number }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const query = useQuery({
    queryKey: ['learning-log', 'applied-year', year, userId],
    queryFn: ({ signal }) => api.get<LearningEntry[]>('/learning-log', { signal, params: { year } }).then(response => response.data),
  });
  return <Section title="Lessons" description={`What you learned and put into practice in ${year}.`}>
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

function Achievements({ year, resolutions }: { year: number; resolutions: UseQueryResult<Task[]> }) {
  // Same cache keys and requests as useCareerImpact and careerMilestonesQuery; importing those pages
  // would split the lazy Career chunk and grow the dashboard's initial preload map.
  const impact = useQuery({ queryKey: ['impact-notes', year],
    queryFn: ({ signal }) => fetchHistory<ImpactNote>('/impact-notes', year, signal, { paginateAll: true }) });
  const milestones = useQuery({ queryKey: ['career-milestones', year],
    queryFn: ({ signal }) => fetchHistory<CareerMilestone>('/career-milestones', year, signal, { paginateAll: true }) });
  const completed = resolutions.data?.filter(goal => localYear(goal.completed_at) === year);
  const accomplishments = impact.data?.filter(note => accomplishmentTypes.has(note.impact_type ?? '')
    && isInHistoryYear(year, note.date_achieved));
  const careerMilestones = milestones.data?.filter(row => isInHistoryYear(year, row.achieved_date));
  return <Section title="Achievements" description={`Goals you completed and Employment accomplishments from ${year}.`}>
    <Source title="Planner goals completed" query={resolutions} rows={completed} loading="Loading completed goals…"
      empty={`No Planner goals were completed in ${year}.`} source={<Link to={goalsLink(year)}>Open My goals</Link>}>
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

function UnfinishedGoals({ year, next, resolutions }: { year: number; next: number; resolutions: UseQueryResult<Task[]> }) {
  const unfinished = resolutions.data?.filter(goal => goal.goal_year === year && !goal.completed_at);
  return <Section title="Unfinished goals" description={`Decide what to do with ${year} goals that did not finish: carry, revise, or release them.`}>
    <Source title={`${year} goals not completed`} query={resolutions} rows={unfinished} loading="Loading goals…"
      empty={`Every Planner goal for ${year} is complete, or none were set.`} source={<Link to={goalsLink(year)}>Open My goals</Link>}>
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
    {' · '}{goal.life_area ? lifeAreas[goal.life_area] : 'No life area'} · {outcomeLabel(goal)}
    {goal.annual_target && <p>Annual target: {goal.annual_target}</p>}
    <div className="planner-add-actions" role="group" aria-label={`Decide on ${goal.title}`}>
      <button type="button" className="btn-secondary" disabled={carried || busy} onClick={() => once.start(() => carry.mutate())}>
        {carried ? `Carried into ${next}` : carry.isPending ? 'Carrying…' : `Carry into ${next}`}</button>
      <Link className="btn-secondary" to={goalsLink(year, goal.id)}>Revise</Link>
      {goal.goal_status !== 'released' && <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => release.mutate()}>{release.isPending ? 'Releasing…' : 'Release'}</button>}
    </div>
    {carry.isError && <p role="alert">Could not carry this goal into {next}. Try again.</p>}
    {release.isError && <p role="alert">Could not release this goal. Try again.</p>}
  </li>;
}

function Preparation({ start, end, next, resolutions }: { start: string; end: string; next: number; resolutions: UseQueryResult<Task[]> }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const id = reviewWriteupId('yearly', start);
  const [notice, setNotice] = useState(false);
  const entry = useQuery({
    queryKey: ['planner-review-writeup', userId, id],
    queryFn: async ({ signal }) => {
      try { return await journalApi.entry(id, signal); }
      catch (error) {
        if (isAxiosError(error) && error.response?.status === 404) return reviewWriteupDraft('yearly', start, end);
        throw error;
      }
    },
  });
  return <Section title={`${next} preparation`}
    description={`Choose one theme for ${next} and up to ${prioritySlots} priorities per life area. This saves to the annual review write-up in Journal.`}>
    {entry.isPending && <p role="status">Loading {next} preparation…</p>}
    {entry.isError && <ErrorMessage message={`Could not load your ${next} preparation.`} retryLabel={`Retry ${next} preparation`}
      retrying={entry.isFetching} onRetry={() => void entry.refetch()} />}
    {entry.isSuccess && <PreparationForm key={`${entry.data.revision}:${entry.data.updated_at}`} entry={entry.data}
      id={id} start={start} end={end} next={next} resolutions={resolutions} onSaved={setNotice} />}
    {notice && <p role="status">Saved under “{preparationHeading(next)}” in the annual review write-up.</p>}
  </Section>;
}

function PreparationForm({ entry, id, start, end, next, resolutions, onSaved }: {
  entry: JournalEntry; id: string; start: string; end: string; next: number; resolutions: UseQueryResult<Task[]>;
  onSaved: (saved: boolean) => void;
}) {
  const userId = useAuthStore(auth => auth.user?.id);
  const client = useQueryClient();
  const formId = useId();
  const saved = readPreparation(entry.content, next);
  const [draft, setDraft] = useState<YearPreparation>(() => saved ?? emptyPreparation());
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ?? emptyPreparation());
  const save = useMutation({
    mutationFn: async (value: YearPreparation) => {
      let latest: JournalEntry;
      try { latest = await journalApi.entry(id); }
      catch (error) {
        if (!isAxiosError(error) || error.response?.status !== 404) throw error;
        latest = reviewWriteupDraft('yearly', start, end);
      }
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
        {lifeAreaEntries.map(([area, label]) => <fieldset key={area}>
          <legend>{label}</legend>
          {draft.priorities[area].map((value, index) => <input key={index} value={value} maxLength={160}
            aria-label={`${label} priority ${index + 1}`} onChange={event => setPriority(area, index, event.target.value)} />)}
        </fieldset>)}
      </div>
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
