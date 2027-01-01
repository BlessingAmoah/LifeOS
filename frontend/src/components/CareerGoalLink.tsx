import { forwardRef, type SelectHTMLAttributes } from 'react';
import { useQuery } from '@tanstack/react-query';
import { careerGoalsQuery } from '../pages/CareerGoals';

// A record can count toward one career goal's quarterly milestones in My goals.
export const CareerGoalSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { current?: string | null }>(
  function CareerGoalSelect({ current, ...props }, ref) {
    const goals = useQuery(careerGoalsQuery);
    const options = (goals.data ?? []).filter(goal => goal.status !== 'abandoned' || goal.id === current)
      .map(goal => ({ id: goal.id, title: goal.title }));
    // Keep the saved link selectable while goals load so the form value is not reset.
    if (current && !options.some(goal => goal.id === current)) {
      options.push({ id: current, title: goals.isPending ? 'Loading goal…' : 'Unavailable goal' });
    }
    return <label>Counts toward goal
      <select ref={ref} {...props}>
        {[{ id: '', title: 'No goal' }, ...options].map(goal => <option key={goal.id || 'none'} value={goal.id}>{goal.title}</option>)}
      </select>
    </label>;
  });

export function CareerGoalChip({ id }: { id: string | null | undefined }) {
  const goals = useQuery({ ...careerGoalsQuery, enabled: !!id });
  const goal = id ? goals.data?.find(row => row.id === id) : undefined;
  if (!goal) return null;
  return <span className="career-goal-link-chip" title="Counts toward this career goal">
    <span aria-hidden="true">◎ </span><span className="visually-hidden">Counts toward goal: </span>{goal.title}
  </span>;
}
