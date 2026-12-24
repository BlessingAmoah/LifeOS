import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { journalApi, journalError, journalKinds, journalTitle, type JournalEntry, type JournalFolder, type JournalKind, type JournalSummary } from '../api/journal';
import { useAuthStore } from '../context/AuthContext';
import ConfirmationDialog from '../components/ConfirmationDialog';
import ErrorMessage from '../components/ErrorMessage';
import JournalEditor from './JournalEditor';
import JournalDropdown from './JournalDropdown';
import JournalMoveDialog from './JournalMoveDialog';
import './Journal.css';

type Selection = { id: string; initial?: JournalEntry };
type ConfirmAction = { title: string; consequence: string; label: string; run: () => Promise<void> };
const folderPreviewLimit = 4;
const journalViews = [{ id: 'all', name: 'All entries' }, { id: 'unfiled', name: 'Unfiled' }, { id: 'trash', name: 'Trash' }];

function JournalWorkspace({ userId }: { userId: string }) {
  const cache = useQueryClient();
  const [view, setView] = useState('all');
  const [kind, setKind] = useState<JournalKind | ''>('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string } | null>(null);
  const [showAllFolders, setShowAllFolders] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [moving, setMoving] = useState<JournalSummary | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const editorPane = useRef<HTMLElement>(null);
  const opened = useRef<{ trigger: HTMLElement | null; scrollTop: number } | null>(null);
  const folderFormTrigger = useRef<HTMLElement | null>(null);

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
  const allFolders = folders.data ?? [];
  const folderPreview = allFolders.slice(0, folderPreviewLimit);
  if (folder && !folderPreview.includes(folder)) folderPreview[folderPreviewLimit - 1] = folder;
  const visibleFolders = showAllFolders ? allFolders : folderPreview;
  const listName = folder?.name ?? (view === 'trash' ? 'Trash' : view === 'unfiled' ? 'Unfiled' : 'All entries');
  const editing = Boolean(selection);
  const invalidateEntries = useCallback(() => {
    void cache.invalidateQueries({ queryKey: ['journal', userId, 'entries'] });
  }, [cache, userId]);

  useEffect(() => {
    if (editing) editorPane.current?.focus();
    else if (opened.current) {
      const { trigger, scrollTop } = opened.current;
      if (trigger?.isConnected && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true });
      else listHeading.current?.focus({ preventScroll: true });
      window.scrollTo({ top: scrollTop, behavior: 'instant' });
      opened.current = null;
    }
  }, [editing]);

  const closeEditor = () => setSelection(null);
  const switchView = (value: string) => {
    setView(value); setPage(0); setSearch(''); setQuery(''); setKind('');
    setFolderForm(null); setError(''); setStatus('');
    listHeading.current?.focus();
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
      if (view === item.id) switchView('all');
      setStatus('Folder deleted.');
    },
  });
  const openNew = (type: JournalKind, trigger: HTMLElement | null) => {
    opened.current = { trigger, scrollTop: window.scrollY };
    const id = crypto.randomUUID();
    setSelection({ id, initial: { id, title: '', subtitle: '', kind: type,
      folder_id: folder?.id ?? null, content: { type: 'doc', content: [{ type: 'paragraph' }] },
      revision: 0, created_at: '', updated_at: '', trashed_at: null } });
  };
  const openFolderForm = (trigger: HTMLElement | null, item?: JournalFolder) => {
    folderFormTrigger.current = trigger;
    setError(''); setStatus(''); setFolderForm(item ?? { name: '' });
  };
  const openEntry = (item: JournalSummary, trigger: HTMLElement | null) => {
    opened.current = { trigger, scrollTop: window.scrollY };
    setSelection({ id: item.id });
  };
  const sendToTrash = async (item: JournalSummary) => {
    await journalApi.trash(item, true);
    invalidateEntries(); closeEditor(); setStatus('Entry moved to Trash.');
  };

  return <div className="journal">
    <header className="journal-heading" hidden={editing}>
      <h1>Journal</h1>
      <JournalDropdown label="New" primary>{close => <>
        {view !== 'trash' && Object.entries(journalKinds).map(([type, label]) =>
          <button key={type} type="button" disabled={busy || !folders.isSuccess || entries.isError}
            onClick={() => openNew(type as JournalKind, close())}>{label}</button>)}
        <button type="button" disabled={busy || !folders.isSuccess}
          onClick={() => openFolderForm(close())}>Folder</button>
      </>}</JournalDropdown>
    </header>
    {error && <ErrorMessage message={error} onDismiss={() => setError('')} />}
    {status && <p role="status">{status}</p>}
    <div className="journal-layout" hidden={editing}>
      <section className="journal-panel journal-folders" aria-labelledby="journal-folders">
        <h2 id="journal-folders">Folders</h2>
        {folderForm && <form className="journal-fields" onSubmit={saveFolder}>
          <label>Folder name<input key={folderForm.id ?? 'new'} required maxLength={100} value={folderForm.name} autoFocus
            onChange={event => setFolderForm({ ...folderForm, name: event.target.value })} /></label>
          <div className="journal-row">
            <button type="submit" className="btn-primary" disabled={busy || !!selection}>Save folder</button>
            <button type="button" className="btn-secondary" disabled={busy || !!selection} onClick={() => {
              setFolderForm(null); folderFormTrigger.current?.focus();
            }}>Cancel</button>
          </div>
        </form>}
        <nav className="journal-views" aria-label="Journal views">
          {journalViews.map(item => <button key={item.id} type="button" className="btn-secondary"
            aria-pressed={view === item.id} disabled={busy} onClick={() => switchView(item.id)}>{item.name}</button>)}
        </nav>
        {folders.isPending && <p role="status">Loading folders…</p>}
        {folders.isError && <ErrorMessage message="Could not load folders." onRetry={() => { void folders.refetch(); }} retrying={folders.isFetching} />}
        {visibleFolders.length > 0 && <ul id="journal-folder-grid" className="journal-items journal-folder-grid" aria-label="Personal folders">
          {visibleFolders.map(item => <li key={item.id} className="journal-folder-card">
            <button type="button" className="btn-secondary journal-pick journal-folder-tile" aria-pressed={view === item.id}
              disabled={busy} onClick={() => switchView(item.id)}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
                <path d="M3 5h6l2 2h10v12H3z" />
              </svg>
              <span>{item.name}</span>
            </button>
            <JournalDropdown icon label={`Options for folder ${item.name}`}>{close => <>
              <button type="button" disabled={busy} onClick={() => openFolderForm(close(), item)}>Rename folder</button>
              <button type="button" disabled={busy} onClick={() => { close(); removeFolder(item); }}>Delete folder</button>
            </>}</JournalDropdown>
          </li>)}
        </ul>}
        {allFolders.length > folderPreviewLimit && <button type="button" className="btn-secondary journal-more-folders"
          aria-expanded={showAllFolders} aria-controls="journal-folder-grid" onClick={() => setShowAllFolders(!showAllFolders)}>
          {showAllFolders ? 'Show fewer folders' : `Show all ${allFolders.length} folders`}
        </button>}
      </section>
      <section className="journal-panel journal-list" aria-labelledby="journal-list">
        <div className="journal-heading">
          <h2 id="journal-list" ref={listHeading} tabIndex={-1}>{listName}</h2>
        </div>
        <form className="journal-search" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); setPage(0); }}>
          <input type="search" aria-label="Search entries" placeholder="Search entries" maxLength={160} value={search}
            onChange={event => { setSearch(event.target.value); if (!event.target.value) { setQuery(''); setPage(0); } }} />
          <button type="submit" className="btn-secondary">Search</button>
          <JournalDropdown label={kind ? 'Filters (1)' : 'Filters'}>{close => <>
            <button type="button" aria-pressed={!kind} onClick={() => { setKind(''); setPage(0); close(); }}>All types</button>
            {Object.entries(journalKinds).map(([key, name]) => <button key={key} type="button" aria-pressed={kind === key}
              onClick={() => { setKind(key as JournalKind); setPage(0); close(); }}>{name}</button>)}
          </>}</JournalDropdown>
        </form>
        {entries.isError ? <ErrorMessage message="Could not load journal entries." onRetry={() => { void entries.refetch(); }} retrying={entries.isFetching} />
          : entries.isPending ? <p role="status">Loading entries…</p>
          : <>
            {!entries.data.entries.length && <p>{query || kind ? 'No matching entries.' : view === 'trash' ? 'Trash is empty.' : 'No entries here yet.'}</p>}
            <ul className="journal-items">
              {entries.data.entries.map(item => <li className="journal-entry" key={item.id}>
                <button type="button" className="btn-secondary journal-pick" disabled={busy || !!selection || folders.isError || folders.isPending}
                  onClick={event => openEntry(item, event.currentTarget)}>
                  <strong>{journalTitle(item)}</strong>
                  {item.subtitle && <span>{item.subtitle}</span>}
                  <span>{journalKinds[item.kind]} · {new Date(item.updated_at).toLocaleDateString()}</span>
                </button>
                <JournalDropdown icon label={`Options for entry ${journalTitle(item)}`}>{close => <>
                  <button type="button" disabled={busy || !folders.isSuccess} onClick={() => openEntry(item, close())}>
                    {view === 'trash' ? 'View entry' : 'Edit entry'}
                  </button>
                  {view === 'trash' ? <>
                    <button type="button" disabled={busy} onClick={() => {
                      close();
                      void perform(async () => { await journalApi.trash(item, false); invalidateEntries(); setStatus('Entry restored.'); }, 'Could not restore the entry.');
                    }}>Restore</button>
                    <button type="button" disabled={busy} onClick={() => { close(); setConfirm({
                      title: 'Permanently delete this entry?', consequence: 'The entry cannot be restored after permanent deletion.',
                      label: 'Permanently delete',
                      run: async () => { await journalApi.deleteEntry(item); invalidateEntries(); setStatus('Entry permanently deleted.'); },
                    }); }}>Delete forever</button>
                  </> : <>
                    <button type="button" disabled={busy || !folders.isSuccess} onClick={() => { close(); setMoving(item); }}>Move to folder</button>
                    <button type="button" disabled={busy} onClick={() => { close(); setConfirm({
                      title: 'Send entry to Trash?', consequence: 'You can restore this entry from Trash.', label: 'Send to Trash',
                      run: () => sendToTrash(item),
                    }); }}>Send to Trash</button>
                  </>}
                </>}</JournalDropdown>
              </li>)}
            </ul>
            {(page > 0 || entries.data.hasMore) && <div className="journal-row">
              <button type="button" className="btn-secondary" disabled={!!selection || page === 0} onClick={() => setPage(page - 1)}>Previous page</button>
              <button type="button" className="btn-secondary" disabled={!!selection || !entries.data.hasMore} onClick={() => setPage(page + 1)}>Next page</button>
            </div>}
          </>}
      </section>
    </div>
    {editing && <section className="journal-panel journal-editor" aria-label="Entry editor" ref={editorPane} tabIndex={-1}>
        {entry ? <JournalEditor key={`${entry.id}:${editorVersion}`} initial={entry} folders={allFolders}
            onClose={closeEditor} onSaved={invalidateEntries}
            onTrash={sendToTrash}
            onReload={async id => {
              const latest = await journalApi.entry(id);
              setSelection({ id, initial: latest }); setEditorVersion(version => version + 1);
            }} />
          : <>
            <button type="button" className="btn-secondary" onClick={closeEditor}>Back to entries</button>
            {selected.isError ? <ErrorMessage message="Could not load this entry." onRetry={() => { void selected.refetch(); }} retrying={selected.isFetching} />
              : <p role="status">Loading entry…</p>}
          </>}
      </section>}
    {confirm && <ConfirmationDialog title={confirm.title} consequence={confirm.consequence} confirmLabel={confirm.label}
      onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); void perform(confirm.run, 'Could not complete the journal action.'); }} />}
    {moving && <JournalMoveDialog currentFolder={moving.folder_id} folders={allFolders} onClose={() => setMoving(null)}
      onMove={async target => {
        await journalApi.move(moving, target);
        invalidateEntries(); setStatus('Entry moved.');
      }} />}
  </div>;
}

export default function Journal() {
  const userId = useAuthStore(state => state.user?.id);
  return userId ? <JournalWorkspace key={userId} userId={userId} /> : <ErrorMessage message="Could not load the signed-in account." />;
}
