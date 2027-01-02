import type { ReactNode, Ref } from 'react';
import DetailPanel from './DetailPanel';

export default function CardActions({ name, triggerId, triggerRef, triggerClassName, onOpen, children }: {
  name: string;
  triggerId?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  triggerClassName?: string;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  return <DetailPanel title={`Actions for ${name}`} triggerLabel={`Actions for ${name}`} triggerId={triggerId} triggerRef={triggerRef} onOpen={onOpen}
    trigger={<span aria-hidden="true">⋯</span>}
    triggerClassName={`btn-secondary card-actions-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`}>
    {close => <div className="card-actions-list">{children(close)}</div>}
  </DetailPanel>;
}
