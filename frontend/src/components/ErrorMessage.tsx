import './ErrorMessage.css';

interface ErrorMessageProps {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  onDismiss?: () => void;
}

const ErrorMessage = ({ message, onRetry, onDismiss, retrying, retryLabel }: ErrorMessageProps) => {
  return (
    <div className="error-message">
      <div className="error-content">
        <span className="error-icon" aria-hidden="true">⚠️</span>
        <div className="error-text" role="alert">
          <strong>Error</strong>
          <p>{message}</p>
        </div>
      </div>
      <div className="error-actions">
        {onRetry && (
          <button type="button" onClick={onRetry} disabled={retrying} aria-label={retryLabel} className="btn-retry">
            {retrying ? 'Retrying…' : 'Retry'}
          </button>
        )}
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="btn-dismiss">
            Dismiss
          </button>
        )}
      </div>
    </div>
  );
};

export default ErrorMessage;
