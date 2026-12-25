import { useEffect, useRef, useState } from 'react';
import { skipToken, useInfiniteQuery, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { useRecentRecord, useWorkspacePreferences } from '../hooks/useWorkspacePreferences';
import { useAuthStore } from '../context/AuthContext';
import { isAxiosError } from 'axios';
import api from '../services/api';
import ConfirmButton from '../components/ConfirmButton';
import CardActions from '../components/CardActions';
import RichTextEditor from '../components/RichTextEditor';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { isInHistoryYear } from '../utils/history';
import './Documents.css';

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
};
type DocumentPage = { rows: Document[]; next_cursor: string | null };

const focusTitle = (element: HTMLHeadingElement | null) => { element?.focus(); };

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
  const [search, setSearch] = useState('');
  const [searchAll, setSearchAll] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [lastSelected, setLastSelected] = useState('');
  const [documentType, setDocumentType] = useState<'all' | 'file' | 'text'>('all');
  const [params, setParams] = useSearchParams();
  const userId = useAuthStore(auth => auth.user?.id);
  const selectedFolder = params.get('folder');
  const { pin, isPinned } = useWorkspacePreferences();
  const folderTrail = useQuery({
    queryKey: ['folder-path', userId, selectedFolder],
    queryFn: selectedFolder ? ({ signal }) => api.get<Folder[]>(`/documents/folders/${encodeURIComponent(selectedFolder)}/path`, { signal })
      .then(response => response.data) : skipToken,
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
  const viewerTrigger = useRef<HTMLButtonElement | null>(null);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!documentId && viewerTrigger.current) {
      if (viewerTrigger.current.isConnected) viewerTrigger.current.focus();
      else searchInput.current?.focus();
      viewerTrigger.current = null;
    }
  }, [documentId]);

  const { data: folders, isLoading: foldersLoading, error: foldersError } = useQuery<Folder[]>({
    queryKey: ['folders', selectedFolder],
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
    queryKey: ['documents', 'folder', userId, selectedFolder, keyword, documentType, year],
    enabled: !searchAll,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await api.get<DocumentPage | Document[]>('/documents', {
        params: { folder_id: selectedFolder ?? 'null', q: keyword || undefined, year,
          document_type: documentType === 'all' ? undefined : documentType, page: 'true', cursor: pageParam }, signal,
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
  });
  const selectedDocument = localDocument ?? linkedDocument.data;
  useRecentRecord(selectedDocument ? `/dashboard/documents?document=${encodeURIComponent(selectedDocument.id)}` : undefined,
    selectedDocument?.file_name);
  const selectedFile = selectedDocument?.document_type === 'file' ? selectedDocument : null;
  const fileAccess = useQuery({
    queryKey: ['document-access', selectedFile?.id],
    queryFn: selectedFile ? () => api.get<{ access_url: string; previewable: boolean }>(`/documents/${selectedFile.id}/access`)
      .then(response => response.data) : skipToken,
    gcTime: 0,
    retry: false,
  });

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
    mutationFn: (data: { file_name: string; content: string; folder_id?: string | null }) =>
      api.post('/documents/text', { ...data, content_format: 'rich' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      resetDoc();
      setShowTextEditor(false);
      setEditingDocument(null);
    },
  });

  const updateTextDocMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { file_name: string; content: string } }) =>
      api.put(`/documents/text/${id}`, { ...data, content_format: 'rich' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      setEditingDocument(null);
      clearPreview();
    },
  });

  const deleteFolderMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/folders/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['folders'] });
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: (_, id) => {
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
    createTextDocMutation.mutate({ ...data, folder_id: selectedFolder });
  };

  const handleUpdateTextDoc = (data: { file_name: string; content: string }) => {
    if (editingDocument) {
      updateTextDocMutation.mutate({ id: editingDocument.id, data });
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

  const navigateToFolder = (path: Folder[]) => {
    const folder = path[path.length - 1];
    const next = new URLSearchParams(params);
    next.delete('document');
    if (folder) {
      next.set('folder', folder.id);
      queryClient.setQueryData(['folder-path', userId, folder.id], path);
    } else next.delete('folder');
    setParams(next);
    setSearch('');
    setSearchAll(false);
    setLastSelected('');
  };

  const needsQuery = searchAll && keyword.length < 2;
  const acrossFolders = useInfiniteQuery({
    queryKey: ['documents', 'search', keyword, documentType, year],
    enabled: searchAll && !needsQuery,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const { data } = await api.get<{ results: { documents: DocumentHit[] }; document_next_offset: number | null }>('/search', {
        params: { q: keyword, modules: 'documents', document_type: documentType === 'all' ? undefined : documentType,
          year, offset: pageParam }, signal,
      });
      return data;
    },
    getNextPageParam: lastPage => lastPage.document_next_offset ?? undefined,
  });
  const visibleFolders = searchAll ? [] : (folders ?? []).filter(folder => folder.name.toLowerCase().includes(keyword));
  const visibleDocuments: (Pick<Document, 'id' | 'file_name' | 'document_type'> & { folder_name?: string | null })[] = searchAll
    ? [...new Map(acrossFolders.data?.pages.flatMap(page => page.results.documents.map(hit =>
        [hit.id, { ...hit, file_name: hit.name }] as const))).values()]
    : (documents ?? []).filter(doc =>
    isInHistoryYear(year, doc.created_at)
    && (documentType === 'all' || doc.document_type === documentType) && doc.file_name.toLowerCase().includes(keyword));
  const resultCount = visibleFolders.length + visibleDocuments.length;
  const activeDocumentList = searchAll ? acrossFolders : folderDocuments;
  const loading = activeDocumentList.isLoading || (!searchAll && foldersLoading);
  const failed = activeDocumentList.isError && !activeDocumentList.isFetchNextPageError || (!searchAll && foldersError);
  const noMatches = (year !== null || keyword || documentType !== 'all') && visibleDocuments.length === 0;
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

  return (
    <div className="documents" onKeyDown={event => {
      if (event.key === 'Escape' && documentId && !(event.target instanceof Element && event.target.closest('dialog'))) closeViewer();
    }}>
      <div className="page-header">
        <h1>Documents</h1>
        <div className="documents-toolbar">
          <details className="documents-new" ref={newMenu} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) closeNewMenu();
          }} onKeyDown={event => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return;
            event.stopPropagation();
            closeNewMenu();
            event.currentTarget.querySelector('summary')?.focus();
          }}>
            <summary className="btn-primary">New</summary>
            <div className="documents-new-options">
              <button type="button" className="btn-secondary" onClick={() => {
                closeNewMenu(); setShowFolderForm(true);
              }}>New folder</button>
              <button type="button" className="btn-secondary" onClick={() => {
                closeNewMenu(); setShowTextEditor(true); setEditingDocument(null); resetDoc();
              }}>New document</button>
              <button type="button" className="btn-secondary" disabled={uploading} onClick={() => {
                closeNewMenu(); newMenu.current?.querySelector('summary')?.focus(); uploadInput.current?.click();
              }}>Upload file</button>
            </div>
          </details>
          <input ref={uploadInput} type="file" onChange={handleUpload} disabled={uploading} hidden />
        </div>
        {uploading && <p role="status">{uploadProgress === null ? 'Uploading file…'
          : uploadProgress === 100 ? 'Upload sent. Saving file…' : `Uploading file: ${uploadProgress}%`}</p>}
        {uploadFeedback && (uploadFeedback.failed ? <ErrorMessage message={uploadFeedback.message} />
          : <p role="status">{uploadFeedback.message}</p>)}
      </div>

      <nav className="documents-breadcrumb" aria-label="Folder path">
        <button type="button" onClick={() => navigateToFolder([])} className="breadcrumb-item"
          aria-current={folderPath.length === 0 ? 'location' : undefined}>All files</button>
        {folderPath.map((folder, index) => (
          <span key={folder.id}>
            <span className="breadcrumb-separator" aria-hidden="true"> / </span>
            <button type="button" onClick={() => navigateToFolder(folderPath.slice(0, index + 1))}
              className="breadcrumb-item" aria-current={index === folderPath.length - 1 ? 'location' : undefined}>
              {folder.name}
            </button>
          </span>
        ))}
        {selectedFolder && folderTrail.isError && <span role="status">Folder unavailable.</span>}
      </nav>
      <div className="documents-search">
        <div className="documents-search-controls">
          <input aria-label="Search documents" ref={searchInput} type="search" value={search} placeholder="Search"
            onChange={event => setSearch(event.target.value)} />
          <select aria-label="Search scope" value={searchAll ? 'all' : 'folder'} onChange={e => setSearchAll(e.target.value === 'all')}>
            <option value="folder">This folder</option>
            <option value="all">All folders</option>
          </select>
          <select aria-label="Document type" value={documentType} onChange={event => {
            if (event.target.value === 'all' || event.target.value === 'file' || event.target.value === 'text') setDocumentType(event.target.value);
          }}>
            <option value="all">All types</option>
            <option value="file">Files</option>
            <option value="text">Text</option>
          </select>
        </div>
        {search && <button type="button" className="btn-secondary documents-clear-search" onClick={() => {
          setSearch('');
          searchInput.current?.focus();
        }}>Clear search</button>}
        <p role="status">{needsQuery ? 'Enter at least two characters.' : (keyword || documentType !== 'all') && !loading && !failed
          ? `${resultCount} ${resultCount === 1 ? 'match' : 'matches'}${activeDocumentList.hasNextPage || failed ? ' shown' : ''}` : ''}</p>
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
            <button type="submit" className="btn-primary" disabled={createFolderMutation.isPending}>Create Folder</button>
            <button type="button" onClick={() => { setShowFolderForm(false); resetFolder(); }} className="btn-secondary">
              Cancel
            </button>
          </div>
          {createFolderMutation.isError && <ErrorMessage message={documentRequestError(createFolderMutation.error, 'Failed to create folder')} />}
        </form>
      )}
      {selectedDocument && <p className="document-meta">
        {selectedFile ? 'Uploaded file' : 'Text document'} · Created {new Date(selectedDocument.created_at).toLocaleDateString()}
      </p>}
      {selectedFile && (
        <section className="document-viewer" aria-label="Uploaded file">
          <div className="viewer-header">
            <h2 key={selectedFile.id} tabIndex={-1} ref={focusTitle}>{selectedFile.file_name}</h2>
            {renderDeleteDocument(selectedFile)}
            <button type="button" className="btn-secondary" onClick={closeViewer}>Close</button>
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
          {fileAccess.isPending || fileAccess.isFetching ? <LoadingSpinner message="Preparing secure file link..." />
            : fileAccess.isError ? <ErrorMessage message="Could not open this file." onRetry={() => void fileAccess.refetch()} />
            : <div className="documents-toolbar">
              <a className="btn-primary document-access-link" href={fileAccess.data.access_url} target="_blank" rel="noopener noreferrer">
                {fileAccess.data.previewable ? 'Open preview (new tab)' : 'Download file (new tab)'}
              </a>
              <button type="button" className="btn-secondary" onClick={() => void fileAccess.refetch()}>Refresh link</button>
            </div>}
        </section>
      )}

      {/* Text Document Editor */}
      {showTextEditor && (
        <form
          onSubmit={editingDocument ? handleDocSubmit(handleUpdateTextDoc) : handleDocSubmit(handleCreateTextDoc)}
          className="text-doc-form"
        >
          <h3>{editingDocument ? 'Edit Document' : 'Create New Document'}</h3>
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
              {editingDocument ? 'Update' : 'Create'} Document
            </button>
            <button
              type="button"
              onClick={() => {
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
              <button onClick={closeViewer} className="btn-secondary">
                Close
              </button>
            </div>
            {deleteDocumentError && <ErrorMessage message={deleteDocumentError} />}
          </div>
          <div
            className="document-content"
            dangerouslySetInnerHTML={{ __html: selectedDocument.content || '' }}
          />
        </div>
      )}

      {/* Folders and Documents Grid */}
      <div className="documents-grid">
        {/* Folders */}
        {visibleFolders.length > 0 && (
          <>
            {visibleFolders.map((folder) => (
              <div key={folder.id} className="folder-card">
                <button type="button" className="folder-name" onClick={() => navigateToFolder([...folderPath, folder])}>
                  <span className="folder-icon" aria-hidden="true">📁</span>
                  {folder.name}
                </button>
                <CardActions name={folder.name} triggerClassName="document-actions-toggle">
                  {close => <><button type="button" className="btn-secondary" onClick={() => {
                    close(); pin({ path: `/dashboard/documents?folder=${encodeURIComponent(folder.id)}`, label: folder.name });
                  }}>{isPinned(`/dashboard/documents?folder=${encodeURIComponent(folder.id)}`) ? 'Unpin folder' : 'Pin folder'}</button>
                  <ConfirmButton className="btn-danger"
                    confirmationTitle={`Delete folder "${folder.name}"?`}
                    consequence="This also deletes the documents inside this folder."
                    confirmLabel="Delete folder" disabled={deleteFolderMutation.isPending}
                    onConfirm={() => { close(); deleteFolderMutation.mutate(folder.id); }}>Delete folder</ConfirmButton></>}
                </CardActions>
                {deleteFolderMutation.isError && deleteFolderMutation.variables === folder.id &&
                  <ErrorMessage message={documentRequestError(deleteFolderMutation.error, 'Failed to delete folder')} />}
              </div>
            ))}
          </>
        )}

        {/* Documents */}
        {visibleDocuments.length > 0 && (
          <>
            {visibleDocuments.map((doc) => (
              <div key={doc.id} className="document-tile">
                <button type="button" className="document-card document-name"
                  aria-label={doc.file_name} title={doc.file_name}
                  aria-describedby={searchAll ? `document-meta-${doc.id}` : undefined}
                  aria-current={(documentId ?? lastSelected) === doc.id || undefined} onClick={event => {
                    viewerTrigger.current = event.currentTarget;
                    setLastSelected(doc.id);
                    const next = new URLSearchParams(params);
                    next.set('document', doc.id);
                    setParams(next, { replace: !!documentId });
                  }}><DocumentName name={doc.file_name} /></button>
                <CardActions name={doc.file_name} triggerClassName="document-actions-toggle">
                  {close => renderDeleteDocument(doc, close)}
                </CardActions>
                {searchAll && <small id={`document-meta-${doc.id}`} className="document-search-meta">
                  {doc.document_type === 'text' ? 'Text' : 'File'} · {doc.folder_name ?? 'All files'}
                </small>}
                {doc.id !== selectedDocument?.id && deleteMutation.isError && deleteMutation.variables === doc.id &&
                  <ErrorMessage message={documentRequestError(deleteMutation.error, 'Failed to delete document')} />}
              </div>
            ))}
          </>
        )}

        {needsQuery ? null : loading ? (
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
        ) : noMatches && (resultCount === 0 || documentType !== 'all') ? (
          <EmptyState icon="🔎" title={resultCount || searchAll ? 'No matching documents' : 'No matches in this folder'}
            message="Try a different name or document type." />
        ) : resultCount === 0 && !showFolderForm && !showTextEditor && (
          <EmptyState
            icon="📁"
            title="No folders or documents"
            message="Create a folder or document to get started organizing your files."
            actionLabel="Create Folder"
            onAction={() => setShowFolderForm(true)}
          />
        )}
      </div>
      {!needsQuery && activeDocumentList.hasNextPage && <div className="documents-more">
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
