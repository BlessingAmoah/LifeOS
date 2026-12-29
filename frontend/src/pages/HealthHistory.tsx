import { useRef, useState } from 'react';
import { addDays, format, getDaysInMonth, parseISO } from 'date-fns';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import ConfirmationDialog from '../components/ConfirmationDialog';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import ExportButtons from '../components/ExportButtons';
import { HealthActionIcon } from '../components/HealthAction';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { exportHealthLogsToCSV, exportToPDF } from '../utils/exportUtils';
import type { HealthLog } from './Health';
import { formatWaterLiters, healthDate, healthMetrics, healthMood, HealthLogDetails } from './HealthLogDetails';

type Layout = 'list' | 'grid';
export const healthHistoryAddId = 'health-history-add';
export const healthHistoryTriggerId = (id: string) => `health-history-view-${id}`;
const healthHistoryMenuId = (id: string) => `health-history-menu-${id}`;
const healthHistoryFillId = (date: string) => `health-history-fill-${date}`;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const moodTones: Record<string, string> = {
  Happy: 'positive', Calm: 'positive', Excited: 'positive',
  Sad: 'caution', Anxious: 'caution', Tired: 'caution', Frustrated: 'caution',
};
const moodTone = (mood: string) => moodTones[mood] ?? 'info';
const isActive = (log: HealthLog) => !!(log.walked || log.gym || log.mobility || Number(log.exercise_minutes) > 0);
const average = (values: unknown[]) => {
  const numbers = values.filter(value => value != null && value !== '').map(Number).filter(Number.isFinite);
  return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null;
};
function LogAction({ icon, children, onClick, disabled }: {
  icon: 'edit' | 'delete'; children: string; onClick: () => void; disabled?: boolean;
}) {
  return <button type="button" className={`btn-secondary health-history-action${icon === 'delete' ? ' health-history-delete' : ''}`}
    disabled={disabled} onClick={onClick}><HealthActionIcon icon={icon} />{children}</button>;
}
const oneDecimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function monthStats(entries: HealthLog[]) {
  const sleep = average(entries.map(log => log.sleep_hours));
  const water = average(entries.map(log => log.water_liters));
  const active = entries.filter(isActive).length;
  const moods = new Map<string, number>();
  for (const log of entries) {
    const mood = healthMood(log.mood);
    if (mood) moods.set(mood, (moods.get(mood) ?? 0) + 1);
  }
  const [topMood] = [...moods].sort((a, b) => b[1] - a[1])[0] ?? [];
  return [
    sleep != null && ['Avg sleep', `${oneDecimal.format(sleep)} h`],
    water != null && ['Avg water', formatWaterLiters(oneDecimal.format(water))],
    active > 0 && ['Active', `${active} ${active === 1 ? 'day' : 'days'}`],
    topMood && ['Mostly', topMood],
  ].filter((stat): stat is [string, string] => !!stat);
}

export default function HealthHistory({ logs, year, ready, editing, saved, onOpen }: {
  logs: HealthLog[];
  year: number | null;
  ready: boolean;
  editing: boolean;
  saved: boolean;
  onOpen: (log?: HealthLog, triggerId?: string, date?: string) => void;
}) {
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-health-history-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [search, setSearch] = useState('');
  const [toDelete, setToDelete] = useState<HealthLog>();
  const [deleted, setDeleted] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const cache = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/health/${id}`),
    onSuccess: (_, id) => {
      const keys = year === null ? [['health']] : [['health'], ['health', year]];
      for (const key of keys) cache.setQueryData<HealthLog[]>(key, previous => previous?.filter(log => log.id !== id));
      void cache.invalidateQueries({ queryKey: ['health'] });
      void cache.invalidateQueries({ queryKey: ['health-goals'] });
      void cache.invalidateQueries({ queryKey: ['health-water-goals'] });
      setDeleted(true);
      resultsHeading.current?.focus();
    },
  });
  const today = format(new Date(), 'yyyy-MM-dd');
  const byDate = new Map(logs.map(log => [healthDate(log), log]));
  // Recent mode only loads the latest logs, so days before the oldest one are unknown.
  const knownFrom = year === null ? [...byDate.keys()].sort()[0] ?? today : `${year}-01-01`;
  const term = search.trim().toLowerCase();
  const visible = logs.filter(log => !term || [
    healthDate(log), format(parseISO(healthDate(log)), 'PPPP'), log.exercise, log.notes,
    log.nutrition_notes, log.mental_health_notes, healthMood(log.mood),
    log.walked ? 'Walk' : null, log.gym ? 'Gym' : null, log.mobility ? 'Stretch or mobility' : null,
  ].some(value => value?.toLowerCase().includes(term))).sort((a, b) => healthDate(b).localeCompare(healthDate(a)));
  const matched = new Set(visible.map(log => log.id));
  const months = new Map<string, HealthLog[]>();
  for (const log of visible) {
    const month = healthDate(log).slice(0, 7);
    const group = months.get(month);
    if (group) group.push(log);
    else months.set(month, [log]);
  }
  const busy = remove.isPending;
  const askDelete = (log: HealthLog) => { setDeleted(false); remove.reset(); setToDelete(log); };
  const viewLog = (log: HealthLog) => (close: () => void) => <>
    <HealthLogDetails log={log} />
    <div className="health-history-dialog-actions">
      <LogAction icon="edit" disabled={busy} onClick={() => {
        close();
        setDeleted(false);
        onOpen(log);
      }}>Edit log</LogAction>
      <LogAction icon="delete" disabled={busy} onClick={() => { close(); askDelete(log); }}>Delete log</LogAction>
    </div>
  </>;
  const fillDay = (date: string) => { setDeleted(false); onOpen(undefined, healthHistoryFillId(date), date); };
  const monthDays = (month: string) => Array.from({ length: getDaysInMonth(parseISO(`${month}-01`)) },
    (_, index) => format(addDays(parseISO(`${month}-01`), index), 'yyyy-MM-dd'));

  const listMonth = (month: string, entries: HealthLog[]) => {
    const missed = term ? [] : monthDays(month).filter(date => date >= knownFrom && date < today && !byDate.has(date));
    return <>
      <ul className="health-history-entries" role="list" aria-labelledby={`health-history-${month}`}>
        {entries.map(log => {
          const date = healthDate(log);
          const label = format(parseISO(date), 'PPPP');
          const mood = healthMood(log.mood);
          const readings = healthMetrics(log).filter(({ label, value }) => value != null && label !== 'Mood');
          const note = log.notes?.trim().split('\n')[0];
          return <li key={log.id} className="health-history-entry">
            <DetailPanel centered title={label} triggerClassName="health-history-date" triggerId={healthHistoryTriggerId(log.id)}
              trigger={<><span className="health-mood-label">View log for </span>{format(parseISO(date), 'EEEE, MMMM d')}
                <span className="health-mood-label">, {format(parseISO(date), 'yyyy')}</span></>}>
              {viewLog(log)}
            </DetailPanel>
            <div className="health-history-values">
              {readings.length > 0 ? <dl>{readings.map(({ label, value }) => <div key={label}
                className={label === 'Movement' ? 'health-history-movement' : undefined}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                : <p>No readings recorded</p>}
              {note && <p className="health-history-snippet">“{note}”</p>}
            </div>
            {mood ? <span className={`health-history-mood health-tone-${moodTone(mood)}`}>
              <span className="health-mood-label">Mood: </span>{mood}</span> : <span />}
            <DetailPanel title={`Log for ${label}`} triggerId={healthHistoryMenuId(log.id)} disabled={busy}
              triggerClassName="btn-secondary health-history-menu"
              trigger={<><span className="health-mood-label">Actions for {label}</span><span aria-hidden="true">⋯</span></>}>
              {close => <div className="health-history-dialog-actions">
                <LogAction icon="edit" onClick={() => {
                  close();
                  setDeleted(false);
                  onOpen(log, healthHistoryMenuId(log.id));
                }}>Edit log</LogAction>
                <LogAction icon="delete" onClick={() => { close(); askDelete(log); }}>Delete log</LogAction>
              </div>}
            </DetailPanel>
          </li>;
        })}
      </ul>
      {missed.length > 0 && <p className="health-history-missed">
        {missed.length} earlier {missed.length === 1 ? 'day' : 'days'} in {format(parseISO(`${month}-01`), 'MMMM')} not logged
        <button id={healthHistoryFillId(missed[missed.length - 1])} type="button" className="btn-link"
          onClick={() => fillDay(missed[missed.length - 1])}>
          Fill in {format(parseISO(missed[missed.length - 1]), 'MMM d')}
        </button>
      </p>}
    </>;
  };

  const calendarMonth = (month: string) => <>
    <div className="health-calendar-weekdays" aria-hidden="true">{weekdays.map(day => <span key={day}>{day}</span>)}</div>
    <ul className="health-calendar" role="list" aria-labelledby={`health-history-${month}`}>
      {monthDays(month).map((date, index) => {
        const parsed = parseISO(date);
        const log = byDate.get(date);
        const day = <><span className="health-calendar-weekday" aria-hidden="true">{format(parsed, 'EEE')}</span>
          <span className="health-calendar-number">{format(parsed, 'd')}</span></>;
        const style = index === 0 ? { gridColumnStart: (parsed.getDay() + 6) % 7 + 1 } : undefined;
        if (log && matched.has(log.id)) {
          const mood = healthMood(log.mood);
          const sleep = healthMetrics(log).find(metric => metric.label === 'Sleep')?.value;
          return <li key={date} style={style}>
            <DetailPanel centered title={format(parsed, 'PPPP')} triggerLabel={`View log for ${format(parsed, 'PPPP')}`}
              triggerId={healthHistoryTriggerId(log.id)}
              triggerClassName={`health-calendar-day${mood ? ` health-tone-${moodTone(mood)}` : ''}`}
              trigger={<span className="health-calendar-cell">
                {day}{sleep && <span>{sleep}</span>}{mood && <span className="health-calendar-mood">{mood}</span>}
              </span>}>
              {viewLog(log)}
            </DetailPanel>
          </li>;
        }
        if (!log && date >= knownFrom && date <= today) return <li key={date} style={style}>
          <button id={healthHistoryFillId(date)} type="button" className="health-calendar-day health-calendar-add"
            aria-label={`Log ${format(parsed, 'EEEE, MMMM d')}`} onClick={() => fillDay(date)}>
            {day}<span className="health-calendar-plus" aria-hidden="true">+ Log</span>
          </button>
        </li>;
        return <li key={date} style={style} className="health-calendar-day health-calendar-inert">
          {day}<span className="health-mood-label">{log ? ', not in search results' : date > today ? ', upcoming' : ', not loaded'}</span>
        </li>;
      })}
    </ul>
    <p className="health-history-missed">Select a day to view its log, or an empty day to fill it in.</p>
  </>;

  return <section className="health-history" aria-labelledby="health-history-results">
    <div className="health-history-panel health-history-toolbar">
      <div className="health-history-bar">
        <div className="health-history-title">
          <h2 id="health-history-results" ref={resultsHeading} tabIndex={-1}>Health logs</h2>
          {ready && !editing && <p role="status">{visible.length} {visible.length === 1 ? 'log' : 'logs'}</p>}
        </div>
        {ready && logs.length > 0 && <DetailPanel key={year} title="Export health logs" trigger="Export" centered>
          {() => <>
            <p>{year ? `Export period: ${year}` : 'Export period: Recent logs'}. The text search does not limit exports.</p>
            <div className="health-history-bar">
              <ExportButtons onCsv={() => exportHealthLogsToCSV(logs)}
                onPdf={() => exportToPDF('Health logs', logs.map(log => ({
                  ...log, movement: healthMetrics(log).find(metric => metric.label === 'Movement')?.value,
                })), [
                  { key: 'logged_on', label: 'Date' },
                  { key: 'sleep_hours', label: 'Sleep' },
                  { key: 'energy_level', label: 'Energy' },
                  { key: 'water_liters', label: 'Water (L)' },
                  { key: 'weight', label: 'Weight' },
                  { key: 'steps', label: 'Steps' },
                  { key: 'active_energy_kcal', label: 'Move (kcal)' },
                  { key: 'exercise_minutes', label: 'Exercise (min)' },
                  { key: 'stand_hours', label: 'Stand (h)' },
                  { key: 'healthy_meals_rating', label: 'Meals (1–5)' },
                  { key: 'movement', label: 'Movement' },
                ], 'health-logs-export', 'landscape')} />
            </div>
          </>}
        </DetailPanel>}
        <button id={healthHistoryAddId} type="button" className="btn-primary" disabled={!ready || editing}
          onClick={() => onOpen()}>Add past log</button>
      </div>
      <div className="health-history-filters">
        {!editing && <label className="health-history-search">Search loaded logs
          <input ref={searchInput} type="search" value={search} onChange={event => setSearch(event.target.value)}
            placeholder="Search dates, notes, or activity" />
        </label>}
        <HistoryYearPicker allYears="Recent logs" />
        {!editing && search && <button type="button" className="btn-secondary" onClick={() => {
          setSearch('');
          searchInput.current?.focus();
        }}>Clear search</button>}
        {ready && !editing && <div className="health-history-layout" role="group" aria-label="Health log layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" aria-pressed={mode === layout}
            onClick={() => {
              setLayout(mode);
              writeLocalWorkspace(layoutKey, mode);
            }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>}
      </div>
    </div>
    {ready && !editing && <>
      {visible.length === 0 && <p className="health-history-empty">{logs.length > 0 ? 'No logs match this search.'
        : year === null ? 'No health logs yet.' : `No health logs for ${year}.`}</p>}
      {remove.isError && <ErrorMessage message="Could not delete the health log. Try again." />}
      {Array.from(months, ([month, entries]) => <div className="health-history-panel health-history-month" key={month}>
        <div className="health-history-month-heading">
          <h3 id={`health-history-${month}`}>{format(parseISO(`${month}-01`), 'MMMM yyyy')}</h3>
          <p>{entries.length} {entries.length === 1 ? 'log' : 'logs'}</p>
          <p className="health-history-stats">{monthStats(entries).map(([label, value]) => <span key={label}>
            {label} <b>{value}</b></span>)}</p>
        </div>
        {layout === 'list' ? listMonth(month, entries) : calendarMonth(month)}
      </div>)}
      <div role="status">{deleted ? 'Health log deleted.' : saved ? 'Health log saved.' : ''}</div>
    </>}
    {toDelete && <ConfirmationDialog title={`Delete log for ${format(parseISO(healthDate(toDelete)), 'PPPP')}?`}
      consequence="This log will be removed and tracked progress will recalculate. Your goals will stay."
      confirmLabel="Delete log" confirmIcon={<HealthActionIcon icon="delete" />} onCancel={() => setToDelete(undefined)}
      onConfirm={() => { remove.mutate(toDelete.id); setToDelete(undefined); }} />}
  </section>;
}
