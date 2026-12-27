const paths: Record<string, string> = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6',
  check: 'M4 4h16v16H4zM8 12l3 3 5-6',
  calendar: 'M4 6h16v14H4zM4 10h16M8 4v4M16 4v4',
  journal: 'M6 3h13v18H6zM3 7h5M3 12h5M3 17h5M10 8h5M10 12h5',
  health: 'M3 12h5l2-5 4 10 2-5h5',
  finance: 'M4 6h16v12H4zM4 10h16M8 14h4',
  employment: 'M3 8h18v12H3zM8 8V4h8v4M3 13h18M10 13v2h4v-2',
  folder: 'M3 6h7l2 2h9v11H3z',
  immigration: 'M20 12a8 8 0 1 0-16 0 8 8 0 0 0 16 0ZM4 12h16M12 4c5 5 5 11 0 16-5-5-5-11 0-16Z',
  identity: 'M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM4 21a8 8 0 0 1 16 0',
  faith: 'M12 3v18M6 9h12',
  growth: 'M12 21v-9M12 15C6 15 3 12 3 7c5 0 9 3 9 8ZM12 12c0-6 4-9 9-9 0 5-3 9-9 9Z',
  grace: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z',
  audit: 'M8 5H5v16h14V5h-3M8 3h8v4H8zM8 12h8M8 16h8',
  settings: 'M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M10 16v4',
  goal: 'M21 12a9 9 0 1 0-9 9M17 12a5 5 0 1 0-5 5M12 12l8-8M16 20l2 2 4-5',
  menu: 'M4 6h16M4 12h16M4 18h16',
  search: 'M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0ZM15 15l6 6',
};

export default function WorkspaceIcon({ name }: { name: string }) {
  return <svg className="nav-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24"
    width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name] ?? paths.folder} />
  </svg>;
}
