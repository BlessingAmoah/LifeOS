export function legalHeading<Id extends string>(headings: Record<Id, string>, id: Id) {
  return <h2 id={id} tabIndex={-1}>{headings[id]}</h2>;
}

export default function LegalContents({ headings }: { headings: Record<string, string> }) {
  return <nav className="legal-contents" aria-label="On this page">
    <p>On this page</p>
    <ul>
      {Object.entries(headings).map(([id, title]) => <li key={id}><a href={`#${id}`}>{title}</a></li>)}
    </ul>
  </nav>;
}
