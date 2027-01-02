export const gracePillars = [
  { value: 'christian_life', label: 'Christian life' },
  { value: 'personal_growth', label: 'Personal growth' },
  { value: 'identity', label: 'Identity' },
  { value: 'employment', label: 'Employment' },
  { value: 'finance', label: 'Finance' },
  { value: 'immigration', label: 'Immigration' },
  { value: 'health', label: 'Health' },
  { value: 'hobbies', label: 'Hobbies and lifestyle' },
  { value: 'relationships', label: 'Relationships and community' },
  { value: 'service', label: 'Service, giving and kingdom impact' },
  { value: 'life_systems', label: 'Life systems and stewardship' },
] as const;

export const gracePillarLabel = (value: string) => gracePillars.find(pillar => pillar.value === value)?.label ?? value;
export const graceEntryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
