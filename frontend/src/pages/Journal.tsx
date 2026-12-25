import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { journalApi, journalError, journalKinds, journalTitle, type JournalEntry, type JournalFolder, type JournalKind, type JournalSummary } from '../api/journal';
import { useAuthStore } from '../context/AuthContext';
import ConfirmationDialog from '../components/ConfirmationDialog';
import ErrorMessage from '../components/ErrorMessage';
import NavigationArrow from '../components/NavigationArrow';
import JournalEditor from './JournalEditor';
import JournalDropdown from './JournalDropdown';
import JournalMoveDialog from './JournalMoveDialog';
import WorkspaceWriting from '../components/WorkspaceWriting';
import { useWorkspacePreferences, readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import './Journal.css';

type Selection = { id: string; initial?: JournalEntry };
type ConfirmAction = { title: string; consequence: string; label: string; run: () => Promise<void> };
type Layout = 'list' | 'grid';
const journalHome = '/dashboard/journal';
const collectionPath = (id: string) => `${journalHome}?${new URLSearchParams({ view: id })}`;
const collectionLinkId = (id: string) => `journal-collection-${id}`;
const emptyFilters = { kind: '' as JournalKind | '', search: '', query: '', page: 0, expanded: false };
const foldersPerPage = 6;
const recentEntryLimit = 3;

function JournalLayoutOptions({ label, layout, onChange }: { label: string; layout: Layout; onChange: (layout: Layout) => void }) {
  return <div className="journal-row journal-layout-options" role="group" aria-label={label}>
    {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
      aria-pressed={layout === mode} onClick={() => onChange(mode)}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
  </div>;
}

function JournalWorkspace({ userId }: { userId: string }) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const { key: locationKey, state, search: locationSearch, hash } = useLocation();
  const [params] = useSearchParams();
  const linkedId = params.get('entry');
  const view = params.get('view');
  const isHome = view === null;
  const fileView = view ?? 'all';
  const inTrash = view === 'trash';
  const isFolderView = !isHome && !inTrash;
  const [collectionFilters, setCollectionFilters] = useState(() => new Map<string, typeof emptyFilters>());
  const { kind, search, query, page, expanded } = collectionFilters.get(fileView) ?? emptyFilters;
  const updateFilters = (changes: Partial<typeof emptyFilters>) => {
    setCollectionFilters(previous => new Map(previous).set(fileView, { ...emptyFilters, ...previous.get(fileView), ...changes }));
  };
  const [localSelection, setSelection] = useState<Selection | null>(null);
  const selection = localSelection ?? (linkedId ? { id: linkedId } : null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [trashed, setTrashed] = useState<JournalSummary | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [moving, setMoving] = useState<JournalSummary | null>(null);
  const [folderPage, setFolderPage] = useState(0);
  const folderLayoutKey = `lifeos-journal-folder-layout:${userId}`;
  const entryLayoutKey = `lifeos-journal-folder-entry-layout:${userId}`;
  const unfiledHiddenKey = `lifeos-journal-unfiled-hidden:${userId}`;
  const [unfiledHidden, setUnfiledHidden] = useState(() => readLocalWorkspace<boolean>(unfiledHiddenKey, false) === true);
  const [folderLayout, setFolderLayout] = useState<Layout>(() =>
    readLocalWorkspace<string>(folderLayoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [entryLayout, setEntryLayout] = useState<Layout>(() =>
    readLocalWorkspace<string>(entryLayoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const foldersHeading = useRef<HTMLHeadingElement>(null);
  const entriesHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const editorPane = useRef<HTMLElement>(null);
  const opened = useRef<{ trigger: HTMLElement | null; scrollTop: number } | null>(null);
  const folderFormTrigger = useRef<HTMLElement | null>(null);
  const previousView = useRef(view);
  const folderScroll = useRef(0);
  const openedShortcut = useRef<string | null>(null);

  const folders = useQuery({
    queryKey: ['journal', userId, 'folders'], gcTime: 0,
    queryFn: ({ signal }) => journalApi.folders(signal),
  });
  const allFolders = folders.data ?? [];
  const folderLinks = !folders.isSuccess ? [] :
    unfiledHidden ? allFolders : [...allFolders, { id: 'unfiled', name: 'Unfiled' }];
  const activeFolderPage = Math.min(folderPage, Math.max(0, Math.ceil(folderLinks.length / foldersPerPage) - 1));
  const folderOffset = activeFolderPage * foldersPerPage;
  const visibleFolders = folderLinks.slice(folderOffset, folderOffset + foldersPerPage);
  const previousFolderIndex = folderLinks.findIndex(item => item.id === previousView.current);
  const folder = allFolders.find(item => item.id === view);
  const collectionAvailable = isHome || inTrash || view === 'unfiled' || Boolean(folder);
  const entries = useQuery({
    queryKey: ['journal', userId, 'entries', fileView, kind, query, page], gcTime: 0,
    enabled: collectionAvailable,
    queryFn: ({ signal }) => journalApi.entries({ view: fileView, kind: kind || undefined, q: query, page }, signal),
  });
  const filtered = Boolean(kind || query);
  const recent = isHome && !expanded && !filtered;
  const visibleEntries = recent ? entries.data?.entries.slice(0, recentEntryLimit) : entries.data?.entries;
  const firstEntry = isHome && !filtered && !search && page === 0 && folders.isSuccess && !folders.isFetching &&
    entries.isSuccess && !entries.isFetching && !entries.data.entries.length && !entries.data.hasMore;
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
  const { pin, isPinned, preferences } = useWorkspacePreferences();
  const recoveryKey = `lifeos-journal-recovery:${userId}`;
  type Recovery = import('./JournalEditor').JournalRecovery;
  const loadRecoveries = useCallback(() => {
    const saved = readLocalWorkspace<Recovery[]>(recoveryKey, []);
    return Array.isArray(saved) ? saved.filter(value =>
      typeof value?.record?.id === 'string' && value.draft?.content?.type === 'doc') : [];
  }, [recoveryKey]);
  const [recoveries, setRecoveries] = useState<Recovery[]>(() => preferences.recoverDrafts ? loadRecoveries() : []);
  const recovery = recoveries[0];
  const [resumeId, setResumeId] = useState<string | null>(null);
  const updateRecovery = useCallback((id: string, value: Recovery | null) => {
    const saved = loadRecoveries();
    if (!value && !saved.some(item => item?.record?.id === id)) return;
    const rest = saved.filter(item => item?.record?.id !== id);
    const next = value ? [value, ...rest].slice(0, 10) : rest;
    if (writeLocalWorkspace(recoveryKey, next.length ? next : null)) setRecoveries(next);
  }, [recoveryKey, loadRecoveries]);
  const listName = inTrash ? 'Trash' : view === 'unfiled' ? 'Unfiled' : folder?.name ?? 'Folder';
  const editing = Boolean(selection);
  const invalidateEntries = useCallback(() => {
    void cache.invalidateQueries({ queryKey: ['journal', userId, 'entries'] });
  }, [cache, userId]);

  useEffect(() => {
    if (linkedId) setSelection(current => current?.id === linkedId ? current : null);
  }, [linkedId]);

  useEffect(() => {
    const from = previousView.current;
    if (from === view) return;
    opened.current = null;
    if (localSelection) { setSelection(null); return; }
    if (view === null && previousFolderIndex >= 0) {
      const returnPage = Math.floor(previousFolderIndex / foldersPerPage);
      if (returnPage !== activeFolderPage) { setFolderPage(returnPage); return; }
    }
    previousView.current = view;
    setFolderForm(null);
    const trigger = view === null && from ? document.getElementById(collectionLinkId(from)) : null;
    (trigger ?? pageHeading.current)?.focus({ preventScroll: true });
    window.scrollTo({ top: view === null ? folderScroll.current : 0, behavior: 'instant' });
  }, [view, localSelection, previousFolderIndex, activeFolderPage]);

  useEffect(() => {
    if (editing) editorPane.current?.focus();
    else if (opened.current) {
      const { trigger, scrollTop } = opened.current;
      if (trigger?.isConnected && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true });
      else pageHeading.current?.focus({ preventScroll: true });
      window.scrollTo({ top: scrollTop, behavior: 'instant' });
      opened.current = null;
    }
  }, [editing]);

  const closeEditor = () => {
    setSelection(null);
    setResumeId(null);
    if (linkedId) {
      const next = new URLSearchParams(params);
      next.delete('entry');
      navigate({ pathname: journalHome, search: next.toString() }, { replace: true });
    }
  };
  const beforeCollectionChange = () => {
    if (view === null) folderScroll.current = window.scrollY;
    setFolderForm(null);
    setError('');
    setStatus('');
  };
  const followCollection = (event: MouseEvent<HTMLAnchorElement>) => {
    if (busy) event.preventDefault();
    else if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) beforeCollectionChange();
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
      beforeCollectionChange();
      if (view !== saved.id) navigate(collectionPath(saved.id));
      else pageHeading.current?.focus();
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
      if (view === item.id) navigate(journalHome, { replace: true });
      setStatus('Folder deleted.');
    },
  });
  const folderId = folder?.id ?? null;
  const openNew = useCallback((type: JournalKind, trigger: HTMLElement | null, title = '') => {
    opened.current = { trigger, scrollTop: window.scrollY };
    const id = crypto.randomUUID();
    setSelection({ id, initial: { id, title, subtitle: '', kind: type,
      folder_id: folderId, content: { type: 'doc', content: [{ type: 'paragraph' }] },
      revision: 0, created_at: '', updated_at: '', trashed_at: null } });
  }, [folderId]);
  const shortcutRequested = view === null && state?.newJournalEntry === true;
  useEffect(() => {
    if (!shortcutRequested || !folders.isSuccess || editing || openedShortcut.current === locationKey) return;
    openedShortcut.current = locationKey;
    navigate({ pathname: journalHome, search: locationSearch, hash }, { replace: true });
    openNew('note', null);
  }, [shortcutRequested, folders.isSuccess, editing, locationKey, navigate, locationSearch, hash, openNew]);
  const openFolderForm = (trigger: HTMLElement | null, item?: JournalFolder) => {
    folderFormTrigger.current = trigger;
    setError(''); setStatus(''); setFolderForm(item ?? { name: '' });
  };
  const openEntry = (item: JournalSummary, trigger: HTMLElement | null) => {
    opened.current = { trigger, scrollTop: window.scrollY };
    const next = new URLSearchParams(params);
    next.set('entry', item.id);
    navigate({ pathname: journalHome, search: next.toString() });
  };
  const sendToTrash = async (item: JournalSummary) => {
    const saved = await journalApi.trash(item, true);
    setTrashed(saved.data);
    invalidateEntries(); closeEditor(); setStatus('Entry moved to Trash.');
  };
  const folderActions = (item: JournalFolder, onFolderPage = false) =>
    <JournalDropdown icon={!onFolderPage} label={onFolderPage ? 'Folder options' : `Options for folder ${item.name}`}>{close => <>
      <button type="button" disabled={busy} onClick={() => openFolderForm(close(), item)}>Rename folder</button>
      <button type="button" onClick={() => { close(); pin({ path: collectionPath(item.id), label: item.name }); }}>
        {isPinned(collectionPath(item.id)) ? 'Unpin folder' : 'Pin folder'}
      </button>
      <button type="button" disabled={busy} onClick={() => { close(); removeFolder(item); }}>Delete folder</button>
    </>}</JournalDropdown>;
  const setUnfiledVisibility = (hidden: boolean) => {
    if (hidden && view === 'unfiled') {
      beforeCollectionChange();
      navigate(journalHome, { replace: true });
    } else if (isHome) foldersHeading.current?.focus({ preventScroll: true });
    setUnfiledHidden(hidden);
    writeLocalWorkspace(unfiledHiddenKey, hidden);
    setStatus(hidden ? 'Unfiled hidden from Folders. Your entries are unchanged.' : 'Unfiled shown in Folders.');
  };
  const unfiledActions = (onFolderPage: boolean) =>
    <JournalDropdown icon={!onFolderPage} label={onFolderPage ? 'Folder options' : 'Options for Unfiled'}>{close =>
      <button type="button" disabled={busy} onClick={() => { close(); setUnfiledVisibility(!unfiledHidden); }}>
        {unfiledHidden ? 'Show Unfiled' : 'Hide Unfiled'}
      </button>
    }</JournalDropdown>;

  const changeFolderPage = (page: number) => {
    setFolderPage(page);
    foldersHeading.current?.focus({ preventScroll: true });
  };
  const changeEntryPage = (page: number) => {
    updateFilters({ page });
    if (isFolderView) entriesHeading.current?.focus();
  };
  const redesignedBrowser = isHome || isFolderView;
  const folderPanel = <section className="journal-panel journal-home-folders" aria-labelledby="journal-folders-heading">
    <div className="journal-heading">
      <h2 id="journal-folders-heading" ref={foldersHeading} tabIndex={-1}>Folders</h2>
      <button type="button" className="btn-secondary" disabled={busy || !folders.isSuccess}
        onClick={event => openFolderForm(event.currentTarget)}>New folder</button>
    </div>
    <JournalLayoutOptions label="Folder layout" layout={folderLayout} onChange={layout => {
      setFolderLayout(layout);
      writeLocalWorkspace(folderLayoutKey, layout);
    }} />
    {folders.isPending && <p role="status">Loading folders…</p>}
    {folders.isError && <ErrorMessage message="Could not load folders." onRetry={() => { void folders.refetch(); }} retrying={folders.isFetching} />}
    {visibleFolders.length > 0 && <ul className={`journal-items journal-home-folder-items journal-home-folders-${folderLayout}`} aria-label="Personal folders">
      {visibleFolders.map(item => <li key={item.id} className="journal-folder-card">
        <Link id={collectionLinkId(item.id)} className="btn-secondary journal-pick journal-folder-tile"
          to={collectionPath(item.id)} aria-disabled={busy || undefined} onClick={followCollection}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
            <path d="M3 5h6l2 2h10v12H3z" />
          </svg>
          <span>{item.name}</span>
        </Link>
        {item.id === 'unfiled' ? unfiledActions(false) : folderActions(item)}
      </li>)}
    </ul>}
    {folders.isSuccess && !folderLinks.length && <p>No folders yet.</p>}
    {folderLinks.length > foldersPerPage && <div className="journal-row">
      <span role="status">Showing {folderOffset + 1}–{folderOffset + visibleFolders.length} of {folderLinks.length}</span>
      <button type="button" className="btn-secondary" disabled={activeFolderPage === 0}
        aria-label="Previous folders" onClick={() => changeFolderPage(activeFolderPage - 1)}>Previous</button>
      <button type="button" className="btn-secondary" disabled={folderOffset + visibleFolders.length >= folderLinks.length}
        aria-label="Next folders" onClick={() => changeFolderPage(activeFolderPage + 1)}>Next</button>
    </div>}
    <div className="journal-row journal-folder-shortcuts">
      <Link className="btn-secondary" to={collectionPath('trash')} id={collectionLinkId('trash')}
        aria-disabled={busy || undefined} onClick={followCollection}>Trash</Link>
      {unfiledHidden && <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => setUnfiledVisibility(false)}>Show Unfiled</button>}
    </div>
  </section>;

  return <div className="journal">
    {error && <ErrorMessage message={error} onDismiss={() => setError('')} />}
    {status && <p role="status">{status}</p>}
    {trashed && <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
      void perform(async () => {
        await journalApi.trash(trashed, false);
        invalidateEntries(); setTrashed(null); setStatus('Entry restored.');
      }, 'Could not undo moving this entry to Trash.');
    }}>Undo move to Trash</button>}
    <section className={isHome ? 'journal-browser journal-home' : isFolderView ? 'journal-browser journal-folder-view' : 'journal-panel journal-browser'}
      aria-labelledby="journal-page-title" hidden={editing}>
        <header className={`journal-heading${redesignedBrowser ? ' journal-panel journal-intro' : ''}`}>
          <div className="journal-heading-title">
            {view !== null && <Link className="navigation-arrow" to={journalHome} aria-label="Back to folders"
              title="Back to folders" aria-disabled={busy || undefined} onClick={followCollection}>
              <NavigationArrow />{isFolderView && <span>Journal</span>}
            </Link>}
            <h1 id="journal-page-title" ref={pageHeading} tabIndex={-1}>{view === null ? 'Journal' : listName}</h1>
            {isHome && <p>Write something new, pick up a draft, or find a past entry.</p>}
            {isFolderView && <p>{view === 'unfiled' ? 'Entries without a folder' : 'Journal folder'}</p>}
          </div>
          <div className="journal-heading-actions">
            <JournalDropdown label={isHome ? 'New entry' : isFolderView ? 'New entry here' : 'New'} primary>{close => <>
              {!inTrash && collectionAvailable && Object.entries(journalKinds).map(([type, label]) =>
                <button key={type} type="button" disabled={busy || !folders.isSuccess || (view !== null && entries.isError)}
                  onClick={() => openNew(type as JournalKind, close())}>{label}</button>)}
              {!inTrash && <Link to={{ pathname: journalHome, search: locationSearch, hash: '#choose-writing' }}
                onClick={() => close()}>More writing destinations</Link>}
              {!isHome && <button type="button" disabled={busy || !folders.isSuccess}
                onClick={() => openFolderForm(close())}>Folder</button>}
              {!isHome && !inTrash && <button type="button" disabled={busy} onClick={() => {
                close();
                beforeCollectionChange();
                navigate(collectionPath('trash'));
              }}>Trash</button>}
            </>}</JournalDropdown>
            {view === 'unfiled' ? unfiledActions(true) : folder && folderActions(folder, isFolderView)}
          </div>
        </header>
        {!inTrash && hash === '#choose-writing' && <WorkspaceWriting startJournal={(title, reflection) =>
          openNew(reflection ? 'reflection' : 'note', document.activeElement as HTMLElement, title === 'Journal note' ? '' : title)} />}
        {preferences.recoverDrafts && recovery && <div className={`journal-row${isHome ? ' journal-panel journal-home-draft' : ''}`}>
          {isHome && <h2>Resume a draft</h2>}
          {isHome && <p><strong>{journalTitle(recovery.draft)}</strong></p>}
          <p>{recoveries.length === 1 ? 'An unsaved Journal draft is available on this browser.'
            : `${recoveries.length} unsaved Journal drafts are available on this browser. Most recent first.`}</p>
          <button type="button" className="btn-secondary" onClick={() => {
            opened.current = { trigger: document.activeElement as HTMLElement, scrollTop: window.scrollY };
            setResumeId(recovery.record.id);
            setSelection({ id: recovery.record.id, initial: recovery.record });
          }}>Resume draft</button>
          <button type="button" className="btn-secondary" onClick={() => {
            updateRecovery(recovery.record.id, null);
          }}>Discard recovered draft</button>
        </div>}
        {folderForm && <form className={`journal-fields${redesignedBrowser ? ' journal-panel' : ''}`} onSubmit={saveFolder}>
          <label>Folder name<input key={folderForm.id ?? 'new'} required maxLength={100} value={folderForm.name} autoFocus
            onChange={event => setFolderForm({ ...folderForm, name: event.target.value })} /></label>
          <div className="journal-row">
            <button type="submit" className="btn-primary" disabled={busy || !!selection}>Save folder</button>
            <button type="button" className="btn-secondary" disabled={busy || !!selection} onClick={() => {
              setFolderForm(null); folderFormTrigger.current?.focus();
            }}>Cancel</button>
          </div>
        </form>}
        {collectionAvailable && <form className={`journal-search${redesignedBrowser ? ' journal-panel journal-workspace-search' : ''}`}
          onSubmit={event => { event.preventDefault(); updateFilters({ query: search.trim(), page: 0 }); }}>
          <input ref={searchInput} type="search" aria-label={isFolderView ? 'Search this folder' : 'Search entries'}
            placeholder={isFolderView ? 'Search this folder' : 'Search entries'} maxLength={160} value={search}
            onChange={event => { const search = event.target.value; updateFilters(search ? { search } : { search, query: '', page: 0 }); }} />
          <button type="submit" className="btn-secondary">Search</button>
          <JournalDropdown label={kind ? 'Filters (1)' : 'Filters'}>{close => <>
            <button type="button" aria-pressed={!kind} onClick={() => { updateFilters({ kind: '', page: 0 }); close(); }}>All types</button>
            {Object.entries(journalKinds).map(([key, name]) => <button key={key} type="button" aria-pressed={kind === key}
              onClick={() => { updateFilters({ kind: key as JournalKind, page: 0 }); close(); }}>{name}</button>)}
          </>}</JournalDropdown>
          {redesignedBrowser && (filtered || search) && <button type="button" className="btn-secondary"
            onClick={() => {
              updateFilters({ kind: '', query: '', search: '', page: 0 });
              searchInput.current?.focus();
            }}>Clear search</button>}
        </form>}
        <div className={isHome ? 'journal-home-content' : undefined}>
        <section className={redesignedBrowser ? 'journal-panel' : undefined} aria-labelledby={redesignedBrowser ? 'journal-entries-heading' : undefined}>
        {redesignedBrowser && <div className="journal-heading journal-entries-heading">
          <div>
            <h2 id="journal-entries-heading" ref={entriesHeading} tabIndex={isFolderView ? -1 : undefined}>
              {filtered ? 'Search results' : isFolderView ? 'Folder entries' : recent ? 'Recent entries' : 'All entries'}
            </h2>
            {isFolderView && <p>Most recently updated first</p>}
          </div>
          {isFolderView ? collectionAvailable && <JournalLayoutOptions label="Folder entries layout" layout={entryLayout} onChange={layout => {
            setEntryLayout(layout);
            writeLocalWorkspace(entryLayoutKey, layout);
          }} /> : visibleEntries && <span role="status">{visibleEntries.length} {visibleEntries.length === 1 ? 'entry' : 'entries'}</span>}
        </div>}
        {!collectionAvailable ? folders.isPending ? <p role="status">Loading folder…</p>
          : folders.isError ? <ErrorMessage message="Could not load folders." onRetry={() => { void folders.refetch(); }} retrying={folders.isFetching} />
          : <p>This folder is no longer available.</p>
        : <>
        {firstEntry && <button type="button" className="btn-primary" onClick={event => openNew('note', event.currentTarget)}>
          Write your first entry
        </button>}
        {entries.isError ? <ErrorMessage message="Could not load journal entries." onRetry={() => { void entries.refetch(); }} retrying={entries.isFetching} />
          : entries.isPending ? <p role="status">Loading entries…</p> : <>
            {!visibleEntries?.length && !firstEntry && <p>{filtered ? 'No matching entries.' : inTrash ? 'Trash is empty.' : 'No entries here yet.'}</p>}
            {!!visibleEntries?.length && <ul className={`journal-items ${redesignedBrowser ? 'journal-entry-items' : 'journal-file-grid'}${
              isFolderView && entryLayout === 'grid' ? ' journal-entry-items-grid' : ''}`}>
              {visibleEntries.map(item => <li className="journal-entry" key={item.id}>
                <button type="button" className="btn-secondary journal-pick" disabled={busy || !!selection || folders.isError || folders.isPending}
                  onClick={event => openEntry(item, event.currentTarget)}>
                  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
                    <path d="M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h8" />
                  </svg>
                  <strong>{journalTitle(item)}</strong>
                  {item.subtitle && <span className="journal-file-subtitle">{item.subtitle}</span>}
                  <span>{journalKinds[item.kind]} · {new Date(item.updated_at).toLocaleDateString()}
                    {isHome && ` · ${allFolders.find(folder => folder.id === item.folder_id)?.name ?? (item.folder_id ? 'Folder' : 'Unfiled')}`}</span>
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
            </ul>}
            {isHome && !filtered && (expanded || entries.data.entries.length > recentEntryLimit || entries.data.hasMore) &&
              <button type="button" className="btn-secondary" onClick={() => updateFilters({ expanded: !expanded, page: 0 })}>
                {expanded ? 'Show recent entries' : 'Show all entries'}
              </button>}
            {!recent && (isFolderView || page > 0 || entries.data.hasMore) && <div className={isFolderView ? 'journal-heading journal-entry-pagination' : undefined}>
              {isFolderView && <span role="status">{(page > 0 || entries.data.hasMore) && `Page ${page + 1} · `}
                {entries.data.entries.length} {entries.data.entries.length === 1 ? 'entry' : 'entries'}</span>}
              {(page > 0 || entries.data.hasMore) && <div className="journal-row">
                <button type="button" className="btn-secondary" disabled={!!selection || page === 0} onClick={() => changeEntryPage(page - 1)}>Previous page</button>
                <button type="button" className="btn-secondary" disabled={!!selection || !entries.data.hasMore} onClick={() => changeEntryPage(page + 1)}>Next page</button>
              </div>}
            </div>}
          </>}
        </>}
        </section>
        {isHome && folderPanel}
        </div>
      </section>
    {editing && <section className="journal-panel journal-editor" aria-label="Entry editor" ref={editorPane} tabIndex={-1}>
        {entry ? <JournalEditor key={`${entry.id}:${editorVersion}`} initial={entry} folders={allFolders}
            backLabel={view === null ? 'Back to folders' : 'Back to entries'}
            onClose={closeEditor} onSaved={invalidateEntries}
            recovery={resumeId === entry.id ? recoveries.find(item => item.record.id === entry.id) : null}
            onRecovery={preferences.recoverDrafts ? updateRecovery : undefined}
            onTrash={sendToTrash}
            onReload={async id => {
              const latest = await journalApi.entry(id);
              setSelection({ id, initial: latest }); setEditorVersion(version => version + 1);
            }} />
          : <>
            <button type="button" className="navigation-arrow" aria-label="Back to entries" title="Back to entries"
              onClick={closeEditor}><NavigationArrow /></button>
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
  const [params] = useSearchParams();
  const view = params.get('view');
  if (view === 'all') return <Navigate to={journalHome} replace />;
  return userId ? <JournalWorkspace key={userId} userId={userId} /> : <ErrorMessage message="Could not load the signed-in account." />;
}
