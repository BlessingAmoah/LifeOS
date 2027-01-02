import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
import WorkspaceIcon from './WorkspaceIcon';
import { useAuthStore } from '../context/AuthContext';
import { useWorkspacePreferences } from '../hooks/useWorkspacePreferences';
import './GlobalSearch.css';

interface SearchResult {
  id: string;
  title?: string;
  name?: string;
  content?: string;
  description?: string;
  type: string;
  created_at: string;
  period?: string;
  starts_on?: string | null;
  frequency?: string;
}

type SearchResults = Record<string, SearchResult[]>;
export type SearchReturn = { query: string; modules: string[]; result: string; path: string };

const modules = [
  { id: 'planner', sources: ['tasks', 'habits'], label: 'Planner', icon: 'calendar' },
  { id: 'journal', sources: ['journals'], label: 'Journal', icon: 'journal' },
  { id: 'documents', sources: ['documents'], label: 'Documents', icon: 'folder' },
  { id: 'financial', sources: ['financial'], label: 'Finance', icon: 'finance' },
  { id: 'career', sources: ['career'], label: 'Employment', icon: 'employment' },
];

const GlobalSearch = ({ onClose, onDocumentSelect, restore, originKey, onOpenResult }: {
  onClose: () => void; onDocumentSelect?: (id: string) => void;
  restore?: SearchReturn; originKey?: string; onOpenResult?: (snapshot: SearchReturn) => void;
}) => {
  const userId = useAuthStore(state => state.user?.id);
  const navigate = useNavigate();
  const { remember } = useWorkspacePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => element?.close();
  }, []);
  const [searchQuery, setSearchQuery] = useState(restore?.query ?? '');
  const [selectedModules, setSelectedModules] = useState<string[]>(restore?.modules ?? []);
  const [returnFocus, setReturnFocus] = useState(restore?.result);
  const [missingResult, setMissingResult] = useState(false);
  const [checking, setChecking] = useState(false);
  const selection = useRef(0);
  const checkingRef = useRef(false);

  const { data: searchResults, isLoading, isFetching, isError, refetch } = useQuery<{ query: string; total_results: number; results: SearchResults }>({
    queryKey: ['global-search', userId, searchQuery, onDocumentSelect ? ['documents'] : selectedModules],
    gcTime: 0,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      params.append('q', searchQuery);
      params.append('modules', onDocumentSelect ? 'documents' : modules.filter(module => !selectedModules.length ||
        selectedModules.includes(module.id)).flatMap(module => module.sources).join(','));
      return api.get(`/search?${params.toString()}`, { signal }).then(res => res.data);
    },
    enabled: searchQuery.trim().length >= 2,
  });

  useEffect(() => {
    if (!returnFocus || !searchResults || isFetching || isError) return;
    const rows = Array.from(dialog.current?.querySelectorAll<HTMLAnchorElement>('[data-search-result]') ?? []);
    const target = rows.find(row => row.dataset.searchResult === returnFocus);
    setMissingResult(!target);
    (target ?? rows[0] ?? input.current)?.focus();
    setReturnFocus(undefined);
  }, [returnFocus, searchResults, isFetching, isError]);

  const clearReturn = () => {
    selection.current++;
    checkingRef.current = false;
    setChecking(false);
    setReturnFocus(undefined);
    setMissingResult(false);
  };
  const toggleModule = (moduleId: string) => {
    clearReturn();
    setSelectedModules(prev =>
      prev.includes(moduleId)
        ? prev.filter(id => id !== moduleId)
        : [...prev, moduleId]
    );
  };

  const getTypeLabel = (type: string) => {
    const labels: { [key: string]: string } = {
      journal: 'Journal',
      task: 'Task',
      habit: 'Habit',
      review: 'Review',
      document: 'Document',
      project: 'Project',
      transaction: 'Transaction',
      career_goal: 'Career goal',
      skill: 'Skill',
      practice: 'Practice',
      book: 'Book',
    };
    return labels[type] || type;
  };

  const getTypeIcon = (type: string) => {
    const icons: { [key: string]: string } = {
      journal: 'journal',
      task: 'check',
      habit: 'check',
      review: 'search',
      document: 'folder',
      project: 'goal',
      transaction: 'finance',
      career_goal: 'goal',
      skill: 'growth',
      practice: 'growth',
      book: 'journal',
    };
    return icons[type] || 'folder';
  };

  const resultPath = (module: string, result: SearchResult) => {
    const routeMap: { [key: string]: string } = {
      tasks: '/dashboard/planner/tasks',
      habits: '/dashboard/planner/habits',
      documents: '/dashboard/documents',
      financial: '/dashboard/finance',
      career: '/dashboard/employment',
      journals: '/dashboard/journal',
    };

    const route = routeMap[module];
    if (route) {
      const params = new URLSearchParams();
      if (module === 'tasks') {
        params.set('task', result.id);
        if (result.period) params.set('view', result.period);
        if (result.starts_on) params.set('date', result.starts_on);
      }
      if (module === 'documents') params.set('document', result.id);
      if (module === 'financial') params.set('transaction', result.id);
      if (module === 'journals') params.set('entry', result.id);
      if (module === 'habits' || module === 'career') {
        params.set('record', result.id);
        params.set('view', module === 'habits' ? 'list' : result.type === 'career_goal' ? 'goals' : 'skills');
        if (module === 'habits' && result.frequency) params.set('frequency', result.frequency);
      }
      return `${route}?${params}`;
    }
    return '';
  };

  const openResult = async (source: string, id: string) => {
    if (checkingRef.current) return;
    const selected = ++selection.current;
    checkingRef.current = true;
    setChecking(true);
    const result = await refetch();
    if (selected !== selection.current || !dialog.current?.open) return;
    checkingRef.current = false;
    setChecking(false);
    if (!result.isSuccess) return;
    const record = result.data.results[source]?.find(item => item.id === id);
    const path = record && resultPath(source, record);
    if (!record || !path) {
      setReturnFocus(`${source}:${id}`);
      return;
    }
    remember({ path, label: record.title || record.name || 'Untitled' });
    if (onOpenResult) onOpenResult({ query: searchQuery, modules: selectedModules, result: `${source}:${id}`, path });
    else onClose();
    navigate(path, { state: { searchOrigin: originKey } });
  };

  const dismiss = () => {
    dialog.current?.close();
    onClose();
  };
  const modalContent = (
    <dialog ref={dialog} className="global-search-modal" aria-labelledby="global-search-title"
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
      <div className="global-search-content">
        <div className="global-search-header">
          <h2 id="global-search-title">{onDocumentSelect ? 'Search all folders' : 'Global search'}</h2>
          <button type="button" onClick={dismiss} className="close-button" aria-label="Close search">×</button>
        </div>

        <div className="global-search-input-container">
          <input
            ref={input}
            type="text"
            className="global-search-input"
            aria-label={onDocumentSelect ? 'Search all documents' : 'Search LifeOS'}
            placeholder={onDocumentSelect ? 'Document name or text' : 'Search everything'}
            value={searchQuery}
            onChange={e => { clearReturn(); setSearchQuery(e.target.value); }}
          />
        </div>

        {onDocumentSelect ? <p className="global-search-input-container">Search document names and saved text across all folders and years.</p>
        : <div className="global-search-filters">
          <p style={{ margin: '0 0 0.5rem 0', fontSize: '0.875rem', color: 'var(--text-light)' }}>Filter by module:</p>
          <div className="module-filters">
            {modules.map(module => (
              <button
                key={module.id}
                type="button"
                aria-pressed={selectedModules.includes(module.id)}
                className={`module-filter-btn ${selectedModules.includes(module.id) ? 'active' : ''}`}
                onClick={() => toggleModule(module.id)}
              >
                <WorkspaceIcon name={module.icon} /> {module.label}
              </button>
            ))}
          </div>
        </div>}

        {searchQuery.trim().length >= 2 && (
          <div className="global-search-results">
            {missingResult && <p role="status">The previous result is no longer available. Search results have been refreshed.</p>}
            {checking && <p role="status">Checking that the result is still available…</p>}
            {isLoading ? (
              <LoadingSpinner message="Searching..." size="small" />
            ) : isError ? <ErrorMessage message="Search failed. Please try again." onRetry={() => void refetch()} />
            : searchResults && searchResults.total_results > 0 ? (
              <>
                <p className="results-count" role="status">
                  Found {searchResults.total_results} result{searchResults.total_results !== 1 ? 's' : ''}
                </p>
                <div className="search-results-list">
                  {modules.map(module => {
                    const results = module.sources.flatMap(source => (searchResults.results[source] ?? []).map(result => ({ source, result })));
                    if (results.length === 0) return null;
                    return (
                      <div key={module.id} className="search-results-group">
                        <h3><WorkspaceIcon name={module.icon} /> {module.label}</h3>
                        {results.map(({ source, result }) => {
                          const path = resultPath(source, result);
                          const title = result.title || result.name || 'Untitled';
                          const content = <>
                            <span className="result-icon"><WorkspaceIcon name={getTypeIcon(result.type)} /></span>
                            <span className="result-content">
                              <strong>{title}</strong>
                              {(result.content || result.description) && (
                                <span className="result-snippet">
                                  {(result.content || result.description || '').substring(0, 100)}...
                                </span>
                              )}
                              <span className="result-meta">
                                {getTypeLabel(result.type)} • {format(new Date(result.created_at), 'MMM d, yyyy')}
                              </span>
                            </span>
                          </>;
                          return onDocumentSelect
                            ? <button key={result.id} type="button" className="search-result-item" onClick={() => onDocumentSelect(result.id)}>{content}</button>
                            : <Link key={`${source}:${result.id}`} data-search-result={`${source}:${result.id}`}
                              className="search-result-item" to={path} state={{ searchOrigin: originKey }} onClick={event => {
                              if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                              event.preventDefault();
                              void openResult(source, result.id);
                            }}>{content}</Link>;
                        })}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : searchQuery.trim().length >= 2 ? (
              <p className="no-results">No results found</p>
            ) : null}
          </div>
        )}
      </div>
    </dialog>
  );

  return createPortal(modalContent, document.body);
};

export default GlobalSearch;
