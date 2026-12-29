const rows = { left: [[2, 14], [2, 10], [2, 14], [2, 8]], center: [[2, 14], [5, 8], [2, 14], [6, 6]],
  right: [[2, 14], [6, 10], [2, 14], [8, 8]] } as const;

export default function WritingAlignIcon({ side }: { side: keyof typeof rows }) {
  return <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 18 18" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    {rows[side].map(([x, length], index) => <line key={index} x1={x} x2={x + length} y1={3.5 + index * 3.7} y2={3.5 + index * 3.7} />)}
  </svg>;
}
