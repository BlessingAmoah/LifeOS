import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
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
}

interface SearchResults {
  tasks: SearchResult[];
  habits: SearchResult[];
  documents: SearchResult[];
  financial: SearchResult[];
  career: SearchResult[];
}

const modules = [
  { id: 'tasks', label: 'Tasks', icon: '✅' },
  { id: 'habits', label: 'Habits', icon: '✅' },
  { id: 'documents', label: 'Documents', icon: '📁' },
  { id: 'financial', label: 'Financial', icon: '💰' },
  { id: 'career', label: 'Career', icon: '💼' },
];

const GlobalSearch = ({ onClose, onDocumentSelect }: { onClose: () => void; onDocumentSelect?: (id: string) => void }) => {
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedModules, setSelectedModules] = useState<string[]>([]);

  const { data: searchResults, isLoading, isError, refetch } = useQuery<{ query: string; total_results: number; results: SearchResults }>({
    queryKey: ['global-search', searchQuery, onDocumentSelect ? ['documents'] : selectedModules],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      params.append('q', searchQuery);
      params.append('modules', onDocumentSelect ? 'documents' : (selectedModules.length ? selectedModules : modules.map(module => module.id)).join(','));
      return api.get(`/search?${params.toString()}`, { signal }).then(res => res.data);
    },
    enabled: searchQuery.trim().length >= 2,
  });

  const toggleModule = (moduleId: string) => {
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
      career_goal: 'Career Goal',
      skill: 'Skill',
      practice: 'Practice',
      book: 'Book',
    };
    return labels[type] || type;
  };

  const getTypeIcon = (type: string) => {
    const icons: { [key: string]: string } = {
      journal: '📝',
      task: '✅',
      habit: '✅',
      review: '🔍',
      document: '📁',
      project: '🚀',
      transaction: '💰',
      career_goal: '🎯',
      skill: '🛠️',
      practice: '🧠',
      book: '📚',
    };
    return icons[type] || '📄';
  };

  const handleResultClick = (module: string, result: SearchResult) => {
    if (module === 'documents' && onDocumentSelect) {
      onDocumentSelect(result.id);
      return;
    }
    const routeMap: { [key: string]: string } = {
      tasks: '/dashboard/planner/tasks',
      habits: '/dashboard/planner/habits',
      documents: '/dashboard/documents',
      financial: '/dashboard/finance',
      career: '/dashboard/employment',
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
      if (module === 'habits' || module === 'career') {
        params.set('record', result.id);
        params.set('view', module === 'habits' ? 'list' : result.type === 'career_goal' ? 'goals' : 'skills');
      }
      onClose();
      navigate({ pathname: route, search: params.toString() });
    }
  };

  const modalContent = (
    <dialog ref={dialog} className="global-search-modal" aria-labelledby="global-search-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="global-search-content">
        <div className="global-search-header">
          <h2 id="global-search-title">{onDocumentSelect ? 'Search all folders' : 'Global Search'}</h2>
          <button type="button" onClick={onClose} className="close-button" aria-label="Close search">×</button>
        </div>

        <div className="global-search-input-container">
          <input
            type="text"
            className="global-search-input"
            aria-label={onDocumentSelect ? 'Search all documents' : 'Search LifeOS'}
            placeholder={onDocumentSelect ? 'Document name or text' : 'Search tasks, documents, and more...'}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            autoFocus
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
                {module.icon} {module.label}
              </button>
            ))}
          </div>
        </div>}

        {searchQuery.trim().length >= 2 && (
          <div className="global-search-results">
            {isLoading ? (
              <LoadingSpinner message="Searching..." size="small" />
            ) : isError ? <ErrorMessage message="Search failed. Please try again." onRetry={() => void refetch()} />
            : searchResults && searchResults.total_results > 0 ? (
              <>
                <p className="results-count" role="status">
                  Found {searchResults.total_results} result{searchResults.total_results !== 1 ? 's' : ''}
                </p>
                <div className="search-results-list">
                  {Object.entries(searchResults.results).map(([module, results]) => {
                    if (results.length === 0) return null;
                    return (
                      <div key={module} className="search-results-group">
                        <h3>{modules.find(m => m.id === module)?.icon} {modules.find(m => m.id === module)?.label}</h3>
                        {results.map((result: SearchResult) => (
                          <button
                            type="button"
                            key={result.id} 
                            className="search-result-item"
                            onClick={() => handleResultClick(module, result)}
                          >
                            <span className="result-icon">{getTypeIcon(result.type)}</span>
                            <span className="result-content">
                              <strong>{result.title || result.name || 'Untitled'}</strong>
                              {(result.content || result.description) && (
                                <span className="result-snippet">
                                  {(result.content || result.description || '').substring(0, 100)}...
                                </span>
                              )}
                              <span className="result-meta">
                                {getTypeLabel(result.type)} • {new Date(result.created_at).toLocaleDateString()}
                              </span>
                            </span>
                          </button>
                        ))}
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
