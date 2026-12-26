import { useState } from 'react';
import { useQuery, useQueries } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import { commitmentPath, commitmentRecordPath, type CommitmentAction } from '../components/QuarterlyCommitmentAction';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { usePlannerTasks } from '../hooks/usePlannerTasks';
import { financeMoney } from '../utils/finance';
import { plannerPaths } from '../utils/planner';

type SourceGoal = { id: string; title: string; status: string; target_date?: string | null;
  unit?: string };
type SavingsGoal = Omit<SourceGoal, 'title'> & { name: string; current_amount: string; target_amount: string; currency: string };
type FinancePlan = SourceGoal & { plan_type: string; current_amount: string | null; target_amount: string };
type HealthGoal = SourceGoal & { current_value?: number | null; target_value?: number | null };
type Area = 'Finance' | 'Employment' | 'Health' | 'Planner';
type Goal = { path: string; title: string; area: Area; detail: string; complete: boolean; atRisk?: boolean; commitment?: string };
const areas = ['Finance', 'Employment', 'Health', 'Planner'] as const;

export default function PlannerGoals() {
  const today = useLocalCalendarDate();
  const year = Number(today.slice(0, 4));
  const quarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  const [area, setArea] = useState<Area | ''>('');
  const savings = useQuery({ queryKey: ['savings-goals'], queryFn: ({ signal }) =>
    api.get<SavingsGoal[]>('/savings-goals', { signal }).then(response => response.data) });
  const plans = useQuery({ queryKey: ['financial-plans'], queryFn: ({ signal }) =>
    api.get<FinancePlan[]>('/financial-plans', { signal }).then(response => response.data) });
  const career = useQuery({ queryKey: ['career-goals'], queryFn: ({ signal }) =>
    api.get<SourceGoal[]>('/career-goals', { signal }).then(response => response.data) });
  const health = useQuery({ queryKey: ['health-goals', today, 'overview'], queryFn: ({ signal }) =>
    api.get<HealthGoal[]>('/health-goals', { params: { date: today }, signal }).then(response => response.data) });
  const resolutions = usePlannerTasks('resolution', today);
  const commitments = useQueries({ queries: [`Q${quarter}/${year}`, quarter === 1 ? `Q4/${year - 1}` : `Q${quarter - 1}/${year}`].map(period => ({
    queryKey: ['commitment-actions', period],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<CommitmentAction[]>(`${commitmentPath}/${period}`, { signal }).then(response => response.data),
  })) });
  const goals = new Map<string, Goal>();
  const risk = (goal: SourceGoal) => goal.status === 'active' && Boolean(goal.target_date && goal.target_date.slice(0, 10) < today);
  for (const goal of savings.data ?? []) goals.set(`savings_goal:${goal.id}`, {
    path: `/dashboard/finance?view=goals&goal=${encodeURIComponent(goal.id)}&goalType=savings`, title: goal.name,
    area: 'Finance', detail: `Saved: ${financeMoney(goal.currency, goal.current_amount)} of ${financeMoney(goal.currency, goal.target_amount)} · ${goal.status}`,
    complete: goal.status === 'completed', atRisk: risk({ ...goal, title: goal.name }),
  });
  for (const plan of plans.data ?? []) {
    if (plan.status === 'cancelled') continue;
    const progress = plan.current_amount === null ? 'Not recorded' : financeMoney('USD', plan.current_amount);
    goals.set(`financial_plan:${plan.id}`, {
      path: `/dashboard/finance?view=goals&goal=${encodeURIComponent(plan.id)}&goalType=plan`, title: plan.title,
      area: 'Finance', detail: `${plan.plan_type === 'debt_payoff' ? 'Paid down' : 'Recorded progress'}: ${progress} of ${financeMoney('USD', plan.target_amount)} · ${plan.status}`,
      complete: plan.status === 'completed', atRisk: risk(plan),
    });
  }
  for (const goal of career.data ?? []) goals.set(`career_goal:${goal.id}`, {
    path: `/dashboard/employment?view=goals&record=${encodeURIComponent(goal.id)}`, title: goal.title,
    area: 'Employment', detail: `${goal.target_date ? `Target ${goal.target_date.slice(0, 10)} · ` : ''}${goal.status}`,
    complete: goal.status === 'completed', atRisk: risk(goal),
  });
  for (const goal of health.data ?? []) goals.set(`health_goal:${goal.id}`, {
    path: `/dashboard/health?view=goals&goal=${encodeURIComponent(goal.id)}`, title: goal.title,
    area: 'Health', detail: goal.current_value != null && goal.target_value != null
      ? `${goal.current_value} of ${goal.target_value}${goal.unit ? ` ${goal.unit}` : ''} · ${goal.status}`
      : `${goal.target_date ? `Target ${goal.target_date.slice(0, 10)} · ` : ''}${goal.status}`,
    complete: goal.status === 'completed', atRisk: risk(goal),
  });
  for (const task of resolutions.data ?? []) goals.set(`task:${task.id}`, {
    path: `${plannerPaths.tasks}?view=resolution&task=${encodeURIComponent(task.id)}`, title: task.title, area: 'Planner',
    detail: task.completed_at ? 'Complete' : task.due_on ? `Due ${task.due_on}` : 'Open resolution', complete: Boolean(task.completed_at),
    atRisk: !task.completed_at && Boolean(task.due_on && task.due_on < today),
  });
  for (const query of commitments) for (const action of query.data ?? []) {
    const key = `${action.destination}:${action.record_id}`;
    const goal = goals.get(key);
    if (goal) goal.commitment ??= action.commitment;
    else if (action.title) goals.set(key, {
      path: commitmentRecordPath(action), title: action.title, commitment: action.commitment,
      area: action.destination === 'career_goal' ? 'Employment' : action.destination === 'savings_goal' ? 'Finance' : 'Planner',
      detail: action.progress ?? 'Linked action', complete: action.progress?.toLowerCase().startsWith('complete') ?? false,
    });
  }
  const sources = [savings, plans, career, health, resolutions, ...commitments];
  const namedSources = [
    { label: 'savings goals', query: savings }, { label: 'financial plans', query: plans },
    { label: 'employment goals', query: career }, { label: 'health goals', query: health },
    { label: 'resolutions', query: resolutions },
    ...commitments.map((query, index) => ({ label: `${index ? 'previous' : 'current'} quarter Audit commitments`, query })),
  ];
  const visible = [...goals.values()].filter(goal => !area || goal.area === area);
  const pastTarget = visible.filter(goal => !goal.complete && goal.atRisk);
  const active = visible.filter(goal => !goal.complete && !goal.atRisk);
  const completed = visible.filter(goal => goal.complete);
  const render = (rows: Goal[]) => <ul className="dashboard-card-list">{rows.map(goal => <li key={goal.path}>
    <Link to={goal.path}>{goal.title}</Link>
    <p>{goal.area} · {goal.detail}{goal.atRisk ? ' · Past target' : ''}</p>
    {goal.commitment && <p>Audit commitment: {goal.commitment}</p>}
  </li>)}</ul>;
  return <section className="planner-goals planner-view-stack" aria-labelledby="planner-goals-title">
    <header className="planner-panel">
    <h2 id="planner-goals-title">My Goals</h2>
    <p>View goals and recent audit commitments together. Open a record to edit it in its own module.</p>
    <label>Area <select value={area} onChange={event => setArea(event.target.value as Area | '')}>
      <option value="">All areas</option>{areas.map(item => <option key={item}>{item}</option>)}
    </select></label>
    </header>
    {sources.some(query => query.isPending) && <p role="status">Loading goal sources…</p>}
    {namedSources.filter(({ query }) => query.isError).map(({ label, query }) => <ErrorMessage key={label}
      message={`Could not load ${label}. Available goals are shown.`} retryLabel={`Retry ${label}`}
      retrying={query.isFetching} onRetry={() => void query.refetch()} />)}
    {visible.length > 0 ? <>
      {pastTarget.length > 0 && <section className="planner-panel" aria-labelledby="planner-goals-past">
        <h3 id="planner-goals-past">Past target ({pastTarget.length})</h3>{render(pastTarget)}
      </section>}
      {active.length > 0 && <section className="planner-panel planner-panel-accent" aria-labelledby="planner-goals-active">
        <h3 id="planner-goals-active">Active goals ({active.length})</h3>{render(active)}
      </section>}
      {completed.length > 0 && <details className="planner-panel planner-disclosure">
        <summary>Completed ({completed.length})</summary>{render(completed)}
      </details>}
    </> : sources.every(query => query.isSuccess) && <p>No goals or linked commitments in this area.</p>}
  </section>;
}
