import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { journalApi, journalError, journalKinds, journalTitle, type JournalEntry, type JournalFolder, type JournalKind } from '../api/journal';
import { useAuthStore } from '../context/AuthContext';
import ConfirmationDialog from '../components/ConfirmationDialog';
import ErrorMessage from '../components/ErrorMessage';
import JournalEditor from './JournalEditor';
import './Journal.css';

type Selection = { id: string; initial?: JournalEntry };
type ConfirmAction = { title: string; consequence: string; label: string; run: () => Promise<void> };

function JournalWorkspace({ userId }: { userId: string }) {
  const cache = useQueryClient();
  const [view, setView] = useState('all');
  const [kind, setKind] = useState<JournalKind | ''>('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [pane, setPane] = useState<'folders' | 'list' | 'editor'>('list');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const foldersHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const editorPane = useRef<HTMLElement>(null);
  const opened = useRef<{ button: HTMLButtonElement; scrollTop: number } | null>(null);

  const folders = useQuery({
    queryKey: ['journal', userId, 'folders'], gcTime: 0,
    queryFn: ({ signal }) => journalApi.folders(signal),
  });
  const entries = useQuery({
    queryKey: ['journal', userId, 'entries', view, kind, query, page], gcTime: 0,
    queryFn: ({ signal }) => journalApi.entries({ view, kind: kind || undefined, q: query, page }, signal),
  });
  const selected = useQuery({
    queryKey: ['journal', userId, 'entry', selection?.id], gcTime: 0,
    enabled: Boolean(selection && !selection.initial),
    queryFn: ({ queryKey, signal }) => {
      const id = queryKey[3];
      if (!id) throw new Error('No journal entry selected.');
      return journalApi.entry(id, signal);
    },
  });
  const entry = selection?.initial ?? selected.data;
  const folder = folders.data?.find(item => item.id === view);
  const listName = folder?.name ?? (view === 'trash' ? 'Trash' : view === 'unfiled' ? 'Unfiled' : 'All entries');
  const invalidateEntries = useCallback(() => {
    void cache.invalidateQueries({ queryKey: ['journal', userId, 'entries'] });
  }, [cache, userId]);

  useEffect(() => {
    if (pane === 'editor') editorPane.current?.focus();
    else if (pane === 'folders') foldersHeading.current?.focus();
    else if (opened.current) {
      const { button, scrollTop } = opened.current;
      if (button.isConnected && !button.disabled) button.focus({ preventScroll: true });
      else listHeading.current?.focus({ preventScroll: true });
      window.scrollTo({ top: scrollTop, behavior: 'instant' });
      opened.current = null;
    } else listHeading.current?.focus({ preventScroll: true });
  }, [pane]);

  const closeEditor = () => { setSelection(null); setPane('list'); };
  const switchView = (value: string) => {
    setView(value); setPage(0); setSearch(''); setQuery(''); setKind(''); setPane('list');
    setFolderForm(null); setError(''); setStatus('');
  };
  const perform = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true); setError(''); setStatus('');
    try { await action(); }
    catch (failure) { setError(journalError(failure, fallback)); }
    finally { setBusy(false); }
  };
  const saveFolder = (event: FormEvent) => {
    event.preventDefault();
    if (!folderForm) return;
    const name = folderForm.name.trim();
    if (!name) { setError('Enter a folder name.'); return; }
    void perform(async () => {
      const saved = await journalApi.saveFolder(name, folderForm.id);
      await cache.invalidateQueries({ queryKey: ['journal', userId, 'folders'] });
      switchView(saved.id);
      setStatus(folderForm.id ? 'Folder renamed.' : 'Folder created.');
    }, 'Could not save the folder.');
  };
  const removeFolder = (item: JournalFolder) => setConfirm({
    title: 'Delete this folder?',
    consequence: 'Move its entries elsewhere or send them to Trash first. Entries already in Trash will restore to Unfiled.',
    label: 'Delete folder',
    run: async () => {
      await journalApi.deleteFolder(item.id);
      await cache.invalidateQueries({ queryKey: ['journal', userId, 'folders'] });
      invalidateEntries();
      switchView('all'); setStatus('Folder deleted.');
    },
  });
  const openNew = (button: HTMLButtonElement) => {
    opened.current = { button, scrollTop: window.scrollY };
    const id = crypto.randomUUID();
    setSelection({ id, initial: { id, title: '', subtitle: '', kind: kind || 'note',
      folder_id: folder?.id ?? null, content: { type: 'doc', content: [{ type: 'paragraph' }] },
      revision: 0, created_at: '', updated_at: '', trashed_at: null } });
    setPane('editor');
  };

  return <div className={`journal journal-show-${pane}`}>
    <header>
      <h1>Journal</h1>
      <p>Write notes, keep a diary, and reflect on your day or meditation practice.</p>
    </header>
    {error && <ErrorMessage message={error} onDismiss={() => setError('')} />}
    {status && <p role="status">{status}</p>}
    <div className="journal-layout">
      <section className="journal-panel journal-folders" aria-labelledby="journal-folders">
        <h2 id="journal-folders" ref={foldersHeading} tabIndex={-1}>Folders</h2>
        <button type="button" className="btn-primary" disabled={busy || !!selection || folders.isPending || folders.isError}
          onClick={() => { setError(''); setFolderForm({ name: '' }); }}>New folder</button>
        {folders.isPending && <p role="status">Loading folders…</p>}
        {folders.isError && <ErrorMessage message="Could not load folders." onRetry={() => { void folders.refetch(); }} retrying={folders.isFetching} />}
        <ul className="journal-items">
          {[{ id: 'all', name: 'All entries' }, { id: 'unfiled', name: 'Unfiled' },
            ...(folders.data ?? []), { id: 'trash', name: 'Trash' }].map(item =>
            <li key={item.id}><button type="button" className="btn-secondary journal-pick" aria-pressed={view === item.id}
              disabled={busy || !!selection} onClick={() => { switchView(item.id); listHeading.current?.focus(); }}>{item.name}</button></li>)}
        </ul>
        {folderForm && <form className="journal-fields" onSubmit={saveFolder}>
          <label>Folder name<input required maxLength={100} value={folderForm.name} autoFocus
            onChange={event => setFolderForm({ ...folderForm, name: event.target.value })} /></label>
          <div className="journal-row">
            <button type="submit" className="btn-primary" disabled={busy || !!selection}>Save folder</button>
            <button type="button" className="btn-secondary" disabled={busy || !!selection} onClick={() => setFolderForm(null)}>Cancel</button>
          </div>
        </form>}
      </section>
      <section className="journal-panel journal-list" aria-labelledby="journal-list">
        <button type="button" className="btn-secondary journal-mobile-folders" disabled={!!selection}
          onClick={() => setPane('folders')}>Browse folders</button>
        <h2 id="journal-list" ref={listHeading} tabIndex={-1}>{listName}</h2>
        <div className="journal-row">
          {view !== 'trash' && <button type="button" className="btn-primary" disabled={!!selection || busy || folders.isError || folders.isPending || entries.isError}
            onClick={event => openNew(event.currentTarget)}>New entry</button>}
          {folder && <details>
            <summary>Folder options</summary>
            <div className="journal-row">
              <button type="button" className="btn-secondary" disabled={busy || !!selection}
                onClick={() => { setFolderForm(folder); setPane('folders'); }}>Rename folder</button>
              <button type="button" className="btn-danger" disabled={busy || !!selection} onClick={() => removeFolder(folder)}>Delete folder</button>
            </div>
          </details>}
        </div>
        <form className="journal-fields" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); setPage(0); }}>
          <label>Search entries<input type="search" maxLength={160} value={search} disabled={!!selection}
            onChange={event => { setSearch(event.target.value); if (!event.target.value) { setQuery(''); setPage(0); } }} /></label>
          <label>Filter by type<select disabled={!!selection} value={kind}
            onChange={event => { setKind(event.target.value as JournalKind | ''); setPage(0); }}>
            <option value="">All types</option>
            {Object.entries(journalKinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>
          <button type="submit" className="btn-secondary" disabled={!!selection}>Search</button>
        </form>
        {entries.isError ? <ErrorMessage message="Could not load journal entries." onRetry={() => { void entries.refetch(); }} retrying={entries.isFetching} />
          : entries.isPending ? <p role="status">Loading entries…</p>
          : <>
            {!entries.data.entries.length && <p>{query || kind ? 'No matching entries.' : view === 'trash' ? 'Trash is empty.' : 'No entries here yet.'}</p>}
            <ul className="journal-items">
              {entries.data.entries.map(item => <li className="journal-entry" key={item.id}>
                <button type="button" className="btn-secondary journal-pick" disabled={busy || !!selection || folders.isError || folders.isPending}
                  onClick={event => {
                    opened.current = { button: event.currentTarget, scrollTop: window.scrollY };
                    setSelection({ id: item.id }); setPane('editor');
                  }}>
                  <strong>{journalTitle(item)}</strong>
                  {item.subtitle && <span>{item.subtitle}</span>}
                  <span>{journalKinds[item.kind]} · {new Date(item.updated_at).toLocaleDateString()}</span>
                </button>
                {view === 'trash' && <div className="journal-row">
                  <button type="button" className="btn-secondary" disabled={busy || !!selection} onClick={() => {
                    void perform(async () => { await journalApi.trash(item, false); invalidateEntries(); setStatus('Entry restored.'); }, 'Could not restore the entry.');
                  }}>Restore</button>
                  <button type="button" className="btn-danger" disabled={busy || !!selection} onClick={() => setConfirm({
                    title: 'Permanently delete this entry?', consequence: 'The entry cannot be restored after permanent deletion.',
                    label: 'Permanently delete',
                    run: async () => { await journalApi.deleteEntry(item); invalidateEntries(); setStatus('Entry permanently deleted.'); },
                  })}>Delete forever</button>
                </div>}
              </li>)}
            </ul>
            {(page > 0 || entries.data.hasMore) && <div className="journal-row">
              <button type="button" className="btn-secondary" disabled={!!selection || page === 0} onClick={() => setPage(page - 1)}>Previous page</button>
              <button type="button" className="btn-secondary" disabled={!!selection || !entries.data.hasMore} onClick={() => setPage(page + 1)}>Next page</button>
            </div>}
          </>}
      </section>
      <section className="journal-panel journal-editor" aria-label="Entry editor" ref={editorPane} tabIndex={-1}>
        {!selection ? <p>Open an entry or start writing a new one.</p>
          : entry ? <JournalEditor key={`${entry.id}:${editorVersion}`} initial={entry} folders={folders.data ?? []}
            onClose={closeEditor} onSaved={invalidateEntries}
            onTrash={async item => { await journalApi.trash(item, true); invalidateEntries(); closeEditor(); setStatus('Entry moved to Trash.'); }}
            onReload={async id => {
              const latest = await journalApi.entry(id);
              setSelection({ id, initial: latest }); setEditorVersion(version => version + 1);
            }} />
          : <>
            <button type="button" className="btn-secondary" onClick={closeEditor}>Back to entries</button>
            {selected.isError ? <ErrorMessage message="Could not load this entry." onRetry={() => { void selected.refetch(); }} retrying={selected.isFetching} />
              : <p role="status">Loading entry…</p>}
          </>}
      </section>
    </div>
    {confirm && <ConfirmationDialog title={confirm.title} consequence={confirm.consequence} confirmLabel={confirm.label}
      onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); void perform(confirm.run, 'Could not complete the journal action.'); }} />}
  </div>;
}

export default function Journal() {
  const userId = useAuthStore(state => state.user?.id);
  return userId ? <JournalWorkspace key={userId} userId={userId} /> : <ErrorMessage message="Could not load the signed-in account." />;
}
