import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { addDays, format, parseISO } from 'date-fns';
import api from '../services/api';
import type { Task } from '../hooks/usePlannerTasks';
import type { HabitLog } from '../utils/habitSchedule';
import { isPlannerCalendarDate } from '../utils/planner';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import './PlannerQuickActions.css';

export function TaskReschedule({ task, date, disabled, onSaved }: {
  task: Task; date: string; disabled?: boolean; onSaved: (message: string) => void;
}) {
  const client = useQueryClient();
  const [next, setNext] = useState('');
  const earliest = format(addDays(parseISO(date), 1), 'yyyy-MM-dd');
  const valid = isPlannerCalendarDate(next) && next > date;
  const save = useMutation({
    mutationFn: ({ to }: { to: string; close: () => void }) => api.patch(`/planner-tasks/${task.id}/reschedule`, {
      from: date, to, ...(task.review_version ? { expected_review: task.review_version } : {}),
    }),
    onSuccess: (_response, { to, close }) => {
      close();
      onSaved(`Rescheduled ${task.title} to ${format(parseISO(to), 'MMM d, yyyy')}.`);
      return client.invalidateQueries({ queryKey: ['planner-tasks'] });
    },
  });
  if (!isPlannerCalendarDate(earliest) || task.completed_at || task.repeat_rule || task.repeat_ended) return null;
  return <DetailPanel centered title={`Reschedule ${task.title}`} trigger="Reschedule" triggerClassName="btn-secondary planner-quick-button"
    triggerLabel={`Reschedule ${task.title}`} disabled={disabled || save.isPending} onOpen={() => { setNext(earliest); save.reset(); }}>
    {close => <form className="planner-quick-form" onSubmit={event => {
      event.preventDefault();
      if (valid && !save.isPending) save.mutate({ to: next, close });
    }}>
      <p>Choose a later date. The task will move, not be copied.</p>
      <label>New date <input type="date" min={earliest} max="9998-12-31" required disabled={save.isPending}
        value={next} onChange={event => setNext(event.target.value)} /></label>
      {save.isError && <ErrorMessage message="Could not reschedule this task. It may have changed. Refresh the plan and try again." />}
      <button type="submit" className="btn-primary" disabled={!valid || save.isPending}>Save new date</button>
    </form>}
  </DetailPanel>;
}

export function HabitQuickCheckIn({ name, date, status, disabled, onSave }: {
  name: string; date: string; status?: HabitLog['status']; disabled: boolean; onSave: (status: HabitLog['status']) => void;
}) {
  const [next, setNext] = useState<HabitLog['status']>('completed');
  return <DetailPanel centered title={`Log check-in: ${name}`} trigger="Log check-in" triggerClassName="btn-secondary planner-quick-button"
    triggerLabel={`Log check-in for ${name}`} disabled={disabled} onOpen={() => setNext(status ?? 'completed')}>
    {close => <form className="planner-quick-form" onSubmit={event => {
      event.preventDefault();
      if (disabled || next === status) return;
      close();
      onSave(next);
    }}>
      <p>For <time dateTime={date}>{format(parseISO(date), 'EEEE, MMM d, yyyy')}</time>.</p>
      <label>Status <select value={next} disabled={disabled} onChange={event => setNext(event.target.value as HabitLog['status'])}>
        <option value="completed">Completed</option>
        <option value="partial">Partial</option>
        <option value="not_today">Skipped</option>
        <option value="not_completed">Not completed</option>
      </select></label>
      <button type="submit" className="btn-primary" disabled={disabled || next === status}>Save check-in</button>
    </form>}
  </DetailPanel>;
}
