import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { graceEntryDate, gracePillarLabel } from '../utils/graceEntries';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';

export type GraceEntry = { id: string; pillar: string; title: string; description: string; created_at?: string };
const layouts = ['list', 'grid'] as const;

export default function DashboardGrace({ entries, year, path, userId }: {
  entries: UseQueryResult<GraceEntry[]>; year: number | null;
  path: { pathname: string; search: string }; userId?: string;
}) {
  const key = userId ? `lifeos-home-grace-layout:${userId}` : null;
  const [layout, setLayout] = useState<(typeof layouts)[number]>(() => readLocalWorkspace<string>(key, 'list') === 'grid' ? 'grid' : 'list');
  const recent = entries.data?.slice(0, 3) ?? [];
  return <section className="recent-evidence dashboard-grace-panel" aria-labelledby="dashboard-grace-title">
    <header className="dashboard-grace-heading">
      <h2 id="dashboard-grace-title">Grace Log{year === null ? '' : ` · ${year}`}</h2>
      {!!recent.length && <div className="dashboard-grace-layout" role="group" aria-label="Home Grace Log layout">
        {layouts.map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
          aria-controls="dashboard-grace-entries" onClick={() => {
            setLayout(mode);
            writeLocalWorkspace(key, mode);
          }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
      </div>}
    </header>
    {entries.isError && <ErrorMessage message="Could not load the Grace Log preview." onRetry={() => void entries.refetch()} />}
    {entries.isPending && <p role="status">Loading Grace Log…</p>}
    {!!recent.length && <ul id="dashboard-grace-entries" className="dashboard-grace-list" data-layout={layout} role="list">
      {recent.map(entry => {
        const date = entry.created_at && new Date(entry.created_at);
        const metadata = <p>{date && Number.isFinite(date.getTime()) && <>
          <time dateTime={entry.created_at}>{graceEntryDate.format(date)}</time>{' · '}
        </>}{gracePillarLabel(entry.pillar)}</p>;
        return <li key={entry.id}>
          <div><h3>{entry.title}</h3>{metadata}</div>
          <DetailPanel title={entry.title} trigger="Read" triggerLabel={`Read entry: ${entry.title}`} centered>{() => <>
            {metadata}
            <p className="dashboard-grace-reflection">{entry.description}</p>
            <Link to={path}>View full history</Link>
          </>}</DetailPanel>
        </li>;
      })}
    </ul>}
    {entries.isSuccess && !recent.length && <p>{year === null ? 'No Grace Log entries yet.' : `No Grace Log entries for ${year}.`}</p>}
    <div className="dashboard-grace-actions">
      <Link to={{ ...path, hash: '#new-entry' }}>Add a Grace Log entry</Link>
      <Link to={path}>View full history</Link>
    </div>
  </section>;
}
