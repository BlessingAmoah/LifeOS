import DOMPurify from 'dompurify';
import type { JSONContent } from '@tiptap/react';
import { normalizePastedTasks, parseWritingList } from './writingLists';

const taskSelector = 'li[data-type="taskItem"]';
export const documentCheckbox = 'input[data-document-task]';
const itemOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('li');

function taskText(item: Element) {
  const existing = item.querySelector<HTMLElement>(':scope > [data-document-task-text]');
  if (existing) return existing;
  const body = document.createElement('span');
  body.dataset.documentTaskText = '';
  const wrapper = item.querySelector(':scope > div:only-child');
  if (wrapper) wrapper.replaceWith(...wrapper.childNodes);
  for (const child of Array.from(item.childNodes)) {
    if (child instanceof HTMLElement && child.matches('ul, ol, input')) continue;
    if (child instanceof HTMLElement && child.matches('p, div')) {
      if (body.childNodes.length) body.append(document.createElement('br'));
      body.append(...child.childNodes);
      child.remove();
    } else body.append(child);
  }
  if (!body.hasChildNodes()) body.append(document.createElement('br'));
  item.prepend(body);
  return body;
}

function addCheckbox(item: Element, checked: boolean) {
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.dataset.documentTask = '';
  checkbox.contentEditable = 'false';
  checkbox.setAttribute('aria-label', 'Task completed');
  checkbox.toggleAttribute('checked', checked);
  item.setAttribute('data-checked', String(checked));
  item.prepend(checkbox);
}

export function repairDocumentTasks(editor: HTMLElement) {
  for (const item of editor.querySelectorAll(`${taskSelector}:not(:has(> ${documentCheckbox}))`)) addCheckbox(item, false);
}

export function formatDocumentChecklist(editor: HTMLElement, range: Range) {
  const current = itemOf(range.startContainer);
  const last = itemOf(range.endContainer);
  if (!current || !editor.contains(current)) return;
  const items = !range.collapsed && last?.parentElement === current.parentElement
    ? Array.from(current.parentElement!.children).filter(item => item.matches('li') && range.intersectsNode(item))
    : [current];
  const remove = items.every(item => item.matches(taskSelector));
  let destination: Element | undefined;
  for (const item of items) {
    if (remove) {
      item.removeAttribute('data-type');
      item.removeAttribute('data-checked');
      item.parentElement?.removeAttribute('data-type');
      item.querySelector(`:scope > ${documentCheckbox}`)?.remove();
      const body = item.querySelector('[data-document-task-text]');
      if (body) body.replaceWith(...body.childNodes);
      destination = item;
    } else {
      const body = taskText(item);
      if (!item.matches(taskSelector)) {
        item.setAttribute('data-type', 'taskItem');
        addCheckbox(item, false);
      }
      destination = body;
    }
  }
  if (destination) {
    const caret = document.createRange();
    caret.selectNodeContents(destination);
    caret.collapse(!destination.textContent);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(caret);
  }
}

export function indentDocumentList(editor: HTMLElement, outdent: boolean) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const { startContainer, startOffset, endContainer, endOffset } = range;
  const first = itemOf(startContainer);
  const list = first?.parentElement;
  if (!first || !list?.matches('ul, ol') || !editor.contains(list)) return false;
  const last = itemOf(endContainer);
  const items = last?.parentElement === list
    ? Array.from(list.children).filter(item => item.matches('li') && range.intersectsNode(item)) : [first];
  if (!items.length) return true;
  const newList = () => {
    const nested = document.createElement(list.tagName.toLowerCase());
    if (list.getAttribute('data-type') === 'taskList') nested.dataset.type = 'taskList';
    return nested;
  };
  if (!outdent) {
    const previous = first.previousElementSibling;
    if (!previous?.matches('li')) return true;
    const existing = previous.lastElementChild;
    const nested = existing?.tagName === list.tagName ? existing : previous.appendChild(newList());
    nested.append(...items);
  } else {
    const parentItem = list.parentElement;
    if (!parentItem?.matches('li')) return false;
    const tail = items[items.length - 1];
    if (tail.nextElementSibling) {
      const remainder = tail.appendChild(newList());
      while (tail.nextElementSibling) remainder.append(tail.nextElementSibling);
    }
    parentItem.after(...items);
    if (!list.children.length) list.remove();
  }
  const caret = document.createRange();
  if ([startContainer, endContainer].every(node => items.some(item => item.contains(node)))) {
    caret.setStart(startContainer, startOffset);
    caret.setEnd(endContainer, endOffset);
  } else {
    caret.selectNodeContents(first);
    caret.collapse(true);
  }
  selection.removeAllRanges();
  selection.addRange(caret);
  return true;
}

export function exitEmptyDocumentTask(editor: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.anchorNode) return false;
  const item = itemOf(selection.anchorNode);
  const list = item?.parentElement;
  if (!item?.matches(taskSelector) || !list?.matches('ul, ol') || !editor.contains(list)
    || item.textContent?.trim() || item.querySelector('ul, ol, img')) return false;
  if (list.parentElement?.matches('li')) return indentDocumentList(editor, true);

  const paragraph = document.createElement('p');
  paragraph.append(document.createElement('br'));
  list.after(paragraph);
  if (item.nextElementSibling) {
    const following = list.cloneNode(false) as Element;
    following.removeAttribute('id');
    paragraph.after(following);
    while (item.nextElementSibling) following.append(item.nextElementSibling);
  }
  item.remove();
  if (!list.children.length) list.remove();
  selection.collapse(paragraph, 0);
  return true;
}

function listElement(node: JSONContent): Node {
  if (node.type === 'text') return document.createTextNode(node.text ?? '');
  const tag = node.type === 'paragraph' ? 'p' : node.type === 'orderedList' ? 'ol'
    : node.type === 'taskList' || node.type === 'bulletList' ? 'ul' : 'li';
  const element = document.createElement(tag);
  if (tag === 'ol') element.setAttribute('start', String(node.attrs?.start ?? 1));
  if (node.type === 'taskItem') {
    element.dataset.type = 'taskItem';
    element.dataset.checked = String(node.attrs?.checked === true);
  }
  element.append(...(node.content ?? []).map(listElement));
  return element;
}

export function documentListClipboard(clipboard: DataTransfer): string | null {
  const html = clipboard.getData('text/html');
  const template = document.createElement('template');
  if (/<(?:ul|ol)\b/i.test(html)) {
    template.innerHTML = html;
    normalizePastedTasks(template);
    if (!template.content.querySelector('ul, ol')) return null;
    template.innerHTML = DOMPurify.sanitize(template.innerHTML, {
      FORBID_TAGS: ['input', 'form', 'button', 'style', 'textarea', 'select'],
      FORBID_ATTR: ['id', 'name', 'contenteditable', 'autofocus', 'style', 'tabindex'],
    });
  } else {
    const text = clipboard.getData('text/plain');
    const nodes = text && !text.includes('\0') ? parseWritingList(text) : null;
    if (!nodes) return null;
    for (const node of nodes) template.content.append(listElement(node));
  }
  for (const item of template.content.querySelectorAll(taskSelector)) {
    taskText(item);
    addCheckbox(item, item.getAttribute('data-checked') === 'true');
  }
  return template.innerHTML;
}
