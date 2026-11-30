import { contributionFrequencyLabels, type ContributionFrequency } from '../hooks/usePaymentReminders';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
import EmptyState from './EmptyState';
import { financialCurrencies as currencies, financeErrorMessage as message, refreshFinance } from '../utils/finance';
import { datedUsdEstimate, useUsdRates } from '../utils/usdEstimates';
import { getReportingDate } from '../utils/reportingPeriod';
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
  payment_repeats_monthly: boolean;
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
  payment_repeats_monthly: false,
  contribution_enabled: false, contribution_amount: '', contribution_frequency: 'monthly', contribution_due_date: '',
});
const supportsContributions = (type: AccountGroup) => type === 'savings' || type === 'investment' || type === 'retirement';
function balanceStatus(account: Account) {
  if (!account.balance_as_of) return 'No recorded balance';
  if (account.is_stale) return 'Manually marked outdated';
  const age = Math.floor((Date.now() - Date.parse(`${account.balance_as_of}T00:00:00Z`)) / 86400000);
  if (age < 0) return 'Future-dated observation';
  return age > 30 ? 'Balance older than 30 days' : 'Dated manual balance';
}
const balanceLabel = (account: Account) =>
  account.account_type === 'credit_card' || account.account_type === 'loan' ? 'Amount owed' : 'Balance';
const utilization = (account: Account) => account.credit_utilization == null
  ? 'Not available' : `${account.credit_utilization.replace(/\.00$/, '')}%`;
const isOverTarget = (account: Account) =>
  account.account_type === 'credit_card' && !account.is_archived && account.credit_utilization_over_target;

export default function FinancialAccounts({ showUsd = false, reportingDate = getReportingDate() }: {
  showUsd?: boolean; reportingDate?: string;
} = {}) {
  const client = useQueryClient();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const accountNameRef = useRef<HTMLInputElement>(null);
  const addAccountRef = useRef<HTMLButtonElement>(null);
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  const focusAfterForm = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (selectedId && dialog && !dialog.open) dialog.showModal();
  }, [selectedId]);
  useEffect(() => {
    if (showForm) accountNameRef.current?.focus();
  }, [showForm]);
  const [form, setForm] = useState(newForm);
  const [observation, setObservation] = useState({ balance: '', balance_as_of: today() });
  const [notice, setNotice] = useState('');
  const accounts = useQuery<Account[]>({
    queryKey: ['financial-accounts', true],
    queryFn: () => api.get('/financial-accounts?include_archived=true').then(response => response.data),
  });
  const isFirstAccount = accounts.isSuccess && accounts.data.length === 0;
  const visibleAccounts = (accounts.data ?? []).filter(account => includeArchived || !account.is_archived);
  const groupedAccounts = accountTypes.map(([group, , heading]) => ({
    group, heading,
    entries: visibleAccounts.filter(account => (account.is_retirement ? 'retirement' : account.account_type) === group),
  })).filter(({ entries }) => entries.length > 0);
  const detail = useQuery<{ account: Account; balance_history: Balance[] }>({
    queryKey: ['financial-account', selectedId],
    queryFn: () => api.get(`/financial-accounts/${selectedId}`).then(response => response.data),
    enabled: selectedId !== null,
  });
  const selectedAccount = detail.data?.account;
  const rates = useUsdRates([
    ...visibleAccounts.filter(account => account.currency !== 'USD').map(account => account.balance_as_of),
    ...(detail.data && detail.data.account.currency !== 'USD' ? detail.data.balance_history.map(balance => balance.balance_as_of) : []),
  ], showUsd, reportingDate);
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
        ...((form.account_type === 'loan' || form.account_type === 'credit_card') && {
          payment_repeats_monthly: form.payment_repeats_monthly,
        }),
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
      payment_repeats_monthly: account.payment_repeat_day != null,
      autopay: account.autopay_enabled == null ? '' : account.autopay_enabled ? 'on' : 'off',
      contribution_enabled: account.contribution_due_date != null,
      contribution_amount: account.contribution_amount ?? '',
      contribution_frequency: account.contribution_frequency ?? 'monthly',
      contribution_due_date: account.contribution_due_date ?? '',
    } : newForm());
    setShowForm(true);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(); };

  return (
    <section className="financial-accounts" aria-label="Manual financial accounts">
      <div className="account-actions">
        <h2>Accounts</h2>
        {!isFirstAccount && <button ref={addAccountRef} type="button" className="btn-primary" disabled={save.isPending} onClick={() => openForm(null)}>Add Account</button>}
        <label><input type="checkbox" checked={includeArchived} onChange={event => setIncludeArchived(event.target.checked)} /> Include archived accounts</label>
      </div>
      <p>Recorded balances feed Live Net Worth. Transactions don’t change these balances; record a new observation when your bank balance changes.</p>
      {!selectedId && <p role="status">{notice}</p>}
      {showForm && (
        <form className="financial-form" onSubmit={submit}>
          <fieldset disabled={save.isPending} className="account-fieldset">
          <h3>{editing ? 'Edit Account' : 'New Account'}</h3>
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
                <input id="card-due-date" type="date" required={form.payment_repeats_monthly} value={form.payment_due_date} aria-describedby="card-due-date-help"
                  onChange={event => setForm({ ...form, payment_due_date: event.target.value })} />
                <p id="card-due-date-help">A recorded due date automatically creates an in-app reminder.</p>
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
            <input id="loan-due-date" type="date" required={form.payment_repeats_monthly} value={form.payment_due_date} aria-describedby="loan-due-date-help"
              onChange={event => setForm({ ...form, payment_due_date: event.target.value })} />
            <p id="loan-due-date-help">A recorded due date automatically creates an in-app reminder.</p>
          </div>}
          {(form.account_type === 'credit_card' || form.account_type === 'loan') && <div className="form-group">
            <label><input type="checkbox" checked={form.payment_repeats_monthly} aria-describedby="payment-repeat-help"
              onChange={event => setForm({ ...form, payment_repeats_monthly: event.target.checked })} /> Repeat monthly</label>
            <p id="payment-repeat-help">Enter the next unpaid due date. Marking it paid schedules the next reminder.</p>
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
          <div className="account-actions"><button className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Save Account'}</button><button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => {
            focusAfterForm.current = editing?.id ?? null;
            setShowForm(false);
          }}>Cancel</button></div>
          </fieldset>
        </form>
      )}
      {accounts.isLoading ? <LoadingSpinner message="Loading accounts..." /> :
        accounts.error ? <ErrorMessage message={message(accounts.error)} onRetry={() => { void accounts.refetch(); }} /> :
          groupedAccounts.length ? groupedAccounts.map(({ group, heading, entries }) => (
            <section key={group} aria-label={heading}>
              <h3>{heading}</h3>
              <div className="account-list">{entries.map(account => (
                <button type="button" className={`account-card${isOverTarget(account) ? ' account-card-over-target' : ''}`}
                  ref={node => {
                    if (node) cardRefs.current.set(account.id, node);
                    else cardRefs.current.delete(account.id);
                  }}
                  key={account.id} aria-haspopup="dialog" disabled={record.isPending || status.isPending || save.isPending}
                  onClick={() => {
                    record.reset();
                    status.reset();
                    setNotice('');
                    setObservation({ balance: '', balance_as_of: today() });
                    setSelectedId(account.id);
                  }}>
                  <strong>{account.name}{account.is_archived ? ' (Archived)' : ''}</strong>
                  <span>{balanceLabel(account)}: {account.balance === null ? 'Not recorded' : `${account.currency} ${account.balance}`}</span>
                  {account.account_type === 'credit_card' &&
                    <small>{isOverTarget(account) ? 'Above 25% utilization' : `Utilization: ${utilization(account)}`}</small>}
                </button>
              ))}</div>
            </section>
          )) : !showForm && (isFirstAccount
            ? <EmptyState title="No accounts yet" message="LifeOS tracks account balances manually. Importing a statement adds transactions without changing the balance."
                actionLabel="Add your first account" actionRef={addAccountRef} onAction={() => openForm(null)} />
            : <EmptyState title="No active accounts" message="Include archived accounts to review or restore them." />)}
      {selectedId && (
        <dialog ref={dialogRef} className="account-detail" aria-labelledby="account-detail-title"
          onClose={() => setSelectedId(null)} onCancel={event => {
            if (record.isPending || status.isPending) event.preventDefault();
          }} onKeyDown={event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            if (!record.isPending && !status.isPending) event.currentTarget.close();
          }}>
          <div className="account-detail-heading">
            <h3 id="account-detail-title">{selectedAccount?.name ?? 'Account details'}</h3>
            <button type="button" className="btn-secondary" disabled={record.isPending || status.isPending}
              onClick={() => dialogRef.current?.close()}>Close details</button>
          </div>
          {detail.isLoading ? <LoadingSpinner message="Loading account history..." /> :
            detail.error ? <ErrorMessage message={message(detail.error)} onRetry={() => { void detail.refetch(); }} /> :
              detail.data && selectedAccount && <>
                <section className="account-detail-group" aria-labelledby="account-overview-title">
                  <h4 id="account-overview-title">Overview</h4>
                  <p>{selectedAccount.institution_name ?? 'No institution'}{selectedAccount.account_suffix ? ` - ending ${selectedAccount.account_suffix}` : ''}
                    {selectedAccount.is_archived && ' (Archived)'}</p>
                  <p><strong>{balanceLabel(selectedAccount)}: {selectedAccount.balance === null ? 'Not recorded' : `${selectedAccount.currency} ${selectedAccount.balance}`}</strong></p>
                  <p>{balanceStatus(selectedAccount)}{selectedAccount.balance_as_of && <> as of <time dateTime={selectedAccount.balance_as_of}>{selectedAccount.balance_as_of}</time></>}</p>
                  {selectedAccount.balance_recorded_at && <p>Recorded {new Date(selectedAccount.balance_recorded_at).toLocaleString()}</p>}
                  {showUsd && selectedAccount.currency !== 'USD' &&
                    <p>{datedUsdEstimate(rates, selectedAccount.balance, selectedAccount.currency, selectedAccount.balance_as_of)}</p>}
                </section>
                {selectedAccount.account_type === 'credit_card' &&
                  <section className="account-detail-group" aria-labelledby="account-credit-title">
                    <h4 id="account-credit-title">Credit and statement</h4>
                    <p>Credit utilization: {utilization(selectedAccount)}</p>
                    {isOverTarget(selectedAccount) && <p className="account-utilization-warning">
                      <strong>Above 25% utilization.</strong> Consider temporarily locking this card with your issuer or pausing new purchases. LifeOS does not lock the card.
                    </p>}
                    {cardAmountFields.filter(({ field }) => field !== 'minimum_payment').map(({ field, label }) =>
                      selectedAccount[field] != null && <p key={field}>{label}: {field === 'apr' ? `${selectedAccount[field]}%` : `${selectedAccount.currency} ${selectedAccount[field]}`}</p>)}
                    {selectedAccount.card_details_updated_at && <p>Card details updated <time dateTime={selectedAccount.card_details_updated_at}>
                      {new Date(selectedAccount.card_details_updated_at).toISOString().slice(0, 10)}</time> (UTC)</p>}
                  </section>}
                {selectedAccount.contribution_due_date && selectedAccount.contribution_frequency && <section className="account-detail-group" aria-labelledby="account-contribution-title">
                  <h4 id="account-contribution-title">Recurring contribution</h4>
                  <p>{selectedAccount.currency} {selectedAccount.contribution_amount} · {contributionFrequencyLabels[selectedAccount.contribution_frequency]}</p>
                  <p>Next contribution: <time dateTime={selectedAccount.contribution_due_date}>{selectedAccount.contribution_due_date}</time></p>
                </section>}
                {(selectedAccount.account_type === 'credit_card' || selectedAccount.account_type === 'loan') &&
                  <section className="account-detail-group" aria-labelledby="account-payments-title">
                    <h4 id="account-payments-title">Payments</h4>
                    {selectedAccount.account_type === 'credit_card' && <p>Minimum payment: {selectedAccount.minimum_payment == null ? 'Not recorded' : `${selectedAccount.currency} ${selectedAccount.minimum_payment}`}</p>}
                    <p>Payment due: {selectedAccount.payment_due_date
                      ? <time dateTime={selectedAccount.payment_due_date}>{selectedAccount.payment_due_date}</time> : 'Not recorded'}</p>
                    {selectedAccount.payment_repeat_day != null && <p>Repeats monthly on day {selectedAccount.payment_repeat_day}, or the last day of shorter months.</p>}
                    {selectedAccount.payment_reminder_paid_for && <p>Marked as paid for this due date.</p>}
                    {selectedAccount.account_type === 'credit_card' && <p>Autopay (issuer): {selectedAccount.autopay_enabled == null ? 'Not recorded' : selectedAccount.autopay_enabled ? 'On' : 'Off'}</p>}
                  </section>}
                <section className="account-detail-group" aria-labelledby="account-history-title">
                <h4 id="account-history-title">Balance history</h4>
                <p>The latest balance-as-of date is authoritative. A newer entry for the same date takes precedence; backdated entries do not replace a later balance.</p>
                {!detail.data.account.is_archived && <form className="financial-form" onSubmit={event => { event.preventDefault(); record.mutate({ id: detail.data.account.id, ...observation }); }}>
                  <fieldset disabled={record.isPending} className="account-fieldset">
                  <h4>Record balance observation</h4>
                  <div className="form-group"><label htmlFor="observation-balance">New balance / amount owed ({detail.data.account.currency})</label><input id="observation-balance" type="number" required step="0.01" value={observation.balance} onChange={event => setObservation({ ...observation, balance: event.target.value })} /></div>
                  <div className="form-group"><label htmlFor="observation-date">Observation date</label><input id="observation-date" type="date" required value={observation.balance_as_of} onChange={event => setObservation({ ...observation, balance_as_of: event.target.value })} /></div>
                  {record.error && <ErrorMessage message={message(record.error)} />}
                  <button className="btn-primary" disabled={record.isPending}>{record.isPending ? 'Recording...' : 'Record Balance'}</button>
                  </fieldset>
                </form>}
                <ul>{detail.data.balance_history.map(balance => <li key={balance.id}><time dateTime={balance.balance_as_of}>{balance.balance_as_of}</time>: {detail.data.account.currency} {balance.balance} (recorded {new Date(balance.recorded_at).toLocaleString()})
                  {showUsd && detail.data.account.currency !== 'USD' && <p>{datedUsdEstimate(rates, balance.balance, detail.data.account.currency, balance.balance_as_of)}</p>}
                </li>)}</ul>
                </section>
                <section className="account-detail-group" aria-labelledby="account-management-title">
                  <h4 id="account-management-title">Manage account</h4>
                  {notice && <p role="status">{notice}</p>}
                  {status.error && <ErrorMessage message={message(status.error)} />}
                  <div className="account-actions">
                    <button type="button" className="btn-secondary"
                      disabled={selectedAccount.is_archived || status.isPending || record.isPending} onClick={() => {
                        dialogRef.current?.close();
                        openForm(selectedAccount);
                      }}>Edit account</button>
                    <button type="button" className="btn-secondary" disabled={status.isPending || record.isPending}
                      onClick={() => status.mutate({ id: selectedAccount.id, archived: !selectedAccount.is_archived })}>
                      {selectedAccount.is_archived ? 'Restore account' : 'Archive account'}
                    </button>
                  </div>
                </section>
              </>}
        </dialog>
      )}
      {showUsd && rates.isError && <ErrorMessage message={message(rates.error)} onRetry={() => { void rates.refetch(); }} />}
      {showUsd && rates.data && (rates.data.providerConfigured
        ? <button type="button" className="btn-secondary" disabled={rates.isFetching} onClick={() => { void rates.refetch(); }}>Refresh balance rates</button>
        : <p role="status">Exchange-rate provider is not configured. Only previously cached rates are available.</p>)}
    </section>
  );
}
