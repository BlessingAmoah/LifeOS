import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

interface AllocationAccount {
  id: string;
  name: string;
  institution_name: string | null;
  currency: string;
  eligible: boolean;
  is_stale: boolean;
  balance: string | null;
  balance_as_of: string | null;
  allocated: string;
  available: string;
  shortfall: string;
}

export default function GoalAllocations({ goalId, currency, reportingDate }: {
  goalId: string; currency: string; reportingDate: string;
}) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const path = `/savings-goals/${goalId}/allocations`;
  const accounts = useQuery<AllocationAccount[]>({
    queryKey: ['goal-allocations', goalId, reportingDate],
    queryFn: () => api.get(path).then(response => response.data),
    enabled: open,
  });
  const save = useMutation({
    mutationFn: ({ accountId, amount }: { accountId: string; amount: string }) =>
      api.put(`${path}/${accountId}`, { amount }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['goal-allocations'] }),
    onError: () => { void accounts.refetch(); },
  });
  return (
    <div>
      <button type="button" className="btn-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide allocations' : 'Manage allocations'}
      </button>
      {open && (
        <section aria-label="Account allocations">
          <p>Set aside {currency} from recorded account balances without moving money. Allocations are separate from manual progress. Enter 0 to release an allocation.</p>
          {accounts.isPending ? (
            <LoadingSpinner message="Loading account allocations..." />
          ) : accounts.isError ? (
            <ErrorMessage message={financeErrorMessage(accounts.error)} onRetry={() => { void accounts.refetch(); }} />
          ) : accounts.data.length === 0 ? (
            <p>No eligible {currency} checking, savings, or cash accounts.</p>
          ) : accounts.data.map(account => {
            const inputId = `allocation-${goalId}-${account.id}`;
            return (
              <form className="financial-form" key={`${account.id}-${account.allocated}`} onSubmit={event => {
                event.preventDefault();
                const amount = new FormData(event.currentTarget).get('amount');
                if (typeof amount === 'string') save.mutate({ accountId: account.id, amount });
              }}>
                <h4>{account.name}{account.institution_name ? ` (${account.institution_name})` : ''}</h4>
                <p>Recorded balance: {account.balance === null ? 'Not available' : `${currency} ${account.balance} as of ${account.balance_as_of}`}</p>
                <p>Unallocated: {currency} {account.available} · For this goal: {currency} {account.allocated}</p>
                {account.is_stale && <p role="status">This account balance was marked outdated.</p>}
                {!account.eligible && <p role="status">This account is no longer eligible. You can reduce or release the allocation.</p>}
                {Number(account.shortfall) > 0 && <p role="status">Account shortfall: total allocations exceed the recorded balance by {currency} {account.shortfall}.</p>}
                <div className="form-group">
                  <label htmlFor={inputId}>Amount for this goal ({currency})</label>
                  <input id={inputId} name="amount" type="text" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?"
                    defaultValue={account.allocated} required />
                </div>
                {save.isError && save.variables?.accountId === account.id && <ErrorMessage message={financeErrorMessage(save.error)} />}
                <button type="submit" className="btn-secondary" disabled={save.isPending}>Save allocation</button>
              </form>
            );
          })}
        </section>
      )}
    </div>
  );
}
