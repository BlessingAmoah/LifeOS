import type { ButtonHTMLAttributes, Ref } from 'react';

/** Panel header close: a × icon that screen readers announce as "Close" unless a more specific label is given. */
export default function CloseButton({ label = 'Close', buttonRef, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  label?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return <button ref={buttonRef} type="button" {...props} className={`btn-secondary panel-close${className ? ` ${className}` : ''}`}
    aria-label={label} title={label}>×</button>;
}
