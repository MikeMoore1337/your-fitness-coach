import { useEffect, useId, useState } from 'react';

type GuideTarget = { id: number; title: string };
type Entry = { owner: string; id: number; depth: number; tab: string };

// Same-URL entries keep the editor and search mounted. Recover only ids in
// this mounted catalog, never titles or private history from browser state.
export function useExerciseGuide(items?: GuideTarget[]) {
  const owner = useId();
  const [entry, setEntry] = useState<Entry | null>(null);
  const current = items?.find((item) => item.id === entry?.id);
  useEffect(() => {
    if (!items) return;
    function restore(event: PopStateEvent) {
      const next = event.state?.exerciseGuide;
      setEntry(next?.owner === owner && Number.isInteger(next.id) ? next : null);
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [items, owner]);
  function open(item: GuideTarget, nested = false) {
    const next = {
      owner,
      id: item.id,
      tab: 'technique',
      depth: nested ? (entry?.depth ?? 0) + 1 : 0,
    };
    const state = { ...window.history.state, exerciseGuide: next };
    if (entry && !nested) window.history.replaceState(state, '');
    else window.history.pushState(state, '');
    setEntry(next);
  }
  function selectTab(tab: string) {
    if (!entry) return;
    const next = { ...entry, tab };
    window.history.replaceState({ ...window.history.state, exerciseGuide: next }, '');
    setEntry(next);
  }
  function close() {
    if (!entry) return;
    if (!entry.depth) setEntry(null);
    if (window.history.state?.exerciseGuide?.owner === owner) window.history.back();
    else setEntry(null);
  }
  return { current, open, close, selectTab, tab: entry?.tab, nested: Boolean(entry?.depth) };
}
export type ExerciseGuideNavigation = ReturnType<typeof useExerciseGuide>;
