import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import type { FinanceCategoryKind } from '../data/budgetCategories';
import { useFinanceCategories } from '../hooks/useFinanceCategories';
import api from '../services/api';
import { financeErrorMessage, financeMoney, financialCurrencies } from '../utils/finance';
import { daysFromReportingDate } from '../utils/reportingPeriod';
import ErrorMessage from './ErrorMessage';

export const receiptTypes = {
  bill: 'Bill', expense: 'Expense', scheduled_payment: 'Scheduled payment', scheduled_transfer: 'Scheduled transfer',
} as const;
export const frequencies = {
  once: 'One-time', weekly: 'Recurring · Weekly', biweekly: 'Recurring · Every two weeks',
  monthly: 'Recurring · Monthly', quarterly: 'Recurring · Quarterly', yearly: 'Recurring · Yearly',
} as const;
export type ReceiptKind = keyof typeof receiptTypes;
type ScheduleKind = Exclude<ReceiptKind, 'expense'>;
export type Frequency = keyof typeof frequencies;
type CategoryKind = Exclude<FinanceCategoryKind, 'income'>;
export type ReceiptCategory = { category_kind: CategoryKind | null; category: string | null };
const noCategory: ReceiptCategory = { category_kind: null, category: null };
export type ReceiptClassification = ReceiptCategory & { kind: ReceiptKind; frequency: Frequency };
type ScheduleFormFields = ReceiptCategory & { kind: ScheduleKind; label: string; due_on: string; frequency: Frequency;
  amount: string | null; currency: string | null };
type Schedule = ScheduleFormFields & { id: string; last_completed_on: string | null; completed_at: string | null };
type ReceiptRule = ReceiptClassification & { id: string; label: string };
const path = '/finance-receipts';
const upcomingDays = 14;
const useOwner = () => useAuthStore(state => state.user?.id);
const schedulesKey = (owner: string | undefined) => ['finance-payment-schedules', owner] as const;
const rulesKey = (owner: string | undefined) => ['finance-receipt-rules', owner] as const;

export function useReceiptLayout() {
  const owner = useOwner();
  const key = owner ? `lifeos-receipt-layout:${owner}` : '';
  const [choice, setChoice] = useState<{ key: string; grid: boolean }>();
  const grid = choice?.key === key ? choice.grid : (() => {
    try { return !!key && window.localStorage.getItem(key) === 'grid'; } catch { return false; }
  })();
  const setGrid = (next: boolean) => {
    setChoice({ key, grid: next });
    try { if (key) window.localStorage.setItem(key, next ? 'grid' : 'list'); } catch { /* Keep this tab's choice. */ }
  };
  return { grid, setGrid };
}

function CategoryPicker({ kind, value, onChange }: {
  kind: ReceiptKind; value: ReceiptCategory; onChange: (value: ReceiptCategory) => void;
}) {
  const { labels, catalog } = useFinanceCategories();
  const kinds: CategoryKind[] = kind === 'scheduled_transfer' ? ['expense', 'savings', 'investment'] : ['expense'];
  const optionValue = (type: CategoryKind, name: string) => `${type}:${name}`;
  const selectValue = value.category_kind && value.category ? optionValue(value.category_kind, value.category) : '';
  return <>
    <label>Category
      <select value={selectValue} onChange={event => {
        const selected = event.target.value;
        const split = selected.indexOf(':');
        onChange(split < 0 ? noCategory : { category_kind: selected.slice(0, split) as CategoryKind, category: selected.slice(split + 1) });
      }}>
        <option value="">No category</option>
        {kinds.map(type => <optgroup key={type} label={type[0].toUpperCase() + type.slice(1)}>
          {labels(type).map(name => <option key={name} value={optionValue(type, name)}>{name}</option>)}
        </optgroup>)}
      </select>
    </label>
    {catalog.isError && <p className="finance-muted">Custom categories could not be loaded. <button type="button" onClick={() => void catalog.refetch()}>Retry</button></p>}
  </>;
}

function FrequencyPicker({ value, onChange }: { value: Frequency; onChange: (value: Frequency) => void }) {
  return <label>Frequency <select value={value} onChange={event => onChange(event.target.value as Frequency)}>
    {Object.entries(frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select></label>;
}

export function ClassifyReceipt({ draft, disabled, onSaved }: {
  draft: { id: string; review_kind?: ReceiptKind | null; review_frequency?: Frequency; review_category_kind?: CategoryKind | null;
    review_category?: string | null; can_remember?: boolean };
  disabled: boolean; onSaved: (kind: ReceiptKind, remembered: boolean) => void;
}) {
  const client = useQueryClient();
  const owner = useOwner();
  const [kind, setKind] = useState<ReceiptKind | ''>(draft.review_kind ?? '');
  const [frequency, setFrequency] = useState<Frequency>(draft.review_frequency ?? 'once');
  const [category, setCategory] = useState<ReceiptCategory>({ category_kind: draft.review_category_kind ?? null, category: draft.review_category ?? null });
  const [remember, setRemember] = useState(false);
  const save = useMutation({
    mutationFn: () => api.patch(`${path}/${draft.id}/classification`, { kind, frequency: kind === 'expense' ? 'once' : frequency, ...category, remember }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['finance-receipt-drafts', owner] }),
        client.invalidateQueries({ queryKey: rulesKey(owner) }),
      ]);
      if (kind) onSaved(kind, remember);
    },
  });
  return <form className="receipt-classification" onSubmit={event => { event.preventDefault(); if (kind) save.mutate(); }}>
    <fieldset disabled={disabled || save.isPending}>
      <legend>Classify this draft</legend>
      <div className="receipt-classification-fields">
        <label>Type <select value={kind} required onChange={event => {
          const type = event.target.value as ReceiptKind | '';
          setKind(type);
          if (type !== 'scheduled_transfer' && category.category_kind !== 'expense') setCategory(noCategory);
        }}>
          <option value="">Choose a type</option>
          {Object.entries(receiptTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {kind && <CategoryPicker kind={kind} value={category} onChange={setCategory} />}
        {kind && kind !== 'expense' && <FrequencyPicker value={frequency} onChange={setFrequency} />}
      </div>
      {draft.can_remember && <label className="receipt-rule-checkbox">
        <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
        Remember this type and category for matching notices
      </label>}
      <p className="finance-muted">{draft.can_remember
        ? 'New matches still need review. They use their own date and amount.'
        : 'This draft has no saved sender or recognizable pattern for a rule. You can still classify it.'}</p>
      <button type="submit" className="btn-primary" disabled={!kind}>{save.isPending ? 'Saving...' : 'Save & move for review'}</button>
    </fieldset>
    {save.isError && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

export function ReceiptRoutingRules() {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const key = rulesKey(useOwner());
  const rules = useQuery({ queryKey: key, enabled: open,
    queryFn: ({ signal }) => api.get<ReceiptRule[]>(`${path}/routing-rules`, { signal }).then(response => response.data) });
  const forget = useMutation({
    mutationFn: (id: string) => api.delete(`${path}/routing-rules/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Saved routing rules</summary>
    <p className="finance-muted">Forgetting a rule only affects future notices.</p>
    {rules.isLoading ? <p role="status">Loading rules...</p> : rules.isError ?
      <ErrorMessage message={financeErrorMessage(rules.error)} onRetry={() => void rules.refetch()} /> :
      rules.data?.length ? <ul className="receipt-draft-list">{rules.data.map(rule => <li key={rule.id} className="receipt-schedule-card">
        <strong>{rule.label}</strong>
        <p>{receiptTypes[rule.kind]}{rule.category && ` · ${rule.category}`}</p>
        <button type="button" className="btn-secondary" disabled={forget.isPending} aria-label={`Forget routing rule: ${rule.label}`}
          onClick={() => forget.mutate(rule.id)}>Forget rule</button>
      </li>)}</ul> : <p>No routing rules saved.</p>}
    {forget.isError && <ErrorMessage message={financeErrorMessage(forget.error)} />}
  </details>;
}

export function KeepReceiptSchedule({ draft, disabled, existingAccountReminder, onKept }: {
  draft: { id: string; merchant: string | null; receipt_date: string | null; amount: string | null; currency: string | null;
    review_kind?: ReceiptKind | null; review_frequency?: Frequency };
  disabled: boolean; existingAccountReminder?: boolean; onKept: (message: string) => void;
}) {
  const client = useQueryClient();
  const owner = useOwner();
  const [scheduleId, setScheduleId] = useState('');
  const ready = !!(draft.merchant?.trim() && draft.receipt_date && (!draft.amount || draft.currency));
  const matches = useQuery({
    queryKey: ['finance-receipt-drafts', owner, draft.id, 'schedule-matches', draft.merchant, draft.receipt_date, draft.amount, draft.currency, draft.review_kind],
    enabled: !disabled && ready,
    queryFn: ({ signal }) => api.get<Schedule[]>(`${path}/${draft.id}/schedule-matches`, { signal }).then(response => response.data),
  });
  const matched = matches.data?.find(item => item.id === scheduleId);
  const keep = useMutation({
    mutationFn: () => api.post(`${path}/${draft.id}/keep-schedule`, { ...(matched && { schedule_id: matched.id }) }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['finance-receipt-drafts', owner] }),
        client.invalidateQueries({ queryKey: schedulesKey(owner) }),
      ]);
      onKept(matched ? 'Notice kept with the existing schedule. Its date and amount were not changed.'
        : 'Schedule saved. Nothing was posted to Transactions.');
    },
    onError: () => { void matches.refetch(); },
  });
  return <section className="receipt-classification" aria-label="Keep as a schedule">
    <h4>Keep as a schedule</h4>
    <p className="finance-muted">{draft.review_frequency ? frequencies[draft.review_frequency] : 'One-time'}. Keeping a schedule does not post or move money.</p>
    {!ready ? <p>Confirm the name, date, and currency (if an amount is provided) before keeping this notice.</p> :
      disabled ? <p>Save draft corrections before keeping this notice.</p> :
      existingAccountReminder ? <p>This notice matches an existing account reminder. Review the saved reminder below to keep it without a duplicate.</p> :
      matches.isPending ? <p role="status">Checking saved schedules...</p> : matches.isError ?
        <ErrorMessage message={financeErrorMessage(matches.error)} onRetry={() => void matches.refetch()} /> :
      <>
        {!!matches.data.length && <label>Existing schedule
          <select value={scheduleId} disabled={keep.isPending} onChange={event => setScheduleId(event.target.value)}>
            <option value="">Choose the matching schedule</option>
            {matches.data.map(item => <option key={item.id} value={item.id}>{item.label} · {item.due_on} · {frequencies[item.frequency]}</option>)}
          </select>
        </label>}
        {matched && <p>This keeps the notice without changing the existing schedule or creating a duplicate.</p>}
        <button type="button" className="btn-primary" disabled={keep.isPending || matches.isFetching || (!!matches.data.length && !matched)}
          onClick={() => keep.mutate()}>{matched ? 'Keep with existing schedule' : 'Keep & confirm'}</button>
      </>}
    {keep.isError && <ErrorMessage message={financeErrorMessage(keep.error)} />}
  </section>;
}

function useSchedules() {
  return useQuery({
    queryKey: schedulesKey(useOwner()),
    queryFn: ({ signal }) => api.get<Schedule[]>(`${path}/schedules`, { signal }).then(response => {
      if (!Array.isArray(response.data)) throw new Error('Could not load the schedules.');
      return response.data;
    }),
  });
}

function scheduleStatus(date: string, today: string) {
  const remaining = daysFromReportingDate(date, today);
  if (remaining < 0) return 'Overdue · verify';
  if (remaining === 0) return 'Due today';
  if (remaining <= upcomingDays) return `Due in ${remaining} ${remaining === 1 ? 'day' : 'days'}`;
  return 'Scheduled';
}

function ScheduleForm({ mode, initial, onSave, onCancel, pending }: {
  mode: 'bill' | 'scheduled'; initial?: Schedule; onSave: (form: ScheduleFormFields) => void; onCancel: () => void; pending: boolean;
}) {
  const [form, setForm] = useState<ScheduleFormFields>(initial ? {
    kind: initial.kind, label: initial.label, due_on: initial.due_on, frequency: initial.frequency, amount: initial.amount,
    currency: initial.currency, category: initial.category, category_kind: initial.category_kind,
  } : { kind: mode === 'bill' ? 'bill' : 'scheduled_payment', label: '', due_on: '', frequency: 'once', amount: null, currency: 'USD', ...noCategory });
  return <form className="receipt-classification" onSubmit={event => { event.preventDefault(); onSave(form); }}>
    <fieldset disabled={pending}>
      <legend>{initial ? 'Edit schedule' : mode === 'bill' ? 'Add bill' : 'Add scheduled payment or transfer'}</legend>
      <div className="receipt-classification-fields">
        <label>Name <input required maxLength={200} value={form.label} onChange={event => setForm({ ...form, label: event.target.value })} /></label>
        {mode === 'scheduled' && <label>Type <select value={form.kind} onChange={event => setForm({ ...form,
          kind: event.target.value as ScheduleKind, ...(form.category_kind !== 'expense' ? noCategory : {}),
        })}>
          <option value="scheduled_payment">Scheduled payment</option><option value="scheduled_transfer">Scheduled transfer</option>
        </select></label>}
        <label>{mode === 'bill' ? 'Due date' : 'Scheduled date'} <input type="date" required value={form.due_on}
          onChange={event => setForm({ ...form, due_on: event.target.value })} /></label>
        <FrequencyPicker value={form.frequency} onChange={frequency => setForm({ ...form, frequency })} />
        <CategoryPicker kind={form.kind} value={form} onChange={category => setForm({ ...form, ...category })} />
        <label>Amount (optional) <input inputMode="decimal" maxLength={13} value={form.amount ?? ''}
          onChange={event => setForm({ ...form, amount: event.target.value || null })} /></label>
        <label>Currency <select required={!!form.amount} value={form.currency ?? ''} onChange={event => setForm({ ...form, currency: event.target.value || null })}>
          <option value="">Unknown</option>{financialCurrencies.map(currency => <option key={currency}>{currency}</option>)}
        </select></label>
      </div>
      <div className="finance-actions">
        <button type="submit" className="btn-primary">{pending ? 'Saving...' : 'Save schedule'}</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

function ScheduleDetails({ item, today }: { item: Schedule; today: string }) {
  return <>
    <div className="finance-panel-heading">
      <strong>{item.label}</strong><span className="finance-badge">{item.completed_at ? 'Completed' : scheduleStatus(item.due_on, today)}</span>
    </div>
    <p>{receiptTypes[item.kind]} · <time dateTime={item.due_on}>{item.due_on}</time> · {frequencies[item.frequency]}</p>
    <p>{item.amount && item.currency ? financeMoney(item.currency, item.amount) : 'Amount not set'}{item.category && ` · ${item.category}`}</p>
    {item.last_completed_on && !item.completed_at && <p className="finance-muted">Last completed occurrence: {item.last_completed_on}</p>}
  </>;
}

export function FinanceReceiptSchedules({ mode, today, grid }: { mode: 'bill' | 'scheduled'; today: string; grid: boolean }) {
  const query = useSchedules();
  const owner = useOwner();
  const client = useQueryClient();
  const [editing, setEditing] = useState<Schedule | 'new' | null>(null);
  const [archiving, setArchiving] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const refresh = () => client.invalidateQueries({ queryKey: schedulesKey(owner) });
  const save = useMutation({
    mutationFn: (form: ScheduleFormFields) => editing && editing !== 'new'
      ? api.put(`${path}/schedules/${editing.id}`, form) : api.post(`${path}/schedules`, form),
    onSuccess: async () => { setEditing(null); setMessage('Schedule saved. Nothing was posted to Transactions.'); await refresh(); },
  });
  const complete = useMutation({
    mutationFn: (item: Schedule) => api.post(`${path}/schedules/${item.id}/complete`, { due_on: item.due_on }),
    onSuccess: async (_, item) => {
      setMessage(item.frequency === 'once' ? 'Occurrence completed. Nothing was posted to Transactions.'
        : 'Occurrence completed and the next date was scheduled. Nothing was posted to Transactions.'); await refresh();
    },
    onError: () => { void refresh(); },
  });
  const archive = useMutation({
    mutationFn: (id: string) => api.delete(`${path}/schedules/${id}`),
    onSuccess: async () => { setArchiving(null); setMessage('Schedule archived. No transaction was changed.'); await refresh(); },
  });
  const error = save.error || complete.error || archive.error;
  const pending = save.isPending || complete.isPending || archive.isPending;
  const relevant = query.data?.filter(item => mode === 'bill' ? item.kind === 'bill' : item.kind !== 'bill') ?? [];
  const active = relevant.filter(item => !item.completed_at);
  const completed = relevant.filter(item => item.completed_at);
  const layout = `receipt-draft-list receipt-schedule-list${grid ? ' receipt-layout-grid' : ''}`;
  return <section className="finance-intake-card finance-receipt-queue" aria-label={mode === 'bill' ? 'Confirmed bills' : 'Confirmed scheduled payments and transfers'}>
    <div className="finance-panel-heading"><h3>Upcoming &amp; overdue</h3>
      {!editing && <button type="button" className="btn-secondary" disabled={pending} onClick={() => { save.reset(); setEditing('new'); }}>
        {mode === 'bill' ? 'Add bill' : 'Add schedule'}
      </button>}
    </div>
    <p className="finance-muted">Confirmed reminders only. Completing an occurrence does not change transactions or balances.</p>
    {message && <p role="status">{message}</p>}
    {editing && <ScheduleForm key={editing === 'new' ? 'new' : editing.id} mode={mode} initial={editing === 'new' ? undefined : editing}
      pending={pending} onSave={save.mutate} onCancel={() => { save.reset(); setEditing(null); }} />}
    {error && <ErrorMessage message={financeErrorMessage(error)} />}
    {query.isPending ? <p role="status">Loading schedules...</p> : query.isError ?
      <ErrorMessage message={financeErrorMessage(query.error)} onRetry={() => void query.refetch()} /> :
      active.length ? <ul className={layout}>{active.map(item => <li className="receipt-schedule-card" key={item.id}>
        <ScheduleDetails item={item} today={today} />
        <div className="finance-actions">
          {daysFromReportingDate(item.due_on, today) <= 0 && <button type="button" className="btn-primary" disabled={pending}
            onClick={() => complete.mutate(item)}>{item.kind === 'bill' ? 'Mark paid' : 'Mark completed'}</button>}
          <button type="button" className="btn-secondary" disabled={pending} onClick={() => { save.reset(); setEditing(item); }}>Edit schedule</button>
          {archiving === item.id ? <>
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => archive.mutate(item.id)}>Confirm archive</button>
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => setArchiving(null)}>Cancel archive</button>
          </> : <button type="button" className="btn-secondary" disabled={pending} onClick={() => setArchiving(item.id)}>Archive schedule</button>}
        </div>
      </li>)}</ul> : <p>No confirmed schedules yet.</p>}
    {completed.length > 0 && <details><summary>Completed ({completed.length})</summary>
      <ul className={layout}>{completed.map(item => <li className="receipt-schedule-card" key={item.id}><ScheduleDetails item={item} today={today} /></li>)}</ul>
    </details>}
  </section>;
}

export function UpcomingReceiptSchedules({ today, onOpen }: { today: string; onOpen: (kind: ScheduleKind) => void }) {
  const schedules = useSchedules();
  const { grid } = useReceiptLayout();
  const items = schedules.data?.filter(item => !item.completed_at && daysFromReportingDate(item.due_on, today) <= upcomingDays) ?? [];
  if (schedules.isError) return <ErrorMessage message="Could not check upcoming bills and schedules." onRetry={() => void schedules.refetch()} />;
  if (!items.length) return null;
  return <details className="finance-overview-payments">
    <summary><strong>Upcoming bills &amp; schedules ({items.length})</strong></summary>
    <p className="finance-muted">Next {upcomingDays} days and past dates to verify.</p>
    <ul className={`receipt-draft-list receipt-schedule-list${grid ? ' receipt-layout-grid' : ''}`}>{items.map(item => <li className="receipt-schedule-card" key={item.id}>
      <ScheduleDetails item={item} today={today} />
      <button type="button" className="btn-secondary" onClick={() => onOpen(item.kind)}>{item.kind === 'bill' ? 'Open Bills' : 'Open Scheduled Payments & Transfers'}</button>
    </li>)}</ul>
  </details>;
}
