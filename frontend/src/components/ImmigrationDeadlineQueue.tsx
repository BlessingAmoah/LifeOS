import { useState, type ReactNode } from 'react';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { statusExpirationWindow } from '../utils/immigrationStatus';
import { daysBetweenCalendarDates } from '../utils/reportingPeriod';
import ShortHelp from './ShortHelp';

type DeadlineScope = 'open' | 'overdue' | 'upcoming' | 'completed';
type DeadlineSource = 'manual' | 'status' | 'documents' | 'uploads';

const sourceLabels: Record<DeadlineSource, string> = {
  manual: 'Manual deadline',
  status: 'Status expiration',
  documents: 'Checklist expiration',
  uploads: 'Upload expiration',
};
const shortcuts = [['overdue', 'Overdue'], ['upcoming', 'Upcoming'], ['completed', 'Completed']] as const;

export type DeadlineQueueItem = {
  date: string;
  status: Exclude<DeadlineScope, 'open'>;
  source: DeadlineSource;
  searchText: string;
  critical: boolean;
  content: ReactNode;
};

export default function ImmigrationDeadlineQueue({ items, today, ready, linkedCompleted, linkedOverdue }: {
  items: DeadlineQueueItem[];
  today: string;
  ready: boolean;
  linkedCompleted: boolean;
  linkedOverdue: boolean;
}) {
  const userId = useAuthStore(auth => auth.user?.id);
  const layoutKey = userId ? `lifeos-immigration-deadlines-layout:${userId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [selectedScope, setScope] = useState<DeadlineScope>();
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [priority, setPriority] = useState('');
  const scope = selectedScope ?? (linkedCompleted ? 'completed' : linkedOverdue ? 'overdue' : 'open');
  const keyword = search.trim().toLowerCase();
  const filtered = !!(keyword || source || priority);
  const counts = { overdue: 0, upcoming: 0, completed: 0 };
  for (const item of items) counts[item.status]++;
  const matches = items.filter(item => (scope === 'open' ? item.status !== 'completed' : item.status === scope)
    && (!source || item.source === source) && (!priority || item.critical)
    && `${item.searchText} ${sourceLabels[item.source]}`.toLowerCase().includes(keyword));
  const upcoming = matches.filter(item => item.status === 'upcoming');
  const overdue = matches.filter(item => item.status === 'overdue');
  const completed = matches.filter(item => item.status === 'completed');
  const upcomingGroups = [
    { title: 'Today', items: upcoming.filter(item => item.date === today) },
    { title: 'Next 7 days', items: upcoming.filter(item => item.date > today && daysBetweenCalendarDates(item.date, today) <= 7) },
    { title: 'Later', items: upcoming.filter(item => daysBetweenCalendarDates(item.date, today) > 7) },
  ];
  const renderList = (rows: DeadlineQueueItem[]) => <div className="deadlines-list">{rows.map(item => item.content)}</div>;

  return <section className="immigration-deadline-workspace" aria-labelledby="deadline-queue-title" data-layout={layout}>
    <div className="deadline-shortcuts" role="group" aria-label="Deadline shortcuts">
      {shortcuts.map(([id, label]) => <button key={id} type="button" className="btn-secondary"
        aria-pressed={scope === id} aria-label={ready || counts[id] ? `${label} (${counts[id]})` : label} onClick={() => setScope(id)}>
        <strong aria-hidden="true">{ready || counts[id] ? counts[id] : '—'}</strong><span>{label}</span>
      </button>)}
    </div>
    <div className="deadline-queue">
      <header className="deadline-queue-bar">
        <div className="section-help">
          <h2 id="deadline-queue-title" tabIndex={-1}>Deadline queue</h2>
          <ShortHelp term="automatic expirations">{`Active status and saved document expirations appear within ${statusExpirationWindow} calendar days, including today. Edit or renew them at the source. Only manual deadlines can be marked complete here.`}</ShortHelp>
        </div>
        <div className="deadline-queue-bar">
          <button type="button" className={scope === 'open' ? 'btn-primary' : 'btn-secondary'} aria-pressed={scope === 'open'}
            onClick={() => setScope('open')}>All open</button>
          <div className="deadline-queue-bar" role="group" aria-label="Deadline layout">
            {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
              aria-pressed={layout === mode} onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>
              {mode === 'list' ? 'List' : 'Grid'}
            </button>)}
          </div>
        </div>
      </header>
      <div className="deadline-filters">
        <label htmlFor="deadline-search">Search deadlines
          <input id="deadline-search" type="search" value={search} placeholder="Search title or type" onChange={event => setSearch(event.target.value)} />
        </label>
        <label htmlFor="deadline-source"><span id="deadline-source-label">Source</span>
          <select id="deadline-source" aria-labelledby="deadline-source-label" value={source} onChange={event => setSource(event.target.value)}>
            <option value="">All sources</option>
            {Object.entries(sourceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label htmlFor="deadline-priority"><span id="deadline-priority-label">Priority</span>
          <select id="deadline-priority" aria-labelledby="deadline-priority-label" value={priority} onChange={event => setPriority(event.target.value)}>
            <option value="">Any priority</option>
            <option value="critical">Critical only</option>
          </select>
        </label>
      </div>
      <div className="deadline-queue-bar deadline-result-row">
        <p role="status">{ready || matches.length > 0 ? `${matches.length} ${matches.length === 1 ? 'deadline' : 'deadlines'} shown` : ''}</p>
        {(filtered || scope !== 'open') && <button type="button" className="btn-secondary" onClick={() => {
          setSearch(''); setSource(''); setPriority(''); setScope('open');
          document.getElementById('deadline-search')?.focus();
        }}>Clear filters</button>}
      </div>
      {overdue.length > 0 && <section className="deadline-group" aria-labelledby="overdue-deadlines">
        <h3 id="overdue-deadlines">Overdue ({overdue.length})</h3>
        {renderList(overdue)}
      </section>}
      {(scope === 'open' || scope === 'upcoming') && (upcoming.length > 0 || (ready && !filtered && overdue.length > 0)) &&
        <section className="deadline-group" aria-labelledby="upcoming-deadlines">
          <h3 id="upcoming-deadlines">Upcoming deadlines</h3>
          {upcomingGroups.map(group => group.items.length > 0 && <div className="deadline-subgroup" key={group.title}>
            <h4>{group.title} ({group.items.length})</h4>
            {renderList(group.items)}
          </div>)}
          {upcoming.length === 0 && <p>No upcoming deadlines.</p>}
        </section>}
      {completed.length > 0 && <section className="deadline-group" aria-labelledby="completed-deadlines">
        <h3 id="completed-deadlines">Completed ({completed.length})</h3>
        {renderList(completed)}
      </section>}
      {ready && matches.length === 0 && <p>{filtered ? 'No deadlines match these filters.' :
        scope === 'open' ? 'No open deadlines. Add a manual deadline to get started.' : `No ${scope} deadlines.`}</p>}
    </div>
  </section>;
}
