import DetailPanel from './DetailPanel';

export default function ReadingPreview({ text, title, action, notes }: { text: string; title: string; action: string; notes?: string }) {
  const characters = Array.from(text.trim());
  const truncated = characters.length > 180;
  return <>
    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {truncated ? `${characters.slice(0, 180).join('').trimEnd()}…` : text}
    </p>
    {(truncated || notes) && <DetailPanel title={title} trigger={action}>{() => <>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</p>
      {notes && <>
        <h4>Notes</h4>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{notes}</p>
      </>}
    </>
    }</DetailPanel>}
  </>;
}
