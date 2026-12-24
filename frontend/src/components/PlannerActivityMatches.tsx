import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { plannerPaths } from '../utils/planner';

export type Match = {
  id: string; kind: 'task' | 'habit' | 'recurring task'; title: string; day: string | null;
  period: string | null; frequency: string | null; done: boolean;
};
type Request<T> = { title: string; submission: T; exclude?: string };
type Review<T> = { submission: T; matches: Match[]; unavailable?: boolean };

export function usePlannerActivityMatches<T>(proceed: (submission: T) => void) {
  const [review, setReview] = useState<Review<T>>();
  const lookup = useMutation({
    mutationFn: async ({ title, exclude }: Request<T>) => {
      const { data } = await api.get<Match[]>('/planner-activities/matches', { params: { title, exclude } });
      if (!Array.isArray(data)) throw new Error('Match check unavailable.');
      return data;
    },
  });
  const check = (request: Request<T>) => lookup.mutate(request, {
    onSuccess: (matches, data) => {
      if (matches.length) setReview({ submission: data.submission, matches });
      else proceed(data.submission);
    },
    onError: (_, data) => setReview({ submission: data.submission, matches: [], unavailable: true }),
  });
  const clear = () => { setReview(undefined); lookup.reset(); };
  return {
    review, check, clear, checking: lookup.isPending,
    confirm: () => { if (review) { clear(); proceed(review.submission); } },
    retry: () => { if (lookup.variables) { setReview(undefined); check(lookup.variables); } },
  };
}

function matchLink(match: Match) {
  if (match.kind === 'habit') return { pathname: plannerPaths.habits, search: `record=${match.id}` };
  if (match.kind === 'recurring task') return { pathname: plannerPaths.tasks, search: 'view=scheduled' };
  return {
    pathname: plannerPaths.tasks,
    search: new URLSearchParams({ view: match.period ?? 'todo', task: match.id, ...(match.day ? { date: match.day } : {}) }).toString(),
  };
}

const focusReview = (element: HTMLElement | null) => element?.focus();

export default function PlannerActivityMatches({ matches, unavailable, action, onConfirm, onBack, onRetry }: {
  matches: Match[]; unavailable?: boolean; action: 'Save' | 'Convert';
  onConfirm: () => void; onBack: () => void; onRetry: () => void;
}) {
  return <section className="planner-match-review" aria-label="Possible matches" tabIndex={-1} ref={focusReview}>
    {unavailable ? <p role="status">Could not check for existing activities.</p> : <>
      <p role="status">An activity with this name already exists. Review the matches before continuing.</p>
      <ul>
        {matches.map(match => <li key={`${match.kind}:${match.id}`}>
          <Link to={matchLink(match)} target="_blank" rel="noopener noreferrer">{match.title}</Link>
          {' · '}{match.kind}{match.frequency ? ` · ${match.frequency}` : ''}
          {match.day && <> · <time dateTime={match.day}>{match.day}</time></>}
          {match.done && ' · Completed'}
        </li>)}
      </ul>
    </>}
    <div className="planner-add-actions">
      {unavailable && <button type="button" className="btn-secondary" onClick={onRetry}>Retry match check</button>}
      <button type="button" className="btn-primary" onClick={onConfirm}>
        {unavailable ? `${action} without checking` : action === 'Save' ? 'Save separately' : 'Convert separately'}
      </button>
      <button type="button" className="btn-secondary" onClick={onBack}>Back to editing</button>
    </div>
  </section>;
}
