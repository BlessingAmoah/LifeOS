import './GroupedViews.css';

type ViewGroup<View extends string> = {
  label: string;
  items: readonly [{ id: View; label: string }, ...{ id: View; label: string }[]];
};

export default function GroupedViews<View extends string>({ label, groups, active, onChange, disabled }: {
  label: string;
  groups: readonly [ViewGroup<View>, ...ViewGroup<View>[]];
  active: View;
  onChange: (view: View) => void;
  disabled?: boolean;
}) {
  const selected = groups.find(group => group.items.some(item => item.id === active)) ?? groups[0];
  return (
    <nav className="grouped-views" aria-label={label}>
      <div className="grouped-views-primary" role="group" aria-label="View groups">
        {groups.map(group => <button key={group.label} type="button" aria-pressed={group === selected}
          disabled={disabled} onClick={() => { if (group !== selected) onChange(group.items[0].id); }}>
          {group.label}
        </button>)}
      </div>
      <div className="grouped-views-secondary" role="group" aria-label={`${selected.label} views`}>
        {selected.items.map(item => <button key={item.id} type="button" aria-pressed={item.id === active}
          disabled={disabled} onClick={() => { if (item.id !== active) onChange(item.id); }}>
          {item.label}
        </button>)}
      </div>
    </nav>
  );
}
