import { lazy, Suspense, useState } from 'react';
import { usePendingMerges } from './PlannerMergeState';

const HomeMergePanel = lazy(() => import('./HomeMergePanel'));

export default function HomeMergeNotice() {
  const pending = usePendingMerges(1);
  const [shown, setShown] = useState(false);
  // Keep the panel mounted once loaded so undo results stay visible after the list empties.
  if (!shown && pending.data?.rows?.length) setShown(true);
  return shown ? <Suspense fallback={null}><HomeMergePanel /></Suspense> : null;
}
