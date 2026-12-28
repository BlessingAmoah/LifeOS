import { Fragment, Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { normalizePastedTasks, parseWritingList } from './writingLists';

export function journalClipboardHTML(html: string) {
  if (!/<(?:ul|ol)\b/i.test(html)) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  return normalizePastedTasks(template) ? template.innerHTML : html;
}

export function pasteJournalList(view: EditorView, event: ClipboardEvent, _slice: Slice) {
  const clipboard = event.clipboardData;
  const text = clipboard?.getData('text/plain');
  if (!text || text.includes('\0') || text.length > 80_000) return false;
  const html = clipboard?.getData('text/html');
  if (html && (/<(?:ul|ol|li|table|h[1-6]|b|strong|em|i|s|strike|del)\b/i.test(html)
    || /text-decoration[^;>]*\bline-through\b/i.test(html))) return false;

  const nodes = parseWritingList(text);
  if (!nodes) return false;
  const { state } = view;
  const content = Fragment.fromArray(nodes.map(node => state.schema.nodeFromJSON(node)));
  view.dispatch(state.tr.replaceSelection(Slice.maxOpen(content)).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}
