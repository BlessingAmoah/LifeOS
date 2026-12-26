import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import DetailPanel from './DetailPanel';

type Module = { id: string; name: string };
type Preference = { id: string; pinned: boolean; hidden: boolean };
type Layout = 'list' | 'grid';
const layouts: Layout[] = ['list', 'grid'];

function isPreference(value: unknown): value is Preference {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string'
    && 'pinned' in value && typeof value.pinned === 'boolean' && 'hidden' in value && typeof value.hidden === 'boolean';
}

export function useDashboardModuleSettings(userId: string | undefined) {
  const key = userId ? `lifeos-dashboard-modules:${userId}` : null;
  const layoutKey = userId ? `lifeos-dashboard-module-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [layoutError, setLayoutError] = useState(false);
  const [settings, setSettings] = useState<{ preferences: Preference[]; error: string }>(() => {
    try {
      const saved = key ? localStorage.getItem(key) : null;
      const parsed: unknown = saved === null ? [] : JSON.parse(saved);
      if (!Array.isArray(parsed) || !parsed.every(isPreference)) throw new SyntaxError('Invalid module preferences');
      return { preferences: parsed, error: '' };
    } catch (error) {
      if (!(error instanceof DOMException || error instanceof SyntaxError)) throw error;
      return { preferences: [], error: 'Could not load saved module preferences on this browser.' };
    }
  });
  const save = (preferences: Preference[]) => {
    if (!key) return setSettings({ preferences, error: '' });
    try {
      localStorage.setItem(key, JSON.stringify(preferences));
      setSettings({ preferences, error: '' });
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      setSettings({ preferences, error: 'Changes apply now but could not be saved on this browser.' });
    }
  };
  const saveLayout = (next: Layout) => {
    setLayout(next);
    setLayoutError(!!layoutKey && !writeLocalWorkspace(layoutKey, next));
  };
  return { ...settings, save, layout, saveLayout, layoutError, persistent: !!key };
}

export default function DashboardModules<T extends Module>({ settings, modules, renderTile, pinnedTarget }: {
  settings: ReturnType<typeof useDashboardModuleSettings>;
  modules: T[];
  renderTile: (module: T) => ReactNode;
  pinnedTarget?: HTMLElement | null;
}) {
  const { preferences, save, layout, saveLayout } = settings;
  const [announcement, setAnnouncement] = useState('');
  const pendingControl = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const control = pendingControl.current;
    pendingControl.current = null;
    if (control?.disabled) control.closest('li')?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    else control?.focus();
  }, [preferences]);
  const defaults = modules.map(({ id }) => ({ id, pinned: false, hidden: false }));
  const moduleById = new Map(modules.map(module => [module.id, module]));
  const byId = new Map(preferences.filter(({ id }) => moduleById.has(id)).map(item => [item.id, item]));
  for (const item of defaults) if (!byId.has(item.id)) byId.set(item.id, item);
  const ordered = [...byId.values()].sort((a, b) => Number(a.hidden) - Number(b.hidden) || Number(b.pinned) - Number(a.pinned));
  const visible = ordered.filter(item => !item.hidden);
  const pinned = pinnedTarget ? visible.filter(item => item.pinned) : [];
  const remaining = pinnedTarget ? visible.filter(item => !item.pinned) : visible;
  const list = (items: Preference[]) => <ul className="dashboard-module-list" data-layout={layout} role="list">
    {items.map(({ id }) => <li key={id}>{renderTile(moduleById.get(id)!)}</li>)}
  </ul>;
  const change = (id: string, patch: Partial<Pick<Preference, 'pinned' | 'hidden'>>, control: HTMLButtonElement, message: string) => {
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

  return <section className="dashboard-modules" aria-labelledby="dashboard-modules-title">
    <div className="dashboard-modules-heading">
      <h2 id="dashboard-modules-title">Your modules</h2>
      <div className="dashboard-module-buttons">
        <div className="dashboard-module-buttons" role="group" aria-label="Module layout">
          {layouts.map(option => <button key={option} type="button" className="btn-secondary" aria-pressed={option === layout}
            onClick={() => saveLayout(option)}>{option === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
        <DetailPanel title="Customize modules" trigger="Customize modules" centered onOpen={() => setAnnouncement('')}>{() => <>
          <p>Pin favorites near Today, change their order, or hide cards. Your sections stay available in navigation.
            {settings.persistent && ' Preferences are saved on this browser.'}</p>
          <ul className="dashboard-module-settings" role="list" aria-label="Module order and visibility">
            {ordered.map((item, index) => {
              const { name } = moduleById.get(item.id)!;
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
        </>}</DetailPanel>
      </div>
    </div>
    {settings.error && <p role="alert">{settings.error}</p>}
    {settings.layoutError && <p role="alert">Module layout could not be saved in this browser.</p>}
    {pinnedTarget && pinned.length > 0 && createPortal(<section className="dashboard-pinned-modules" aria-label="Pinned modules">
      <h2>Pinned modules</h2>{list(pinned)}
    </section>, pinnedTarget)}
    {remaining.length > 0 && list(remaining)}
    {!visible.length && <p>No modules shown. Open Customize modules to show them again.</p>}
    {!!pinned.length && !remaining.length && <p>All visible modules are pinned above.</p>}
  </section>;
}
