import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { paymentRemindersKey } from '../hooks/usePaymentReminders';
import { financeErrorMessage, financeMoney, financialCurrencies } from '../utils/finance';
import CardActions from './CardActions';
import ErrorMessage from './ErrorMessage';
import { ClassifyReceipt, FinanceReceiptSchedules, KeepReceiptSchedule, ReceiptRoutingRules, receiptTypes, useReceiptLayout,
  type Frequency, type ReceiptCategory, type ReceiptKind } from './FinanceReceiptSchedules';
import GmailReceiptConnections from './GmailReceiptConnections';
import TransactionMatchComparison from './TransactionMatchComparison';
import UpcomingPayments from './UpcomingPayments';

type Fields = { merchant: string | null; amount: string | null; currency: string | null; receipt_date: string | null };
type GmailKind = 'purchase' | 'credit' | 'transfer' | 'scheduled_transfer' | 'scheduled_payment' | 'bill' | 'payment';
type Draft = Fields & { id: string; transaction_id: string | null; gmail_source: boolean; gmail_kind?: GmailKind | null;
  archived_at: string | null; reminder_added_at: string | null; review_kind?: ReceiptKind | null; review_frequency?: Frequency;
  review_category_kind?: ReceiptCategory['category_kind']; review_category?: string | null; can_remember?: boolean };
export type ExpenseDraft = Fields & { id: string; category?: string | null };
const views = {
  receipts: 'Receipt drafts', 'expense-receipts': 'Expenses', bills: 'Bills', 'scheduled-payments': 'Scheduled payments & transfers',
} as const;
type ReceiptView = keyof typeof views;
const viewForKind = (kind?: ReceiptKind | null): ReceiptView => kind === 'expense' ? 'expense-receipts'
  : kind === 'bill' ? 'bills' : kind === 'scheduled_payment' || kind === 'scheduled_transfer' ? 'scheduled-payments' : 'receipts';
const draftView = (draft: Draft): ReceiptView => draft.archived_at || draft.reminder_added_at || draft.transaction_id
  ? 'receipts' : viewForKind(draft.review_kind);
type ReminderAccount = { id: string; name: string; institution: string | null };
type ReminderMatch = { status: 'unconfirmed'; accounts?: ReminderAccount[] } | {
  status: 'no_reminder' | 'match' | 'different_date'; account: string; accountId: string;
  accountCurrency: string; reminderDate: string | null; savedAmount: string | null; inactive: boolean; alreadyAdded: boolean;
  accounts: ReminderAccount[]; amountDifference?: { scheduledAmount: string; savedMinimum: string; currency: string };
};
const noticeLabels: Record<GmailKind, string> = {
  purchase: 'Receipt', credit: 'Credit or refund', transfer: 'Transfer',
  scheduled_transfer: 'Scheduled transfer', scheduled_payment: 'Scheduled payment',
  bill: 'Bill or statement', payment: 'Payment received',
};
type Match = { id: string; description: string | null; category: string; date: string; amount: string; currency: string; account: string };
const priorityGroups = [
  { id: 'high', label: 'High priority', description: 'Name, amount, and date are available. Purchase receipts can be added as expenses.' },
  { id: 'medium', label: 'Medium priority', description: 'Two of the three details are available.' },
  { id: 'low', label: 'Low priority', description: 'One or none of the three details are available.' },
  { id: 'linked', label: 'Linked receipts', description: 'These receipts are already linked to a transaction.' },
  { id: 'archived', label: 'Archived drafts', description: 'Restore a draft to return it to its previous group.' },
  { id: 'added', label: 'Already added', description: 'These drafts were marked as matching a saved payment reminder.' },
] as const;
type DraftGroup = (typeof priorityGroups)[number]['id'];
const pageSize = 10;

function draftGroup(draft: Draft): DraftGroup {
  if (draft.archived_at) return 'archived';
  if (draft.reminder_added_at) return 'added';
  if (draft.transaction_id) return 'linked';
  const details = [draft.merchant?.trim(), draft.amount, draft.receipt_date].filter(Boolean).length;
  return details === 3 ? 'high' : details === 2 ? 'medium' : 'low';
}

const path = '/finance-receipts';
const undoWindow = 10 * 60 * 1000;
type ArchiveBatch = { ids: string[]; archiveStamp: string };
const isArchiveBatch = (value: unknown): value is ArchiveBatch => Boolean(value && typeof value === 'object'
  && 'ids' in value && Array.isArray(value.ids) && value.ids.length > 0
  && value.ids.every(id => typeof id === 'string') && 'archiveStamp' in value
  && typeof value.archiveStamp === 'string' && Number.isFinite(Date.parse(value.archiveStamp)));
const useDraftsKey = () => ['finance-receipt-drafts', useAuthStore(state => state.user?.id)] as const;
function useDrafts() {
  const queryKey = useDraftsKey();
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<Draft[]>(path, { signal }).then(res => res.data),
  });
}

export function ReceiptReviewShortcut({ onOpen }: { onOpen: () => void }) {
  const drafts = useDrafts();
  if (drafts.isError) return <ErrorMessage message={`Could not check receipt drafts. ${financeErrorMessage(drafts.error)}`}
    onRetry={() => void drafts.refetch()} />;
  const count = drafts.data?.filter(draft => {
    const group = draftGroup(draft);
    return group === 'high' || group === 'medium' || group === 'low';
  }).length;
  if (count === undefined) return <p className="finance-overview-empty" role="status">Checking receipt drafts…</p>;
  return count ? <div className="finance-overview-receipts">
    <span><strong>Receipt drafts</strong><small>{count} waiting for review</small></span>
    <button type="button" aria-label={`${count} ${count === 1 ? 'receipt' : 'receipts'} to review`} onClick={onOpen}>Review drafts</button>
  </div> : <p className="finance-overview-empty">No receipt drafts waiting.</p>;
}
const draftFields = ({ merchant, amount, currency, receipt_date }: Fields): Fields => ({ merchant, amount, currency, receipt_date });
const purchaseReceipt = (draft: Draft) => draft.review_kind ? draft.review_kind === 'expense' : !draft.gmail_kind || draft.gmail_kind === 'purchase';
const canAddExpense = (draft: Draft) => purchaseReceipt(draft) && !draft.archived_at && !draft.reminder_added_at && !draft.transaction_id;
const expenseDraft = (draft: Draft): ExpenseDraft => ({ id: draft.id, ...draftFields(draft), category: draft.review_category });

export function useReceiptMatches(draft: ExpenseDraft | null, enabled = true) {
  const key = useDraftsKey();
  return useQuery({
    queryKey: [...key, draft?.id, 'matches', draft?.amount, draft?.currency, draft?.receipt_date],
    queryFn: ({ signal }) => api.get<Match[]>(`${path}/${draft?.id}/matches`, { signal }).then(res => res.data),
    enabled: enabled && !!(draft?.amount && draft.currency && draft.receipt_date),
  });
}

export const linkReceipt = (draftId: string, transactionId: string) =>
  api.post(`${path}/${draftId}/link`, { transaction_id: transactionId });

export function ReceiptMatchComparison({ draft, matches, selected, onSelect, disabled }: {
  draft: ExpenseDraft; matches: Match[]; selected: string; onSelect: (id: string) => void; disabled: boolean;
}) {
  const saved = matches.find(match => match.id === selected);
  return <>
    <p>Receipt: {draft.merchant || 'Unknown merchant'} · {draft.receipt_date} · {draft.currency && financeMoney(draft.currency, draft.amount)}</p>
    <label>Existing transaction <select value={selected} disabled={disabled} onChange={event => onSelect(event.target.value)}>
      <option value="">Choose a transaction</option>
      {matches.map(match => <option key={match.id} value={match.id}>
        {match.description || match.category} · {match.date} · {financeMoney(match.currency, match.amount)} · {match.account}
      </option>)}
    </select></label>
    {saved && <TransactionMatchComparison label="Receipt"
      incoming={{ date: draft.receipt_date, amount: draft.amount, currency: draft.currency, account: null, description: draft.merchant }}
      saved={saved} />}
  </>;
}

function DraftReview({ draft, onBack, onReviewExpense, onClassified, onKept, onRemove }: {
  draft: Draft; onBack: () => void; onReviewExpense: (draft: ExpenseDraft) => void;
  onClassified: (kind: ReceiptKind, remembered: boolean) => void; onKept: (message: string) => void; onRemove: () => void;
}) {
  const client = useQueryClient();
  const key = useDraftsKey();
  const [form, setForm] = useState(() => draftFields(draft));
  const [selected, setSelected] = useState('');
  const [reminderAccount, setReminderAccount] = useState('');
  const [chooseAccount, setChooseAccount] = useState(false);
  const [confirmOverride, setConfirmOverride] = useState(false);
  const [repeatMonthly, setRepeatMonthly] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = form.merchant !== draft.merchant || form.amount !== draft.amount ||
    form.currency !== draft.currency || form.receipt_date !== draft.receipt_date;
  const canLinkExpense = canAddExpense(draft);
  const scheduledPayment = draft.review_kind ? draft.review_kind === 'scheduled_payment' : draft.gmail_kind === 'scheduled_payment';
  const schedule = !!draft.review_kind && draft.review_kind !== 'expense';
  const archived = !!draft.archived_at;
  const added = !!draft.reminder_added_at;
  const matches = useReceiptMatches(draft, canLinkExpense && !dirty);
  const reminder = useQuery({
    queryKey: [...key, draft.id, 'reminder-match', draft.merchant, draft.receipt_date, draft.amount, draft.currency, chooseAccount, reminderAccount],
    queryFn: ({ signal }) => api.get<ReminderMatch>(`${path}/${draft.id}/reminder-match`, {
      signal, params: { choose_account: chooseAccount, account_id: reminderAccount || undefined },
    }).then(res => res.data),
    enabled: scheduledPayment && !added && !archived && !draft.transaction_id && !dirty && !!draft.receipt_date,
  });
  const refreshReminder = async (accountId: string) => {
    await Promise.all([
      client.invalidateQueries({ queryKey: paymentRemindersKey }),
      client.invalidateQueries({ queryKey: ['financial-account', accountId] }),
      client.invalidateQueries({ queryKey: ['financial-accounts'] }),
      client.invalidateQueries({ queryKey: [...key, draft.id, 'reminder-match'] }),
    ]);
  };
  const createReminder = useMutation({
    mutationFn: ({ accountId, date, repeat }: { accountId: string; date: string; repeat: boolean }) =>
      api.post<{ account: string }>(`${path}/${draft.id}/payment-reminder`,
        { account_id: accountId, payment_due_date: date, repeat_monthly: repeat })
        .then(response => response.data),
    onSuccess: (_, { accountId }) => refreshReminder(accountId),
  });
  const resolveReminder = useMutation({
    mutationFn: ({ action, comparison }: { action: 'override' | 'mark_added'; comparison: Exclude<ReminderMatch, { status: 'unconfirmed' }> }) =>
      api.post(`${path}/${draft.id}/reminder-resolution`, {
        action, account_id: comparison.accountId, payment_due_date: draft.receipt_date,
        saved_due_date: comparison.reminderDate, amount: draft.amount, currency: draft.currency, saved_amount: comparison.savedAmount,
      }),
    onSuccess: async (_, { action, comparison }) => {
      setConfirmOverride(false);
      if (action === 'mark_added') {
        await client.invalidateQueries({ queryKey: key, exact: true });
        onBack();
      } else {
        await refreshReminder(comparison.accountId);
      }
    },
  });
  const action = useMutation({
    mutationFn: async (operation: 'save' | 'link' | 'discard' | 'archive' | 'restore') => {
      if (operation === 'discard') await api.delete(`${path}/${draft.id}`);
      else if (operation === 'save') return (await api.put<Draft>(`${path}/${draft.id}`, form)).data;
      else if (operation === 'archive' || operation === 'restore') {
        return (await api.patch<Draft>(`${path}/${draft.id}/archive`, { archived: operation === 'archive' })).data;
      }
      else await linkReceipt(draft.id, selected);
    },
    onSuccess: async (updated, operation) => {
      setSelected('');
      if (updated) {
        setForm(draftFields(updated));
        client.setQueryData<Draft[]>(key, previous => previous?.map(item => item.id === updated.id ? updated : item));
      }
      if (operation === 'discard' || operation === 'archive' || operation === 'restore') onBack();
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const change = (field: keyof Fields, value: string) => {
    setSelected('');
    setReminderAccount('');
    setChooseAccount(false);
    setConfirmOverride(false);
    setForm(previous => ({ ...previous, [field]: value || null }));
  };
  const comparison = reminder.data?.status !== 'unconfirmed' ? reminder.data : undefined;
  const amountDifference = comparison?.amountDifference;
  const eligibleAccounts = reminder.data?.accounts ?? [];
  const currencyConflict = !!(comparison && draft.amount && draft.currency !== comparison.accountCurrency);
  const canOverride = comparison && !comparison.inactive && !comparison.alreadyAdded && !currencyConflict &&
    (comparison.status === 'different_date' || comparison.status === 'match' && !!draft.amount);
  const pending = action.isPending || createReminder.isPending || resolveReminder.isPending;
  return <>
    <button type="button" className="btn-secondary" disabled={pending} onClick={onBack}>
      {draftView(draft) === 'receipts' ? 'Back to receipt drafts' : `Back to ${views[draftView(draft)]}`}
    </button>
    <div className="finance-panel-heading">
      <h3>{archived ? 'Archived draft' : added ? 'Already added' : draft.transaction_id ? 'Linked receipt' : draft.review_kind
        ? `Review: ${receiptTypes[draft.review_kind]}` : draft.gmail_kind ? `Review: ${noticeLabels[draft.gmail_kind]}` : 'Review receipt draft'}</h3>
      {!confirmDiscard && <CardActions name={draft.merchant || 'receipt draft'}>{close => archived
        ? <button type="button" className="btn-secondary" disabled={pending}
          onClick={() => { close(); action.mutate('restore'); }}>Restore draft</button>
        : <>
          <p>You can restore an archived draft later. Archiving does not change transactions or reminders.</p>
          <button type="button" className="btn-secondary" disabled={pending || dirty}
            onClick={() => { close(); action.mutate('archive'); }}>Archive draft</button>
          {!added && <button type="button" className="btn-secondary" disabled={pending}
            onClick={() => { close(); setConfirmDiscard(true); }}>Discard draft</button>}
        </>
      }</CardActions>}
    </div>
    {!archived && !added && !draft.transaction_id && (canLinkExpense ?
      <button type="button" className="btn-primary" disabled={pending || dirty || confirmDiscard}
        onClick={() => onReviewExpense(expenseDraft(draft))}>Review expense options</button> :
      <p>This won’t create a transaction unless you classify it as an expense and explicitly save the expense.</p>)}
    {archived || added ? <>
      <p>{draft.merchant || 'Unknown merchant'} · {draft.amount ? draft.currency ? financeMoney(draft.currency, draft.amount) : draft.amount : 'Amount not confirmed'} · {draft.receipt_date}</p>
    </> : draft.transaction_id ? <p>{draft.merchant || 'Receipt'} · {draft.currency && financeMoney(draft.currency, draft.amount)} · {draft.receipt_date}.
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
          <label htmlFor="receipt-date">{(draft.review_kind ?? draft.gmail_kind) === 'bill' ? 'Due date'
            : scheduledPayment || (draft.review_kind ?? draft.gmail_kind) === 'scheduled_transfer' ? 'Scheduled date' : 'Date'}</label>
          <input id="receipt-date" type="date" value={form.receipt_date ?? ''} onChange={event => change('receipt_date', event.target.value)} />
          <button type="submit" className="btn-secondary" disabled={!dirty}>Save draft corrections</button>
        </fieldset>
        {action.isSuccess && action.variables === 'save' && !dirty && <p role="status">Draft corrections saved. No transaction was created.</p>}
      </form>}
    {!archived && !added && !draft.transaction_id && <>
      <ClassifyReceipt draft={draft} disabled={pending || dirty || confirmDiscard} onSaved={onClassified} />
      {dirty && <p className="finance-muted">Save your draft corrections before changing its classification.</p>}
      {schedule && <KeepReceiptSchedule draft={draft} disabled={pending || dirty || confirmDiscard || scheduledPayment && reminder.isLoading}
        existingAccountReminder={comparison?.alreadyAdded} onKept={onKept} />}
      <button type="button" className="btn-secondary" disabled={pending || dirty || confirmDiscard} onClick={onRemove}>Remove draft</button>
    </>}
    {scheduledPayment && !added && !archived && !draft.transaction_id && <section aria-label="Saved reminder comparison">
      {createReminder.isSuccess && <p role="status">Payment reminder created for {createReminder.data.account}.</p>}
      {resolveReminder.isSuccess && resolveReminder.variables.action === 'override' && <p role="status">Payment reminder updated.</p>}
      {dirty || !draft.receipt_date ? <p>Save the scheduled date before checking or creating a payment reminder.</p>
        : reminder.isPending ? <p role="status">Checking saved reminders...</p>
        : reminder.isError ? <ErrorMessage message={financeErrorMessage(reminder.error)} onRetry={() => void reminder.refetch()} />
        : <>
          {(chooseAccount || !comparison) && (eligibleAccounts.length ? <>
              <label htmlFor="receipt-reminder-account">Saved card or loan</label>
              <select id="receipt-reminder-account" value={reminderAccount} disabled={pending}
                onChange={event => {
                  createReminder.reset(); resolveReminder.reset(); setConfirmOverride(false);
                  setChooseAccount(true); setReminderAccount(event.target.value);
                }}>
                <option value="">Choose an account</option>
                {eligibleAccounts.map(account => <option key={account.id} value={account.id}>
                  {account.name}{account.institution && account.institution !== account.name ? ` · ${account.institution}` : ''}
                </option>)}
              </select>
            </> : <p>No saved card or loan. Manage accounts in Finance → Accounts.</p>)}
          {currencyConflict && <p>The draft amount cannot be applied because the currency is missing or differs from the account currency.</p>}
          {comparison?.status === 'no_reminder' && <div>
            <p>No due date is saved for {comparison.account}.</p>
            <p>Reminder due date: {draft.receipt_date}.</p>
            <label>
              <input type="checkbox" checked={repeatMonthly} disabled={pending}
                onChange={event => setRepeatMonthly(event.target.checked)} /> Repeat monthly
            </label>
            <button type="button" className="btn-primary" disabled={!comparison.accountId || pending || confirmDiscard}
              onClick={() => { if (draft.receipt_date) createReminder.mutate({ accountId: comparison.accountId, date: draft.receipt_date, repeat: repeatMonthly }); }}>
              {createReminder.isPending ? 'Creating reminder...' : 'Create payment reminder'}
            </button>
          </div>}
          {comparison?.reminderDate && <div>
            <p>{comparison.alreadyAdded ? 'Already added' : comparison.status === 'match' ? 'Possible match' : 'Dates differ'}:
              {' '}{comparison.account} has a reminder on {comparison.reminderDate}.
              {comparison.savedAmount ? ` Saved amount: ${financeMoney(comparison.accountCurrency, comparison.savedAmount)}.` : ' No scheduled amount is saved.'}</p>
            {draft.amount && draft.currency && <p>Draft amount: {financeMoney(draft.currency, draft.amount)}.</p>}
            {amountDifference && <p>Saved card minimum: {financeMoney(amountDifference.currency, amountDifference.savedMinimum)}.
              A scheduled payment can differ from the minimum. Verify both before making changes.</p>}
            {comparison.inactive && <p>This reminder was paid or dismissed. It can’t be overridden here.</p>}
            {comparison.alreadyAdded && <button type="button" className="btn-secondary" disabled={pending || confirmDiscard}
              onClick={() => resolveReminder.mutate({ action: 'mark_added', comparison })}>Mark as already added</button>}
            {canOverride && (confirmOverride ? <div className="finance-actions">
              <p>{draft.amount
                ? 'Replace this reminder with the draft’s date and amount?'
                : 'Use the draft’s date without a scheduled amount? Any saved amount will be cleared.'}
                {' '}Its repeat setting will stay the same.</p>
              <button type="button" className="btn-primary" disabled={pending || confirmDiscard}
                onClick={() => resolveReminder.mutate({ action: 'override', comparison })}>Confirm override</button>
              <button type="button" className="btn-secondary" disabled={pending} onClick={() => setConfirmOverride(false)}>Cancel</button>
            </div> : <button type="button" className="btn-secondary" disabled={pending || confirmDiscard}
              onClick={() => setConfirmOverride(true)}>Override reminder</button>)}
            {!chooseAccount && <button type="button" className="btn-secondary" disabled={pending}
              onClick={() => { setConfirmOverride(false); resolveReminder.reset(); setChooseAccount(true); }}>This is a different payment</button>}
          </div>}
          {createReminder.isError && <ErrorMessage message={financeErrorMessage(createReminder.error)} />}
          {resolveReminder.isError && <ErrorMessage message={financeErrorMessage(resolveReminder.error)} onRetry={() => {
            resolveReminder.reset(); setConfirmOverride(false); void reminder.refetch();
          }} />}
        </>}
      <p>Creating a reminder does not mark the payment as paid or post a transaction.</p>
    </section>}
    {canLinkExpense && (
      dirty ? <p>Save your corrections before looking for matching transactions.</p> :
      !matches.isEnabled ? <p>Enter an amount, currency, and date to look for matching transactions.</p> :
      matches.isPending ? <p role="status">Looking for matching transactions...</p> :
      matches.isError ? <ErrorMessage message="Could not check for matching expenses." onRetry={() => void matches.refetch()} /> :
      matches.data.length ? <div>
        <p>These expenses match the date, currency, and amount. Check the details before linking.</p>
        <ReceiptMatchComparison draft={draft} matches={matches.data} selected={selected} onSelect={setSelected} disabled={pending} />
        <button type="button" className="btn-primary" disabled={!matches.data.some(match => match.id === selected) || pending || matches.isFetching}
          onClick={() => action.mutate('link')}>
          Link to existing transaction
        </button>
        <button type="button" className="btn-secondary" disabled={pending} onClick={onBack}>Keep in review</button>
      </div> : <p>No matching expense found. You can add it as an expense, leave it in review, or discard it.</p>
    )}
    {action.isError && <div role="alert"><ErrorMessage message={financeErrorMessage(action.error)} /></div>}
    {confirmDiscard && <div className="finance-actions">
      <p>Discard this draft? No transaction will be deleted.</p>
      <button type="button" className="btn-secondary" disabled={action.isPending} onClick={() => action.mutate('discard')}>Confirm discard</button>
      <button type="button" className="btn-secondary" disabled={action.isPending} onClick={() => setConfirmDiscard(false)}>Cancel</button>
    </div>}
  </>;
}

export default function ReceiptDrafts({ onClose, connectionResult, connectionError, onReviewExpense, view = 'receipts', onView, today, scheduleId, focusHeading }: {
  onClose: () => void; connectionResult?: 'connected' | 'error' | 'finish'; connectionError?: string;
  onReviewExpense: (draft: ExpenseDraft) => void; view?: ReceiptView; onView?: (view: ReceiptView) => void; today?: string;
  scheduleId?: string | null; focusHeading?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);
  const client = useQueryClient();
  const key = useDraftsKey();
  const ownerId = useAuthStore(state => state.user?.id);
  const undoKey = ownerId ? `lifeos-receipt-undo:${ownerId}` : '';
  const { grid, setGrid } = useReceiptLayout();
  const [routingMessage, setRoutingMessage] = useState('');
  const [text, setText] = useState('');
  const [id, setId] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ group?: DraftGroup; page: number } | null>(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set<string>());
  const [reviewSelected, setReviewSelected] = useState(false);
  const [filters, setFilters] = useState({ merchant: '', date: '', kind: '' });
  const [lastArchive, setLastArchive] = useState<ArchiveBatch>();
  const [undoStorageError, setUndoStorageError] = useState(false);
  useEffect(() => {
    if (!undoKey) return;
    try {
      const saved = window.sessionStorage.getItem(undoKey);
      if (!saved) return;
      const batch: unknown = JSON.parse(saved);
      if (!isArchiveBatch(batch)) throw new Error('Invalid saved receipt archive');
      if (Date.parse(batch.archiveStamp) + undoWindow > Date.now()) setLastArchive(batch);
      else window.sessionStorage.removeItem(undoKey);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setUndoStorageError(true);
    }
  }, [undoKey]);
  useEffect(() => {
    if (!lastArchive) return;
    const timer = window.setTimeout(() => setLastArchive(undefined),
      Math.max(0, Date.parse(lastArchive.archiveStamp) + undoWindow - Date.now()));
    return () => window.clearTimeout(timer);
  }, [lastArchive]);
  const saveUndo = (batch?: ArchiveBatch) => {
    setLastArchive(batch);
    if (!undoKey) return;
    try {
      if (batch) window.sessionStorage.setItem(undoKey, JSON.stringify(batch));
      else window.sessionStorage.removeItem(undoKey);
      setUndoStorageError(false);
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      setUndoStorageError(true);
    }
  };
  const drafts = useDrafts();
  const create = useMutation({
    mutationFn: async () => { await api.post(path, { text }); },
    onSuccess: async () => { setText(''); await client.invalidateQueries({ queryKey: key }); },
  });
  const archive = useMutation({
    mutationFn: (ids: string[]) => api.patch<{ archived: Draft[]; skipped: number; archiveStamp: string | null }>(`${path}/archive`, { ids })
      .then(res => res.data),
    onSuccess: async ({ archived, archiveStamp }, ids) => {
      setReviewSelected(false);
      if (archiveStamp) saveUndo({ ids: archived.map(draft => draft.id), archiveStamp });
      const byId = new Map(archived.map(draft => [draft.id, draft]));
      client.setQueryData<Draft[]>(key, previous => previous?.map(draft => byId.get(draft.id) ?? draft));
      setSelectedIds(previous => {
        const next = new Set(previous);
        ids.forEach(id => next.delete(id));
        return next;
      });
      await client.invalidateQueries({ queryKey: key, exact: true });
    },
  });
  const undoArchive = useMutation({
    mutationFn: (batch: ArchiveBatch) =>
      api.patch<{ restored: Draft[]; skipped: number }>(`${path}/restore-archive`, batch).then(res => res.data),
    onSuccess: async ({ restored }) => {
      saveUndo();
      const byId = new Map(restored.map(draft => [draft.id, draft]));
      client.setQueryData<Draft[]>(key, previous => previous?.map(draft => byId.get(draft.id) ?? draft));
      await client.invalidateQueries({ queryKey: key, exact: true });
    },
  });
  const busy = archive.isPending || undoArchive.isPending;
  const viewDrafts = (drafts.data ?? []).filter(draft => draftView(draft) === view);
  const active = viewDrafts.find(draft => draft.id === id);
  const groups: Record<DraftGroup, Draft[]> = { high: [], medium: [], low: [], linked: [], archived: [], added: [] };
  for (const draft of viewDrafts) groups[draftGroup(draft)].push(draft);
  const needsReview = groups.high.length + groups.medium.length + groups.low.length;
  const group = view === 'receipts' ? selection?.group : undefined;
  const filterActive = Boolean(filters.merchant.trim() || filters.date || filters.kind);
  const items = (group ? groups[group] : filterActive || view !== 'receipts' ? viewDrafts : []).filter(draft =>
    (!filters.merchant.trim() || draft.merchant?.toLowerCase().includes(filters.merchant.trim().toLowerCase()))
    && (!filters.date || draft.receipt_date === filters.date)
    && (!filters.kind || (draft.gmail_kind ?? 'manual') === filters.kind));
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(selection?.page ?? 1, pageCount);
  const pageStart = (page - 1) * pageSize;
  const visibleItems = items.slice(pageStart, pageStart + pageSize);
  const pageIds = visibleItems.filter(draft => !draft.archived_at).map(draft => draft.id);
  const selected = viewDrafts.filter(draft => !draft.archived_at && selectedIds.has(draft.id));
  const pageSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.has(id));
  const toggleSelection = (ids: string[], checked: boolean) => {
    archive.reset();
    setSelectedIds(previous => {
      const next = new Set(previous);
      ids.forEach(id => { if (checked) next.add(id); else next.delete(id); });
      return next;
    });
  };
  const archiveSelected = () => {
    undoArchive.reset();
    archive.mutate(selected.map(draft => draft.id));
  };
  const chooseView = (target: ReceiptView) => {
    setId(null);
    setSelection(null);
    setSelectedIds(new Set());
    setReviewSelected(false);
    setFilters({ merchant: '', date: '', kind: '' });
    onView?.(target);
  };
  const archiveButton = <button type="button" className="btn-secondary" disabled={busy || !selected.length}
    onClick={archiveSelected}>{archive.isPending ? 'Archiving…' : `Archive selected (${selected.length})`}</button>;
  const rows = (items: Draft[]) => <ul className={`receipt-draft-list${grid ? ' receipt-layout-grid' : ''}`} role="list">{items.map(draft => <li key={draft.id} className="receipt-draft-row">
    <div className="receipt-draft-summary">
      {!draft.archived_at && <label className="receipt-draft-select"><input type="checkbox" checked={selectedIds.has(draft.id)} disabled={busy}
        aria-label={`Select receipt: ${draft.merchant || 'Unknown merchant'}, ${draft.receipt_date || 'unknown date'}`}
        onChange={event => toggleSelection([draft.id], event.target.checked)} /></label>}
      <div><strong>{draft.merchant || (draft.gmail_kind ? noticeLabels[draft.gmail_kind] : 'Unknown merchant')}</strong>
      <p>{draft.receipt_date || 'Unknown date'} · {draft.review_kind ? receiptTypes[draft.review_kind]
        : draft.gmail_kind ? noticeLabels[draft.gmail_kind] : 'Manual draft'}{draft.gmail_source && ' · Gmail'}</p>
      {draft.review_category && <p>{draft.review_category}</p>}
      {draftView(draft) !== 'receipts' && <span className="finance-badge">Needs review</span>}</div>
    </div>
    <span className="receipt-draft-amount">{draft.currency && draft.amount ? financeMoney(draft.currency, draft.amount)
      : draft.amount ? `${draft.amount} (currency unknown)` : 'Amount not confirmed'}</span>
    <div className="receipt-draft-actions">
      <button type="button" className="btn-secondary" aria-label={`${draft.transaction_id || draft.archived_at || draft.reminder_added_at ? 'View' : 'Review'} receipt: ${draft.merchant || 'Unknown merchant'}`}
        disabled={busy} onClick={() => setId(draft.id)}>{draft.transaction_id || draft.archived_at || draft.reminder_added_at ? 'View' : 'Review'}</button>
      {draftGroup(draft) === 'high' && canAddExpense(draft) && <button type="button" className="btn-primary"
        aria-label={`Add expense: ${draft.merchant}`} disabled={busy} onClick={() => onReviewExpense(expenseDraft(draft))}>Add expense</button>}
      {view !== 'receipts' && <CardActions name={`receipt: ${draft.merchant || 'Unknown merchant'}`}>{close =>
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => { close(); undoArchive.reset(); archive.mutate([draft.id]); }}>Remove draft</button>}</CardActions>}
    </div>
  </li>)}</ul>;
  return <section className="finance-panel finance-panel-compact receipt-workspace" aria-labelledby="receipt-drafts-title">
    <div className="finance-panel-heading finance-intake-heading">
      <div>
        <p className="finance-intake-kicker">Finance / Imports &amp; receipts</p>
        <h2 id="receipt-drafts-title" ref={heading} tabIndex={focusHeading ? -1 : undefined}>
          {view === 'receipts' ? 'Receipt drafts' : views[view]}
        </h2>
        <p className="finance-muted">{view === 'receipts' ? 'Classify drafts and send them to the right review queue.'
          : view === 'expense-receipts' ? 'Review purchase receipts before adding an expense or linking an existing transaction.'
          : 'Review imported notices and manage confirmed reminders. Nothing here automatically posts to Transactions.'}</p>
      </div>
      <button type="button" className="btn-secondary" onClick={onClose}>Close receipt drafts</button>
    </div>
    <div className="receipt-workspace-controls">
      <nav className="finance-receipt-groups" aria-label="Receipt and schedule tabs">
        {(Object.entries(views) as [ReceiptView, string][]).map(([target, label]) => {
          const count = drafts.data?.filter(draft => draftView(draft) === target && !draft.archived_at && !draft.reminder_added_at && !draft.transaction_id).length;
          return <button key={target} type="button" aria-pressed={view === target} disabled={busy} onClick={() => chooseView(target)}>
            {label}{count ? ` (${count})` : ''}
          </button>;
        })}
      </nav>
      <div className="finance-receipt-groups" role="group" aria-label="Receipt display layout">
        <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>List</button>
        <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>Grid</button>
      </div>
    </div>
    {routingMessage && <p role="status">{routingMessage}</p>}
    {active ? <DraftReview key={active.id} draft={active} onReviewExpense={onReviewExpense} onBack={() => setId(null)}
      onClassified={(kind, remembered) => {
        const target = viewForKind(kind);
        setRoutingMessage(`${remembered ? 'Rule saved. ' : ''}Draft moved to ${views[target]} for review.`);
        chooseView(target);
      }}
      onKept={message => { setRoutingMessage(message); setId(null); }}
      onRemove={() => { undoArchive.reset(); archive.mutate([active.id], { onSuccess: () => setId(null) }); }} /> :
    <div className={view === 'receipts' ? 'receipt-workspace-columns' : 'receipt-routed-sections'}>
      <section className="finance-intake-card finance-receipt-queue" aria-labelledby="receipt-review-queue">
        <h3 id="receipt-review-queue">Needs review{drafts.data && ` (${needsReview})`}</h3>
        {drafts.isPending ? <p role="status">Loading receipt drafts...</p> :
         drafts.isError && !drafts.data ? <ErrorMessage message={financeErrorMessage(drafts.error)} onRetry={() => void drafts.refetch()} /> :
         drafts.data ? <>
          <div className="receipt-draft-filters" role="group" aria-label="Filter receipt drafts">
            <label>Merchant <input type="search" placeholder="Search merchants" value={filters.merchant} onChange={event => {
              setFilters({ ...filters, merchant: event.target.value });
              setSelection({ group, page: 1 });
            }} /></label>
            <label>Receipt date <input type="date" value={filters.date} onChange={event => {
              setFilters({ ...filters, date: event.target.value });
              setSelection({ group, page: 1 });
            }} /></label>
            <label>Receipt type <select value={filters.kind} onChange={event => {
              setFilters({ ...filters, kind: event.target.value });
              setSelection({ group, page: 1 });
            }}>
              <option value="">All types</option>
              <option value="manual">Manual drafts</option>
              {Object.entries(noticeLabels).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
            </select></label>
            {filterActive && <button type="button" className="btn-secondary"
              onClick={() => { setFilters({ merchant: '', date: '', kind: '' }); setSelection({ group, page: 1 }); }}>Clear filters</button>}
          </div>
          {view === 'receipts' && <div className="finance-receipt-groups" role="group" aria-label="Receipt draft groups">
            {priorityGroups.map(item => <button key={item.id} type="button"
              aria-pressed={group === item.id}
              aria-expanded={group === item.id} aria-controls="receipt-draft-group"
              onClick={() => setSelection(group === item.id ? null : { group: item.id, page: 1 })}>
              {item.label} ({groups[item.id].length})
            </button>)}
          </div>}
          {!reviewSelected && (pageIds.length > 0 || selected.length > 0) && <div className="finance-actions receipt-bulk-actions">
            {pageIds.length > 0 && <button type="button" className="btn-secondary" disabled={busy}
              onClick={() => toggleSelection(pageIds, !pageSelected)}>{pageSelected ? 'Deselect this page' : 'Select this page'}</button>}
            {archiveButton}
            <button type="button" className="btn-primary" disabled={!selected.length || busy}
              onClick={() => { archive.reset(); setReviewSelected(true); }}>Review selected ({selected.length})</button>
            {selected.length > 0 && <button type="button" className="btn-secondary" disabled={busy}
              onClick={() => toggleSelection([...selectedIds], false)}>Clear selection</button>}
          </div>}
          {archive.isError && <ErrorMessage message={financeErrorMessage(archive.error)} />}
          {archive.isSuccess && <p role="status">Archived {archive.data.archived.length} receipt {archive.data.archived.length === 1 ? 'draft' : 'drafts'}.
            {archive.data.skipped > 0 && ` Skipped ${archive.data.skipped} already archived or unavailable.`}</p>}
          {lastArchive && <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => undoArchive.mutate(lastArchive)}>Undo last archive</button>}
          {undoStorageError && <p role="status">This tab couldn’t keep receipt undo after leaving this page.</p>}
          {undoArchive.isError && <ErrorMessage message={financeErrorMessage(undoArchive.error)} />}
          {undoArchive.isSuccess && <p role="status">Restored {undoArchive.data.restored.length} receipt drafts.
            {undoArchive.data.skipped > 0 && ` Skipped ${undoArchive.data.skipped} changed or unavailable.`}</p>}
          {reviewSelected && <section aria-label="Review selected receipt drafts">
            <h4>Selected receipt drafts ({selected.length})</h4>
            {rows(selected)}
            <div className="finance-actions receipt-bulk-actions">
              {archiveButton}
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setReviewSelected(false)}>Back to drafts</button>
            </div>
          </section>}
          <div id="receipt-draft-group" hidden={reviewSelected || (view === 'receipts' && !group && !filterActive)}>
            {(group || filterActive || view !== 'receipts') && <>
              <p>{priorityGroups.find(item => item.id === group)?.description}</p>
              {items.length ? rows(visibleItems) : <p>No receipts match this view.</p>}
              {pageCount > 1 && <nav className="finance-actions" aria-label="Receipt draft pages">
                <button type="button" className="btn-secondary" disabled={page === 1}
                  onClick={() => setSelection({ group, page: page - 1 })}>Previous</button>
                <span role="status">Page {page} of {pageCount} &middot; {pageStart + 1}-{Math.min(pageStart + pageSize, items.length)} of {items.length}</span>
                <button type="button" className="btn-secondary" disabled={page === pageCount}
                  onClick={() => setSelection({ group, page: page + 1 })}>Next</button>
              </nav>}
            </>}
          </div>
          {!viewDrafts.length && !filterActive && view === 'receipts' && <p>No receipts need review yet.</p>}
        </> : <p>No receipts need review yet.</p>}
        {drafts.isError && drafts.data && <ErrorMessage message="Could not refresh drafts. Showing the last loaded results." onRetry={() => void drafts.refetch()} />}
      </section>
      {(view === 'bills' || view === 'scheduled-payments') && <FinanceReceiptSchedules key={view}
        mode={view === 'bills' ? 'bill' : 'scheduled'} grid={grid} today={today ?? new Date().toISOString().slice(0, 10)} highlightedId={scheduleId} />}
      {view === 'scheduled-payments' && today && <UpcomingPayments reportingDate={today} />}
      {view === 'receipts' && <div className="receipt-intake-tools">
      <GmailReceiptConnections connectionResult={connectionResult} connectionError={connectionError} />
      <section className="finance-intake-card" aria-label="Manual receipt entry">
      <ReceiptRoutingRules />
      <p className="finance-muted">Paste receipt or bill text and check the extracted details before recording it.</p>
      <details><summary>Paste manually</summary>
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
      </section>
      </div>}
    </div>}
  </section>;
}
