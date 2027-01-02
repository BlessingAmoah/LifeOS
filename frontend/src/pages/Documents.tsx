import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { skipToken, useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { readLocalWorkspace, useRecentRecord, useWorkspacePreferences, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useAuthStore } from '../context/AuthContext';
import { isAxiosError } from 'axios';
import api from '../services/api';
import ConfirmButton from '../components/ConfirmButton';
import CardActions from '../components/CardActions';
import RichTextEditor from '../components/RichTextEditor';
import { documentCheckbox } from '../utils/documentLists';
import { saveWriting } from '../api/writingUpload';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import HistoryYearPicker from '../components/HistoryYearPicker';
import StoredDocumentPreview from '../components/StoredDocumentPreview';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { isInHistoryYear } from '../utils/history';
import './Documents.css';
import CloseButton from '../components/CloseButton';

interface Folder {
  id: string;
  name: string;
  parent_folder_id: string | null;
  created_at: string;
}

interface Document {
  id: string;
  file_name: string;
  document_type: 'file' | 'text';
  content?: string;
  content_format?: 'plain' | 'rich';
  blob_url?: string;
  folder_id: string | null;
  created_at: string;
  immigration_checklist_id?: string | null;
  immigration_expiry?: string | null;
}

type DocumentHit = Pick<Document, 'id' | 'document_type' | 'folder_id'> & {
  name: string;
  folder_name: string | null;
  created_at?: string;
};
type DocumentPage = { rows: Document[]; next_cursor: string | null };
type DocumentCard = Pick<Document, 'id' | 'file_name' | 'document_type'> & { folder_name?: string | null; created_at?: string };
type RecentDocument = Pick<Document, 'id' | 'file_name' | 'document_type' | 'folder_id'> & { folderName?: string };
const recentLimit = 3;

function loadRecentDocuments(key: string | null): RecentDocument[] {
  const saved = readLocalWorkspace<unknown>(key, []);
  if (!Array.isArray(saved)) return [];
  return saved.filter((item): item is RecentDocument => !!item && typeof item.id === 'string'
    && typeof item.file_name === 'string' && (item.document_type === 'file' || item.document_type === 'text')
    && (item.folder_id === null || typeof item.folder_id === 'string')
    && (item.folderName === undefined || typeof item.folderName === 'string'))
    .filter((item, index, items) => items.findIndex(other => other.id === item.id) === index).slice(0, recentLimit)
    .map(({ id, file_name, document_type, folder_id, folderName }) => ({ id, file_name, document_type, folder_id, folderName }));
}

const focusTitle = (element: HTMLHeadingElement | null) => { element?.focus(); };
const folderLink = (id: string) => `/dashboard/documents?folder=${encodeURIComponent(id)}`;
const fileButtonId = (id: string) => `document-open-${id}`;
const fetchFolderPath = (id: string, signal: AbortSignal) =>
  api.get<Folder[]>(`/documents/folders/${encodeURIComponent(id)}/path`, { signal }).then(response => response.data);
const documentNotFound = (error: unknown) => isAxiosError(error) && error.response?.status === 404;
function DocumentName({ name }: { name: string }) {
  const dot = name.lastIndexOf('.');
  const hasExtension = dot > 0 && dot < name.length - 1;
  return <span className="document-filename" aria-hidden="true">
    <span>{hasExtension ? name.slice(0, dot) : name}</span>
    {hasExtension && <span className="document-extension">{name.slice(dot)}</span>}
  </span>;
}

function documentRequestError(error: unknown, fallback: string) {
  const message = isAxiosError<{ error?: unknown }>(error) ? error.response?.data?.error : null;
  return typeof message === 'string' && message.trim() ? message : fallback;
}

const Documents = () => {
  const newMenu = useRef<HTMLDetailsElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const closeNewMenu = () => {
    if (newMenu.current) newMenu.current.open = false;
  };
  const year = useHistoryYear()?.year ?? null;
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadFeedback, setUploadFeedback] = useState<{ failed: boolean; message: string } | null>(null);
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [showTextEditor, setShowTextEditor] = useState(false);
  const pendingTextCreate = useRef<{ id: string; title: string; content: string; folder: string | null } | null>(null);
  const [search, setSearch] = useState('');
  const [searchAll, setSearchAll] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [lastSelected, setLastSelected] = useState('');
  const [documentType, setDocumentType] = useState<'all' | 'file' | 'text'>('all');
  const [sort, setSort] = useState<'newest' | 'name'>('newest');
  const [params, setParams] = useSearchParams();
  const userId = useAuthStore(auth => auth.user?.id);
  const recentKey = userId ? `lifeos-documents-recent:${userId}` : null;
  const [recentDocuments, setRecentDocuments] = useState(() => loadRecentDocuments(recentKey));
  const layoutKey = userId ? `lifeos-documents-layout:${userId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const selectedFolder = params.get('folder');
  const { pin, isPinned, pinnedFolders } = useWorkspacePreferences();
  const documentPins = pinnedFolders.flatMap(link => {
    if (!link.path.startsWith('/dashboard/documents?')) return [];
    const id = new URLSearchParams(link.path.split('?')[1]).get('folder');
    return id ? [{ ...link, id }] : [];
  });
  const folderTrail = useQuery({
    queryKey: ['folder-path', userId, selectedFolder],
    queryFn: selectedFolder ? ({ signal }) => fetchFolderPath(selectedFolder, signal) : skipToken,
    retry: false,
  });
  const folderPath = folderTrail.data ?? [];
  const documentId = params.get('document');
  const clearPreview = () => {
    if (documentId) {
      const next = new URLSearchParams(params);
      next.delete('document');
      setParams(next, { replace: true });
    }
  };
  const [editingDocument, setEditingDocument] = useState<Document | null>(null);
  const [locatedFile, setLocatedFile] = useState<Document | null>(null);
  const viewerTrigger = useRef<HTMLButtonElement | null>(null);
  const pendingFileFocus = useRef<string | null>(null);
  const libraryHeading = useRef<HTMLHeadingElement>(null);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!documentId && viewerTrigger.current) {
      if (viewerTrigger.current.isConnected) viewerTrigger.current.focus();
      else searchInput.current?.focus();
      viewerTrigger.current = null;
    }
  }, [documentId]);

  const { data: folders, isLoading: foldersLoading, error: foldersError } = useQuery<Folder[]>({
    queryKey: ['folders', userId, selectedFolder],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedFolder) {
        params.append('parent_folder_id', selectedFolder);
      } else {
        params.append('parent_folder_id', 'null');
      }
      return api.get(`/documents/folders?${params.toString()}`).then(res => res.data);
    },
  });

  const keyword = search.trim().toLowerCase().slice(0, 250);
  const folderDocuments = useInfiniteQuery({
    queryKey: ['documents', 'folder', userId, selectedFolder, keyword, documentType, year, sort],
    enabled: !searchAll,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await api.get<DocumentPage | Document[]>('/documents', {
        params: { folder_id: selectedFolder ?? 'null', q: keyword || undefined, year,
          document_type: documentType === 'all' ? undefined : documentType, page: 'true', cursor: pageParam, sort }, signal,
      });
      return Array.isArray(data) ? { rows: data, next_cursor: null } : data;
    },
    getNextPageParam: page => page.next_cursor ?? undefined,
  });
  const documents = folderDocuments.data?.pages.flatMap(page => page.rows);

  const localDocument = documents?.find(doc => doc.id === documentId && (doc.document_type === 'file' || doc.content !== undefined));
  const linkedDocument = useQuery({
    queryKey: ['documents', 'detail', userId, documentId],
    queryFn: documentId && localDocument?.document_type !== 'text' ? ({ signal }) => api.get<Document>(`/documents/${encodeURIComponent(documentId)}`, { signal })
      .then(response => response.data) : skipToken,
    retry: (failureCount, error) => !documentNotFound(error) && failureCount < 1,
  });
  const selectedDocument = localDocument ?? linkedDocument.data;
  const unavailableDocument = documentNotFound(linkedDocument.error);
  useEffect(() => {
    writeLocalWorkspace(recentKey, recentDocuments.length ? recentDocuments : null);
  }, [recentDocuments, recentKey]);
  useEffect(() => {
    if (documentId && unavailableDocument) setRecentDocuments(previous => previous.some(item => item.id === documentId)
      ? previous.filter(item => item.id !== documentId) : previous);
  }, [documentId, unavailableDocument]);
  useRecentRecord(selectedDocument ? `/dashboard/documents?document=${encodeURIComponent(selectedDocument.id)}` : undefined,
    selectedDocument?.file_name);
  const selectedFile = selectedDocument?.document_type === 'file' ? selectedDocument : null;

  const { register: registerFolder, handleSubmit: handleFolderSubmit, reset: resetFolder } = useForm<{ name: string }>();
  const { register: registerDoc, handleSubmit: handleDocSubmit, reset: resetDoc, setValue: setDocValue } = useForm<{
    file_name: string;
    content: string;
  }>({
    defaultValues: { file_name: '', content: '' },
  });

  const createFolderMutation = useMutation({
    mutationFn: (data: { name: string; parent_folder_id?: string | null }) =>
      api.post('/documents/folders', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['folders'] });
      resetFolder();
      setShowFolderForm(false);
    },
  });

  const createTextDocMutation = useMutation({
    mutationFn: ({ content, uploadId, ...data }: { file_name: string; content: string; folder_id?: string; uploadId: string }) =>
      saveWriting(content, body => api.post('/documents/text', { ...data, ...body, content_format: 'rich' }), uploadId),
    onSuccess: () => {
      pendingTextCreate.current = null;
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      resetDoc();
      setShowTextEditor(false);
      setEditingDocument(null);
    },
  });

  const updateTextDocMutation = useMutation({
    mutationFn: ({ id, data: { content, ...data } }: { id: string; data: { file_name: string; content: string; folder_id?: string } }) =>
      saveWriting(content, body => api.put(`/documents/text/${id}`, { ...data, ...body, content_format: 'rich' })),
    onSuccess: (_, { id, data }) => {
      setRecentDocuments(previous => previous.map(item => item.id === id ? { ...item, file_name: data.file_name } : item));
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      setEditingDocument(null);
      setShowTextEditor(false);
      resetDoc();
      clearPreview();
    },
  });

  const deleteFolderMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/folders/${id}`),
    onSuccess: (_, id) => {
      setRecentDocuments(previous => previous.filter(item => item.folder_id !== id));
      const path = folderLink(id);
      if (isPinned(path)) {
        const label = folders?.find(folder => folder.id === id)?.name ?? 'Folder';
        pin({ path, label });
      }
      queryClient.invalidateQueries({ queryKey: ['folders'] });
      queryClient.invalidateQueries({ queryKey: ['folder-path'] });
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: (_, id) => {
      setRecentDocuments(previous => previous.filter(item => item.id !== id));
      setLocatedFile(file => file?.id === id ? null : file);
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      if (id === documentId) clearPreview();
    },
  });

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setUploadProgress(null);
    setUploadFeedback(null);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('type', 'immigration');
    if (selectedFolder) {
      formData.append('folder_id', selectedFolder);
    }

    try {
      await api.post('/documents', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: ({ loaded, total }) => {
          if (total) setUploadProgress(Math.min(100, Math.round(100 * loaded / total)));
        },
      });
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      setUploadFeedback({ failed: false, message: `Uploaded ${file.name}.` });
    } catch (error) {
      console.error('Upload failed:', error);
      setUploadFeedback({ failed: true, message: `Could not upload ${file.name}. Choose the file again to retry.` });
    } finally {
      e.target.value = '';
      setUploading(false);
    }
  };

  const handleCreateFolder = (data: { name: string }) => {
    createFolderMutation.mutate({ name: data.name, parent_folder_id: selectedFolder });
  };

  const handleCreateTextDoc = (data: { file_name: string; content: string }) => {
    const pending = pendingTextCreate.current;
    const uploadId = pending && pending.title === data.file_name && pending.content === data.content && pending.folder === selectedFolder
      ? pending.id : crypto.randomUUID();
    pendingTextCreate.current = { id: uploadId, title: data.file_name, content: data.content, folder: selectedFolder };
    createTextDocMutation.mutate({ ...data, folder_id: selectedFolder ?? undefined, uploadId });
  };

  const handleUpdateTextDoc = (data: { file_name: string; content: string }) => {
    if (editingDocument) {
      updateTextDocMutation.mutate({ id: editingDocument.id, data: { ...data, folder_id: editingDocument.folder_id ?? undefined } });
    }
  };

  const handleEditDocument = (doc: Document) => {
    if (doc.document_type === 'text') {
      setEditingDocument(doc);
      setDocValue('file_name', doc.file_name);
      setDocValue('content', doc.content || '');
      setShowTextEditor(true);
      viewerTrigger.current = null;
      clearPreview();
    }
  };

  const closeViewer = () => {
    if (!viewerTrigger.current) searchInput.current?.focus();
    clearPreview();
  };
  const openDocument = (id: string, trigger: HTMLButtonElement) => {
    viewerTrigger.current = trigger;
    setLastSelected(id);
    const next = new URLSearchParams(params);
    next.set('document', id);
    setParams(next, { replace: !!documentId });
  };

  const navigateToFolder = (id: string | null, path?: Folder[]) => {
    const next = new URLSearchParams(params);
    next.delete('document');
    if (id) {
      next.set('folder', id);
      if (path) queryClient.setQueryData(['folder-path', userId, id], path);
    } else next.delete('folder');
    pendingFileFocus.current = null;
    setLocatedFile(null);
    viewerTrigger.current = null;
    setParams(next);
    setSearch('');
    setSearchAll(false);
    setDocumentType('all');
    setLastSelected('');
    libraryHeading.current?.focus();
  };

  const showFileInFolder = (doc: Document) => {
    const next = new URLSearchParams(params);
    next.delete('document');
    next.delete('year');
    next.delete('previous');
    if (doc.folder_id) next.set('folder', doc.folder_id);
    else next.delete('folder');
    viewerTrigger.current = null;
    pendingFileFocus.current = doc.id;
    setLocatedFile(doc);
    setLastSelected(doc.id);
    setSearchAll(false);
    setSearch('');
    setDocumentType('all');
    setParams(next, { replace: true });
  };

  const needsQuery = searchAll && keyword.length < 2;
  const acrossFolders = useInfiniteQuery({
    queryKey: ['documents', 'search', userId, keyword, documentType, year, sort],
    enabled: searchAll && !needsQuery,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await api.get<{ results: { documents: DocumentHit[] }; document_next_offset: number | null }>('/search', {
        params: { q: keyword, modules: 'documents', document_type: documentType === 'all' ? undefined : documentType,
          year, offset: pageParam, sort }, signal,
      });
      return data;
    },
    getNextPageParam: lastPage => lastPage.document_next_offset ?? undefined,
  });
  const missingFolder = !!selectedFolder && folderTrail.isError;
  const visibleFolders = searchAll || missingFolder ? [] : (folders ?? []).filter(folder => folder.name.toLowerCase().includes(keyword));
  if (sort === 'name') visibleFolders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const visibleDocuments: DocumentCard[] = searchAll
    ? [...new Map(acrossFolders.data?.pages.flatMap(page => page.results.documents.map(hit =>
        [hit.id, { ...hit, file_name: hit.name }] as const))).values()]
    : missingFolder ? [] : [...new Map(documents?.map(doc => [doc.id, doc])).values()]
      .filter(doc => isInHistoryYear(year, doc.created_at) && (documentType === 'all' || doc.document_type === documentType)
        && (!keyword || doc.file_name?.toLowerCase().includes(keyword)))
      .map(doc => ({ ...doc, file_name: doc.file_name || 'Untitled document' }));
  const activeDocumentList = searchAll ? acrossFolders : folderDocuments;
  const loading = activeDocumentList.isLoading || (!searchAll && (foldersLoading || (!!selectedFolder && folderTrail.isPending)));
  const failed = activeDocumentList.isError && !activeDocumentList.isFetchNextPageError || (!searchAll && foldersError);
  const filtersActive = !!(searchAll || keyword || documentType !== 'all' || year !== null);
  const showRecentDocuments = !selectedFolder && !filtersActive && recentDocuments.length > 0;
  const openedFolderId = selectedDocument?.folder_id;
  const knownFolderName = openedFolderId ? folderPath.find(folder => folder.id === openedFolderId)?.name
    ?? visibleDocuments.find(item => item.id === documentId)?.folder_name
    ?? documentPins.find(item => item.id === openedFolderId)?.label
    ?? recentDocuments.find(item => item.id === documentId && item.folder_id === openedFolderId)?.folderName : undefined;
  const recentFolderPath = useQuery({
    queryKey: ['folder-path', userId, openedFolderId],
    queryFn: recentKey && openedFolderId && !knownFolderName && !unavailableDocument
      ? ({ signal }) => fetchFolderPath(openedFolderId, signal) : skipToken,
    retry: false,
  });
  const openedFolderName = knownFolderName ?? recentFolderPath.data?.find(folder => folder.id === openedFolderId)?.name;
  useEffect(() => {
    if (!recentKey || !selectedDocument || selectedDocument.id !== documentId || unavailableDocument) return;
    const { id, file_name, document_type, folder_id } = selectedDocument;
    const entry = { id, file_name, document_type, folder_id: folder_id ?? null, folderName: openedFolderName };
    setRecentDocuments(previous => {
      const first = previous[0];
      if (first?.id === id && first.file_name === file_name && first.document_type === document_type
        && first.folder_id === entry.folder_id && first.folderName === openedFolderName) return previous;
      return [entry, ...previous.filter(item => item.id !== id)].slice(0, recentLimit);
    });
  }, [recentKey, selectedDocument, documentId, unavailableDocument, openedFolderName]);
  const empty = !visibleDocuments.length && !visibleFolders.length;
  const locatedOutsidePage = !missingFolder && !filtersActive && locatedFile?.folder_id === selectedFolder
    && !visibleDocuments.some(doc => doc.id === locatedFile.id) ? locatedFile : null;
  useEffect(() => {
    if (!pendingFileFocus.current || documentId || loading) return;
    const button = document.getElementById(fileButtonId(pendingFileFocus.current));
    (button ?? searchInput.current)?.focus();
    pendingFileFocus.current = null;
  });
  const resetFilters = () => {
    setSearch('');
    setSearchAll(false);
    setDocumentType('all');
    const next = new URLSearchParams(params);
    next.delete('year');
    next.delete('previous');
    setParams(next, { replace: true });
    searchInput.current?.focus();
  };
  const saveText = editingDocument ? updateTextDocMutation : createTextDocMutation;
  const deleteDocumentError = deleteMutation.isError && deleteMutation.variables === selectedDocument?.id
    ? documentRequestError(deleteMutation.error, 'Failed to delete document') : null;
  const renderDeleteDocument = (document: Pick<Document, 'id' | 'file_name'>, closeActions?: () => void) => (
    <ConfirmButton className="btn-danger" confirmationTitle={`Delete "${document.file_name}"?`}
      consequence="This document will be permanently removed." confirmLabel="Delete document"
      disabled={deleteMutation.isPending} onConfirm={() => {
        closeActions?.();
        deleteMutation.mutate(document.id);
      }}>Delete</ConfirmButton>
  );
  const renderDocument = (doc: DocumentCard) => (
    <div key={doc.id} className="document-tile">
      <button type="button" className="document-card document-name" id={fileButtonId(doc.id)}
        aria-label={doc.file_name} title={doc.file_name} aria-describedby={`document-meta-${doc.id}`}
        aria-current={(documentId ?? lastSelected) === doc.id || undefined}
        onClick={event => openDocument(doc.id, event.currentTarget)}>
        <span className="document-file-icon" aria-hidden="true">{doc.document_type === 'text' ? '📝' : '📄'}</span>
        <DocumentName name={doc.file_name} />
      </button>
      <CardActions name={doc.file_name} triggerClassName="document-actions-toggle">
        {close => renderDeleteDocument(doc, close)}
      </CardActions>
      <small id={`document-meta-${doc.id}`} className="document-search-meta">
        {doc.document_type === 'text' ? 'Text note' : 'File'}
        {searchAll && <> · {doc.folder_name ?? 'Library root'}</>}
        {doc.created_at && <> · <time dateTime={doc.created_at}>{format(new Date(doc.created_at), 'MMM d, yyyy')}</time></>}
      </small>
      {doc.id !== selectedDocument?.id && deleteMutation.isError && deleteMutation.variables === doc.id &&
        <ErrorMessage message={documentRequestError(deleteMutation.error, 'Failed to delete document')} />}
    </div>
  );

  return (
    <div className="documents" onKeyDown={event => {
      if (event.key === 'Escape' && documentId && !(event.target instanceof Element && event.target.closest('dialog'))) closeViewer();
    }}>
      <div className="page-header">
        <div>
          <h1>Documents</h1>
          <p>Organize your files, folders, and text notes.</p>
        </div>
        <div className="documents-toolbar">
          <button type="button" className="btn-primary" disabled={uploading || missingFolder}
            onClick={() => uploadInput.current?.click()}>Upload file</button>
          <details className="documents-new" ref={newMenu} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) closeNewMenu();
          }} onKeyDown={event => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return;
            event.stopPropagation();
            closeNewMenu();
            event.currentTarget.querySelector('summary')?.focus();
          }}>
            <summary className="btn-secondary">New…</summary>
            <div className="documents-new-options">
              <button type="button" className="btn-secondary" disabled={missingFolder} onClick={() => {
                closeNewMenu(); setShowFolderForm(true);
              }}>New folder</button>
              <button type="button" className="btn-secondary" disabled={missingFolder} onClick={() => {
                closeNewMenu(); pendingTextCreate.current = null; setShowTextEditor(true); setEditingDocument(null); resetDoc();
              }}>New text note</button>
            </div>
          </details>
          <input ref={uploadInput} type="file" onChange={handleUpload} disabled={uploading} hidden />
        </div>
        {uploading && <p role="status">{uploadProgress === null ? 'Uploading file…'
          : uploadProgress === 100 ? 'Upload sent. Saving file…' : `Uploading file: ${uploadProgress}%`}</p>}
        {uploadFeedback && (uploadFeedback.failed ? <ErrorMessage message={uploadFeedback.message} />
          : <p role="status">{uploadFeedback.message}</p>)}
      </div>

      <div className={showRecentDocuments ? 'documents-shortcuts' : undefined}>
      {showRecentDocuments && <section className="documents-recent" aria-labelledby="documents-recent-title">
        <div><h2 id="documents-recent-title">Continue reading</h2><p>The last three documents you opened.</p></div>
        <ul>
          {recentDocuments.map(item => <li key={item.id}>
            <button type="button" className="btn-secondary documents-recent-row" aria-label={`Reopen ${item.file_name}`}
              aria-describedby={`document-recent-meta-${item.id}`} onClick={event => openDocument(item.id, event.currentTarget)}>
              <span className="documents-recent-icon" aria-hidden="true">{item.document_type === 'text' ? '📝' : '📄'}</span>
              <span><strong>{item.file_name}</strong><small id={`document-recent-meta-${item.id}`}>
                {item.document_type === 'text' ? 'Text note' : 'File'} · {item.folderName ?? (item.folder_id ? 'Saved folder' : 'Library root')}
              </small></span>
              <span aria-hidden="true">›</span>
            </button>
          </li>)}
        </ul>
      </section>}
      {documentPins.length > 0 && <section className="documents-pins" aria-labelledby="documents-pins-title">
        <h2 id="documents-pins-title">Pinned folders</h2>
        <div className="documents-toolbar">
          {documentPins.map(link => <div className="documents-pin" key={link.path}>
            <button type="button" className="btn-secondary" onClick={() => navigateToFolder(link.id)}>
              <span aria-hidden="true">📁 </span>{link.label}
            </button>
            <button type="button" className="btn-secondary" aria-label={`Unpin ${link.label}`}
              onClick={() => pin(link)}>×</button>
          </div>)}
        </div>
      </section>}
      </div>
      <header className="documents-library-header">
        <h2 tabIndex={-1} ref={libraryHeading}>Document library</h2>
        <div className="documents-layout" role="group" aria-label="Library layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
            aria-pressed={layout === mode} onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>
            {mode === 'list' ? 'List' : 'Grid'}
          </button>)}
        </div>
      </header>
      <nav className="documents-breadcrumb" aria-label="Folder path">
        <button type="button" onClick={() => navigateToFolder(null)} className="breadcrumb-item"
          aria-current={!selectedFolder ? 'location' : undefined}>Library root</button>
        {folderPath.map((folder, index) => (
          <span key={folder.id}>
            <span className="breadcrumb-separator" aria-hidden="true"> / </span>
            <button type="button" onClick={() => navigateToFolder(folder.id, folderPath.slice(0, index + 1))}
              className="breadcrumb-item" aria-current={index === folderPath.length - 1 ? 'location' : undefined}>
              {folder.name}
            </button>
          </span>
        ))}
        {selectedFolder && folderTrail.isPending && <span role="status">Loading folder path…</span>}
      </nav>
      <div className="documents-search">
        <div className="documents-search-controls">
          <input aria-label="Search documents" ref={searchInput} type="search" value={search}
            placeholder={searchAll ? 'Search names or text' : 'Search by name'}
            onChange={event => setSearch(event.target.value)} />
          <select aria-label="Search scope" value={searchAll ? 'all' : 'folder'} onChange={e => setSearchAll(e.target.value === 'all')}>
            <option value="folder">This folder</option>
            <option value="all">All folders</option>
          </select>
        </div>
        <div className="documents-toolbar documents-filters">
          <select aria-label="Document type" value={documentType} onChange={event => {
            if (event.target.value === 'all' || event.target.value === 'file' || event.target.value === 'text') setDocumentType(event.target.value);
          }}>
            <option value="all">All types</option>
            <option value="file">Files</option>
            <option value="text">Text notes</option>
          </select>
          <HistoryYearPicker hideLabel />
          <select aria-label="Sort documents" value={sort} onChange={event => setSort(event.target.value === 'name' ? 'name' : 'newest')}>
            <option value="newest">Newest added</option>
            <option value="name">Name A–Z</option>
          </select>
          {filtersActive && <button type="button" className="btn-secondary" onClick={resetFilters}>Reset filters</button>}
        </div>
        <p role="status">{needsQuery ? 'Enter at least two characters.' : !loading && !failed && (!missingFolder || searchAll)
          ? `${!searchAll ? `${visibleFolders.length} ${visibleFolders.length === 1 ? 'folder' : 'folders'} · ` : ''}${visibleDocuments.length} ${visibleDocuments.length === 1 ? 'document' : 'documents'}${activeDocumentList.hasNextPage ? ' shown' : ''}` : ''}</p>
      </div>

      {/* Folder Form */}
      {showFolderForm && (
        <form onSubmit={handleFolderSubmit(handleCreateFolder)} className="folder-form">
          <input
            type="text"
            placeholder="Folder name"
            {...registerFolder('name', { required: true })}
            autoFocus
          />
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="submit" className="btn-primary" disabled={createFolderMutation.isPending}>Create folder</button>
            <button type="button" onClick={() => { setShowFolderForm(false); resetFolder(); }} className="btn-secondary">
              Cancel
            </button>
          </div>
          {createFolderMutation.isError && <ErrorMessage message={documentRequestError(createFolderMutation.error, 'Failed to create folder')} />}
        </form>
      )}
      {selectedDocument && <p className="document-meta">
        {selectedFile ? 'Uploaded file' : 'Text document'} · Created {format(new Date(selectedDocument.created_at), 'MMM d, yyyy')}
      </p>}
      {selectedFile && (
        <section className="document-viewer" aria-label="Uploaded file">
          <div className="viewer-header">
            <h2 key={selectedFile.id} tabIndex={-1} ref={focusTitle}>{selectedFile.file_name}</h2>
            <button type="button" className="btn-secondary" disabled={showTextEditor} onClick={() => showFileInFolder(selectedFile)}>Show in folder</button>
            {renderDeleteDocument(selectedFile)}
            <CloseButton onClick={closeViewer} />
          </div>
          {deleteDocumentError && <ErrorMessage message={deleteDocumentError} />}
          {linkedDocument.isError && localDocument && <ErrorMessage message="Could not check Immigration attachment details."
            onRetry={() => void linkedDocument.refetch()} />}
          {linkedDocument.data?.immigration_checklist_id && <p className="document-meta">
            <Link to={`/dashboard/immigration?view=documents&checklistItem=${encodeURIComponent(linkedDocument.data.immigration_checklist_id)}`}>
              Immigration checklist
            </Link>{' · '}
            {linkedDocument.data.immigration_expiry
              ? <>Expiry: <time dateTime={linkedDocument.data.immigration_expiry}>{linkedDocument.data.immigration_expiry}</time></>
              : 'No expiry recorded'}
          </p>}
          <StoredDocumentPreview id={selectedFile.id} name={selectedFile.file_name} />
        </section>
      )}

      {/* Text Document Editor */}
      {showTextEditor && (
        <form
          onSubmit={editingDocument ? handleDocSubmit(handleUpdateTextDoc) : handleDocSubmit(handleCreateTextDoc)}
          className="text-doc-form"
        >
          <h3>{editingDocument ? 'Edit document' : 'Create new document'}</h3>
          <input
            type="text"
            autoFocus
            placeholder="Document title"
            {...registerDoc('file_name', { required: true })}
            className="doc-title-input"
          />
          <RichTextEditor
            value={editingDocument?.content || ''}
            onChange={(html) => setDocValue('content', html)}
            placeholder="Start typing your document..."
          />
          {saveText.isError && <ErrorMessage message={documentRequestError(saveText.error,
            editingDocument ? 'Failed to update document' : 'Failed to create document')} />}
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
            <button type="submit" className="btn-primary" disabled={createTextDocMutation.isPending || updateTextDocMutation.isPending}>
              {editingDocument ? 'Update' : 'Create'} document
            </button>
            <button
              type="button"
              onClick={() => {
                pendingTextCreate.current = null;
                setShowTextEditor(false);
                setEditingDocument(null);
                resetDoc();
              }}
              className="btn-secondary"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Document Viewer */}
      {documentId && !localDocument && linkedDocument.isPending && <LoadingSpinner message="Opening document…" />}
      {documentId && !localDocument && linkedDocument.isError && <>
        <ErrorMessage message="Could not open this document." onRetry={() => void linkedDocument.refetch()} />
        <button type="button" className="btn-secondary" onClick={closeViewer}>Close</button>
      </>}
      {selectedDocument && selectedDocument.document_type === 'text' && (
        <div className="document-viewer">
          <div className="viewer-header">
            <h2 key={selectedDocument.id} tabIndex={-1} ref={focusTitle}>{selectedDocument.file_name}</h2>
            <div className="documents-toolbar">
              <button disabled={showTextEditor} onClick={() => handleEditDocument(selectedDocument)} className="btn-secondary">
                ✏️ Edit
              </button>
              {renderDeleteDocument(selectedDocument)}
              <button type="button" className="btn-secondary" disabled={showTextEditor} onClick={() => showFileInFolder(selectedDocument)}>Show in folder</button>
              <button onClick={closeViewer} className="btn-secondary">
                Close
              </button>
            </div>
            {deleteDocumentError && <ErrorMessage message={deleteDocumentError} />}
          </div>
          <div
            className="document-content"
            dangerouslySetInnerHTML={{ __html: selectedDocument.content || '' }}
            ref={element => element?.querySelectorAll<HTMLInputElement>(documentCheckbox).forEach(input => { input.disabled = true; })}
          />
        </div>
      )}

      {visibleFolders.length > 0 && (
        <section className="documents-section" aria-labelledby="documents-folders-title">
          <h2 id="documents-folders-title">Folders</h2>
          <div className="documents-grid">
            {visibleFolders.map((folder) => (
              <div key={folder.id} className="folder-card">
                <button type="button" className="folder-name" onClick={() =>
                  navigateToFolder(folder.id, !selectedFolder || folderTrail.isSuccess ? [...folderPath, folder] : undefined)}>
                  <span className="folder-icon" aria-hidden="true">📁</span>
                  {folder.name}
                </button>
                <CardActions name={folder.name} triggerClassName="document-actions-toggle">
                  {close => <><button type="button" className="btn-secondary" onClick={() => {
                    close(); pin({ path: folderLink(folder.id), label: folder.name });
                  }}>{isPinned(folderLink(folder.id)) ? 'Unpin folder' : 'Pin folder'}</button>
                  <ConfirmButton className="btn-danger"
                    confirmationTitle={`Delete folder "${folder.name}"?`}
                    help="Documents inside, including those in its subfolders, are kept and moved to Library root. Subfolders are removed."
                    confirmLabel="Delete folder" disabled={deleteFolderMutation.isPending}
                    onConfirm={() => { close(); deleteFolderMutation.mutate(folder.id); }}>Delete folder</ConfirmButton></>}
                </CardActions>
                {deleteFolderMutation.isError && deleteFolderMutation.variables === folder.id &&
                  <ErrorMessage message={documentRequestError(deleteFolderMutation.error, 'Failed to delete folder')} />}
              </div>
            ))}
          </div>
        </section>
      )}
      {!loading && locatedOutsidePage && <section className="documents-section" aria-labelledby="documents-located-title">
        <h2 id="documents-located-title">Located document</h2>
        {renderDocument(locatedOutsidePage)}
      </section>}
      {visibleDocuments.length > 0 && <section className="documents-section" aria-labelledby="documents-files-title">
        <h2 id="documents-files-title">{searchAll ? 'Search results' : 'Files and notes'}</h2>
        <div className={layout === 'grid' ? 'documents-grid documents-files-grid' : 'documents-list'}>{visibleDocuments.map(renderDocument)}</div>
      </section>}

      {missingFolder && !searchAll ? (
        <ErrorMessage message="Folder unavailable." onRetry={() => void folderTrail.refetch()} />
      ) : needsQuery ? null : loading ? (
        <LoadingSpinner message="Loading documents..." size="medium" />
      ) : failed ? (
        <ErrorMessage
          message={searchAll ? 'Could not search all folders.' : 'Failed to load documents'}
          onRetry={() => {
            if (searchAll) return void acrossFolders.refetch();
            queryClient.invalidateQueries({ queryKey: ['folders'] });
            queryClient.invalidateQueries({ queryKey: ['documents'] });
          }}
        />
      ) : filtersActive && !visibleDocuments.length ? (
        <EmptyState icon="🔎" title={searchAll || !empty ? 'No matching documents' : 'No matches in this folder'}
          message="Try a different search or reset your filters." />
      ) : empty && !locatedOutsidePage && !showFolderForm && !showTextEditor && (
        <EmptyState
          icon="📁"
          title="No folders or documents"
          message="Upload a file or create a folder or text note to get started."
          actionLabel="Create folder"
          onAction={() => setShowFolderForm(true)}
        />
      )}
      {(!missingFolder || searchAll) && !needsQuery && activeDocumentList.hasNextPage && <div className="documents-more">
        {activeDocumentList.isFetchNextPageError && <ErrorMessage message="Could not load more documents." />}
        <button type="button" className="btn-secondary" aria-disabled={activeDocumentList.isFetching}
          onClick={() => { if (!activeDocumentList.isFetching) void activeDocumentList.fetchNextPage(); }}>
          {activeDocumentList.isFetchingNextPage ? 'Loading more...' : 'Load more documents'}
        </button>
      </div>}
    </div>
  );
};

export default Documents;
