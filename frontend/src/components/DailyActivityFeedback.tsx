import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useDailyActivityController, type useDailyActivity } from '../hooks/useDailyActivity';
import ErrorMessage from './ErrorMessage';

// The Undo notice closes on its own unless the pointer or keyboard focus is on it.
const undoNoticeMs = 5000;

type DailyActions = ReturnType<typeof useDailyActivityController>;
const DailyActionContext = createContext<DailyActions | null>(null);
export function DailyActivityProvider({ children }: { children: ReactNode }) {
  const actions = useDailyActivityController();
  return <DailyActionContext.Provider value={actions}>{children}</DailyActionContext.Provider>;
}
export function useDailyActivityActions() {
  const actions = useContext(DailyActionContext);
  if (!actions) throw new Error('Daily activity controls require DailyActivityProvider.');
  return actions;
}

export function DailyProgress({ daily, compact, showPercentage, selectedDay }: {
  daily: ReturnType<typeof useDailyActivity>; compact?: boolean; showPercentage?: boolean; selectedDay?: boolean;
}) {
  const count = daily.todayTasks.length + daily.habitsDue;
  const done = daily.tasksDone + daily.habitsDone;
  return daily.ready && count > 0 ? <>
    <p><strong>{done} of {count} done</strong>{!compact && <>
      {' · '}Tasks {daily.tasksDone}/{daily.todayTasks.length} · Habits {daily.habitsDone}/{daily.habitsDue}
      {daily.checkIns.some(item => item.skipped) && ` · ${daily.checkIns.filter(item => item.skipped).length} skipped`}
    </>}{showPercentage && <span>{Math.round(done * 100 / count)}%</span>}</p>
    {done === count && !daily.tasks.isFetching && !daily.todos.isFetching && !daily.habits.isFetching && <p role="status">
      {selectedDay ? 'All done for this date.' : 'All done for today.'}</p>}
    <progress aria-label={selectedDay ? 'Selected date progress' : 'Today’s progress'} value={done} max={count} />
  </> : <p>{daily.ready ? daily.checkIns.some(item => item.skipped) ? `${daily.checkIns.filter(item => item.skipped).length} skipped. Nothing else scheduled.`
    : 'Nothing scheduled.' : daily.tasks.isError || daily.todos.isError || daily.habits.isError
    ? selectedDay ? 'This date’s progress is incomplete.' : 'Today’s progress is incomplete.'
    : selectedDay ? 'Loading this date’s plan…' : 'Checking today’s plan…'}</p>;
}

export function DailyUndo({ actions }: { actions: DailyActions }) {
  const { notice, dismiss } = actions;
  const [heldNotice, setHeldNotice] = useState<typeof notice>();
  const held = !!notice && heldNotice === notice;
  useEffect(() => {
    if (!notice || held) return;
    const timer = window.setTimeout(dismiss, undoNoticeMs);
    return () => window.clearTimeout(timer);
  }, [notice, held, dismiss]);
  const hold = () => setHeldNotice(notice);
  const release = () => setHeldNotice(undefined);
  return <>
    {actions.error && <ErrorMessage message={actions.error} />}
    {actions.notice && <div className="daily-undo" onPointerEnter={hold} onPointerLeave={release}
      onFocus={hold} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) release(); }}>
      <p role="status">Saved: {actions.notice.title}</p>
      <button type="button" className="btn-secondary" disabled={actions.busy}
        onClick={() => actions.notice && actions.undo(actions.notice.key)}>Undo</button>
      <button type="button" className="btn-secondary" disabled={actions.busy} onClick={actions.dismiss}>Dismiss</button>
    </div>}
  </>;
}
