import { useAuthStore } from '../context/AuthContext';
import { useWorkspacePreferences, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import WorkspaceIcon from './WorkspaceIcon';
import './WorkspacePreferences.css';

export default function WorkspacePreferences() {
  const userId = useAuthStore(state => state.user?.id);
  const { preferences, savePreferences } = useWorkspacePreferences();
  return <details className="workspace-preferences">
    <summary>
      <span className="workspace-preferences-icon"><WorkspaceIcon name="settings" /></span>
      <span className="workspace-preferences-title">
        <strong>Workspace preferences</strong>
        <small>{preferences.density === 'compact' ? 'Compact' : 'Comfortable'}
          {' · '} Draft recovery {preferences.recoverDrafts ? 'on' : 'off'}</small>
      </span>
      <span className="workspace-preferences-chevron" aria-hidden="true" />
    </summary>
    <div className="workspace-preferences-controls">
      <label className="workspace-spacing">Workspace spacing
        <select value={preferences.density} onChange={event =>
          savePreferences({ ...preferences, density: event.target.value === 'compact' ? 'compact' : 'comfortable' })}>
          <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
        </select>
      </label>
      <div className="workspace-draft-recovery">
        <label><input type="checkbox" checked={preferences.recoverDrafts} aria-describedby="workspace-draft-note" onChange={event => {
          if (!event.target.checked && userId) writeLocalWorkspace(`lifeos-journal-recovery:${userId}`, null);
          savePreferences({ ...preferences, recoverDrafts: event.target.checked });
        }} /> Recover unsaved Journal drafts</label>
        <p id="workspace-draft-note">Saved in this browser for your account only. Leave off on shared devices.</p>
      </div>
      <div className="workspace-draft-recovery">
        <label><input type="checkbox" checked={preferences.hideHomeBalances} onChange={event =>
          savePreferences({ ...preferences, hideHomeBalances: event.currentTarget.checked })} /> Hide financial balances on Home</label>
      </div>
    </div>
  </details>;
}
