import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';
import type { EditorView } from '@tiptap/pm/view';

export function indentJournalText(view: EditorView, event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || !view.editable) return false;
  const { state, dispatch } = view;
  const { $from } = state.selection;
  let listItem: 'listItem' | 'taskItem' | undefined;
  for (let depth = $from.depth; depth > 0; depth--) {
    const type = $from.node(depth).type.name;
    if (type === 'table') return false;
    if (!listItem && (type === 'listItem' || type === 'taskItem')) listItem = type;
  }
  if (listItem) {
    const command = event.shiftKey ? liftListItem : sinkListItem;
    command(state.schema.nodes[listItem])(state, dispatch);
    return true;
  }
  if (!['paragraph', 'heading'].includes($from.parent.type.name)) return false;
  const start = $from.start();
  if (!event.shiftKey) dispatch(state.tr.insertText('\t', start));
  else if ($from.parent.textContent.startsWith('\t') && $from.parent.firstChild?.isText) {
    dispatch(state.tr.delete(start, start + 1));
  }
  return true;
}
