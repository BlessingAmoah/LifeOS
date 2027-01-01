import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeCents, financeErrorMessage } from '../utils/finance';
import { formatDateRange } from '../utils/dateRange';
import type { Entry, Tracker, TrackerRow } from '../utils/budgetWorkspace';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import { workspaceApi } from './BudgetWorkspaceColumns';
import './BudgetContributions.css';

type Row = TrackerRow & { key: string; months: (bigint | undefined)[]; total: bigint | undefined };
export type ContributionTools = {
  tracker: Tracker;
  money: (value: bigint) => string;
  records: Map<string, Entry[]>;
  label: (row: TrackerRow) => string;
  edit: (entry: Entry, close: () => void) => ReactNode;
  add: (row: TrackerRow, date: string, close: () => void) => ReactNode;
  fields: (entry: Entry) => ReactNode;
  today: string;
};

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const phoneQuery = '(max-width: 768px)';
export const contributionDate = (date: string) => formatDateRange(date, date);
const kindLabel = (entry: Entry) => entry.kind === 'withdrawal' ? 'Withdrawal' : 'Contribution';
const byDate = (a: Entry, b: Entry) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(phoneQuery).matches);
  useEffect(() => {
    const media = window.matchMedia(phoneQuery);
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return phone;
}

function ContributionActions({ entry, row, tools }: { entry: Entry; row: TrackerRow; tools: ContributionTools }) {
  const kind = kindLabel(entry).toLowerCase();
  const name = `${kindLabel(entry)} on ${contributionDate(entry.date)} for ${tools.label(row)}`;
  return <CardActions name={name}>{close => <EntryActions entry={entry} tools={tools} kind={kind} name={name} close={close} />}</CardActions>;
}

function EntryActions({ entry, tools, kind, name, close }: {
  entry: Entry; tools: ContributionTools; kind: string; name: string; close: () => void;
}) {
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.delete(`${workspaceApi}/entries/${tools.tracker}/${entry.id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['budget-workspace', 'entries', tools.tracker] }),
  });
  if (editing) return <div className="budget-contribution-edit">
    {tools.edit(entry, close)}
    <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>Back</button>
  </div>;
  return <>
    <p className="budget-contribution-summary">{contributionDate(entry.date)} · {tools.money(financeCents(entry.amount))}</p>
    <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => setEditing(true)}>Edit {kind}</button>
    <ConfirmButton className="btn-secondary" confirmationTitle={`Delete ${name}?`}
      consequence="This removes the tracker record, not any bank transaction." confirmLabel={`Delete ${kind}`}
      disabled={remove.isPending} onConfirm={() => remove.mutate()}>Delete {kind}</ConfirmButton>
    {tools.fields(entry)}
    {remove.error && <ErrorMessage message={financeErrorMessage(remove.error)} />}
  </>;
}

function ContributionItem({ entry, row, tools }: { entry: Entry; row: TrackerRow; tools: ContributionTools }) {
  const amount = financeCents(entry.amount);
  return <li className="budget-contribution-item">
    <time dateTime={entry.date}>{contributionDate(entry.date)}</time>
    <span className="budget-contribution-kind">{kindLabel(entry)}</span>
    <strong className="budget-contribution-amount" data-withdrawal={entry.kind === 'withdrawal'}>
      {entry.kind === 'withdrawal' ? `−${tools.money(amount)}` : tools.money(amount)}</strong>
    <ContributionActions entry={entry} row={row} tools={tools} />
  </li>;
}

function MonthPopover({ row, month, year, tools, className, children }: {
  row: Row; month: number; year: string; tools: ContributionTools; className: string; children: ReactNode;
}) {
  const phone = usePhone();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>();
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const items = (tools.records.get(row.key) ?? []).filter(entry => entry.date.startsWith(monthKey)).sort(byDate);
  const contributed = row.months[month];
  const withdrawn = items.filter(entry => entry.kind === 'withdrawal').reduce((sum, entry) => sum + financeCents(entry.amount), 0n);
  const title = `${tools.label(row)} · ${longMonths[month]} ${year}`;
  const addDate = tools.today.startsWith(monthKey) ? tools.today : `${monthKey}-01`;
  useLayoutEffect(() => {
    if (!open || phone || !dialog.current || !trigger.current) return;
    const cell = trigger.current.getBoundingClientRect();
    const box = dialog.current.getBoundingClientRect();
    const left = Math.min(Math.max(8, cell.right - box.width), window.innerWidth - box.width - 8);
    const below = cell.bottom + 4;
    const top = below + box.height > window.innerHeight - 8 ? Math.max(8, cell.top - box.height - 4) : below;
    setPosition({ '--popover-left': `${left}px`, '--popover-top': `${top}px` } as CSSProperties);
  }, [open, phone, items.length]);
  const close = () => dialog.current?.close();
  const amountText = contributed === undefined ? 'no contributions' : tools.money(contributed);
  return <>
    <button ref={trigger} type="button" className={className} aria-haspopup="dialog" aria-expanded={open}
      aria-label={`${tools.label(row)}, ${longMonths[month]} ${year}: ${amountText}${items.length ? `, ${items.length} ${items.length === 1 ? 'entry' : 'entries'}` : ''}`}
      onClick={() => {
        setPosition(undefined);
        dialog.current?.showModal();
        setOpen(true);
      }}>{children}</button>
    <dialog ref={dialog} className={`detail-panel budget-month-popover${phone ? '' : ' budget-month-popover-floating'}`}
      aria-label={title} style={position}
      onClose={event => { if (event.target === event.currentTarget) setOpen(false); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <header className="detail-panel-heading">
        <h3>{title}</h3>
        <button type="button" className="btn-secondary" onClick={close}>Close</button>
      </header>
      {open && <div className="detail-panel-content">
        {items.length ? <ul className="budget-contribution-list" role="list">
          {items.map(entry => <ContributionItem key={entry.id} entry={entry} row={row} tools={tools} />)}
        </ul> : <p>No contributions or withdrawals this month.</p>}
        <div className="budget-month-popover-footer">
          <p><strong>Contributed {tools.money(contributed ?? 0n)}</strong>{withdrawn > 0n && <> · Withdrawn {tools.money(withdrawn)}</>}</p>
          <DetailPanel title={`Add contribution for ${row.category}`} trigger={`+ Add for ${monthNames[month]}`} triggerClassName="btn-primary"
            triggerLabel={`Add contribution for ${tools.label(row)} in ${longMonths[month]} ${year}`}>
            {closeAdd => tools.add(row, addDate, closeAdd)}
          </DetailPanel>
        </div>
      </div>}
    </dialog>
  </>;
}

const monthCell = (row: Row, index: number, tools: ContributionTools) => row.months[index] === undefined ? '—' : tools.money(row.months[index]!);

export function AnnualContributions({ rows, year, tools, title, totalLabel, total, columns, rowActions }: {
  rows: Row[]; year: string; tools: ContributionTools; title: string; totalLabel: string; total: bigint;
  columns: { heads: ReactNode; count: number; cells: (row: Row) => ReactNode; fields: (row: Row) => ReactNode };
  rowActions: (row: Row) => ReactNode;
}) {
  const phone = usePhone();
  const count = (row: Row, index: number) => (tools.records.get(row.key) ?? [])
    .filter(entry => entry.date.startsWith(`${year}-${String(index + 1).padStart(2, '0')}`)).length;
  if (phone) return <ul className="budget-month-cards" role="list" aria-label={`${title} by month`}>
    {rows.map(row => <li key={row.key} className="budget-month-card">
      <div className="budget-month-card-heading">
        <div><strong>{row.category}</strong>{row.account && <span>{row.account}</span>}</div>
        <strong>{row.total === undefined ? '—' : tools.money(row.total)}</strong>
        {rowActions(row)}
      </div>
      <div className="budget-month-grid-4">
        {monthNames.map((month, index) => <MonthPopover key={month} row={row} month={index} year={year} tools={tools}
          className="budget-month-cell" ><small>{month}</small><span>{monthCell(row, index, tools)}</span></MonthPopover>)}
      </div>
      {columns.fields(row)}
    </li>)}
  </ul>;
  return <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label={`${title} by month`}>
    <table className="budget-tracker-table budget-annual-tracker budget-contribution-actions">
      <thead><tr><th scope="col">Target</th>{monthNames.map(month => <th key={month} scope="col">{month}</th>)}
        <th scope="col">{totalLabel}</th>{columns.heads}<th scope="col">Actions</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>
        <th scope="row">{row.category}{row.account && <small>{row.account}</small>}</th>
        {monthNames.map((month, index) => <td key={month}>
          <MonthPopover row={row} month={index} year={year} tools={tools} className="budget-month-cell">
            {monthCell(row, index, tools)}{count(row, index) > 1 && <small>{count(row, index)} entries</small>}
          </MonthPopover>
        </td>)}
        <td><strong>{row.total === undefined ? '—' : tools.money(row.total)}</strong></td>
        {columns.cells(row)}<td>{rowActions(row)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Total</th>{monthNames.map((month, index) => <td key={month}>
        {tools.money(rows.reduce((sum, row) => sum + (row.months[index] ?? 0n), 0n))}</td>)}<td>{tools.money(total)}</td>
        {Array.from({ length: columns.count }, (_, index) => <td key={index} />)}<td /></tr></tfoot>
    </table>
  </div>;
}

export function ContributionsByTarget({ rows, tools }: { rows: Row[]; tools: ContributionTools }) {
  const listed = rows.filter(row => tools.records.get(row.key)?.length);
  if (!listed.length) return null;
  return <section className="budget-contributions-by-target" aria-labelledby={`${tools.tracker}-by-target`}>
    <h3 id={`${tools.tracker}-by-target`}>Contributions by target</h3>
    {listed.map((row, index) => <TargetContributions key={row.key} row={row} tools={tools} open={index === 0} />)}
  </section>;
}

function TargetContributions({ row, tools, open }: { row: Row; tools: ContributionTools; open: boolean }) {
  const [all, setAll] = useState(false);
  const items = [...(tools.records.get(row.key) ?? [])].sort(byDate).reverse();
  const withdrawn = items.filter(entry => entry.kind === 'withdrawal').reduce((sum, entry) => sum + financeCents(entry.amount), 0n);
  const shown = all ? items : items.slice(0, 6);
  return <details className="budget-target-contributions" open={open}>
    <summary><strong>{tools.label(row)}</strong>
      <span>{items.length} {items.length === 1 ? 'entry' : 'entries'} · Contributed {tools.money(row.total ?? 0n)}
        {withdrawn > 0n && ` · Withdrawn ${tools.money(withdrawn)}`}</span></summary>
    <ul className="budget-contribution-list" role="list" aria-label={`Contributions for ${tools.label(row)}`}>
      {shown.map(entry => <ContributionItem key={entry.id} entry={entry} row={row} tools={tools} />)}
    </ul>
    {items.length > shown.length && <button type="button" className="btn-secondary" onClick={() => setAll(true)}>
      Show all {items.length}</button>}
  </details>;
}
