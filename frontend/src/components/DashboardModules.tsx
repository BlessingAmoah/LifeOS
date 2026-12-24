import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Module = { id: string; name: string };
type Preference = { id: string; pinned: boolean; hidden: boolean };

function isPreference(value: unknown): value is Preference {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string'
    && 'pinned' in value && typeof value.pinned === 'boolean' && 'hidden' in value && typeof value.hidden === 'boolean';
}

export function useDashboardModuleSettings(userId: string | undefined) {
  const key = userId ? `lifeos-dashboard-modules:${userId}` : null;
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
  return { ...settings, save, persistent: !!key };
}

export default function DashboardModules<T extends Module>({ settings, modules, renderTile, pinnedTarget }: {
  settings: ReturnType<typeof useDashboardModuleSettings>;
  modules: T[];
  renderTile: (module: T) => ReactNode;
  pinnedTarget?: HTMLElement | null;
}) {
  const { preferences, save } = settings;
  const defaults = modules.map(({ id }) => ({ id, pinned: false, hidden: false }));
  const moduleById = new Map(modules.map(module => [module.id, module]));
  const byId = new Map(preferences.filter(({ id }) => moduleById.has(id)).map(item => [item.id, item]));
  for (const item of defaults) if (!byId.has(item.id)) byId.set(item.id, item);
  const ordered = [...byId.values()].sort((a, b) => Number(a.hidden) - Number(b.hidden) || Number(b.pinned) - Number(a.pinned));
  const visible = ordered.filter(item => !item.hidden);
  const pinned = pinnedTarget ? visible.filter(item => item.pinned) : [];
  const remaining = pinnedTarget ? visible.filter(item => !item.pinned) : visible;
  const render = ({ id }: Preference) => {
    const module = moduleById.get(id);
    return module && renderTile(module);
  };
  const change = (id: string, patch: Partial<Pick<Preference, 'pinned' | 'hidden'>>) =>
    save(ordered.map(item => item.id === id ? { ...item, ...patch } : item));
  const move = (index: number, direction: number) => {
    const reordered = [...ordered];
    [reordered[index], reordered[index + direction]] = [reordered[index + direction], reordered[index]];
    save(reordered);
  };

  return <section aria-labelledby="dashboard-modules-title">
    <div className="dashboard-modules-heading">
    <h2 id="dashboard-modules-title">Your modules</h2>
    <details className="dashboard-module-settings">
      <summary>Customize modules</summary>
      <p>Pin favorites to the top, change their order, or hide cards. Your sections stay available in navigation.
        {settings.persistent && ' Preferences are saved on this browser.'}</p>
      <ul className="dashboard-card-list" role="list">
        {ordered.map((item, index) => {
          const name = moduleById.get(item.id)?.name;
          return <li key={item.id}>
            <strong>{name}</strong>
            <div className="dashboard-module-buttons">
              <button type="button" className="btn-secondary" aria-label={`${item.pinned ? 'Unpin' : 'Pin'} ${name}`}
                onClick={() => change(item.id, { pinned: !item.pinned })}>{item.pinned ? 'Unpin' : 'Pin'}</button>
              <button type="button" className="btn-secondary" aria-label={`${item.hidden ? 'Show' : 'Hide'} ${name}`}
                onClick={() => change(item.id, { hidden: !item.hidden })}>{item.hidden ? 'Show' : 'Hide'}</button>
              <button type="button" className="btn-secondary" aria-label={`Move ${name} up`}
                disabled={item.hidden || ordered[index - 1]?.pinned !== item.pinned} onClick={() => move(index, -1)}>Up</button>
              <button type="button" className="btn-secondary" aria-label={`Move ${name} down`}
                disabled={item.hidden || ordered[index + 1]?.hidden || ordered[index + 1]?.pinned !== item.pinned}
                onClick={() => move(index, 1)}>Down</button>
            </div>
          </li>;
        })}
      </ul>
      <button type="button" className="btn-secondary" onClick={() => save(defaults)}>Reset module layout</button>
    </details>
    </div>
    {settings.error && <p role="alert">{settings.error}</p>}
    {pinnedTarget && pinned.length > 0 && createPortal(<section className="dashboard-pinned-modules" aria-label="Pinned modules">
      <h2>Pinned modules</h2>{pinned.map(render)}
    </section>, pinnedTarget)}
    {remaining.length > 0 && <div className="stewardship-grid">{remaining.map(render)}</div>}
    {!visible.length && <p>No modules shown. Open Customize modules to show them again.</p>}
  </section>;
}
