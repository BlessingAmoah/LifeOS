export const gracePillars = [
  { value: 'christian_life', label: 'Christian life' },
  { value: 'personal_growth', label: 'Personal growth' },
  { value: 'identity', label: 'Identity' },
  { value: 'employment', label: 'Employment' },
  { value: 'finance', label: 'Finance' },
  { value: 'immigration', label: 'Immigration' },
  { value: 'health', label: 'Health' },
] as const;

export const gracePillarLabel = (value: string) => gracePillars.find(pillar => pillar.value === value)?.label ?? value;
export const graceEntryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
