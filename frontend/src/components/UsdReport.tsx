import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { displayUsd } from '../utils/usdEstimates';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

interface RateRange {
  first_rate_date: string | null;
  last_rate_date: string | null;
}

interface ReportPeriod extends RateRange {
  month?: string;
  income: string | null;
  expense: string | null;
  net: string | null;
  income_missing: number;
  expense_missing: number;
}

interface EstimatedBudget extends RateRange {
  id: string;
  category: string;
  start_date: string;
  end_date: string;
  spent: string | null;
  remaining: string | null;
  missing: number;
}

interface Report {
  source: string;
  provider_configured: boolean;
  periods?: ReportPeriod[];
  budgets?: EstimatedBudget[];
}

const dates = ({ first_rate_date: first, last_rate_date: last }: RateRange) =>
  first ? `Rate dates (UTC): ${first === last ? first : `${first} through ${last}`}.` : '';
const titles = {
  month: 'Current-month USD estimates',
  all: 'All-time USD estimates',
  cashflow: 'Monthly cash flow: USD estimates',
  budgets: 'Budget spending: USD estimates',
};

export default function UsdReport({ scope, reportingDate, range }: {
  scope: keyof typeof titles; reportingDate: string; range?: { start_date: string; end_date: string };
}) {
  const title = range
    ? scope === 'month' ? 'Selected-month USD estimates'
      : scope === 'all' ? `${range.start_date.slice(0, 4)} USD estimates` : titles[scope]
    : titles[scope];
  const report = useQuery<Report>({
    queryKey: range ? ['usd-report', scope, reportingDate, range] : ['usd-report', scope, reportingDate],
    queryFn: () => api.get('/exchange-rates/reports', { params: { scope, ...range } }).then(response => response.data),
    retry: false,
    staleTime: 60 * 60 * 1000,
  });
  const refresh = () => { void report.refetch(); };
  return (
    <section className="dashboard-section" aria-label={title}>
      <h2>{title}</h2>
      {report.isPending ? <LoadingSpinner message="Loading USD estimates..." /> :
        report.isError ? <ErrorMessage message={financeErrorMessage(report.error)} onRetry={refresh} /> : <>
          <p>Source: {report.data.source}. Uses each transaction's date (UTC); transfers are excluded. Refresh to look up more dates when estimates are incomplete.</p>
          {!report.data.provider_configured && <p role="status">Exchange-rate provider is not configured. Only previously cached rates are available.</p>}
          {report.data.budgets?.map(budget => (
            <p key={budget.id}>
              <strong>{budget.category}</strong> ({budget.start_date} through {budget.end_date}):{' '}
              {budget.missing > 0
                ? `Incomplete spending: ${budget.spent === null ? 'N/A' : `${displayUsd(budget.spent)} counted`}; remaining N/A (${budget.missing} missing rate${budget.missing === 1 ? '' : 's'}).`
                : `${displayUsd(budget.spent)} spent; ${displayUsd(budget.remaining)} remaining.`}{' '}
              {dates(budget)}
            </p>
          ))}
          {report.data.periods?.map(period => {
            const missing = period.income_missing + period.expense_missing;
            return (
              <p key={period.month ?? scope}>
                {period.month && <strong>{period.month}: </strong>}
                Income {period.income === null && period.income_missing ? 'N/A' : displayUsd(period.income ?? '0.00')}
                {period.income_missing > 0 && ' (incomplete)'};
                expenses {period.expense === null && period.expense_missing ? 'N/A' : displayUsd(period.expense ?? '0.00')}
                {period.expense_missing > 0 && ' (incomplete)'};
                net {missing ? 'N/A' : displayUsd(period.net)}.
                {missing > 0 && ` ${missing} transaction${missing === 1 ? ' is' : 's are'} missing a rate.`} {dates(period)}
              </p>
            );
          })}
          {report.data.budgets?.length === 0 && <p>No active budgets.</p>}
          {report.data.periods?.length === 0 && <p>No income or expense transactions.</p>}
          {report.data.provider_configured && <button type="button" className="btn-secondary" disabled={report.isFetching} onClick={refresh}>Refresh USD estimates</button>}
        </>}
    </section>
  );
}
