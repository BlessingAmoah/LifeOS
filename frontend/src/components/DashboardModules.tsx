import { lazy, Suspense, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import DetailPanel from './DetailPanel';

type Module = { id: string; name: string };
export type ModulePreference = { id: string; pinned: boolean; hidden: boolean };
type Layout = 'list' | 'grid';
const layouts: Layout[] = ['list', 'grid'];
const DashboardModuleSettings = lazy(() => import('./DashboardModuleSettings'));

function isPreference(value: unknown): value is ModulePreference {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string'
    && 'pinned' in value && typeof value.pinned === 'boolean' && 'hidden' in value && typeof value.hidden === 'boolean';
}

export function useDashboardModuleSettings(userId: string | undefined) {
  const key = userId ? `lifeos-dashboard-modules:${userId}` : null;
  const layoutKey = userId ? `lifeos-dashboard-module-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [layoutError, setLayoutError] = useState(false);
  const [settings, setSettings] = useState<{ preferences: ModulePreference[]; error: string }>(() => {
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
  const save = (preferences: ModulePreference[]) => {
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
  const { preferences, layout, saveLayout } = settings;
  const defaults = modules.map(({ id }) => ({ id, pinned: false, hidden: false }));
  const moduleById = new Map(modules.map(module => [module.id, module]));
  const byId = new Map(preferences.filter(({ id }) => moduleById.has(id)).map(item => [item.id, item]));
  for (const item of defaults) if (!byId.has(item.id)) byId.set(item.id, item);
  const ordered = [...byId.values()].sort((a, b) => Number(a.hidden) - Number(b.hidden) || Number(b.pinned) - Number(a.pinned));
  const visible = ordered.filter(item => !item.hidden);
  const pinned = pinnedTarget ? visible.filter(item => item.pinned) : [];
  const remaining = pinnedTarget ? visible.filter(item => !item.pinned) : visible;
  const list = (items: ModulePreference[]) => <ul className="dashboard-module-list" data-layout={layout} role="list">
    {items.map(({ id }) => <li key={id}>{renderTile(moduleById.get(id)!)}</li>)}
  </ul>;
  return <section className="dashboard-modules" aria-labelledby="dashboard-modules-title">
    <div className="dashboard-modules-heading">
      <h2 id="dashboard-modules-title">Workspace overview</h2>
      <div className="dashboard-module-buttons">
        <div className="dashboard-module-buttons" role="group" aria-label="Module layout">
          {layouts.map(option => <button key={option} type="button" className="btn-secondary" aria-pressed={option === layout}
            onClick={() => saveLayout(option)}>{option === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
        <DetailPanel title="Customize modules" trigger="Customize modules" centered>{() => (
          <Suspense fallback={<p role="status">Loading module settings…</p>}>
            <DashboardModuleSettings settings={settings} ordered={ordered} defaults={defaults} modules={moduleById} />
          </Suspense>
        )}</DetailPanel>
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
