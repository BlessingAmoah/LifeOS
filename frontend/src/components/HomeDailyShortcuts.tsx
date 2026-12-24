import { useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useWorkspaceCapture } from './WorkspaceCapture';
import { workspaceShortcuts } from './WorkspaceAdd';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';

const labels = { expense: 'Log an expense', journal: 'New journal entry', health: 'Health check-in', task: 'New task' } as const;
type Action = keyof typeof labels;
const defaults: Action[] = ['expense', 'journal', 'health'];
const all = Object.keys(labels) as Action[];

export default function HomeDailyShortcuts({ userId, showFinance, showHealth }: {
  userId: string | undefined; showFinance: boolean; showHealth: boolean;
}) {
  const capture = useWorkspaceCapture();
  const trigger = useRef<HTMLButtonElement>(null);
  const key = userId ? `lifeos-home-actions:${userId}` : null;
  const [order, setOrder] = useState(() => {
    const saved = readLocalWorkspace<unknown>(key, defaults);
    return Array.isArray(saved) ? [...new Set(saved.filter((id): id is Action => all.includes(id)))] : defaults;
  });
  const [error, setError] = useState(false);
  const enabled = (id: Action) => id === 'expense' ? showFinance : id === 'health' ? showHealth : true;
  const pinned = order.filter(enabled);
  const unpinned = all.filter(id => enabled(id) && !order.includes(id));
  const save = (next: Action[]) => {
    const saved = writeLocalWorkspace(key, next);
    setError(!saved);
    if (saved) setOrder(next);
  };
  const move = (id: Action, other: Action) => save(order.map(value => value === id ? other : value === other ? id : value));
  const shortcut = (id: Action, close?: () => void) => id === 'health'
    ? <Link key={id} {...workspaceShortcuts.health} onClick={close}>{labels[id]}</Link>
    : <button key={id} type="button" onClick={event => {
      close?.();
      capture(id, close ? trigger.current : event.currentTarget);
    }}>{labels[id]}</button>;
  return <div className="dashboard-today-actions" aria-label="Daily shortcuts" style={{ '--daily-shortcut-count': pinned.length + 1 } as CSSProperties}>
    {pinned.map(id => shortcut(id))}
    <DetailPanel title="Daily actions" trigger="More" triggerLabel="More daily actions" triggerRef={trigger} centered>{close => <>
      <p>Choose which shortcuts appear on Home.</p>
      {pinned.length > 0 && <ol aria-label="Pinned daily actions" className="home-daily-action-settings">
        {pinned.map((id, index) => <li key={id}>
          <strong>{labels[id]}</strong>
          <div className="daily-actions">
            <button type="button" className="btn-secondary" aria-label={`Move ${labels[id]} earlier`}
              disabled={index === 0} onClick={() => move(id, pinned[index - 1])}>Earlier</button>
            <button type="button" className="btn-secondary" aria-label={`Move ${labels[id]} later`}
              disabled={index === pinned.length - 1} onClick={() => move(id, pinned[index + 1])}>Later</button>
            <button type="button" className="btn-secondary" aria-label={`Unpin ${labels[id]}`}
              onClick={() => save(order.filter(value => value !== id))}>Unpin</button>
          </div>
        </li>)}
      </ol>}
      {unpinned.length > 0 && <ul aria-label="Other daily actions" className="home-daily-action-settings">
        {unpinned.map(id => <li key={id}><div className="daily-actions">
          {shortcut(id, close)}
          <button type="button" className="btn-secondary" aria-label={`Pin ${labels[id]}`}
            onClick={() => save([...order, id])}>Pin</button>
        </div></li>)}
      </ul>}
      {error && <ErrorMessage message="Could not save daily shortcuts in this browser." />}
      <button type="button" className="btn-secondary" onClick={() => save(defaults)}>Restore defaults</button>
    </>}</DetailPanel>
  </div>;
}
