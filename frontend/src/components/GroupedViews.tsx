import { useRef } from 'react';
import './GroupedViews.css';

type ViewGroup<View extends string> = {
  label: string;
  items: readonly [{ id: View; label: string }, ...{ id: View; label: string }[]];
};

export default function GroupedViews<View extends string>({ label, groups, active, onChange, disabled, showAll = false, compact, primary }: {
  label: string;
  groups: readonly [ViewGroup<View>, ...ViewGroup<View>[]];
  active: View;
  onChange: (view: View) => void;
  disabled?: boolean;
  showAll?: boolean;
  compact?: { label: string; shortcuts?: readonly View[]; always?: boolean; hideActiveLabel?: boolean };
  primary?: readonly View[];
}) {
  const selected = groups.find(group => group.items.some(item => item.id === active)) ?? groups[0];
  const lastView = useRef(new Map<string, View>());
  const disclosure = useRef<HTMLDetailsElement>(null);
  const toggle = useRef<HTMLElement>(null);
  const renderItem = (item: { id: View; label: string }, inDisclosure = false) => (
    <button key={item.id} type="button" aria-pressed={item.id === active} disabled={disabled}
      onClick={() => {
        if (inDisclosure && disclosure.current) {
          disclosure.current.open = false;
          toggle.current?.focus();
        }
        if (item.id !== active) onChange(item.id);
      }}>
      {item.label}
    </button>
  );
  const renderGroups = (inDisclosure = false) => groups.filter(group => group.items.some(item => !primary?.includes(item.id))).map(group => (
    <div className="grouped-views-category" key={group.label} role="group" aria-label={group.label}>
      <span className="grouped-views-category-label" aria-hidden="true">{group.label}</span>
      <div className="grouped-views-secondary">{group.items.filter(item => !primary?.includes(item.id)).map(item => renderItem(item, inDisclosure))}</div>
    </div>
  ));
  const items = groups.flatMap(group => [...group.items]);
  const activeItem = items.find(item => item.id === active);
  if (primary) return <nav className="grouped-views grouped-views-priority" aria-label={label}>
    <div className="grouped-views-shortcuts">
      {primary.map(id => {
        const item = items.find(view => view.id === id);
        return item && renderItem(item);
      })}
      <details ref={disclosure} onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.currentTarget.open = false;
          toggle.current?.focus();
        }
      }}>
        <summary ref={toggle}>More{!primary.includes(active) && activeItem ? `: ${activeItem.label}` : ''}</summary>
        <div className="grouped-views-all">{renderGroups(true)}</div>
      </details>
    </div>
  </nav>;
  return <nav className="grouped-views" aria-label={label}>
    {compact && <div className={`grouped-views-compact${compact.always ? ' is-always' : ''}`}>
      <div className="grouped-views-shortcuts">
        {!compact.hideActiveLabel && <strong>{items.find(item => item.id === active)?.label}</strong>}
        {compact.shortcuts?.filter(id => id !== active).map(id => {
          const item = items.find(option => option.id === id);
          return item && renderItem(item);
        })}
      </div>
      <details ref={disclosure} onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.currentTarget.open = false;
          toggle.current?.focus();
        }
      }}>
        <summary ref={toggle}>{compact.label}</summary>
        <div className="grouped-views-all">{renderGroups(true)}</div>
      </details>
    </div>}
    {!compact?.always && (showAll
      ? <div className={`grouped-views-all${compact ? ' grouped-views-wide' : ''}`}>{renderGroups()}</div>
      : <div className={compact ? 'grouped-views-wide' : undefined}>
      <div className="grouped-views-primary" role="group" aria-label="View groups">
        {groups.map(group => <button key={group.label} type="button" aria-pressed={group === selected}
          disabled={disabled} onClick={() => {
            if (group === selected) return;
            lastView.current.set(selected.label, active);
            onChange(lastView.current.get(group.label) ?? group.items[0].id);
          }}>
          {group.label}
        </button>)}
      </div>
      <div className="grouped-views-secondary" role="group" aria-label={`${selected.label} views`}>
        {selected.items.map(item => renderItem(item))}
      </div>
    </div>)}
  </nav>;
}
