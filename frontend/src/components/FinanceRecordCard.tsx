import type { ReactNode } from 'react';
import DetailPanel from './DetailPanel';
import CardActions from './CardActions';
import './FinanceRecordCard.css';

export default function FinanceRecordCard({ title, summary, panel = false, actions, children }: {
  title: string;
  summary: ReactNode;
  panel?: boolean;
  actions?: (close: () => void) => ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  return <div className={`finance-record${actions ? ' finance-record-with-actions' : ''}`}>
    <DetailPanel title={title} centered={!panel} triggerClassName="finance-record-trigger" trigger={<><strong>{title}</strong>{summary}</>}>
      {children}
    </DetailPanel>
    {actions && <CardActions name={title}>{actions}</CardActions>}
  </div>;
}
