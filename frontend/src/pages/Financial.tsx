import { useState, useEffect, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../context/AuthContext';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import GroupedViews from '../components/GroupedViews';
import FinancialReview from '../components/FinancialReview';
import FinancialAccounts from '../components/FinancialAccounts';
import FinanceRecordCard from '../components/FinanceRecordCard';
import UpcomingPayments from '../components/UpcomingPayments';
import InsurancePolicies from '../components/InsurancePolicies';
import GoalAllocations from '../components/GoalAllocations';
import UsdReport from '../components/UsdReport';
import BudgetWorkspace from '../components/BudgetWorkspace';
import { InvestmentBrowser, InvestmentPriceCheck, InvestmentSummary, type Investment, type InvestmentPriceCheckReport, type InvestmentTotals } from '../components/InvestmentValuations';
import LiveNetWorth from '../components/LiveNetWorth';
import StatementPreview from '../components/StatementPreview';
import PaystubImport from '../components/PaystubImport';
import ReceiptDrafts, { type ExpenseDraft } from '../components/ReceiptDrafts';
import StatementImportHistory, { statementImportsKey } from '../components/StatementImportHistory';
import { exportTransactionsToCSV, exportToPDF } from '../utils/exportUtils';
import { getReportingDate, subscribeToReportingDate } from '../utils/reportingPeriod';
import { getNetWorthDisplay } from '../utils/netWorthDisplay';
import { financeErrorMessage, financeMoney, financialCurrencies, refreshFinance } from '../utils/finance';
import { datedUsdEstimate, useUsdRates } from '../utils/usdEstimates';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { fetchHistory, historyDateRange } from '../utils/history';
import './Financial.css';

type TransactionType = 'income' | 'expense' | 'transfer';
const transactionPageSize = 25;
const financeGroups = [
  { label: 'Balances', items: [
    { id: 'dashboard', label: 'Overview' },
    { id: 'accounts', label: 'Accounts' },
    { id: 'networth', label: 'Net Worth' },
  ] },
  { label: 'Activity', items: [
    { id: 'transactions', label: 'Transactions' },
    { id: 'payroll', label: 'Payroll' },
    { id: 'receipts', label: 'Receipt Drafts' },
    { id: 'cashflow', label: 'Cash Flow' },
    { id: 'summary', label: 'Income & Spending' },
  ] },
  { label: 'Planning', items: [
    { id: 'review', label: 'Financial Review' },
    { id: 'budgets', label: 'Budgets' },
    { id: 'goals', label: 'Savings Goals' },
    { id: 'investments', label: 'Investments' },
    { id: 'insurance', label: 'Insurance' },
    { id: 'planning', label: 'Financial Planning' },
  ] },
] as const;
type FinanceView = typeof financeGroups[number]['items'][number]['id'];
const financeViews = financeGroups.flatMap<{ id: FinanceView }>(group => group.items);
type RoutedPanel = 'import' | 'history';
type LocalPanel = 'editor' | 'refunds';

interface TransactionForm {
  type: TransactionType;
  amount: string;
  category: string;
  description: string;
  transaction_date: string;
  payment_method: string;
  tags: string;
  is_recurring: boolean;
  frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly' | '';
  account: 'checking' | 'savings' | 'credit_card' | 'cash' | 'other' | '';
  financial_account_id: string;
  destination_account_id: string;
}

const transactionPayload = (data: TransactionForm) => {
  const transfer = data.type === 'transfer';
  return {
    ...data,
    category: transfer ? 'Transfer' : data.category,
    tags: data.tags ? data.tags.split(',').map(tag => tag.trim()).filter(Boolean) : [],
    is_recurring: !transfer && data.is_recurring,
    frequency: !transfer && data.is_recurring ? data.frequency || null : null,
    account: transfer ? null : data.account || null,
    financial_account_id: data.financial_account_id || null,
    destination_account_id: transfer ? data.destination_account_id || null : null,
  };
};

type BudgetPeriod = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

interface BudgetForm {
  category: string;
  budget_amount: number;
  period: BudgetPeriod;
  start_date: string;
  end_date: string;
  description: string;
}

interface SavingsGoalForm {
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

function TransactionSummary({ transaction }: { transaction: Transaction }) {
  return <>
    <span>{transactionAmount(transaction)}</span>
    <small>{transaction.transaction_date.slice(0, 10)} · {transaction.category} · {transaction.refund_of_id ? 'Refund' : transaction.type} · {transaction.currency || 'USD'}</small>
  </>;
}

type CashMonth = { month: string; income: number; expenses: number; net: number; currency?: string };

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
  created_at: string;
  updated_at: string;
}

const goalMoney = (amount: string, currency: string) =>
  `${currency === 'USD' || !currency ? '$' : `${currency} `}${Number(amount).toFixed(2)}`;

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
  const linkedTransaction = useQuery({
    queryKey: ['linked-transaction', linkedTransactionId],
    enabled: Boolean(linkedTransactionId),
    queryFn: ({ signal }) => api.get<Transaction>(`/transactions/${encodeURIComponent(linkedTransactionId ?? '')}`, { signal })
      .then(response => response.data),
  });
  const { hash, key: locationKey } = useLocation();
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
  const activeFinanceView = ['error', 'finish'].includes(searchParams.get('gmail') ?? '') ? 'receipts'
    : requestedView === 'review' && searchParams.get('review_mode') === 'worksheets' ? 'budgets'
      : financeViews.find(view => view.id === requestedView)?.id ?? 'dashboard';
  const viewMode = activeFinanceView === 'receipts' ? 'transactions' : activeFinanceView;
  const budgetWorkspaceVisible = viewMode === 'budgets';
  const recurringLimitsVisible = budgetWorkspaceVisible && searchParams.get('budget') === 'limits';
  const requestedPanel = searchParams.get('panel');
  const routedPanel = activeFinanceView === 'transactions' && (requestedPanel === 'import' || requestedPanel === 'history')
    ? requestedPanel : null;
  const selectFinanceView = (view: FinanceView, panel?: RoutedPanel) => {
    if (view === activeFinanceView && (panel ?? null) === routedPanel && !searchParams.has('reminder')) return;
    const next = new URLSearchParams(searchParams);
    next.set('view', view);
    next.delete('reminder');
    next.delete('review_mode');
    if (view !== activeFinanceView && (view === 'dashboard' || view === 'payroll')) {
      next.delete('year');
      next.delete('previous');
    }
    if (view !== 'budgets') next.delete('budget');
    if (panel) next.set('panel', panel);
    else next.delete('panel');
    setSearchParams(next);
  };
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [showGoalForm, setShowGoalForm] = useState(false);
  const [showInvestmentForm, setShowInvestmentForm] = useState(false);
  const [showNetWorthForm, setShowNetWorthForm] = useState(false);
  const [showPlanForm, setShowPlanForm] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<SavingsGoal | null>(null);
  const [selectedInvestment, setSelectedInvestment] = useState<Investment | null>(null);
  const [selectedNetWorth, setSelectedNetWorth] = useState<NetWorthSnapshot | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<any | null>(null);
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
    initialType === 'income' || initialType === 'expense' || initialType === 'transfer' ? initialType : 'all');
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
  const [localPanel, setLocalPanel] = useState<{ key: string; panel: LocalPanel } | null>(null);
  const transactionPanel = (localPanel?.key === locationKey ? localPanel.panel : null)
    ?? (activeFinanceView === 'receipts' ? 'receipts' : routedPanel);
  const setTransactionPanel = (panel: LocalPanel | null) => setLocalPanel(panel ? { key: locationKey, panel } : null);
  const closeEditor = () => setLocalPanel(current =>
    current?.key === locationKey && current.panel === 'editor' ? null : current);
  const [receiptExpense, setReceiptExpense] = useState<ExpenseDraft | null>(null);
  const importStatementRef = useRef<HTMLButtonElement>(null);
  const moreTransactionActionsRef = useRef<HTMLElement>(null);
  const previousPanel = useRef(routedPanel);
  useEffect(() => {
    if (!routedPanel && activeFinanceView === 'transactions') {
      if (previousPanel.current === 'history') moreTransactionActionsRef.current?.focus();
      if (previousPanel.current === 'import') importStatementRef.current?.focus();
    }
    previousPanel.current = routedPanel;
  }, [activeFinanceView, routedPanel]);
  const closeStatementImport = () => {
    selectFinanceView('transactions');
  };
  const [refundPurchaseId, setRefundPurchaseId] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundDate, setRefundDate] = useState('');
  const [showUsd, setShowUsd] = useState(false);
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
  const transactionFilters = {
    type: filterType === 'all' ? undefined : filterType,
    category: filterCategory || undefined,
    account_id: filterAccount || undefined,
    start_date: startFilter || undefined,
    end_date: endFilter || undefined,
    search: filterDescription || undefined,
  };
  const hasTransactionFilters = Boolean(transactionFilters.type || transactionFilters.category || transactionFilters.account_id
    || filterStartDate || filterEndDate || transactionFilters.search);
  const invalidDateRange = Boolean(startFilter && endFilter && startFilter > endFilter);
  const transactionOffset = transactionPage * transactionPageSize;
  const transactionQuery = useQuery({
    queryKey: ['transactions', transactionFilters, transactionPage],
    queryFn: ({ signal }) => api.get<{ rows: Transaction[]; total: number; categories: string[] }>('/transactions', {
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
      else await exportToPDF('Transactions', data.map(row => ({ ...row, type: row.refund_of_id ? 'refund' : row.type })), [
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

  // Transaction summary query
  const { data: summary, isLoading: summaryLoading, error: summaryError } = useQuery({
    queryKey: yearRange ? ['transaction-summary', yearRange] : ['transaction-summary'],
    queryFn: ({ signal }) => api.get('/transactions/summary', { params: yearRange, signal }).then(res => res.data),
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
  type Overview = { income: number; expenses: number; savings: number; net_cash_flow: number; income_count: number; expense_count: number };
  const currencyOverviews: (Overview & { currency: string })[] = dashboardData?.by_currency ?? [];
  const currencyOverview = currencyOverviews.find(row => row.currency === overviewCurrency) ?? currencyOverviews[0];
  const overview: Overview | undefined = currencyOverview ?? dashboardData?.overview;
  const overviewMoney = (value: number) => financeMoney(currencyOverview?.currency ?? 'USD', value.toFixed(2));
  const effectiveMonth: string = dashboardData?.period.start_date.slice(0, 7) ?? financialHistoryDate.slice(0, 7);
  const overviewDate = effectiveMonth === reportingMonth ? reportingDate : dashboardData?.period.end_date ?? reportingDate;
  const usdTransactions: Transaction[] = viewMode === 'transactions' ? transactions ?? [] :
    viewMode === 'dashboard' ? dashboardData?.recent_transactions ?? [] : [];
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
  const { data: financialPlans, isLoading: plansLoading, error: plansError } = useQuery<any[]>({
    queryKey: ['financial-plans'],
    queryFn: () => api.get('/financial-plans').then(res => res.data),
    enabled: viewMode === 'planning',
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

  // Latest net worth query
  const { data: latestNetWorth, isLoading: latestNetWorthLoading, error: latestNetWorthError } = useQuery<NetWorthSnapshot | null>({
    queryKey: ['latest-net-worth'],
    queryFn: () => api.get('/net-worth/latest').then(res => res.data),
    enabled: viewMode === 'networth',
  });
  const latestNetWorthDisplay = latestNetWorth ? getNetWorthDisplay(latestNetWorth) : null;

  // Transaction form
  const { register: registerTransaction, handleSubmit: handleTransactionSubmit, reset: resetTransaction, setValue: setTransactionValue, watch: watchTransaction } = useForm<TransactionForm>({
    defaultValues: {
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
    },
  });

  // Budget form
  const { register: registerBudget, handleSubmit: handleBudgetSubmit, reset: resetBudget, setValue: setBudgetValue } = useForm<BudgetForm>({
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
  const { register: registerGoal, handleSubmit: handleGoalSubmit, reset: resetGoal, setValue: setGoalValue } = useForm<SavingsGoalForm>({
    defaultValues: {
      name: '',
      currency: 'USD',
      target_amount: 0,
      current_amount: 0,
      target_date: '',
      description: '',
      status: 'active',
      is_emergency_fund: false,
    },
  });

  const watchTransactionIsRecurring = watchTransaction('is_recurring');
  const isTransfer = watchTransaction('type') === 'transfer';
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
  const createTransactionMutation = useMutation({
    mutationFn: ({ data, draft }: { data: TransactionForm; draft: ExpenseDraft | null }) =>
      api.post('/transactions', { ...transactionPayload(data), ...(draft && { receipt_draft_id: draft.id }) }),
    onSuccess: (_, { draft }) => {
      invalidateTransactionReports();
      if (draft) void queryClient.invalidateQueries({ queryKey: ['finance-receipt-drafts'] });
      setReceiptExpense(null);
      resetTransaction();
      closeEditor();
    },
    onError: (err) => alert(financeErrorMessage(err)),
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
    onError: (err) => alert(financeErrorMessage(err)),
  });

  const deleteTransactionMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/transactions/${id}`),
    onSuccess: (_, id) => {
      invalidateTransactionReports();
      if (selectedTransaction?.id === id) {
        setSelectedTransaction(null);
      }
      alert('Transaction deleted successfully!');
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to delete transaction';
      alert(errorMessage);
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
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to create budget';
      alert(errorMessage);
    },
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
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to update budget';
      alert(errorMessage);
    },
  });

  const deleteBudgetMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/budgets/${id}`),
    onSuccess: (_, id) => {
      void refreshFinance(queryClient, 'budgets');
      if (selectedBudget?.id === id) {
        setSelectedBudget(null);
      }
      alert('Budget deleted successfully!');
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to delete budget';
      alert(errorMessage);
    },
  });

  // Savings goal mutations
  const createGoalMutation = useMutation({
    mutationFn: (data: SavingsGoalForm) => api.post('/savings-goals', { ...data, target_date: data.target_date || null }),
    onSuccess: () => {
      void refreshFinance(queryClient, 'goals');
      resetGoal();
      setShowGoalForm(false);
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to create savings goal';
      alert(errorMessage);
    },
  });

  const updateGoalMutation = useMutation({
    mutationFn: ({ id, data: { currency: _currency, ...data } }: { id: string; data: SavingsGoalForm }) =>
      api.put(`/savings-goals/${id}`, { ...data, target_date: data.target_date || null }),
    onSuccess: () => {
      void refreshFinance(queryClient, 'goals');
      resetGoal();
      setShowGoalForm(false);
      setIsEditing(false);
      setSelectedGoal(null);
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to update savings goal';
      alert(errorMessage);
    },
  });

  const deleteGoalMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/savings-goals/${id}`),
    onSuccess: (_, id) => {
      void refreshFinance(queryClient, 'goals');
      if (selectedGoal?.id === id) {
        setSelectedGoal(null);
      }
      alert('Savings goal deleted successfully!');
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to delete savings goal';
      alert(errorMessage);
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
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to create financial plan';
      alert(errorMessage);
    },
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
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to update financial plan';
      alert(errorMessage);
    },
  });

  const deletePlanMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/financial-plans/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['financial-plans'] });
      alert('Financial plan deleted successfully!');
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to delete financial plan';
      alert(errorMessage);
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
    onError: (err) => alert(financeErrorMessage(err)),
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
    onError: (err) => alert(financeErrorMessage(err)),
  });

  const deleteInvestmentMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/investments/${id}`),
    onSuccess: (_, id) => {
      void refreshFinance(queryClient, 'holdings');
      if (selectedInvestment?.id === id) {
        setSelectedInvestment(null);
      }
      alert('Investment deleted successfully!');
    },
    onError: (err: any) => {
      alert(err?.response?.data?.error || 'Failed to delete investment');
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
    onError: (err: any) => {
      alert(err?.response?.data?.error || 'Failed to create net worth snapshot');
    },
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
    onError: (err: any) => {
      alert(err?.response?.data?.error || 'Failed to update net worth snapshot');
    },
  });

  const deleteNetWorthMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/net-worth/${id}`),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['net-worth'] });
      queryClient.invalidateQueries({ queryKey: ['latest-net-worth'] });
      if (selectedNetWorth?.id === id) {
        setSelectedNetWorth(null);
      }
      alert('Net worth snapshot deleted successfully!');
    },
    onError: (err: any) => {
      alert(err?.response?.data?.error || 'Failed to delete net worth snapshot');
    },
  });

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
    setTransactionValue('amount', draft.amount ?? '');
    setTransactionValue('description', draft.merchant ?? '');
    setTransactionValue('transaction_date', draft.receipt_date ?? '');
  };

  const handleEditTransaction = (transaction: Transaction) => {
    setReceiptExpense(null);
    setSelectedTransaction(transaction);
    setIsEditing(true);
    setTransactionPanel('editor');
    setTransactionValue('type', transaction.type);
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
    });
  };

  const handleEditGoal = (goal: SavingsGoal) => {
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
  };

  const onTransactionSubmit = (data: TransactionForm) => {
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

  const categories = transactionData?.categories ?? [];
  return (
    <div className="financial">
      <div className="page-header history-heading">
        <h1>Finance</h1>
        {((activeFinanceView === 'transactions' && !transactionPanel)
          || activeFinanceView === 'cashflow' || activeFinanceView === 'summary') && <HistoryYearPicker />}
      </div>
      {linkedTransactionId && <section className="dashboard-card" aria-label="Transaction from search">
        <button type="button" className="btn-secondary" onClick={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('transaction');
          setSearchParams(next, { replace: true });
        }}>Close search result</button>
        {linkedTransaction.isPending && <p role="status">Opening transaction…</p>}
        {linkedTransaction.isError && <ErrorMessage message={financeErrorMessage(linkedTransaction.error)}
          onRetry={() => void linkedTransaction.refetch()} />}
        {linkedTransaction.data && <div>
          <h2>{linkedTransaction.data.description || linkedTransaction.data.category}</h2>
          <p>{transactionAmount(linkedTransaction.data)}</p>
          <p>{linkedTransaction.data.transaction_date.slice(0, 10)} · {linkedTransaction.data.type} · {linkedTransaction.data.category}</p>
          {activeFinanceView === 'transactions' && !transactionPanel && linkedTransaction.isSuccess &&
            !linkedTransaction.data.refund_of_id && !linkedTransaction.data.has_refunds &&
            <button type="button" className="btn-secondary" disabled={refundBusy || linkedTransaction.isFetching}
              onClick={() => { if (linkedTransaction.data) handleEditTransaction(linkedTransaction.data); }}>Edit saved transaction</button>}
        </div>}
      </section>}
      <GroupedViews label="Finance views" groups={financeGroups} active={activeFinanceView}
        compact={{ always: true, label: 'All Finance views', shortcuts: ['transactions', 'review'] }}
        onChange={selectFinanceView} disabled={refundBusy} />
      <div className="grouped-view-actions">
          {viewMode === 'dashboard' && (
            <button type="button" className="btn-secondary" onClick={() => selectFinanceView('receipts')}>Review receipt drafts</button>
          )}
          {activeFinanceView === 'transactions' && transactionPanel !== 'import' && (
            <div className="finance-actions transaction-toolbar">
              <button onClick={handleCreateTransaction} className="btn-primary" disabled={refundBusy || !!routedPanel} aria-expanded={transactionPanel === 'editor'}>
                + New Transaction
              </button>
              <button ref={importStatementRef} type="button" className="btn-secondary" disabled={refundBusy}
                onClick={() => selectFinanceView('transactions', 'import')}>Import statement</button>
              <details className="transaction-more-actions">
                <summary ref={moreTransactionActionsRef} className="btn-secondary">More actions</summary>
                <div className="finance-actions">
                  <button type="button" className="btn-secondary" disabled={refundBusy} aria-expanded={transactionPanel === 'history'}
                    onClick={event => {
                      const details = event.currentTarget.closest('details');
                      if (details) details.open = false;
                      selectFinanceView('transactions', routedPanel === 'history' ? undefined : 'history');
                    }}>Import history</button>
                  {!transactionPanel && !invalidDateRange && !transactionQuery.isError && !!transactionTotal &&
                    (['csv', 'pdf'] as const).map(format =>
                      <button key={format} type="button" className="btn-secondary" disabled={transactionExport.isPending}
                        onClick={() => transactionExport.mutate({ format, filters: transactionFilters })}>
                        Export {format.toUpperCase()}
                      </button>)}
                </div>
              </details>
            </div>
          )}
          {viewMode === 'goals' && (
            <button onClick={handleCreateGoal} className="btn-primary">
              + New Goal
            </button>
          )}
          {viewMode === 'investments' && (
            <button onClick={handleCreateInvestment} className="btn-primary">
              + Add Investment
            </button>
          )}
          {viewMode === 'networth' && (
            <button onClick={handleCreateNetWorth} className="btn-primary">
              + New Manual Snapshot
            </button>
          )}
      </div>

      {supportsUsd && (
        <p><label><input type="checkbox" checked={showUsd} onChange={event => setShowUsd(event.target.checked)} /> Show USD estimates</label></p>
      )}
      {showUsd && viewMode === 'dashboard' && dashboardData && <>
        <UsdReport scope="month" reportingDate={overviewDate} range={{
          start_date: dashboardData.period.start_date, end_date: dashboardData.period.end_date,
        }} />
        {historyYear === null && <UsdReport scope="budgets" reportingDate={overviewDate} />}
      </>}
      {showUsd && viewMode === 'budgets' && <UsdReport scope="budgets" reportingDate={reportingDate} />}
      {showUsd && viewMode === 'summary' && <UsdReport scope="all" reportingDate={reportingDate} range={yearRange} />}
      {showUsd && viewMode === 'cashflow' && <UsdReport scope="cashflow" reportingDate={reportingDate} range={yearRange} />}
      {showUsd && supportsUsd && transactionRates.isError && <ErrorMessage message={financeErrorMessage(transactionRates.error)}
        onRetry={() => { void transactionRates.refetch(); }} />}
      {showUsd && supportsUsd && transactionRates.data && usdTransactions.length > 0 && (
        transactionRates.data.providerConfigured
          ? <button type="button" className="btn-secondary" disabled={transactionRates.isFetching} onClick={() => { void transactionRates.refetch(); }}>Refresh transaction rates</button>
          : <p role="status">Exchange-rate provider is not configured. Only previously cached rates are available.</p>
      )}

      {viewMode === 'dashboard' && <UpcomingPayments reportingDate={reportingDate} highlightedId={searchParams.get('reminder')} />}
      {/* Financial Dashboard View */}
      {viewMode === 'dashboard' && (
        <>
          <div className="finance-actions">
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
            }}>
              Use current or latest active month
            </button>
          </div>
          {dashboardLoading ? (
            <LoadingSpinner message="Loading financial dashboard..." size="large" />
          ) : dashboardError ? (
            <ErrorMessage
              message={dashboardError instanceof Error ? dashboardError.message : 'Failed to load financial dashboard'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['financial-dashboard'] })}
            />
          ) : dashboardData && overview ? (
            <div className="financial-dashboard">
              {/* Overview Section */}
              <div className="dashboard-section">
                <h2>💰 Financial Overview</h2>
                <p>
                  Reporting period: {overviewMonth ? 'Selected month' : historyYear !== null ? `${historyYear} activity` : effectiveMonth === reportingMonth ? 'Current month' : 'Latest month with income or expenses'} (UTC), <time dateTime={dashboardData.period.start_date}>{dashboardData.period.start_date}</time>
                  {' through '}<time dateTime={dashboardData.period.end_date}>{dashboardData.period.end_date}</time>.
                </p>
                <details><summary>Recorded transactions · Separate currencies</summary>
                  Based on recorded transactions, not connected bank balances. Currencies are not combined. Transfers are excluded.
                </details>
                {currencyOverviews.length > 0 && <label>Overview currency <select value={currencyOverview?.currency}
                  onChange={event => setOverviewCurrency(event.target.value)}>
                  {currencyOverviews.map(row => <option key={row.currency}>{row.currency}</option>)}
                </select></label>}
                {overview.income_count + overview.expense_count === 0 && (
                  <p role="status">No income or expense transactions recorded for this period. Zero totals reflect no recorded activity.</p>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
                  <div className="stat-tile" style={{ background: 'var(--info-bg)', padding: '1.5rem', borderRadius: '8px' }}>
                    <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Income</h3>
                    <p style={{ margin: 0, fontSize: '2rem', fontWeight: 'bold', color: 'var(--positive)' }}>
                      {overviewMoney(overview.income)}
                    </p>
                    <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>{overview.income_count} transactions</p>
                  </div>
                  <div className="stat-tile" style={{ background: 'var(--negative-bg)', padding: '1.5rem', borderRadius: '8px' }}>
                    <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Expenses</h3>
                    <p style={{ margin: 0, fontSize: '2rem', fontWeight: 'bold', color: 'var(--negative)' }}>
                      {overviewMoney(overview.expenses)}
                    </p>
                    <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>{overview.expense_count} transactions</p>
                  </div>
                  <div className="stat-tile" style={{ background: 'var(--positive-bg)', padding: '1.5rem', borderRadius: '8px' }}>
                    <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Cash-flow Surplus</h3>
                    <p style={{ margin: 0, fontSize: '2rem', fontWeight: 'bold', color: 'var(--positive)' }}>
                      {overviewMoney(overview.savings)}
                    </p>
                    <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Income minus expenses, floored at zero; not a savings account balance.</p>
                  </div>
                  <div className="stat-tile" style={{ background: overview.net_cash_flow >= 0 ? 'var(--positive-bg)' : 'var(--negative-bg)', padding: '1.5rem', borderRadius: '8px' }}>
                    <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Net Cash Flow</h3>
                    <p style={{ margin: 0, fontSize: '2rem', fontWeight: 'bold', color: overview.net_cash_flow >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                      {overview.net_cash_flow >= 0 ? '+' : ''}{overviewMoney(overview.net_cash_flow)}
                    </p>
                    <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Income minus expenses, including deficits.</p>
                  </div>
                </div>
              </div>

              {/* Financial Health Indicators */}
              {dashboardData.health_indicators && (
                <div className="dashboard-section">
                  <h2>📊 Financial Health</h2>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
                    <div className="stat-tile" style={{ background: 'var(--info-bg)', padding: '1rem', borderRadius: '8px' }}>
                      <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Cash-flow Surplus Rate</h3>
                      <p title={overview.income > 0 ? undefined : 'No recorded income for this period'} style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--link)' }}>
                        {overview.income > 0 ? `${(100 * overview.savings / overview.income).toFixed(1)}%` : 'N/A'}
                      </p>
                    </div>
                    <div className="stat-tile" style={{ background: 'var(--info-bg)', padding: '1rem', borderRadius: '8px' }}>
                      <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Expense-to-Income</h3>
                      <p title={overview.income > 0 ? undefined : 'No recorded income for this period'} style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--link)' }}>
                        {overview.income > 0 ? `${(100 * overview.expenses / overview.income).toFixed(1)}%` : 'N/A'}
                      </p>
                    </div>
                    <div className="stat-tile" style={{ background: 'var(--info-bg)', padding: '1rem', borderRadius: '8px' }}>
                      <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Budget Adherence</h3>
                      <p title={dashboardData.budgets.length > 0 ? undefined : 'No active budgets'} style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--link)' }}>
                        {dashboardData.budgets.length > 0 ? `${dashboardData.health_indicators.budget_adherence.toFixed(1)}%` : 'N/A'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Budget Overview */}
              {dashboardData.budgets && dashboardData.budgets.length > 0 && (
                <div className="dashboard-section">
                  <h2>📊 Budget Overview</h2>
                  <div className="budgets-list">
                    {dashboardData.budgets.map((budget: BudgetSpending) => {
                      const percentage = budget.percentage_used || 0;
                      const isOverBudget = percentage > 100;
                      return (
                        <div key={budget.id} className="budget-card">
                          <div className="budget-header">
                            <div>
                              <h3>{budget.category}</h3>
                              <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                                {budget.period} • {budgetSpendingDates(budget)}
                              </span>
                            </div>
                            <div style={{ textAlign: 'right' }}>
                              <p style={{ fontSize: '1.25rem', fontWeight: 'bold' }}>
                                ${budget.spent.toFixed(2)} / ${parseFloat(budget.budget_amount).toFixed(2)}
                              </p>
                              <span style={{ fontSize: '0.875rem', color: isOverBudget ? 'var(--negative)' : 'var(--text-light)' }}>
                                {percentage.toFixed(1)}% used · {budgetRemaining(budget.remaining)}
                              </span>
                            </div>
                          </div>
                          <div style={{ marginTop: '0.5rem', height: '8px', background: 'var(--border)', borderRadius: '4px', overflow: 'hidden' }}>
                            <div
                              style={{
                                height: '100%',
                                width: `${Math.max(0, Math.min(percentage, 100))}%`,
                                background: isOverBudget ? '#b91c1c' : percentage > 80 ? '#b45309' : '#047857',
                                transition: 'width 0.3s'
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Savings Goals */}
              {dashboardData.savings_goals && dashboardData.savings_goals.length > 0 && (
                <div className="dashboard-section">
                  <h2>🎯 Savings Goals</h2>
                  <div className="goals-list">
                    {dashboardData.savings_goals.map((goal: any) => {
                      const progress = goal.progress || 0;
                      return (
                        <div key={goal.id} className="goal-card">
                          <div className="goal-header">
                            <div>
                              <h3>
                                {goal.name}
                                {goal.is_emergency_fund && <span style={{ marginLeft: '0.5rem', color: 'var(--caution)' }}>🛡️</span>}
                              </h3>
                            </div>
                          </div>
                          <div style={{ marginTop: '1rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                              <span>Progress:</span>
                              <span><strong>{goalMoney(goal.current_amount, goal.currency)} / {goalMoney(goal.target_amount, goal.currency)}</strong></span>
                            </div>
                            <div style={{ width: '100%', height: '8px', background: 'var(--border)', borderRadius: '4px', overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: `${Math.min(progress, 100)}%`,
                                  height: '100%',
                                  background: progress >= 100 ? '#047857' : 'var(--primary)',
                                  transition: 'width 0.3s'
                                }}
                              />
                            </div>
                            <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                              {progress.toFixed(1)}% complete
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Recent Transactions */}
              {dashboardData.recent_transactions && dashboardData.recent_transactions.length > 0 && (
                <div className="dashboard-section">
                  <h2>🧾 Recent Transactions</h2>
                  <div className="transactions-list">
                    {dashboardData.recent_transactions.slice(0, 10).map((transaction: Transaction) => (
                      <FinanceRecordCard key={transaction.id} title={transaction.description || transaction.category}
                        summary={<TransactionSummary transaction={transaction} />}>{() => (
                      <div
                        className="transaction-card"
                        style={{
                          borderLeft: `4px solid ${transactionColor(transaction)}`,
                        }}
                      >
                        <div className="transaction-header">
                          <div>
                            <h3>{transaction.refund_of_id ? `Refund: ${transaction.category}` : transaction.category}</h3>
                            <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                              {new Date(transaction.transaction_date).toLocaleDateString(undefined, { timeZone: 'UTC' })}
                              {transaction.is_recurring && <span style={{ marginLeft: '0.5rem', color: 'var(--link)' }}>🔄</span>}
                            </span>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <p
                              style={{
                                fontSize: '1.25rem',
                                fontWeight: 'bold',
                                color: transactionColor(transaction),
                              }}
                            >
                              {transactionAmount(transaction)}
                            </p>
                          </div>
                        </div>
                        {showUsd && transaction.currency && transaction.currency !== 'USD' && (
                          <p>{datedUsdEstimate(transactionRates, transaction.amount.replace(/^-/, ''), transaction.currency, transaction.transaction_date)}</p>
                        )}
                        {transaction.description && (
                          <p style={{ marginTop: '0.5rem', color: 'var(--text-light)', fontSize: '0.875rem' }}>{transaction.description}</p>
                        )}
                      </div>
                      )}</FinanceRecordCard>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon="💰"
              title="No financial data yet"
              message="Start tracking your finances to see your dashboard."
              actionLabel="Add Transaction"
              onAction={() => selectFinanceView('transactions')}
            />
          )}
        </>
      )}

      {viewMode === 'accounts' && <FinancialAccounts showUsd={showUsd} reportingDate={reportingDate} />}
      {viewMode === 'review' && <FinancialReview initialDate={financialHistoryDate} />}
      {viewMode === 'payroll' && <PaystubImport reportingDate={reportingDate} focusUpload={requestedPanel === 'upload'} />}
      {viewMode === 'insurance' && <InsurancePolicies />}

      {/* Cash Flow View */}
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
              <h2>Cash Flow Overview</h2>
              <details><summary>{historyYear ?? 'All dates'} · Monthly · USD income and expenses</summary>
                Transfers and non-USD transactions are excluded. No conversion is applied.
              </details>
              <MonthlyComparison months={cashFlow} />
            </div>
          ) : (
            <EmptyState
              icon="📊"
              title="No cash flow data yet"
              message="Add transactions to see your cash flow over time."
              actionLabel="Add Transaction"
              onAction={() => selectFinanceView('transactions')}
            />
          )}
        </>
      )}

      {/* Summary View */}
      {viewMode === 'summary' && (
        <div className="financial-summary">
          <h2>{historyYear === null ? 'All-time Financial Summary' : `${historyYear} Financial Summary`}</h2>
          <details><summary>All categories · USD income and expenses</summary>
            Transfers and non-USD transactions are excluded. No conversion is applied.
          </details>
          {summaryLoading ? (
            <LoadingSpinner message="Loading financial summary..." size="large" />
          ) : summaryError ? (
            <ErrorMessage
              message={summaryError instanceof Error ? summaryError.message : 'Failed to load financial summary'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['transaction-summary'] })}
            />
          ) : summary ? (
            <>
              {summary.income_count + summary.expense_count === 0 && (
                <p role="status">No income or expense transactions recorded. Zero totals reflect no recorded activity.</p>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
                <div className="stat-tile" style={{ background: 'var(--info-bg)', padding: '1.5rem', borderRadius: '8px' }}>
                  <h3>Total Income</h3>
                  <p style={{ fontSize: '2rem', fontWeight: 'bold', color: 'var(--positive)' }}>
                    ${summary.income.toFixed(2)}
                  </p>
                  <p style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>{summary.income_count} transactions</p>
                </div>
                <div className="stat-tile" style={{ background: 'var(--negative-bg)', padding: '1.5rem', borderRadius: '8px' }}>
                  <h3>Total Expenses</h3>
                  <p style={{ fontSize: '2rem', fontWeight: 'bold', color: 'var(--negative)' }}>
                    ${summary.expense.toFixed(2)}
                  </p>
                  <p style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>{summary.expense_count} transactions</p>
                </div>
                <div className="stat-tile" style={{ background: summary.net >= 0 ? 'var(--positive-bg)' : 'var(--negative-bg)', padding: '1.5rem', borderRadius: '8px' }}>
                  <h3>Net</h3>
                  <p style={{ fontSize: '2rem', fontWeight: 'bold', color: summary.net >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                    ${summary.net.toFixed(2)}
                  </p>
                  <p style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                    {summary.net >= 0 ? 'Surplus' : 'Deficit'}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <p>No financial data available</p>
          )}
        </div>
      )}

      {/* Transactions View */}
      {viewMode === 'transactions' && (
        <>
          {transactionPanel !== 'history' && accountQuery.isError && (
            <ErrorMessage message="Could not load linked accounts." onRetry={() => { void accountQuery.refetch(); }} />
          )}
          {transactionPanel === 'import' && <StatementPreview accounts={accounts} loading={accountQuery.isPending}
            onClose={closeStatementImport} onImported={onStatementChanged} />}
          {transactionPanel === 'history' && <StatementImportHistory onClose={closeStatementImport} onUndone={onStatementChanged} />}
          {transactionPanel === 'receipts' && <ReceiptDrafts connectionResult={gmailResult} connectionError={gmailError}
            onReviewExpense={handleReviewExpense} onClose={() => {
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
                      <button type="button" className="btn-secondary" disabled={refundBusy}
                        onClick={() => {
                          if (confirm('Remove this refund? The original purchase will remain.')) {
                            saveRefund.reset();
                            removeRefund.mutate(refund.id);
                          }
                        }}>Remove refund</button>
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
              <h3>{receiptExpense ? 'Review new expense' : isEditing ? 'Edit Transaction' : 'New Transaction'}</h3>
              {receiptExpense && <p>Verify this purchase and choose a category before creating the expense. The draft will be linked after you save.</p>}
              <div className="form-group">
                <label>Type *</label>
                <select {...registerTransaction('type', { required: true })}>
                  {!receiptExpense && <option value="income">Income</option>}
                  <option value="expense">Expense</option>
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
              {!isTransfer && <div className="form-group">
                <label>Category *</label>
                <input
                  type="text"
                  placeholder="e.g., Food, Salary, Rent"
                  required
                  {...registerTransaction('category', { required: !isTransfer })}
                />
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
                <label>Payment Method</label>
                <input
                  type="text"
                  placeholder="e.g., Credit Card, Cash, Bank Transfer"
                  {...registerTransaction('payment_method')}
                />
              </div>
              <div className="form-group">
                <label>Account type (legacy)</label>
                <select {...registerTransaction('account')}>
                  <option value="">Select account</option>
                  <option value="checking">Checking</option>
                  <option value="savings">Savings</option>
                  <option value="credit_card">Credit Card</option>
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
                <button type="submit" className="btn-primary" disabled={createTransactionMutation.isPending || updateTransactionMutation.isPending
                  || ((isTransfer || Boolean(selectedTransaction?.financial_account_id)) && !accountQuery.isSuccess)}>
                  {isEditing ? 'Update' : 'Create'} Transaction
                </button>
                <button
                  type="button"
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

          {!transactionPanel && <div>
          <h2>Transactions</h2>
          <details className="transaction-filters">
            <summary>Filter transactions{hasTransactionFilters && ' · Active'}</summary>
            <div className="finance-actions">
            <select
              aria-label="Filter by transaction type"
              value={filterType}
              onChange={(e) => {
                setFilterType(e.target.value as 'all' | TransactionType);
                setFilterCategory('');
                resetTransactionPage();
              }}
              style={{ padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border)' }}
            >
              <option value="all">All Types</option>
              <option value="income">Income</option>
              <option value="expense">Expense</option>
              <option value="transfer">Transfer</option>
            </select>
            <select
              aria-label="Filter by transaction category"
              value={filterCategory}
              onChange={(e) => { setFilterCategory(e.target.value); resetTransactionPage(); }}
              style={{ padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border)' }}
            >
              <option value="">All Categories</option>
              {filterCategory && !categories.includes(filterCategory) && <option value={filterCategory}>{filterCategory}</option>}
              {categories.map((cat: string) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            <label>
              Account{' '}
              <select value={filterAccount} onChange={event => { setFilterAccount(event.target.value); resetTransactionPage(); }}>
                <option value="">All accounts</option>
                {accounts.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
              </select>
            </label>
            <label>
              From{' '}
              <input type="date" min={yearStart || undefined} max={yearEnd || undefined} value={filterStartDate} onChange={event => { setFilterStartDate(event.target.value); resetTransactionPage(); }} />
            </label>
            <label>
              To{' '}
              <input type="date" min={yearStart || undefined} max={yearEnd || undefined} value={filterEndDate} onChange={event => { setFilterEndDate(event.target.value); resetTransactionPage(); }} />
            </label>
            <form className="finance-actions" role="search" aria-label="Transaction descriptions" onSubmit={event => {
              event.preventDefault();
              setFilterDescription(descriptionInput.trim());
              resetTransactionPage();
            }}>
              <input type="search" aria-label="Search transaction descriptions" placeholder="Search descriptions"
                maxLength={200} value={descriptionInput} onChange={event => setDescriptionInput(event.target.value)} />
              <button type="submit" className="btn-secondary">Search</button>
            </form>
            {(hasTransactionFilters || descriptionInput) && (
              <button type="button" onClick={clearTransactionFilters} className="btn-secondary">Reset filters</button>
            )}
            </div>
            <p className="finance-muted">Transfers move money between accounts without counting as spending.</p>
          </details>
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
            <div className="transactions-list">
              <p role="status">
                Showing {transactionOffset + 1}-{transactionOffset + transactions.length} of {transactionTotal} matching transactions
              </p>
              {transactions.map((transaction) => (
                <FinanceRecordCard key={transaction.id} title={transaction.description || transaction.category}
                  summary={<TransactionSummary transaction={transaction} />}>{close => (
                <div
                  className="transaction-card"
                  style={{
                    borderLeft: `4px solid ${transactionColor(transaction)}`,
                  }}
                >
                  <div className="finance-panel-heading">
                    <div>
                      <h3>{transaction.category}</h3>
                      <time className="finance-muted" dateTime={transaction.transaction_date}>
                        {new Date(transaction.transaction_date).toLocaleDateString(undefined, { timeZone: 'UTC' })}
                      </time>
                    </div>
                    <div className="finance-value">
                      <small className="finance-badge">{transaction.refund_of_id ? 'refund' : transaction.type}</small>
                      <strong style={{ color: transactionColor(transaction) }}>
                        {transactionAmount(transaction)}
                      </strong>
                    </div>
                  </div>
                  {showUsd && transaction.currency && transaction.currency !== 'USD' && (
                    <p>{datedUsdEstimate(transactionRates, transaction.amount.replace(/^-/, ''), transaction.currency, transaction.transaction_date)}</p>
                  )}
                  {transaction.description && (
                    <p style={{ marginTop: '0.5rem', color: 'var(--text-light)' }}>{transaction.description}</p>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                    {transaction.payment_method && (
                      <span>💳 {transaction.payment_method}</span>
                    )}
                    {transaction.financial_account_id ? (
                      <span>
                        {transaction.type === 'transfer'
                          ? `From ${linkedAccountLabel(transaction.financial_account_id)} to ${linkedAccountLabel(transaction.destination_account_id)}`
                          : linkedAccountLabel(transaction.financial_account_id)}
                      </span>
                    ) : transaction.account && (
                      <span>🏦 {transaction.account.replace('_', ' ')}</span>
                    )}
                    {transaction.is_recurring && transaction.frequency && (
                      <span>🔄 {transaction.frequency}</span>
                    )}
                    {transaction.tags && transaction.tags.length > 0 && (
                      <span>🏷️ {transaction.tags.join(', ')}</span>
                    )}
                  </div>
                  <h4>Actions</h4>
                  <div className="finance-actions">
                    {transaction.type === 'expense' && <button type="button" className="btn-secondary"
                      onClick={() => { close(); openRefunds(transaction.refund_of_id ?? transaction.id); }}>
                      {transaction.refund_of_id ? 'View original purchase' : transaction.has_refunds ? 'View refunds' : 'Record refund'}
                    </button>}
                    {!transaction.refund_of_id && !transaction.has_refunds && <button
                      onClick={() => { close(); handleEditTransaction(transaction); }}
                      className="btn-secondary"
                      style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem' }}
                    >
                      Edit
                    </button>}
                    {!transaction.has_refunds && <button
                      onClick={() => {
                        if (confirm('Are you sure you want to delete this transaction?')) {
                          deleteTransactionMutation.mutate(transaction.id);
                        }
                      }}
                      className="btn-secondary"
                      style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem', background: 'var(--negative-bg)', color: 'var(--negative)' }}
                    >
                      {transaction.refund_of_id ? 'Remove refund' : 'Delete'}
                    </button>}
                  </div>
                  </div>
                  )}</FinanceRecordCard>
              ))}
              {lastTransactionPage > 0 && <nav className="finance-actions" aria-label="Transaction pages">
                <button type="button" className="btn-secondary" disabled={transactionPage === 0}
                  onClick={() => setTransactionPage(page => page - 1)}>Previous</button>
                <span>Page {transactionPage + 1} of {lastTransactionPage + 1}</span>
                <button type="button" className="btn-secondary" disabled={transactionPage === lastTransactionPage}
                  onClick={() => setTransactionPage(page => page + 1)}>Next</button>
              </nav>}
            </div>
          ) : hasTransactionFilters ? (
            <EmptyState title="No matching transactions" message="Try a different search or clear the filters."
              actionLabel="Clear Filters" onAction={clearTransactionFilters} />
          ) : (
            <EmptyState
              icon="💰"
              title={historyYear === null ? 'No transactions yet' : `No transactions for ${historyYear}`}
              message="Start tracking your finances by creating your first transaction."
              actionLabel="Create Transaction"
              onAction={handleCreateTransaction}
            />
          )}
          </div>}
        </>
      )}

      {/* Budgets View */}
      {budgetWorkspaceVisible && (
        <BudgetWorkspace today={reportingDate} openFinance={selectFinanceView}>
          <h3>Existing budget limits</h3>
          <p>Budgets reset on Mondays, the first of each month, the first of each calendar quarter, or January 1 (UTC). Only USD expenses count; transfers are excluded.</p>
          <button onClick={handleCreateBudget} className="btn-primary" type="button">New recurring limit</button>
          {showBudgetForm && (
            <form onSubmit={handleBudgetSubmit(onBudgetSubmit)} className="financial-form">
              <h3>{isEditing ? 'Edit Budget' : 'New Budget'}</h3>
              <div className="form-group">
                <label>Category *</label>
                <input
                  type="text"
                  placeholder="e.g., Food, Transportation, Entertainment"
                  {...registerBudget('category', { required: true })}
                />
              </div>
              <div className="form-group">
                <label>Budget Amount *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  {...registerBudget('budget_amount', { required: true, min: 0.01 })}
                />
              </div>
              <div className="form-group">
                <label>Period *</label>
                <select {...registerBudget('period', { required: true })}>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>
              <div className="form-group">
                <label>Start Date *</label>
                <input
                  type="date"
                  {...registerBudget('start_date', { required: true })}
                />
              </div>
              <div className="form-group">
                <label>End Date (optional)</label>
                <input
                  type="date"
                  {...registerBudget('end_date')}
                />
              </div>
              <div className="form-group">
                <label>Description</label>
                <textarea
                  rows={3}
                  placeholder="Budget description..."
                  {...registerBudget('description')}
                />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createBudgetMutation.isPending || updateBudgetMutation.isPending}>
                  {isEditing ? 'Update' : 'Create'} Budget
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
            <LoadingSpinner message="Loading budgets..." size="large" />
          ) : budgetsError ? (
            <ErrorMessage
              message={budgetsError instanceof Error ? budgetsError.message : 'Failed to load budgets'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['budgets'] })}
            />
          ) : budgetSummaryError ? (
            <ErrorMessage
              message={budgetSummaryError instanceof Error ? budgetSummaryError.message : 'Failed to load budget summary'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['budget-summary'] })}
            />
          ) : budgetSummary && budgetSummary.length > 0 ? (
            <div className="budgets-list">
              {budgetSummary.map(budget => {
                const percentage = budget.percentage_used || 0;
                const isOverBudget = percentage > 100;
                return (
                  <FinanceRecordCard key={budget.id} title={budget.category} summary={<>
                    <span>${budget.spent.toFixed(2)} / ${parseFloat(budget.budget_amount).toFixed(2)}</span>
                    <small>{budget.period} · {budgetRemaining(budget.remaining)}</small>
                  </>}>{close => <div className="budget-card">
                    <div className="budget-header">
                      <div>
                        <h3>{budget.category}</h3>
                        <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                          {budget.period} • {budgetSpendingDates(budget)}
                        </span>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <p style={{ fontSize: '1.25rem', fontWeight: 'bold' }}>
                          ${budget.spent.toFixed(2)} / ${parseFloat(budget.budget_amount).toFixed(2)}
                        </p>
                        <span style={{ fontSize: '0.875rem', color: isOverBudget ? 'var(--negative)' : 'var(--text-light)' }}>
                          {percentage.toFixed(1)}% used · {budgetRemaining(budget.remaining)}
                        </span>
                      </div>
                    </div>
                    <div style={{ marginTop: '0.5rem', height: '8px', background: 'var(--border)', borderRadius: '4px', overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.max(0, Math.min(percentage, 100))}%`,
                          background: isOverBudget ? '#b91c1c' : percentage > 80 ? '#b45309' : '#047857',
                          transition: 'width 0.3s'
                        }}
                      />
                    </div>
                    {budget.description && (
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-light)', fontSize: '0.875rem' }}>{budget.description}</p>
                    )}
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                      <button
                        onClick={() => { close(); handleEditBudget(budget); }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem' }}
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => {
                          if (confirm('Are you sure you want to delete this budget?')) {
                            deleteBudgetMutation.mutate(budget.id);
                          }
                        }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem', background: 'var(--negative-bg)', color: 'var(--negative)' }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>}</FinanceRecordCard>
                );
              })}
            </div>
          ) : budgets && budgets.length === 0 ? (
            <EmptyState
              icon="📊"
              title="No budgets yet"
              message="Create a budget to track your spending by category."
              actionLabel="Create Budget"
              onAction={handleCreateBudget}
            />
          ) : (
            <EmptyState
              icon="📊"
              title="No budget summary data"
              message="None of your budgets are active today."
            />
          )}
        </BudgetWorkspace>
      )}

      {/* Savings Goals View */}
      {viewMode === 'goals' && (
        <>
          {historyYear !== null && <p className="finance-muted">Savings goals show your current progress in every year view.</p>}
          {showGoalForm && (
            <form onSubmit={handleGoalSubmit(onGoalSubmit)} className="financial-form">
              <h3>{isEditing ? 'Edit Savings Goal' : 'New Savings Goal'}</h3>
              <div className="form-group">
                <label>Goal Name *</label>
                <input
                  type="text"
                  placeholder="e.g., Emergency Fund, Vacation, House Down Payment"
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
                <label>Target Amount *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  {...registerGoal('target_amount', { required: true, min: 0.01 })}
                />
              </div>
              <div className="form-group">
                <label>Manual Current Amount</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  {...registerGoal('current_amount', { min: 0 })}
                />
              </div>
              <div className="form-group">
                <label>Target Date</label>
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
                  {isEditing ? 'Update' : 'Create'} Goal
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

          {goalsLoading ? (
            <LoadingSpinner message="Loading savings goals..." size="large" />
          ) : goalsError ? (
            <ErrorMessage
              message={goalsError instanceof Error ? goalsError.message : 'Failed to load savings goals'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['savings-goals'] })}
            />
          ) : savingsGoals && savingsGoals.length > 0 ? (
            <div className="goals-list">
              {savingsGoals.map((goal) => {
                const progress = (parseFloat(goal.current_amount) / parseFloat(goal.target_amount)) * 100;
                const isCompleted = goal.status === 'completed' || progress >= 100;
                return (
                  <FinanceRecordCard key={goal.id} title={goal.name} summary={<>
                    <span>{goalMoney(goal.current_amount, goal.currency)} / {goalMoney(goal.target_amount, goal.currency)}</span>
                    <small>{goal.status} · {progress.toFixed(1)}% complete</small>
                  </>}>{close => <div className="goal-card">
                    <div className="goal-header">
                      <div>
                        <h3>{goal.name}</h3>
                        {goal.target_date && (
                          <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                            Target: {new Date(goal.target_date).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                      <span
                        style={{
                          padding: '0.25rem 0.75rem',
                          background: goal.status === 'completed' ? '#047857' : goal.status === 'paused' ? '#b45309' : 'var(--primary)',
                          color: 'white',
                          borderRadius: '1rem',
                          fontSize: '0.875rem',
                          textTransform: 'capitalize'
                        }}
                      >
                        {goal.status}
                      </span>
                    </div>
                    <div style={{ marginTop: '1rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                        <span>Manual progress:</span>
                        <span><strong>{goalMoney(goal.current_amount, goal.currency)} / {goalMoney(goal.target_amount, goal.currency)}</strong></span>
                      </div>
                      <div style={{ width: '100%', height: '8px', background: 'var(--border)', borderRadius: '4px', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${Math.min(progress, 100)}%`,
                            height: '100%',
                            background: isCompleted ? '#047857' : 'var(--primary)',
                            transition: 'width 0.3s'
                          }}
                        />
                      </div>
                      <p style={{ marginTop: '0.5rem', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                        {progress.toFixed(1)}% complete
                      </p>
                    </div>
                    {goal.description && (
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-light)', fontSize: '0.875rem' }}>{goal.description}</p>
                    )}
                    <GoalAllocations goalId={goal.id} currency={goal.currency || 'USD'} reportingDate={reportingDate} />
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                      <button
                        onClick={() => { close(); handleEditGoal(goal); }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem' }}
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => {
                          if (confirm('Are you sure you want to delete this savings goal?')) {
                            deleteGoalMutation.mutate(goal.id);
                          }
                        }}
                        className="btn-secondary"
                        style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem', background: 'var(--negative-bg)', color: 'var(--negative)' }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>}</FinanceRecordCard>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="🎯"
              title="No savings goals yet"
              message="Set your first savings goal to start tracking your progress."
              actionLabel="Create Goal"
              onAction={handleCreateGoal}
            />
          )}
        </>
      )}

      {/* Investments View */}
      {viewMode === 'investments' && (
        <>
          {historyYear !== null && <p className="finance-muted">Holdings and prices are current, not a {historyYear} portfolio snapshot.</p>}
          {showInvestmentForm && (
            <form onSubmit={handleInvestmentSubmit(onInvestmentSubmit)} className="financial-form">
              <h3>{isEditing ? 'Edit Investment' : 'Add Investment'}</h3>
              <div className="form-group">
                <label>Name *</label>
                <input type="text" {...registerInvestment('name', { required: true })} placeholder="e.g., Apple Inc., Bitcoin" />
              </div>
              <div className="form-group">
                <label>Type *</label>
                <select {...registerInvestment('type', { required: true })}>
                  <option value="stock">Stock</option>
                  <option value="bond">Bond</option>
                  <option value="mutual_fund">Mutual Fund</option>
                  <option value="etf">ETF</option>
                  <option value="crypto">Cryptocurrency</option>
                  <option value="real_estate">Real Estate</option>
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
                <label>Purchase Date *</label>
                <input type="date" {...registerInvestment('purchase_date', { required: true })} />
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={3} {...registerInvestment('notes')} placeholder="Additional notes..." />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createInvestmentMutation.isPending || updateInvestmentMutation.isPending}>
                  {isEditing ? 'Update' : 'Add'} Investment
                </button>
                <button type="button" onClick={() => { setShowInvestmentForm(false); setIsEditing(false); setSelectedInvestment(null); resetInvestment(); }} className="btn-secondary">
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="investment-overview-grid">
            {investmentSummaryLoading ? (
              <LoadingSpinner message="Loading investment summary..." size="medium" />
            ) : investmentSummaryError ? (
              <ErrorMessage
                message={investmentSummaryError instanceof Error ? investmentSummaryError.message : 'Failed to load investment summary'}
                onRetry={() => queryClient.invalidateQueries({ queryKey: ['investment-summary'] })}
              />
            ) : investmentSummary && <InvestmentSummary totals={investmentSummary} />}
            {priceCheck.isError ? <ErrorMessage message={`Could not load price check: ${financeErrorMessage(priceCheck.error)}`}
              onRetry={() => void priceCheck.refetch()} />
              : priceCheck.data && <InvestmentPriceCheck report={priceCheck.data} />}
          </div>

          <InvestmentBrowser reportingDate={reportingDate} onAdd={handleCreateInvestment} onEdit={handleEditInvestment}
            onDelete={id => { if (confirm('Are you sure you want to delete this holding?')) deleteInvestmentMutation.mutate(id); }} />
        </>
      )}

      {/* Net Worth View */}
      {viewMode === 'networth' && (
        <>
          <LiveNetWorth reportingDate={reportingDate} />
          {showNetWorthForm && (
            <form onSubmit={handleNetWorthSubmit(onNetWorthSubmit)} className="financial-form">
              <h3>{isEditing ? 'Edit Net Worth Snapshot' : 'New Net Worth Snapshot'}</h3>
              <div className="form-group">
                <label>Snapshot Date *</label>
                <input type="date" {...registerNetWorth('snapshot_date', { required: true })} />
              </div>
              <div className="form-group">
                <label>Total Assets *</label>
                <input type="number" step="0.01" min="0" {...registerNetWorth('total_assets', { required: true, valueAsNumber: true })} placeholder="Total value of all assets" />
              </div>
              <div className="form-group">
                <label>Total Liabilities *</label>
                <input type="number" step="0.01" min="0" {...registerNetWorth('total_liabilities', { required: true, valueAsNumber: true })} placeholder="Total value of all debts/liabilities" />
              </div>
              <div className="form-group">
                <label>Notes</label>
                <textarea rows={3} {...registerNetWorth('notes')} placeholder="Additional notes about this snapshot..." />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <button type="submit" className="btn-primary" disabled={createNetWorthMutation.isPending || updateNetWorthMutation.isPending}>
                  {isEditing ? 'Update' : 'Create'} Snapshot
                </button>
                <button type="button" onClick={() => { setShowNetWorthForm(false); setIsEditing(false); setSelectedNetWorth(null); resetNetWorth(); }} className="btn-secondary">
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Latest Net Worth Display */}
          {latestNetWorthLoading ? (
            <LoadingSpinner message="Loading latest net worth..." size="medium" />
          ) : latestNetWorthError ? (
            <ErrorMessage
              message={`Latest net worth unavailable: ${latestNetWorthError instanceof Error ? latestNetWorthError.message : 'Failed to load snapshot'}`}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['latest-net-worth'] })}
            />
          ) : latestNetWorthDisplay ? (
            <div className="stat-tile" style={{ background: 'var(--surface)', padding: '1.5rem', borderRadius: '8px', marginBottom: '1.5rem', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
              <h3 style={{ marginTop: 0 }}>Latest manual snapshot</h3>
              {latestNetWorthDisplay.hasUnavailableValues && (
                <ErrorMessage
                  message="Some snapshot amounts or the date are missing or invalid. Unavailable values are shown as N/A."
                  onRetry={() => queryClient.invalidateQueries({ queryKey: ['latest-net-worth'] })}
                />
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                <div className="stat-tile" style={{ background: 'var(--positive-bg)', padding: '1rem', borderRadius: '4px' }}>
                  <h4 style={{ margin: '0 0 0.5rem 0' }}>Total Assets</h4>
                  <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--positive)' }}>
                    {latestNetWorthDisplay.assets}
                  </p>
                </div>
                <div className="stat-tile" style={{ background: 'var(--negative-bg)', padding: '1rem', borderRadius: '4px' }}>
                  <h4 style={{ margin: '0 0 0.5rem 0' }}>Total Liabilities</h4>
                  <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--negative)' }}>
                    {latestNetWorthDisplay.liabilities}
                  </p>
                </div>
                <div className="stat-tile" style={{ background: latestNetWorthDisplay.netWorthValue === null ? 'var(--muted-bg)' : latestNetWorthDisplay.netWorthValue >= 0 ? 'var(--positive-bg)' : 'var(--negative-bg)', padding: '1rem', borderRadius: '4px' }}>
                  <h4 style={{ margin: '0 0 0.5rem 0' }}>Net Worth</h4>
                  <p style={{ margin: 0, fontSize: '1.5rem', fontWeight: 'bold', color: latestNetWorthDisplay.netWorthValue === null ? 'var(--text-light)' : latestNetWorthDisplay.netWorthValue >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                    {latestNetWorthDisplay.netWorth}
                  </p>
                  <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>
                    As of {latestNetWorthDisplay.date}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <p role="status">No manual net worth snapshot recorded.</p>
          )}

          {netWorthLoading ? (
            <LoadingSpinner message="Loading net worth snapshots..." size="large" />
          ) : netWorthError ? (
            <ErrorMessage
              message={netWorthError instanceof Error ? netWorthError.message : 'Failed to load net worth snapshots'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['net-worth'] })}
            />
          ) : netWorthSnapshots && netWorthSnapshots.length > 0 ? (
            <div className="networth-list">
              {netWorthSnapshots.map((snapshot) => {
                const display = getNetWorthDisplay(snapshot);
                const netWorth = display.netWorthValue;
                return (
                  <FinanceRecordCard key={snapshot.id} title={`Net Worth Snapshot · ${display.date}`}
                    summary={<span>{display.netWorth}</span>}>{close => <div className="networth-card">
                    <div className="networth-header">
                      <div>
                        <h3>Net Worth Snapshot</h3>
                        <span style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                          {display.date}
                        </span>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <p style={{ fontSize: '1.5rem', fontWeight: 'bold', color: netWorth === null ? 'var(--text-light)' : netWorth >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                          {display.netWorth}
                        </p>
                      </div>
                    </div>
                    {display.hasUnavailableValues && (
                      <ErrorMessage
                        message="Some snapshot amounts or the date are missing or invalid. Unavailable values are shown as N/A."
                        onRetry={() => queryClient.invalidateQueries({ queryKey: ['net-worth'] })}
                      />
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem', marginTop: '0.75rem' }}>
                      <div className="stat-tile" style={{ background: 'var(--positive-bg)', padding: '0.75rem', borderRadius: '4px' }}>
                        <strong style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>Assets</strong>
                        <p style={{ margin: '0.25rem 0 0 0', fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--positive)' }}>
                          {display.assets}
                        </p>
                      </div>
                      <div className="stat-tile" style={{ background: 'var(--negative-bg)', padding: '0.75rem', borderRadius: '4px' }}>
                        <strong style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>Liabilities</strong>
                        <p style={{ margin: '0.25rem 0 0 0', fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--negative)' }}>
                          {display.liabilities}
                        </p>
                      </div>
                    </div>
                    {snapshot.notes && (
                      <p style={{ marginTop: '0.5rem', color: 'var(--text-light)', fontSize: '0.875rem' }}>{snapshot.notes}</p>
                    )}
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                      <button onClick={() => { close(); handleEditNetWorth(snapshot); }} className="btn-secondary" style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem' }}>
                        Edit
                      </button>
                      <button onClick={() => { if (confirm('Are you sure?')) deleteNetWorthMutation.mutate(snapshot.id); }} className="btn-secondary" style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem', background: 'var(--negative-bg)', color: 'var(--negative)' }}>
                        Delete
                      </button>
                    </div>
                  </div>}</FinanceRecordCard>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="💰"
              title="No manual snapshots yet"
              message="Create a manual snapshot only if you want to enter your own totals."
              actionLabel="Create Manual Snapshot"
              onAction={handleCreateNetWorth}
            />
          )}
        </>
      )}

      {/* Financial Planning View */}
      {viewMode === 'planning' && (
        <>
          <div className="grouped-view-actions">
            <h2>Financial Planning</h2>
            <button type="button" onClick={() => { setShowPlanForm(true); setIsEditing(false); setSelectedPlan(null); }} className="btn-primary">
              + New Plan
            </button>
          </div>

          {showPlanForm && (
            <div className="stat-tile" style={{ background: 'var(--surface)', padding: '1.5rem', borderRadius: '8px', marginBottom: '2rem', border: '1px solid var(--border)' }}>
              <h3>{isEditing ? 'Edit Financial Plan' : 'Create Financial Plan'}</h3>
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
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1rem', marginBottom: '1rem' }}>
                  <div>
                    <label>Plan Type *</label>
                    <select name="plan_type" required defaultValue={selectedPlan?.plan_type || ''}>
                      <option value="">Select type</option>
                      <option value="retirement">Retirement</option>
                      <option value="education">Education</option>
                      <option value="major_purchase">Major Purchase</option>
                      <option value="emergency_fund">Emergency Fund</option>
                      <option value="debt_payoff">Debt Payoff</option>
                      <option value="investment">Investment</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label>Title *</label>
                    <input type="text" name="title" required defaultValue={selectedPlan?.title || ''} />
                  </div>
                  <div>
                    <label>Target Amount *</label>
                    <input type="number" name="target_amount" step="0.01" min="0" required defaultValue={selectedPlan?.target_amount || ''} />
                  </div>
                  <div>
                    <label>Current Amount</label>
                    <input type="number" name="current_amount" step="0.01" min="0" defaultValue={selectedPlan?.current_amount || 0} />
                  </div>
                  <div>
                    <label>Target Date</label>
                    <input type="date" name="target_date" defaultValue={selectedPlan?.target_date || ''} />
                  </div>
                  <div>
                    <label>Monthly Contribution</label>
                    <input type="number" name="monthly_contribution" step="0.01" min="0" defaultValue={selectedPlan?.monthly_contribution || ''} />
                  </div>
                  <div>
                    <label>Interest Rate (%)</label>
                    <input type="number" name="interest_rate" step="0.01" min="0" max="100" defaultValue={selectedPlan?.interest_rate || 0} />
                  </div>
                  <div>
                    <label>Status</label>
                    <select name="status" defaultValue={selectedPlan?.status || 'active'}>
                      <option value="active">Active</option>
                      <option value="completed">Completed</option>
                      <option value="paused">Paused</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                  <div>
                    <label>Priority</label>
                    <select name="priority" defaultValue={selectedPlan?.priority || 'medium'}>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>
                <div style={{ marginBottom: '1rem' }}>
                  <label>Description</label>
                  <textarea name="description" rows={3} defaultValue={selectedPlan?.description || ''} />
                </div>
                <div style={{ marginBottom: '1rem' }}>
                  <label>Notes</label>
                  <textarea name="notes" rows={2} defaultValue={selectedPlan?.notes || ''} />
                </div>
                <div style={{ display: 'flex', gap: '1rem' }}>
                  <button type="submit" className="btn-primary" disabled={createPlanMutation.isPending || updatePlanMutation.isPending}>
                    {isEditing ? 'Update' : 'Create'} Plan
                  </button>
                  <button type="button" onClick={() => { setShowPlanForm(false); setIsEditing(false); setSelectedPlan(null); }} className="btn-secondary">
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

          {plansLoading ? (
            <LoadingSpinner message="Loading financial plans..." size="large" />
          ) : plansError ? (
            <ErrorMessage
              message={plansError instanceof Error ? plansError.message : 'Failed to load financial plans'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['financial-plans'] })}
            />
          ) : financialPlans && financialPlans.length > 0 ? (
            <div className="plans-list">
              {financialPlans.map((plan: any) => {
                const progress = plan.target_amount > 0 ? (plan.current_amount / plan.target_amount) * 100 : 0;
                return (
                  <FinanceRecordCard key={plan.id} title={plan.title} summary={<>
                    <span>${parseFloat(plan.current_amount).toFixed(2)} / ${parseFloat(plan.target_amount).toFixed(2)}</span>
                    <small>{progress.toFixed(1)}% complete</small>
                  </>}>{close => <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: '1rem' }}>
                      <div>
                        <h3>{plan.title}</h3>
                        <span style={{ fontSize: '0.875rem', color: 'var(--text-light)', background: 'var(--border)', padding: '0.25rem 0.5rem', borderRadius: '4px' }}>
                          {plan.plan_type.replace('_', ' ')}
                        </span>
                        {plan.priority && (
                          <span style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginLeft: '0.5rem', background: plan.priority === 'high' ? 'var(--negative-bg)' : plan.priority === 'medium' ? 'var(--caution-bg)' : 'var(--positive-bg)', padding: '0.25rem 0.5rem', borderRadius: '4px' }}>
                            {plan.priority}
                          </span>
                        )}
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <p style={{ fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--link)' }}>
                          ${parseFloat(plan.current_amount).toFixed(2)} / ${parseFloat(plan.target_amount).toFixed(2)}
                        </p>
                        <p style={{ fontSize: '0.875rem', color: 'var(--text-light)' }}>
                          {progress.toFixed(1)}% complete
                        </p>
                      </div>
                    </div>
                    <div style={{ background: 'var(--border)', borderRadius: '4px', height: '8px', marginBottom: '1rem' }}>
                      <div style={{ background: 'var(--primary)', height: '100%', borderRadius: '4px', width: `${Math.min(progress, 100)}%` }} />
                    </div>
                    {plan.description && <p style={{ marginBottom: '0.5rem', color: 'var(--text-light)' }}>{plan.description}</p>}
                    {plan.target_date && (
                      <p style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginBottom: '0.5rem' }}>
                        Target Date: {new Date(plan.target_date).toLocaleDateString()}
                      </p>
                    )}
                    {plan.monthly_contribution && (
                      <p style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginBottom: '0.5rem' }}>
                        Monthly Contribution: ${parseFloat(plan.monthly_contribution).toFixed(2)}
                      </p>
                    )}
                    {plan.interest_rate > 0 && (
                      <p style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginBottom: '0.5rem' }}>
                        Interest Rate: {parseFloat(plan.interest_rate).toFixed(2)}%
                      </p>
                    )}
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
                      <button onClick={() => { close(); setSelectedPlan(plan); setIsEditing(true); setShowPlanForm(true); }} className="btn-secondary" style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem' }}>
                        Edit
                      </button>
                      <button onClick={() => { if (confirm('Are you sure?')) deletePlanMutation.mutate(plan.id); }} className="btn-secondary" style={{ fontSize: '0.875rem', padding: '0.25rem 0.75rem', background: 'var(--negative-bg)', color: 'var(--negative)' }}>
                        Delete
                      </button>
                    </div>
                  </div>}</FinanceRecordCard>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="📊"
              title="No financial plans yet"
              message="Create a financial plan for retirement, education, major purchases, or other long-term goals."
              actionLabel="Create Plan"
              onAction={() => { setShowPlanForm(true); setIsEditing(false); setSelectedPlan(null); }}
            />
          )}
        </>
      )}
    </div>
  );
};

export default Financial;
