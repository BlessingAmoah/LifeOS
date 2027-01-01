export const lifeAreas = {
  christian_life: 'Christian Life & Relationship with God',
  career: 'Career & Professional Life',
  finance: 'Finance & Wealth Building',
  personal_development: 'Personal Development',
  immigration: 'Immigration',
  health: 'Health & Wellness',
  identity: 'Identity & Character',
  hobbies: 'Hobbies & Lifestyle',
  relationships: 'Relationships & Community',
  service: 'Service, Giving & Kingdom Impact',
  life_systems: 'Life Systems & Personal Stewardship',
} as const;
export type LifeArea = keyof typeof lifeAreas;
export const isLifeArea = (value: unknown): value is LifeArea => typeof value === 'string' && Object.keys(lifeAreas).includes(value);
