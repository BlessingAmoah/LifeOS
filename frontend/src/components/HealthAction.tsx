import type { ComponentProps } from 'react';

const paths = {
  view: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  save: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2ZM7 21v-8h10v8M7 3v5h8V3',
  edit: 'm14 6 4 4M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 5Z',
  progress: 'M3 19h18M5 15l5-5 4 4 6-7m-5 0h5v5',
  delete: 'M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5',
} as const;
type Icon = keyof typeof paths;

export function HealthActionIcon({ icon }: { icon: Icon }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
    strokeLinejoin="round" width="20" height="20" aria-hidden="true" focusable="false"><path d={paths[icon]} /></svg>;
}

export default function HealthAction({ icon, label, className = 'btn-secondary', type = 'button', ...props }:
  Omit<ComponentProps<'button'>, 'children' | 'aria-label' | 'title'> & { icon: Icon; label: string }) {
  return <button {...props} type={type} className={`${className} health-icon-action`} aria-label={label} title={label}>
    <HealthActionIcon icon={icon} />
  </button>;
}
