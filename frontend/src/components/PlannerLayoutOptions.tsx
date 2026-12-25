import type { PlannerLayout } from '../hooks/usePlannerLayout';

export default function PlannerLayoutOptions({ label, layout, changeLayout }: {
  label: string;
  layout: PlannerLayout;
  changeLayout: (layout: PlannerLayout) => void;
}) {
  return <div className="planner-add-actions planner-layout-options" role="group" aria-label={label}>
    {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
      aria-pressed={layout === mode} onClick={() => changeLayout(mode)}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
  </div>;
}
