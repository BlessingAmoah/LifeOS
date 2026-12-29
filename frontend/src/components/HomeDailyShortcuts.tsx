import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useWorkspaceCapture } from './WorkspaceCapture';
import { workspaceShortcuts } from './WorkspaceAdd';
import DetailPanel from './DetailPanel';
import WorkspaceIcon from './WorkspaceIcon';

const actions = [
  { id: 'task', label: 'New task', workspace: 'Planner', description: 'Open the task capture form' },
  { id: 'habit', label: 'New habit', workspace: 'Planner', description: 'Open the habit form', to: workspaceShortcuts.habit.to },
  { id: 'journal', label: 'New journal entry', workspace: 'Journal', description: 'Open the journal capture form' },
  { id: 'health', label: 'Health check-in', workspace: 'Health', description: 'Open today’s Health log', to: workspaceShortcuts.health.to },
  { id: 'expense', label: 'Log an expense', workspace: 'Finance', description: 'Open the expense capture form' },
  { id: 'receipts', label: 'Review receipts', workspace: 'Finance', description: 'Open the Receipts workspace', review: true, to: '/dashboard/finance?view=receipts' },
  { id: 'statement', label: 'Import statement', workspace: 'Finance', description: 'Open the statement import form', review: true, to: '/dashboard/finance?view=transactions&panel=import' },
  { id: 'paystub', label: 'Upload paystub', workspace: 'Finance', description: 'Open the paystub upload form', review: true, to: '/dashboard/finance?view=payroll&panel=upload' },
  { id: 'privacy', label: 'Balance privacy settings', workspace: 'Settings', description: 'Open Workspace preferences in Account', review: true, to: '/dashboard/profile' },
  { id: 'audit', label: 'Open Quarterly Audit', workspace: 'Quarterly Audit', description: 'Open the quarterly review', review: true, to: '/dashboard/quarterly-audit' },
] as const;
export type Action = typeof actions[number];
export type ActionId = Action['id'];
export type SettingControl = 'earlier' | 'later' | 'pin' | 'unpin';
const defaults: ActionId[] = ['expense', 'journal', 'health'];
const icons: Record<ActionId, string> = {
  task: 'check', habit: 'calendar', journal: 'journal', health: 'health', expense: 'finance',
  receipts: 'folder', statement: 'finance', paystub: 'employment', privacy: 'settings', audit: 'audit',
};
const actionById = new Map(actions.map(action => [action.id, action]));
const ShortcutLibrary = lazy(() => import('./HomeShortcutPanels').then(module => ({ default: module.ShortcutLibrary })));
const ShortcutSettings = lazy(() => import('./HomeShortcutPanels').then(module => ({ default: module.ShortcutSettings })));
const loading = <p role="status">Loading…</p>;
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
  const available: Action[] = actions.filter(action => financeAction(action) ? showFinance : action.id !== 'health' || showHealth);
  const visibleIds = new Set(available.map(action => action.id));
  const pinned = order.filter(id => visibleIds.has(id)).map(id => actionById.get(id)!);
  const unpinned = available.filter(action => !order.includes(action.id));

  const save = (next: ActionId[]) => {
    const saved = !key || writeLocalWorkspace(key, next);
    setError(!saved);
    if (saved) setOrder(next);
    return saved;
  };
  const shortcut = (action: Action, close?: () => void) => {
    const label = close ? <>
      <strong>{action.label}</strong><span>{action.workspace} · {action.description}</span>
    </> : <><span className="home-shortcut-icon"><WorkspaceIcon name={icons[action.id]} /></span><span className="home-shortcut-label">{action.label}</span></>;
    return 'to' in action
      ? <Link key={action.id} to={action.to} onClick={close}>{label}</Link>
      : <button key={action.id} type="button" onClick={event => capture(action.id, event.currentTarget)}>{label}</button>;
  };
  return <div className="dashboard-today-actions">
    {pinned.length > 0
      ? <div className="dashboard-pinned-shortcuts" role="group" aria-label="Pinned shortcuts">{pinned.map(action => shortcut(action))}</div>
      : <p>No shortcuts pinned. You can still open any action below.</p>}
    <div className="dashboard-shortcut-tools">
      <DetailPanel title="All actions" trigger="All actions" centered>{close => <Suspense fallback={loading}>
        <ShortcutLibrary available={available} render={shortcut} close={close} />
      </Suspense>}</DetailPanel>
      <DetailPanel title="Customize shortcuts" trigger="Customize shortcuts" centered>{() => <Suspense fallback={loading}>
        <ShortcutSettings order={order} pinned={pinned} unpinned={unpinned} defaults={defaults} error={error} save={save} />
      </Suspense>}</DetailPanel>
    </div>
  </div>;
}
