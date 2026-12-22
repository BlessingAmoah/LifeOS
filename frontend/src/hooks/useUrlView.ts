import { useSearchParams } from 'react-router-dom';

export function useUrlView<View extends string>(views: readonly { id: View }[], defaultView: View, key = 'view') {
  const [params, setParams] = useSearchParams();
  const view = views.find(item => item.id === params.get(key))?.id ?? defaultView;
  const selectView = (nextView: View) => {
    if (nextView === view) return;
    const next = new URLSearchParams(params);
    next.set(key, nextView);
    setParams(next);
  };
  return [view, selectView] as const;
}
