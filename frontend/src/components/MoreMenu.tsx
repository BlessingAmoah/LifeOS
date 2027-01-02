import { useEffect, useRef, useState, type ReactNode } from 'react';
import './MoreMenu.css';

export function MoreMenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div className="more-menu-group" role="group" aria-label={label}>
    <strong aria-hidden="true">{label}</strong>
    {children}
  </div>;
}

export default function MoreMenu({ active, current, children }: {
  active?: boolean;
  current?: string;
  children: (close: () => void) => ReactNode;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const close = () => {
    if (disclosure.current) disclosure.current.open = false;
    summary.current?.focus();
  };
  return <details ref={disclosure} className="more-menu" onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault();
      close();
    }
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }}>
    <summary ref={summary} data-current={active || current ? '' : undefined}>More{current && `: ${current}`}</summary>
    <div className="more-menu-panel">{children(close)}</div>
  </details>;
}

type ViewGroup<View extends string> = {
  label: string;
  items: readonly [{ id: View; label: string }, ...{ id: View; label: string }[]];
};

const phoneQuery = '(max-width: 480px)';

export function GroupedViews<View extends string>({ label, groups, active, onChange, disabled, primary: widePrimary, phonePrimary }: {
  label: string;
  groups: readonly [ViewGroup<View>, ...ViewGroup<View>[]];
  active: View;
  onChange: (view: View) => void;
  disabled?: boolean;
  primary: readonly View[];
  /** Fewer tabs on phones so the bar stays on one row; the rest move into More. */
  phonePrimary?: readonly View[];
}) {
  const [phone, setPhone] = useState(() => !!phonePrimary && typeof matchMedia === 'function' && matchMedia(phoneQuery).matches);
  useEffect(() => {
    if (!phonePrimary) return;
    const media = matchMedia(phoneQuery);
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [phonePrimary]);
  const primary = phone && phonePrimary ? phonePrimary : widePrimary;
  const items = groups.flatMap(group => [...group.items]);
  const renderItem = (item: { id: View; label: string }, close?: () => void) => (
    <button key={item.id} type="button" aria-pressed={item.id === active} disabled={disabled}
      onClick={() => {
        close?.();
        if (item.id !== active) onChange(item.id);
      }}>
      {item.label}
    </button>
  );
  return <nav className="grouped-views" aria-label={label}>
    <div className="grouped-views-tabs">
      {primary.map(id => {
        const item = items.find(view => view.id === id);
        return item && renderItem(item);
      })}
      <MoreMenu current={primary.includes(active) ? undefined : items.find(item => item.id === active)?.label}>
        {close => groups.map(group => {
          const overflow = group.items.filter(item => !primary.includes(item.id));
          return overflow.length > 0 && <MoreMenuGroup key={group.label} label={group.label}>
            {overflow.map(item => renderItem(item, close))}
          </MoreMenuGroup>;
        })}
      </MoreMenu>
    </div>
  </nav>;
}
