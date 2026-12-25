import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { financeErrorMessage, financeMoney } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import type { StatementReport } from './StatementImportReport';

type BalanceRequest = {
  start_date: string;
  end_date: string;
  opening_balance?: string;
  closing_balance?: string;
};
type BalanceResult = {
  currency: string;
  start_date: string;
  end_date: string;
  opening_as_of: string;
  opening_balance: string | null;
  closing_balance: string | null;
  opening_source: 'recorded' | 'entered' | null;
  closing_source: 'recorded' | 'entered' | null;
  money_in: string;
  money_out: string;
  transaction_count: number;
  expected_closing: string | null;
  difference: string | null;
};

const initialForm = { start_date: '', end_date: '', opening_balance: '', closing_balance: '' };
const sourceLabel = (source: BalanceResult['opening_source']) =>
  source === 'recorded' ? 'Recorded balance' : source === 'entered' ? 'Entered for this check' : 'Missing balance';

export default function StatementReconciliation({ report }: { report: StatementReport }) {
  const [form, setForm] = useState(initialForm);
  const [request, setRequest] = useState<BalanceRequest | null>(null);
  const comparison = useQuery({
    queryKey: ['statement-reconciliation', report.id, report.undone_at, request],
    queryFn: async ({ signal }) => (await api.post<BalanceResult>(`/transactions-import/batches/${report.id}/reconciliation`, request, { signal })).data,
    enabled: request !== null,
    retry: false,
  });
  const choose = (field: keyof typeof initialForm, value: string) => {
    setForm(previous => ({ ...previous, [field]: value }));
    setRequest(null);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (request) {
      void comparison.refetch();
    } else {
      setRequest({
        start_date: form.start_date,
        end_date: form.end_date,
        opening_balance: form.opening_balance.trim() || undefined,
        closing_balance: form.closing_balance.trim() || undefined,
      });
    }
  };
  const result = comparison.data;
  const money = (value: string | null) => financeMoney(report.account.currency, value);

  return <section className="finance-panel" aria-label="Statement balance check">
    <h3>Check statement balances</h3>
    <p>Compare the opening and closing balances with all activity recorded for {report.account.name}. This does not save balances or edit transactions.</p>
    {report.undone_at && <p>This import was undone. Its removed transactions are not included in the check.</p>}
    {(report.skipped > 0 || report.rejected > 0) && <p>
      Review the original report: {report.skipped} skipped and {report.rejected} rejected. Those rows only count if they were recorded separately.
    </p>}
    <form className="financial-form" onSubmit={submit}>
      <div className="statement-mapping">
        <div className="form-group">
          <label htmlFor="reconcile-start">Statement start date</label>
          <input id="reconcile-start" type="date" required value={form.start_date} onChange={event => choose('start_date', event.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="reconcile-end">Statement end date</label>
          <input id="reconcile-end" type="date" required min={form.start_date || undefined} value={form.end_date} onChange={event => choose('end_date', event.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="reconcile-opening">Opening balance ({report.account.currency}, optional)</label>
          <input id="reconcile-opening" type="text" inputMode="decimal" value={form.opening_balance}
            aria-describedby="reconcile-balance-help" onChange={event => choose('opening_balance', event.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="reconcile-closing">Closing balance ({report.account.currency}, optional)</label>
          <input id="reconcile-closing" type="text" inputMode="decimal" value={form.closing_balance}
            aria-describedby="reconcile-balance-help" onChange={event => choose('closing_balance', event.target.value)} />
        </div>
      </div>
      <p id="reconcile-balance-help">If left blank, LifeOS uses balances recorded for the day before the start date and for the end date. Enter amounts without currency signs or commas.</p>
      <button className="btn-primary" disabled={comparison.isFetching}>
        {comparison.isFetching ? 'Checking balances…' : result ? 'Recheck balances' : 'Check balances'}
      </button>
    </form>
    {comparison.isError && <ErrorMessage message={financeErrorMessage(comparison.error)} />}
    {result && !comparison.isFetching && !comparison.isError && <div>
      <div role="status">
      <p>{result.difference === null ? 'A balance is missing. Enter the missing amount to compare closing balances.'
        : Number(result.difference) === 0 ? 'The balances match. This does not confirm that every transaction is correct.'
          : 'The balances differ. Review missing, duplicated, or incorrectly recorded activity.'}</p>
      <p>{result.transaction_count} recorded {result.transaction_count === 1 ? 'transaction' : 'transactions'} · {result.start_date} to {result.end_date}</p>
      </div>
      <a className="btn-secondary" target="_blank" rel="noopener noreferrer"
        href={`/dashboard/finance?${new URLSearchParams({ view: 'transactions', statement_account: report.account.id,
          statement_currency: result.currency, statement_from: result.start_date, statement_to: result.end_date })}`}>
        Review recorded activity (new tab)
      </a>
      <dl className="finance-metrics">
        <div><dt>Opening balance ({result.opening_as_of})</dt><dd>{money(result.opening_balance)}<br /><small>{sourceLabel(result.opening_source)}</small></dd></div>
        <div><dt>Money in</dt><dd>{money(result.money_in)}</dd></div>
        <div><dt>Money out</dt><dd>{money(result.money_out)}</dd></div>
        <div><dt>Expected closing balance</dt><dd>{money(result.expected_closing)}</dd></div>
        <div><dt>Statement closing balance ({result.end_date})</dt><dd>{money(result.closing_balance)}<br /><small>{sourceLabel(result.closing_source)}</small></dd></div>
        <div><dt>Difference (statement minus expected)</dt><dd>{result.difference !== null && Number(result.difference) > 0 ? '+' : ''}{money(result.difference)}</dd></div>
      </dl>
    </div>}
  </section>;
}
