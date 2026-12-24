import { useAuthStore } from '../context/AuthContext';
import { useWorkspacePreferences, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';

export default function WorkspacePreferences() {
  const userId = useAuthStore(state => state.user?.id);
  const { preferences, savePreferences } = useWorkspacePreferences();
  return <fieldset className="workspace-preferences">
    <legend>Workspace preferences</legend>
    <label>Workspace spacing <select value={preferences.density} onChange={event =>
      savePreferences({ ...preferences, density: event.target.value === 'compact' ? 'compact' : 'comfortable' })}>
      <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
    </select></label>
    <label><input type="checkbox" checked={preferences.recoverDrafts} onChange={event => {
      if (!event.target.checked && userId) writeLocalWorkspace(`lifeos-journal-recovery:${userId}`, null);
      savePreferences({ ...preferences, recoverDrafts: event.target.checked });
    }} /> Recover unsaved Journal drafts on this browser</label>
    <p>Off by default. Drafts and recent records are kept separately for each account on this browser. Avoid enabling draft recovery on shared devices.</p>
  </fieldset>;
}
