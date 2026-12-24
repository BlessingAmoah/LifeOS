import { usePublicFragment } from '../hooks/usePublicFragment';

export function legalHeading<Id extends string>(headings: Record<Id, string>, id: Id) {
  return <>
    <h2 id={id} tabIndex={-1}>{headings[id]}</h2>
    <a className="legal-return" href={`#contents-${id}`}>Back to contents <span className="sr-only">from {headings[id]}</span></a>
  </>;
}

export default function LegalContents({ headings }: { headings: Record<string, string> }) {
  usePublicFragment();
  return <nav className="legal-contents" aria-label="On this page">
    <p>On this page</p>
    <ul>
      {Object.entries(headings).map(([id, title]) => <li key={id}><a id={`contents-${id}`} href={`#${id}`}>{title}</a></li>)}
    </ul>
  </nav>;
}
