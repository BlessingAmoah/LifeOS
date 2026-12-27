import { Link, useLocation } from 'react-router-dom';
import { plannerPaths } from '../utils/planner';

export type PlanReturn = { search: string; trigger: string; scroll: number };

export default function PlannerReturnLink() {
  const { state } = useLocation();
  const plan: PlanReturn | undefined = state?.returnToPlan;
  if (!plan) return null;
  return <div><Link className="btn-secondary" replace to={{ pathname: plannerPaths.today, search: plan.search }}
    state={{ restorePlan: plan }}>Back to plan</Link></div>;
}
