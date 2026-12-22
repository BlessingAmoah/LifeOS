import { useRef } from 'react';
import './GroupedViews.css';

type ViewGroup<View extends string> = {
  label: string;
  items: readonly [{ id: View; label: string }, ...{ id: View; label: string }[]];
};

export default function GroupedViews<View extends string>({ label, groups, active, onChange, disabled, showAll = false }: {
  label: string;
  groups: readonly [ViewGroup<View>, ...ViewGroup<View>[]];
  active: View;
  onChange: (view: View) => void;
  disabled?: boolean;
  showAll?: boolean;
}) {
  const selected = groups.find(group => group.items.some(item => item.id === active)) ?? groups[0];
  const lastView = useRef(new Map<string, View>());
  const renderItems = (group: ViewGroup<View>) => group.items.map(item => (
    <button key={item.id} type="button" aria-pressed={item.id === active}
      disabled={disabled} onClick={() => { if (item.id !== active) onChange(item.id); }}>
      {item.label}
    </button>
  ));
  if (showAll) {
    return (
      <nav className="grouped-views grouped-views-all" aria-label={label}>
        {groups.map(group => (
          <div className="grouped-views-category" key={group.label} role="group" aria-label={group.label}>
            <span className="grouped-views-category-label" aria-hidden="true">{group.label}</span>
            <div className="grouped-views-secondary">{renderItems(group)}</div>
          </div>
        ))}
      </nav>
    );
  }

  return (
    <nav className="grouped-views" aria-label={label}>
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
        {renderItems(selected)}
      </div>
    </nav>
  );
}
