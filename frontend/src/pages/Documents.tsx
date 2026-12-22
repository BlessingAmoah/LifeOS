import { useRef, useState } from 'react';
import { skipToken, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import GlobalSearch from '../components/GlobalSearch';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import api from '../services/api';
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
}

const focusTitle = (element: HTMLHeadingElement | null) => { element?.focus(); };

const Documents = () => {
  const year = useHistoryYear()?.year ?? null;
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadFeedback, setUploadFeedback] = useState<{ failed: boolean; message: string } | null>(null);
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [showTextEditor, setShowTextEditor] = useState(false);
  const [folderPath, setFolderPath] = useState<Folder[]>([]);
  const [search, setSearch] = useState('');
  const [searchAll, setSearchAll] = useState(false);
  const searchAllTrigger = useRef<HTMLButtonElement>(null);
  const [documentType, setDocumentType] = useState<'all' | 'file' | 'text'>('all');
  const selectedFolder = folderPath[folderPath.length - 1]?.id ?? null;
  const [localDocument, setLocalDocument] = useState<Document | null>(null);
  const [params, setParams] = useSearchParams();
  const documentId = params.get('document');
  const linkedDocument = useQuery({
    queryKey: ['linked-document', documentId],
    queryFn: documentId ? ({ signal }) => api.get<Document>(`/documents/${encodeURIComponent(documentId)}`, { signal })
      .then(response => response.data) : skipToken,
  });
  const selectedDocument = documentId ? linkedDocument.data : localDocument;
  const setSelectedDocument = (doc: Document | null) => {
    setLocalDocument(doc);
    if (documentId) {
      const next = new URLSearchParams(params);
      next.delete('document');
      setParams(next, { replace: true });
    }
  };
  const [editingDocument, setEditingDocument] = useState<Document | null>(null);
  const viewerTrigger = useRef<HTMLButtonElement | null>(null);
  const queryClient = useQueryClient();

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

  const { data: documents, isLoading: documentsLoading, error: documentsError } = useQuery<Document[]>({
    queryKey: ['documents', selectedFolder],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedFolder) {
        params.append('folder_id', selectedFolder);
      } else {
        params.append('folder_id', 'null');
      }
      return api.get(`/documents?${params.toString()}`).then(res => res.data);
    },
  });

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
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to create folder';
      alert(errorMessage);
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
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to create document';
      alert(errorMessage);
    },
  });

  const updateTextDocMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { file_name: string; content: string } }) =>
      api.put(`/documents/text/${id}`, { ...data, content_format: 'rich' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      setEditingDocument(null);
      setSelectedDocument(null);
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to update document';
      alert(errorMessage);
    },
  });

  const deleteFolderMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/folders/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['folders'] });
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to delete folder';
      alert(errorMessage);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      setSelectedDocument(null);
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to delete document';
      alert(errorMessage);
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
      setSelectedDocument(null);
    }
  };

  const handleViewDocument = (doc: Document) => {
    setSelectedDocument(doc);
    setShowTextEditor(false);
    setEditingDocument(null);
  };
  const closeViewer = () => {
    setSelectedDocument(null);
    viewerTrigger.current?.focus();
  };

  const navigateToFolder = (path: Folder[]) => {
    setFolderPath(path);
    setSearch('');
    setSelectedDocument(null);
  };

  const keyword = search.trim().toLowerCase();
  const visibleFolders = (folders ?? []).filter(folder => folder.name.toLowerCase().includes(keyword));
  const visibleDocuments = (documents ?? []).filter(doc =>
    isInHistoryYear(year, doc.created_at)
    && (documentType === 'all' || doc.document_type === documentType) && doc.file_name.toLowerCase().includes(keyword));
  const resultCount = visibleFolders.length + visibleDocuments.length;
  const noMatches = (year !== null || keyword || documentType !== 'all') && visibleDocuments.length === 0;

  return (
    <div className="documents">
      <div className="page-header">
        <h1>Documents</h1>
        <div className="documents-toolbar">
          <button onClick={() => setShowFolderForm(!showFolderForm)} className="btn-secondary">
            {showFolderForm ? 'Cancel' : 'New Folder'}
          </button>
          <button onClick={() => { setShowTextEditor(!showTextEditor); setEditingDocument(null); resetDoc(); }} className="btn-secondary">
            {showTextEditor ? 'Cancel' : 'New Document'}
          </button>
          <label className="btn-primary documents-upload">
            {uploading ? 'Uploading...' : 'Upload File'}
            <input type="file" onChange={handleUpload} disabled={uploading} />
          </label>
        </div>
        {uploading && <p role="status">{uploadProgress === null ? 'Uploading file…'
          : uploadProgress === 100 ? 'Upload sent. Saving file…' : `Uploading file: ${uploadProgress}%`}</p>}
        {uploadFeedback && (uploadFeedback.failed ? <ErrorMessage message={uploadFeedback.message} />
          : <p role="status">{uploadFeedback.message}</p>)}
      </div>

      <nav className="documents-breadcrumb" aria-label="Folder path">
        <button type="button" onClick={() => navigateToFolder([])} className="breadcrumb-item"
          aria-current={folderPath.length === 0 ? 'location' : undefined}>Root</button>
        {folderPath.map((folder, index) => (
          <span key={folder.id}>
            <span className="breadcrumb-separator" aria-hidden="true"> / </span>
            <button type="button" onClick={() => navigateToFolder(folderPath.slice(0, index + 1))}
              className="breadcrumb-item" aria-current={index === folderPath.length - 1 ? 'location' : undefined}>
              {folder.name}
            </button>
          </span>
        ))}
      </nav>
      <div className="documents-search">
        <label htmlFor="folder-search">Search this folder</label>
        <div className="documents-toolbar">
          <input id="folder-search" type="search" value={search} placeholder="File, document, or folder name"
            onChange={event => setSearch(event.target.value)} />
          {search && <button type="button" className="btn-secondary" onClick={() => setSearch('')}>Clear search</button>}
          <button type="button" ref={searchAllTrigger} className="btn-secondary" aria-haspopup="dialog"
            onClick={() => setSearchAll(true)}>Search all folders</button>
        </div>
        {searchAll && <GlobalSearch onClose={() => {
          setSearchAll(false);
          searchAllTrigger.current?.focus();
        }} onDocumentSelect={id => {
          viewerTrigger.current = searchAllTrigger.current;
          setSearchAll(false);
          setLocalDocument(null);
          const next = new URLSearchParams(params);
          next.set('document', id);
          setParams(next);
        }} />}
        <label htmlFor="document-type-filter">Document type</label>
        <select id="document-type-filter" value={documentType} onChange={event => {
          if (event.target.value === 'all' || event.target.value === 'file' || event.target.value === 'text') setDocumentType(event.target.value);
        }}>
          <option value="all">All types</option>
          <option value="file">Uploaded files</option>
          <option value="text">Text documents</option>
        </select>
        <p role="status">{(keyword || documentType !== 'all') && !foldersLoading && !documentsLoading && !foldersError && !documentsError
          ? `${resultCount} ${resultCount === 1 ? 'match' : 'matches'}` : ''}</p>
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
            <button type="submit" className="btn-primary">Create Folder</button>
            <button type="button" onClick={() => { setShowFolderForm(false); resetFolder(); }} className="btn-secondary">
              Cancel
            </button>
          </div>
        </form>
      )}
      {selectedFile && (
        <section className="document-viewer" aria-label="Uploaded file">
          <div className="viewer-header">
            <h2 key={selectedFile.id} tabIndex={-1} ref={focusTitle}>{selectedFile.file_name}</h2>
            <button type="button" className="btn-secondary" onClick={closeViewer}>Close</button>
          </div>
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
            placeholder="Document title"
            {...registerDoc('file_name', { required: true })}
            className="doc-title-input"
          />
          <RichTextEditor
            value={editingDocument?.content || ''}
            onChange={(html) => setDocValue('content', html)}
            placeholder="Start typing your document..."
          />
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
      {documentId && linkedDocument.isPending && <LoadingSpinner message="Opening document…" />}
      {documentId && linkedDocument.isError && <ErrorMessage message="Could not open this document."
        onRetry={() => void linkedDocument.refetch()} />}
      {selectedDocument && selectedDocument.document_type === 'text' && (
        <div className="document-viewer">
          <div className="viewer-header">
            <h2 key={selectedDocument.id} tabIndex={-1} ref={focusTitle}>{selectedDocument.file_name}</h2>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button onClick={() => handleEditDocument(selectedDocument)} className="btn-secondary">
                ✏️ Edit
              </button>
              <button
                onClick={() => {
                  if (confirm('Delete this document?')) {
                    deleteMutation.mutate(selectedDocument.id);
                  }
                }}
                className="btn-danger"
              >
                🗑️ Delete
              </button>
              <button onClick={closeViewer} className="btn-secondary">
                Close
              </button>
            </div>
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
                <button
                  className="folder-delete"
                  aria-label={`Delete folder ${folder.name}`}
                  onClick={() => {
                    if (confirm(`Delete folder "${folder.name}"? This will also delete all documents inside.`)) {
                      deleteFolderMutation.mutate(folder.id);
                    }
                  }}
                >
                  🗑️
                </button>
              </div>
            ))}
          </>
        )}

        {/* Documents */}
        {visibleDocuments.length > 0 && (
          <>
            {visibleDocuments.map((doc) => (
              <div key={doc.id} className="document-card">
                <div className="document-icon" aria-hidden="true">
                  {doc.document_type === 'text' ? '📄' : '📎'}
                </div>
                <button type="button" className="document-name" onClick={event => {
                  viewerTrigger.current = event.currentTarget;
                  handleViewDocument(doc);
                }}>{doc.file_name}</button>
                <div className="document-actions">
                  {doc.document_type === 'text' && (
                    <button onClick={() => handleEditDocument(doc)} className="action-btn" aria-label={`Edit ${doc.file_name}`}>
                      ✏️
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (confirm('Delete this document?')) {
                        deleteMutation.mutate(doc.id);
                      }
                    }}
                    className="action-btn"
                    aria-label={`Delete ${doc.file_name}`}
                  >
                    🗑️
                  </button>
                </div>
              </div>
            ))}
          </>
        )}

        {foldersLoading || documentsLoading ? (
          <LoadingSpinner message="Loading documents..." size="medium" />
        ) : (foldersError || documentsError) ? (
          <ErrorMessage
            message={(foldersError || documentsError) instanceof Error 
              ? (foldersError || documentsError)?.message || 'Failed to load documents'
              : 'Failed to load documents'}
            onRetry={() => {
              queryClient.invalidateQueries({ queryKey: ['folders'] });
              queryClient.invalidateQueries({ queryKey: ['documents'] });
            }}
          />
        ) : noMatches && (resultCount === 0 || documentType !== 'all') ? (
          <EmptyState icon="🔎" title={resultCount ? 'No matching documents' : 'No matches in this folder'}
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
    </div>
  );
};

export default Documents;
