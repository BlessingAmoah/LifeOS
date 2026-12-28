import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import ErrorMessage from './ErrorMessage';
import './HomeShortcutPanels.css';
import type { Action, ActionId, SettingControl } from './HomeDailyShortcuts';

const categories = ['Capture', 'Review or upload'] as const;

export function ShortcutLibrary({ available, render, close }: {
  available: Action[]; render: (action: Action, close: () => void) => ReactNode; close: () => void;
}) {
  const [query, setQuery] = useState('');
  const focusSearch = useCallback((input: HTMLInputElement | null) => { input?.focus(); }, []);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = available.filter(({ label, workspace, description }) =>
    terms.every(term => `${label} ${workspace} ${description}`.toLowerCase().includes(term)));
  return <>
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
        <ul role="list">{group.map(action => <li key={action.id}>{render(action, close)}</li>)}</ul>
      </section>;
    })}
  </>;
}

export function ShortcutSettings({ order, pinned, unpinned, defaults, error, save }: {
  order: ActionId[]; pinned: Action[]; unpinned: Action[]; defaults: ActionId[]; error: boolean;
  save: (next: ActionId[], message: string) => boolean;
}) {
  const [announcement, setAnnouncement] = useState('');
  const settings = useRef<HTMLDivElement>(null);
  const nextFocus = useRef<{ id: ActionId; control: SettingControl } | null>(null);

  useLayoutEffect(() => {
    const focus = nextFocus.current;
    nextFocus.current = null;
    if (!focus) return;
    const row = settings.current?.querySelector(`[data-shortcut="${focus.id}"]`);
    const preferred = row?.querySelector<HTMLButtonElement>(`[data-control="${focus.control}"]:enabled`);
    (preferred ?? row?.querySelector<HTMLButtonElement>('[data-control="unpin"], [data-control="pin"]'))?.focus();
  }, [order]);

  const update = (next: ActionId[], message: string, focus?: { id: ActionId; control: SettingControl }) => {
    const saved = save(next, message);
    nextFocus.current = saved ? focus ?? null : null;
    setAnnouncement(saved ? message : '');
  };
  const move = (action: Action, other: Action, control: 'earlier' | 'later') =>
    update(order.map(id => id === action.id ? other.id : id === other.id ? action.id : id),
      `${action.label} moved ${control}.`, { id: action.id, control });
  return <div ref={settings} className="home-shortcut-settings">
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
            onClick={() => update(order.filter(id => id !== action.id), `${action.label} unpinned.`, { id: action.id, control: 'pin' })}>Unpin</button>
        </div>
      </li>)}
    </ol> : <p>No pinned actions.</p>}
    <h4>Other actions</h4>
    {unpinned.length ? <ul aria-label="Other daily actions" className="home-daily-action-settings" role="list">
      {unpinned.map(action => <li key={action.id} data-shortcut={action.id}>
        <strong>{action.label}</strong>
        <button type="button" className="btn-secondary" data-control="pin" aria-label={`Pin ${action.label}`}
          onClick={() => update([...order, action.id], `${action.label} pinned.`, { id: action.id, control: 'unpin' })}>Pin</button>
      </li>)}
    </ul> : <p>All available actions are pinned.</p>}
    {error && <ErrorMessage message="Could not save daily shortcuts in this browser." />}
    <p role="status" className="home-shortcut-announcement">{announcement}</p>
    <button type="button" className="btn-secondary" onClick={() => update([...defaults], 'Default shortcuts restored.')}>Restore defaults</button>
  </div>;
}
