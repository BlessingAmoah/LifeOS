import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { format } from 'date-fns';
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
import { journalFolderTrail } from '../utils/journalFolders';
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
const writingStarts: { kind: JournalKind; hint: string }[] = [
  { kind: 'note', hint: 'An empty page' },
  { kind: 'diary', hint: 'Remember the day' },
  { kind: 'reflection', hint: 'Make sense of an experience' },
  { kind: 'meditation', hint: 'Record your practice' },
];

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
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string; parentId: string | null } | null>(null);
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
  const folderFormDialog = useRef<HTMLDialogElement>(null);
  const createdSubfolder = useRef<string | null>(null);
  const previousView = useRef(view);
  const folderScroll = useRef(new Map<string | null, number>());
  const openedShortcut = useRef<string | null>(null);

  const folders = useQuery({
    queryKey: ['journal', userId, 'folders'], gcTime: 0,
    queryFn: ({ signal }) => journalApi.folders(signal),
  });
  const allFolders = folders.data ?? [];
  const foldersById = new Map(allFolders.map(item => [item.id, item]));
  const folder = view ? foldersById.get(view) : undefined;
  const trail = journalFolderTrail(folder?.id ?? null, foldersById);
  const directFolders = allFolders.filter(item => (item.parent_id ?? null) === view);
  const folderLinks = !isHome || !folders.isSuccess ? [] : !unfiledHidden
    ? [...directFolders, { id: 'unfiled', name: 'Unfiled', parent_id: null }] : directFolders;
  const activeFolderPage = Math.min(folderPage, Math.max(0, Math.ceil(folderLinks.length / foldersPerPage) - 1));
  const folderOffset = activeFolderPage * foldersPerPage;
  const visibleFolders = folderLinks.slice(folderOffset, folderOffset + foldersPerPage);
  const previousFolderIndex = folderLinks.findIndex(item => item.id === previousView.current);
  const collectionAvailable = isHome || inTrash || view === 'unfiled' || Boolean(folder);
  const entries = useQuery({
    queryKey: ['journal', userId, 'entries', fileView, kind, query, page], gcTime: 0,
    enabled: collectionAvailable,
    queryFn: ({ signal }) => journalApi.entries({ view: fileView, kind: kind || undefined, q: query, page }, signal),
  });
  const filtered = Boolean(kind || query);
  const recent = isHome && !expanded && !filtered;
  const visibleEntries = recent ? entries.data?.entries.slice(0, recentEntryLimit) : entries.data?.entries;
  const contentsFolders = folder && page === 0 && !kind
    ? directFolders.filter(item => item.name.toLowerCase().includes(query.toLowerCase())) : [];
  const resultsCount = contentsFolders.length + (visibleEntries?.length ?? 0);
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
    if (!inTrash || page === 0 || !entries.isSuccess || entries.isFetching || entries.data.entries.length) return;
    setCollectionFilters(previous => {
      const current = previous.get('trash');
      if (!current || current.page !== page || current.query !== query || current.kind !== kind) return previous;
      return new Map(previous).set('trash', { ...current, page: page - 1 });
    });
  }, [inTrash, page, entries.isSuccess, entries.isFetching, entries.data, query, kind]);

  useEffect(() => {
    if (linkedId) setSelection(current => current?.id === linkedId ? current : null);
  }, [linkedId]);

  useEffect(() => {
    const from = previousView.current;
    if (from === view) return;
    opened.current = null;
    if (localSelection) { setSelection(null); return; }
    if (previousFolderIndex >= 0) {
      const returnPage = Math.floor(previousFolderIndex / foldersPerPage);
      if (returnPage !== activeFolderPage) { setFolderPage(returnPage); return; }
    }
    previousView.current = view;
    setFolderForm(null);
    const trigger = from ? document.getElementById(collectionLinkId(from)) : null;
    (trigger ?? pageHeading.current)?.focus({ preventScroll: true });
    window.scrollTo({ top: trigger || view === null ? folderScroll.current.get(view) ?? 0 : 0, behavior: 'instant' });
  }, [view, localSelection, previousFolderIndex, activeFolderPage, setFolderPage]);

  const folderFormOpen = Boolean(folderForm);
  useEffect(() => {
    if (!folderFormOpen) return;
    const dialog = folderFormDialog.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [folderFormOpen]);

  useEffect(() => {
    if (busy || folderFormOpen || !createdSubfolder.current) return;
    const link = document.getElementById(collectionLinkId(createdSubfolder.current));
    (link ?? entriesHeading.current)?.focus();
    createdSubfolder.current = null;
  }, [busy, folderFormOpen]);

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
    folderScroll.current.set(view, window.scrollY);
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
      const saved = await journalApi.saveFolder(name, folderForm.id, folderForm.parentId);
      await cache.invalidateQueries({ queryKey: ['journal', userId, 'folders'] });
      folderFormDialog.current?.close();
      if (!folderForm.id && saved.parent_id) {
        updateFilters({ kind: '', query: '', search: '', page: 0 });
        createdSubfolder.current = saved.id;
        setFolderForm(null);
        setStatus('Subfolder created.');
        return;
      }
      beforeCollectionChange();
      if (view !== saved.id) navigate(collectionPath(saved.id));
      else pageHeading.current?.focus();
      setStatus(folderForm.id ? 'Folder renamed.' : 'Folder created.');
    }, 'Could not save the folder.');
  };
  const removeFolder = (item: JournalFolder) => setConfirm({
    title: 'Delete this folder?',
    consequence: 'Remove any subfolders and move entries elsewhere or send them to Trash first. Entries already in Trash will restore to Unfiled.',
    label: 'Delete folder',
    run: async () => {
      await journalApi.deleteFolder(item.id);
      await cache.invalidateQueries({ queryKey: ['journal', userId, 'folders'] });
      invalidateEntries();
      if (view === item.id) navigate(item.parent_id ? collectionPath(item.parent_id) : journalHome, { replace: true });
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
  const openFolderForm = (trigger: HTMLElement | null, item?: JournalFolder, parentId: string | null = null) => {
    folderFormTrigger.current = trigger;
    setError(''); setStatus(''); setFolderForm(item
      ? { id: item.id, name: item.name, parentId: item.parent_id }
      : { name: '', parentId });
  };
  const cancelFolderForm = () => {
    folderFormDialog.current?.close();
    setFolderForm(null);
    setError('');
    folderFormTrigger.current?.focus();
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
        {unfiledHidden ? 'Show unfiled' : 'Hide unfiled'}
      </button>
    }</JournalDropdown>;

  const changeFolderPage = (page: number) => {
    setFolderPage(page);
    foldersHeading.current?.focus({ preventScroll: true });
  };
  const changeEntryPage = (page: number) => {
    updateFilters({ page });
    if (!isHome) entriesHeading.current?.focus();
  };
  const finishTrashAction = (item: JournalSummary, message: string) => {
    invalidateEntries();
    setTrashed(current => current?.id === item.id ? null : current);
    setStatus(message);
    entriesHeading.current?.focus();
  };
  const renderTrashEntry = (item: JournalSummary) => {
    const title = journalTitle(item);
    const destination = folders.isSuccess
      ? journalFolderTrail(item.folder_id, foldersById).map(folder => folder.name).join(' / ') || 'Unfiled'
      : item.folder_id ? 'original folder if available' : 'Unfiled';
    return <li className="journal-trash-entry" key={item.id}>
      <div>
        <button type="button" className="journal-trash-title" disabled={busy || !!selection}
          aria-label={`View ${title}`} onClick={event => openEntry(item, event.currentTarget)}>{title}</button>
        {item.subtitle && <p className="journal-date">{item.subtitle}</p>}
        <p className="journal-date">{journalKinds[item.kind]}
          {item.trashed_at && <> · Deleted <time dateTime={item.trashed_at}>{format(new Date(item.trashed_at), 'MMM d, yyyy')}</time></>}
          {` · Restores to ${destination}`}
        </p>
      </div>
      <div className="journal-row journal-trash-actions">
        <JournalDropdown icon label={`Options for deleted entry ${title}`}>{close => <>
          <button type="button" className="journal-trash-restore" aria-label={`Restore ${title}`} disabled={busy}
            onClick={() => { close(); void perform(async () => {
              await journalApi.trash(item, false);
              finishTrashAction(item, 'Entry restored.');
            }, 'Could not restore the entry.'); }}>Restore</button>
          <button type="button" className="journal-trash-delete" aria-label={`Delete forever: ${title}`} disabled={busy}
            onClick={() => { close(); setConfirm({
              title: 'Permanently delete this entry?', consequence: `“${title}” cannot be restored after permanent deletion.`,
              label: 'Permanently delete',
              run: async () => {
                await journalApi.deleteEntry(item);
                finishTrashAction(item, 'Entry permanently deleted.');
              },
            }); }}>Delete forever</button>
        </>}</JournalDropdown>
      </div>
    </li>;
  };
  const searchLabel = inTrash ? 'Search trash' : isFolderView ? 'Search this folder' : 'Search entries';
  const renderFolderLink = (item: JournalFolder) => <li key={`folder-${item.id}`} className="journal-folder-card">
    <Link id={collectionLinkId(item.id)} className="btn-secondary journal-pick journal-folder-tile"
      to={collectionPath(item.id)} aria-disabled={busy || undefined} onClick={followCollection}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
        <path d="M3 5h6l2 2h10v12H3z" />
      </svg>
      <span>{item.name}</span>
    </Link>
    {item.id === 'unfiled' ? unfiledActions(false) : folderActions(item)}
  </li>;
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
    {visibleFolders.length > 0 && <ul className={`journal-items journal-home-folder-items journal-home-folders-${folderLayout}`}
      aria-label="Personal folders">
      {visibleFolders.map(renderFolderLink)}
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
        onClick={() => setUnfiledVisibility(false)}>Show unfiled</button>}
    </div>
  </section>;

  return <div className="journal">
    {error && !folderForm && <ErrorMessage message={error} onDismiss={() => setError('')} />}
    {status && <p role="status">{status}</p>}
    {!inTrash && trashed && <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
      void perform(async () => {
        await journalApi.trash(trashed, false);
        invalidateEntries(); setTrashed(null); setStatus('Entry restored.');
      }, 'Could not undo moving this entry to Trash.');
    }}>Undo move to Trash</button>}
    <section className={`journal-browser ${isHome ? 'journal-home' : inTrash ? 'journal-trash-view' : 'journal-folder-view'}`}
      aria-labelledby="journal-page-title" hidden={editing}>
        <header className="journal-heading journal-panel journal-intro">
          <div className="journal-heading-title">
            {folder ? <nav className="journal-folder-crumbs" aria-label="Folder path">
              <Link to={journalHome} aria-label="Back to folders" aria-disabled={busy || undefined} onClick={followCollection}>Journal</Link>
              {trail.slice(0, -1).map(item => <span key={item.id}>
                <span aria-hidden="true">/</span>
                <Link to={collectionPath(item.id)} aria-disabled={busy || undefined} onClick={followCollection}>{item.name}</Link>
              </span>)}
            </nav> : view !== null && <Link className="navigation-arrow" to={journalHome} aria-label="Back to folders"
              title="Back to folders" aria-disabled={busy || undefined} onClick={followCollection}>
              <NavigationArrow /><span>Journal</span>
            </Link>}
            <h1 id="journal-page-title" ref={pageHeading} tabIndex={-1}>{view === null ? 'Journal' : listName}</h1>
            {isHome && <p>Write something new, pick up a draft, or find a past entry.</p>}
            {isFolderView && <p>{view === 'unfiled' ? 'Entries without a folder' : 'Journal folder'}</p>}
            {inTrash && <p>Restore an entry to its original folder, or permanently delete it. If the folder no longer exists, the entry goes to Unfiled.</p>}
          </div>
          {!isHome && !inTrash && <div className="journal-heading-actions">
            <JournalDropdown label="New entry here" primary>{close => <>
              {collectionAvailable && Object.entries(journalKinds).map(([type, label]) =>
                <button key={type} type="button" disabled={busy || !folders.isSuccess || (view !== null && entries.isError)}
                  onClick={() => openNew(type as JournalKind, close())}>{label}</button>)}
              <Link to={{ pathname: journalHome, search: locationSearch, hash: '#choose-writing' }}
                onClick={() => close()}>More writing destinations</Link>
              {!folder && <button type="button" disabled={busy || !folders.isSuccess}
                onClick={() => openFolderForm(close())}>Folder</button>}
              <button type="button" disabled={busy} onClick={() => {
                close();
                beforeCollectionChange();
                navigate(collectionPath('trash'));
              }}>Trash</button>
            </>}</JournalDropdown>
            {folder && <button type="button" className="btn-secondary" disabled={busy || !folders.isSuccess}
              onClick={event => openFolderForm(event.currentTarget, undefined, folder.id)}>New subfolder</button>}
            {view === 'unfiled' ? unfiledActions(true) : folder && folderActions(folder, isFolderView)}
          </div>}
        </header>
        {isHome && <section className="journal-panel journal-start" aria-labelledby="journal-start-title">
          <div>
            <h2 id="journal-start-title">Start writing</h2>
            <p>Start with a blank file, or choose an entry type with an optional prompt.</p>
          </div>
          <div className="journal-start-options">
            {writingStarts.map(({ kind, hint }) => <button key={kind} type="button"
              className={kind === 'note' ? 'btn-primary' : 'btn-secondary'} disabled={busy || !folders.isSuccess}
              onClick={event => openNew(kind, event.currentTarget)}>
              <strong>{kind === 'note' ? 'Blank file' : journalKinds[kind]}</strong><small>{hint}</small>
            </button>)}
          </div>
          <Link className="btn-secondary" to={{ pathname: journalHome, search: locationSearch, hash: '#choose-writing' }}>
            More writing destinations
          </Link>
        </section>}
        {!inTrash && hash === '#choose-writing' && <WorkspaceWriting startJournal={(title, reflection) =>
          openNew(reflection ? 'reflection' : 'note', document.activeElement as HTMLElement, title === 'Journal note' ? '' : title)} />}
        {!inTrash && preferences.recoverDrafts && recovery && <div className={`journal-row${isHome ? ' journal-panel journal-home-draft' : ''}`}>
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
        {folderForm && <dialog ref={folderFormDialog} className="detail-panel detail-panel-centered journal-folder-form"
          aria-labelledby="journal-folder-form-title" onCancel={event => { event.preventDefault(); if (!busy) cancelFolderForm(); }}>
          <header className="detail-panel-heading">
            <h2 id="journal-folder-form-title">{folderForm.id ? 'Rename folder' : folderForm.parentId ? 'New subfolder' : 'New folder'}</h2>
          </header>
          <div className="detail-panel-content">
            {error && <ErrorMessage message={error} />}
            <form className="journal-fields" onSubmit={saveFolder}>
              {!folderForm.id && <p className="journal-folder-location">Create in: <strong>
                {['Journal', ...journalFolderTrail(folderForm.parentId, foldersById).map(item => item.name)].join(' / ')}
              </strong></p>}
              <label>Folder name<input required maxLength={100} value={folderForm.name} autoFocus
                onChange={event => setFolderForm({ ...folderForm, name: event.target.value })} /></label>
              <div className="journal-row">
                <button type="submit" className="btn-primary" disabled={busy || !!selection}>
                  {folderForm.parentId && !folderForm.id ? 'Create folder' : 'Save folder'}
                </button>
                <button type="button" className="btn-secondary" disabled={busy} onClick={cancelFolderForm}>Cancel</button>
              </div>
            </form>
          </div>
        </dialog>}
        {collectionAvailable && <form className="journal-search journal-panel journal-workspace-search"
          onSubmit={event => { event.preventDefault(); updateFilters({ query: search.trim(), page: 0 }); }}>
          <input ref={searchInput} type="search" aria-label={searchLabel}
            placeholder={searchLabel} maxLength={160} value={search}
            onChange={event => { const search = event.target.value; updateFilters(search ? { search } : { search, query: '', page: 0 }); }} />
          <button type="submit" className="btn-secondary">Search</button>
          {inTrash ? <label className="journal-trash-kind">Entry type <select value={kind}
            onChange={event => updateFilters({ kind: event.target.value as JournalKind | '', page: 0 })}>
            <option value="">All types</option>
            {Object.entries(journalKinds).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label> : <JournalDropdown label={kind ? 'Filters (1)' : 'Filters'}>{close => <>
            <button type="button" aria-pressed={!kind} onClick={() => { updateFilters({ kind: '', page: 0 }); close(); }}>All types</button>
            {Object.entries(journalKinds).map(([key, name]) => <button key={key} type="button" aria-pressed={kind === key}
              onClick={() => { updateFilters({ kind: key as JournalKind, page: 0 }); close(); }}>{name}</button>)}
          </>}</JournalDropdown>}
          {(filtered || search) && <button type="button" className="btn-secondary"
            onClick={() => {
              updateFilters({ kind: '', query: '', search: '', page: 0 });
              searchInput.current?.focus();
            }}>Clear search</button>}
        </form>}
        <div className={isHome ? 'journal-home-content' : undefined}>
        <section className="journal-panel" aria-labelledby="journal-entries-heading">
        <div className="journal-heading journal-entries-heading">
          <div>
            <h2 id="journal-entries-heading" ref={entriesHeading} tabIndex={isHome ? undefined : -1}>
              {filtered ? 'Search results' : inTrash ? 'Deleted entries' : folder ? 'Contents'
                : isFolderView ? 'Folder entries' : recent ? 'Recent entries' : 'All entries'}
            </h2>
            {folder && entries.isSuccess && <p role="status">{(page > 0 || entries.data.hasMore) && `Page ${page + 1} · `}
              {resultsCount} {resultsCount === 1 ? 'item' : 'items'}</p>}
            {isFolderView && !folder && <p>Most recently updated first</p>}
          </div>
          {isFolderView ? collectionAvailable && <JournalLayoutOptions label={folder ? 'Contents layout' : 'Folder entries layout'} layout={entryLayout} onChange={layout => {
            setEntryLayout(layout);
            writeLocalWorkspace(entryLayoutKey, layout);
          }} /> : visibleEntries && <span role="status" className={inTrash ? 'journal-trash-count' : undefined}>
            {inTrash && (page > 0 || entries.data?.hasMore) && `Page ${page + 1} · `}
            {visibleEntries.length} {visibleEntries.length === 1 ? 'entry' : 'entries'}</span>}
        </div>
        {!collectionAvailable ? folders.isPending ? <p role="status">Loading folder…</p>
          : folders.isError ? <ErrorMessage message="Could not load folders." onRetry={() => { void folders.refetch(); }} retrying={folders.isFetching} />
          : <p>This folder is no longer available.</p>
        : <>
        {firstEntry && <button type="button" className="btn-primary" onClick={event => openNew('note', event.currentTarget)}>
          Write your first entry
        </button>}
        {folder && folders.isError && <ErrorMessage message="Could not refresh folders." onRetry={() => { void folders.refetch(); }}
          retrying={folders.isFetching} />}
        {entries.isError && <ErrorMessage message="Could not load journal entries." onRetry={() => { void entries.refetch(); }} retrying={entries.isFetching} />}
        {entries.isPending && <p role="status">Loading entries…</p>}
            {entries.isSuccess && !resultsCount && !firstEntry && (inTrash ? <div className="journal-trash-empty">
              <p><strong>{filtered ? 'No matching entries in Trash.' : 'Trash is empty.'}</strong></p>
              <p>{filtered ? 'Try another search or entry type.' : 'Deleted entries will appear here until you restore or permanently delete them.'}</p>
            </div> : <p>{filtered ? (folder ? 'No matching items.' : 'No matching entries.')
              : folder ? (page > 0 ? 'No entries on this page.' : 'This folder is empty.') : 'No entries here yet.'}</p>)}
            {(contentsFolders.length > 0 || (entries.isSuccess && !!visibleEntries?.length)) && <ul
              aria-label={folder ? 'Folder contents' : undefined}
              className={`journal-items ${inTrash ? 'journal-trash-items' : `${folder ? 'journal-contents-items' : 'journal-entry-items'}${
              isFolderView && entryLayout === 'grid' ? ' journal-entry-items-grid' : ''}`}`}>
              {contentsFolders.map(renderFolderLink)}
              {entries.isSuccess && visibleEntries?.map(item => inTrash ? renderTrashEntry(item) : <li className="journal-entry" key={item.id}>
                <button type="button" className="btn-secondary journal-pick" disabled={busy || !!selection || folders.isError || folders.isPending}
                  onClick={event => openEntry(item, event.currentTarget)}>
                  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
                    <path d="M5 3h9l5 5v13H5zM14 3v5h5M8 12h8m-8 4h8" />
                  </svg>
                  <strong>{journalTitle(item)}</strong>
                  {item.subtitle && <span className="journal-file-subtitle">{item.subtitle}</span>}
                  <span>{journalKinds[item.kind]} · {format(new Date(item.updated_at), 'MMM d, yyyy')}
                    {isHome && ` · ${allFolders.find(folder => folder.id === item.folder_id)?.name ?? (item.folder_id ? 'Folder' : 'Unfiled')}`}</span>
                </button>
                <JournalDropdown icon label={`Options for entry ${journalTitle(item)}`}>{close => <>
                  <button type="button" disabled={busy || !folders.isSuccess} onClick={() => openEntry(item, close())}>Edit entry</button>
                  <button type="button" disabled={busy || !folders.isSuccess} onClick={() => { close(); setMoving(item); }}>Move to folder</button>
                  <button type="button" disabled={busy} onClick={() => { close(); setConfirm({
                    title: 'Send entry to trash?', consequence: 'You can restore this entry from Trash.', label: 'Send to trash',
                    run: () => sendToTrash(item),
                  }); }}>Send to trash</button>
                </>}</JournalDropdown>
              </li>)}
            </ul>}
            {entries.isSuccess && isHome && !filtered && (expanded || entries.data.entries.length > recentEntryLimit || entries.data.hasMore) &&
              <button type="button" className="btn-secondary" onClick={() => updateFilters({ expanded: !expanded, page: 0 })}>
                {expanded ? 'Show recent entries' : 'Show all entries'}
              </button>}
            {entries.isSuccess && !recent && ((isFolderView && !folder) || page > 0 || entries.data.hasMore) && <div className={!isHome ? 'journal-heading journal-entry-pagination' : undefined}>
              {isFolderView && !folder && <span role="status">{(page > 0 || entries.data.hasMore) && `Page ${page + 1} · `}
                {entries.data.entries.length} {entries.data.entries.length === 1 ? 'entry' : 'entries'}</span>}
              {(page > 0 || entries.data.hasMore) && <div className="journal-row">
                <button type="button" className="btn-secondary" disabled={!!selection || (inTrash && busy) || page === 0} onClick={() => changeEntryPage(page - 1)}>Previous page</button>
                <button type="button" className="btn-secondary" disabled={!!selection || (inTrash && busy) || !entries.data.hasMore} onClick={() => changeEntryPage(page + 1)}>Next page</button>
              </div>}
            </div>}
        </>}
        </section>
        {isHome && folderPanel}
        </div>
      </section>
    {editing && <section className="journal-editor" aria-label="Entry editor" ref={editorPane} tabIndex={-1}>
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
