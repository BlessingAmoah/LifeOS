import { Fragment, Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type { JSONContent } from '@tiptap/react';

const marker = /^([ \t\u00a0]*)(?:([1-9]\d{0,5})[.)]|[-*+\u2022\u25e6\u25aa])[\t \u00a0]+(.*)$/;
const indent = (space: string) => space.replace(/\t/g, '    ').length;
const paragraph = (text: string): JSONContent =>
  text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };

export function pasteJournalList(view: EditorView, event: ClipboardEvent, _slice: Slice) {
  const clipboard = event.clipboardData;
  const text = clipboard?.getData('text/plain');
  if (!text || text.includes('\0') || text.length > 80_000) return false;
  const html = clipboard?.getData('text/html');
  if (html && (/<(?:ul|ol|li|table|h[1-6]|b|strong|em|i|s|strike|del)\b/i.test(html)
    || /text-decoration[^;>]*\bline-through\b/i.test(html))) return false;

  const nodes: JSONContent[] = [];
  type Level = { indent: number; list: JSONContent; item?: JSONContent };
  const stack: Level[] = [];
  const lastLevel = (): Level | undefined => stack[stack.length - 1];
  let foundList = false;
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    const match = marker.exec(line);
    const whitespace = indent(line.match(/^[ \t\u00a0]*/)?.[0] ?? '');
    if (!match && (!stack.length || whitespace <= stack[0].indent)) {
      stack.length = 0;
      nodes.push(paragraph(line));
      continue;
    }
    const type = match?.[2] ? 'orderedList' : 'bulletList';
    foundList ||= Boolean(match);
    let level = lastLevel();
    while (level && (level.indent > whitespace || (stack.length >= 5 && level.indent < whitespace))) {
      stack.pop();
      level = lastLevel();
    }
    if (level?.indent === whitespace && level.list.type !== type) {
      stack.pop();
      level = undefined;
    }
    if (!level || level.indent < whitespace) {
      const list: JSONContent = { type, ...(match?.[2] && { attrs: { start: Number(match[2]) } }), content: [] };
      const parent = lastLevel()?.item;
      (parent?.content ?? nodes).push(list);
      level = { indent: whitespace, list };
      stack.push(level);
    }
    level.item = { type: 'listItem', content: [paragraph(match?.[3] ?? line.trimStart())] };
    level.list.content!.push(level.item);
  }
  if (!foundList) return false;
  const { state } = view;
  const content = Fragment.fromArray(nodes.map(node => state.schema.nodeFromJSON(node)));
  view.dispatch(state.tr.replaceSelection(Slice.maxOpen(content)).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}
