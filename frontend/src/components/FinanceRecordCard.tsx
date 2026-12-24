import { useCallback, type ReactNode } from 'react';
import DetailPanel from './DetailPanel';
import CardActions from './CardActions';
import './FinanceRecordCard.css';

export default function FinanceRecordCard({ title, summary, panel = false, selected, actions, children }: {
  title: string;
  summary: ReactNode;
  panel?: boolean;
  selected?: boolean;
  actions?: (close: () => void) => ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const focus = useCallback((element: HTMLDivElement | null) =>
    element?.querySelector<HTMLButtonElement>('.finance-record-trigger')?.focus(), []);
  return <div className={`finance-record${actions ? ' finance-record-with-actions' : ''}`}
    data-highlighted={selected || undefined} ref={selected ? focus : undefined}>
    <DetailPanel title={title} centered={!panel} triggerClassName="finance-record-trigger" trigger={<><strong>{title}</strong>{summary}</>}>
      {children}
    </DetailPanel>
    {actions && <CardActions name={title}>{actions}</CardActions>}
  </div>;
}
