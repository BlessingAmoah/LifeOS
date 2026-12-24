import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

export function usePublicFragment() {
  const { hash } = useLocation();
  useEffect(() => {
    const focusFragment = () => {
      const id = window.location.hash.slice(1);
      if (!id) return;
      const target = document.getElementById(id);
      if (!target) return;
      const disclosure = target.closest('details');
      if (disclosure) disclosure.open = true;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    };
    focusFragment();
    window.addEventListener('hashchange', focusFragment);
    return () => window.removeEventListener('hashchange', focusFragment);
  }, [hash]);
}
