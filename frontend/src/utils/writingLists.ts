import type { JSONContent } from '@tiptap/react';

const marker = /^([ \t\u00a0]*)(?:([1-9]\d{0,5})[.)]|[-*+\u2022\u25e6\u25aa\u25cf\u25cb\u25a0\u25b8])[\t \u00a0]+(.*)$/;
const checkbox = /^(?:\[([ xX])\]|([☐☑☒]))(?:[\t \u00a0]+|$)(.*)$/;
const paragraph = (text: string): JSONContent =>
  text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };

export function parseWritingList(text: string): JSONContent[] | null {
  const nodes: JSONContent[] = [];
  type Level = { indent: number; list: JSONContent; item?: JSONContent };
  const stack: Level[] = [];
  let found = false;
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    const bullet = marker.exec(line);
    const task = checkbox.exec(bullet?.[3] ?? line.trimStart());
    const spaces = (line.match(/^[ \t\u00a0]*/)?.[0] ?? '').replace(/\t/g, '    ').length;
    if (!bullet && !task && (!stack.length || spaces <= stack[0].indent)) {
      stack.length = 0;
      nodes.push(paragraph(line));
      continue;
    }
    found ||= Boolean(bullet || task);
    const type = task ? 'taskList' : bullet?.[2] ? 'orderedList' : 'bulletList';
    let level: Level | undefined = stack[stack.length - 1];
    while (level && (level.indent > spaces || (stack.length >= 5 && level.indent < spaces))) {
      stack.pop();
      level = stack[stack.length - 1];
    }
    if (level && level.indent === spaces && level.list.type !== type) {
      stack.pop();
      level = undefined;
    }
    if (!level || level.indent < spaces) {
      const list: JSONContent = { type, content: [] };
      if (type === 'orderedList') list.attrs = { start: Number(bullet?.[2]) };
      (stack[stack.length - 1]?.item?.content ?? nodes).push(list);
      level = { indent: spaces, list };
      stack.push(level);
    }
    level.item = { type: task ? 'taskItem' : 'listItem', content: [paragraph(task?.[3] ?? bullet?.[3] ?? line.trimStart())] };
    if (task) level.item.attrs = { checked: /x/i.test(task[1] ?? '') || task[2] === '☑' || task[2] === '☒' };
    level.list.content!.push(level.item);
  }
  return found ? nodes : null;
}

export function normalizePastedTasks(template: HTMLTemplateElement) {
  let found = false;
  for (const list of Array.from(template.content.querySelectorAll('ul, ol')).reverse()) {
    const items = Array.from(list.children).filter(item => item.matches('li'));
    const ownInputs = (item: Element) => Array.from(item.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))
      .filter(input => input.closest('li') === item);
    const tasks = items.map(item => list.getAttribute('data-type') === 'taskList'
      || item.getAttribute('data-type') === 'taskItem' || ownInputs(item).length > 0);
    if (!tasks.some(Boolean)) continue;
    found = true;
    let run: Element | undefined;
    items.forEach((item, index) => {
      const isTask = tasks[index];
      if (index === 0 || tasks[index - 1] !== isTask) {
        run = isTask ? document.createElement('ul') : list.cloneNode(false) as Element;
        if (isTask) run.setAttribute('data-type', 'taskList');
        else if (list.tagName === 'OL') run.setAttribute('start', String(Number(list.getAttribute('start') || '1') + index));
        list.before(run);
      }
      if (isTask) {
        const inputs = ownInputs(item);
        const checked = item.getAttribute('data-checked') === 'true' || inputs.some(input => input.checked);
        item.setAttribute('data-type', 'taskItem');
        item.setAttribute('data-checked', String(checked));
        for (const input of inputs) {
          const label = input.closest('label');
          input.remove();
          if (label && !label.textContent?.trim() && !label.querySelector('img')) label.remove();
        }
      }
      run?.append(item);
    });
    list.remove();
  }
  return found;
}
