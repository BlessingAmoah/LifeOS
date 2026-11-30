import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { paymentRemindersKey } from '../hooks/usePaymentReminders';
import { financeErrorMessage, financeMoney, financialCurrencies } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import GmailReceiptConnections from './GmailReceiptConnections';

type Fields = { merchant: string | null; amount: string | null; currency: string | null; receipt_date: string | null };
type GmailKind = 'purchase' | 'credit' | 'transfer' | 'scheduled_transfer' | 'scheduled_payment' | 'bill' | 'payment';
type Draft = Fields & { id: string; transaction_id: string | null; gmail_source: boolean; gmail_kind?: GmailKind | null };
type ReminderMatch =
  | { status: 'unconfirmed'; accounts?: { id: string; name: string; institution: string | null }[] }
  | { status: 'no_reminder'; account: string; accountId: string }
  | { status: 'match'; account: string; reminderDate: string;
      amountDifference?: { scheduledAmount: string; savedMinimum: string; currency: string } }
  | { status: 'different_date'; account: string; reminderDate: string };
const noticeLabels: Record<GmailKind, string> = {
  purchase: 'Receipt', credit: 'Credit or refund', transfer: 'Transfer',
  scheduled_transfer: 'Scheduled transfer', scheduled_payment: 'Scheduled payment',
  bill: 'Bill or statement', payment: 'Payment received',
};
type Match = { id: string; description: string | null; category: string };
const priorityGroups = [
  { id: 'high', label: 'High priority', description: 'Name, amount, and date are available.' },
  { id: 'medium', label: 'Medium priority', description: 'Two of the three details are available.' },
  { id: 'low', label: 'Low priority', description: 'One or none of the three details are available.' },
  { id: 'linked', label: 'Linked receipts', description: 'These receipts are already linked to a transaction.' },
] as const;
type DraftGroup = (typeof priorityGroups)[number]['id'];
const pageSize = 10;

function draftGroup(draft: Draft): DraftGroup {
  if (draft.transaction_id) return 'linked';
  const details = [draft.merchant?.trim(), draft.amount, draft.receipt_date].filter(Boolean).length;
  return details === 3 ? 'high' : details === 2 ? 'medium' : 'low';
}

const path = '/finance-receipts';
const useDraftsKey = () => ['finance-receipt-drafts', useAuthStore(state => state.user?.id)] as const;
const draftFields = ({ merchant, amount, currency, receipt_date }: Fields): Fields => ({ merchant, amount, currency, receipt_date });

function DraftReview({ draft, onBack }: { draft: Draft; onBack: () => void }) {
  const client = useQueryClient();
  const key = useDraftsKey();
  const [form, setForm] = useState(() => draftFields(draft));
  const [selected, setSelected] = useState('');
  const [reminderAccount, setReminderAccount] = useState('');
  const [repeatMonthly, setRepeatMonthly] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = form.merchant !== draft.merchant || form.amount !== draft.amount ||
    form.currency !== draft.currency || form.receipt_date !== draft.receipt_date;
  const matchKey = [...key, draft.id, 'matches', draft.amount, draft.currency, draft.receipt_date] as const;
  const canLinkExpense = !draft.gmail_kind || draft.gmail_kind === 'purchase';
  const scheduledPayment = draft.gmail_kind === 'scheduled_payment';
  const matches = useQuery({
    queryKey: matchKey,
    queryFn: ({ signal }) => api.get<Match[]>(`${path}/${draft.id}/matches`, { signal }).then(res => res.data),
    enabled: canLinkExpense && !draft.transaction_id && !dirty && !!(draft.amount && draft.currency && draft.receipt_date),
  });
  const reminder = useQuery({
    queryKey: [...key, draft.id, 'reminder-match', draft.merchant, draft.receipt_date],
    queryFn: ({ signal }) => api.get<ReminderMatch>(`${path}/${draft.id}/reminder-match`, { signal }).then(res => res.data),
    enabled: scheduledPayment && !draft.transaction_id && !dirty && !!draft.receipt_date,
  });
  const createReminder = useMutation({
    mutationFn: ({ accountId, date, repeat }: { accountId: string; date: string; repeat: boolean }) =>
      api.post<{ account: string }>(`${path}/${draft.id}/payment-reminder`,
        { account_id: accountId, payment_due_date: date, repeat_monthly: repeat })
        .then(response => response.data),
    onSuccess: async (_, { accountId }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: paymentRemindersKey }),
        client.invalidateQueries({ queryKey: ['financial-account', accountId] }),
        client.invalidateQueries({ queryKey: ['financial-accounts'] }),
        client.invalidateQueries({ queryKey: [...key, draft.id, 'reminder-match'] }),
      ]);
    },
  });
  const action = useMutation({
    mutationFn: async (operation: 'save' | 'link' | 'discard') => {
      if (operation === 'discard') await api.delete(`${path}/${draft.id}`);
      else if (operation === 'save') return (await api.put<Draft>(`${path}/${draft.id}`, form)).data;
      else await api.post(`${path}/${draft.id}/link`, { transaction_id: selected });
    },
    onSuccess: async (updated, operation) => {
      setSelected('');
      if (updated) {
        setForm(draftFields(updated));
        client.setQueryData<Draft[]>(key, previous => previous?.map(item => item.id === updated.id ? updated : item));
      }
      if (operation === 'discard') onBack();
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const change = (field: keyof Fields, value: string) => {
    setSelected('');
    setReminderAccount('');
    setForm(previous => ({ ...previous, [field]: value || null }));
  };
  const comparison = reminder.data;
  const amountDifference = comparison?.status === 'match' ? comparison.amountDifference : undefined;
  const eligibleAccounts = comparison?.status === 'unconfirmed' ? comparison.accounts ?? [] : [];
  const chosenAccount = comparison?.status === 'no_reminder' ? comparison.accountId
    : eligibleAccounts.find(account => account.id === reminderAccount)?.id;
  const pending = action.isPending || createReminder.isPending;
  return <>
    <button type="button" className="btn-secondary" disabled={pending} onClick={onBack}>Back to receipt drafts</button>
    <h3>{draft.transaction_id ? 'Linked receipt' : draft.gmail_kind ? `Review: ${noticeLabels[draft.gmail_kind]}` : 'Review receipt draft'}</h3>
    {draft.transaction_id ? <p>{draft.merchant || 'Receipt'} · {draft.currency && financeMoney(draft.currency, draft.amount)} · {draft.receipt_date}.
      Removing this draft won’t remove the linked transaction.</p> :
      <form onSubmit={event => { event.preventDefault(); action.mutate('save'); }}>
        <fieldset disabled={pending}>
          <legend>Receipt details</legend>
          <label htmlFor="receipt-merchant">{scheduledPayment ? 'Account or institution name' : 'Merchant or payee'}</label>
          <input id="receipt-merchant" maxLength={200} value={form.merchant ?? ''} onChange={event => change('merchant', event.target.value)} />
          <label htmlFor="receipt-amount">Amount</label>
          <input id="receipt-amount" inputMode="decimal" maxLength={13} value={form.amount ?? ''} onChange={event => change('amount', event.target.value)} />
          <label htmlFor="receipt-currency">Currency</label>
          <select id="receipt-currency" value={form.currency ?? ''} onChange={event => change('currency', event.target.value)}>
            <option value="">Unknown</option>
            {financialCurrencies.map(currency => <option key={currency}>{currency}</option>)}
          </select>
          <label htmlFor="receipt-date">{draft.gmail_kind === 'bill' ? 'Due date' : scheduledPayment || draft.gmail_kind === 'scheduled_transfer' ? 'Scheduled date' : 'Date'}</label>
          <input id="receipt-date" type="date" value={form.receipt_date ?? ''} onChange={event => change('receipt_date', event.target.value)} />
          <button type="submit" className="btn-primary" disabled={!dirty}>Save corrections</button>
        </fieldset>
      </form>}
    {scheduledPayment && !draft.transaction_id && <section aria-label="Saved reminder comparison">
      {createReminder.isSuccess ? <p role="status">{createReminder.variables.repeat ? 'Monthly' : 'One-time'} payment reminder created for {createReminder.data.account}, {createReminder.variables.repeat ? 'starting' : 'due on'} {createReminder.variables.date}.</p>
        : dirty || !draft.receipt_date ? <p>Save the scheduled date before checking or creating a payment reminder.</p>
        : reminder.isPending ? <p role="status">Checking saved reminders...</p>
        : reminder.isError ? <ErrorMessage message={financeErrorMessage(reminder.error)} onRetry={() => void reminder.refetch()} />
        : reminder.data.status === 'match' ? <>
          <p>Possible match: {reminder.data.account} has a reminder on {reminder.data.reminderDate}.</p>
          {amountDifference && <p>The scheduled amount is {financeMoney(amountDifference.currency, amountDifference.scheduledAmount)}.
            The saved card minimum is {financeMoney(amountDifference.currency, amountDifference.savedMinimum)}.
            A scheduled payment can differ from the minimum. Verify both amounts with your card issuer before making changes.</p>}
        </>
        : reminder.data.status === 'different_date' ? <p>Dates differ: {reminder.data.account} has a reminder on {reminder.data.reminderDate}.</p>
        : <>
          {reminder.data.status === 'no_reminder' ? <p>No due date is saved for {reminder.data.account}.</p>
            : eligibleAccounts.length ? <>
              <p>No single card or loan matched. Choose the account this payment is for.</p>
              <label htmlFor="receipt-reminder-account">Saved card or loan</label>
              <select id="receipt-reminder-account" value={chosenAccount ?? ''} disabled={pending}
                onChange={event => { createReminder.reset(); setReminderAccount(event.target.value); }}>
                <option value="">Choose an account</option>
                {eligibleAccounts.map(account => <option key={account.id} value={account.id}>
                  {account.name}{account.institution && account.institution !== account.name ? ` · ${account.institution}` : ''}
                </option>)}
              </select>
            </> : <p>No matching card or loan and no saved account without a due date. Manage accounts in Finance → Accounts.</p>}
          {(reminder.data.status === 'no_reminder' || !!eligibleAccounts.length) && <div>
            <p>Reminder due date: {draft.receipt_date}.</p>
            <label>
              <input type="checkbox" checked={repeatMonthly} disabled={pending}
                onChange={event => setRepeatMonthly(event.target.checked)} /> Repeat monthly
            </label>
            <button type="button" className="btn-primary" disabled={!chosenAccount || pending || confirmDiscard}
              onClick={() => { if (chosenAccount && draft.receipt_date) createReminder.mutate({ accountId: chosenAccount, date: draft.receipt_date, repeat: repeatMonthly }); }}>
              {createReminder.isPending ? 'Creating reminder...' : 'Create payment reminder'}
            </button>
            {createReminder.isError && <ErrorMessage message={financeErrorMessage(createReminder.error)} />}
          </div>}
        </>}
      <p>Creating a reminder does not mark the payment as paid or post a transaction.</p>
    </section>}
    {!draft.transaction_id && canLinkExpense && (
      dirty ? <p>Save your corrections before looking for matching transactions.</p> :
      !matches.isEnabled ? <p>Enter an amount, currency, and date to look for matching transactions.</p> :
      matches.isPending ? <p role="status">Looking for matching transactions...</p> :
      matches.isError ? <ErrorMessage message={financeErrorMessage(matches.error)} onRetry={() => void matches.refetch()} /> :
      matches.data.length ? <div>
        <p>These expenses match the date, currency, and amount. Check the details before linking.</p>
        <label htmlFor="receipt-match">Existing transaction</label>
        <select id="receipt-match" value={selected} onChange={event => setSelected(event.target.value)} disabled={action.isPending}>
          <option value="">Choose a transaction</option>
          {matches.data.map(match => <option key={match.id} value={match.id}>
            {match.description ? `${match.description} · ` : ''}{match.category} · {match.id.slice(0, 8)}
          </option>)}
        </select>
        <button type="button" className="btn-primary" disabled={!selected || action.isPending} onClick={() => action.mutate('link')}>
          Link to existing transaction
        </button>
      </div> : <p>No matching expense found. You can leave this draft in review or discard it.</p>
    )}
    {action.isError && <div role="alert"><ErrorMessage message={financeErrorMessage(action.error)} /></div>}
    {confirmDiscard ? <div className="finance-actions">
      <p>Discard this draft? No transaction will be deleted.</p>
      <button type="button" className="btn-secondary" disabled={action.isPending} onClick={() => action.mutate('discard')}>Confirm discard</button>
      <button type="button" className="btn-secondary" disabled={action.isPending} onClick={() => setConfirmDiscard(false)}>Cancel</button>
    </div> : <button type="button" className="btn-secondary" disabled={pending} onClick={() => setConfirmDiscard(true)}>Discard draft</button>}
  </>;
}

export default function ReceiptDrafts({ onClose, connectionResult, connectionError }: {
  onClose: () => void; connectionResult?: 'connected' | 'error' | 'finish'; connectionError?: string;
}) {
  const client = useQueryClient();
  const key = useDraftsKey();
  const [text, setText] = useState('');
  const [id, setId] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ group: DraftGroup; page: number } | null>(null);
  const drafts = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<Draft[]>(path, { signal }).then(res => res.data),
  });
  const create = useMutation({
    mutationFn: async () => { await api.post(path, { text }); },
    onSuccess: async () => { setText(''); await client.invalidateQueries({ queryKey: key }); },
  });
  const active = drafts.data?.find(draft => draft.id === id);
  const groups: Record<DraftGroup, Draft[]> = { high: [], medium: [], low: [], linked: [] };
  for (const draft of drafts.data ?? []) groups[draftGroup(draft)].push(draft);
  const needsReview = groups.high.length + groups.medium.length + groups.low.length;
  const group = selection?.group;
  const items = group ? groups[group] : [];
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(selection?.page ?? 1, pageCount);
  const pageStart = (page - 1) * pageSize;
  const rows = (items: Draft[]) => <ul className="finance-sources">{items.map(draft => <li key={draft.id} className="finance-source-row">
    <div><strong>{draft.merchant || (draft.gmail_kind ? noticeLabels[draft.gmail_kind] : 'Unknown merchant')}</strong>
      <p>{draft.currency && draft.amount ? financeMoney(draft.currency, draft.amount) : draft.amount ? `${draft.amount} (currency unknown)` : 'Amount not confirmed'}
        {' · '}{draft.receipt_date || 'Unknown date'}{draft.gmail_kind && ` · ${noticeLabels[draft.gmail_kind]}`}{draft.gmail_source && ' · Gmail'}</p></div>
    <button type="button" className="btn-secondary" aria-label={`${draft.transaction_id ? 'View' : 'Review'} receipt: ${draft.merchant || 'Unknown merchant'}`}
      onClick={() => setId(draft.id)}>{draft.transaction_id ? 'View' : 'Review'}</button>
  </li>)}</ul>;
  return <section className="finance-panel" aria-labelledby="receipt-drafts-title">
    <div className="finance-panel-heading">
      <h2 id="receipt-drafts-title">Receipt drafts</h2>
      <button type="button" className="btn-secondary" onClick={onClose}>Close receipt drafts</button>
    </div>
    {active ? <DraftReview key={active.id} draft={active} onBack={() => setId(null)} /> : <>
      <GmailReceiptConnections connectionResult={connectionResult} connectionError={connectionError} />
      <section className="finance-receipt-queue" aria-labelledby="receipt-review-queue">
        <h3 id="receipt-review-queue">Needs review{drafts.data && ` (${needsReview})`}</h3>
        {drafts.isPending ? <p role="status">Loading receipt drafts...</p> :
         drafts.isError && !drafts.data ? <ErrorMessage message={financeErrorMessage(drafts.error)} onRetry={() => void drafts.refetch()} /> :
         drafts.data?.length ? <>
          <div className="finance-actions" role="group" aria-label="Receipt draft groups">
            {priorityGroups.map(item => <button key={item.id} type="button"
              className={group === item.id ? 'btn-primary' : 'btn-secondary'}
              aria-expanded={group === item.id} aria-controls="receipt-draft-group"
              onClick={() => setSelection(group === item.id ? null : { group: item.id, page: 1 })}>
              {item.label} ({groups[item.id].length})
            </button>)}
          </div>
          <div id="receipt-draft-group" hidden={!group}>
            {group && <>
              <p>{priorityGroups.find(item => item.id === group)?.description}</p>
              {items.length ? rows(items.slice(pageStart, pageStart + pageSize)) : <p>No receipts in this group.</p>}
              {pageCount > 1 && <nav className="finance-actions" aria-label="Receipt draft pages">
                <button type="button" className="btn-secondary" disabled={page === 1}
                  onClick={() => setSelection({ group, page: page - 1 })}>Previous</button>
                <span role="status">Page {page} of {pageCount} &middot; {pageStart + 1}-{Math.min(pageStart + pageSize, items.length)} of {items.length}</span>
                <button type="button" className="btn-secondary" disabled={page === pageCount}
                  onClick={() => setSelection({ group, page: page + 1 })}>Next</button>
              </nav>}
            </>}
          </div>
        </> : <p>No receipts need review yet.</p>}
        {drafts.isError && drafts.data && <ErrorMessage message="Could not refresh drafts. Showing the last loaded results." onRetry={() => void drafts.refetch()} />}
      </section>
      <details>
      <summary>Paste manually</summary>
      <form onSubmit={event => { event.preventDefault(); create.mutate(); }}>
        <label htmlFor="receipt-text">Receipt or bill text</label>
        <textarea id="receipt-text" aria-describedby="receipt-format" rows={6} maxLength={12000} required
          disabled={create.isPending} value={text} onChange={event => setText(event.target.value)} />
        <p id="receipt-format">For automatic extraction, use one field per line. Unrecognized values stay blank for review.</p>
        <pre>{'Merchant: Sample Shop\nAmount: 12.50\nCurrency: USD\nDate: 2026-11-29'}</pre>
        <button type="submit" className="btn-primary" disabled={!text.trim() || create.isPending}>Create draft</button>
      </form>
      {create.isError && <div role="alert"><ErrorMessage message={financeErrorMessage(create.error)} /></div>}
      {create.isSuccess && <p role="status">Receipt draft saved for review.</p>}
      </details>
    </>}
  </section>;
}
