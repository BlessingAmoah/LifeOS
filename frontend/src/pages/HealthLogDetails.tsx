import type { HealthLog } from './Health';

export const healthMoods = [
  ['😊', 'Happy'], ['😌', 'Calm'], ['😔', 'Sad'], ['😰', 'Anxious'],
  ['😴', 'Tired'], ['😤', 'Frustrated'], ['😃', 'Excited'], ['😑', 'Neutral'],
] as const;

export const healthDate = (log: HealthLog) => log.logged_on.slice(0, 10);
export const healthMood = (mood: HealthLog['mood']) => healthMoods.find(([value]) => value === mood)?.[1] ?? mood;
const measurementNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const formatWaterLiters = (value: string | number) => `${measurementNumber.format(Number(value))} L`;
export const healthMetrics = (log: HealthLog) => [
  { label: 'Sleep', value: log.sleep_hours == null ? null : `${measurementNumber.format(Number(log.sleep_hours))} h` },
  { label: 'Energy', value: log.energy_level == null ? null : `${log.energy_level}/10` },
  { label: 'Mood', value: healthMood(log.mood) || null },
  { label: 'Water', value: log.water_liters == null ? null : formatWaterLiters(log.water_liters) },
  { label: 'Steps', value: log.steps == null ? null : measurementNumber.format(Number(log.steps)) },
  { label: 'Move', value: log.active_energy_kcal == null ? null : `${measurementNumber.format(Number(log.active_energy_kcal))} kcal` },
  { label: 'Exercise', value: log.exercise_minutes == null ? null : `${log.exercise_minutes} min` },
  { label: 'Stand', value: log.stand_hours == null ? null : `${log.stand_hours} h` },
  { label: 'Healthy meals', value: log.healthy_meals_rating == null ? null : `${log.healthy_meals_rating}/5` },
  { label: 'Movement', value: [
    log.walked && (log.walking_minutes == null ? 'Walk' : `Walk (${log.walking_minutes} min)`),
    log.gym && (log.gym_minutes == null ? 'Gym' : `Gym (${log.gym_minutes} min)`),
    log.mobility && 'Stretch or mobility',
  ].filter(Boolean).join(', ') || null },
];

export function HealthMetrics({ log }: { log: HealthLog }) {
  return <dl className="health-today-metrics">
    <div className="health-mood-summary"><dt>Mood</dt><dd>{healthMood(log.mood) || 'Not recorded'}</dd></div>
    {healthMetrics(log).filter(({ label }) => label !== 'Mood').map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value ?? 'Not recorded'}</dd>
    </div>)}
  </dl>;
}

export const quickCheckInLabels = ['Mood', 'Sleep', 'Energy', 'Water'];

export function RecordedHealthMetrics({ items }: { items: ReturnType<typeof healthMetrics> }) {
  return items.length > 0 ? <dl className="health-today-metrics health-check-in-metrics">
    {items.map(({ label, value }) => <div key={label} className={label === 'Mood' ? 'health-mood-summary' : undefined}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}
  </dl> : null;
}

export function HealthLogDetails({ log, additionalOnly = false, expand = false }: {
  log: HealthLog; additionalOnly?: boolean; expand?: boolean;
}) {
  const vitals = [
    { label: 'Weight', value: log.weight == null ? null : `${log.weight} (unit not stored)` },
    { label: 'Blood pressure', value: log.blood_pressure_systolic == null && log.blood_pressure_diastolic == null
      ? null : `${log.blood_pressure_systolic ?? 'Not recorded'} / ${log.blood_pressure_diastolic ?? 'Not recorded'} mmHg` },
    { label: 'Heart rate', value: log.heart_rate == null ? null : `${log.heart_rate} bpm` },
  ].filter(({ value }) => value !== null);
  const additionalMetrics = additionalOnly ? healthMetrics(log)
    .filter(({ label, value }) => value !== null && !quickCheckInLabels.includes(label)) : [];
  const hasWellbeing = log.mental_health_score != null || log.stress_level != null || !!log.mental_health_notes;
  if (additionalOnly && !additionalMetrics.length && !log.exercise && !log.notes && !log.nutrition_notes && !vitals.length && !hasWellbeing) return null;
  const details = <div className="health-history-details">
    {additionalOnly ? <RecordedHealthMetrics items={additionalMetrics} /> : <HealthMetrics log={log} />}
    {log.exercise && <p><strong>Exercise notes:</strong> {log.exercise}</p>}
    {log.notes && <p><strong>Notes:</strong> {log.notes}</p>}
    {log.nutrition_notes && <div className="health-history-note health-history-nutrition">
      <h4>Food notes</h4><p>{log.nutrition_notes}</p>
    </div>}
    {vitals.length > 0 && <div className="health-history-note health-history-vitals">
      <h4>Vitals</h4>
      <dl>{vitals.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </div>}
    {hasWellbeing && <div className="health-history-note">
      <h4>Wellbeing</h4>
      {log.mental_health_score != null && <p>Mental health score: {log.mental_health_score}/10</p>}
      {log.stress_level != null && <p>Stress: {log.stress_level}/10</p>}
      {log.mental_health_notes && <p>{log.mental_health_notes}</p>}
    </div>}
  </div>;
  return additionalOnly ? <details className="daily-health-details health-check-in-group" open={expand}>
    <summary>More recorded details</summary><div className="health-check-in-fields">{details}</div>
  </details> : details;
}
