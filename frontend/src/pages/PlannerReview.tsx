import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { addMonths, endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import { journalApi, journalTitle } from '../api/journal';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import ErrorMessage from '../components/ErrorMessage';
import DetailPanel from '../components/DetailPanel';
import ReviewGuideButton from '../components/ReviewGuideButton';
import PlannerDayReview, { PlannerPeriodReviewActions } from '../components/PlannerDayReview';
import { useDailyActivity } from '../hooks/useDailyActivity';
import { useDailyActivityActions } from '../components/DailyActivityFeedback';
import { useHabits } from '../hooks/useHabits';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { useCalendarTasks, type Task } from '../hooks/usePlannerTasks';
import { isPlannerCalendarDate, plannerHabitHistoryLink, plannerPaths, plannerTaskLink } from '../utils/planner';
import { habitReviewProgress, reviewDateKey, reviewEnd, reviewLink, reviewPeriod, reviewPeriods, reviewStart, shiftReview,
  type LongerReviewPeriod, type ReviewPeriod } from '../utils/plannerReview';

type Progress = { total: number; completed: number };
type PeriodReview = { items: Task[]; dated: Progress; breakdown: (Progress & { date: string })[] };
const displayDate = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const reviewReturns = new Map<string, { href: string; scroll: number; inActivity: boolean; month?: string }>();
const activityTriggerId = 'planner-review-activity';
const PlannerReviewWriteup = lazy(() => import('./PlannerReviewWriteup'));
const PlannerYearEndReview = lazy(() => import('./PlannerYearEndReview'));

export default function PlannerReview() {
  const userId = useAuthStore(auth => auth.user?.id);
  const location = useLocation();
  const isReturn = useNavigationType() === 'POP';
  const returnKey = userId && `${userId}:${location.key}`;
  const container = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = container.current;
    const snapshot = isReturn && returnKey ? reviewReturns.get(returnKey) : undefined;
    if (!root || !snapshot) return;
    let opened = false;
    const restore = (fallback = false) => {
      const trigger = root.querySelector<HTMLButtonElement>(`#${activityTriggerId}`);
      if (snapshot.inActivity && trigger && !opened) {
        opened = true;
        if (!root.querySelector('dialog[open]')) trigger.click();
      }
      const link = [...root.querySelectorAll('a[href]')].find(item => item.getAttribute('href') === snapshot.href) as HTMLAnchorElement | undefined;
      if (!link && !fallback) return false;
      (link ?? (snapshot.inActivity ? trigger : root.querySelector<HTMLElement>('h2')))?.focus({ preventScroll: true });
      if (snapshot.inActivity) link?.scrollIntoView({ block: 'nearest' });
      window.scrollTo({ top: snapshot.scroll, behavior: 'instant' });
      return true;
    };
    const observer = new MutationObserver(() => {
      if (restore()) { observer.disconnect(); clearTimeout(timeout); }
    });
    const timeout = window.setTimeout(() => {
      observer.disconnect();
      if (document.activeElement === document.body) restore(true);
    }, 2000);
    const frame = requestAnimationFrame(() => {
      if (restore()) clearTimeout(timeout);
      else observer.observe(root, { childList: true, subtree: true });
    });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); clearTimeout(timeout); };
  }, [isReturn, returnKey]);
  const remember = (event: MouseEvent<HTMLElement>) => {
    if (!returnKey || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    const href = link?.getAttribute('href');
    if (!href) return;
    reviewReturns.delete(returnKey);
    reviewReturns.set(returnKey, { href, scroll: window.scrollY, inActivity: !!link?.closest('.planner-review-activity-panel dialog'),
      month: link?.closest<HTMLElement>('[data-activity-month]')?.dataset.activityMonth });
    if (reviewReturns.size > 20) {
      const oldest = reviewReturns.keys().next();
      if (!oldest.done) reviewReturns.delete(oldest.value);
    }
  };
  const today = useLocalCalendarDate();
  const [params, setParams] = useSearchParams();
  const [initialDate] = useState(today);
  const period = reviewPeriod(params.get('period'));
  const requested = params.get('date') ?? '';
  const anchor = isPlannerCalendarDate(requested) ? requested : period === 'daily' ? today : initialDate;
  const start = reviewStart(period, anchor);
  const end = reviewEnd(period, start);
  const previous = shiftReview(period, start, -1);
  const next = shiftReview(period, start, 1);
  const select = (value: ReviewPeriod, date?: string) => setParams(reviewLink(value, date).search);
  const unit = reviewPeriods[period];
  const writeupOpen = params.get('writeup') === '1';
  return <section ref={container} onClickCapture={remember} className="planner-review" aria-labelledby="planner-review-title">
    <header className="planner-panel">
      <h2 id="planner-review-title" tabIndex={-1}>Planner review</h2>
      <p>See what happened in the selected period, then write your reflection.</p>
      <div className="planner-review-controls">
        <label>Review period <select value={period} onChange={event => {
          const chosen = reviewPeriod(event.target.value);
          select(chosen, isPlannerCalendarDate(requested) ? requested : chosen === 'daily' ? undefined : anchor);
        }}>
          {Object.entries(reviewPeriods).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select></label>
        <div className="planner-add-actions">
          <button type="button" className="btn-secondary" disabled={!isPlannerCalendarDate(previous)}
            onClick={() => select(period, previous)}>Previous {unit.toLowerCase()}</button>
          <button type="button" className="btn-secondary" disabled={!isPlannerCalendarDate(next)}
            onClick={() => select(period, next)}>Next {unit.toLowerCase()}</button>
          {start !== reviewStart(period, today) && <button type="button" className="btn-secondary"
            onClick={() => select(period, period === 'daily' ? undefined : today)}>Current {unit.toLowerCase()}</button>}
        </div>
        <GoToReviewDate key={`${period}:${anchor}`} anchor={anchor} onDate={date => select(period, date)} />
      </div>
    </header>
    {period === 'daily' ? <DayReview date={start} today={today} />
      : <LongerReview key={`${period}:${start}`} period={period} start={start} end={end} today={today}
        returnMonth={isReturn && returnKey ? reviewReturns.get(returnKey)?.month : undefined} />}
    {period === 'yearly' && <Suspense fallback={<p role="status">Loading year-end reflection…</p>}>
      <PlannerYearEndReview key={`${userId}:${start}`} start={start} end={end} />
    </Suspense>}
    <ReviewWriting key={`${userId}:${period}:${start}`} period={period} start={start} end={end}
      open={writeupOpen} onOpen={open => setParams(reviewLink(period, anchor, open).search, { preventScrollReset: true })} />
  </section>;
}

function ReviewWriting({ period, start, end, open, onOpen }: {
  period: ReviewPeriod; start: string; end: string; open: boolean; onOpen: (open: boolean) => void;
}) {
  const [history, setHistory] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
  <section className="planner-review-writing planner-panel" aria-labelledby="planner-review-writing">
    <div className="planner-review-heading">
      <h3 id="planner-review-writing">Review write-up</h3>
      <ReviewGuideButton period={period} />
    </div>
    <p>Fill in the prompts and the date you actually did the review. Edits save to Journal.</p>
    <p>{period === 'yearly' ? 'The annual review uses reflection prompts, without a numeric scorecard.'
      : period === 'daily' || period === 'weekly' ? 'Mark each life area in the write-up scorecard.'
      : 'Use the 1–5 scorecard in the write-up to rate each life area with evidence.'}</p>
    {!open ? <button type="button" className="btn-secondary" ref={trigger} onClick={() => onOpen(true)}>Open review write-up</button>
      : <Suspense fallback={<p role="status">Loading review write-up...</p>}>
        <PlannerReviewWriteup period={period} start={start} end={end} onClose={() => {
          onOpen(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }} />
      </Suspense>}
  </section>
  <details className="planner-panel planner-disclosure" onToggle={event => setHistory(event.currentTarget.open)}>
    <summary>Review records for this cadence</summary>
    {history && <ReviewRecords period={period} />}
  </details>
  </>;
}

function ReviewRecords({ period }: { period: ReviewPeriod }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const [page, setPage] = useState(1);
  const records = useQuery({
    queryKey: ['journal', userId, 'review-history', period, page],
    queryFn: ({ signal }) => journalApi.reviewHistory(period, page, signal),
  });
  if (records.isError) return <ErrorMessage message="Could not load saved reviews." onRetry={() => void records.refetch()} />;
  if (records.isPending) return <p role="status">Loading saved reviews...</p>;
  return <>
    {records.data.rows.length === 0 ? <p>No saved reviews on this page.</p> : <ul className="planner-review-list">
      {records.data.rows.map(row => {
        const date = row.id.slice(-8).replace(/^(.{4})(.{2})(.{2})$/, '$1-$2-$3');
        if (!isPlannerCalendarDate(date)) return null;
        return <li key={row.id}><Link to={reviewLink(period, date, true)}>{journalTitle(row)}</Link>
          {' · '}Period starts <time dateTime={date}>{displayDate(date)}</time></li>;
      })}
    </ul>}
    {(page > 1 || records.data.more) && <nav className="planner-add-actions" aria-label="Saved review pages">
      {page > 1 && <button type="button" className="btn-secondary" onClick={() => setPage(page - 1)}>Newer reviews</button>}
      {records.data.more && page < 10000 && <button type="button" className="btn-secondary" onClick={() => setPage(page + 1)}>Older reviews</button>}
    </nav>}
  </>;
}

function GoToReviewDate({ anchor, onDate }: { anchor: string; onDate: (date: string) => void }) {
  const [date, setDate] = useState(anchor);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isPlannerCalendarDate(date)) onDate(date);
  };
  return <form className="planner-add-actions" onSubmit={submit}>
    <label>Go to review date <input type="date" min="1900-01-01" max="9998-12-31" required value={date}
      onChange={event => setDate(event.target.value)} /></label>
    <button className="btn-secondary" type="submit">Go</button>
  </form>;
}

function DayReview({ date, today }: { date: string; today: string }) {
  const daily = useDailyActivity(date);
  const actions = useDailyActivityActions();
  const { tasks, todos, habits } = daily;
  return <>
    <ReviewProgress period="daily" start={date} end={date}>
      <ReviewMetric label="Dated tasks" progress={tasks.isSuccess && todos.isSuccess
        ? { completed: daily.tasksDone, total: daily.todayTasks.length } : undefined} failed={tasks.isError || todos.isError} />
      <ReviewMetric label="Habit occurrences" progress={habits.isSuccess
        ? { completed: daily.habitsDone, total: daily.checkIns.length } : undefined} failed={habits.isError}
        skipped={daily.checkIns.length - daily.habitsDue} />
    </ReviewProgress>
    <ActivityDetails start={date} end={date}>
      {date !== today && <p>Guided actions are only available for the current day.</p>}
      <h4>Dated tasks</h4>
      {(tasks.isError || todos.isError) && <ErrorMessage message="Could not load dated tasks."
        onRetry={() => { if (tasks.isError) void tasks.refetch(); if (todos.isError) void todos.refetch(); }} />}
      {(tasks.isPending || todos.isPending) && <p role="status">Loading dated tasks…</p>}
      {tasks.isSuccess && todos.isSuccess && <>
        <p>Dated tasks: {daily.tasksDone} of {daily.todayTasks.length} completed.</p>
        {daily.todayTasks.length ? <ul className="planner-review-list" aria-label="Dated tasks">
          {daily.todayTasks.map(({ task, period }) => <li key={task.id}>
            <Link to={plannerTaskLink(task, period, date)}>{task.title}</Link> · {task.completed_at ? 'Completed' : 'Open'}
          </li>)}
        </ul> : <p>No dated tasks.</p>}
      </>}
      <h4>Habits</h4>
      {habits.isPending && <p role="status">Loading habits…</p>}
      {habits.isError && <ErrorMessage message="Could not load habit check-ins." onRetry={() => void habits.refetch()} />}
      {habits.isSuccess && <>
        <p>Habit occurrences: {daily.habitsDone} of {daily.checkIns.length} completed;
          {' '}{daily.checkIns.length - daily.habitsDue} skipped.</p>
        {daily.checkIns.length ? <ul className="planner-review-list" aria-label="Habits">
          {daily.checkIns.map(({ habit, done, skipped, log }) => <li key={habit.id}>
            <Link to={plannerHabitHistoryLink(habit.id, date)}>{habit.name}</Link>
            {' · '}{done ? 'Completed' : skipped ? 'Skipped' : log?.status === 'partial' ? 'Partial' : 'Not checked in'}
          </li>)}
        </ul> : <p>No habits scheduled.</p>}
      </>}
    </ActivityDetails>
    <PlannerDayReview date={date} today={today} daily={daily} disabled={actions.busy} />
  </>;
}

function ReviewProgress({ period, start, end, children }: {
  period: ReviewPeriod; start: string; end: string; children: React.ReactNode;
}) {
  return <section className="planner-panel planner-panel-accent" aria-labelledby="planner-review-progress">
    <h3 id="planner-review-progress">Activity progress</h3>
    <p role="status">{reviewPeriods[period]}: <time dateTime={start}>{displayDate(start)}</time>
      {start !== end && <> through <time dateTime={end}>{displayDate(end)}</time></>}</p>
    <div className="planner-review-metrics">{children}</div>
  </section>;
}

function ReviewMetric({ label, progress, failed, skipped }: {
  label: string; progress?: Progress; failed: boolean; skipped?: number;
}) {
  return <div className="planner-review-metric">
    <h4>{label}</h4>
    {progress ? <>
      <p>{progress.total ? `${progress.completed} of ${progress.total} completed` : 'None in this period'}
        {Boolean(skipped) && ` · ${skipped} skipped`}</p>
      {progress.total > 0 && <progress value={progress.completed} max={progress.total} aria-label={`${label} completed`} />}
    </> : <p>{failed ? 'Unavailable. See Tasks and habits for details.' : 'Loading…'}</p>}
  </div>;
}

function ActivityDetails({ start, end, children }: { start: string; end: string; children: React.ReactNode }) {
  return <div className="planner-review-activity-panel">
    <DetailPanel title="Tasks and habits" triggerId={activityTriggerId} triggerClassName="btn-secondary planner-review-activity"
      trigger={<><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="m3 6 2 2 4-4m-6 9 2 2 4-4m-6 9 2 2 4-4M12 6h9m-9 7h9m-9 7h9" />
      </svg> Tasks and habits</>}>
      {() => <><p>{displayDate(start)}{start !== end && ` through ${displayDate(end)}`}</p>{children}</>}
    </DetailPanel>
  </div>;
}

type PeriodBounds = { start: string; end: string; today: string; returnMonth?: string };

function LongerReview({ period, start, end, today, returnMonth }: PeriodBounds & { period: LongerReviewPeriod }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const query = useQuery({
    queryKey: ['planner-tasks', 'period-review', userId, period, start],
    queryFn: async ({ signal }) => (await api.get<PeriodReview>('/planner-tasks/period-review', {
      signal, params: { period, date: start },
    })).data,
  });
  const items = query.isSuccess ? query.data.items : undefined;
  const habits = useHabits();
  const habitProgress = useMemo(() => habits.data && habitReviewProgress(habits.data, start, end, today),
    [habits.data, start, end, today]);
  const unit = reviewPeriods[period].toLowerCase();
  const audit = new URLSearchParams({ year: start.slice(0, 4), auditQuarter: format(parseISO(start), "'Q'Q") });
  return <>
    <ReviewProgress period={period} start={start} end={end}>
      <ReviewMetric label="Plan items" progress={items && { completed: items.filter(item => item.completed_at).length, total: items.length }}
        failed={query.isError} />
      <ReviewMetric label="Dated tasks" progress={query.isSuccess ? query.data.dated : undefined} failed={query.isError} />
      <ReviewMetric label="Habit occurrences" progress={habitProgress} failed={habits.isError} skipped={habitProgress?.skipped} />
    </ReviewProgress>
    {period === 'quarterly' && <p>For reflection and commitments, <Link to={`/dashboard/quarterly-audit?${audit}`}>open the matching Quarterly audit</Link>.</p>}
    {period === 'yearly' && <p>My goals are reviewed on their own. <Link to={`${plannerPaths.today}?view=goals&year=${start.slice(0, 4)}`}>Open My goals</Link>.</p>}
    <PlannerPeriodReviewActions period={period} date={start} tasks={items ?? []} ready={query.isSuccess} />
    <ActivityDetails start={start} end={end}>
      <section aria-label="Plan items">
        <h4>Plan items</h4>
        {query.isPending && <p role="status">Loading {unit} review…</p>}
        {query.isError && <ErrorMessage message="Could not load plan items or dated task progress." onRetry={() => void query.refetch()} />}
        {items && <>
          <p>{items.filter(item => item.completed_at).length} of {items.length} plan items completed.</p>
          {items.length > 0 ? <ul className="planner-review-list">
            {items.map(item => <li key={item.id}><Link to={{ pathname: plannerPaths.tasks,
              search: new URLSearchParams({ view: period, date: start, task: item.id }).toString() }}>{item.title}</Link>
              {' · '}{item.completed_at ? 'Completed' : 'Open'}</li>)}
          </ul> : <p>No plan items for this {unit}.</p>}
        </>}
      </section>
      <section aria-label="Dated activity">
        <h4>Dated tasks</h4>
        {query.isSuccess && <p>Dated tasks: {query.data.dated.completed} of {query.data.dated.total} completed.</p>}
        <DatedTasks period={period} start={start} end={end} returnMonth={returnMonth} />
      </section>
      <ReviewHabits start={start} habits={habits} progress={habitProgress} />
      {(period === 'monthly' || period === 'yearly') && <section aria-label={period === 'monthly' ? 'Weekly plan progress' : 'Quarterly plan progress'}>
        <h4>{period === 'monthly' ? 'Weekly plan progress' : 'Quarterly plan progress'}</h4>
        {period === 'monthly' && <p>Weeks are grouped by the Monday on which they start.</p>}
        {query.isSuccess && <ul className="planner-review-list">
          {query.data.breakdown.map(({ date, total, completed }) => {
            const child = period === 'monthly' ? 'weekly' : 'quarterly';
            return <li key={date}><Link to={reviewLink(child, date)}>{period === 'monthly' ? `Week of ${displayDate(date)}`
              : format(parseISO(date), "'Q'Q yyyy")}</Link> · {completed} of {total} plan items completed</li>;
          })}
        </ul>}
      </section>}
    </ActivityDetails>
  </>;
}

function DatedTasks({ period, start, end, returnMonth }: Omit<PeriodBounds, 'today'> & { period: LongerReviewPeriod }) {
  const monthlyPages = period === 'quarterly' || period === 'yearly';
  const [month, setMonth] = useState(returnMonth ?? start);
  const next = reviewDateKey(addMonths(startOfMonth(parseISO(month)), 1));
  const prior = reviewDateKey(addMonths(startOfMonth(parseISO(month)), -1));
  const monthEnd = reviewDateKey(endOfMonth(parseISO(month)));
  const to = monthlyPages && monthEnd < end ? monthEnd : end;
  const tasks = useCalendarTasks(month, to, true);
  const rows = tasks.data?.flatMap(task => {
    const date = task.period === 'daily' ? task.starts_on : task.period === 'todo' ? task.due_on : null;
    return date && date >= month && date <= to ? [{ task, date }] : [];
  }) ?? [];
  return <div data-activity-month={month}>
    {monthlyPages && <div className="planner-add-actions">
      <button type="button" className="btn-secondary" disabled={prior < start} onClick={() => setMonth(prior)}>Previous activity month</button>
      <strong>{format(parseISO(month), 'MMMM yyyy')}</strong>
      <button type="button" className="btn-secondary" disabled={next > end} onClick={() => setMonth(next)}>Next activity month</button>
    </div>}
    {tasks.isPending && <p role="status">Loading dated tasks…</p>}
    {tasks.isError && <ErrorMessage message="Could not load dated tasks." onRetry={() => void tasks.refetch()} />}
    {tasks.isSuccess && (rows.length ? <ul className="planner-review-list" aria-label="Dated tasks">
      {rows.map(({ task, date }) => <li key={task.id}>
        <Link to={plannerTaskLink(task, task.period === 'daily' ? 'daily' : 'todo', date)}>{task.title}</Link>
        {' · '}<time dateTime={date}>{displayDate(date)}</time> · {task.completed_at ? 'Completed' : 'Open'}
      </li>)}
    </ul> : <p>No dated tasks in this range.</p>)}
    <Link to={`${plannerPaths.calendar}?date=${month}`}>Open Calendar at {displayDate(month)}</Link>
  </div>;
}

function ReviewHabits({ start, habits, progress }: {
  start: string; habits: ReturnType<typeof useHabits>; progress?: ReturnType<typeof habitReviewProgress>;
}) {
  return <section aria-label="Habit progress">
    <h4>Habits</h4>
    {habits.isPending && <p role="status">Loading habit progress…</p>}
    {habits.isError && <ErrorMessage message="Could not load habit progress." onRetry={() => void habits.refetch()} />}
    {progress && <>
      <p>Habit occurrences: {progress.completed} of {progress.total} completed; {progress.skipped} skipped.</p>
      {progress.rows.length ? <ul className="planner-review-list" aria-label="Habits">
        {progress.rows.map(({ habit, completed, total, skipped }) => <li key={habit.id}>
          <Link to={plannerHabitHistoryLink(habit.id, start)}>{habit.name}</Link>
          {' · '}{completed} of {total} completed{skipped > 0 && `; ${skipped} skipped`}
        </li>)}
      </ul> : <p>No habits scheduled in this period.</p>}
    </>}
  </section>;
}
