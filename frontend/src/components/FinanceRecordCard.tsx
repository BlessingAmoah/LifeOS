import type { ReactNode } from 'react';
import DetailPanel from './DetailPanel';
import './FinanceRecordCard.css';

export default function FinanceRecordCard({ title, summary, panel = false, children }: {
  title: string;
  summary: ReactNode;
  panel?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  return <div className="finance-record">
    <DetailPanel title={title} centered={!panel} triggerClassName="finance-record-trigger" trigger={<><strong>{title}</strong>{summary}</>}>
      {children}
    </DetailPanel>
  </div>;
}
