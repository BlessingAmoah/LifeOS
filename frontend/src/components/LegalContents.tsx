import { Link } from 'react-router-dom';
import { usePublicFragment } from '../hooks/usePublicFragment';

export function legalHeading<Id extends string>(headings: Record<Id, string>, id: Id) {
  return <>
    <h2 id={id} tabIndex={-1}>{headings[id]}</h2>
    <Link className="legal-return" to={`#contents-${id}`}>Back to contents <span className="sr-only">from {headings[id]}</span></Link>
  </>;
}

export default function LegalContents({ headings }: { headings: Record<string, string> }) {
  usePublicFragment();
  return <nav className="legal-contents" aria-label="On this page">
    <p>On this page</p>
    <ul>
      {Object.entries(headings).map(([id, title]) => <li key={id}><Link id={`contents-${id}`} to={`#${id}`}>{title}</Link></li>)}
    </ul>
  </nav>;
}
