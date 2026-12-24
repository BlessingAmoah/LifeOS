import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { plannerPaths } from '../utils/planner';
import { useWorkspaceCapture } from './WorkspaceCapture';

export const workspaceShortcuts = {
  task: { to: `${plannerPaths.today}#add-task` },
  habit: { to: `${plannerPaths.today}#add-habit` },
  expense: { to: '/dashboard/finance?view=transactions', state: { newExpense: true } },
  journal: { to: '/dashboard/journal', state: { newJournalEntry: true } },
  health: { to: '/dashboard/health#log-today' },
} as const;

export default function WorkspaceAdd() {
  const menu = useRef<HTMLDetailsElement>(null);
  const toggle = useRef<HTMLElement>(null);
  const { pathname, key } = useLocation();
  const capture = useWorkspaceCapture();
  useEffect(() => { if (menu.current) menu.current.open = false; }, [key]);
  const section = pathname.split('/')[2];
  const activity = [
    { id: 'task', label: 'Task', local: ['planner', 'tasks', 'habits'] },
    { id: 'habit', label: 'Habit', local: ['planner', 'tasks', 'habits'] },
    { id: 'expense', label: 'Expense', local: ['finance', 'financial'] },
    { id: 'journal', label: 'Journal entry', local: ['journal'] },
    { id: 'health', label: 'Health log', local: ['health'] },
  ] as const;
  const close = () => { if (menu.current) menu.current.open = false; toggle.current?.focus(); };
  return <details ref={menu} className="workspace-add" onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) { event.preventDefault(); close(); }
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }}>
    <summary ref={toggle} aria-label="Global Add">+ Add</summary>
    <div className="workspace-add-menu">
      {activity.filter(item => !(item.local as readonly string[]).includes(section)).map(item =>
        item.id === 'task' || item.id === 'expense' || item.id === 'journal'
          ? <button key={item.id} type="button" onClick={() => {
            close();
            capture(item.id, toggle.current);
          }}>{item.label}</button>
          : <Link key={item.id} {...workspaceShortcuts[item.id]} onClick={close}>{item.label}</Link>)}
      {section !== 'journal' && <Link to="/dashboard/journal#choose-writing" onClick={close}>Writing destinations</Link>}
    </div>
  </details>;
}
