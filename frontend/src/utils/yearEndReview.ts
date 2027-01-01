import type { JSONContent } from '@tiptap/react';
import type { Task } from '../hooks/usePlannerTasks';
import { lifeAreas, type LifeArea } from './lifeAreas';

export type YearPreparation = { theme: string; priorities: Record<LifeArea, string[]> };
export type GoalPlanKey = { title: string; life_area?: LifeArea | null; goal_year?: number | null };

export const lifeAreaEntries = Object.entries(lifeAreas) as [LifeArea, string][];
export const prioritySlots = 3;
export const preparationHeading = (year: number) => `${year} preparation`;
const themePrefix = 'Theme:';
const columns = ['Life area', ...Array.from({ length: prioritySlots }, (_, index) => `Priority ${index + 1}`)];

export const emptyPreparation = (): YearPreparation => ({
  theme: '',
  priorities: Object.fromEntries(lifeAreaEntries.map(([area]) => [area, Array<string>(prioritySlots).fill('')])) as Record<LifeArea, string[]>,
});

// Goals are matched by title, year, and life area so repeat actions never create duplicates.
export const goalKey = ({ title, life_area, goal_year }: GoalPlanKey) =>
  `${title.trim().replace(/\s+/g, ' ').toLocaleLowerCase()}|${goal_year ?? ''}|${life_area ?? ''}`;
export const hasGoal = (goals: Task[] | undefined, goal: GoalPlanKey) =>
  Boolean(goals?.some(item => goalKey(item) === goalKey(goal)));

export const preparationGoals = (preparation: YearPreparation, year: number) => lifeAreaEntries.flatMap(([area]) =>
  preparation.priorities[area].map(title => title.trim()).filter(Boolean).map(title => ({ title, life_area: area, goal_year: year })));

const nodeText = (node: JSONContent | undefined): string => node?.text ?? node?.content?.map(nodeText).join('') ?? '';
const text = (value: string): JSONContent[] => value ? [{ type: 'text', text: value }] : [];
const paragraph = (value = ''): JSONContent => ({ type: 'paragraph', content: text(value) });
const isTheme = (node: JSONContent) => node.type === 'paragraph' && nodeText(node).trimStart().startsWith(themePrefix);
const isPriorityTable = (node: JSONContent) => node.type === 'table'
  && columns.every((column, index) => nodeText(node.content?.[0]?.content?.[index]).trim() === column);

function findSection(doc: JSONContent, year: number) {
  const content = doc.content ?? [];
  const start = content.findIndex(node => node.type === 'heading' && nodeText(node).trim() === preparationHeading(year));
  if (start === -1) return undefined;
  let end = start;
  for (let index = start + 1; index < content.length && content[index].type !== 'heading'; index++) {
    if (isTheme(content[index]) || isPriorityTable(content[index])) end = index;
  }
  return { start, end, nodes: content.slice(start, end + 1) };
}

export function readPreparation(doc: JSONContent | undefined, year: number): YearPreparation | undefined {
  const section = doc && findSection(doc, year);
  if (!section) return undefined;
  const preparation = emptyPreparation();
  const theme = section.nodes.find(isTheme);
  if (theme) preparation.theme = nodeText(theme).trimStart().slice(themePrefix.length).trim();
  const table = section.nodes.find(isPriorityTable);
  for (const row of table?.content?.slice(1) ?? []) {
    const label = nodeText(row.content?.[0]).trim();
    const area = lifeAreaEntries.find(([, name]) => name === label)?.[0];
    if (area) preparation.priorities[area] = preparation.priorities[area]
      .map((_, index) => nodeText(row.content?.[index + 1]).trim());
  }
  return preparation;
}

function preparationNodes(preparation: YearPreparation, year: number): JSONContent[] {
  const cell = (type: string, value: string): JSONContent => ({ type, content: [paragraph(value)] });
  return [
    { type: 'heading', attrs: { level: 2 }, content: text(preparationHeading(year)) },
    paragraph(`${themePrefix} ${preparation.theme.trim()}`.trim()),
    { type: 'table', content: [
      { type: 'tableRow', content: columns.map(column => cell('tableHeader', column)) },
      ...lifeAreaEntries.map(([area, label]) => ({ type: 'tableRow', content: [
        cell('tableCell', label), ...preparation.priorities[area].map(value => cell('tableCell', value.trim())),
      ] })),
    ] },
  ];
}

// Writes the preparation section ahead of the annual prompts, replacing an earlier copy.
export function applyPreparation(doc: JSONContent, preparation: YearPreparation, year: number): JSONContent {
  const content = [...(doc.content ?? [])];
  const nodes = preparationNodes(preparation, year);
  const section = findSection(doc, year);
  if (section) content.splice(section.start, section.end - section.start + 1, ...nodes);
  else {
    const firstHeading = content.findIndex(node => node.type === 'heading');
    content.splice(firstHeading === -1 ? content.length : firstHeading, 0, ...nodes);
  }
  return { ...doc, type: 'doc', content };
}
