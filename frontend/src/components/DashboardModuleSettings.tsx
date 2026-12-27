import { useLayoutEffect, useRef, useState } from 'react';
import type { ModulePreference, useDashboardModuleSettings } from './DashboardModules';
import './DashboardModuleSettings.css';

export default function DashboardModuleSettings({ settings, ordered, defaults, modules }: {
  settings: ReturnType<typeof useDashboardModuleSettings>;
  ordered: ModulePreference[];
  defaults: ModulePreference[];
  modules: ReadonlyMap<string, { name: string }>;
}) {
  const { preferences, save } = settings;
  const [announcement, setAnnouncement] = useState('');
  const pendingControl = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const control = pendingControl.current;
    pendingControl.current = null;
    if (control?.disabled) control.closest('li')?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    else control?.focus();
  }, [preferences]);
  const change = (id: string, patch: Partial<Pick<ModulePreference, 'pinned' | 'hidden'>>, control: HTMLButtonElement, message: string) => {
    pendingControl.current = control;
    save(ordered.map(item => item.id === id ? { ...item, ...patch } : item));
    setAnnouncement(message);
  };
  const move = (index: number, direction: number, control: HTMLButtonElement, name: string) => {
    const reordered = [...ordered];
    [reordered[index], reordered[index + direction]] = [reordered[index + direction], reordered[index]];
    pendingControl.current = control;
    save(reordered);
    setAnnouncement(`${name} moved ${direction < 0 ? 'up' : 'down'}.`);
  };
  return <>
    <p>Pin favorites near Today, change their order, or hide cards. Your sections stay available in navigation.
      {settings.persistent && ' Preferences are saved on this browser.'}</p>
    <ul className="dashboard-module-settings" role="list" aria-label="Module order and visibility">
      {ordered.map((item, index) => {
        const { name } = modules.get(item.id)!;
        return <li key={item.id}>
          <div className="dashboard-module-setting-label"><strong>{name}</strong>
            <span>{item.hidden ? 'Hidden' : item.pinned ? 'Pinned' : 'Shown'}</span>
          </div>
          <div className="dashboard-module-buttons">
            <button type="button" className="btn-secondary" aria-label={`${item.pinned ? 'Unpin' : 'Pin'} ${name}`}
              disabled={item.hidden} onClick={event => change(item.id, { pinned: !item.pinned }, event.currentTarget, `${name} ${item.pinned ? 'unpinned' : 'pinned'}.`)}>
              {item.pinned ? 'Unpin' : 'Pin'}</button>
            <button type="button" className="btn-secondary" aria-label={`${item.hidden ? 'Show' : 'Hide'} ${name}`}
              onClick={event => change(item.id, { hidden: !item.hidden }, event.currentTarget, `${name} ${item.hidden ? 'shown' : 'hidden'}.`)}>
              {item.hidden ? 'Show' : 'Hide'}</button>
            <button type="button" className="btn-secondary" aria-label={`Move ${name} up`}
              disabled={item.hidden || ordered[index - 1]?.pinned !== item.pinned}
              onClick={event => move(index, -1, event.currentTarget, name)}>Up</button>
            <button type="button" className="btn-secondary" aria-label={`Move ${name} down`}
              disabled={item.hidden || ordered[index + 1]?.hidden || ordered[index + 1]?.pinned !== item.pinned}
              onClick={event => move(index, 1, event.currentTarget, name)}>Down</button>
          </div>
        </li>;
      })}
    </ul>
    <button type="button" className="btn-secondary" onClick={() => { save(defaults); setAnnouncement('Module defaults restored.'); }}>
      Restore module defaults</button>
    <p className="dashboard-module-announcement" role="status">{announcement}</p>
    {settings.error && <p role="alert">{settings.error}</p>}
  </>;
}
