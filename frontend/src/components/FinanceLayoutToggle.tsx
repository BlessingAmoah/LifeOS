export default function FinanceLayoutToggle({ grid, onToggle }: { grid: boolean; onToggle: () => void }) {
  return <button type="button" className="btn-secondary finance-layout-toggle" aria-label="Grid view"
    aria-pressed={grid} title={grid ? 'Switch to list view' : 'Switch to grid view'} onClick={onToggle}>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {grid ? <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
        : <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />}
    </svg>
  </button>;
}
