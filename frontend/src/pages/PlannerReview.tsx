import { useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import ErrorMessage from '../components/ErrorMessage';
import PlannerDayReview, { PlannerPeriodReviewActions } from '../components/PlannerDayReview';
import { useDailyActivity } from '../hooks/useDailyActivity';
import { useDailyActivityActions } from '../components/DailyActivityFeedback';
import { useHabits } from '../hooks/useHabits';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import type { Task } from '../hooks/usePlannerTasks';
import { isPlannerCalendarDate, plannerPaths, plannerTaskLink } from '../utils/planner';
import { habitReviewProgress, reviewEnd, reviewLink, reviewPeriod, reviewPeriods, reviewStart, shiftReview,
  type LongerReviewPeriod, type ReviewPeriod } from '../utils/plannerReview';

type Progress = { total: number; completed: number };
type PeriodReview = { items: Task[]; dated: Progress; breakdown: (Progress & { date: string })[] };
const displayDate = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const reviewReturns = new Map<string, { href: string; scroll: number }>();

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
    const restore = (fallback = false) => {
      const link = [...root.querySelectorAll('a[href]')].find(item => item.getAttribute('href') === snapshot.href) as HTMLAnchorElement | undefined;
      if (!link && !fallback) return false;
      (link ?? root.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true });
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
    const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : null;
    if (!href) return;
    reviewReturns.delete(returnKey);
    reviewReturns.set(returnKey, { href, scroll: window.scrollY });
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
  return <section ref={container} onClickCapture={remember} className="planner-review" aria-labelledby="planner-review-title">
    <header>
      <h2 id="planner-review-title" tabIndex={-1}>Planner review</h2>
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
      <p role="status">{unit}: <time dateTime={start}>{displayDate(start)}</time>
        {start !== end && <> through <time dateTime={end}>{displayDate(end)}</time></>}</p>
    </header>
    {period === 'daily' ? <DayReview date={start} today={today} />
      : <LongerReview key={`${period}:${start}`} period={period} start={start} end={end} today={today} />}
  </section>;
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
    {date !== today && <p>Past and future day reviews are read-only. Go to the current day to use guided actions.</p>}
    {(tasks.isError || todos.isError) && <ErrorMessage message="Could not load dated tasks."
      onRetry={() => { if (tasks.isError) void tasks.refetch(); if (todos.isError) void todos.refetch(); }} />}
    {habits.isError && <ErrorMessage message="Could not load habit check-ins." onRetry={() => void habits.refetch()} />}
    {(tasks.isPending || todos.isPending || habits.isPending) && <p role="status">Loading day review…</p>}
    {tasks.isSuccess && todos.isSuccess && <>
      <p>Dated tasks: {daily.tasksDone} of {daily.todayTasks.length} completed.</p>
      {daily.todayTasks.length > 0 && <ul className="planner-review-list" aria-label="Dated tasks">
        {daily.todayTasks.map(({ task, period }) => <li key={task.id}>
          <Link to={plannerTaskLink(task, period, date)}>{task.title}</Link> · {task.completed_at ? 'Completed' : 'Open'}
        </li>)}
      </ul>}
    </>}
    {habits.isSuccess && <p>Habit occurrences: {daily.habitsDone} of {daily.checkIns.length} completed;
      {' '}{daily.checkIns.length - daily.habitsDue} skipped.</p>}
    <PlannerDayReview date={date} today={today} daily={daily} disabled={actions.busy} />
  </>;
}

function LongerReview({ period, start, end, today }: { period: LongerReviewPeriod; start: string; end: string; today: string }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const query = useQuery({
    queryKey: ['planner-tasks', 'period-review', userId, period, start],
    queryFn: async ({ signal }) => (await api.get<PeriodReview>('/planner-tasks/period-review', {
      signal, params: { period, date: start },
    })).data,
  });
  const habits = useHabits();
  const habitProgress = useMemo(() => habits.data && habitReviewProgress(habits.data, start, end, today), [habits.data, start, end, today]);
  const items = query.isSuccess ? query.data.items : undefined;
  const unit = reviewPeriods[period].toLowerCase();
  const audit = new URLSearchParams({ year: start.slice(0, 4), auditQuarter: format(parseISO(start), "'Q'Q") });
  return <>
    {period === 'quarterly' && <p>For reflection and commitments, <Link to={`/dashboard/quarterly-audit?${audit}`}>open the matching Quarterly Audit</Link>.</p>}
    {period === 'yearly' && <p>Resolutions are separate. <Link to={`${plannerPaths.tasks}?view=resolution`}>Open Resolutions</Link>.</p>}
    <section aria-label="Plan items">
      <h3>Plan items</h3>
      {query.isPending && <p role="status">Loading {unit} review…</p>}
      {query.isError && <ErrorMessage message="Could not load plan items or dated task progress." onRetry={() => void query.refetch()} />}
      <PlannerPeriodReviewActions period={period} date={start} tasks={query.data?.items ?? []} ready={query.isSuccess} />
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
      <h3>Dated activity</h3>
      <p>Daily tasks, dated to-dos, repeating tasks, and habits are counted separately from plan items.</p>
      {query.isSuccess && <p>Dated tasks: {query.data.dated.completed} of {query.data.dated.total} completed.</p>}
      {habits.isPending && <p role="status">Loading habit progress…</p>}
      {habits.isError && <ErrorMessage message="Could not load habit progress." onRetry={() => void habits.refetch()} />}
      {habits.isSuccess && habitProgress && <p>Habit occurrences: {habitProgress.completed} of {habitProgress.total} completed;
        {' '}{habitProgress.skipped} skipped.</p>}
      <Link to={`${plannerPaths.calendar}?date=${start}`}>Open Calendar at {displayDate(start)}</Link>
    </section>
    {(period === 'monthly' || period === 'yearly') && <section aria-label={period === 'monthly' ? 'Weekly plan progress' : 'Quarterly plan progress'}>
      <h3>{period === 'monthly' ? 'Weekly plan progress' : 'Quarterly plan progress'}</h3>
      {period === 'monthly' && <p>Weeks are grouped by the Monday on which they start.</p>}
      {query.isSuccess && <ul className="planner-review-list">
        {query.data.breakdown.map(({ date, total, completed }) => {
          const child = period === 'monthly' ? 'weekly' : 'quarterly';
          return <li key={date}><Link to={reviewLink(child, date)}>{period === 'monthly' ? `Week of ${displayDate(date)}`
            : format(parseISO(date), "'Q'Q yyyy")}</Link> · {completed} of {total} plan items completed</li>;
        })}
      </ul>}
    </section>}
  </>;
}
