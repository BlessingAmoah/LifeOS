import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { daysFromReportingDate } from '../utils/reportingPeriod';
import { isInHistoryYear } from '../utils/history';
import { getImmigrationStatus, statusDate, type TimelineDates } from '../utils/immigrationStatus';
import HistoryYearPicker from './HistoryYearPicker';
import DetailPanel from './DetailPanel';
import CardActions from './CardActions';
import ConfirmationDialog from './ConfirmationDialog';
import ShortHelp from './ShortHelp';
import LoadingSpinner from './LoadingSpinner';

export type StatusRecord = TimelineDates & { notes: string | null };
const filters = [['all', 'All records'], ['active', 'Active'], ['pending', 'Pending'], ['history', 'History']] as const;
const recordId = (id: string) => `immigration-status-record-${id}`;
const recordsTitleId = 'immigration-status-records';
const focusLinked = (element: HTMLLIElement | null) => element?.focus();

type DeleteImpact = { path_deadlines: number; kept_deadlines: number };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

// Deleting a case removes the deadlines its paths created; the ⓘ says how many before the user confirms.
function DeleteStatusButton({ record, disabled, onConfirm }: { record: StatusRecord; disabled: boolean; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  const impact = useQuery({ queryKey: ['status-timeline', record.id, 'delete-impact'], enabled: open, gcTime: 0, staleTime: 0,
    queryFn: ({ signal }) => api.get<DeleteImpact>(`/status-timeline/${record.id}/delete-impact`, { signal }).then(response => response.data) });
  const details = impact.data ? [
    impact.data.path_deadlines ? `Also deletes ${plural(impact.data.path_deadlines, 'path deadline')} and their reminders.` : '',
    impact.data.kept_deadlines ? `${plural(impact.data.kept_deadlines, 'deadline')} you linked yourself ${impact.data.kept_deadlines === 1 ? 'is' : 'are'} kept.` : '',
  ].filter(Boolean).join(' ') : impact.isError ? 'Could not check which deadlines are linked to this entry.' : 'Checking linked deadlines…';
  return <>
    <button type="button" className="btn-secondary" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>Delete</button>
    {open && <ConfirmationDialog title={`Delete status entry "${record.case_type}"?`} confirmLabel="Delete status entry"
      confirmDisabled={impact.isPending}
      help={<ShortHelp term="deleting this entry">{`Permanently removes the entry and its status expiration reminder. ${details}`}</ShortHelp>}
      onCancel={() => setOpen(false)} onConfirm={() => { setOpen(false); onConfirm(); }} />}
  </>;
}

export function focusImmigrationStatus(id?: string) {
  const record = id ? document.getElementById(recordId(id)) : null;
  (record ?? document.getElementById(recordsTitleId))?.focus();
}

export default function ImmigrationStatusTimeline({ records, today, year, highlightedId, loading, ready, error, calendarLabel,
  add, edit, remove, deleting }: {
  records: readonly StatusRecord[];
  today: string;
  year: number | null;
  highlightedId: string | null;
  loading: boolean;
  ready: boolean;
  error: ReactNode;
  calendarLabel: (date: string) => string;
  add: (trigger: HTMLButtonElement) => void;
  edit: (record: StatusRecord, trigger: HTMLElement | null, expiry?: boolean) => void;
  remove: (id: string) => void;
  deleting: boolean;
}) {
  const userId = useAuthStore(auth => auth.user?.id);
  const layoutKey = userId ? `lifeos-immigration-status-layout:${userId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [filter, setFilter] = useState<typeof filters[number][0]>('all');
  const [search, setSearch] = useState('');
  const { active, pending, expirations } = getImmigrationStatus(records, today);
  const activeIds = new Set(active.map(record => record.id));
  const pendingIds = new Set(pending.map(record => record.id));
  const expiryDates = new Map(expirations.map(expiration => [expiration.status.id, expiration.date]));
  const ordered = [...records].sort((a, b) => statusDate(b.start_date).localeCompare(statusDate(a.start_date))
    || a.case_type.localeCompare(b.case_type) || a.id.localeCompare(b.id));
  const keyword = search.trim().toLowerCase();
  const matches = ordered.filter(record => {
    const type = activeIds.has(record.id) ? 'active' : pendingIds.has(record.id) ? 'pending' : 'history';
    return (filter === 'all' || filter === type) && `${record.case_type} ${record.current_status}`.toLowerCase().includes(keyword)
      && (type !== 'history' || record.id === highlightedId || isInHistoryYear(year, record.start_date)
        || (!!record.end_date && isInHistoryYear(year, record.end_date)));
  });
  const expiryLabel = (record: StatusRecord) => {
    const date = expiryDates.get(record.id);
    if (!date) return null;
    const days = daysFromReportingDate(date, today);
    return days === 0 ? 'Expires today' : `Expires in ${days} ${days === 1 ? 'day' : 'days'}`;
  };
  const date = (value: string) => <time dateTime={statusDate(value)}>{calendarLabel(statusDate(value))}</time>;
  const dateRange = (record: StatusRecord) => <>{date(record.start_date)}
    {record.end_date ? <> to {date(record.end_date)}</> : ' · No end date recorded'}</>;
  const metadata = (record: StatusRecord, section: 'current' | 'pending' | 'records') => (
    <div className="status-timeline-meta">
      <p className="status-timeline-badge">Status: {record.current_status}</p>
      <p className="deadline-meta">{section === 'current'
        ? record.end_date ? <>Valid through {date(record.end_date)}</> : 'No end date recorded'
        : section === 'pending' ? <>Started {date(record.start_date)}{record.end_date && <> · Ends {date(record.end_date)}</>}</>
        : dateRange(record)}</p>
      {expiryLabel(record) && <strong className="status-timeline-expiry">{expiryLabel(record)}</strong>}
    </div>
  );
  const renderRecord = (record: StatusRecord, section: 'current' | 'pending' | 'records') => {
    const actionsId = `immigration-status-${section}-actions-${record.id}`;
    const highlighted = section === 'records' && record.id === highlightedId;
    return <li key={record.id} id={section === 'records' ? recordId(record.id) : undefined}
      className="status-card" tabIndex={section === 'records' ? -1 : undefined} data-highlighted={highlighted || undefined}
      ref={highlighted ? focusLinked : undefined}>
      <h3>{record.case_type}</h3>
      {metadata(record, section)}
      <div className="daily-actions">
      <DetailPanel title={record.case_type} trigger="Details" triggerLabel={`Details: ${record.case_type}`}>
        {() => <>
          {metadata(record, 'records')}
          <div><h4>Notes</h4><p className="status-timeline-notes">{record.notes || 'No notes recorded.'}</p></div>
        </>}
      </DetailPanel>
      <CardActions name={record.case_type} triggerId={actionsId}>
        {close => <>
          <button type="button" className="btn-secondary" disabled={!ready || deleting} onClick={() => {
            close();
            edit(record, document.getElementById(actionsId));
          }}>Edit status</button>
          {section === 'current' && expiryDates.has(record.id) && <button type="button" className="btn-secondary"
            disabled={!ready || deleting} onClick={() => {
              close();
              edit(record, document.getElementById(actionsId), true);
            }}>Edit expiry date</button>}
          <DeleteStatusButton record={record} disabled={!ready || deleting} onConfirm={() => { close(); remove(record.id); }} />
        </>}
      </CardActions>
      </div>
    </li>;
  };
  const spotlight = (id: 'current' | 'pending', title: string, items: StatusRecord[], empty: string) => (
    <section className={`status-timeline-spotlight status-timeline-${id}`} aria-labelledby={`immigration-status-${id}`}>
      <h2 id={`immigration-status-${id}`}>{title}</h2>
      {items.length > 0 ? <ul role="list">{items.map(record => renderRecord(record, id))}</ul> : ready && <p>{empty}</p>}
    </section>
  );

  return <div className="immigration-status-workspace">
    <header className="status-timeline-bar">
      <div><h2>Status timeline</h2><p className="deadline-meta">See what is active, what’s pending, and how your status has changed.</p></div>
      {ready && <button type="button" className="btn-primary" onClick={event => add(event.currentTarget)}>Add status</button>}
    </header>
    {error}
    {loading && <LoadingSpinner message="Loading status timeline..." size="small" />}
    {(ready || records.length > 0) && <>
      <div className="status-timeline-spotlights">
        {spotlight('current', 'Current status', ordered.filter(record => activeIds.has(record.id)), 'No active status recorded.')}
        {spotlight('pending', 'Pending cases', ordered.filter(record => pendingIds.has(record.id)), 'No pending cases recorded.')}
      </div>
      <section className="status-timeline-workbench" aria-labelledby={recordsTitleId}>
        <div className="status-timeline-bar">
          <h2 id={recordsTitleId} tabIndex={-1}>Status records</h2>
          <HistoryYearPicker label="History year" />
        </div>
        <p className="deadline-meta">The year filter applies to history. Current status and pending cases stay visible.</p>
        <label className="status-timeline-search">Search records
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by case type or status" />
        </label>
        <div className="status-timeline-bar">
          <div className="daily-actions" role="group" aria-label="Record filter">
            {filters.map(([id, label]) => <button key={id} type="button" className={filter === id ? 'btn-primary' : 'btn-secondary'}
              aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
          </div>
          <div className="daily-actions" role="group" aria-label="Record layout">
            {(['list', 'grid'] as const).map(mode => <button key={mode} type="button"
              className={layout === mode ? 'btn-primary' : 'btn-secondary'} aria-pressed={layout === mode}
              onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>
              {mode === 'list' ? 'List' : 'Grid'}
            </button>)}
          </div>
        </div>
        {ready && highlightedId && !records.some(record => record.id === highlightedId) && <p role="status">This status record is no longer available.</p>}
        <p className="deadline-meta" role="status">{matches.length > 0
          ? `${matches.length} ${matches.length === 1 ? 'record' : 'records'}`
          : ready ? records.length ? 'No records match these filters.' : 'No status timeline entries yet' : null}</p>
        {matches.length > 0 && <ul className="status-timeline-list" data-layout={layout} role="list">
          {matches.map(record => renderRecord(record, 'records'))}
        </ul>}
      </section>
    </>}
  </div>;
}
