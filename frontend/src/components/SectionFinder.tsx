import { useId, useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import type { WorkspaceLink } from '../hooks/useWorkspacePreferences';
import './SectionFinder.css';

export type SearchableSection = WorkspaceLink & { group: string; keywords?: string };

export default function SectionFinder({ sections, close, autoFocus, onFilter }: {
  sections: SearchableSection[];
  close: () => void;
  autoFocus?: boolean;
  onFilter?: (filtering: boolean) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const terms = query.toLowerCase().trim().split(/\s+/u).filter(Boolean);
  const results = sections.filter(({ label, group, keywords }) =>
    terms.every(term => `${label} ${group} ${keywords ?? ''}`.toLowerCase().includes(term)));
  const select = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) close();
  };
  return <div className="workspace-section-finder">
    <label htmlFor={id}>Search sections and views</label>
    <input id={id} type="search" autoFocus={autoFocus} value={query} placeholder="e.g. Planner calendar"
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        close();
      }}
      onChange={event => { setQuery(event.target.value); onFilter?.(Boolean(event.target.value.trim())); }} />
    {(terms.length > 0 || !onFilter) && <>
      <p role="status">{results.length ? `${results.length} ${results.length === 1 ? 'result' : 'results'}` : 'No matching sections or views.'}</p>
      {!!results.length && <ul aria-label="Section results">
        {results.map(({ path, group, label }) => <li key={path}>
          <Link to={path} onClick={select}><strong>{label}</strong><small>{group}</small></Link>
        </li>)}
      </ul>}
    </>}
  </div>;
}
