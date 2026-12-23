import DetailPanel from './DetailPanel';

export default function ReadingPreview({ text, title, action }: { text: string; title: string; action: string }) {
  const characters = Array.from(text.trim());
  const truncated = characters.length > 180;
  return <>
    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {truncated ? `${characters.slice(0, 180).join('').trimEnd()}…` : text}
    </p>
    {truncated && <DetailPanel title={title} trigger={action}>{() =>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</p>
    }</DetailPanel>}
  </>;
}
