import type { HealthLog } from './Health';

export const healthMoods = [
  ['😊', 'Happy'], ['😌', 'Calm'], ['😔', 'Sad'], ['😰', 'Anxious'],
  ['😴', 'Tired'], ['😤', 'Frustrated'], ['😃', 'Excited'], ['😑', 'Neutral'],
] as const;

export const healthDate = (log: HealthLog) => log.logged_on.slice(0, 10);
export const healthMood = (mood: HealthLog['mood']) => healthMoods.find(([value]) => value === mood)?.[1] ?? mood;
const waterNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const formatWaterLiters = (value: string | number) => `${waterNumber.format(Number(value))} L`;
export const healthMetrics = (log: HealthLog) => [
  { label: 'Sleep', value: log.sleep_hours == null ? null : `${log.sleep_hours} h` },
  { label: 'Energy', value: log.energy_level == null ? null : `${log.energy_level}/10` },
  { label: 'Mood', value: healthMood(log.mood) || null },
  { label: 'Water', value: log.water_liters == null ? null : formatWaterLiters(log.water_liters) },
  { label: 'Steps', value: log.steps == null ? null : waterNumber.format(Number(log.steps)) },
  { label: 'Movement', value: [log.walked && 'Walk', log.gym && 'Gym', log.mobility && 'Stretch or mobility'].filter(Boolean).join(', ') || null },
];

export function HealthMetrics({ log }: { log: HealthLog }) {
  return <dl className="health-today-metrics">
    {healthMetrics(log).map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value ?? 'Not recorded'}</dd>
    </div>)}
  </dl>;
}

export function HealthLogDetails({ log }: { log: HealthLog }) {
  const vitals = [
    { label: 'Weight', value: log.weight == null ? null : `${log.weight} (unit not stored)` },
    { label: 'Blood pressure', value: log.blood_pressure_systolic == null && log.blood_pressure_diastolic == null
      ? null : `${log.blood_pressure_systolic ?? 'Not recorded'} / ${log.blood_pressure_diastolic ?? 'Not recorded'} mmHg` },
    { label: 'Heart rate', value: log.heart_rate == null ? null : `${log.heart_rate} bpm` },
  ].filter(({ value }) => value !== null);
  return <div className="health-history-details">
    <HealthMetrics log={log} />
    {log.exercise && <p><strong>Exercise:</strong> {log.exercise}</p>}
    {log.notes && <p><strong>Notes:</strong> {log.notes}</p>}
    {log.nutrition_notes && <div className="health-history-note health-history-nutrition">
      <h4>Nutrition</h4><p>{log.nutrition_notes}</p>
    </div>}
    {vitals.length > 0 && <div className="health-history-note health-history-vitals">
      <h4>Vitals</h4>
      <dl>{vitals.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </div>}
    {(log.mental_health_score != null || log.stress_level != null || log.mental_health_notes) && <div className="health-history-note">
      <h4>Wellbeing</h4>
      {log.mental_health_score != null && <p>Mental health score: {log.mental_health_score}/10</p>}
      {log.stress_level != null && <p>Stress: {log.stress_level}/10</p>}
      {log.mental_health_notes && <p>{log.mental_health_notes}</p>}
    </div>}
  </div>;
}
