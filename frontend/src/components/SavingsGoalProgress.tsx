import { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { useQuery } from '@tanstack/react-query';
import type { FieldValues, Path, UseFormRegister, UseFormWatch } from 'react-hook-form';
import api from '../services/api';
import { financeErrorMessage, financeMoney } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import ShortHelp from './ShortHelp';

export interface SavingsGoalProgressForm {
  linked_account_id: string;
  progress_budget_category: string;
  progress_start_amount: number;
  progress_from: string;
}

export const emptySavingsGoalProgress: SavingsGoalProgressForm = {
  linked_account_id: '', progress_budget_category: '', progress_start_amount: 0, progress_from: '',
};

export const savingsGoalUpdatesAutomatically = (form: Pick<SavingsGoalProgressForm, 'linked_account_id' | 'progress_budget_category'>) =>
  !!(form.linked_account_id || form.progress_budget_category);

export const savingsGoalProgressPayload = (form: SavingsGoalProgressForm) => {
  const auto = savingsGoalUpdatesAutomatically(form);
  return {
    linked_account_id: form.linked_account_id || null,
    progress_budget_category: form.progress_budget_category || null,
    progress_start_amount: auto ? Number(form.progress_start_amount) || 0 : 0,
    progress_from: auto ? form.progress_from || null : null,
  };
};

interface GoalAccount { id: string; name: string; account_type: string; currency: string; institution_name: string | null; is_archived: boolean }
interface ProgressSources { budget_categories: { category: string; currency: string }[] }

export function SavingsGoalSourceFields<T extends FieldValues & SavingsGoalProgressForm>({ register, watch, currency, today }: {
  register: UseFormRegister<T>; watch: UseFormWatch<T>; currency: string; today: string;
}) {
  const field = (name: keyof SavingsGoalProgressForm) => name as Path<T>;
  const accounts = useQuery<GoalAccount[]>({
    queryKey: ['financial-accounts', false],
    queryFn: ({ signal }) => api.get('/financial-accounts', { signal }).then(response => response.data),
  });
  const sources = useQuery<ProgressSources>({
    queryKey: ['savings-goals', 'progress-sources'],
    queryFn: ({ signal }) => api.get('/savings-goals/progress-sources', { signal }).then(response => response.data),
  });
  const linked = watch(field('linked_account_id'));
  const auto = savingsGoalUpdatesAutomatically({ linked_account_id: linked, progress_budget_category: watch(field('progress_budget_category')) });
  const sameCurrency = (accounts.data ?? []).filter(account => account.currency === currency && !account.is_archived);
  const categories = (sources.data?.budget_categories ?? []).filter(row => row.currency === currency);
  return <>
    <div className="form-group">
      <label htmlFor="goal-linked-account">Linked account</label>
      <select id="goal-linked-account" {...register(field('linked_account_id'))} disabled={accounts.isPending}>
        <option value="">No linked account</option>
        {sameCurrency.map(account => <option key={account.id} value={account.id}>
          {account.name}{account.institution_name ? ` (${account.institution_name})` : ''}
        </option>)}
      </select>
      {accounts.isError && <small role="alert">{financeErrorMessage(accounts.error)}</small>}
      {!accounts.isPending && !sameCurrency.length && <small className="finance-muted">No {currency} accounts yet.</small>}
    </div>
    <fieldset className="form-group savings-goal-source">
      <legend>Progress</legend>
      <p className="savings-goal-auto-status"><span>{auto ? '⟳ Updates automatically' : 'Manual'}</span>
        <ShortHelp term="automatic savings progress">
          A goal with a linked account or Budget savings category updates itself. It adds Upcoming &quot;Mark as contributed&quot; records for the linked account and Budget › Savings entries in the chosen category. One contribution recorded in both within 3 days counts once.
        </ShortHelp>
      </p>
      <label htmlFor="goal-progress-category">Budget savings category</label>
      <select id="goal-progress-category" {...register(field('progress_budget_category'))} disabled={sources.isPending}>
        <option value="">{linked ? 'Linked account only' : 'None'}</option>
        {categories.map(row => <option key={row.category} value={row.category}>{row.category}</option>)}
      </select>
      {auto && <>
        <label htmlFor="goal-progress-start">Starting amount</label>
        <input id="goal-progress-start" type="number" step="0.01" min="0"
          {...register(field('progress_start_amount'), { min: 0 })} />
        <label htmlFor="goal-progress-from">Count contributions from</label>
        <input id="goal-progress-from" type="date" max={today} {...register(field('progress_from'), { required: auto })} />
      </>}
    </fieldset>
  </>;
}

interface Contribution { entry_on: string; amount: number; source: 'budget' | 'upcoming' | 'both' | 'check'; expected: number | null }
const sourceNames: Record<Contribution['source'], string> = {
  both: 'Upcoming + Budget', budget: 'Budget › Savings', upcoming: 'Upcoming', check: 'Check amount',
};

export function SavingsGoalContributions({ goalId, currency }: { goalId: string; currency: string }) {
  const [open, setOpen] = useState(false);
  const feed = useQuery<Contribution[]>({
    queryKey: ['savings-goals', goalId, 'contributions'],
    queryFn: ({ signal }) => api.get(`/savings-goals/${goalId}/contributions`, { signal }).then(response => response.data),
    enabled: open,
  });
  return <div className="savings-goal-feed">
    <button type="button" className="btn-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Hide contributions' : 'Show contributions'}
    </button>
    {open && (feed.isPending ? <LoadingSpinner message="Loading contributions..." />
      : feed.isError ? <ErrorMessage message={financeErrorMessage(feed.error)} onRetry={() => { void feed.refetch(); }} />
        : !feed.data.length ? <p className="finance-muted">No contributions recorded since this goal started counting.</p>
          : <ul aria-label="Contributions counted toward this goal">
            {feed.data.map((row, index) => <li key={`${row.entry_on}-${index}`} data-source={row.source}>
              <time dateTime={row.entry_on}>{format(parseISO(row.entry_on), 'MMM d, yyyy')}</time>
              <span>{sourceNames[row.source]}
                {row.source === 'check' && row.expected !== null && <ShortHelp term={`contribution on ${row.entry_on}`}>
                  {`Upcoming expected ${financeMoney(currency, String(row.expected))}; the Budget entry amount is counted.`}
                </ShortHelp>}
              </span>
              <strong>{financeMoney(currency, String(row.amount))}</strong>
            </li>)}
          </ul>)}
  </div>;
}

export function LinkedGoalAccount({ id }: { id: string }) {
  const accounts = useQuery<GoalAccount[]>({
    queryKey: ['financial-accounts', false],
    queryFn: ({ signal }) => api.get('/financial-accounts', { signal }).then(response => response.data),
  });
  const account = accounts.data?.find(row => row.id === id);
  return <p className="finance-muted">Linked account: {account ? account.name : accounts.isPending ? 'Loading…' : 'Archived or unavailable account'}</p>;
}
