import { useEffect, useId, useRef, useState } from 'react';
import { journalError, type JournalFolder } from '../api/journal';
import ErrorMessage from '../components/ErrorMessage';
import { journalFolderTrail } from '../utils/journalFolders';
import '../components/DetailPanel.css';

export default function JournalMoveDialog({ folders, currentFolder, onClose, onMove }: {
  folders: JournalFolder[];
  currentFolder: string | null;
  onClose: () => void;
  onMove: (folder: string | null) => void | Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [target, setTarget] = useState(currentFolder ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="detail-panel detail-panel-centered" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <header className="detail-panel-heading"><h3 id={titleId}>Move entry</h3></header>
    <div className="detail-panel-content">
      {error && <ErrorMessage message={error} />}
      <form className="journal-fields" onSubmit={async event => {
        event.preventDefault();
        if (saving || target === (currentFolder ?? '')) return;
        setSaving(true); setError('');
        try { await onMove(target || null); onClose(); }
        catch (failure) { setError(journalError(failure, 'Could not move the entry.')); setSaving(false); }
      }}>
        <label>Move to<select value={target} disabled={saving} onChange={event => setTarget(event.target.value)}>
          <option value="">Unfiled</option>
          {folders.map(folder => <option key={folder.id} value={folder.id}>
            {journalFolderTrail(folder.id, byId).map(item => item.name).join(' / ')}
          </option>)}
        </select></label>
        <div className="journal-row">
          <button type="submit" className="btn-primary" disabled={saving || target === (currentFolder ?? '')}>Move entry</button>
          <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  </dialog>;
}
