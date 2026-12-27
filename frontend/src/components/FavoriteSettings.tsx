import { useId, useRef, useState } from 'react';
import type { WorkspaceLink } from '../hooks/useWorkspacePreferences';
import './FavoriteSettings.css';

export default function FavoriteSettings({ available, favorites, pin, unpin, move, restoreFocus }: {
  available: WorkspaceLink[];
  favorites: WorkspaceLink[];
  pin: (path: string) => void;
  unpin: (path: string) => void;
  move: (index: number, offset: number, button: HTMLButtonElement) => void;
  restoreFocus?: () => void;
}) {
  const id = useId();
  const choiceControl = useRef<HTMLSelectElement>(null);
  const [choice, setChoice] = useState('');
  const finish = () => restoreFocus ? restoreFocus() : choiceControl.current?.focus();
  const valid = available.some(item => item.path === choice);
  return <>
    <form onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      pin(choice);
      setChoice('');
      finish();
    }}>
      <label htmlFor={id}>Section to pin</label>
      <select ref={choiceControl} id={id} value={valid ? choice : ''} onChange={event => setChoice(event.target.value)}
        disabled={available.length === 0}>
        <option value="">{available.length === 0 ? 'All sections pinned' : 'Choose a section'}</option>
        {available.map(item => <option key={item.path} value={item.path}>{item.label}</option>)}
      </select>
      <button type="submit" className="btn-secondary" disabled={!valid}>Pin favorite</button>
    </form>
    {favorites.length > 0 && <ol aria-label="Favorite order">
      {favorites.map(({ path, label }, index) => <li key={path}>
        {label}
        <div className="sidebar-favorite-buttons">
          <button type="button" className="btn-secondary" aria-label={`Move ${label} up`}
            aria-disabled={index === 0} onClick={event => move(index, -1, event.currentTarget)}>&#8593;</button>
          <button type="button" className="btn-secondary" aria-label={`Move ${label} down`}
            aria-disabled={index === favorites.length - 1} onClick={event => move(index, 1, event.currentTarget)}>&#8595;</button>
          <button type="button" className="btn-secondary" aria-label={`Unpin ${label}`} onClick={() => {
            unpin(path);
            finish();
          }}>&#215;</button>
        </div>
      </li>)}
    </ol>}
  </>;
}
