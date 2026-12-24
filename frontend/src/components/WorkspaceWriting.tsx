import { Link } from 'react-router-dom';

const writingDestinations = [
  ['Journal note', '/dashboard/journal', 'Journal · title optional'],
  ['Prayer', '/dashboard/journal', 'Journal reflection · title optional'],
  ['Scripture', '/dashboard/journal', 'Journal reflection · title optional'],
  ['Personal reflection', '/dashboard/personal?section=reflections', 'Personal Growth · choose a reflection field'],
  ['Book notes', '/dashboard/personal?section=books', 'Personal Growth · Book Archive'],
  ['Grace Log', '/dashboard/evidence-of-grace#new-entry', 'Grace Log · pillar, title, and reflection'],
  ['Career reflection', '/dashboard/journal', 'Journal reflection · title optional'],
] as const;

export default function WorkspaceWriting({ startJournal }: { startJournal: (title: string, reflection: boolean) => void }) {
  return <details id="choose-writing" className="workspace-writing" open>
    <summary>Choose a writing destination</summary>
    <p>Journal entries keep their own dates. Reflections and testimonies stay in their original modules. Nothing is linked or overwritten automatically.</p>
    <ul>{writingDestinations.map(([label, to, details]) => <li key={label}>
      {to === '/dashboard/journal'
        ? <button type="button" className="btn-secondary" onClick={() => startJournal(label, label !== 'Journal note')}>{label}</button>
        : <Link className="btn-secondary" to={to}>{label}</Link>}
      <small>{details}</small>
    </li>)}</ul>
  </details>;
}
