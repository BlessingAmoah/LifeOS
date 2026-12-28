import { useAuthStore } from '../context/AuthContext';
import { useAppearance } from '../hooks/useAppearancePreference';
import { useWorkspacePreferences, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import AppearanceSelect from './AppearanceSelect';
import './WorkspacePreferences.css';

export default function WorkspacePreferences() {
  const userId = useAuthStore(state => state.user?.id);
  const { preferences, savePreferences } = useWorkspacePreferences();
  const appearance = useAppearance();
  const compact = preferences.density === 'compact';
  return <section className="workspace-preferences" aria-labelledby="profile-workspace">
    <div className="workspace-preferences-controls">
      <header className="profile-panel">
        <div>
          <h2 id="profile-workspace" tabIndex={-1}>Workspace</h2>
          <p>Personalize how LifeOS looks and what it shows on this browser.</p>
        </div>
        <small>These settings are saved in this browser, not synced across devices.</small>
      </header>
      <section className="profile-panel" aria-labelledby="workspace-display">
        <h3 id="workspace-display">Appearance and spacing</h3>
        <div className="workspace-preference-row">
          <AppearanceSelect id="workspace-appearance" description="workspace-appearance-help" />
          <small id="workspace-appearance-help">Browser-wide, shared with the account menu.</small>
        </div>
        <div className="workspace-preference-row">
          <label htmlFor="workspace-spacing">Workspace spacing</label>
          <select id="workspace-spacing" value={preferences.density} aria-describedby="workspace-spacing-help"
            onChange={event => savePreferences({ ...preferences, density: event.currentTarget.value === 'compact' ? 'compact' : 'comfortable' })}>
            <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
          </select>
          <small id="workspace-spacing-help">On this browser, for this account.</small>
        </div>
      </section>
      <section className="profile-panel" aria-labelledby="workspace-privacy">
        <h3 id="workspace-privacy">Privacy and drafts</h3>
        <label className="workspace-preference-toggle">
          <span><strong id="workspace-balances-label">Hide financial balances on Home</strong>
            <small id="workspace-balances-help">Masks balances on Home only. Finance pages stay unchanged.</small></span>
          <input id="workspace-balances" type="checkbox" checked={preferences.hideHomeBalances}
            aria-labelledby="workspace-balances-label" aria-describedby="workspace-balances-help"
            onChange={event => savePreferences({ ...preferences, hideHomeBalances: event.currentTarget.checked })} />
        </label>
        <label className="workspace-preference-toggle">
          <span><strong id="workspace-drafts-label">Recover unsaved Journal drafts</strong>
            <small id="workspace-drafts-help">Keeps draft copies in this browser for this account. Turning it off clears the local recovery copy, not saved entries.</small></span>
          <input id="workspace-drafts" type="checkbox" checked={preferences.recoverDrafts}
            aria-labelledby="workspace-drafts-label" aria-describedby="workspace-drafts-help"
            onChange={event => {
              const checked = event.currentTarget.checked;
              if (!checked && userId) writeLocalWorkspace(`lifeos-journal-recovery:${userId}`, null);
              savePreferences({ ...preferences, recoverDrafts: checked });
            }} />
        </label>
      </section>
    </div>
    <aside className="profile-panel workspace-sample" aria-labelledby="workspace-preview-title">
      <span className="workspace-sample-badge">Live sample</span>
      <div>
        <h2 id="workspace-preview-title">See the change</h2>
        <p>Example cards update as you change settings. No account data is shown.</p>
      </div>
      <div className="workspace-sample-cards" data-spacing={preferences.density}>
        <div className="profile-inset"><small>Home &middot; Financial balance</small>
          <strong>{preferences.hideHomeBalances ? 'Hidden on Home' : '$2,450.00'}</strong></div>
        <div className="profile-inset"><small>Journal &middot; Draft recovery</small>
          <strong>{preferences.recoverDrafts ? 'On for this browser' : 'Off'}</strong></div>
        <div className="profile-inset"><small>Planner &middot; Today</small><strong>Review this week's plans</strong></div>
      </div>
      <p className="workspace-sample-status" role="status">
        {{ system: 'Device appearance', light: 'Light appearance', dark: 'Dark appearance' }[appearance]}
        {' · '}{compact ? 'Compact' : 'Comfortable'} spacing
      </p>
    </aside>
  </section>;
}
