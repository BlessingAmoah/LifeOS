import { useState, useEffect, useRef } from 'react';
import { format, isValid, parseISO, startOfWeek } from 'date-fns';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../context/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import DetailPanel from '../components/DetailPanel';
import ConfirmButton from '../components/ConfirmButton';
import CardActions from '../components/CardActions';
import ShortHelp from '../components/ShortHelp';
import MoreMenu, { MoreMenuGroup } from '../components/MoreMenu';
import FinancialReview from '../components/FinancialReview';
import FinancialAccounts from '../components/FinancialAccounts';
import FinanceLayoutToggle from '../components/FinanceLayoutToggle';
import FinanceCategoryCatalog, { AddFinanceCategory, FinanceCategoryOptions } from '../components/FinanceCategoryCatalog';
import FinanceDuplicateReview from '../components/FinanceDuplicateReview';
import FinanceCategoryReview from '../components/FinanceCategoryReview';
import FinanceRecordCard from '../components/FinanceRecordCard';
import UpcomingPayments from '../components/UpcomingPayments';
import InsurancePolicies from '../components/InsurancePolicies';
import GoalAllocations from '../components/GoalAllocations';
import { emptySavingsGoalProgress, LinkedGoalAccount, SavingsGoalContributions, SavingsGoalSourceFields, savingsGoalProgressPayload, savingsGoalUpdatesAutomatically, type SavingsGoalProgressForm } from '../components/SavingsGoalProgress';
import UsdReport from '../components/UsdReport';
import BudgetWorkspace, { FinanceReports, budgetGroups, budgetViews, sharedBudgetRoutes, type BudgetView, type ReportFilters } from '../components/BudgetWorkspace';
import { NotLinkedStrip, UnassignedHoldings } from '../components/AccountLinking';
import { InvestmentBrowser, InvestmentCashActivity, InvestmentPriceCheck, InvestmentSummary, type Investment, type InvestmentPriceCheckReport, type InvestmentTotals } from '../components/InvestmentValuations';
import LiveNetWorth from '../components/LiveNetWorth';
import StatementPreview from '../components/StatementPreview';
import PaystubImport from '../components/PaystubImport';
import ReceiptDrafts, { linkReceipt, ReceiptMatchComparison, ReceiptReviewShortcut, useReceiptMatches, type ExpenseDraft } from '../components/ReceiptDrafts';
import UpcomingFinance from '../components/UpcomingFinance';
import { upcomingFinancePath } from '../utils/financeReminders';
import StatementImportHistory, { statementImportsKey } from '../components/StatementImportHistory';
import { exportTransactionsToCSV, exportToPDF } from '../utils/exportUtils';
import { daysFromReportingDate, getReportingDate, subscribeToReportingDate } from '../utils/reportingPeriod';
import { getNetWorthDisplay } from '../utils/netWorthDisplay';
import { financeCents, financeErrorMessage, financeMoney, financeMoneyFromCents, financialCurrencies, refreshFinance } from '../utils/finance';
import { datedUsdEstimate, useUsdRates } from '../utils/usdEstimates';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useFinanceCategories } from '../hooks/useFinanceCategories';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { fetchHistory, historyDateRange } from '../utils/history';
import './Financial.css';

import { createTransaction, transactionPayload, type TransactionForm, type TransactionType } from '../api/transactions';
import { financeCategoryLabels } from '../data/budgetCategories';

function SavingsProgress({ name, current, target }: { name: string; current: string | number | null; target: string | number }) {
  const targetCents = Number(financeCents(String(target)));
  if (current == null || targetCents <= 0) return null;
  const percent = 100 * Number(financeCents(String(current))) / targetCents;
  const [stage, label, next] = percent >= 100 ? ['funded', 'Fully funded', Infinity]
    : percent >= 90 ? ['near', 'Almost there', 100]
    : percent >= 50 ? ['building', 'Making progress', 90]
    : percent >= 15 ? ['started', 'Getting started', 50] : ['early', 'Under 15%', 15];
  const displayed = Math.min(percent, next - 0.1);
  return <span className="savings-progress" data-stage={stage}>
    <span className="savings-progress-label"><strong>{label}</strong> · {displayed.toFixed(1)}% complete</span>
    <progress aria-label={`${name} progress`} max={100} value={Math.min(100, Math.max(0, percent))} />
  </span>;
}

const transactionPageSize = 25;
const financePrimary = [
  { id: 'dashboard', label: 'Overview' }, { id: 'transactions', label: 'Transactions' },
  { id: 'budgets', label: 'Budget' }, { id: 'goals', label: 'Goals' },
] as const;
const financeMore = [
  { label: 'Accounts and assets', items: [
    { id: 'accounts', label: 'Accounts' },
    { id: 'investments', label: 'Investments' },
    { id: 'networth', label: 'Net worth' },
    { id: 'insurance', label: 'Insurance' },
  ] },
  { label: 'Reports', items: [
    { id: 'reports', label: 'Reports' },
    { id: 'review', label: 'Manual review' },
    { id: 'categories', label: 'Category catalog' },
  ] },
  { label: 'Imports & receipts', items: [
    { id: 'transactions', label: 'Import statement', panel: 'import' },
    { id: 'transactions', label: 'Import history', panel: 'history' },
    { id: 'receipts', label: 'Receipt drafts' },
    { id: 'expense-receipts', label: 'Expense drafts' },
    { id: 'bills', label: 'Bills' },
    { id: 'scheduled-payments', label: 'Scheduled payments & transfers' },
    { id: 'payroll', label: 'Payroll' },
  ] },
] as const;
type FinanceView = typeof financePrimary[number]['id'] | typeof financeMore[number]['items'][number]['id'] | 'summary' | 'cashflow';
const financeViews = [...financePrimary, ...financeMore.flatMap<{ id: FinanceView }>(group => group.items)];
type RoutedPanel = 'import' | 'history';
type LocalPanel = 'editor' | 'refunds' | 'category-review';
const receiptViews = ['receipts', 'expense-receipts', 'bills', 'scheduled-payments'] as const;

function FinanceNavigation({ active, routedPanel, disabled, onSelect, budget }: {
  active: FinanceView; routedPanel: RoutedPanel | null; disabled: boolean; onSelect: (view: FinanceView, panel?: RoutedPanel) => void;
  budget?: { view: BudgetView; onSelect: (view: BudgetView) => void };
}) {
  const moreActive = Boolean(routedPanel) || !financePrimary.some(item => item.id === active);
  const isCurrent = (item: { id: FinanceView; panel?: RoutedPanel }) => active === item.id && routedPanel === (item.panel ?? null);
  const current = moreActive ? financeMore.flatMap<{ id: FinanceView; label: string; panel?: RoutedPanel }>(group => group.items).find(isCurrent)?.label : undefined;
  return <nav className="finance-main-nav grouped-views" aria-label="Finance views" data-budget={budget ? '' : undefined}>
    <div className="finance-main-tabs grouped-views-tabs">
      {financePrimary.map(item => <button key={item.id} type="button"
        aria-pressed={!routedPanel && active === item.id} disabled={disabled} onClick={() => onSelect(item.id)}>{item.label}</button>)}
      <MoreMenu active={moreActive} current={current}>
        {close => <>
          {budget && <details className="finance-budget-tools" aria-label="Budget tools">
            <summary>Budget tools</summary>
            <ShortHelp term="budget targets and recurring limits">Planner targets apply only to the selected period and currency. Recurring limits track USD spending against a cap that resets each period. A target does not create or change a cap.</ShortHelp>
            <div className="more-menu-panel">
              {budgetGroups.map(group => <MoreMenuGroup key={group.label} label={group.label}>
                {group.items.map(item => <button key={item.id} type="button" disabled={disabled}
                  aria-pressed={budget.view === item.id}
                  onClick={() => { close(); budget.onSelect(item.id); }}>{item.label}</button>)}
              </MoreMenuGroup>)}
            </div>
          </details>}
          {financeMore.map(group => <MoreMenuGroup key={group.label} label={group.label}>
            {group.items.map(item => <button key={item.label} type="button" disabled={disabled}
              aria-pressed={isCurrent(item)}
              onClick={() => { close(); onSelect(item.id, 'panel' in item ? item.panel : undefined); }}>{item.label}</button>)}
          </MoreMenuGroup>)}
        </>}
      </MoreMenu>
    </div>
  </nav>;
}

type BudgetPeriod = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

interface BudgetForm {
  category: string;
  budget_amount: number;
  period: BudgetPeriod;
  start_date: string;
  end_date: string;
  description: string;
}

interface SavingsGoalForm extends SavingsGoalProgressForm {
  name: string;
  currency: string;
  target_amount: number;
  current_amount: number;
  target_date: string;
  description: string;
  status: 'active' | 'completed' | 'paused';
  is_emergency_fund: boolean;
}

interface Transaction {
  id: string;
  type: TransactionType;
  allocation_kind?: 'savings' | 'investment' | null;
  report_duplicate_of_id?: string | null;
  amount: string;
  category: string;
  description: string | null;
  transaction_date: string;
  payment_method: string | null;
  tags: string[];
  is_recurring: boolean;
  frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly' | null;
  account: 'checking' | 'savings' | 'credit_card' | 'cash' | 'other' | null;
  financial_account_id: string | null;
  destination_account_id: string | null;
  currency: string;
  created_at: string;
  updated_at: string;
  refund_of_id: string | null;
  has_refunds?: boolean;
}

interface ExpenseRefunds {
  purchase: Transaction;
  refunds: Transaction[];
  remaining_refundable: string;
}

interface TransactionAccount {
  id: string;
  name: string;
  account_type: string;
  currency: string;
  institution_name: string | null;
  is_archived: boolean;
}

const transactionColor = (transaction: Transaction) =>
  transaction.type === 'transfer' ? 'var(--text-light)' : transaction.type === 'income' || transaction.refund_of_id ? 'var(--positive)' : 'var(--negative)';

const transactionAmount = (transaction: Transaction) => {
  const currency = transaction.currency || 'USD';
  const sign = transaction.refund_of_id || transaction.type === 'income' ? '+' : transaction.type === 'expense' ? '-' : '';
  return `${sign}${financeMoney(currency, transaction.amount.replace(/^-/, ''))}`;
};

function BudgetRefundSource({ transaction, period }: { transaction: Transaction; period: string | null }) {
  const id = transaction.refund_of_id ?? transaction.id;
  const trail = useQuery({
    queryKey: ['transactions', 'refunds', id],
    queryFn: async ({ signal }) => (await api.get<ExpenseRefunds>(`/transactions/${encodeURIComponent(id)}/refunds`, { signal })).data,
    retry: false,
  });
  const scope = (day: string) => period === 'weekly'
    ? `the week of ${format(startOfWeek(parseISO(day), { weekStartsOn: 1 }), 'MMM d, yyyy')}`
    : format(parseISO(day), 'MMMM yyyy');
  if (trail.isPending) return <p role="status">Loading refund history…</p>;
  if (trail.isError) return <ErrorMessage message="Could not load the purchase and refunds." onRetry={() => void trail.refetch()} />;
  const { purchase, refunds, remaining_refundable: remaining } = trail.data;
  const day = purchase.transaction_date.slice(0, 10);
  return <>
    <p><strong>Original purchase:</strong> {purchase.description || purchase.category} · {transactionAmount(purchase)}
      {' '}{purchase.currency} · <time dateTime={day}>{day}</time></p>
    <p>The purchase counts toward expense actuals for {scope(day)}.</p>
    <p><strong>Amount still unrefunded:</strong> {financeMoney(purchase.currency, remaining)} {purchase.currency}</p>
    {refunds.length > 0 ? <ul aria-label="Recorded refunds">{refunds.map(refund => {
      const posted = refund.transaction_date.slice(0, 10);
      return <li key={refund.id}>{transactionAmount(refund)} {refund.currency} · <time dateTime={posted}>{posted}</time>
        {transaction.refund_of_id && refund.id === transaction.id && ' · Selected refund'}
        <p>This refund reduces expense actuals for {scope(posted)}.</p>
      </li>;
    })}</ul> : <p>No refunds recorded.</p>}
  </>;
}

function OverviewTransactionSummary({ transaction }: { transaction: Transaction }) {
  const date = transaction.transaction_date.slice(0, 10);
  return <>
    <time dateTime={date}>{format(parseISO(date), 'MMM d')}</time>
    <span className="finance-transaction-type">{transaction.refund_of_id ? 'Refund' : transaction.allocation_kind ?? transaction.type}: </span>
    <span className="finance-overview-transaction-amount" style={{ color: transactionColor(transaction) }}>{transactionAmount(transaction)}</span>
  </>;
}

type CashMonth = { month: string; income: number; expenses: number; net: number; currency?: string };
type TransactionSummary = { income: number; expense: number; net: number; income_count: number; expense_count: number };
type Overview = { income: number; expenses: number; savings: number; net_cash_flow: number; income_count: number; expense_count: number };

function FinanceOverviewMetrics({ overview, currency }: { overview: Overview; currency: string }) {
  const money = (value: number) => financeMoney(currency, value.toFixed(2));
  const net = Number(overview.net_cash_flow.toFixed(2));
  const empty = overview.income_count === 0 && overview.expense_count === 0;
  return <>
    <div className="finance-overview-metrics" role="group" aria-label="Overview metrics">
      {([
        ['Income', overview.income, overview.income_count, 'income', 'Total of recorded income for the selected period and currency.'],
        ['Expenses', overview.expenses, overview.expense_count, 'expense', 'Total of recorded expenses after refunds for the selected period and currency.'],
      ] as const).map(([label, amount, count, tone, help]) => <div key={label} className="stat-tile finance-overview-metric" data-tone={tone}>
        <div className="finance-overview-metric-label">
          <h3>{label}</h3>
          <ShortHelp term={label}>{help}</ShortHelp>
        </div>
        <strong>{money(amount)}</strong>
        <small>{count} recorded {count === 1 ? 'transaction' : 'transactions'}</small>
      </div>)}
      <div className="stat-tile finance-overview-metric"
        data-tone={net < 0 ? 'negative' : net > 0 ? 'positive' : 'neutral'}>
        <div className="finance-overview-metric-label">
          <h3>Net cash flow</h3>
          <ShortHelp term="Net cash flow">{`Income minus expenses after refunds. Cash-flow surplus is ${money(overview.savings)}: it counts only positive net cash flow and is zero during a deficit. It is not a savings account balance.`}</ShortHelp>
        </div>
        <strong>{net > 0 ? '+' : ''}{money(net)}</strong>
        <small>{!empty && net <= 0 ? net < 0 ? 'Deficit' : 'Balanced' : 'Income minus expenses'}</small>
      </div>
    </div>
    {empty && <p className="finance-overview-empty" role="status">No income or expense transactions recorded for this period.</p>}
  </>;
}

function OverviewIncomeUsage({ overview }: { overview: Overview }) {
  const ratio = overview.income > 0 ? 100 * overview.expenses / overview.income : null;
  const surplus = overview.income > 0 ? 100 * overview.savings / overview.income : 0;
  return <section className="finance-overview-panel finance-overview-income" aria-labelledby="overview-income-usage">
    <h3 id="overview-income-usage">How income was used</h3>
    {ratio === null ? <p className="finance-muted">No recorded income for this period.</p> : ratio < 0
      ? <p className="finance-muted">Refunds exceeded expenses. Net expenses were {ratio.toFixed(1)}% of income.</p>
      : <>
        <div className="finance-overview-usage-bar" aria-hidden="true">
          <span style={{ width: `${Math.min(ratio, 100)}%` }} />
        </div>
        <div className="finance-overview-usage-key" data-over={ratio > 100}>
          <span>Spent {ratio.toFixed(1)}%</span>
          <span>{ratio > 100 ? `Over income by ${(ratio - 100).toFixed(1)}%` : `Surplus ${surplus.toFixed(1)}%`}</span>
        </div>
      </>}
  </section>;
}

function FinancialReportScope({ year, report }: { year: number | null; report: 'cashflow' | 'summary' }) {
  const cashFlow = report === 'cashflow';
  return <div className="section-help">
    <span className="finance-badge">{year ?? 'All dates'} · {cashFlow ? 'Monthly · USD income and expenses' : 'USD · All categories'}</span>
    <ShortHelp term={cashFlow ? 'Cash flow scope' : 'Financial summary scope'}>
      {`Transfers and non-USD transactions are excluded. No currency conversion is applied.${
        cashFlow ? '' : ' Net cash flow is income minus expenses after recorded refunds.'
      }`}
    </ShortHelp>
  </div>;
}

function IncomeAndSpendingTotals({ summary }: { summary: TransactionSummary }) {
  const net = summary.net.toFixed(2);
  const netValue = Number(net);
  const empty = summary.income_count === 0 && summary.expense_count === 0;
  const status = empty ? 'No activity' : netValue < 0 ? 'Deficit' : netValue > 0 ? 'Surplus' : 'Balanced';
  return <>
    <dl className="finance-summary-totals" aria-label="Income and spending totals">
      <div className="finance-summary-net" data-tone={netValue < 0 ? 'negative' : netValue > 0 ? 'positive' : 'neutral'}>
        <dt>Net cash flow</dt>
        <dd>
          <strong>{netValue > 0 ? '+' : ''}{financeMoney('USD', netValue === 0 ? '0.00' : net)}</strong>
          <small>{status}</small>
        </dd>
      </div>
      {([
        ['Income', summary.income, summary.income_count],
        ['Expenses', summary.expense, summary.expense_count],
      ] as const).map(([label, amount, count]) => <div key={label}>
        <dt>{label}</dt>
        <dd>
          <strong>{financeMoney('USD', amount.toFixed(2))}</strong>
          <small>{count} {count === 1 ? 'transaction' : 'transactions'}</small>
        </dd>
      </div>)}
    </dl>
    {empty && <p className="finance-summary-empty" role="status">No income or expense transactions recorded.</p>}
  </>;
}

function MonthlyComparison({ months }: { months: CashMonth[] }) {
  const maximum = Math.max(...months.flatMap(row => [row.income, row.expenses]));
  const compare = months.length > 1 && maximum > 0 && months.every(row =>
    (!row.currency || row.currency === 'USD') && row.income >= 0 && row.expenses >= 0);
  return <div className="monthly-comparison">
    {months.map(row => <section key={row.month}>
      <h3>{new Date(`${row.month}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3>
      {(['income', 'expenses'] as const).map(key => <div key={key}>
        {key === 'income' ? 'Income' : 'Expenses'}
        <strong>{financeMoney(row.currency || 'USD', row[key].toFixed(2))}</strong>
        {compare && <span aria-hidden="true" className={key} style={{ width: `${100 * row[key] / maximum}%` }} />}
      </div>)}
      <div>Net cash flow <strong>{row.net >= 0 ? '+' : ''}{financeMoney(row.currency || 'USD', row.net.toFixed(2))}</strong></div>
    </section>)}
  </div>;
}

const accountLabel = (account: TransactionAccount) =>
  `${account.name} (${[account.institution_name, account.currency, account.is_archived && 'archived'].filter(Boolean).join(', ')})`;

interface Budget {
  id: string;
  category: string;
  budget_amount: string;
  period: BudgetPeriod;
  start_date: string;
  end_date: string | null;
  description: string | null;
  created_at: string;
  updated_at: string;
}

interface BudgetSpending extends Budget {
  spending_start_date: string;
  spending_end_date: string;
  spent: number;
  remaining: number;
  percentage_used: number;
}

const budgetRemaining = (remaining: number) =>
  remaining < 0 ? `$${Math.abs(remaining).toFixed(2)} over budget` : `$${remaining.toFixed(2)} remaining`;
const budgetUsageLabel = (percentage: number, remaining: number) => {
  const warning = percentage === 100 ? 'At limit · ' : percentage > 80 && percentage < 100 ? 'Near limit · ' : '';
  return `${warning}${percentage.toFixed(1)}% used · ${budgetRemaining(remaining)}`;
};
const budgetSpendingDates = (budget: BudgetSpending) =>
  budget.spending_start_date && budget.spending_end_date
    ? `${budget.spending_start_date} through ${budget.spending_end_date}`
    : 'Spending dates unavailable';

interface SavingsGoal {
  id: string;
  name: string;
  currency: string;
  target_amount: string;
  current_amount: string;
  target_date: string | null;
  description: string | null;
  status: 'active' | 'completed' | 'paused';
  is_emergency_fund: boolean;
  linked_account_id: string | null;
  auto_progress: boolean;
  progress_budget_category: string | null;
  progress_start_amount: string;
  progress_from: string | null;
  created_at: string;
  updated_at: string;
}

interface FinancialPlan {
  id: string;
  title: string;
  plan_type: string;
  description: string | null;
  target_amount: string;
  current_amount: string | null;
  target_date: string | null;
  monthly_contribution: string | null;
  interest_rate: string;
  status: string;
  priority: string;
  notes: string | null;
}

const goalMoney = (amount: string, currency: string) => financeMoney(currency || 'USD', Number(amount).toFixed(2));

interface InvestmentForm {
  name: string;
  type: Investment['type'];
  symbol: string;
  quantity: string;
  purchase_price: string;
  current_price: string;
  purchase_date: string;
  valuation_date: string;
  financial_account_id: string;
  notes: string;
}
const newInvestment = (): InvestmentForm => ({
  name: '', type: 'stock', symbol: '', quantity: '', purchase_price: '', current_price: '',
  purchase_date: getReportingDate(), valuation_date: '', financial_account_id: '', notes: '',
});
const investmentPayload = (data: InvestmentForm) => ({
  ...data, purchase_price: data.purchase_price || null, current_price: data.current_price || null,
  valuation_date: data.current_price && data.valuation_date ? data.valuation_date : null,
  financial_account_id: data.financial_account_id || null,
});

interface NetWorthForm {
  snapshot_date: string;
  total_assets: number;
  total_liabilities: number;
  notes: string;
}

interface NetWorthSnapshot {
  id: string;
  snapshot_date: string;
  total_assets: string;
  total_liabilities: string;
  net_worth: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

const Financial = () => {
  const ownerId = useAuthStore(state => state.user?.id);
  const historyYear = useHistoryYear()?.year ?? null;
  const yearRange = historyDateRange(historyYear);
  const yearStart = yearRange?.start_date ?? '';
  const yearEnd = yearRange?.end_date ?? '';
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedTransactionId = searchParams.get('transaction');
  const linkedGoalId = searchParams.get('goal');
  const linkedGoalKind = searchParams.get('goalType');
  const linkedTransaction = useQuery({
    queryKey: ['linked-transaction', linkedTransactionId],
    enabled: Boolean(linkedTransactionId),
    queryFn: ({ signal }) => api.get<Transaction>(`/transactions/${encodeURIComponent(linkedTransactionId ?? '')}`, { signal })
      .then(response => response.data),
  });
  const { hash, key: locationKey, state: locationState } = useLocation();
  const [gmailResult, setGmailResult] = useState<'connected' | 'error' | 'finish' | undefined>(() => {
    const result = searchParams.get('gmail');
    return result === 'error' || result === 'finish' ? result : undefined;
  });
  const [gmailError, setGmailError] = useState('');
  const finishingGmail = useRef(false);
  useEffect(() => {
    if (!searchParams.has('gmail')) return;
    const next = new URLSearchParams(searchParams);
    if (['error', 'finish'].includes(next.get('gmail') ?? '')) next.set('view', 'receipts');
    next.delete('gmail');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
  const requestedView = searchParams.get('view');
  const requestedBudget = searchParams.get('budget');
  const portfolioLink = requestedView === 'budgets' && (requestedBudget === 'ghana' || requestedBudget === 'portfolio');
  const activeFinanceView = ['error', 'finish'].includes(searchParams.get('gmail') ?? '') ? 'receipts'
    : portfolioLink ? 'investments'
      : requestedView === 'planning' ? 'goals'
      : requestedView === 'summary' || requestedView === 'cashflow' ? requestedView
    : requestedView === 'review' && searchParams.get('review_mode') === 'worksheets' ? 'budgets'
      : financeViews.find(view => view.id === requestedView)?.id ?? 'dashboard';
  const receiptView = receiptViews.find(view => view === activeFinanceView);
  const viewMode = receiptView ? 'transactions' : activeFinanceView;
  const { labels: budgetCategoryPresets } = useFinanceCategories(viewMode === 'budgets' || viewMode === 'transactions');
  const [writeNotices, setWriteNotices] = useState<Partial<Record<FinanceView, { message: string; error: boolean }>>>({});
  const notice = writeNotices[activeFinanceView];
  const setWriteNotice = (view: FinanceView, next?: { message: string; error: boolean }) => {
    setWriteNotices(previous => ({ ...previous, [view]: next }));
  };
  const beginWrite = () => { setWriteNotice(activeFinanceView); return activeFinanceView; };
  const reportWriteError = (error: unknown, _variables: unknown, origin: FinanceView | undefined) => {
    setWriteNotice(origin ?? activeFinanceView, { message: financeErrorMessage(error), error: true });
  };
  const reportRemoval = (message: string, origin: FinanceView | undefined) => {
    setWriteNotice(origin ?? activeFinanceView, { message, error: false });
  };
  const writeFeedback = { onMutate: beginWrite, onError: reportWriteError };
  const budgetWorkspaceVisible = viewMode === 'budgets';
  const budgetView = budgetViews.find(item => item.id === searchParams.get('budget'))?.id
    ?? (requestedView === 'review' ? 'planner' : 'overview');
  const recurringLimitsVisible = budgetWorkspaceVisible && budgetView === 'limits';
  const selectBudgetView = (view: BudgetView, id?: string) => {
    const sharedRoute = sharedBudgetRoutes.some(route => route === view);
    if (view === budgetView && (!sharedRoute || searchParams.get('budget_mode') === 'workspace')
      && (view !== 'custom' || id === searchParams.get('budget_tab'))) return;
    const next = new URLSearchParams(searchParams);
    if (view === 'ghana' || view === 'portfolio') {
      next.set('view', 'investments');
      ['budget', 'budget_mode', 'budget_tab'].forEach(key => next.delete(key));
      next.delete('investment_tab');
      next.delete('activity_from');
      next.delete('activity_to');
      if (view === 'ghana') next.set('holdings_currency', 'GHS');
      else next.delete('holdings_currency');
      setSearchParams(next);
      return;
    }
    next.set('budget', view);
    if (sharedRoute) next.set('budget_mode', 'workspace');
    else next.delete('budget_mode');
    if (view === 'custom' && id) next.set('budget_tab', id);
    else next.delete('budget_tab');
    next.delete('tracker_category');
    if (sharedRoute || view === 'custom' || view === 'wants' || view === 'tithe') {
      ['report_from', 'report_to', 'report_currency'].forEach(key => next.delete(key));
    }
    setSearchParams(next);
  };
  const requestedPanel = searchParams.get('panel');
  const routedPanel = activeFinanceView === 'transactions' && (requestedPanel === 'import' || requestedPanel === 'history')
    ? requestedPanel : null;
  const statementAccount = searchParams.get('statement_account');
  const statementFrom = searchParams.get('statement_from');
  const statementTo = searchParams.get('statement_to');
  const statementCurrency = financialCurrencies.find(currency => currency === searchParams.get('statement_currency'));
  const calendarDate = (value: string | null): value is string =>
    !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000-') && isValid(parseISO(value));
  const statementScope = activeFinanceView === 'transactions' && !routedPanel && statementAccount &&
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(statementAccount) && statementCurrency &&
    calendarDate(statementFrom) && calendarDate(statementTo) && statementFrom <= statementTo
    ? { account_id: statementAccount, currency: statementCurrency, start_date: statementFrom, end_date: statementTo } : null;
  const selectFinanceView = (view: FinanceView, panel?: RoutedPanel, keepStatementScope = false) => {
    if (view === activeFinanceView && (panel ?? null) === routedPanel && !searchParams.has('reminder') && !searchParams.has('schedule')) return;
    const next = new URLSearchParams(searchParams);
    next.set('view', view);
    next.delete('reminder');
    next.delete('schedule');
    next.delete('review_mode');
    if (view !== activeFinanceView && (view === 'dashboard' || view === 'payroll')) {
      next.delete('year');
      next.delete('previous');
    }
    if (view !== 'budgets') ['budget', 'budget_mode', 'budget_tab'].forEach(key => next.delete(key));
    if (view !== 'reports' && view !== 'budgets') {
      ['report', 'report_from', 'report_to', 'report_currency', 'tracker_category'].forEach(key => next.delete(key));
    }
    if (view !== 'investments') {
      ['holdings_currency', 'investment_tab', 'activity_from', 'activity_to'].forEach(key => next.delete(key));
    }
    if (!keepStatementScope && (view !== 'transactions' || panel)) {
      ['statement_account', 'statement_currency', 'statement_from', 'statement_to'].forEach(key => next.delete(key));
    }
    if (panel) next.set('panel', panel);
    else next.delete('panel');
    setSearchParams(next);
  };
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [showInvestmentForm, setShowInvestmentForm] = useState(false);
  const [showNetWorthForm, setShowNetWorthForm] = useState(false);
  const [showPlanForm, setShowPlanForm] = useState(false);
  const [chooseGoalType, setChooseGoalType] = useState(false);
  const [goalKind, setGoalKind] = useState('all');
  const [goalStatus, setGoalStatus] = useState('all');
  const [goalCurrency, setGoalCurrency] = useState('all');
  const goalLayoutKey = ownerId ? `lifeos-finance-goals-layout:${ownerId}` : null;
  const [goalLayout, setGoalLayout] = useState<{ key: string | null; grid: boolean }>();
  const goalsGrid = goalLayout?.key === goalLayoutKey ? goalLayout.grid : readLocalWorkspace<string>(goalLayoutKey, 'list') === 'grid';
  const changeGoalLayout = (grid: boolean) => {
    setGoalLayout({ key: goalLayoutKey, grid });
    writeLocalWorkspace(goalLayoutKey, grid ? 'grid' : 'list');
  };
  const [planName, setPlanName] = useState('');
  const [planType, setPlanType] = useState('');
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<SavingsGoal | null>(null);
  const [selectedInvestment, setSelectedInvestment] = useState<Investment | null>(null);
  const [selectedNetWorth, setSelectedNetWorth] = useState<NetWorthSnapshot | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<FinancialPlan | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const filterStorageKey = ownerId ? `lifeos-transaction-filters:${ownerId}` : '';
  const [initialFilters] = useState(() => {
    try {
      return { params: new URLSearchParams(filterStorageKey && typeof window !== 'undefined'
        ? window.sessionStorage.getItem(filterStorageKey) ?? '' : ''), failed: false };
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      return { params: new URLSearchParams(), failed: true };
    }
  });
  const [filterStorageFailed, setFilterStorageFailed] = useState(initialFilters.failed);
  const initialType = initialFilters.params.get('type');
  const [filterType, setFilterType] = useState<'all' | TransactionType>(
    initialType === 'income' || initialType === 'expense' || initialType === 'transfer'
      || initialType === 'savings' || initialType === 'investment' ? initialType : 'all');
  const [filterCategory, setFilterCategory] = useState(initialFilters.params.get('category') ?? '');
  const [filterAccount, setFilterAccount] = useState(initialFilters.params.get('account') ?? '');
  const storedDate = (key: string) => {
    const value = initialFilters.params.get(key) ?? '';
    return initialFilters.params.get('year') === String(historyYear ?? '') && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
  };
  const [filterStartDate, setFilterStartDate] = useState(() => storedDate('from'));
  const [filterEndDate, setFilterEndDate] = useState(() => storedDate('to'));
  const filterYear = useRef(historyYear);
  const [descriptionInput, setDescriptionInput] = useState('');
  const [filterDescription, setFilterDescription] = useState('');
  const [transactionPage, setTransactionPage] = useState(0);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (gmailResult !== 'finish' || finishingGmail.current) return;
    finishingGmail.current = true;
    const params = new URLSearchParams(hash.slice(1));
    const state = params.get('state');
    const code = params.get('code');
    const expectedState = sessionStorage.getItem('lifeos-gmail-state');
    sessionStorage.removeItem('lifeos-gmail-state');
    if (!expectedState || state !== expectedState || !code) {
      setGmailError('Start a new Gmail connection from this LifeOS tab.');
      setGmailResult('error');
      return;
    }
    void api.post('/integrations/gmail/finish', { state, code, fullHistory: true }).then(() => {
      setGmailResult('connected');
      return queryClient.invalidateQueries({ queryKey: ['gmail-receipt-connections'] });
    }, error => {
      setGmailError(financeErrorMessage(error));
      setGmailResult('error');
    });
  }, [gmailResult, hash, queryClient]);
  const [reportingDate, setReportingDate] = useState(getReportingDate);
  const holdingsCurrency = portfolioLink ? (requestedBudget === 'ghana' ? 'GHS' : 'all')
    : financialCurrencies.find(code => code === searchParams.get('holdings_currency')) ?? 'all';
  const investmentActivity = searchParams.get('investment_tab') === 'activity';
  const investmentStart = searchParams.get('activity_from');
  const investmentEnd = searchParams.get('activity_to');
  const investmentRange = investmentStart && investmentEnd ? { start_date: investmentStart, end_date: investmentEnd } : undefined;
  const showInvestmentPortfolio = !investmentActivity;
  const openInvestment = (currency = 'all', activity = false, range?: Pick<ReportFilters, 'start_date' | 'end_date'>) => {
    const next = new URLSearchParams(searchParams);
    next.set('view', 'investments');
    next.delete('budget');
    if (currency === 'all') next.delete('holdings_currency');
    else next.set('holdings_currency', currency);
    if (activity) next.set('investment_tab', 'activity');
    else next.delete('investment_tab');
    if (range) {
      next.set('activity_from', range.start_date);
      next.set('activity_to', range.end_date);
    } else {
      next.delete('activity_from');
      next.delete('activity_to');
    }
    setSearchParams(next);
  };
  const openReport = (tab: string, range: ReportFilters) => {
    const next = new URLSearchParams(searchParams);
    next.set('view', 'reports');
    next.set('report', tab);
    next.set('report_from', range.start_date);
    next.set('report_to', range.end_date);
    next.set('report_currency', range.currency);
    next.delete('budget');
    setSearchParams(next);
  };
  const quickExpense = activeFinanceView === 'transactions' && !routedPanel && locationState?.newExpense === true;
  const [localPanel, setLocalPanel] = useState<{ key: string; panel: LocalPanel } | null>(() =>
    quickExpense ? { key: locationKey, panel: 'editor' } : null);
  const transactionPanel = (localPanel?.key === locationKey ? localPanel.panel : null)
    ?? (receiptView ? 'receipts' : routedPanel);
  const setTransactionPanel = (panel: LocalPanel | null) => setLocalPanel(panel ? { key: locationKey, panel } : null);
  const closeEditor = () => setLocalPanel(current =>
    current?.key === locationKey && current.panel === 'editor' ? null : current);
  const expenseHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (quickExpense) expenseHeading.current?.focus();
  }, [quickExpense]);
  const [receiptExpense, setReceiptExpense] = useState<ExpenseDraft | null>(null);
  const [receiptMatch, setReceiptMatch] = useState('');
  const [receiptAcknowledgment, setReceiptAcknowledgment] = useState('');
  const receiptMatches = useReceiptMatches(receiptExpense);
  const receiptDecisionRequired = !!receiptMatches.data?.length;
  const receiptMatchVersion = receiptDecisionRequired ? JSON.stringify(receiptMatches.data) : '';
  const keepReceiptSeparate = !!receiptMatchVersion && receiptAcknowledgment === receiptMatchVersion;
  const importStatementRef = useRef<HTMLButtonElement>(null);
  const reviewTransactionsRef = useRef<HTMLElement>(null);
  const transactionListHeading = useRef<HTMLHeadingElement>(null);
  const previousTransactionView = useRef({ panel: transactionPanel, view: activeFinanceView });
  useEffect(() => {
    const previous = previousTransactionView.current;
    if (!transactionPanel && activeFinanceView === 'transactions') {
      if (previous.panel === 'history' || previous.panel === 'category-review' || previous.view === 'expense-receipts') {
        reviewTransactionsRef.current?.focus();
      }
      if (previous.panel === 'import') importStatementRef.current?.focus();
    }
    previousTransactionView.current = { panel: transactionPanel, view: activeFinanceView };
  }, [activeFinanceView, transactionPanel]);
  const closeStatementImport = () => {
    selectFinanceView('transactions');
  };
  const [refundPurchaseId, setRefundPurchaseId] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundDate, setRefundDate] = useState('');
  const [showUsd, setShowUsd] = useState(false);
  const holdingsLayoutKey = ownerId ? `lifeos-finance-holdings-layout:${ownerId}` : null;
  const [holdingsLayout, setHoldingsLayout] = useState<{ key: string | null; grid: boolean }>();
  const holdingsGrid = holdingsLayout?.key === holdingsLayoutKey ? holdingsLayout.grid
    : readLocalWorkspace<string>(holdingsLayoutKey, 'list') === 'grid';
  const changeHoldingsLayout = (grid: boolean) => {
    setHoldingsLayout({ key: holdingsLayoutKey, grid });
    writeLocalWorkspace(holdingsLayoutKey, grid ? 'grid' : 'list');
  };
  const [holdingPriceReview, setHoldingPriceReview] = useState(false);
  const [transactionsGrid, setTransactionsGrid] = useState(false);
  const supportsUsd = viewMode === 'transactions' ? transactionPanel === null
    : ['dashboard', 'budgets', 'summary', 'cashflow', 'accounts'].includes(viewMode);
  const reportingMonth = reportingDate.slice(0, 7);
  const [overviewMonth, setOverviewMonth] = useState('');
  const [overviewCurrency, setOverviewCurrency] = useState('USD');

  useEffect(() => subscribeToReportingDate(setReportingDate), []);

  const invalidateTransactionReports = () => refreshFinance(queryClient, 'transactions');
  const onStatementChanged = () => {
    invalidateTransactionReports();
    void queryClient.invalidateQueries({ queryKey: statementImportsKey });
  };

  useEffect(() => {
    if (historyYear === filterYear.current) return;
    filterYear.current = historyYear;
    setFilterStartDate('');
    setFilterEndDate('');
    setTransactionPage(0);
  }, [historyYear]);

  useEffect(() => {
    if (!filterStorageKey) return;
    const filterValues = new URLSearchParams({
      type: filterType, category: filterCategory, account: filterAccount,
      from: filterStartDate, to: filterEndDate, year: String(historyYear ?? ''),
    });
    try {
      if (filterType === 'all' && !filterCategory && !filterAccount && !filterStartDate && !filterEndDate) {
        window.sessionStorage.removeItem(filterStorageKey);
      } else {
        window.sessionStorage.setItem(filterStorageKey, filterValues.toString());
      }
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      setFilterStorageFailed(true);
    }
  }, [filterStorageKey, filterType, filterCategory, filterAccount, filterStartDate, filterEndDate, historyYear]);

  const financialHistoryDate = historyYear === null || reportingDate.startsWith(String(historyYear)) ? reportingDate
    : historyYear < Number(reportingDate.slice(0, 4)) ? yearEnd : yearStart;
  const startFilter = filterStartDate && filterStartDate > yearStart ? filterStartDate : yearStart;
  const endFilter = filterEndDate && (!yearEnd || filterEndDate < yearEnd) ? filterEndDate : yearEnd;
  const transactionFilters = statementScope ?? {
    type: filterType === 'all' ? undefined : filterType,
    category: filterCategory || undefined,
    account_id: filterAccount || undefined,
    start_date: startFilter || undefined,
    end_date: endFilter || undefined,
    search: filterDescription || undefined,
  };
  const hasTransactionFilters = Boolean(statementScope || filterType !== 'all' || filterCategory || filterAccount ||
    filterStartDate || filterEndDate || filterDescription);
  const invalidDateRange = !statementScope && Boolean(startFilter && endFilter && startFilter > endFilter);
  const transactionOffset = transactionPage * transactionPageSize;
  const transactionQuery = useQuery({
    queryKey: ['transactions', transactionFilters, transactionPage],
    queryFn: ({ signal }) => api.get<{ rows: Transaction[]; total: number; categories: string[];
      category_entries?: { kind: TransactionType; label: string }[] }>('/transactions', {
      params: { ...transactionFilters, view: 'page', limit: transactionPageSize, offset: transactionOffset },
      signal,
    }).then(res => res.data),
    enabled: viewMode === 'transactions' && !transactionPanel && !invalidDateRange,
  });
  const { data: transactionData } = transactionQuery;
  const transactions = transactionData?.rows ?? [];
  const transactionTotal = transactionData?.total;
  const lastTransactionPage = Math.max(0, Math.ceil((transactionTotal ?? 0) / transactionPageSize) - 1);
  const transactionPageOutOfRange = transactionTotal !== undefined && transactionPage > lastTransactionPage;
  useEffect(() => {
    if (transactionPageOutOfRange) setTransactionPage(lastTransactionPage);
  }, [transactionPageOutOfRange, lastTransactionPage]);

  const transactionExport = useMutation({
    mutationFn: async ({ format, filters }: { format: 'csv' | 'pdf'; filters: typeof transactionFilters }) => {
      const { data } = await api.get<Transaction[]>('/transactions', { params: { ...filters, view: 'export' } });
      if (!data.length) throw new Error('No matching transactions remain to export.');
      if (format === 'csv') exportTransactionsToCSV(data);
      else await exportToPDF('Transactions', data.map(row => ({ ...row, type: row.refund_of_id ? 'refund' : row.allocation_kind ?? row.type })), [
        { key: 'transaction_date', label: 'Date' },
        { key: 'type', label: 'Type' },
        { key: 'amount', label: 'Amount' },
        { key: 'currency', label: 'Currency' },
        { key: 'category', label: 'Category' },
      ], 'transactions-export');
    },
  });
  const resetTransactionPage = () => {
    setTransactionPage(0);
    if (transactionExport.isError) transactionExport.reset();
  };
  const clearTransactionFilters = () => {
    setFilterType('all');
    setFilterCategory('');
    setFilterAccount('');
    setFilterStartDate('');
    setFilterEndDate('');
    setDescriptionInput('');
    setFilterDescription('');
    resetTransactionPage();
  };
  const reviewSavedCategory = (kind: TransactionType, label: string) => {
    clearTransactionFilters();
    setFilterType(kind);
    setFilterCategory(label);
    const next = new URLSearchParams(searchParams);
    ['year', 'previous', 'transaction', 'statement_account', 'statement_currency', 'statement_from', 'statement_to'].forEach(key => next.delete(key));
    if (next.toString() !== searchParams.toString()) setSearchParams(next);
  };
  const refundQuery = useQuery({
    queryKey: ['transactions', 'refunds', refundPurchaseId],
    queryFn: ({ signal }) => api.get<ExpenseRefunds>(`/transactions/${refundPurchaseId}/refunds`, { signal }).then(res => res.data),
    enabled: viewMode === 'transactions' && transactionPanel === 'refunds' && !!refundPurchaseId,
  });
  const saveRefund = useMutation({
    mutationFn: () => api.post(`/transactions/${refundPurchaseId}/refunds`, {
      amount: refundAmount, transaction_date: refundDate,
    }),
    onSuccess: () => {
      setRefundAmount('');
      return invalidateTransactionReports();
    },
  });
  const removeRefund = useMutation({
    mutationFn: (id: string) => api.delete(`/transactions/${id}`),
    onSuccess: invalidateTransactionReports,
  });
  const refundBusy = saveRefund.isPending || removeRefund.isPending;
  const openRefunds = (id: string) => {
    saveRefund.reset();
    removeRefund.reset();
    setRefundPurchaseId(id);
    setRefundAmount('');
    setRefundDate(new Date().toISOString().slice(0, 10));
    setTransactionPanel('refunds');
  };
  const accountQuery = useQuery<TransactionAccount[]>({
    queryKey: ['financial-accounts', true],
    queryFn: () => api.get('/financial-accounts?include_archived=true').then(res => res.data),
    enabled: viewMode === 'transactions' || viewMode === 'investments',
  });
  const accounts = accountQuery.data ?? [];
  const findAccount = (id: string | null) => accounts.find(account => account.id === id);
  const linkedAccountLabel = (id: string | null) => {
    const account = findAccount(id);
    return account ? accountLabel(account) : 'Linked account';
  };
  const transactionAccount = (transaction: Transaction) => transaction.type === 'transfer'
    ? `From ${linkedAccountLabel(transaction.financial_account_id)} to ${linkedAccountLabel(transaction.destination_account_id)}`
    : transaction.financial_account_id ? linkedAccountLabel(transaction.financial_account_id) : transaction.account?.replace(/_/g, ' ');
  const categories = transactionData?.categories ?? [];
  const transactionQuickFilters = <>
    <select aria-label="Filter by transaction type" value={filterType} onChange={event => {
      setFilterType(event.target.value as 'all' | TransactionType);
      setFilterCategory('');
      resetTransactionPage();
    }}>
      <option value="all">All types</option>
      <option value="income">Income</option>
      <option value="expense">Expense</option>
      <option value="savings">Savings contribution</option>
      <option value="investment">Investment contribution</option>
      <option value="transfer">Transfer</option>
    </select>
    <select aria-label="Filter by transaction category" value={filterCategory}
      onChange={event => { setFilterCategory(event.target.value); resetTransactionPage(); }}>
      <option value="">All categories</option>
      {filterCategory && !categories.includes(filterCategory) && <option>{filterCategory}</option>}
      {categories.map(category => <option key={category}>{category}</option>)}
    </select>
    <select aria-label="Filter by transaction account" value={filterAccount}
      onChange={event => { setFilterAccount(event.target.value); resetTransactionPage(); }}>
      <option value="">All accounts</option>
      {accounts.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
    </select>
  </>;

  // Transaction summary query
  const { data: summary, isLoading: summaryLoading, error: summaryError } = useQuery({
    queryKey: yearRange ? ['transaction-summary', yearRange] : ['transaction-summary'],
    queryFn: ({ signal }) => api.get<TransactionSummary>('/transactions/summary', { params: yearRange, signal }).then(res => res.data),
    enabled: viewMode === 'summary',
  });

  // Financial dashboard query
  const { data: dashboardData, isLoading: dashboardLoading, error: dashboardError } = useQuery({
    queryKey: historyYear === null ? ['financial-dashboard', reportingDate, overviewMonth]
      : ['financial-dashboard', reportingDate, overviewMonth, historyYear],
    queryFn: () => api.get('/financial-dashboard', {
      params: overviewMonth ? { year: Number(overviewMonth.slice(0, 4)), month: Number(overviewMonth.slice(5)) }
        : { latest_if_empty: 'true', year: historyYear ?? undefined },
    }).then(res => res.data),
    enabled: viewMode === 'dashboard',
  });
  const currencyOverviews: (Overview & { currency: string })[] = dashboardData?.by_currency ?? [];
  const currencyOverview = currencyOverviews.find(row => row.currency === overviewCurrency) ?? currencyOverviews[0];
  const overview: Overview | undefined = currencyOverview ?? dashboardData?.overview;
  const effectiveMonth: string = dashboardData?.period.start_date.slice(0, 7) ?? financialHistoryDate.slice(0, 7);
  const overviewScope = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${overviewMonth || effectiveMonth}-01T00:00:00Z`));
  const overviewPeriod = overviewMonth ? 'Selected month' : historyYear !== null ? `${historyYear} activity`
    : effectiveMonth === reportingMonth ? 'Current month' : 'Latest month with income or expenses';
  const overviewDate = effectiveMonth === reportingMonth ? reportingDate : dashboardData?.period.end_date ?? reportingDate;
  const overviewLimits: BudgetSpending[] = dashboardData?.budgets ?? [];
  const overviewGoals: SavingsGoal[] = dashboardData?.savings_goals ?? [];
  const overviewTransactions: Transaction[] = dashboardData?.recent_transactions ?? [];
  const usdTransactions: Transaction[] = viewMode === 'transactions' ? transactions ?? [] :
    viewMode === 'dashboard' ? overviewTransactions : [];
  const transactionRates = useUsdRates(
    usdTransactions.filter(t => t.currency && t.currency !== 'USD').map(t => t.transaction_date),
    showUsd && supportsUsd && (viewMode === 'transactions' || viewMode === 'dashboard'), reportingDate
  );

  // Cash flow query
  const { data: cashFlow, isLoading: cashFlowLoading, error: cashFlowError } = useQuery<CashMonth[]>({
    queryKey: yearRange ? ['cash-flow', yearRange] : ['cash-flow'],
    queryFn: () => api.get('/financial-dashboard/cash-flow', { params: yearRange }).then(res => res.data),
    enabled: viewMode === 'cashflow',
  });

  // Budgets query
  const { data: budgets, isLoading: budgetsLoading, error: budgetsError } = useQuery<Budget[]>({
    queryKey: ['budgets'],
    queryFn: ({ signal }) => api.get('/budgets', { signal }).then(res => res.data),
    enabled: recurringLimitsVisible,
  });

  // Budget summary query (with spending)
  const { data: budgetSummary, isLoading: budgetSummaryLoading, error: budgetSummaryError } = useQuery<BudgetSpending[]>({
    queryKey: ['budget-summary', reportingDate],
    queryFn: ({ signal }) => api.get('/budgets/summary', { signal }).then(res => res.data),
    enabled: recurringLimitsVisible,
  });

  // Savings goals query
  const { data: savingsGoals, isLoading: goalsLoading, error: goalsError } = useQuery<SavingsGoal[]>({
    queryKey: ['savings-goals'],
    queryFn: ({ signal }) => api.get('/savings-goals', { signal }).then(res => res.data),
    enabled: viewMode === 'goals',
  });

  // Financial plans query
  const { data: financialPlans, isLoading: plansLoading, error: plansError } = useQuery<FinancialPlan[]>({
    queryKey: ['financial-plans'],
    queryFn: () => api.get('/financial-plans').then(res => res.data),
    enabled: viewMode === 'goals',
  });

  // Investment summary query
  const { data: investmentSummary, isLoading: investmentSummaryLoading, error: investmentSummaryError } = useQuery<InvestmentTotals[]>({
    queryKey: ['investment-summary', reportingDate],
    queryFn: () => api.get('/investments/summary').then(res => res.data),
    enabled: viewMode === 'investments',
    refetchInterval: viewMode === 'investments' ? 5 * 60 * 1000 : false,
  });

  const priceCheck = useQuery<InvestmentPriceCheckReport | null>({
    queryKey: ['investment-price-check'],
    queryFn: () => api.get('/investments/price-check').then(res => res.data),
    enabled: viewMode === 'investments',
    refetchInterval: viewMode === 'investments' ? 5_000 : false,
  });
  const priceCheckDate = priceCheck.data?.price_date;
  const priceCheckStartedAt = priceCheck.data?.started_at;
  const priceCheckStatus = priceCheck.data?.status;
  useEffect(() => {
    if (priceCheckStatus === 'finished') {
      void queryClient.invalidateQueries({ queryKey: ['investments'] });
      void queryClient.invalidateQueries({ queryKey: ['investment-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['live-net-worth'] });
    }
  }, [priceCheckDate, priceCheckStartedAt, priceCheckStatus, queryClient]);

  // Net worth snapshots query
  const { data: netWorthSnapshots, isLoading: netWorthLoading, error: netWorthError } = useQuery({
    queryKey: ['net-worth', historyYear],
    queryFn: ({ signal }) => fetchHistory<NetWorthSnapshot>('/net-worth', historyYear, signal),
    enabled: viewMode === 'networth',
  });

  // Transaction form
  const { register: registerTransaction, handleSubmit: handleTransactionSubmit, reset: resetTransaction, setValue: setTransactionValue, watch: watchTransaction } = useForm<TransactionForm>({
    defaultValues: {
      type: 'expense',
      amount: '',
      category: '',
      description: '',
      transaction_date: quickExpense ? format(new Date(), 'yyyy-MM-dd') : new Date().toISOString().split('T')[0],
      payment_method: '',
      tags: '',
      is_recurring: false,
      frequency: '',
      account: '',
      financial_account_id: '',
      destination_account_id: '',
    },
  });

  // Budget form
  const { register: registerBudget, handleSubmit: handleBudgetSubmit, reset: resetBudget, setValue: setBudgetValue, watch: watchBudget } = useForm<BudgetForm>({
    defaultValues: {
      category: '',
      budget_amount: 0,
      period: 'monthly',
      start_date: new Date().toISOString().split('T')[0],
      end_date: '',
      description: '',
    },
  });

  // Savings goal form
  const { register: registerGoal, handleSubmit: handleGoalSubmit, reset: resetGoal, setValue: setGoalValue, watch: watchGoal } = useForm<SavingsGoalForm>({
    defaultValues: {
      name: '',
      currency: 'USD',
      target_amount: 0,
      current_amount: 0,
      target_date: '',
      description: '',
      status: 'active',
      is_emergency_fund: false,
      ...emptySavingsGoalProgress, progress_from: reportingDate,
    },
  });

  const watchTransactionIsRecurring = watchTransaction('is_recurring');
  const transactionType = watchTransaction('type');
  const savedTransactionCategory = watchTransaction('category');
  const isTransfer = transactionType === 'transfer';
  const sourceAccount = findAccount(watchTransaction('financial_account_id'));
  const accountOptions = (currentId: string | null | undefined) => accounts.filter(account =>
    (!account.is_archived || account.id === currentId) &&
    (!selectedTransaction || account.currency === (selectedTransaction.currency || 'USD'))
  );

  // Investment form
  const { register: registerInvestment, handleSubmit: handleInvestmentSubmit, reset: resetInvestment, watch: watchInvestment } = useForm<InvestmentForm>({
    defaultValues: newInvestment(),
  });
  const investmentCurrency = selectedInvestment?.currency ?? findAccount(watchInvestment('financial_account_id'))?.currency ?? 'USD';
  const investmentType = watchInvestment('type');
  const supportsAutomaticPrice = investmentCurrency === 'USD' && (investmentType === 'stock' || investmentType === 'etf');
  const enteredInvestmentPrice = watchInvestment('current_price');
  const requiresValuationDate = enteredInvestmentPrice !== '' && (selectedInvestment?.current_price == null ||
    Number(enteredInvestmentPrice) !== Number(selectedInvestment.current_price) || selectedInvestment.valuation_date !== null);

  // Net worth form
  const { register: registerNetWorth, handleSubmit: handleNetWorthSubmit, reset: resetNetWorth, setValue: setNetWorthValue } = useForm<NetWorthForm>({
    defaultValues: {
      snapshot_date: new Date().toISOString().split('T')[0],
      total_assets: 0,
      total_liabilities: 0,
      notes: '',
    },
  });

  // Transaction mutations
  const attachReceipt = useMutation({
    mutationFn: ({ draftId, matchId }: { draftId: string; matchId: string }) => linkReceipt(draftId, matchId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['finance-receipt-drafts', ownerId] });
      setWriteNotice('transactions', { message: 'Receipt linked. No expense was created.', error: false });
      selectFinanceView('transactions');
      setReceiptExpense(null);
      resetTransaction();
      closeEditor();
    },
  });
  const receiptBlocked = !!receiptExpense && (attachReceipt.isPending ||
    (receiptMatches.isEnabled && (!receiptMatches.isSuccess || receiptMatches.isFetching)) ||
    (receiptDecisionRequired && !keepReceiptSeparate));
  const createTransactionMutation = useMutation({
    mutationFn: ({ data, draft }: { data: TransactionForm; draft: ExpenseDraft | null }) =>
      createTransaction(data, draft?.id, undefined, receiptDecisionRequired && keepReceiptSeparate),
    onError: (error, variables, context) => {
      writeFeedback.onError(error, variables, context);
      if (variables.draft) void receiptMatches.refetch();
    },
    onSuccess: (_, { draft }) => {
      invalidateTransactionReports();
      if (draft) {
        void queryClient.invalidateQueries({ queryKey: ['finance-receipt-drafts', ownerId] });
        setWriteNotice('transactions', { message: 'Expense saved and receipt linked.', error: false });
        selectFinanceView('transactions');
      }
      setReceiptExpense(null);
      resetTransaction();
      closeEditor();
    },
    onMutate: writeFeedback.onMutate,
  });

  const updateTransactionMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: TransactionForm }) =>
      api.put(`/transactions/${id}`, transactionPayload(data)),
    onSuccess: () => {
      invalidateTransactionReports();
      if (linkedTransactionId) void queryClient.invalidateQueries({ queryKey: ['linked-transaction', linkedTransactionId] });
      resetTransaction();
      closeEditor();
      setIsEditing(false);
      setSelectedTransaction(null);
    },
    ...writeFeedback,
  });

  const deleteTransactionMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/transactions/${id}`),
    onMutate: beginWrite,
    onSuccess: (_, id, origin) => {
      invalidateTransactionReports();
      if (selectedTransaction?.id === id) {
        setSelectedTransaction(null);
      }
      reportRemoval('Transaction removed.', origin);
    },
  });

  // Budget mutations
  const createBudgetMutation = useMutation({
    mutationFn: (data: BudgetForm) => api.post('/budgets', { ...data, end_date: data.end_date || null }),
    onSuccess: () => {
      void refreshFinance(queryClient, 'budgets');
      resetBudget();
      setShowBudgetForm(false);
    },
    ...writeFeedback,
  });

  const updateBudgetMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: BudgetForm }) =>
      api.put(`/budgets/${id}`, { ...data, end_date: data.end_date || null }),
    onSuccess: () => {
      void refreshFinance(queryClient, 'budgets');
      resetBudget();
      setShowBudgetForm(false);
      setIsEditing(false);
      setSelectedBudget(null);
    },
    ...writeFeedback,
  });

  const deleteBudgetMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/budgets/${id}`),
    onMutate: beginWrite,
    onSuccess: (_, id, origin) => {
      void refreshFinance(queryClient, 'budgets');
      if (selectedBudget?.id === id) {
        setSelectedBudget(null);
      }
      reportRemoval('Budget deleted.', origin);
    },
  });

  // Savings goal mutations
  const savingsGoalBody = ({ linked_account_id, progress_budget_category, progress_start_amount, progress_from, ...data }: Omit<SavingsGoalForm, 'currency'> & { currency?: string }) => {
    const progress = savingsGoalProgressPayload({ linked_account_id, progress_budget_category, progress_start_amount, progress_from });
    const { current_amount, ...rest } = data;
    const auto = savingsGoalUpdatesAutomatically({ linked_account_id, progress_budget_category });
    return { ...rest, ...(auto ? {} : { current_amount }), ...progress, target_date: data.target_date || null };
  };
  const createGoalMutation = useMutation({
    mutationFn: (data: SavingsGoalForm) => api.post('/savings-goals', savingsGoalBody(data)),
    onSuccess: () => {
      void refreshFinance(queryClient, 'goals');
      resetGoal();
      setShowGoalForm(false);
    },
    ...writeFeedback,
  });

  const updateGoalMutation = useMutation({
    mutationFn: ({ id, data: { currency: _currency, ...data } }: { id: string; data: SavingsGoalForm }) =>
      api.put(`/savings-goals/${id}`, savingsGoalBody(data)),
    onSuccess: () => {
      void refreshFinance(queryClient, 'goals');
      resetGoal();
      setShowGoalForm(false);
      setIsEditing(false);
      setSelectedGoal(null);
    },
    ...writeFeedback,
  });

  const deleteGoalMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/savings-goals/${id}`),
    onMutate: beginWrite,
    onSuccess: (_, id, origin) => {
      void refreshFinance(queryClient, 'goals');
      if (selectedGoal?.id === id) {
        setSelectedGoal(null);
      }
      reportRemoval('Savings goal deleted.', origin);
    },
  });

  // Financial plans mutations
  const createPlanMutation = useMutation({
    mutationFn: (data: any) => api.post('/financial-plans', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-plans'] });
      setShowPlanForm(false);
      setIsEditing(false);
      setSelectedPlan(null);
    },
    ...writeFeedback,
  });

  const updatePlanMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: any }) =>
      api.put(`/financial-plans/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-plans'] });
      setShowPlanForm(false);
      setIsEditing(false);
      setSelectedPlan(null);
    },
    ...writeFeedback,
  });

  const deletePlanMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/financial-plans/${id}`),
    onMutate: beginWrite,
    onSuccess: (_response, _id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['financial-plans'] });
      reportRemoval('Financial plan deleted.', origin);
    },
  });

  // Investment mutations
  const createInvestmentMutation = useMutation({
    mutationFn: (data: InvestmentForm) => api.post('/investments', investmentPayload(data)),
    onSuccess: () => {
      void refreshFinance(queryClient, 'holdings');
      resetInvestment();
      setShowInvestmentForm(false);
    },
    ...writeFeedback,
  });

  const updateInvestmentMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: InvestmentForm }) =>
      api.put(`/investments/${id}`, investmentPayload(data)),
    onSuccess: () => {
      void refreshFinance(queryClient, 'holdings');
      resetInvestment();
      setShowInvestmentForm(false);
      setIsEditing(false);
      setSelectedInvestment(null);
    },
    ...writeFeedback,
  });

  const deleteInvestmentMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/investments/${id}`),
    onMutate: beginWrite,
    onSuccess: (_, id, origin) => {
      void refreshFinance(queryClient, 'holdings');
      if (selectedInvestment?.id === id) {
        setSelectedInvestment(null);
      }
      reportRemoval('Holding deleted.', origin);
    },
  });

  // Net worth mutations
  const createNetWorthMutation = useMutation({
    mutationFn: (data: NetWorthForm) => api.post('/net-worth', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['net-worth'] });
      queryClient.invalidateQueries({ queryKey: ['latest-net-worth'] });
      resetNetWorth();
      setShowNetWorthForm(false);
    },
    ...writeFeedback,
  });

  const updateNetWorthMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<NetWorthForm> }) =>
      api.put(`/net-worth/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['net-worth'] });
      queryClient.invalidateQueries({ queryKey: ['latest-net-worth'] });
      resetNetWorth();
      setShowNetWorthForm(false);
      setIsEditing(false);
      setSelectedNetWorth(null);
    },
    ...writeFeedback,
  });

  const deleteNetWorthMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/net-worth/${id}`),
    onMutate: beginWrite,
    onSuccess: (_, id, origin) => {
      queryClient.invalidateQueries({ queryKey: ['net-worth'] });
      queryClient.invalidateQueries({ queryKey: ['latest-net-worth'] });
      if (selectedNetWorth?.id === id) {
        setSelectedNetWorth(null);
      }
      reportRemoval('Net worth snapshot deleted.', origin);
    },
  });

  const deleteRecord = (record: { id: string }, kind: string, name: string, mutation: {
    isPending: boolean; variables: string | undefined; error: unknown; mutate: (id: string) => void;
  }, refund = false) => {
    const action = refund ? 'Remove refund' : `Delete ${kind}`;
    return <>
      <ConfirmButton className="btn-secondary finance-delete" disabled={mutation.isPending}
        aria-label={refund ? action : `Delete ${name}`} confirmationTitle={`${action} "${name}"?`}
        consequence={refund ? 'The original purchase will remain.' : 'This cannot be undone.'}
        confirmLabel={action} onConfirm={() => mutation.mutate(record.id)}>
        {refund ? action : 'Delete'}
      </ConfirmButton>
      {mutation.error && mutation.variables === record.id
        ? <ErrorMessage message={`${action} failed: ${financeErrorMessage(mutation.error)}`} /> : null}
    </>;
  };

  const recordActions = (record: { id: string }, kind: string, name: string,
    edit: () => void, mutation: Parameters<typeof deleteRecord>[3]) => (close: () => void) => <>
      <button type="button" className="btn-secondary" disabled={mutation.isPending}
        onClick={() => { close(); edit(); }}>Edit</button>
      {deleteRecord(record, kind, name, mutation)}
    </>;

  const handleCreateTransaction = () => {
    setReceiptExpense(null);
    setTransactionPanel('editor');
    setIsEditing(false);
    setSelectedTransaction(null);
    resetTransaction({
      type: 'expense',
      amount: '',
      category: '',
      description: '',
      transaction_date: new Date().toISOString().split('T')[0],
      payment_method: '',
      tags: '',
      is_recurring: false,
      frequency: '',
      account: '',
      financial_account_id: '',
      destination_account_id: '',
    });
  };

  const handleReviewExpense = (draft: ExpenseDraft) => {
    handleCreateTransaction();
    setReceiptExpense(draft);
    setReceiptMatch('');
    setReceiptAcknowledgment('');
    attachReceipt.reset();
    setTransactionValue('amount', draft.amount ?? '');
    setTransactionValue('description', draft.merchant ?? '');
    setTransactionValue('transaction_date', draft.receipt_date ?? '');
    setTransactionValue('category', draft.category ?? '');
  };

  const handleEditTransaction = (transaction: Transaction) => {
    setReceiptExpense(null);
    setSelectedTransaction(transaction);
    setIsEditing(true);
    setTransactionPanel('editor');
    setTransactionValue('type', transaction.allocation_kind ?? transaction.type);
    setTransactionValue('amount', transaction.amount);
    setTransactionValue('category', transaction.type === 'transfer' ? '' : transaction.category);
    setTransactionValue('description', transaction.description || '');
    setTransactionValue('transaction_date', transaction.transaction_date.slice(0, 10));
    setTransactionValue('payment_method', transaction.payment_method || '');
    setTransactionValue('tags', transaction.tags?.join(', ') || '');
    setTransactionValue('is_recurring', transaction.is_recurring || false);
    setTransactionValue('frequency', transaction.frequency || '');
    setTransactionValue('account', transaction.account || '');
    setTransactionValue('financial_account_id', transaction.financial_account_id || '');
    setTransactionValue('destination_account_id', transaction.destination_account_id || '');
  };

  const handleCreateBudget = () => {
    setShowBudgetForm(true);
    setIsEditing(false);
    setSelectedBudget(null);
    resetBudget({
      category: '',
      budget_amount: 0,
      period: 'monthly',
      start_date: new Date().toISOString().split('T')[0],
      end_date: '',
      description: '',
    });
  };

  const handleEditBudget = (budget: Budget) => {
    setSelectedBudget(budget);
    setIsEditing(true);
    setShowBudgetForm(true);
    setBudgetValue('category', budget.category);
    setBudgetValue('budget_amount', parseFloat(budget.budget_amount));
    setBudgetValue('period', budget.period);
    setBudgetValue('start_date', budget.start_date);
    setBudgetValue('end_date', budget.end_date || '');
    setBudgetValue('description', budget.description || '');
  };

  const handleCreateGoal = () => {
    setShowPlanForm(false);
    setChooseGoalType(false);
    setShowGoalForm(true);
    setIsEditing(false);
    setSelectedGoal(null);
    resetGoal({
      name: '',
      currency: 'USD',
      target_amount: 0,
      current_amount: 0,
      target_date: '',
      description: '',
      status: 'active',
      is_emergency_fund: false,
      ...emptySavingsGoalProgress, progress_from: reportingDate,
    });
  };

  const handleEditGoal = (goal: SavingsGoal) => {
    setShowPlanForm(false);
    setChooseGoalType(false);
    setSelectedGoal(goal);
    setIsEditing(true);
    setShowGoalForm(true);
    setGoalValue('name', goal.name);
    setGoalValue('currency', goal.currency || 'USD');
    setGoalValue('target_amount', parseFloat(goal.target_amount));
    setGoalValue('current_amount', parseFloat(goal.current_amount));
    setGoalValue('target_date', goal.target_date?.slice(0, 10) || '');
    setGoalValue('description', goal.description || '');
    setGoalValue('status', goal.status);
    setGoalValue('is_emergency_fund', goal.is_emergency_fund || false);
    setGoalValue('linked_account_id', goal.linked_account_id ?? '');
    setGoalValue('progress_budget_category', goal.progress_budget_category ?? '');
    setGoalValue('progress_start_amount', Number(goal.auto_progress ? goal.progress_start_amount ?? 0 : goal.current_amount));
    setGoalValue('progress_from', goal.progress_from ?? reportingDate);
  };

  const onTransactionSubmit = (data: TransactionForm) => {
    if (receiptBlocked) return;
    if (isEditing && selectedTransaction) {
      updateTransactionMutation.mutate({ id: selectedTransaction.id, data });
    } else {
      createTransactionMutation.mutate({ data, draft: receiptExpense });
    }
  };

  const onBudgetSubmit = (data: BudgetForm) => {
    if (isEditing && selectedBudget) {
      updateBudgetMutation.mutate({ id: selectedBudget.id, data });
    } else {
      createBudgetMutation.mutate(data);
    }
  };

  const onGoalSubmit = (data: SavingsGoalForm) => {
    if (isEditing && selectedGoal) {
      updateGoalMutation.mutate({ id: selectedGoal.id, data });
    } else {
      createGoalMutation.mutate(data);
    }
  };

  const handleCreateInvestment = () => {
    setShowInvestmentForm(true);
    setIsEditing(false);
    setSelectedInvestment(null);
    resetInvestment(newInvestment());
  };

  const handleEditInvestment = (investment: Investment) => {
    setSelectedInvestment(investment);
    setIsEditing(true);
    setShowInvestmentForm(true);
    resetInvestment({
      name: investment.name, type: investment.type, symbol: investment.symbol ?? '', quantity: investment.quantity,
      purchase_price: investment.purchase_price ?? '', current_price: investment.current_price ?? '',
      purchase_date: investment.purchase_date, valuation_date: investment.valuation_date ?? '',
      financial_account_id: investment.financial_account_id ?? '', notes: investment.notes ?? '',
    });
  };

  const handleCreateNetWorth = () => {
    setShowNetWorthForm(true);
    setIsEditing(false);
    setSelectedNetWorth(null);
    resetNetWorth({
      snapshot_date: new Date().toISOString().split('T')[0],
      total_assets: 0,
      total_liabilities: 0,
      notes: '',
    });
  };

  const handleEditNetWorth = (snapshot: NetWorthSnapshot) => {
    setSelectedNetWorth(snapshot);
    setIsEditing(true);
    setShowNetWorthForm(true);
    setNetWorthValue('snapshot_date', snapshot.snapshot_date);
    setNetWorthValue('total_assets', parseFloat(snapshot.total_assets));
    setNetWorthValue('total_liabilities', parseFloat(snapshot.total_liabilities));
    setNetWorthValue('notes', snapshot.notes || '');
  };

  const onInvestmentSubmit = (data: InvestmentForm) => {
    if (isEditing && selectedInvestment) {
      updateInvestmentMutation.mutate({ id: selectedInvestment.id, data });
    } else {
      createInvestmentMutation.mutate(data);
    }
  };

  const onNetWorthSubmit = (data: NetWorthForm) => {
    if (isEditing && selectedNetWorth) {
      updateNetWorthMutation.mutate({ id: selectedNetWorth.id, data });
    } else {
      createNetWorthMutation.mutate(data);
    }
  };

  const reviewCategories = (transactionData?.category_entries ?? []).filter(({ kind, label }) => {
    const key = label.trim().toLowerCase();
    return key && key !== 'uncategorized' &&
      !(kind === 'transfer' ? key === 'transfer' : budgetCategoryPresets(kind).some(category => category.toLowerCase() === key));
  });
  const goalRows = [
    ...(savingsGoals ?? []).map(record => ({ kind: 'savings' as const, record, name: record.name, currency: record.currency || 'USD', type: record.is_emergency_fund ? 'Emergency fund' : 'Savings goal' })),
    ...(financialPlans ?? []).map(record => ({ kind: 'plan' as const, record, name: record.title, currency: 'USD', type: record.plan_type.replace(/_/g, ' ') })),
  ].sort((a, b) => a.name.localeCompare(b.name) || a.record.id.localeCompare(b.record.id));
  const goalDuplicates = (name: string, currency: string, id?: string) => {
    const key = name.trim().replace(/\s+/g, ' ').toLowerCase();
    const matches = key ? goalRows.filter(row => row.record.id !== id && row.currency === currency &&
      row.name.trim().replace(/\s+/g, ' ').toLowerCase() === key) : [];
    return matches.length > 0 && <p role="status">Possible duplicate: {matches.map(row => `${row.name} (${row.type}, ${row.currency})`).join('; ')}. Saving will not merge records.</p>;
  };
  const startPlan = () => {
    setShowGoalForm(false); setChooseGoalType(false); setShowPlanForm(true);
    setIsEditing(false); setSelectedPlan(null); setPlanName(''); setPlanType('');
  };
  const isLinkedGoal = (row: { record: { id: string }; kind: 'savings' | 'plan' }) => row.record.id === linkedGoalId
    && (!linkedGoalKind || row.kind === linkedGoalKind);
  const goalTarget = (row: typeof goalRows[number]) => row.record.target_date?.slice(0, 10) ?? '';
  const goalDays = (row: typeof goalRows[number]) => calendarDate(goalTarget(row))
    ? daysFromReportingDate(goalTarget(row), reportingDate) : Infinity;
  const attentionWindow = 30;
  const needsGoalAttention = (row: typeof goalRows[number]) => row.record.status === 'active' && goalDays(row) <= attentionWindow;
  const visibleGoals = goalRows.filter(row => isLinkedGoal(row) || ((goalStatus === 'all' || row.record.status === goalStatus)
    && (goalCurrency === 'all' || row.currency === goalCurrency) && (goalKind === 'all' || row.kind === goalKind)));
  const activeGoals = visibleGoals.filter(row => row.record.status === 'active')
    .sort((a, b) => goalDays(a) - goalDays(b) || a.name.localeCompare(b.name));
  const renderGoal = (row: typeof goalRows[number]) => {
    const { record, kind, name, currency, type } = row;
    const current = record.current_amount == null ? null : String(record.current_amount);
    const planPercent = kind === 'plan' && current !== null && Number(record.target_amount) > 0
      ? 100 * Number(current) / Number(record.target_amount) : null;
    const actions = kind === 'savings' ? recordActions(record, 'savings goal', name, () => handleEditGoal(record), deleteGoalMutation)
      : recordActions(record, 'financial plan', name, () => {
        setShowGoalForm(false); setChooseGoalType(false); setSelectedPlan(record);
        setPlanName(name); setPlanType(record.plan_type); setIsEditing(true); setShowPlanForm(true);
      }, deletePlanMutation);
    const autoGoal = kind === 'savings' && record.auto_progress;
    const amountLabel = kind === 'savings' ? autoGoal ? 'Saved' : 'Manual savings' : record.plan_type === 'debt_payoff' ? 'Paid down' : 'Recorded progress';
    const outstanding = current === null ? null : financeCents(String(record.target_amount)) - financeCents(current);
    const planProgress = planPercent !== null && <progress aria-label={`${name} progress`} max={100}
      value={Math.min(100, Math.max(0, planPercent))} />;
    return <FinanceRecordCard title={name} actions={actions} selected={isLinkedGoal(row)} summary={<>
      <span className="finance-goal-badges">
        <small className="finance-goal-type">{kind === 'plan' ? `Plan: ${type}` : type}</small>
        <small className="finance-pill">{currency}</small>
        {autoGoal && <small className="finance-pill finance-goal-auto" title="Updates automatically">⟳ Auto</small>}
        {record.status !== 'active' && <small className="finance-pill" data-status={record.status}>{record.status || 'Status not recorded'}</small>}
        {needsGoalAttention(row) && <small className="finance-pill finance-goal-attention">
          {goalDays(row) < 0 ? 'Past target date' : goalDays(row) === 0 ? 'Due today' : `Due within ${attentionWindow} days`}
        </small>}
      </span>
      <span className="finance-goal-amount">{amountLabel}: <span>{current === null ? 'Not recorded' : goalMoney(current, currency)}</span> / <span>{goalMoney(record.target_amount, currency)}</span></span>
      {kind === 'savings' && <SavingsProgress name={name} current={current} target={record.target_amount} />}
      {planPercent !== null && <span className="savings-progress finance-plan-progress">
        <span className="savings-progress-label">{planPercent.toFixed(1)}% complete</span>{planProgress}
      </span>}
      <span className="finance-goal-meta">
        {outstanding !== null && <small>{financeMoneyFromCents(currency, outstanding > 0n ? outstanding : 0n)} remaining</small>}
        {calendarDate(goalTarget(row)) && <small>Target: <time dateTime={goalTarget(row)}>
          {format(parseISO(goalTarget(row)), 'MMM d, yyyy')}</time></small>}
      </span>
    </>}>{() => <>
      {kind === 'savings' ? <SavingsProgress name={name} current={current} target={record.target_amount} />
        : planProgress}
      {record.description && <p>{record.description}</p>}
      {kind === 'savings' && record.linked_account_id && <LinkedGoalAccount id={record.linked_account_id} />}
      {autoGoal && <SavingsGoalContributions goalId={record.id} currency={currency} />}
      {kind === 'savings' ? <GoalAllocations goalId={record.id} currency={currency} reportingDate={reportingDate} />
        : <>
          <dl className="finance-metrics">
            <div><dt>Priority</dt><dd>{record.priority}</dd></div>
            {record.monthly_contribution != null && <div><dt>Monthly contribution</dt><dd>{goalMoney(record.monthly_contribution, currency)}</dd></div>}
            {Number(record.interest_rate) > 0 && <div><dt>Interest rate</dt><dd>{record.interest_rate}%</dd></div>}
          </dl>
          {record.notes && <p>{record.notes}</p>}
        </>}
    </>}</FinanceRecordCard>;
  };
  const renderGoalList = (rows: typeof goalRows) => <ul className="finance-goal-grid" data-grid={goalsGrid || undefined} role="list">
    {rows.map(row => <li key={`${row.kind}:${row.record.id}`}>{renderGoal(row)}</li>)}
  </ul>;
  const usdEstimateToggle = <label>
    <input type="checkbox" checked={showUsd} onChange={event => setShowUsd(event.target.checked)} /> Show USD estimates
  </label>;
  const budgetDisplaySettings = <DetailPanel title="Budget display settings" trigger={showUsd ? 'Display · USD on' : 'Display'}>
    {() => <>
      {usdEstimateToggle}
      {showUsd && <UsdReport scope="budgets" reportingDate={reportingDate} />}
    </>}
  </DetailPanel>;
  return (
    <div className={`financial${viewMode === 'transactions' && !transactionPanel ? ' financial-transaction-list' : ''}`}>
      <div className="page-header history-heading">
        <h1>Finance</h1>
        {(activeFinanceView === 'transactions' ? !transactionPanel
          : activeFinanceView === 'cashflow' || activeFinanceView === 'networth') && <HistoryYearPicker />}
      </div>
      {linkedTransactionId && <section className="dashboard-card" aria-label="Transaction from search">
        {searchParams.has('budget_actual') && <button type="button" className="btn-primary" onClick={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('transaction');
          next.set('view', 'budgets');
          next.set('budget', 'planner');
          setSearchParams(next, { replace: true });
        }}>Back to budget actual</button>}
        <button type="button" className="btn-secondary" onClick={() => {
          const next = new URLSearchParams(searchParams);
          for (const key of ['transaction', 'budget_actual', 'actual_period', 'actual_date', 'actual_currency', 'actual_month']) next.delete(key);
          setSearchParams(next, { replace: true });
        }}>Close search result</button>
        {linkedTransaction.isPending && <p role="status">Opening transaction…</p>}
        {linkedTransaction.isError && <ErrorMessage message={financeErrorMessage(linkedTransaction.error)}
          onRetry={() => void linkedTransaction.refetch()} />}
        {linkedTransaction.data && <div>
          <h2>{linkedTransaction.data.description || linkedTransaction.data.category}</h2>
          <p>{transactionAmount(linkedTransaction.data)}</p>
          <p>{linkedTransaction.data.transaction_date.slice(0, 10)} · {linkedTransaction.data.allocation_kind ?? linkedTransaction.data.type} · {linkedTransaction.data.category}</p>
          {searchParams.has('budget_actual') && (linkedTransaction.data.refund_of_id || linkedTransaction.data.has_refunds) &&
            <DetailPanel title="Refund and original purchase" trigger={linkedTransaction.data.refund_of_id ? 'View original purchase' : 'View refund history'}>
              {() => <BudgetRefundSource transaction={linkedTransaction.data!} period={searchParams.get('actual_period')} />}
            </DetailPanel>}
          {activeFinanceView === 'transactions' && !transactionPanel && linkedTransaction.isSuccess &&
            !linkedTransaction.data.refund_of_id && !linkedTransaction.data.has_refunds &&
            <CardActions name="saved transaction">{close =>
              <button type="button" className="btn-secondary" disabled={refundBusy || linkedTransaction.isFetching}
                onClick={() => { close(); if (linkedTransaction.data) handleEditTransaction(linkedTransaction.data); }}>Edit saved transaction</button>
            }</CardActions>}
        </div>}
      </section>}
      <FinanceNavigation active={activeFinanceView} routedPanel={routedPanel} disabled={refundBusy}
        budget={budgetWorkspaceVisible ? { view: budgetView, onSelect: selectBudgetView } : undefined}
        onSelect={(view, panel) => {
          if (view === 'budgets' && budgetWorkspaceVisible) selectBudgetView('overview');
          else selectFinanceView(view, panel);
        }} />
      {budgetWorkspaceVisible && budgetView !== 'planner' && budgetView !== 'overview' &&
        <div className="finance-budget-display">{budgetDisplaySettings}</div>}
      <div className={`grouped-view-actions${viewMode === 'transactions' && !transactionPanel ? ' transaction-page-heading' : ''}`}>
          {viewMode === 'transactions' && !transactionPanel &&
            <h2 id="transaction-list-title" tabIndex={-1} ref={transactionListHeading}>Transactions</h2>}
          {activeFinanceView === 'transactions' && transactionPanel !== 'import' && (
            <div className="finance-actions transaction-toolbar">
              <button onClick={handleCreateTransaction} className="btn-primary" disabled={refundBusy || !!routedPanel} aria-expanded={transactionPanel === 'editor'}>
                + New<span className="transaction-label-extra"> transaction</span>
              </button>
              <button ref={importStatementRef} type="button" className="btn-secondary" disabled={refundBusy}
                onClick={() => selectFinanceView('transactions', 'import')}>Import<span className="transaction-label-extra"> statement</span></button>
              {!transactionPanel && <details className="transaction-more-actions">
                <summary className="btn-secondary" aria-label="More actions">
                  <span className="transaction-more-label">More actions</span>
                  <span className="transaction-more-icon" aria-hidden="true">⋯</span>
                </summary>
                <div className="finance-actions">
                  {reviewCategories.length > 0 && <DetailPanel title="Saved categories to review" trigger="Review saved categories">
                    {close => <>
                      <p>These names are not in the catalog for the recorded type. Open a category to review its transactions across all dates. Nothing changes until you save an edit.</p>
                      <ul className="saved-category-review-list">{reviewCategories.map(({ kind, label }) =>
                        <li key={`${kind}:${label}`}>
                          <span><strong>{label}</strong> · {kind === 'transfer' ? 'Transfer' : financeCategoryLabels[kind]}</span>
                          <button type="button" className="btn-secondary"
                            aria-label={`Review ${label} ${kind} transactions`} onClick={event => {
                              close();
                              const details = event.currentTarget.closest('details');
                              if (details) details.open = false;
                              reviewSavedCategory(kind, label);
                              transactionListHeading.current?.focus();
                            }}>Review transactions</button>
                        </li>)}</ul>
                    </>}
                  </DetailPanel>}
                  <button type="button" className="btn-secondary"
                    onClick={() => selectFinanceView('categories')}>Category catalog</button>
                  {!invalidDateRange && !transactionQuery.isError && !!transactionTotal &&
                    (['csv', 'pdf'] as const).map(format =>
                      <button key={format} type="button" className="btn-secondary" disabled={transactionExport.isPending}
                        onClick={() => transactionExport.mutate({ format, filters: transactionFilters })}>
                        Export {format.toUpperCase()}
                      </button>)}
                </div>
              </details>}
              {!transactionPanel && <details className="transaction-review-actions" onKeyDown={event => {
                if (event.key !== 'Escape' || !event.currentTarget.open) return;
                event.stopPropagation();
                event.currentTarget.open = false;
                reviewTransactionsRef.current?.focus();
              }}>
                <summary ref={reviewTransactionsRef} className="btn-secondary">Review<span className="transaction-label-extra"> transactions</span></summary>
                <div className="transaction-review-shortcuts" role="group" aria-label="Transaction review shortcuts">
                  <button type="button" className="btn-secondary" aria-labelledby="review-transaction-categories"
                    aria-describedby="review-transaction-categories-help" onClick={() => setTransactionPanel('category-review')}>
                    <strong id="review-transaction-categories">Review categories</strong>
                    <small id="review-transaction-categories-help">Check suggestions and fill in missing categories.</small>
                  </button>
                  <button type="button" className="btn-secondary" aria-labelledby="review-transaction-expenses"
                    aria-describedby="review-transaction-expenses-help" onClick={() => selectFinanceView('expense-receipts', undefined, true)}>
                    <strong id="review-transaction-expenses">Expense drafts</strong>
                    <small id="review-transaction-expenses-help">Compare receipts with saved transactions before adding anything.</small>
                  </button>
                  <button type="button" className="btn-secondary" aria-labelledby="review-transaction-imports"
                    aria-describedby="review-transaction-imports-help" onClick={() => selectFinanceView('transactions', 'history', true)}>
                    <strong id="review-transaction-imports">Import history</strong>
                    <small id="review-transaction-imports-help">See which statements were imported and what they added.</small>
                  </button>
                </div>
              </details>}
            </div>
          )}
      </div>

      {notice && (notice.error
        ? <ErrorMessage message={notice.message} onDismiss={() => setWriteNotice(activeFinanceView)} />
        : <p role="status">{notice.message}</p>)}
      {supportsUsd && viewMode !== 'dashboard' && viewMode !== 'budgets' && viewMode !== 'summary'
        && (viewMode !== 'transactions' || transactionPanel) && <p>{usdEstimateToggle}</p>}
      {showUsd && viewMode === 'cashflow' && <UsdReport scope="cashflow" reportingDate={reportingDate} range={yearRange} />}
      {showUsd && supportsUsd && transactionRates.isError && <ErrorMessage message={financeErrorMessage(transactionRates.error)}
        onRetry={() => { void transactionRates.refetch(); }} />}
      {showUsd && supportsUsd && transactionRates.data && usdTransactions.length > 0 && (
        transactionRates.data.providerConfigured
          ? <button type="button" className="btn-secondary" disabled={transactionRates.isFetching} onClick={() => { void transactionRates.refetch(); }}>Refresh transaction rates</button>
          : <p role="status">Exchange-rate provider is not configured. Only previously cached rates are available.</p>
      )}

      {/* Financial Dashboard View */}
      {viewMode === 'dashboard' && (
        <div className="financial-dashboard">
          <div className="finance-overview-heading">
            <div className="finance-overview-title">
              <h2>Finance dashboard</h2>
              <p className="finance-muted">See what came in, what went out, and what needs your attention.</p>
            </div>
            <div className="finance-overview-controls">
              <DetailPanel title="Overview scope" trigger={<><span className="finance-overview-scope-label">Overview scope: </span>
                {!overviewMonth && historyYear !== null ? historyYear : overviewScope} <span aria-hidden="true">▾</span></>}>
                {() => <div className="finance-overview-settings">
                  <label>Overview month <input type="month" min="1900-01" max="9998-12"
                    value={overviewMonth || effectiveMonth} onChange={event => {
                      if (!event.target.value || event.target.validity.valid) setOverviewMonth(event.target.value);
                    }} /></label>
                  <button type="button" className="btn-secondary" disabled={!overviewMonth && historyYear === null} onClick={() => {
                    setOverviewMonth('');
                    if (historyYear !== null) {
                      const next = new URLSearchParams(searchParams);
                      next.delete('year');
                      next.delete('previous');
                      setSearchParams(next);
                    }
                  }}>Use current or latest active month</button>
                </div>}
              </DetailPanel>
              <select aria-label="Overview currency" value={currencyOverview?.currency ?? 'USD'}
                onChange={event => setOverviewCurrency(event.target.value)}>
                {currencyOverviews.length ? currencyOverviews.map(row => <option key={row.currency}>{row.currency}</option>)
                  : <option>USD</option>}
              </select>
              <DetailPanel title="Overview display settings" trigger={showUsd ? 'Display · USD on' : 'Display'}>
                {() => <label><input type="checkbox" checked={showUsd} onChange={event => setShowUsd(event.target.checked)} /> Show USD estimates</label>}
              </DetailPanel>
              {dashboardData && <ShortHelp term="overview reporting period">{`Reporting period: ${overviewPeriod} (UTC), ${dashboardData.period.start_date} through ${dashboardData.period.end_date}. Based on recorded transactions, not connected bank balances. Currencies are not combined. Transfers are excluded.`}</ShortHelp>}
            </div>
          </div>
          {dashboardLoading ? (
            <LoadingSpinner message="Loading financial dashboard..." size="large" />
          ) : dashboardError ? (
            <ErrorMessage
              message={dashboardError instanceof Error ? dashboardError.message : 'Failed to load financial dashboard'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['financial-dashboard'] })}
            />
          ) : dashboardData && overview ? (
            <FinanceOverviewMetrics overview={overview} currency={currencyOverview?.currency ?? 'USD'} />
          ) : <EmptyState icon="💰" title="No financial data yet"
            message="Start tracking your finances to see your dashboard."
            actionLabel="Add transaction" onAction={() => selectFinanceView('transactions')} />}
          {showUsd && dashboardData && <>
            <UsdReport scope="month" reportingDate={overviewDate} range={{
              start_date: dashboardData.period.start_date, end_date: dashboardData.period.end_date,
            }} />
            {historyYear === null && <UsdReport scope="budgets" reportingDate={overviewDate} />}
          </>}
          <div className="finance-overview-grid">
            {overview && <OverviewIncomeUsage overview={overview} />}
            {dashboardData && <>
              <section className="finance-overview-panel finance-overview-recent" aria-labelledby="overview-recent">
                <div className="finance-overview-panel-heading">
                  <h3 id="overview-recent">Recent transactions</h3>
                  <button type="button" onClick={() => selectFinanceView('transactions')}>View transactions <span aria-hidden="true">→</span></button>
                </div>
                {overviewTransactions.length ? <>
                  <div className="finance-overview-ledger-head" aria-hidden="true"><span>Transaction</span><span>Date</span><span>Amount</span></div>
                  <ul className="finance-overview-ledger">
                    {overviewTransactions.map(transaction => (
                      <li key={transaction.id}><FinanceRecordCard title={transaction.description || transaction.category}
                        summary={<OverviewTransactionSummary transaction={transaction} />}>{() => <>
                        <p><strong>{transaction.refund_of_id ? `Refund: ${transaction.category}` : transaction.category}</strong>
                          {transaction.is_recurring && ' · Recurring'}</p>
                        <p><time dateTime={transaction.transaction_date.slice(0, 10)}>{format(parseISO(transaction.transaction_date), 'MMM d, yyyy')}</time>
                          {' · '}{transactionAmount(transaction)}</p>
                        {showUsd && transaction.currency && transaction.currency !== 'USD' && (
                          <p>{datedUsdEstimate(transactionRates, transaction.amount.replace(/^-/, ''), transaction.currency, transaction.transaction_date)}</p>
                        )}
                      </>}</FinanceRecordCard></li>
                    ))}
                  </ul>
                </> : <p className="finance-muted">No recent transactions recorded.</p>}
                <p className="finance-muted">{historyYear !== null || overviewMonth
                  ? `Latest activity in ${overviewMonth ? overviewMonth.slice(0, 4) : historyYear}, across all currencies.`
                  : 'Latest activity across all currencies, not limited to the overview month.'}</p>
              </section>
              <section className="finance-overview-panel finance-overview-limits" aria-labelledby="overview-limits">
                <div className="finance-overview-panel-heading">
                  <h3 id="overview-limits">Recurring limits</h3>
                  <Link to="?view=budgets&budget=limits">Open budget <span aria-hidden="true">→</span></Link>
                </div>
                {overviewLimits.length ? <>
                  {[...overviewLimits].sort((a, b) => b.percentage_used - a.percentage_used).slice(0, 2).map(budget => (
                    <div className="finance-overview-progress" key={budget.id}
                      data-tone={budget.percentage_used > 100 ? 'negative' : budget.percentage_used >= 80 ? 'caution' : 'positive'}>
                      <div><strong>{budget.category}</strong>
                        <span>{financeMoney('USD', budget.spent.toFixed(2))} of {financeMoney('USD', budget.budget_amount)}</span></div>
                      <progress aria-label={`${budget.category} limit used`} max={100} value={Math.max(0, Math.min(100, budget.percentage_used))} />
                      <small>{budgetUsageLabel(budget.percentage_used, budget.remaining)}</small>
                      <small>{budget.period} · {budgetSpendingDates(budget)}</small>
                    </div>
                  ))}
                  <p className="finance-muted">Active limits are tracked in USD.
                    {dashboardData.health_indicators && ` ${dashboardData.health_indicators.budget_adherence.toFixed(1)}% within limit.`}</p>
                </> : <p className="finance-muted">No active budgets.</p>}
              </section>
              <section className="finance-overview-panel finance-overview-goals" aria-labelledby="overview-goals">
                <div className="finance-overview-panel-heading">
                  <h3 id="overview-goals">Savings goals</h3>
                  <button type="button" onClick={() => selectFinanceView('goals')}>Open goals <span aria-hidden="true">→</span></button>
                </div>
                {overviewGoals.length ? overviewGoals.slice(0, 1).map(goal => (
                  <div className="finance-overview-progress" key={goal.id}>
                    <div><strong>{goal.name}</strong>
                      <span>{goalMoney(goal.current_amount, goal.currency)} of {goalMoney(goal.target_amount, goal.currency)}</span></div>
                    <SavingsProgress name={goal.name} current={goal.current_amount} target={goal.target_amount} />
                  </div>
                )) : <p className="finance-muted">No active savings goals.</p>}
              </section>
            </>}
            <div className="finance-overview-panel finance-upcoming">
              {searchParams.get('reminder') ? <section aria-labelledby="finance-account-reminder">
                <div className="finance-panel-heading">
                  <h3 id="finance-account-reminder">Account reminder</h3>
                  <Link className="btn-secondary" to={upcomingFinancePath}>Back to upcoming reminders</Link>
                </div>
                <UpcomingPayments focused reportingDate={reportingDate} highlightedId={searchParams.get('reminder')} />
              </section> : <UpcomingFinance today={reportingDate} />}
              <section className="finance-upcoming-review" aria-labelledby="overview-receipt-review">
                <h3 id="overview-receipt-review">Needs review</h3>
                <ReceiptReviewShortcut onOpen={() => selectFinanceView('receipts')} />
              </section>
            </div>
          </div>
          {dashboardData && <p className="finance-overview-empty">{overviewScope} totals use recorded {currencyOverview?.currency ?? 'USD'} activity and exclude transfers.
            Upcoming payments are based on today&apos;s date.</p>}
        </div>
      )}

      {viewMode === 'accounts' && <FinancialAccounts showUsd={showUsd} reportingDate={reportingDate} />}
      {viewMode === 'review' && <FinancialReview initialDate={financialHistoryDate} />}
      {viewMode === 'categories' && <FinanceCategoryCatalog key={ownerId} />}
      {viewMode === 'payroll' && <PaystubImport reportingDate={reportingDate} focusUpload={requestedPanel === 'upload'} />}
      {viewMode === 'insurance' && <InsurancePolicies />}

      {/* Cash Flow View */}
      {viewMode === 'reports' && <FinanceReports today={reportingDate} yearRange={yearRange} params={searchParams}
        onChange={openReport} onLegacy={selectFinanceView} openFinance={selectFinanceView} />}
      {viewMode === 'cashflow' && (
        <>
          {cashFlowLoading ? (
            <LoadingSpinner message="Loading cash flow..." size="large" />
          ) : cashFlowError ? (
            <ErrorMessage
              message={cashFlowError instanceof Error ? cashFlowError.message : 'Failed to load cash flow'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['cash-flow'] })}
            />
          ) : cashFlow && cashFlow.length > 0 ? (
            <div className="cashflow-view">
              <h2>Cash flow overview</h2>
              <FinancialReportScope year={historyYear} report="cashflow" />
              <MonthlyComparison months={cashFlow} />
            </div>
          ) : (
            <EmptyState
              icon="📊"
              title="No cash flow data yet"
              message="Add transactions to see your cash flow over time."
              actionLabel="Add transaction"
              onAction={() => selectFinanceView('transactions')}
            />
          )}
        </>
      )}

      {/* Summary View */}
      {viewMode === 'summary' && <>
        <section className="financial-summary" aria-labelledby="finance-summary-title">
          <div className="finance-summary-heading">
            <h2 id="finance-summary-title">Income &amp; spending</h2>
            <HistoryYearPicker />
          </div>
          <FinancialReportScope year={historyYear} report="summary" />
          {summaryLoading ? (
            <LoadingSpinner message="Loading financial summary..." size="large" />
          ) : summaryError ? (
            <ErrorMessage
              message={summaryError instanceof Error ? summaryError.message : 'Failed to load financial summary'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['transaction-summary'] })}
            />
          ) : summary ? (
            <IncomeAndSpendingTotals summary={summary} />
          ) : (
            <p>No financial data available</p>
          )}
        </section>
        {usdEstimateToggle}
        {showUsd && <UsdReport scope="all" reportingDate={reportingDate} range={yearRange} />}
      </>}

      {/* Transactions View */}
      {viewMode === 'transactions' && (
        <>
          {transactionPanel !== 'history' && accountQuery.isError && (
            <ErrorMessage message="Could not load linked accounts." onRetry={() => { void accountQuery.refetch(); }} />
          )}
          {transactionPanel === 'import' && <StatementPreview accounts={accounts} loading={accountQuery.isPending}
            onClose={closeStatementImport} onImported={onStatementChanged} />}
          {transactionPanel === 'history' && <StatementImportHistory onClose={closeStatementImport} onUndone={onStatementChanged} />}
          {transactionPanel === 'category-review' && ownerId && <FinanceCategoryReview key={ownerId} owner={ownerId}
            onClose={() => setTransactionPanel(null)}
            onChange={invalidateTransactionReports} />}
          {transactionPanel === 'receipts' && <ReceiptDrafts connectionResult={gmailResult} connectionError={gmailError}
            view={receiptView ?? 'receipts'} onView={selectFinanceView} today={reportingDate} scheduleId={searchParams.get('schedule')}
            focusHeading={activeFinanceView === 'expense-receipts'} onReviewExpense={handleReviewExpense} onClose={() => {
            setGmailResult(undefined);
            selectFinanceView('transactions');
          }} />}
          {transactionPanel === 'refunds' && <section className="finance-panel">
            <div className="finance-panel-heading">
              <h2>Expense refunds</h2>
              <button type="button" className="btn-secondary" disabled={refundBusy}
                onClick={() => setTransactionPanel(null)}>Back to transactions</button>
            </div>
            {refundQuery.isLoading ? <LoadingSpinner message="Loading purchase and refunds..." /> :
              refundQuery.isError ? <ErrorMessage message={financeErrorMessage(refundQuery.error)}
                onRetry={() => void refundQuery.refetch()} /> :
              refundQuery.data && (() => {
                const { purchase, refunds, remaining_refundable: remaining } = refundQuery.data;
                return <>
                  <h3>Original purchase</h3>
                  <p>{purchase.description || purchase.category} · <time dateTime={purchase.transaction_date}>{purchase.transaction_date}</time>
                    {' · '}{financeMoney(purchase.currency, purchase.amount)}</p>
                  <p>Category: {purchase.category}. Remaining refundable: <strong>{financeMoney(purchase.currency, remaining)}</strong>.</p>
                  {refunds.length > 0 && <>
                    <h3>Linked refunds</h3>
                    <ul className="dashboard-card-list" role="list">{refunds.map(refund => <li key={refund.id}>
                      <time dateTime={refund.transaction_date}>{refund.transaction_date}</time>
                      <strong className="dashboard-card-value">{transactionAmount(refund)}</strong>
                      <ConfirmButton className="btn-secondary" disabled={refundBusy}
                        confirmationTitle={`Remove refund of ${transactionAmount(refund)}?`}
                        consequence="The original purchase will remain." confirmLabel="Remove refund"
                        onConfirm={() => { saveRefund.reset(); removeRefund.mutate(refund.id); }}>
                        Remove refund
                      </ConfirmButton>
                    </li>)}</ul>
                    <p>Remove linked refunds before editing or deleting the original purchase.</p>
                  </>}
                  {removeRefund.isError && <ErrorMessage message={financeErrorMessage(removeRefund.error)} />}
                  {saveRefund.isError && <ErrorMessage message={financeErrorMessage(saveRefund.error)} />}
                  {removeRefund.isSuccess && <p role="status">Refund removed.</p>}
                  {saveRefund.isSuccess && <p role="status">Refund recorded.</p>}
                  {Number(remaining) > 0 && <form className="financial-form" onSubmit={event => {
                    event.preventDefault();
                    removeRefund.reset();
                    saveRefund.mutate();
                  }}>
                    <p>A refund reduces spending in {purchase.category} on the posting date. It does not count as income.</p>
                    <div className="form-group">
                      <label htmlFor="refund-amount">Refund amount ({purchase.currency})</label>
                      <input id="refund-amount" type="number" step="0.01" min="0.01" max={remaining} required
                        disabled={refundBusy} value={refundAmount} onChange={event => setRefundAmount(event.target.value)} />
                    </div>
                    <div className="form-group">
                      <label htmlFor="refund-date">Posting date</label>
                      <input id="refund-date" type="date" min={purchase.transaction_date} max={new Date().toISOString().slice(0, 10)} required
                        disabled={refundBusy} value={refundDate} onChange={event => setRefundDate(event.target.value)} />
                    </div>
                    <button className="btn-primary" disabled={refundBusy}>{saveRefund.isPending ? 'Recording...' : 'Record refund'}</button>
                  </form>}
                </>;
              })()}
          </section>}
          {transactionPanel === 'editor' && (
            <form onSubmit={handleTransactionSubmit(onTransactionSubmit)} className="financial-form">
              <h3 ref={expenseHeading} tabIndex={quickExpense ? -1 : undefined}
                className={quickExpense ? 'finance-expense-heading' : undefined}>
                {receiptExpense ? 'Review new expense' : isEditing ? 'Edit transaction' : 'New transaction'}
              </h3>
              {receiptExpense && <>
                <p>Verify this purchase and choose a category before creating the expense. The draft will be linked after you save.</p>
                {receiptMatches.isEnabled && receiptMatches.isPending && <p role="status">Checking for matching expenses…</p>}
                {receiptMatches.isError && <ErrorMessage message="Could not check for matching expenses."
                  onRetry={() => void receiptMatches.refetch()} />}
                {receiptDecisionRequired && <section aria-label="Possible matching expense">
                  <ReceiptMatchComparison draft={receiptExpense} matches={receiptMatches.data ?? []} selected={receiptMatch}
                    onSelect={id => { setReceiptMatch(id); setReceiptAcknowledgment(''); attachReceipt.reset(); }}
                    disabled={attachReceipt.isPending || createTransactionMutation.isPending} />
                  <button type="button" className="btn-secondary"
                    disabled={!receiptMatches.data?.some(match => match.id === receiptMatch) || attachReceipt.isPending ||
                      createTransactionMutation.isPending || receiptMatches.isFetching || receiptMatches.isError || keepReceiptSeparate}
                    onClick={() => attachReceipt.mutate({ draftId: receiptExpense.id, matchId: receiptMatch })}>
                    {attachReceipt.isError ? 'Retry linking receipt' : 'Link to existing transaction'}
                  </button>
                  <label><input type="checkbox" checked={keepReceiptSeparate}
                    disabled={attachReceipt.isPending || attachReceipt.isError || receiptMatches.isFetching || receiptMatches.isError || createTransactionMutation.isPending}
                    onChange={event => setReceiptAcknowledgment(event.target.checked ? receiptMatchVersion : '')} /> Keep separate as a new expense</label>
                  {attachReceipt.isError && <ErrorMessage message={financeErrorMessage(attachReceipt.error)} />}
                </section>}
                <button type="button" className="btn-secondary" disabled={attachReceipt.isPending || createTransactionMutation.isPending}
                  onClick={() => { setReceiptExpense(null); resetTransaction(); closeEditor(); selectFinanceView(receiptView ?? 'receipts'); }}>
                  Keep in review
                </button>
              </>}
              <div className="form-group">
                <label>Type *</label>
                <select {...registerTransaction('type', { required: true,
                  onChange: () => setTransactionValue('category', '') })}>
                  {!receiptExpense && <option value="income">Income</option>}
                  <option value="expense">Expense</option>
                  {!receiptExpense && <option value="savings">Savings contribution</option>}
                  {!receiptExpense && <option value="investment">Investment contribution</option>}
                  {!receiptExpense && <option value="transfer">Transfer</option>}
                </select>
              </div>
              <div className="form-group">
                <label>Amount ({sourceAccount?.currency || receiptExpense?.currency || selectedTransaction?.currency || 'USD'}) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="9999999999.99"
                  required
                  {...registerTransaction('amount', { required: true, min: 0.01 })}
                />
              </div>
              {transactionType !== 'transfer' && <div className="form-group">
                <label htmlFor="finance-transaction-category">Category *</label>
                <select id="finance-transaction-category" required value={savedTransactionCategory}
                  {...registerTransaction('category', { required: true })}>
                  <FinanceCategoryOptions labels={budgetCategoryPresets(transactionType)} value={savedTransactionCategory} />
                </select>
                <AddFinanceCategory kind={transactionType} onAdded={category => setTransactionValue('category', category)} />
                {['savings', 'investment'].includes(transactionType) &&
                  <small>Records an outflow, not an account transfer. It does not count as operating spending.</small>}
              </div>}
              <div className="form-group">
                <label>Description</label>
                <textarea
                  rows={3}
                  placeholder="Transaction description..."
                  {...registerTransaction('description')}
                />
              </div>
              <div className="form-group">
                <label>Date *</label>
                <input
                  type="date"
                  {...registerTransaction('transaction_date', { required: true })}
                />
              </div>
              <div className="form-group">
                <label htmlFor="transaction-source-account">{isTransfer ? 'From account *' : 'Linked account'}</label>
                <select
                  id="transaction-source-account"
                  required={isTransfer || !!receiptExpense?.currency && receiptExpense.currency !== 'USD'}
                  disabled={accountQuery.isPending || accountQuery.isError}
                  {...registerTransaction('financial_account_id', {
                    required: isTransfer || !!receiptExpense?.currency && receiptExpense.currency !== 'USD',
                    onChange: () => setTransactionValue('destination_account_id', ''),
                  })}
                >
                  <option value="" disabled={isTransfer || Boolean((receiptExpense?.currency ?? selectedTransaction?.currency) &&
                    (receiptExpense?.currency ?? selectedTransaction?.currency) !== 'USD')}>
                    {isTransfer ? 'Choose an account' : 'No linked account'}
                  </option>
                  {accountOptions(selectedTransaction?.financial_account_id)
                    .filter(account => !receiptExpense?.currency || account.currency === receiptExpense.currency).map(account => (
                    <option key={account.id} value={account.id}>{accountLabel(account)}</option>
                  ))}
                </select>
              </div>
              {isTransfer ? (
                <div className="form-group">
                  <label htmlFor="transaction-destination-account">To account *</label>
                  <select
                    id="transaction-destination-account"
                    required
                    disabled={!sourceAccount}
                    {...registerTransaction('destination_account_id', { required: isTransfer })}
                  >
                    <option value="" disabled>Choose an account</option>
                    {accountOptions(selectedTransaction?.destination_account_id)
                      .filter(account => account.id !== sourceAccount?.id && account.currency === sourceAccount?.currency)
                      .map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
                  </select>
                  <p>Only accounts in the same currency can be used. Transfers do not change recorded balances or count as income or spending.</p>
                </div>
              ) : <>
              <div className="form-group">
                <label>Payment method</label>
                <input
                  type="text"
                  placeholder="e.g., Credit card, cash, bank transfer"
                  {...registerTransaction('payment_method')}
                />
              </div>
              <div className="form-group">
                <label>Account type (legacy)</label>
                <select {...registerTransaction('account')}>
                  <option value="">Select account</option>
                  <option value="checking">Checking</option>
                  <option value="savings">Savings</option>
                  <option value="credit_card">Credit card</option>
                  <option value="cash">Cash</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="form-group">
                <label>
                  <input type="checkbox" {...registerTransaction('is_recurring')} />
                  Recurring Transaction
                </label>
              </div>
              {watchTransactionIsRecurring && (
                <div className="form-group">
                  <label>Frequency</label>
                  <select {...registerTransaction('frequency')}>
                    <option value="">Select frequency</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="biweekly">Biweekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </div>
              )}
              </>}
              <div className="form-group">
                <label>Tags (comma-separated)</label>
                <input
                  type="text"
                  placeholder="e.g., groceries, work, personal"
                  {...registerTransaction('tags')}
                />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={receiptBlocked || createTransactionMutation.isPending || updateTransactionMutation.isPending
                  || ((isTransfer || Boolean(selectedTransaction?.financial_account_id)) && !accountQuery.isSuccess)}>
                  {receiptExpense ? 'Save expense to Transactions' : isEditing ? 'Update transaction' : 'Create transaction'}
                </button>
                <button
                  type="button"
                  disabled={attachReceipt.isPending}
                  onClick={() => {
                    setTransactionPanel(null);
                    setReceiptExpense(null);
                    setIsEditing(false);
                    setSelectedTransaction(null);
                    resetTransaction();
                  }}
                  className="btn-secondary"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {!transactionPanel && <section aria-labelledby="transaction-list-title">
          {!statementScope && <div className="transaction-list-header">
            <form className="transaction-search" role="search" aria-label="Transaction descriptions" onSubmit={event => {
              event.preventDefault();
              setFilterDescription(descriptionInput.trim());
              resetTransactionPage();
            }}>
              <input type="search" aria-label="Search transaction descriptions" placeholder="Search descriptions"
                maxLength={200} value={descriptionInput} onChange={event => setDescriptionInput(event.target.value)} />
              <button type="submit" className="btn-secondary" aria-label="Search">
                <span className="transaction-search-text">Search</span><span className="transaction-search-icon" aria-hidden="true">🔍</span>
              </button>
            </form>
            <div className="transaction-quick-filters">{transactionQuickFilters}</div>
            <DetailPanel title="Transaction filters" trigger={<>Filter<span className="transaction-label-extra"> transactions</span>{hasTransactionFilters && ' · Active'}</>}>
              {() => <>
                <div className="finance-actions transaction-filters">
                  <div className="transaction-dialog-filters">{transactionQuickFilters}</div>
                  <label>
                    From{' '}
                    <input type="date" min={yearStart || undefined} max={yearEnd || undefined} value={filterStartDate}
                      onChange={event => { setFilterStartDate(event.target.value); resetTransactionPage(); }} />
                  </label>
                  <label>
                    To{' '}
                    <input type="date" min={yearStart || undefined} max={yearEnd || undefined} value={filterEndDate}
                      onChange={event => { setFilterEndDate(event.target.value); resetTransactionPage(); }} />
                  </label>
                  {(hasTransactionFilters || descriptionInput) &&
                    <button type="button" onClick={clearTransactionFilters} className="btn-secondary">Reset filters</button>}
                </div>
                {supportsUsd && usdEstimateToggle}
                {invalidDateRange && <p role="alert">Start date must be on or before end date.</p>}
                <p className="finance-muted">Transfers move money between accounts without counting as spending.</p>
              </>}
            </DetailPanel>
          </div>}
          <div className="transaction-result-bar">
            {!statementScope && hasTransactionFilters && <>
              <ul aria-label="Active transaction filters">
                {filterType !== 'all' && <li className="finance-pill">Type: {filterType}</li>}
                {filterCategory && <li className="finance-pill">Category: {filterCategory}</li>}
                {filterAccount && <li className="finance-pill">Account: {linkedAccountLabel(filterAccount)}</li>}
                {filterStartDate && <li className="finance-pill">From: {filterStartDate}</li>}
                {filterEndDate && <li className="finance-pill">To: {filterEndDate}</li>}
                {filterDescription && <li className="finance-pill">Search: {filterDescription}</li>}
              </ul>
              <button type="button" onClick={clearTransactionFilters} className="btn-secondary">Clear filters</button>
            </>}
            {!invalidDateRange && !transactionPageOutOfRange && transactionQuery.isSuccess && transactionTotal !== undefined &&
              <p className="finance-muted" role="status">{transactionTotal === 0 ? '0 matches'
                : transactions.length === transactionTotal ? `${transactionTotal} ${transactionTotal === 1 ? 'transaction' : 'transactions'}`
                : `Showing ${transactionOffset + 1}–${transactionOffset + transactions.length} of ${transactionTotal}`}</p>}
            {transactions.length > 0 && transactionQuery.isSuccess && !invalidDateRange && !transactionPageOutOfRange &&
              <FinanceLayoutToggle grid={transactionsGrid} onToggle={() => setTransactionsGrid(value => !value)} />}
          </div>
          {statementScope && <p className="finance-muted">
            Statement activity · {findAccount(statementScope.account_id)?.name ?? 'Statement account'} ({statementScope.currency}) ·{' '}
            {statementScope.start_date} to {statementScope.end_date}.{' '}
            <Link to="/dashboard/finance?view=transactions">Clear statement scope</Link>
          </p>}
          {filterStorageFailed && <p role="status">This browser tab couldn’t remember your transaction filters.</p>}
          {accountQuery.isError && <ErrorMessage message={`Could not load accounts: ${financeErrorMessage(accountQuery.error)}`}
            onRetry={() => void accountQuery.refetch()} />}
          {transactionExport.isPending && <p role="status">Exporting matching transactions...</p>}
          {transactionExport.isError && <ErrorMessage message={`Export failed: ${financeErrorMessage(transactionExport.error)}`} />}
          {invalidDateRange ? (
            <p role="alert">Start date must be on or before end date.</p>
          ) : transactionQuery.isLoading || transactionPageOutOfRange ? (
            <LoadingSpinner message="Loading transactions..." size="large" />
          ) : transactionQuery.isError ? (
            <ErrorMessage
              message={`Could not load transactions: ${financeErrorMessage(transactionQuery.error)}`}
              onRetry={() => void transactionQuery.refetch()}
            />
          ) : transactions.length > 0 ? (
            <>
              <table className="transaction-ledger" data-grid={transactionsGrid || undefined} role="table" aria-label="Transaction ledger">
                <thead role="rowgroup"><tr role="row">
                  {['Date', 'Description', 'Category', 'Account', 'Type', 'Amount', 'Actions'].map(column =>
                    <th key={column} scope="col" role="columnheader">{column}</th>)}
                </tr></thead>
                <tbody role="rowgroup">
              {transactions.map(transaction => {
                const title = transaction.description || transaction.category;
                const date = transaction.transaction_date.slice(0, 10);
                const kind = transaction.refund_of_id ? 'refund' : transaction.allocation_kind ?? transaction.type;
                const account = transactionAccount(transaction);
                const currency = transaction.currency || 'USD';
                const refundAction = (close: () => void) => kind !== 'savings' && kind !== 'investment'
                  && !transaction.report_duplicate_of_id && transaction.type === 'expense' &&
                  <button type="button" className="btn-secondary"
                    onClick={() => { close(); openRefunds(transaction.refund_of_id ?? transaction.id); }}>
                    {transaction.refund_of_id ? 'View original purchase' : transaction.has_refunds ? 'View refunds' : 'Record refund'}
                  </button>;
                return <tr key={transaction.id} role="row">
                  <td role="cell" className="transaction-ledger-date">
                    <time dateTime={date}>{format(parseISO(date), 'MMM d, yyyy')}</time>
                  </td>
                  <th scope="row" role="rowheader" className="transaction-ledger-description">
                    <DetailPanel title={title} trigger={title} triggerClassName="transaction-detail-trigger" centered>
                      {close => <>
                        <dl className="finance-metrics">
                          <div><dt>Date</dt><dd><time dateTime={date}>{format(parseISO(date), 'MMM d, yyyy')}</time></dd></div>
                          <div><dt>Category</dt><dd>{transaction.category}</dd></div>
                          <div><dt>Type</dt><dd><span className="finance-pill" data-kind={kind}>{kind}</span></dd></div>
                          <div><dt>Amount</dt><dd>{transactionAmount(transaction)} {currency}</dd></div>
                          {account && <div><dt>Account</dt><dd>{account}</dd></div>}
                          {transaction.payment_method && <div><dt>Payment method</dt><dd>{transaction.payment_method}</dd></div>}
                          {transaction.is_recurring && transaction.frequency && <div><dt>Frequency</dt><dd>{transaction.frequency}</dd></div>}
                          {!!transaction.tags?.length && <div><dt>Tags</dt><dd>{transaction.tags.join(', ')}</dd></div>}
                        </dl>
                        {showUsd && currency !== 'USD' && <p>
                          {datedUsdEstimate(transactionRates, transaction.amount.replace(/^-/, ''), currency, transaction.transaction_date)}
                        </p>}
                        {refundAction(close)}
                        {(kind === 'income' || kind === 'expense') && !transaction.has_refunds &&
                          <FinanceDuplicateReview id={transaction.id} title={title} excluded={!!transaction.report_duplicate_of_id}
                            onChange={() => { invalidateTransactionReports(); close(); }} />}
                      </>}
                    </DetailPanel>
                  </th>
                  <td role="cell" className="transaction-ledger-category">{transaction.category}</td>
                  <td role="cell" className="transaction-ledger-account">{account || 'Not recorded'}</td>
                  <td role="cell" className="transaction-ledger-kind"><span className="finance-pill" data-kind={kind}>{kind}</span>
                    {transaction.report_duplicate_of_id && <small>Excluded from reports</small>}</td>
                  <td role="cell" className="transaction-ledger-amount">
                    <strong style={{ color: transactionColor(transaction) }}>{transactionAmount(transaction)}</strong>
                    <small className={currency === 'USD' ? 'transaction-usd' : undefined}>{currency}</small>
                  </td>
                  <td role="cell" className="transaction-ledger-actions"><CardActions name={title}>{close => <>
                    {!transaction.has_refunds && <>
                      {!transaction.refund_of_id && <button type="button" className="btn-secondary"
                        onClick={() => { close(); handleEditTransaction(transaction); }}>Edit</button>}
                      {deleteRecord(transaction, 'transaction', title, deleteTransactionMutation, !!transaction.refund_of_id)}
                    </>}
                    {refundAction(close)}
                  </>}</CardActions></td>
                </tr>;
              })}
                </tbody>
              </table>
              {lastTransactionPage > 0 && <nav className="finance-actions transaction-pages" aria-label="Transaction pages">
                <button type="button" className="btn-secondary" disabled={transactionPage === 0}
                  onClick={() => setTransactionPage(page => page - 1)}>Previous</button>
                <span>Page {transactionPage + 1} of {lastTransactionPage + 1}</span>
                <button type="button" className="btn-secondary" disabled={transactionPage === lastTransactionPage}
                  onClick={() => setTransactionPage(page => page + 1)}>Next</button>
              </nav>}
            </>
          ) : hasTransactionFilters ? (
            <EmptyState title="No matching transactions" message="Try a different search or clear the filters."
              actionLabel={statementScope ? 'Clear filters' : undefined} onAction={statementScope ? clearTransactionFilters : undefined} />
          ) : (
            <EmptyState
              icon="💰"
              title={historyYear === null ? 'No transactions yet' : `No transactions for ${historyYear}`}
              message="Start tracking your finances by creating your first transaction."
            />
          )}
          </section>}
        </>
      )}

      {/* Budgets View */}
      {budgetWorkspaceVisible && (
        <BudgetWorkspace today={reportingDate} openFinance={selectFinanceView} view={budgetView} setView={selectBudgetView}
          openReport={openReport} openInvestment={openInvestment} params={searchParams}
          plannerDisplay={budgetDisplaySettings}>
          <div className="section-help">
            <h3>Recurring limits (USD)</h3>
            <ShortHelp term="recurring budget limits">Weekly limits reset on Mondays. Monthly, quarterly, and yearly limits reset on the first day of their calendar period (UTC). Only USD expenses count toward limits; transfers are excluded.</ShortHelp>
          </div>
          {!showBudgetForm && !budgetsLoading && !budgetSummaryLoading && !budgetsError && !budgetSummaryError &&
            <button onClick={handleCreateBudget} className="btn-primary" type="button">Add recurring limit</button>}
          {showBudgetForm && (
            <form onSubmit={handleBudgetSubmit(onBudgetSubmit)} className="financial-form" aria-labelledby="recurring-limit-form-title">
              <h3 id="recurring-limit-form-title">{isEditing ? 'Edit recurring limit' : 'New recurring limit'}</h3>
              <div className="form-group">
                <label htmlFor="recurring-limit-category">Category *</label>
                <select id="recurring-limit-category" autoFocus required value={watchBudget('category')}
                  {...registerBudget('category', { required: true })}>
                  <FinanceCategoryOptions labels={budgetCategoryPresets('expense')} value={watchBudget('category')} />
                </select>
                <AddFinanceCategory kind="expense" onAdded={category => setBudgetValue('category', category)} />
              </div>
              <div className="form-group">
                <label htmlFor="recurring-limit-amount">Limit amount (USD) *</label>
                <input
                  id="recurring-limit-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  {...registerBudget('budget_amount', { required: true, min: 0.01 })}
                />
              </div>
              <div className="form-group">
                <label htmlFor="recurring-limit-period">Reset frequency *</label>
                <select id="recurring-limit-period" {...registerBudget('period', { required: true })}>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="recurring-limit-start">Start date *</label>
                <input
                  id="recurring-limit-start"
                  type="date"
                  {...registerBudget('start_date', { required: true })}
                />
              </div>
              <div className="form-group">
                <label htmlFor="recurring-limit-end">End date (optional)</label>
                <input
                  id="recurring-limit-end"
                  type="date"
                  {...registerBudget('end_date')}
                />
              </div>
              <div className="form-group">
                <label htmlFor="recurring-limit-description">Description</label>
                <textarea
                  id="recurring-limit-description"
                  rows={3}
                  placeholder="Limit description..."
                  {...registerBudget('description')}
                />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createBudgetMutation.isPending || updateBudgetMutation.isPending}>
                  Save recurring limit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowBudgetForm(false);
                    setIsEditing(false);
                    setSelectedBudget(null);
                    resetBudget();
                  }}
                  className="btn-secondary"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {budgetsLoading || budgetSummaryLoading ? (
            <LoadingSpinner message="Loading recurring limits..." size="large" />
          ) : budgetsError ? (
            <ErrorMessage
              message={budgetsError instanceof Error ? budgetsError.message : 'Failed to load recurring limits'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['budgets'] })}
            />
          ) : budgetSummaryError ? (
            <ErrorMessage
              message={budgetSummaryError instanceof Error ? budgetSummaryError.message : 'Failed to load recurring limit summary'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['budget-summary'] })}
            />
          ) : budgetSummary && budgetSummary.length > 0 ? (
            <div className="budgets-list">
              {budgetSummary.map(budget => {
                const percentage = budget.percentage_used || 0;
                const isOverBudget = percentage > 100;
                return (
                  <FinanceRecordCard key={budget.id} title={budget.category}
                    actions={recordActions(budget, 'recurring limit', budget.category, () => handleEditBudget(budget), deleteBudgetMutation)} summary={<>
                    <span>${budget.spent.toFixed(2)} / ${parseFloat(budget.budget_amount).toFixed(2)}</span>
                    <small>Resets {budget.period} · {budgetRemaining(budget.remaining)}</small>
                  </>}>{() => <div className="budget-card">
                    <div className="budget-header">
                      <div>
                        <h3>{budget.category}</h3>
                        <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                          Resets {budget.period} · {budgetSpendingDates(budget)}
                        </span>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <p style={{ fontSize: '1.25rem', fontWeight: 'bold' }}>
                          ${budget.spent.toFixed(2)} / ${parseFloat(budget.budget_amount).toFixed(2)}
                        </p>
                        <span style={{ fontSize: '0.875rem', color: isOverBudget ? 'var(--negative)' : 'var(--text-light)' }}>
                          {budgetUsageLabel(percentage, budget.remaining)}
                        </span>
                      </div>
                    </div>
                    <div style={{ marginTop: '0.5rem', height: '8px', background: 'var(--border)', borderRadius: '4px', overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.max(0, Math.min(percentage, 100))}%`,
                          background: isOverBudget ? 'var(--negative)' : percentage > 80 ? 'var(--caution)' : 'var(--positive)',
                          transition: 'width 0.3s'
                        }}
                      />
                    </div>
                    {budget.description && (
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-light)', fontSize: '0.875rem' }}>{budget.description}</p>
                    )}
                  </div>}</FinanceRecordCard>
                );
              })}
            </div>
          ) : budgets && budgets.length === 0 ? (
            <EmptyState
              icon="📊"
              title="No recurring limits"
              message="Recurring limits are USD spending caps. They are separate from your Planner targets."
            />
          ) : (
            <EmptyState
              icon="📊"
              title="No active recurring limits"
              message="Your saved limits are not active today."
            />
          )}
        </BudgetWorkspace>
      )}

      {/* Savings Goals View */}
      {viewMode === 'goals' && (
        <>
          <div className="budget-workspace-heading finance-goals-workspace-heading">
            <div className="finance-goals-heading">
              <h2>Financial goals</h2>
              <p className="finance-muted">Savings and debt targets.</p>
            </div>
            {!showGoalForm && !showPlanForm && <button type="button" className="btn-primary" aria-expanded={chooseGoalType}
              onClick={() => setChooseGoalType(value => !value)}>+ Add goal</button>}
          </div>
          {chooseGoalType && <div className="finance-panel">
            <h3>Choose goal type</h3>
            <p>Savings goals can receive allocations in their own currency. Financial plans track USD targets, including debt payoff.</p>
            <div className="finance-actions">
              <button type="button" className="btn-secondary" onClick={handleCreateGoal}>Savings goal</button>
              <button type="button" className="btn-secondary" onClick={startPlan}>Financial plan</button>
            </div>
          </div>}
          {historyYear !== null && <p className="finance-muted">Goals show your current progress in every year view.</p>}
          {showGoalForm && (
            <form onSubmit={handleGoalSubmit(onGoalSubmit)} className="financial-form">
              <h3>{isEditing ? 'Edit savings goal' : 'New savings goal'}</h3>
              {goalDuplicates(watchGoal('name') ?? '', watchGoal('currency'), selectedGoal?.id)}
              <div className="form-group">
                <label>Goal name *</label>
                <input
                  type="text"
                  placeholder="e.g., Emergency fund, vacation, house down payment"
                  {...registerGoal('name', { required: true })}
                />
              </div>
              <div className="form-group">
                <label htmlFor="goal-currency">Currency</label>
                {isEditing && selectedGoal ? <p id="goal-currency">{selectedGoal.currency || 'USD'} (cannot be changed)</p> : (
                  <select id="goal-currency" {...registerGoal('currency', { required: true })}>
                    {financialCurrencies.map(currency => <option key={currency}>{currency}</option>)}
                  </select>
                )}
              </div>
              <div className="form-group">
                <label>Target amount *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  {...registerGoal('target_amount', { required: true, min: 0.01 })}
                />
              </div>
              <SavingsGoalSourceFields register={registerGoal} watch={watchGoal} today={reportingDate}
                currency={isEditing && selectedGoal ? selectedGoal.currency || 'USD' : watchGoal('currency')} />
              {!savingsGoalUpdatesAutomatically({ linked_account_id: watchGoal('linked_account_id'),
                progress_budget_category: watchGoal('progress_budget_category') }) && <div className="form-group">
                <label htmlFor="goal-current-amount">Manual current amount</label>
                <input
                  id="goal-current-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  {...registerGoal('current_amount', { min: 0 })}
                />
              </div>}
              <div className="form-group">
                <label>Target date</label>
                <input
                  type="date"
                  {...registerGoal('target_date')}
                />
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea
                  rows={3}
                  placeholder="Goal description..."
                  {...registerGoal('description')}
                />
              </div>
              <div className="form-group">
                <label>Status</label>
                <select {...registerGoal('status')}>
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                  <option value="paused">Paused</option>
                </select>
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createGoalMutation.isPending || updateGoalMutation.isPending}>
                  {isEditing ? 'Update' : 'Create'} goal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowGoalForm(false);
                    setIsEditing(false);
                    setSelectedGoal(null);
                    resetGoal();
                  }}
                  className="btn-secondary"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {!showGoalForm && !showPlanForm && goalRows.length > 0 && <>
            <div className="finance-goal-controls">
              <select aria-label="Type" value={goalKind} onChange={event => setGoalKind(event.target.value)}>
                <option value="all">All types</option><option value="savings">Savings goals</option><option value="plan">Financial plans</option>
              </select>
              <details className="finance-goal-filters">
                <summary>More filters{(goalStatus !== 'all' || goalCurrency !== 'all') && ' (active)'}</summary>
                <div className="finance-actions">
                  <label>Status <select value={goalStatus} onChange={event => setGoalStatus(event.target.value)}>
                    <option value="all">All statuses</option>
                    {['active', 'paused', 'completed', 'cancelled'].map(status => <option key={status}>{status}</option>)}
                  </select></label>
                  <label>Goal currency <select value={goalCurrency} onChange={event => setGoalCurrency(event.target.value)}>
                    <option value="all">All currencies</option>
                    {[...new Set(goalRows.map(row => row.currency))].sort().map(currency => <option key={currency}>{currency}</option>)}
                  </select></label>
                  <button type="button" className="btn-secondary" onClick={() => { setGoalKind('all'); setGoalStatus('all'); setGoalCurrency('all'); }}>
                    Reset filters
                  </button>
                </div>
              </details>
              <div className="finance-receipt-groups" role="group" aria-label="Goal layout">
                <button type="button" aria-pressed={!goalsGrid} onClick={() => changeGoalLayout(false)}>List</button>
                <button type="button" aria-pressed={goalsGrid} onClick={() => changeGoalLayout(true)}>Grid</button>
              </div>
            </div>
            <p role="status" className="finance-muted finance-goal-count">
              {visibleGoals.length} matching {visibleGoals.length === 1 ? 'goal' : 'goals'}
            </p>
          </>}
          {!goalsLoading && !plansLoading && !goalsError && !plansError && !showGoalForm && !showPlanForm &&
            (!goalRows.length ? <EmptyState compact title="No financial goals yet" message="Set a savings target, plan a purchase, or track debt payoff." />
              : !visibleGoals.length && <p role="status">No goals match these filters.</p>)}
          {(goalsLoading || plansLoading) && <LoadingSpinner message="Loading financial goals..." />}
          {goalsError && <ErrorMessage message={financeErrorMessage(goalsError)}
            onRetry={() => queryClient.invalidateQueries({ queryKey: ['savings-goals'] })} />}
          {plansError && <ErrorMessage message={financeErrorMessage(plansError)}
            onRetry={() => queryClient.invalidateQueries({ queryKey: ['financial-plans'] })} />}
          {!showGoalForm && !showPlanForm && <>
            {([['attention', 'Needs attention', activeGoals.filter(needsGoalAttention)],
              ['active', 'Other active goals', activeGoals.filter(row => !needsGoalAttention(row))]] as const)
              .map(([key, title, rows]) => rows.length > 0 && <section key={key} className="finance-goal-section"
                aria-labelledby={`finance-goals-${key}`}>
                <h3 id={`finance-goals-${key}`}>{title}</h3>
                {renderGoalList(rows)}
              </section>)}
            {([['paused', 'Paused'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['other', 'Other statuses']] as const)
              .map(([status, title]) => {
                const rows = visibleGoals.filter(row => status === 'other'
                  ? !['active', 'paused', 'completed', 'cancelled'].includes(row.record.status) : row.record.status === status);
                return rows.length > 0 && <details key={`${status}:${goalStatus}`} className="finance-goal-history"
                  open={goalStatus === status || rows.some(isLinkedGoal)}>
                  <summary>{title} ({rows.length})</summary>
                  {renderGoalList(rows)}
                </details>;
              })}
          </>}
        </>
      )}

      {/* Investments View */}
      {viewMode === 'investments' && (
        <>
          <div className="budget-workspace-heading investment-page-heading">
            <div>
              <h2>Investments</h2>
              <p className="finance-muted">Track holdings, recorded prices, and cash activity.</p>
            </div>
            {!showInvestmentForm && showInvestmentPortfolio && <div className="finance-actions">
              <DetailPanel title="Investment price status" trigger="Check price status" onOpen={() => { void priceCheck.refetch(); }}>
                {() => <>
                  <p className="finance-muted">Shows the latest scheduled closing-price check. This does not request live quotes.</p>
                  {priceCheck.isError ? <ErrorMessage message={`Could not load price check: ${financeErrorMessage(priceCheck.error)}`}
                    onRetry={() => void priceCheck.refetch()} />
                    : priceCheck.data ? <InvestmentPriceCheck report={priceCheck.data} expanded />
                      : priceCheck.isFetching ? <LoadingSpinner message="Loading price status..." />
                        : <p>No scheduled price check has been recorded yet.</p>}
                </>}
              </DetailPanel>
              <button type="button" className="btn-primary" onClick={handleCreateInvestment}>+ Add investment</button>
            </div>}
          </div>
          {historyYear !== null && <p className="finance-muted">Holdings and prices are current, not a {historyYear} portfolio snapshot.</p>}
          {!showInvestmentForm && <div className="investment-view-controls finance-actions">
            <div className="finance-actions finance-receipt-groups" role="group" aria-label="Investment view">
              <button type="button" aria-pressed={showInvestmentPortfolio} onClick={() => {
                if (investmentActivity) openInvestment(holdingsCurrency);
              }}>Portfolio</button>
              <button type="button" aria-pressed={investmentActivity} onClick={() => {
                if (!investmentActivity) openInvestment(holdingsCurrency, true);
              }}>Cash activity</button>
            </div>
            <div className="investment-currency-filter">
              <label htmlFor="investment-currency">Currency</label>
              <select id="investment-currency" value={holdingsCurrency} onChange={event =>
                openInvestment(event.target.value, investmentActivity, investmentActivity ? investmentRange : undefined)}>
                <option value="all">All currencies</option>
                {financialCurrencies.map(currency => <option key={currency}>{currency}</option>)}
              </select>
            </div>
          </div>}
          {showInvestmentForm && (
            <form onSubmit={handleInvestmentSubmit(onInvestmentSubmit)} className="financial-form">
              <h3>{isEditing ? 'Edit investment' : 'Add investment'}</h3>
              <div className="form-group">
                <label htmlFor="holding-name">Name *</label>
                <input id="holding-name" type="text" autoFocus {...registerInvestment('name', { required: true })} placeholder="e.g., Apple Inc., Bitcoin" />
              </div>
              <div className="form-group">
                <label>Type *</label>
                <select {...registerInvestment('type', { required: true })}>
                  <option value="stock">Stock</option>
                  <option value="bond">Bond</option>
                  <option value="mutual_fund">Mutual fund</option>
                  <option value="etf">ETF</option>
                  <option value="crypto">Cryptocurrency</option>
                  <option value="real_estate">Real estate</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="holding-ticker">Symbol/Ticker</label>
                <input id="holding-ticker" type="text" {...registerInvestment('symbol')} placeholder="e.g., MSFT, VOO" />
                <p>{supportsAutomaticPrice
                  ? 'Enter the U.S. ticker to get daily closing prices automatically. You still manage quantities and splits.'
                  : 'This holding uses manual prices. Automatic prices are available for U.S.-listed stocks and ETFs in USD.'}</p>
              </div>
              <div className="form-group">
                <label htmlFor="holding-account">LifeOS investment account (optional)</label>
                <select id="holding-account" {...registerInvestment('financial_account_id')}>
                  <option value="">Unlinked ({selectedInvestment?.currency ?? 'USD'})</option>
                  {selectedInvestment?.financial_account_id && <option value={selectedInvestment.financial_account_id}>
                    {selectedInvestment.account_name} ({selectedInvestment.currency}){selectedInvestment.account_archived ? ' — archived' : ''}
                  </option>}
                  {accounts.filter(account => account.account_type === 'investment' && !account.is_archived &&
                    account.id !== selectedInvestment?.financial_account_id &&
                    (!selectedInvestment || account.currency === selectedInvestment.currency)
                  ).map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
                </select>
                <p>Groups this holding under a manually tracked account. It does not connect to a brokerage.</p>
                {accountQuery.isPending && <p role="status">Loading investment accounts...</p>}
                {accountQuery.isError && <ErrorMessage message="Could not load investment accounts."
                  onRetry={() => { void accountQuery.refetch(); }} />}
              </div>
              <div className="form-group">
                <label>Quantity *</label>
                <input type="number" required step="0.0001" min="0.0001" {...registerInvestment('quantity')} />
              </div>
              <div className="form-group">
                <label htmlFor="holding-purchase-price">Purchase price per unit ({investmentCurrency}, optional)</label>
                <input id="holding-purchase-price" type="number" step="0.01" min="0.01" {...registerInvestment('purchase_price')} />
              </div>
              <div className="form-group">
                <label htmlFor="holding-current-price">Manual valuation price per unit ({investmentCurrency}, optional)</label>
                <input id="holding-current-price" type="number" step="0.01" min="0" {...registerInvestment('current_price')} />
              </div>
              <div className="form-group">
                <label htmlFor="holding-valuation-date">Valuation date (UTC)</label>
                <input id="holding-valuation-date" type="date" max={reportingDate} required={requiresValuationDate}
                  disabled={!enteredInvestmentPrice} {...registerInvestment('valuation_date')} />
              </div>
              <div className="form-group">
                <label>Purchase date *</label>
                <input type="date" {...registerInvestment('purchase_date', { required: true })} />
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={3} {...registerInvestment('notes')} placeholder="Additional notes..." />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createInvestmentMutation.isPending || updateInvestmentMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} investment
                </button>
                <button type="button" onClick={() => { setShowInvestmentForm(false); setIsEditing(false); setSelectedInvestment(null); resetInvestment(); }} className="btn-secondary">
                  Cancel
                </button>
              </div>
            </form>
          )}

          {!showInvestmentForm && showInvestmentPortfolio && <NotLinkedStrip kind="investment"><UnassignedHoldings /></NotLinkedStrip>}
          {!showInvestmentForm && showInvestmentPortfolio && (investmentSummaryLoading ? (
            <LoadingSpinner message="Loading investment summary..." size="medium" />
          ) : investmentSummaryError ? (
            <ErrorMessage
              message={investmentSummaryError instanceof Error ? investmentSummaryError.message : 'Failed to load investment summary'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['investment-summary'] })}
            />
          ) : investmentSummary && (investmentSummary.some(total => holdingsCurrency === 'all' || total.currency === holdingsCurrency)
            ? <InvestmentSummary totals={investmentSummary.filter(total => holdingsCurrency === 'all' || total.currency === holdingsCurrency)} />
            : <p className="finance-muted">No portfolio value recorded for this currency.</p>))}

          {showInvestmentPortfolio && <div hidden={showInvestmentForm}><InvestmentBrowser key={holdingsCurrency} reportingDate={reportingDate} currency={holdingsCurrency}
              grid={holdingsGrid} onLayout={changeHoldingsLayout} onEdit={handleEditInvestment}
              review={holdingPriceReview} onReview={setHoldingPriceReview}
              renderDelete={holding => deleteRecord(holding, 'holding', holding.name, deleteInvestmentMutation)} /></div>}
          {!showInvestmentForm && investmentActivity && <InvestmentCashActivity reportingDate={reportingDate} ownerId={ownerId} scope={investmentRange}
            currency={holdingsCurrency === 'all' ? undefined : holdingsCurrency} />}
        </>
      )}

      {/* Net Worth View */}
      {viewMode === 'networth' && (
        <>
          <div className="finance-overview-title">
            <h2>Net worth</h2>
            <p className="finance-muted">Review recorded balances and saved snapshots.</p>
          </div>
          <LiveNetWorth reportingDate={reportingDate} />
          <section className="finance-panel net-worth-manual" aria-labelledby="manual-snapshot-heading">
          <div className="budget-workspace-heading">
            <div className="finance-actions">
              <h3 id="manual-snapshot-heading">Saved manual snapshots</h3>
              <DetailPanel title="Snapshot and live net worth" trigger="ⓘ" triggerLabel="About net worth snapshots">
                {() => <p>A snapshot keeps the assets and liabilities you entered for that date.
                  It does not update or feed into Live net worth, which uses the latest recorded account and investment balances and can differ as those balances change.</p>}
              </DetailPanel>
            </div>
            <p className="finance-muted">Manual snapshots record the totals you entered. They do not change your live balances.</p>
            {!showNetWorthForm && <button type="button" className="btn-primary" onClick={handleCreateNetWorth}>+ New manual snapshot</button>}
          </div>
          {showNetWorthForm && (
            <form onSubmit={handleNetWorthSubmit(onNetWorthSubmit)} className="financial-form">
              <h4>{isEditing ? 'Edit net worth snapshot' : 'New net worth snapshot'}</h4>
              <div className="form-group">
                <label htmlFor="snapshot-date">Snapshot date *</label>
                <input id="snapshot-date" type="date" autoFocus {...registerNetWorth('snapshot_date', { required: true })} />
              </div>
              <div className="form-group">
                <label htmlFor="snapshot-assets">Total assets *</label>
                <input id="snapshot-assets" type="number" step="0.01" min="0" {...registerNetWorth('total_assets', { required: true, valueAsNumber: true })} placeholder="Total value of all assets" />
              </div>
              <div className="form-group">
                <label htmlFor="snapshot-liabilities">Total liabilities *</label>
                <input id="snapshot-liabilities" type="number" step="0.01" min="0" {...registerNetWorth('total_liabilities', { required: true, valueAsNumber: true })} placeholder="Total value of all debts/liabilities" />
              </div>
              <div className="form-group">
                <label htmlFor="snapshot-notes">Notes</label>
                <textarea id="snapshot-notes" rows={3} {...registerNetWorth('notes')} placeholder="Additional notes about this snapshot..." />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createNetWorthMutation.isPending || updateNetWorthMutation.isPending}>
                  {isEditing ? 'Update' : 'Create'} snapshot
                </button>
                <button type="button" onClick={() => { setShowNetWorthForm(false); setIsEditing(false); setSelectedNetWorth(null); resetNetWorth(); }} className="btn-secondary">
                  Cancel
                </button>
              </div>
            </form>
          )}

          {netWorthLoading ? (
            <LoadingSpinner message="Loading net worth snapshots..." size="large" />
          ) : netWorthError ? (
            <ErrorMessage
              message={netWorthError instanceof Error ? netWorthError.message : 'Failed to load net worth snapshots'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['net-worth'] })}
            />
          ) : netWorthSnapshots && netWorthSnapshots.length > 0 ? (
            <>
            {netWorthSnapshots.some(snapshot => getNetWorthDisplay(snapshot).hasUnavailableValues) && <ErrorMessage
              message="Some snapshot amounts or the date are missing or invalid. Unavailable values are shown as N/A."
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['net-worth'] })} />}
            <table className="net-worth-snapshots" aria-label="Manual snapshots">
              <thead><tr><th scope="col">Date</th><th scope="col">Assets</th><th scope="col">Liabilities</th><th scope="col">Net worth</th>
                <th scope="col" aria-label="Actions" /></tr></thead>
              <tbody>
              {netWorthSnapshots.map((snapshot) => {
                const display = getNetWorthDisplay(snapshot);
                const name = `Snapshot · ${display.date}`;
                return <tr key={snapshot.id}>
                  <th scope="row"><DetailPanel title={name} trigger={display.date} triggerLabel={`View ${name}`}>
                    {() => <><dl className="finance-metrics">
                      <div><dt>Assets</dt><dd>{display.assets}</dd></div>
                      <div><dt>Liabilities</dt><dd>{display.liabilities}</dd></div>
                      <div><dt>Net worth</dt><dd>{display.netWorth}</dd></div>
                    </dl>{snapshot.notes && <p className="net-worth-snapshot-notes">{snapshot.notes}</p>}</>}
                  </DetailPanel></th>
                  <td><span aria-hidden="true">Assets</span>{display.assets}</td>
                  <td><span aria-hidden="true">Liabilities</span>{display.liabilities}</td>
                  <td><span aria-hidden="true">Net worth</span><strong>{display.netWorth}</strong></td>
                  <td><CardActions name={name}>{recordActions(snapshot, 'net worth snapshot', display.date, () => handleEditNetWorth(snapshot), deleteNetWorthMutation)}</CardActions></td>
                </tr>;
              })}
              </tbody>
            </table>
            </>
          ) : (
            <p role="status">No manual net worth snapshot recorded.</p>
          )}
          </section>
        </>
      )}

      {/* Financial plan editor */}
      {viewMode === 'goals' && showPlanForm && (
        <>

          {showPlanForm && (
            <div className="financial-form financial-plan-editor">
              <h3>{isEditing ? 'Edit financial plan' : 'Create financial plan'}</h3>
              <p>Financial plans record amounts in USD.</p>
              {goalDuplicates(planName, 'USD', selectedPlan?.id)}
              <form onSubmit={(e) => {
                e.preventDefault();
                const formData = new FormData(e.currentTarget);
                const data = {
                  plan_type: formData.get('plan_type'),
                  title: formData.get('title'),
                  description: formData.get('description'),
                  target_amount: parseFloat(formData.get('target_amount') as string),
                  current_amount: parseFloat(formData.get('current_amount') as string) || 0,
                  target_date: formData.get('target_date') || null,
                  monthly_contribution: formData.get('monthly_contribution') ? parseFloat(formData.get('monthly_contribution') as string) : null,
                  interest_rate: formData.get('interest_rate') ? parseFloat(formData.get('interest_rate') as string) : 0,
                  status: formData.get('status') || 'active',
                  priority: formData.get('priority') || 'medium',
                  notes: formData.get('notes') || null,
                };
                if (isEditing && selectedPlan) {
                  updatePlanMutation.mutate({ id: selectedPlan.id, data });
                } else {
                  createPlanMutation.mutate(data);
                }
              }}>
                <div className="financial-plan-fields">
                  <div>
                    <label htmlFor="financial-plan-type">Plan type *</label>
                    <select id="financial-plan-type" autoFocus name="plan_type" required value={planType} onChange={event => setPlanType(event.target.value)}>
                      <option value="">Select type</option>
                      <option value="retirement">Retirement</option>
                      <option value="education">Education</option>
                      <option value="major_purchase">Major purchase</option>
                      <option value="emergency_fund">Emergency fund</option>
                      <option value="debt_payoff">Debt payoff</option>
                      <option value="investment">Investment</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="financial-plan-title">Title *</label>
                    <input id="financial-plan-title" type="text" name="title" required value={planName} onChange={event => setPlanName(event.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="financial-plan-target">Target amount *</label>
                    <input id="financial-plan-target" type="number" name="target_amount" step="0.01" min="0" required defaultValue={selectedPlan?.target_amount || ''} />
                  </div>
                  <div>
                    <label htmlFor="financial-plan-current">{planType === 'debt_payoff' ? 'Amount paid down (USD)' : 'Current amount (USD)'}</label>
                    <input id="financial-plan-current" type="number" name="current_amount" step="0.01" min="0" defaultValue={selectedPlan?.current_amount || 0} />
                  </div>
                  <div>
                    <label htmlFor="financial-plan-date">Target date</label>
                    <input id="financial-plan-date" type="date" name="target_date" defaultValue={selectedPlan?.target_date?.slice(0, 10) || ''} />
                  </div>
                  <div>
                    <label htmlFor="financial-plan-contribution">Monthly contribution</label>
                    <input id="financial-plan-contribution" type="number" name="monthly_contribution" step="0.01" min="0" defaultValue={selectedPlan?.monthly_contribution || ''} />
                  </div>
                  <div>
                    <label htmlFor="financial-plan-interest">Interest rate (%)</label>
                    <input id="financial-plan-interest" type="number" name="interest_rate" step="0.01" min="0" max="100" defaultValue={selectedPlan?.interest_rate || 0} />
                  </div>
                  <div>
                    <label htmlFor="financial-plan-status">Status</label>
                    <select id="financial-plan-status" name="status" defaultValue={selectedPlan?.status || 'active'}>
                      <option value="active">Active</option>
                      <option value="completed">Completed</option>
                      <option value="paused">Paused</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="financial-plan-priority">Priority</label>
                    <select id="financial-plan-priority" name="priority" defaultValue={selectedPlan?.priority || 'medium'}>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>
                <div style={{ marginBottom: '1rem' }}>
                  <label htmlFor="financial-plan-description">Description</label>
                  <textarea id="financial-plan-description" name="description" rows={3} defaultValue={selectedPlan?.description || ''} />
                </div>
                <div style={{ marginBottom: '1rem' }}>
                  <label htmlFor="financial-plan-notes">Notes</label>
                  <textarea id="financial-plan-notes" name="notes" rows={2} defaultValue={selectedPlan?.notes || ''} />
                </div>
                <div style={{ display: 'flex', gap: '1rem' }}>
                  <button type="submit" className="btn-primary" disabled={createPlanMutation.isPending || updatePlanMutation.isPending}>
                    {isEditing ? 'Update' : 'Create'} plan
                  </button>
                  <button type="button" onClick={() => { setShowPlanForm(false); setIsEditing(false); setSelectedPlan(null); }} className="btn-secondary">
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

        </>
      )}
    </div>
  );
};

export default Financial;
