import { Extension } from '@tiptap/react';
import type { Node as DocumentNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isPlannerCalendarDate } from '../utils/planner';
import type { ReviewPeriod } from '../utils/plannerReview';
import { reviewGuide, reviewScorecardColumn, reviewScorecardTitle } from '../utils/reviewWriteup';

const scoreChoices = [
  ['', 'Select 1–5'], ['1', '1 — Broken'], ['2', '2 — Not stable'], ['3', '3 — Stable'], ['4', '4 — Thriving'], ['5', '5 — Exceptional'],
];
const legacyMarks = new Map([['✔', '✔️'], ['⚠', '⚠️'], ['□', '⚠️'], ['✕', '❌'], ['✖', '❌'], ['✗', '❌']]);
const widget = { stopEvent: () => true, ignoreSelection: true };

function openPrompt(trigger: HTMLButtonElement, title: string, text: string) {
  const dialog = document.createElement('dialog');
  dialog.className = 'detail-panel detail-panel-centered';
  const header = document.createElement('header');
  header.className = 'detail-panel-heading';
  const heading = document.createElement('h3');
  heading.id = 'journal-review-prompt-title';
  heading.textContent = title;
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn-secondary';
  close.textContent = 'Close details';
  close.onclick = () => dialog.close();
  const body = document.createElement('div');
  body.className = 'detail-panel-content';
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  body.append(paragraph);
  header.append(heading, close);
  dialog.append(header, body);
  document.body.append(dialog);
  dialog.onclose = () => {
    dialog.remove();
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  };
  dialog.showModal();
  return () => {
    dialog.onclose = null;
    dialog.remove();
  };
}

export function journalReviewControls(period: ReviewPeriod) {
  const guide = reviewGuide(period);
  const prompts = new Map([...guide.prompts, ['One decision', 'Choose one decision: start, stop, continue, or adjust. Make it specific enough to act on.']]);
  const scored = period === 'monthly' || period === 'quarterly';
  const choices = scored ? scoreChoices : [
    ['', 'Not marked'], ['⚠️', period === 'daily' ? '⚠️ Neutral / partial' : '⚠️ Inconsistent'],
    ['✔️', '✔️ Intentional'], ['❌', period === 'daily' ? '❌ Needs a change' : '❌ Neglected'],
  ];
  return Extension.create({
    name: 'journalReviewControls',
    addProseMirrorPlugins() {
      const editor = this.editor;
      let dismissPrompt: (() => void) | undefined;
      return [new Plugin({
        view: () => ({ destroy: () => dismissPrompt?.() }),
        props: {
          decorations(state) {
            if (!editor.isEditable) return null;
            const decorations: Decoration[] = [];
            const insert = (getPos: () => number | undefined, text: string, control: HTMLInputElement | HTMLSelectElement) => {
              const pos = getPos();
              if (pos === undefined || !editor.isEditable) return;
              const { state, dispatch, dom } = editor.view;
              const point = state.doc.resolve(pos);
              const hadFocus = document.activeElement === control;
              dispatch(text ? state.tr.insertText(text, point.start(), point.end()) : state.tr.delete(point.start(), point.end()));
              if (hadFocus && !control.isConnected) {
                const id = CSS.escape(control.dataset.reviewControl ?? '');
                dom.querySelector<HTMLElement>(`[data-review-control="${id}"]`)?.focus({ preventScroll: true });
              }
            };
            const field = (node: DocumentNode, pos: number, id: string,
              render: (getPos: () => number | undefined) => HTMLElement, hideText = true) => {
              const end = pos + node.nodeSize - 1;
              if (hideText && end > pos + 1) decorations.push(Decoration.inline(pos + 1, end, { class: 'journal-review-value' }));
              decorations.push(Decoration.widget(end, (_view, getPos) => render(getPos),
                { ...widget, key: `${id}:${node.textContent}` }));
            };
            let previousHeading = '';
            let foundScorecard = false;
            state.doc.forEach((node, pos, index) => {
              const value = index === 0 && node.type.name === 'paragraph' ? /^\s*Done on date:\s*(.*)$/u.exec(node.textContent)?.[1]?.trim() : undefined;
              if (value !== undefined) {
                const valid = isPlannerCalendarDate(value);
                field(node, pos, 'date', getPos => {
                  const label = document.createElement('label');
                  label.className = 'journal-review-date';
                  label.textContent = value && !valid ? 'Choose done on date:' : 'Done on date:';
                  const input = document.createElement('input');
                  input.type = 'date';
                  input.value = valid ? value : '';
                  input.dataset.reviewControl = 'date';
                  input.onchange = () => insert(getPos, `Done on date: ${input.value}`, input);
                  label.append(input);
                  return label;
                }, valid || !value);
              }
              const isHeading = node.type.name === 'heading';
              const title = isHeading ? node.textContent : '';
              const prompt = prompts.get(title);
              if (prompt) decorations.push(Decoration.widget(pos + node.nodeSize - 1, () => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn-secondary journal-review-prompt';
                button.textContent = 'ⓘ';
                button.setAttribute('aria-label', `Writing prompt: ${title}`);
                button.setAttribute('aria-haspopup', 'dialog');
                button.onclick = () => { dismissPrompt = openPrompt(button, title, prompt); };
                return button;
              }, { ...widget, key: `prompt:${index}:${title}` }));
              const header = node.firstChild;
              const isScorecard = period !== 'yearly' && !foundScorecard && node.type.name === 'table'
                && previousHeading === reviewScorecardTitle(period) && header && header.childCount >= 2
                && header.child(0).textContent === 'Life area' && header.child(1).textContent === reviewScorecardColumn(period);
              previousHeading = title;
              if (!isScorecard) return;
              foundScorecard = true;
              node.forEach((row, offset, rowIndex) => {
                if (rowIndex === 0 || row.childCount !== header.childCount) return;
                const area = row.child(0);
                const rating = row.child(1);
                const paragraph = rating.firstChild;
                if (rating.childCount !== 1 || rating.attrs.colspan !== 1 || paragraph?.type.name !== 'paragraph'
                  || !area.textContent.trim()) return;
                const controlId = `rating-${rowIndex}`;
                field(paragraph, pos + offset + area.nodeSize + 3, controlId, getPos => {
                  const select = document.createElement('select');
                  select.className = 'journal-review-rating';
                  select.dataset.reviewControl = controlId;
                  select.setAttribute('aria-label', `${area.textContent} ${scored ? 'score' : 'mark'}`);
                  for (const [value, description] of choices) select.add(new Option(description, value));
                  const current = paragraph.textContent.trim();
                  const mapped = scored ? current : legacyMarks.get(current) ?? current;
                  if (current && !choices.some(([value]) => value === mapped)) select.add(new Option(current, current));
                  select.value = mapped;
                  select.onchange = () => insert(getPos, select.value, select);
                  return select;
                });
              });
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      })];
    },
  });
}
