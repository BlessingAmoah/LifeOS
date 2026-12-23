import type { Ref } from 'react';
import './EmptyState.css';

interface EmptyStateProps {
  icon?: string;
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  actionRef?: Ref<HTMLButtonElement>;
  compact?: boolean;
}

const EmptyState = ({ 
  icon = '📭', 
  title, 
  message, 
  actionLabel, 
  onAction,
  actionRef,
  compact = false,
}: EmptyStateProps) => {
  return (
    <div className={compact ? 'empty-state empty-state-compact' : 'empty-state'}>
      {!compact && <div className="empty-icon">{icon}</div>}
      <h3 className="empty-title">{title}</h3>
      <p className="empty-message">{message}</p>
      {actionLabel && onAction && (
        <button type="button" ref={actionRef} onClick={onAction} className="btn-empty-action">
          {actionLabel}
        </button>
      )}
    </div>
  );
};

export default EmptyState;
