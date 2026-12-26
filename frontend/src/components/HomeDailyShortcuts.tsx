import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useWorkspaceCapture } from './WorkspaceCapture';
import { workspaceShortcuts } from './WorkspaceAdd';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';

const actions = [
  { id: 'task', label: 'New task', workspace: 'Planner', description: 'Open the task capture form' },
  { id: 'habit', label: 'New habit', workspace: 'Planner', description: 'Open the habit form', to: workspaceShortcuts.habit.to },
  { id: 'journal', label: 'New journal entry', workspace: 'Journal', description: 'Open the journal capture form' },
  { id: 'health', label: 'Health check-in', workspace: 'Health', description: 'Open today’s Health log', to: workspaceShortcuts.health.to },
  { id: 'expense', label: 'Log an expense', workspace: 'Finance', description: 'Open the expense capture form' },
  { id: 'receipts', label: 'Review receipts', workspace: 'Finance', description: 'Open the Receipts workspace', review: true, to: '/dashboard/finance?view=receipts' },
  { id: 'statement', label: 'Import statement', workspace: 'Finance', description: 'Open the statement import form', review: true, to: '/dashboard/finance?view=transactions&panel=import' },
  { id: 'paystub', label: 'Upload paystub', workspace: 'Finance', description: 'Open the paystub upload form', review: true, to: '/dashboard/finance?view=payroll&panel=upload' },
  { id: 'privacy', label: 'Balance privacy settings', workspace: 'Profile', description: 'Open Workspace preferences in Account', review: true, to: '/dashboard/profile' },
  { id: 'audit', label: 'Open Quarterly Audit', workspace: 'Quarterly Audit', description: 'Open the quarterly review', review: true, to: '/dashboard/quarterly-audit' },
] as const;
type Action = typeof actions[number];
type ActionId = Action['id'];
type SettingControl = 'earlier' | 'later' | 'pin' | 'unpin';
const defaults: ActionId[] = ['expense', 'journal', 'health'];
const actionById = new Map(actions.map(action => [action.id, action]));
const categories = ['Capture', 'Review or upload'] as const;
const financeAction = (action: Action) => action.workspace === 'Finance' || action.id === 'privacy';

export default function HomeDailyShortcuts({ userId, showFinance, showHealth }: {
  userId: string | undefined; showFinance: boolean; showHealth: boolean;
}) {
  const capture = useWorkspaceCapture();
  const key = userId ? `lifeos-home-actions:${userId}` : null;
  const [order, setOrder] = useState(() => {
    const saved = readLocalWorkspace<unknown>(key, defaults);
    return Array.isArray(saved) ? [...new Set(saved.filter((id): id is ActionId => actionById.has(id)))] : defaults;
  });
  const [error, setError] = useState(false);
  const [query, setQuery] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const settings = useRef<HTMLDivElement>(null);
  const nextFocus = useRef<{ id: ActionId; control: SettingControl } | null>(null);
  const focusSearch = useCallback((input: HTMLInputElement | null) => { input?.focus(); }, []);
  const available = actions.filter(action => financeAction(action) ? showFinance : action.id !== 'health' || showHealth);
  const visibleIds = new Set(available.map(action => action.id));
  const pinned = order.filter(id => visibleIds.has(id)).map(id => actionById.get(id)!);
  const unpinned = available.filter(action => !order.includes(action.id));
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = available.filter(({ label, workspace, description }) =>
    terms.every(term => `${label} ${workspace} ${description}`.toLowerCase().includes(term)));

  useLayoutEffect(() => {
    const focus = nextFocus.current;
    nextFocus.current = null;
    if (!focus) return;
    const row = settings.current?.querySelector(`[data-shortcut="${focus.id}"]`);
    const preferred = row?.querySelector<HTMLButtonElement>(`[data-control="${focus.control}"]:enabled`);
    (preferred ?? row?.querySelector<HTMLButtonElement>('[data-control="unpin"], [data-control="pin"]'))?.focus();
  }, [order]);

  const save = (next: ActionId[], message: string, focus?: { id: ActionId; control: SettingControl }) => {
    const saved = !key || writeLocalWorkspace(key, next);
    setError(!saved);
    if (saved) {
      nextFocus.current = focus ?? null;
      setOrder(next);
      setAnnouncement(message);
    } else setAnnouncement('');
  };
  const move = (action: Action, other: Action, control: 'earlier' | 'later') =>
    save(order.map(id => id === action.id ? other.id : id === other.id ? action.id : id),
      `${action.label} moved ${control}.`, { id: action.id, control });
  const shortcut = (action: Action, close?: () => void) => {
    const label = close ? <>
      <strong>{action.label}</strong><span>{action.workspace} · {action.description}</span>
    </> : action.label;
    return 'to' in action
      ? <Link key={action.id} to={action.to} onClick={close}>{label}</Link>
      : <button key={action.id} type="button" onClick={event => capture(action.id, event.currentTarget)}>{label}</button>;
  };
  return <div className="dashboard-today-actions">
    {pinned.length > 0
      ? <div className="dashboard-pinned-shortcuts" role="group" aria-label="Pinned shortcuts">{pinned.map(action => shortcut(action))}</div>
      : <p>No shortcuts pinned. You can still open any action below.</p>}
    <div className="dashboard-shortcut-tools">
      <DetailPanel title="All actions" trigger="All actions" centered onOpen={() => setQuery('')}>{close => <>
        <label className="home-shortcut-search" htmlFor="home-shortcut-query">Search actions</label>
        <input ref={focusSearch} id="home-shortcut-query" className="home-shortcut-query" type="search" value={query}
          placeholder="Try task, health, or receipts" onChange={event => setQuery(event.target.value)} onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); close(); }
          }} />
        <p role="status">{results.length} {results.length === 1 ? 'action' : 'actions'}</p>
        {!results.length && <p>No actions match. Try a different name or workspace.</p>}
        {categories.map(category => {
          const group = results.filter(action => ('review' in action ? 'Review or upload' : 'Capture') === category);
          return group.length > 0 && <section key={category} className="home-shortcut-library">
            <h4>{category}</h4>
            <ul role="list">{group.map(action => <li key={action.id}>{shortcut(action, close)}</li>)}</ul>
          </section>;
        })}
      </>}</DetailPanel>
      <DetailPanel title="Customize shortcuts" trigger="Customize shortcuts" centered onOpen={() => setAnnouncement('')}>{() => <div ref={settings} className="home-shortcut-settings">
        <p>Pin the actions you use often. Unpinning an action does not remove it from All actions.</p>
        <h4>Pinned on Home</h4>
        {pinned.length ? <ol aria-label="Pinned daily actions" className="home-daily-action-settings">
          {pinned.map((action, index) => <li key={action.id} data-shortcut={action.id}>
            <strong>{action.label}</strong>
            <div className="daily-actions">
              <button type="button" className="btn-secondary" data-control="earlier" aria-label={`Move ${action.label} earlier`}
                disabled={index === 0} onClick={() => move(action, pinned[index - 1], 'earlier')}>Earlier</button>
              <button type="button" className="btn-secondary" data-control="later" aria-label={`Move ${action.label} later`}
                disabled={index === pinned.length - 1} onClick={() => move(action, pinned[index + 1], 'later')}>Later</button>
              <button type="button" className="btn-secondary" data-control="unpin" aria-label={`Unpin ${action.label}`}
                onClick={() => save(order.filter(id => id !== action.id), `${action.label} unpinned.`, { id: action.id, control: 'pin' })}>Unpin</button>
            </div>
          </li>)}
        </ol> : <p>No pinned actions.</p>}
        <h4>Other actions</h4>
        {unpinned.length ? <ul aria-label="Other daily actions" className="home-daily-action-settings" role="list">
          {unpinned.map(action => <li key={action.id} data-shortcut={action.id}>
            <strong>{action.label}</strong>
            <button type="button" className="btn-secondary" data-control="pin" aria-label={`Pin ${action.label}`}
              onClick={() => save([...order, action.id], `${action.label} pinned.`, { id: action.id, control: 'unpin' })}>Pin</button>
          </li>)}
        </ul> : <p>All available actions are pinned.</p>}
        {error && <ErrorMessage message="Could not save daily shortcuts in this browser." />}
        <p role="status" className="home-shortcut-announcement">{announcement}</p>
        <button type="button" className="btn-secondary" onClick={() => save([...defaults], 'Default shortcuts restored.')}>Restore defaults</button>
      </div>}</DetailPanel>
    </div>
  </div>;
}
