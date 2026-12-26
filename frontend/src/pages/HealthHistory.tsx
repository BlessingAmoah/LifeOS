import { useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import ConfirmationDialog from '../components/ConfirmationDialog';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import ExportButtons from '../components/ExportButtons';
import HealthAction, { HealthActionIcon } from '../components/HealthAction';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { exportHealthLogsToCSV, exportToPDF } from '../utils/exportUtils';
import type { HealthLog } from './Health';
import { healthDate, healthMetrics, healthMood, HealthLogDetails } from './HealthLogDetails';

type Layout = 'list' | 'grid';
export const healthHistoryAddId = 'health-history-add';
export const healthHistoryTriggerId = (id: string) => `health-history-view-${id}`;
const healthHistoryEditId = (id: string) => `health-history-edit-${id}`;
const historyReadings = ['Sleep', 'Steps', 'Water', 'Healthy meals'] as const;

export default function HealthHistory({ logs, year, ready, editing, saved, onOpen }: {
  logs: HealthLog[];
  year: number | null;
  ready: boolean;
  editing: boolean;
  saved: boolean;
  onOpen: (log?: HealthLog, triggerId?: string) => void;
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
  const term = search.trim().toLowerCase();
  const visible = logs.filter(log => !term || [
    healthDate(log), format(parseISO(healthDate(log)), 'PPPP'), log.exercise, log.notes,
    log.nutrition_notes, log.mental_health_notes, healthMood(log.mood),
    log.walked ? 'Walk' : null, log.gym ? 'Gym' : null, log.mobility ? 'Stretch or mobility' : null,
  ].some(value => value?.toLowerCase().includes(term))).sort((a, b) => healthDate(b).localeCompare(healthDate(a)));
  const months = new Map<string, HealthLog[]>();
  for (const log of visible) {
    const month = healthDate(log).slice(0, 7);
    const group = months.get(month);
    if (group) group.push(log);
    else months.set(month, [log]);
  }

  return <div className="health-history">
    <section className="health-history-panel" aria-labelledby="health-history-title">
      <div className="health-history-bar">
        <h2 id="health-history-title">History</h2>
        <div className="health-history-bar">
          {ready && logs.length > 0 && <DetailPanel key={year} title="Export health logs" trigger="Export" centered>
            {() => <>
              <p>{year ? `Export period: ${year}` : 'Export period: Recent logs'}. The text search does not limit exports.</p>
              <div className="health-history-bar">
                <ExportButtons onCsv={() => exportHealthLogsToCSV(logs)}
                  onPdf={() => exportToPDF('Health Logs', logs.map(log => ({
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
      </div>
    </section>
    {ready && !editing && <section className="health-history-panel" aria-labelledby="health-history-results">
      <div className="health-history-bar">
        <div><h2 id="health-history-results" ref={resultsHeading} tabIndex={-1}>Health logs</h2>
          <p role="status">{visible.length} {visible.length === 1 ? 'log' : 'logs'}</p>
        </div>
        <div className="health-history-bar" role="group" aria-label="Health log layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
            aria-pressed={mode === layout} onClick={() => {
              setLayout(mode);
              writeLocalWorkspace(layoutKey, mode);
            }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
      </div>
      {visible.length === 0 && <p className="health-history-empty">{logs.length > 0 ? 'No logs match this search.'
        : year === null ? 'No health logs yet.' : `No health logs for ${year}.`}</p>}
      {remove.isError && <ErrorMessage message="Could not delete the health log. Try again." />}
      {Array.from(months, ([month, entries]) => <div className="health-history-month" key={month}>
        <h3 id={`health-history-${month}`}>{format(parseISO(`${month}-01`), 'MMMM yyyy')}</h3>
        <ul className={`health-history-list health-history-list-${layout}${layout === 'grid' ? ' health-card-grid' : ''}`}
          role="list" aria-labelledby={`health-history-${month}`}>
          {entries.map(log => {
            const date = healthDate(log);
            const label = format(parseISO(date), 'PPPP');
            const mood = healthMood(log.mood);
            const readings = new Map(healthMetrics(log).map(({ label, value }) => [label, value]));
            return <li key={log.id} className="health-history-row">
              <div className="health-card-heading">
                <time dateTime={date}>{format(parseISO(date), 'EEE, MMM d')}</time>
                {mood && <span className="health-history-mood"><span className="health-mood-label">Mood: </span>{mood}</span>}
              </div>
              <dl className="health-history-readings">
                {historyReadings.map(metric => {
                  const reading = readings.get(metric);
                  return <div key={metric}><dt>{metric}</dt><dd data-missing={reading == null || undefined}>
                    {reading ?? (metric === 'Healthy meals' ? 'Not rated' : 'Not logged')}
                  </dd></div>;
                })}
              </dl>
              <div className="health-card-actions">
                <DetailPanel centered title={label} trigger={<HealthActionIcon icon="view" />} triggerLabel={`View log for ${label}`}
                  triggerClassName="btn-secondary health-icon-action"
                  triggerId={healthHistoryTriggerId(log.id)}>
                  {close => <>
                    <HealthLogDetails log={log} />
                    <HealthAction icon="edit" label="Edit log" disabled={remove.isPending} onClick={() => {
                      close();
                      setDeleted(false);
                      onOpen(log);
                    }} />
                  </>}
                </DetailPanel>
                <HealthAction id={healthHistoryEditId(log.id)} icon="edit" label={`Edit log for ${label}`} disabled={remove.isPending}
                  onClick={() => { setDeleted(false); onOpen(log, healthHistoryEditId(log.id)); }} />
                <HealthAction icon="delete" label={`Delete log for ${label}`} className="btn-danger" disabled={remove.isPending}
                  onClick={() => { setDeleted(false); remove.reset(); setToDelete(log); }} />
              </div>
            </li>;
          })}
        </ul>
      </div>)}
      <div role="status">{deleted ? 'Health log deleted.' : saved ? 'Health log saved.' : ''}</div>
    </section>}
    {toDelete && <ConfirmationDialog title={`Delete log for ${format(parseISO(healthDate(toDelete)), 'PPPP')}?`}
      consequence="This log will be removed and tracked progress will recalculate. Your goals will stay."
      confirmLabel="Delete log" confirmIcon={<HealthActionIcon icon="delete" />} onCancel={() => setToDelete(undefined)}
      onConfirm={() => { remove.mutate(toDelete.id); setToDelete(undefined); }} />}
  </div>;
}
