import { contributionFrequencyLabels, type ContributionFrequency } from '../hooks/usePaymentReminders';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
import EmptyState from './EmptyState';
import CardActions from './CardActions';
import { financialCurrencies as currencies, financeCents, financeErrorMessage as message, financeMoney, refreshFinance } from '../utils/finance';
import { datedUsdEstimate, useUsdRates } from '../utils/usdEstimates';
import { getReportingDate } from '../utils/reportingPeriod';
import ShortHelp from './ShortHelp';
import ConfirmationDialog from './ConfirmationDialog';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { DeleteAccountForm, LinkAccountForm, canLink, choseManual, linkState } from './AccountLinking';
import './FinancialAccounts.css';

const accountTypes = [
  ['savings', 'Savings', 'Savings accounts'],
  ['checking', 'Checking', 'Checking accounts'],
  ['investment', 'Investment', 'Investment accounts'],
  ['retirement', 'Retirement', 'Retirement accounts'],
  ['credit_card', 'Credit card', 'Credit cards'],
  ['loan', 'Loan', 'Loans'],
  ['cash', 'Cash', 'Cash accounts'],
  ['other', 'Other', 'Other accounts'],
] as const;
type AccountGroup = typeof accountTypes[number][0];
const institutions = [
  { group: 'US banks and credit-card issuers', names: ['Ally Bank', 'American Express', 'Bank of America', 'Barclays US', 'Capital One', 'Chase', 'Citi', 'Discover (Capital One)', 'PNC Bank', 'SoFi Bank', 'Synchrony', 'Truist', 'U.S. Bank', 'Wells Fargo'] },
  { group: 'Ghanaian banks', names: [
    'Absa Bank Ghana', 'Access Bank Ghana', 'Agricultural Development Bank (Ghana)',
    'Bank of Africa Ghana', 'CalBank', 'Consolidated Bank Ghana', 'Ecobank Ghana',
    'Fidelity Bank Ghana', 'First Atlantic Bank', 'First Bank Ghana', 'First National Bank Ghana',
    'GCB Bank', 'Guaranty Trust Bank Ghana', 'OmniBSIC Bank Ghana', 'Prudential Bank Ghana',
    'Republic Bank Ghana', 'Stanbic Bank Ghana', 'Standard Chartered Bank Ghana',
    'United Bank for Africa Ghana', 'Universal Merchant Bank Ghana', 'Zenith Bank Ghana',
  ] },
  { group: 'Credit unions', names: ['Alliant Credit Union', 'Navy Federal Credit Union', 'PenFed Credit Union'] },
  { group: 'Brokerages', names: ['Charles Schwab', 'Fidelity', 'Vanguard'] },
  { group: 'Financial apps and account products', names: ['OnePay', 'OnePay Invest', 'Apple Card', 'Apple Savings (Apple Card)', 'PayPal', 'Affirm'] },
  { group: 'Mobile money', names: ['MTN MoMo (Ghana)'] },
];
const institutionHints: Record<string, string> = {
  OnePay: 'OnePay is a financial app with partner-bank services. Checking and savings share a deposit account: record each section balance separately, not the combined balance twice.',
  'OnePay Invest': 'Choose Investment for this brokerage account. Track its value separately from OnePay checking and savings.',
  PayPal: 'Track the balance held in PayPal separately from any linked bank account. LifeOS does not connect to PayPal.',
  Affirm: 'For an Affirm installment plan, choose Loan and enter the remaining amount owed. LifeOS does not connect to Affirm.',
  'Apple Savings (Apple Card)': 'Choose Savings for the Apple Card Savings deposit account. Track its balance separately from the Apple Card amount owed.',
  'Apple Card': 'Choose Credit card for Apple Card. Track the amount owed separately from Apple Savings.',
  'MTN MoMo (Ghana)': 'For your mobile-money wallet balance, choose Cash or Other and GHS. This is not a bank connection.',
};
const knownInstitutions = institutions.flatMap(group => group.names);
const today = () => new Date().toISOString().slice(0, 10);
const cardAmountFields = [
  { field: 'credit_limit', label: 'Credit limit', min: '0.01' },
  { field: 'apr', label: 'APR', min: '0', max: '999.99' },
  { field: 'statement_balance', label: 'Statement balance' },
  { field: 'minimum_payment', label: 'Minimum payment', min: '0' },
] as const;
type CardAmountField = typeof cardAmountFields[number]['field'];

interface Account extends Record<CardAmountField, string | null> {
  id: string;
  name: string;
  account_type: Exclude<AccountGroup, 'retirement'>;
  is_retirement: boolean;
  currency: string;
  institution_name: string | null;
  account_suffix: string | null;
  source: 'manual';
  is_archived: boolean;
  is_stale: boolean;
  balance: string | null;
  balance_as_of: string | null;
  balance_recorded_at: string | null;
  balance_source?: 'manual' | 'savings_tab' | 'debt_tab';
  balance_mode?: 'holdings' | 'balance' | 'cash_and_holdings' | null;
  holdings_value?: string | null;
  holdings_as_of?: string | null;
  holdings_count?: number;
  tab_linked?: boolean;
  manual_balance?: boolean;
  net_worth_source?: 'holdings' | 'balance' | 'cash_and_holdings' | null;
  credit_utilization: string | null;
  credit_utilization_over_target: boolean;
  payment_due_date: string | null;
  payment_repeat_day?: number | null;
  autopay_enabled: boolean | null;
  payment_reminder_paid_for?: string | null;
  card_details_updated_at: string | null;
  contribution_amount: string | null;
  contribution_frequency: ContributionFrequency | null;
  contribution_due_date: string | null;
}
interface Balance {
  id: string;
  balance: string;
  balance_as_of: string;
  recorded_at: string;
  source?: 'manual' | 'savings_tab' | 'debt_tab';
}
interface AccountForm extends Record<CardAmountField, string> {
  name: string;
  account_type: AccountGroup;
  currency: string;
  institution: string;
  custom_institution: string;
  account_suffix: string;
  is_stale: boolean;
  balance: string;
  balance_as_of: string;
  payment_due_date: string;
  autopay: string;
  contribution_enabled: boolean;
  contribution_amount: string;
  contribution_frequency: string;
  contribution_due_date: string;
}
const newForm = (): AccountForm => ({
  name: '', account_type: 'checking', currency: 'USD', institution: '', custom_institution: '',
  account_suffix: '', is_stale: false, balance: '', balance_as_of: today(),
  credit_limit: '', apr: '', statement_balance: '', minimum_payment: '', payment_due_date: '', autopay: '',
  contribution_enabled: false, contribution_amount: '', contribution_frequency: 'monthly', contribution_due_date: '',
});
const supportsContributions = (type: AccountGroup) => type === 'savings' || type === 'investment' || type === 'retirement';
type BalanceSource = 'savings_tab' | 'debt_tab' | 'holdings' | 'manual' | 'unlinked';
const autoSources: BalanceSource[] = ['savings_tab', 'debt_tab', 'holdings'];
function sourceOf(account: Account): BalanceSource {
  if (account.account_type === 'investment' && account.net_worth_source !== 'balance')
    return account.balance_mode !== 'balance' && (account.holdings_count ?? 0) > 0 ? 'holdings' : 'unlinked';
  if (account.balance_source === 'savings_tab' || account.balance_source === 'debt_tab') return account.balance_source;
  return linkState(account);
}
const isAuto = (account: Account) => autoSources.includes(sourceOf(account));
const shownBalance = (account: Account) => {
  if (sourceOf(account) !== 'holdings' || account.holdings_value == null) return account.balance;
  return account.balance_mode === 'cash_and_holdings' && account.balance != null
    ? centsText(financeCents(account.balance) + financeCents(account.holdings_value)) : account.holdings_value;
};
const centsText = (cents: bigint) => {
  const size = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${size / 100n}.${String(size % 100n).padStart(2, '0')}`;
};
const shownDate = (account: Account) => sourceOf(account) === 'holdings' ? account.holdings_as_of ?? null : account.balance_as_of;
function balanceStatus(account: Account) {
  if (isAuto(account) && !account.is_stale) return 'Updated automatically';
  if (!account.balance_as_of) return 'No recorded balance';
  if (account.is_stale) return 'Manually marked outdated';
  const age = Math.floor((Date.now() - Date.parse(`${account.balance_as_of}T00:00:00Z`)) / 86400000);
  if (age < 0) return 'Future-dated observation';
  return age > 30 ? 'Balance older than 30 days' : 'Dated manual balance';
}
const needsReview = (account: Account) => !account.is_archived
  && !['Dated manual balance', 'Updated automatically'].includes(balanceStatus(account));
const balanceLabel = (account: Account) =>
  account.account_type === 'credit_card' || account.account_type === 'loan' ? 'Amount owed' : 'Balance';
const utilization = (account: Account) => account.credit_utilization == null
  ? 'Not available' : `${account.credit_utilization.replace(/\.00$/, '')}%`;
const isOverTarget = (account: Account) =>
  account.account_type === 'credit_card' && !account.is_archived && account.credit_utilization_over_target;
const accountType = (account: Account) => account.is_retirement ? 'retirement' : account.account_type;
const cashTypes: AccountGroup[] = ['checking', 'savings', 'cash'];
const wideAccounts = '(min-width: 1100px)';

export default function FinancialAccounts({ showUsd = false, reportingDate = getReportingDate() }: {
  showUsd?: boolean; reportingDate?: string;
} = {}) {
  const client = useQueryClient();
  const ownerId = useAuthStore(state => state.user?.id);
  const layoutKey = ownerId ? `lifeos-finance-accounts-layout:${ownerId}` : null;
  const [grid, setGrid] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid');
  const [wide, setWide] = useState(false);
  const [scope, setScope] = useState<'active' | 'review' | 'archived'>('active');
  const [search, setSearch] = useState('');
  const [balancesHidden, setBalancesHidden] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState<Account | null>(null);
  const [typeFilter, setTypeFilter] = useState('all');
  const [currencyFilter, setCurrencyFilter] = useState('all');
  const [editing, setEditing] = useState<Account | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showObservation, setShowObservation] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const observationRef = useRef<HTMLInputElement>(null);
  const accountNameRef = useRef<HTMLInputElement>(null);
  const addAccountRef = useRef<HTMLButtonElement>(null);
  const scopeRef = useRef<HTMLSelectElement>(null);
  const libraryRef = useRef<HTMLHeadingElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const actionRefs = useRef(new Map<string, HTMLButtonElement>());
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  const focusAfterForm = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const media = window.matchMedia(wideAccounts);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (selectedId && dialog && !dialog.open) dialog.showModal();
  }, [selectedId, wide]);
  useEffect(() => {
    if (showForm) accountNameRef.current?.focus();
  }, [showForm]);
  const [form, setForm] = useState(newForm);
  const [observation, setObservation] = useState({ balance: '', balance_as_of: today() });
  const [notice, setNotice] = useState('');
  const [menuPanel, setMenuPanel] = useState<{ id: string; kind: 'link' | 'delete' } | null>(null);
  const accounts = useQuery<Account[]>({
    queryKey: ['financial-accounts', true],
    queryFn: () => api.get('/financial-accounts?include_archived=true').then(response => response.data),
  });
  const isFirstAccount = accounts.isSuccess && accounts.data.length === 0;
  const availableAccounts = accounts.data ?? [];
  const reviewCount = availableAccounts.filter(needsReview).length;
  const term = search.trim().toLowerCase();
  const visibleAccounts = availableAccounts.filter(account => (scope === 'archived' ? account.is_archived
    : scope === 'review' ? needsReview(account) : !account.is_archived)
    && (typeFilter === 'all' || accountType(account) === typeFilter)
    && (currencyFilter === 'all' || account.currency === currencyFilter)
    && (!term || [account.name, account.institution_name, account.account_suffix,
      accountTypes.find(([type]) => type === accountType(account))?.[1]].some(value => value?.toLowerCase().includes(term))));
  const groupedAccounts = accountTypes.map(([group, label, heading]) => ({
    group, label, heading,
    entries: visibleAccounts.filter(account => accountType(account) === group),
  })).filter(({ entries }) => entries.length > 0);
  const detail = useQuery<{ account: Account; balance_history: Balance[] }>({
    queryKey: ['financial-account', selectedId],
    queryFn: () => api.get(`/financial-accounts/${selectedId}`).then(response => response.data),
    enabled: selectedId !== null,
  });
  const selectedAccount = detail.data?.account;
  const canRecord = selectedAccount != null && !selectedAccount.is_archived;
  const selectedHeading = accountTypes.find(([type]) => selectedAccount && accountType(selectedAccount) === type)?.[1];
  useEffect(() => {
    if (showObservation && canRecord) observationRef.current?.focus();
  }, [showObservation, canRecord, wide]);
  const closeDetails = (restoreFocus = true) => {
    dialogRef.current?.close();
    setSelectedId(null);
    setShowObservation(false);
    if (restoreFocus && selectedId) {
      (detailTrigger.current?.isConnected ? detailTrigger.current : cardRefs.current.get(selectedId) ?? scopeRef.current)?.focus();
    }
    detailTrigger.current = null;
  };
  const displayUsd = showUsd && !balancesHidden;
  const displayAmount = (currency: string, value: string | null, fallback?: string) =>
    balancesHidden && value != null ? 'Balance hidden' : financeMoney(currency, value, fallback);
  const rates = useUsdRates([
    ...visibleAccounts.filter(account => account.currency !== 'USD').map(account => account.balance_as_of),
    ...(detail.data && detail.data.account.currency !== 'USD' ? detail.data.balance_history.map(balance => balance.balance_as_of) : []),
  ], displayUsd, reportingDate);
  const refresh = () => { void refreshFinance(client, 'accounts'); };
  const save = useMutation({
    mutationFn: () => {
      const retirement = form.account_type === 'retirement';
      const metadata = {
        name: form.name, account_type: form.account_type === 'retirement' ? 'investment' : form.account_type,
        ...((retirement || editing?.is_retirement) && { is_retirement: retirement }),
        institution_name: (form.institution === 'other' ? form.custom_institution.trim() : form.institution) || null,
        account_suffix: form.account_suffix || null, is_stale: form.is_stale,
        ...(form.account_type === 'loan' && { payment_due_date: form.payment_due_date || null }),
        ...(supportsContributions(form.account_type) && { recurring_contribution: form.contribution_enabled ? {
          amount: form.contribution_amount, frequency: form.contribution_frequency, due_date: form.contribution_due_date,
        } : null }),
        ...(form.account_type === 'credit_card' && { credit_card_details: {
          credit_limit: form.credit_limit || null,
          apr: form.apr || null,
          statement_balance: form.statement_balance || null,
          minimum_payment: form.minimum_payment || null,
          payment_due_date: form.payment_due_date || null,
          autopay_enabled: form.autopay === '' ? null : form.autopay === 'on',
        } }),
      };
      return editing ? api.put<Pick<Account, 'id'>>(`/financial-accounts/${editing.id}`, metadata) :
        api.post<Pick<Account, 'id'>>('/financial-accounts', { ...metadata, currency: form.currency, balance: form.balance, balance_as_of: form.balance_as_of });
    },
    onSuccess: ({ data }) => {
      focusAfterForm.current = data.id;
      refresh();
      setShowForm(false);
      setEditing(null);
      setNotice('Account saved.');
    },
  });
  const status = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) => api.patch(`/financial-accounts/${id}`, { is_archived: archived }),
    onSuccess: (_, variables) => { refresh(); setNotice(variables.archived ? 'Account archived. Balance history is preserved.' : 'Account restored.'); },
  });
  const record = useMutation({
    mutationFn: ({ id, balance, balance_as_of }: { id: string; balance: string; balance_as_of: string }) =>
      api.post(`/financial-accounts/${id}/balances`, { balance, balance_as_of }),
    onSuccess: () => { refresh(); setObservation({ balance: '', balance_as_of: today() }); setNotice('Balance observation recorded. Earlier observations are preserved.'); },
  });
  useEffect(() => {
    const accountId = focusAfterForm.current;
    if (showForm || save.isPending || accountId === undefined) return;
    const card = accountId === null ? undefined : cardRefs.current.get(accountId);
    if (!card && accountId !== null && accounts.isFetching) return;
    focusAfterForm.current = undefined;
    (card ?? addAccountRef.current)?.focus();
  }, [showForm, save.isPending, accounts.data, accounts.isFetching]);
  const openForm = (account: Account | null) => {
    focusAfterForm.current = undefined;
    save.reset();
    setNotice('');
    setEditing(account);
    setForm(account ? {
      ...newForm(), name: account.name, account_type: account.is_retirement ? 'retirement' : account.account_type, currency: account.currency,
      institution: account.institution_name ? (knownInstitutions.includes(account.institution_name) ? account.institution_name : 'other') : '',
      custom_institution: account.institution_name ?? '', account_suffix: account.account_suffix ?? '', is_stale: account.is_stale,
      credit_limit: account.credit_limit ?? '', apr: account.apr ?? '', statement_balance: account.statement_balance ?? '',
      minimum_payment: account.minimum_payment ?? '', payment_due_date: account.payment_due_date ?? '',
      autopay: account.autopay_enabled == null ? '' : account.autopay_enabled ? 'on' : 'off',
      contribution_enabled: account.contribution_due_date != null,
      contribution_amount: account.contribution_amount ?? '',
      contribution_frequency: account.contribution_frequency ?? 'monthly',
      contribution_due_date: account.contribution_due_date ?? '',
    } : newForm());
    setShowForm(true);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(); };
  const openDetails = (account: Account, trigger: HTMLButtonElement, observe = false) => {
    if (selectedId === account.id && !observe) return;
    detailTrigger.current = trigger;
    record.reset();
    status.reset();
    setNotice('');
    setObservation({ balance: '', balance_as_of: today() });
    setShowObservation(observe);
    setSelectedId(account.id);
    if (observe && showObservation && selectedId === account.id) observationRef.current?.focus();
  };
  const editingBlocked = record.isPending || status.isPending || save.isPending || showForm;
  const clearFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setCurrencyFilter('all');
  };
  const renderAccount = (account: Account, typeLabel?: string) => (
        <div key={account.id} className={`account-card-shell${isOverTarget(account) ? ' account-card-over-target' : ''}`}
          data-selected={selectedId === account.id || undefined}>
          <button type="button" className="account-card"
            ref={node => {
              if (node) cardRefs.current.set(account.id, node);
              else cardRefs.current.delete(account.id);
            }}
            aria-haspopup={wide ? undefined : 'dialog'} aria-expanded={wide ? selectedId === account.id : undefined}
            disabled={editingBlocked}
            onClick={event => openDetails(account, event.currentTarget)}>
            <span className="account-row-name">
              <strong>{account.name}{account.is_archived ? ' (Archived)' : ''}</strong>
              <small>{typeLabel && `${typeLabel} · `}{account.currency}{account.account_suffix && ` · ending ${account.account_suffix}`}</small>
              <small className={needsReview(account) ? 'account-review-label' : undefined}>
                <span className="account-source-chip" data-source={isAuto(account) ? 'auto' : sourceOf(account)}>
                  {isAuto(account) ? 'Auto' : sourceOf(account) === 'unlinked' ? 'Not linked' : 'Manual'}</span>
                {isAuto(account) && !account.is_stale
                  ? shownDate(account) && <> Updated <time dateTime={shownDate(account)!}>{shownDate(account)}</time></>
                  : <> {balanceStatus(account)}{account.balance_as_of && <> as of <time dateTime={account.balance_as_of}>{account.balance_as_of}</time></>}</>}
              </small>
              {!balancesHidden && account.account_type === 'credit_card' &&
                <small className="account-utilization-label">{isOverTarget(account) ? 'Above 25% utilization' : `Utilization: ${utilization(account)}`}</small>}
            </span>
            <span className="account-row-amount">
              <strong>{displayAmount(account.currency, shownBalance(account) ?? null, '—')}</strong>
              {account.balance != null && balanceLabel(account) === 'Amount owed' && <small>Amount owed</small>}
              <small className="account-history-link">Balance history</small>
            </span>
          </button>
          <CardActions name={account.name} onOpen={() => setMenuPanel(null)} triggerRef={node => {
            if (node) actionRefs.current.set(account.id, node);
            else actionRefs.current.delete(account.id);
          }}>{close => menuPanel?.id === account.id ? <>
            {menuPanel.kind === 'link' ? <LinkAccountForm account={account} close={() => { setMenuPanel(null); close(); }} />
              : <DeleteAccountForm account={account} onDeleted={() => {
                setMenuPanel(null); close();
                if (selectedId === account.id) closeDetails(false);
                setNotice(`${account.name} deleted.`);
              }} />}
            <button type="button" className="btn-secondary" onClick={() => setMenuPanel(null)}>Back</button>
          </> : <>
            {canLink(account) && ['unlinked', 'manual'].includes(sourceOf(account)) && <button type="button" className="btn-secondary"
              disabled={editingBlocked} onClick={() => setMenuPanel({ id: account.id, kind: 'link' })}>Link…</button>}
            {!account.is_archived && sourceOf(account) !== 'holdings' && <button type="button" className="btn-secondary"
              disabled={editingBlocked} onClick={() => {
                close();
                const trigger = actionRefs.current.get(account.id);
                if (trigger) openDetails(account, trigger, true);
              }}>{isAuto(account) ? 'Correct balance' : choseManual(account) ? 'Update balance' : 'Record balance'}</button>}
            {!account.is_archived && <button type="button" className="btn-secondary"
              disabled={editingBlocked || balancesHidden}
              onClick={() => { close(); closeDetails(false); openForm(account); }}>Edit account</button>}
            <button type="button" className="btn-secondary" disabled={editingBlocked}
              onClick={() => {
                close();
                setConfirmStatus(account);
              }}>
              {account.is_archived ? 'Restore account' : 'Archive account'}
            </button>
            <button type="button" className="btn-secondary" disabled={editingBlocked}
              onClick={() => setMenuPanel({ id: account.id, kind: 'delete' })}>Delete account</button>
          </>}</CardActions>
        </div>
  );
  const renderGroup = ({ group, heading, entries }: typeof groupedAccounts[number]) => (
    <section key={group} className="account-group" aria-label={group === 'cash' ? 'Cash on hand' : heading}>
      {group !== 'cash' && <h3>{heading}</h3>}
      <div className="account-list">{entries.map(account => renderAccount(account))}</div>
    </section>
  );
  const AccountDetail = wide ? 'section' : 'dialog';

  return (
    <section className="financial-accounts" aria-label="Manual financial accounts">
      <div className="account-actions account-page-heading">
        <div><h2>Accounts</h2><p>Review manual balances, spot accounts that need a refresh, and keep a dated history.</p></div>
        <div className="account-heading-tools">
          {!isFirstAccount && <button type="button" className="btn-secondary" disabled={showForm}
            onClick={() => setBalancesHidden(value => !value)}>{balancesHidden ? 'Show balances' : 'Hide balances'}</button>}
          {!isFirstAccount && <button ref={addAccountRef} type="button" className="btn-primary" disabled={editingBlocked} onClick={() => openForm(null)}>Add account</button>}
        </div>
      </div>
      <p>Auto and manual balances
        <ShortHelp term="account balances">Auto: savings follow the Savings tab, loans and cards follow the Debt tab, and investments use linked holdings. Correct balance sets a new starting point. Manual: checking, cash and other accounts, plus any account you chose to update yourself. Not linked: use Link… in the account menu. Live net worth uses the latest dated balance.</ShortHelp>
      </p>
      {balancesHidden && <p>Balances are hidden on this page. Show balances to edit existing account details.</p>}
      {showForm && (
        <form className="financial-form" onSubmit={submit}>
          <fieldset disabled={save.isPending} className="account-fieldset">
          <h3>{editing ? 'Edit account' : 'New account'}</h3>
          <div className="account-fields">
            <div className="form-group"><label htmlFor="account-name">Account name</label><input ref={accountNameRef} id="account-name" required maxLength={100} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></div>
            <div className="form-group"><label htmlFor="account-type">Account type</label><select id="account-type" value={form.account_type} onChange={event => setForm({ ...form, account_type: event.target.value as AccountGroup })}>{accountTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><p>Create a separate entry for each account, even at the same institution.</p></div>
            <div className="form-group"><label htmlFor="account-currency">Currency</label><select id="account-currency" disabled={editing !== null} value={form.currency} onChange={event => setForm({ ...form, currency: event.target.value })}>{currencies.map(currency => <option key={currency} value={currency}>{currency === 'GHS' ? 'GHS - Ghanaian cedi' : currency}</option>)}</select>{editing && <p>Currency cannot change once balance history exists.</p>}</div>
            <div className="form-group"><label htmlFor="account-institution">Institution (optional)</label><select id="account-institution" value={form.institution} onChange={event => setForm({ ...form, institution: event.target.value })}><option value="">None / cash account</option>{institutions.map(group => <optgroup key={group.group} label={group.group}>{group.names.map(name => <option key={name}>{name}</option>)}</optgroup>)}<option value="other">Other / enter manually</option></select><p>Curated US and Ghanaian institutions, financial apps, and mobile-money providers; not a complete directory.</p>{institutionHints[form.institution] && <p>{institutionHints[form.institution]}</p>}</div>
            {form.institution === 'other' && <div className="form-group"><label htmlFor="account-custom-institution">Other institution name</label><input id="account-custom-institution" required maxLength={100} value={form.custom_institution} onChange={event => setForm({ ...form, custom_institution: event.target.value })} /></div>}
            <div className="form-group"><label htmlFor="account-suffix">Last four digits (optional)</label><input id="account-suffix" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={form.account_suffix} onChange={event => setForm({ ...form, account_suffix: event.target.value })} /><p>Never enter a full account/card number or CVV.</p></div>
            {!editing && <>
              <div className="form-group"><label htmlFor="account-balance">Initial balance / amount owed</label><input id="account-balance" type="number" required step="0.01" value={form.balance} onChange={event => setForm({ ...form, balance: event.target.value })} /></div>
              <div className="form-group"><label htmlFor="account-balance-date">Balance as of</label><input id="account-balance-date" type="date" required value={form.balance_as_of} onChange={event => setForm({ ...form, balance_as_of: event.target.value })} /></div>
            </>}
          </div>
          <p>For credit cards and loans, enter the amount owed. A negative value indicates a credit or overpayment.</p>
          {form.account_type === 'credit_card' ? <>
            <h4>Credit card details (optional)</h4>
            <p>Enter details from your issuer. Autopay status is for tracking only; LifeOS does not schedule or make payments.</p>
            <div className="account-fields">
              {cardAmountFields.map(({ field, label, ...limits }) => <div className="form-group" key={field}>
                <label htmlFor={`card-${field}`}>{label} ({field === 'apr' ? '%' : form.currency})</label>
                <input id={`card-${field}`} type="number" step="0.01" {...limits} value={form[field]}
                  onChange={event => setForm({ ...form, [field]: event.target.value })} />
              </div>)}
              <div className="form-group">
                <label htmlFor="card-due-date">Payment due date</label>
                <input id="card-due-date" type="date" value={form.payment_due_date} aria-describedby="card-due-date-help"
                  onChange={event => setForm({ ...form, payment_due_date: event.target.value })} />
                <p id="card-due-date-help">Enter the next unpaid due date. Marking it paid schedules next month&apos;s reminder.</p>
              </div>
              <div className="form-group">
                <label htmlFor="card-autopay">Autopay status</label>
                <select id="card-autopay" value={form.autopay} onChange={event => setForm({ ...form, autopay: event.target.value })}>
                  <option value="">Not recorded</option><option value="on">On</option><option value="off">Off</option>
                </select>
              </div>
            </div>
          </> : editing?.card_details_updated_at && <p>Changing the account type will remove the credit card details, but keep the balance history.</p>}
          {form.account_type === 'loan' && <div className="form-group">
            <label htmlFor="loan-due-date">Payment due date (optional)</label>
            <input id="loan-due-date" type="date" value={form.payment_due_date} aria-describedby="loan-due-date-help"
              onChange={event => setForm({ ...form, payment_due_date: event.target.value })} />
            <p id="loan-due-date-help">Enter the next unpaid due date. Marking it paid schedules next month&apos;s reminder.</p>
          </div>}
          {supportsContributions(form.account_type) && <div className="form-group">
            <label><input type="checkbox" checked={form.contribution_enabled}
              onChange={event => setForm({ ...form, contribution_enabled: event.target.checked })} /> Set up a recurring contribution reminder</label>
            {form.contribution_enabled && <>
              <p>Reminders only. LifeOS does not move money or record a transfer.</p>
              <div className="account-fields">
                <div className="form-group"><label htmlFor="contribution-amount">Contribution amount ({form.currency})</label>
                  <input id="contribution-amount" type="number" min="0.01" step="0.01" required value={form.contribution_amount}
                    onChange={event => setForm({ ...form, contribution_amount: event.target.value })} /></div>
                <div className="form-group"><label htmlFor="contribution-frequency">Contribution frequency</label>
                  <select id="contribution-frequency" value={form.contribution_frequency} onChange={event => setForm({ ...form, contribution_frequency: event.target.value })}>
                    {Object.entries(contributionFrequencyLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select></div>
                <div className="form-group"><label htmlFor="contribution-due-date">Next contribution date</label>
                  <input id="contribution-due-date" type="date" required value={form.contribution_due_date}
                    onChange={event => setForm({ ...form, contribution_due_date: event.target.value })} /></div>
              </div>
            </>}
          </div>}
          <label><input type="checkbox" checked={form.is_stale} onChange={event => setForm({ ...form, is_stale: event.target.checked })} /> Mark balance outdated</label>
          <div role="alert">{save.error && <ErrorMessage message={message(save.error)} />}</div>
          <div className="account-actions"><button className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Save account'}</button><button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => {
            focusAfterForm.current = editing?.id ?? null;
            setShowForm(false);
          }}>Cancel</button></div>
          </fieldset>
        </form>
      )}
      {(!selectedId || wide) && notice && <p role="status">{notice}</p>}
      {status.error && <ErrorMessage message={message(status.error)} />}
      {accounts.isSuccess && !isFirstAccount && <section className="account-review" aria-labelledby="accounts-review-title">
        <div><h3 id="accounts-review-title">Needs a balance update</h3>
          <p>{reviewCount ? `${reviewCount} active ${reviewCount === 1 ? 'account needs' : 'accounts need'} review: missing, manually outdated, older than 30 days, or future-dated.`
            : 'No active balances need review.'}</p></div>
        <button type="button" className="btn-secondary" disabled={!reviewCount || editingBlocked} onClick={() => {
          closeDetails(false);
          clearFilters();
          setScope('review');
          scopeRef.current?.focus();
        }}>Show accounts to review</button>
      </section>}
      <div className="account-workspace" data-with-details={Boolean(selectedId) || undefined}>
        <div className="account-directory">
          {!isFirstAccount && <h3 ref={libraryRef} tabIndex={-1} className="account-library-title">Account library</h3>}
          {!isFirstAccount && <div className="account-filters" role="group" aria-label="Account filters">
            <label>Search accounts<input type="search" value={search} disabled={editingBlocked}
              placeholder="Name, type, or last four" onChange={event => { closeDetails(false); setSearch(event.target.value); }} /></label>
            <label>Account type
              <select disabled={editingBlocked} value={typeFilter} onChange={event => { closeDetails(false); setTypeFilter(event.target.value); }}>
                <option value="all">All account types</option>
                {accountTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>Account currency
              <select disabled={editingBlocked} value={currencyFilter} onChange={event => { closeDetails(false); setCurrencyFilter(event.target.value); }}>
                <option value="all">All currencies</option>
                {[...new Set(availableAccounts.map(account => account.currency))].sort().map(currency => <option key={currency}>{currency}</option>)}
              </select>
            </label>
            <label htmlFor="account-scope">Show
            <select ref={scopeRef} id="account-scope" disabled={editingBlocked} value={scope}
              onChange={event => { closeDetails(false); setScope(event.target.value as typeof scope); }}>
              <option value="active">Active accounts</option><option value="review">Needs review</option><option value="archived">Archived accounts</option>
            </select></label>
            <div className="account-layout" role="group" aria-label="Account layout">
              {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
                aria-pressed={grid === (mode === 'grid')} disabled={editingBlocked} onClick={() => {
                  if (grid === (mode === 'grid')) return;
                  closeDetails(false);
                  writeLocalWorkspace(layoutKey, mode);
                  setGrid(mode === 'grid');
                }}>{mode === 'grid' ? 'Grid' : 'List'}</button>)}
            </div>
          </div>}
          {accounts.isSuccess && !isFirstAccount && <p className="account-result-count" role="status">
            {visibleAccounts.length} {visibleAccounts.length === 1 ? 'account' : 'accounts'} shown.
          </p>}
          {accounts.isLoading ? <LoadingSpinner message="Loading accounts..." /> :
            accounts.error ? <ErrorMessage message={message(accounts.error)} onRetry={() => { void accounts.refetch(); }} /> :
              groupedAccounts.length ? grid ? <div className="account-grid" role="group" aria-label="Accounts grid">
                {groupedAccounts.flatMap(({ label, entries }) => entries.map(account => renderAccount(account, label)))}
              </div> : <div className="account-directory-list">
                {groupedAccounts.some(({ group }) => cashTypes.includes(group)) && <div className="account-cash-group">
                  <h3>Cash accounts</h3>
                  {groupedAccounts.filter(({ group }) => cashTypes.includes(group)).map(renderGroup)}
                </div>}
                {groupedAccounts.filter(({ group }) => !cashTypes.includes(group)).map(renderGroup)}
              </div> : !showForm && (isFirstAccount
            ? <EmptyState title="No accounts yet" message="LifeOS tracks account balances manually. Importing a statement adds transactions without changing the balance."
                actionLabel="Add your first account" actionRef={addAccountRef} onAction={() => openForm(null)} />
            : typeFilter !== 'all' || currencyFilter !== 'all' || term
              ? <EmptyState title="No matching accounts" message="Try changing the search or filters."
                actionLabel="Clear filters" onAction={clearFilters} />
              : scope === 'review' ? <EmptyState title="No accounts need review" message="Choose Active accounts to see all current balances." />
              : scope === 'archived' ? <EmptyState title="No archived accounts" message="Archived accounts will appear here with their balance history." />
              : <EmptyState title="No active accounts" message="Choose Archived accounts to review or restore an account." />)}
          {!isFirstAccount && <p className="account-result-count">Balances stay in each account&apos;s original currency. No mixed-currency total is shown here.</p>}
        </div>
      {selectedId && (
        <AccountDetail ref={wide ? undefined : dialogRef} className="account-detail" aria-labelledby="account-detail-title"
          onCancel={event => {
            event.preventDefault();
            if (!record.isPending && !status.isPending) closeDetails();
          }} onKeyDown={event => {
            if (!wide || event.key !== 'Escape' || event.defaultPrevented) return;
            event.preventDefault();
            if (!record.isPending && !status.isPending) closeDetails();
          }}>
          <div className="account-detail-heading">
            <div>
              <h3 id="account-detail-title">{selectedAccount?.name ?? 'Account details'}</h3>
              {selectedAccount && <span className="account-detail-badge">{selectedAccount.currency} · {selectedHeading}</span>}
            </div>
            <div className="account-detail-actions">
              <button type="button" className="btn-secondary" disabled={record.isPending || status.isPending}
                onClick={() => closeDetails()}>Close details</button>
              {selectedAccount && !selectedAccount.is_archived && sourceOf(selectedAccount) !== 'holdings' && <button type="button" className="btn-secondary"
                aria-expanded={showObservation} disabled={record.isPending}
                onClick={() => setShowObservation(value => !value)}>{isAuto(selectedAccount) ? 'Correct balance' : 'Record balance'}</button>}
            </div>
          </div>
          {detail.isLoading ? <LoadingSpinner message="Loading account history..." /> :
            detail.error ? <ErrorMessage message={message(detail.error)} onRetry={() => { void detail.refetch(); }} /> :
              detail.data && selectedAccount && <>
                <section className="account-detail-group" aria-labelledby="account-overview-title">
                  <h4 id="account-overview-title">Overview</h4>
                  <p>{selectedAccount.institution_name ?? 'No institution'}{selectedAccount.account_suffix ? ` - ending ${selectedAccount.account_suffix}` : ''}
                    {selectedAccount.is_archived && ' (Archived)'}</p>
                  <dl className="account-key-balances">
                    <div><dt>{balanceLabel(selectedAccount)}</dt><dd>{displayAmount(selectedAccount.currency, shownBalance(selectedAccount), 'Not recorded')}</dd></div>
                    {!balancesHidden && selectedAccount.account_type === 'credit_card' && selectedAccount.credit_limit != null &&
                      <div><dt>Credit limit</dt><dd>{financeMoney(selectedAccount.currency, selectedAccount.credit_limit)}</dd></div>}
                  </dl>
                  <p>{balanceStatus(selectedAccount)}{selectedAccount.balance_as_of && <> as of <time dateTime={selectedAccount.balance_as_of}>{selectedAccount.balance_as_of}</time></>}</p>
                  {selectedAccount.balance_recorded_at && <p>Recorded {new Date(selectedAccount.balance_recorded_at).toLocaleString()}</p>}
                  {displayUsd && selectedAccount.currency !== 'USD' &&
                    <p>{datedUsdEstimate(rates, selectedAccount.balance, selectedAccount.currency, selectedAccount.balance_as_of)}</p>}
                </section>
                {!balancesHidden && selectedAccount.account_type === 'credit_card' &&
                  <section className="account-detail-group" aria-labelledby="account-credit-title">
                    <h4 id="account-credit-title">Credit and statement</h4>
                    <p>Credit utilization: {utilization(selectedAccount)}</p>
                    {selectedAccount.credit_utilization != null && <div className="account-utilization-meter" data-over-target={isOverTarget(selectedAccount)}>
                      <progress max={100} value={Math.max(0, Math.min(100, Number(selectedAccount.credit_utilization)))}
                        aria-label="Credit utilization" aria-valuetext={`${utilization(selectedAccount)} used, 25% target`} />
                      <small>{utilization(selectedAccount)} used · 25% target</small>
                    </div>}
                    {isOverTarget(selectedAccount) && <p className="account-utilization-warning">
                      <strong>Above 25% utilization.</strong> Consider temporarily locking this card with your issuer or pausing new purchases. LifeOS does not lock the card.
                    </p>}
                    {cardAmountFields.filter(({ field }) => field === 'apr' || field === 'statement_balance').map(({ field, label }) =>
                      selectedAccount[field] != null && <p key={field}>{label}: {field === 'apr' ? `${selectedAccount[field]}%` : `${selectedAccount.currency} ${selectedAccount[field]}`}</p>)}
                    {selectedAccount.card_details_updated_at && <p>Card details updated <time dateTime={selectedAccount.card_details_updated_at}>
                      {new Date(selectedAccount.card_details_updated_at).toISOString().slice(0, 10)}</time> (UTC)</p>}
                  </section>}
                {selectedAccount.contribution_due_date && selectedAccount.contribution_frequency && <section className="account-detail-group" aria-labelledby="account-contribution-title">
                  <h4 id="account-contribution-title">Recurring contribution</h4>
                  <p>{!balancesHidden && `${selectedAccount.currency} ${selectedAccount.contribution_amount} · `}{contributionFrequencyLabels[selectedAccount.contribution_frequency]}</p>
                  <p>Next contribution: <time dateTime={selectedAccount.contribution_due_date}>{selectedAccount.contribution_due_date}</time></p>
                </section>}
                {(selectedAccount.account_type === 'credit_card' || selectedAccount.account_type === 'loan') &&
                  <section className="account-detail-group" aria-labelledby="account-payments-title">
                    <h4 id="account-payments-title">Payments</h4>
                    {!balancesHidden && selectedAccount.account_type === 'credit_card' && <p>Minimum payment: {selectedAccount.minimum_payment == null ? 'Not recorded' : `${selectedAccount.currency} ${selectedAccount.minimum_payment}`}</p>}
                    <p>Payment due: {selectedAccount.payment_due_date
                      ? <time dateTime={selectedAccount.payment_due_date}>{selectedAccount.payment_due_date}</time> : 'Not recorded'}</p>
                    {selectedAccount.payment_repeat_day != null && <p>Repeats monthly on day {selectedAccount.payment_repeat_day}, or the last day of shorter months.</p>}
                    {selectedAccount.payment_reminder_paid_for && <p>Marked as paid for this due date.</p>}
                    {selectedAccount.account_type === 'credit_card' && <p>Autopay (issuer): {selectedAccount.autopay_enabled == null ? 'Not recorded' : selectedAccount.autopay_enabled ? 'On' : 'Off'}</p>}
                  </section>}
                <section className="account-detail-group" aria-labelledby="account-history-title">
                <h4 id="account-history-title">Balance history</h4>
                <p>The latest balance-as-of date is authoritative. A newer entry for the same date takes precedence; backdated entries do not replace a later balance.</p>
                {selectedAccount.is_stale && <p>This account was manually marked outdated. Clear that flag in Edit account when it no longer applies.</p>}
                {showObservation && !detail.data.account.is_archived && <form className="financial-form" onSubmit={event => { event.preventDefault(); record.mutate({ id: detail.data.account.id, ...observation }); }}>
                  <fieldset disabled={record.isPending} className="account-fieldset">
                  <h4>Record balance observation</h4>
                  <div className="form-group"><label htmlFor="observation-balance">New balance / amount owed ({detail.data.account.currency})</label><input ref={observationRef} id="observation-balance" type="number" required step="0.01" value={observation.balance} onChange={event => setObservation({ ...observation, balance: event.target.value })} /></div>
                  <div className="form-group"><label htmlFor="observation-date">Observation date</label><input id="observation-date" type="date" required value={observation.balance_as_of} onChange={event => setObservation({ ...observation, balance_as_of: event.target.value })} /></div>
                  {record.error && <ErrorMessage message={message(record.error)} />}
                  <button className="btn-primary" disabled={record.isPending}>{record.isPending ? 'Recording...' : 'Save balance observation'}</button>
                  </fieldset>
                </form>}
                {detail.data.balance_history.length ? <table className="account-balance-history" aria-label="Balance observations">
                  <thead><tr><th scope="col">Date</th><th scope="col">{balanceLabel(selectedAccount)}</th></tr></thead>
                  <tbody>{detail.data.balance_history.map(balance => <tr key={balance.id}>
                    <th scope="row"><time dateTime={balance.balance_as_of}>{balance.balance_as_of}</time>
                      <small>{balance.source && balance.source !== 'manual' ? 'Auto' : `Recorded ${new Date(balance.recorded_at).toLocaleString()}`}</small></th>
                    <td><strong>{displayAmount(selectedAccount.currency, balance.balance)}</strong>
                      {displayUsd && selectedAccount.currency !== 'USD' && <small>{datedUsdEstimate(rates, balance.balance, selectedAccount.currency, balance.balance_as_of)}</small>}</td>
                  </tr>)}</tbody>
                </table> : <p>No balance observations recorded.</p>}
                </section>
                {!wide && notice && <p role="status">{notice}</p>}
              </>}
        </AccountDetail>
      )}
      </div>
      {confirmStatus && <ConfirmationDialog title={`${confirmStatus.is_archived ? 'Restore' : 'Archive'} ${confirmStatus.name}?`}
        consequence={confirmStatus.is_archived ? 'The account returns to the active list with its balance history.'
          : 'The account will leave the active list. Its balance history will be preserved.'}
        confirmLabel={confirmStatus.is_archived ? 'Restore account' : 'Archive account'}
        onCancel={() => {
          actionRefs.current.get(confirmStatus.id)?.focus();
          setConfirmStatus(null);
        }} onConfirm={() => {
          if (selectedId === confirmStatus.id) closeDetails(false);
          setNotice('');
          status.mutate({ id: confirmStatus.id, archived: !confirmStatus.is_archived });
          setConfirmStatus(null);
          libraryRef.current?.focus();
        }} />}
      {displayUsd && rates.isError && <ErrorMessage message={message(rates.error)} onRetry={() => { void rates.refetch(); }} />}
      {displayUsd && rates.data && (rates.data.providerConfigured
        ? <button type="button" className="btn-secondary" disabled={rates.isFetching} onClick={() => { void rates.refetch(); }}>Refresh balance rates</button>
        : <p role="status">Exchange-rate provider is not configured. Only previously cached rates are available.</p>)}
    </section>
  );
}
