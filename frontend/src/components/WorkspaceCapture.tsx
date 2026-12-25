import { createContext, lazy, Suspense, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createTransaction } from '../api/transactions';
import { journalApi, journalError } from '../api/journal';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { useBudgetCategoryNames } from '../hooks/useBudgetCategoryNames';
import api from '../services/api';
import { financeErrorMessage, refreshFinance } from '../utils/finance';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from './DraftNavigationGuard';
import ErrorMessage from './ErrorMessage';
import './DetailPanel.css';

const QuickTask = lazy(() => import('../pages/PlannerAdd').then(module => ({ default: module.QuickTaskDialog })));
type Capture = 'task' | 'expense' | 'journal';
const CaptureContext = createContext<(type: Capture, trigger: HTMLElement | null) => void>(() => {});
export const useWorkspaceCapture = () => useContext(CaptureContext);

export function WorkspaceCaptureProvider({ children }: { children: ReactNode }) {
  const [capture, setCapture] = useState<Capture>();
  const [message, setMessage] = useState('');
  const previous = useRef<HTMLElement | null>(null);
  const close = (notice?: string) => {
    setCapture(undefined);
    if (notice) setMessage(notice);
    previous.current?.focus({ preventScroll: true });
  };
  return <CaptureContext.Provider value={(type, trigger) => {
    previous.current = trigger;
    setMessage('');
    setCapture(type);
  }}>
    {children}
    <span className="workspace-capture-status" role="status">{message}</span>
    {capture === 'task' ? <Suspense fallback={<p role="status">Opening task capture…</p>}><QuickTask onClose={close} /></Suspense>
      : capture && <CaptureDialog key={capture} type={capture} onClose={close} />}
  </CaptureContext.Provider>;
}

type Account = { id: string; name: string; currency: string };
function CaptureDialog({ type, onClose }: { type: 'expense' | 'journal'; onClose: (message?: string) => void }) {
  const expense = type === 'expense';
  const { presets } = useBudgetCategoryNames(expense);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const userId = useAuthStore(state => state.user?.id);
  const today = useLocalCalendarDate();
  const [entryId] = useState(() => crypto.randomUUID());
  const [dirty, setDirty] = useState(false);
  const [accountId, setAccountId] = useState('');
  const busy = useRef(false);
  const confirm = useConfirmDraftDiscard();
  const warning = dirty ? 'Discard this unsaved entry?' : null;
  const accounts = useQuery({
    queryKey: ['financial-accounts', 'capture', userId], enabled: expense,
    queryFn: async ({ signal }) => (await api.get<Account[]>('/financial-accounts', { signal })).data,
  });
  const close = (message?: string) => { dialog.current?.close(); onClose(message); };
  const cancel = () => { if (!busy.current) confirm(warning, () => close()); };
  useDraftNavigationWarning(warning, close);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  const save = useMutation({
    mutationFn: async (fields: FormData) => {
      const text = (key: string) => String(fields.get(key) ?? '').trim();
      if (expense) {
        if (!text('category')) throw new Error('Enter an expense category.');
        await createTransaction({
          type: 'expense', amount: text('amount'), category: text('category'), description: text('description'),
          transaction_date: text('date'), tags: '', payment_method: '', account: '', is_recurring: false, frequency: '',
          financial_account_id: accountId, destination_account_id: '',
        }, undefined, entryId);
      } else {
        if (!text('body')) throw new Error('Enter a thought to save.');
        await journalApi.save(entryId, 0, {
          folder_id: null, kind: 'note', title: text('title'), subtitle: '',
          content: { type: 'doc', content: text('body').split('\n').map(line =>
            line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }) },
        });
      }
    },
    onSuccess: () => {
      if (expense) void refreshFinance(client, 'transactions');
      else void client.invalidateQueries({ queryKey: ['journal', userId, 'entries'] });
      close(expense ? 'Expense saved.' : 'Journal entry saved.');
    },
    onSettled: () => { busy.current = false; },
  });
  return <dialog ref={dialog} aria-labelledby={id} className="detail-panel workspace-capture"
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <header className="detail-panel-heading"><h2 id={id}>{expense ? 'Log an expense' : 'Capture a thought'}</h2></header>
    <form className="detail-panel-content" onChange={() => setDirty(true)} onSubmit={event => {
      event.preventDefault();
      if (busy.current) return;
      busy.current = true;
      save.mutate(new FormData(event.currentTarget));
    }}>
      <fieldset className="workspace-capture-fields" disabled={save.isPending}>
        {expense ? <>
          <label className="form-group">Amount ({accounts.data?.find(account => account.id === accountId)?.currency ?? 'USD'})
            <input name="amount" type="number" min="0.01" max="9999999999.99" step="0.01" required autoFocus /></label>
          <label className="form-group">Category<input name="category" required maxLength={100} list={`${id}-categories`} /></label>
          <datalist id={`${id}-categories`}>{presets('expense').map(category => <option key={category} value={category} />)}</datalist>
          <label className="form-group">Date<input name="date" type="date" required defaultValue={today} /></label>
          <label className="form-group">Linked account<select value={accountId} onChange={event => setAccountId(event.target.value)}
            disabled={!accounts.isSuccess && !accountId}>
            <option value="">No linked account (USD)</option>
            {accounts.data?.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
          </select></label>
          {accounts.isError && <ErrorMessage message="Could not load linked accounts." onRetry={() => void accounts.refetch()} />}
          <label className="form-group">Description (optional)<textarea name="description" rows={2} /></label>
        </> : <>
          <p>Saves an unfiled note in Journal.</p>
          <label className="form-group">Title (optional)<input name="title" maxLength={160} autoFocus /></label>
          <label className="form-group">Thought<textarea name="body" required rows={5} maxLength={12000} /></label>
        </>}
      </fieldset>
      {save.isError && <ErrorMessage message={expense ? financeErrorMessage(save.error) :
        journalError(save.error, 'Could not save the note. Your draft is still open.')} />}
      <div className="planner-add-actions">
        <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={cancel}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
