import { useId, useRef, useState, useEffect } from 'react';
import WritingPages from './WritingPages';
import { writingFonts } from './writingFonts';
import WritingInserts, { clipboardPicture, pastedPicture } from './WritingInserts';
import WritingAlignIcon from './WritingAlignIcon';
import PictureTools, { type PicturePatch } from './PictureTools';
import { isWritingAlignment, writingAlignments } from './writingMedia';
import { documentCheckbox, documentListClipboard, exitEmptyDocumentTask, formatDocumentChecklist, indentDocumentList,
  repairDocumentTasks } from '../utils/documentLists';
import './RichTextEditor.css';

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
}

const justifyCommands = { left: 'justifyLeft', center: 'justifyCenter', right: 'justifyRight' };

const RichTextEditor = ({ value, onChange, placeholder = 'Start typing...' }: RichTextEditorProps) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<Range | null>(null);
  const allowTabNavigation = useRef(false);
  const shortcutsId = useId();
  const [isFocused, setIsFocused] = useState(false);
  const [picture, setPicture] = useState<HTMLImageElement | null>(null);
  const [, setPictureVersion] = useState(0);

  useEffect(() => {
    if (editorRef.current && editorRef.current.innerHTML !== value) {
      selectionRef.current = null;
      editorRef.current.innerHTML = value;
    }
  }, [value]);

  useEffect(() => {
    const rememberSelection = () => {
      const editor = editorRef.current;
      const selection = window.getSelection();
      if (editor && document.activeElement === editor && selection?.rangeCount) {
        const range = selection.getRangeAt(0);
        selectionRef.current = editor.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
      }
    };
    document.addEventListener('selectionchange', rememberSelection);
    return () => document.removeEventListener('selectionchange', rememberSelection);
  }, []);

  const handleInput = () => {
    if (editorRef.current) {
      repairDocumentTasks(editorRef.current);
      onChange(editorRef.current.innerHTML);
    }
  };

  const restoreSelection = () => {
    const editor = editorRef.current;
    if (!editor) return null;
    editor.focus({ preventScroll: true });
    const selection = window.getSelection();
    const range = selectionRef.current;
    if (range && selection && editor.contains(range.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return selection;
  };

  const execCommand = (command: string, value?: string) => {
    if (!restoreSelection()) return;
    document.execCommand(command, false, value);
    handleInput();
  };

  // Crop and remove go through execCommand so Undo can bring the picture back.
  const replacePicture = (image: HTMLImageElement, html: string) => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection || !editor.contains(image)) return;
    editor.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNode(image);
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand(html ? 'insertHTML' : 'delete', false, html);
    setPicture(null);
    handleInput();
  };

  const changePicture = (patch: PicturePatch) => {
    const image = picture;
    if (!image?.isConnected) return;
    if (patch.src) {
      const next = image.cloneNode() as HTMLImageElement;
      next.src = patch.src;
      next.removeAttribute('style');
      delete next.dataset.writingWidth;
      replacePicture(image, next.outerHTML);
      return;
    }
    if (patch.size) image.dataset.writingImage = patch.size;
    if (patch.alt !== undefined) image.alt = patch.alt;
    if (patch.textAlign === null) delete image.dataset.writingAlign;
    else if (patch.textAlign) image.dataset.writingAlign = patch.textAlign;
    if (patch.width === null) {
      image.removeAttribute('style');
      delete image.dataset.writingWidth;
    } else if (patch.width) {
      image.style.width = `${patch.width}px`;
      image.dataset.writingWidth = String(patch.width);
    }
    handleInput();
    setPictureVersion(version => version + 1);
  };

  const insertChecklist = () => {
    const editor = editorRef.current;
    const selection = restoreSelection();
    if (!editor || !selection?.rangeCount) return;
    const anchor = selection.anchorNode;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement;
    if (!element?.closest('li')) document.execCommand('insertUnorderedList');
    if (selection.rangeCount) formatDocumentChecklist(editor, selection.getRangeAt(0));
    handleInput();
  };

  const insertBulletList = () => {
    execCommand('insertUnorderedList');
  };

  const insertNumberedList = () => {
    execCommand('insertOrderedList');
  };

  const setHeading = (level: string) => {
    execCommand('formatBlock', level);
  };

  const setFontSize = (size: string) => {
    execCommand('fontSize', size);
  };

  const setFontColor = (color: string) => {
    execCommand('foreColor', color);
  };

  return (
    <div className="rich-text-editor">
      <div ref={toolbarRef} className="editor-toolbar" role="group" aria-label="Text formatting">
        <div className="toolbar-group">
          <select
            onChange={(e) => {
              if (e.target.value) {
                setHeading(e.target.value);
                e.target.value = '';
              }
            }}
            className="toolbar-select"
            title="Heading"
          >
            <option value="">Heading</option>
            <option value="h1">Heading 1</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
            <option value="p">Paragraph</option>
          </select>
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            onClick={() => execCommand('bold')}
            className="toolbar-btn"
            title="Bold"
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            onClick={() => execCommand('italic')}
            className="toolbar-btn"
            title="Italic"
          >
            <em>I</em>
          </button>
          <button
            type="button"
            onClick={() => execCommand('underline')}
            className="toolbar-btn"
            title="Underline"
          >
            <u>U</u>
          </button>
          <button
            type="button"
            onClick={() => execCommand('strikeThrough')}
            className="toolbar-btn"
            title="Strikethrough"
          >
            <s>S</s>
          </button>
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            onClick={() => execCommand('subscript')}
            className="toolbar-btn"
            title="Subscript"
          >
            x<sub>2</sub>
          </button>
          <button
            type="button"
            onClick={() => execCommand('superscript')}
            className="toolbar-btn"
            title="Superscript"
          >
            x<sup>2</sup>
          </button>
        </div>

        <div className="toolbar-group">
          <select
            onChange={(e) => {
              if (e.target.value) {
                setFontSize(e.target.value);
                e.target.value = '';
              }
            }}
            className="toolbar-select"
            title="Font size"
          >
            <option value="">Size</option>
            <option value="1">8px</option>
            <option value="2">10px</option>
            <option value="3">12px</option>
            <option value="4">14px</option>
            <option value="5">16px</option>
            <option value="6">18px</option>
            <option value="7">24px</option>
          </select>
        </div>

        <div className="toolbar-group">
          <select
            onChange={(e) => {
              if (e.target.value) {
                execCommand('fontName', e.target.value);
                e.target.value = '';
              }
            }}
            className="toolbar-select"
            title="Font family"
          >
            <option value="">Font</option>
            {Object.values(writingFonts).map(font => <option key={font} value={font}>{font}</option>)}
          </select>
        </div>

        <div className="toolbar-group">
          <input
            type="color"
            onChange={(e) => setFontColor(e.target.value)}
            className="toolbar-color"
            title="Text color"
            defaultValue="#000000"
          />
          <input
            type="color"
            onChange={(e) => execCommand('backColor', e.target.value)}
            className="toolbar-color"
            title="Background color"
            defaultValue="#ffffff"
          />
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            onClick={insertBulletList}
            className="toolbar-btn"
            title="Bullet list"
            aria-label="Bullet list"
          >
            <span aria-hidden="true">•≡</span>
          </button>
          <button
            type="button"
            onClick={insertNumberedList}
            className="toolbar-btn"
            title="Numbered list"
            aria-label="Numbered list"
          >
            <span aria-hidden="true">1≡</span>
          </button>
          <button type="button" className="toolbar-btn" title="Checklist" aria-label="Checklist" onClick={insertChecklist}>
            ☑
          </button>
        </div>

        <div className="toolbar-group">
          {writingAlignments.map(side => <button key={side} type="button" className="toolbar-btn" data-picture-alignment
            title={`Align ${side}`} aria-label={`Align ${side}`}
            aria-pressed={picture ? (picture.dataset.writingAlign ?? 'left') === side : undefined}
            onClick={() => {
              if (picture?.isConnected) changePicture({ textAlign: isWritingAlignment(side) ? side : null });
              else execCommand(justifyCommands[side]);
            }}>
            <WritingAlignIcon side={side} />
          </button>)}
        </div>
        <div className="toolbar-group">
          <WritingInserts remember={() => selectionRef.current?.toString() ?? ''}
            insertMedia={({ src, alt, size }) => {
              const image = document.createElement('img');
              image.src = src;
              image.alt = alt;
              image.dataset.writingImage = size;
              selectionRef.current?.collapse(false);
              execCommand('insertHTML', image.outerHTML);
            }}
            insertLink={({ href, label }) => {
              const link = document.createElement('a');
              link.href = href;
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
              link.textContent = label;
              const selected = selectionRef.current?.toString();
              if (selected && selected === label && !selectionRef.current?.cloneContents().querySelector('a')) {
                const range = selectionRef.current;
                if (range) link.replaceChildren(range.cloneContents());
              }
              execCommand('insertHTML', link.outerHTML);
            }} />
        </div>
      </div>

      <span className="visually-hidden" id={shortcutsId}>
        Use Tab to indent or Shift+Tab to outdent. Press Escape, then Tab or Shift+Tab, to leave the editor.
      </span>
      <WritingPages selector=".editor-content"><div
        ref={editorRef}
        contentEditable
        className={`editor-content ${isFocused ? 'focused' : ''}`}
        aria-describedby={shortcutsId}
        onInput={event => {
          const target = event.target;
          if (target instanceof HTMLInputElement && target.matches(documentCheckbox)) {
            target.toggleAttribute('checked', target.checked);
            target.parentElement?.setAttribute('data-checked', String(target.checked));
          }
          handleInput();
        }}
        onPaste={event => {
          const file = clipboardPicture(event.clipboardData);
          if (file) {
            event.preventDefault();
            const range = getSelection()?.rangeCount ? getSelection()?.getRangeAt(0).cloneRange() : undefined;
            void pastedPicture(file).then(media => {
              const editor = editorRef.current;
              if (!media || !editor?.isConnected) return;
              const image = document.createElement('img');
              image.src = media.src;
              image.alt = media.alt;
              image.dataset.writingImage = media.size;
              editor.focus();
              if (range && editor.contains(range.commonAncestorContainer)) {
                getSelection()?.removeAllRanges();
                getSelection()?.addRange(range);
              }
              document.execCommand('insertHTML', false, image.outerHTML);
              handleInput();
            });
            return;
          }
          const html = documentListClipboard(event.clipboardData);
          if (!html) return;
          event.preventDefault();
          document.execCommand('insertHTML', false, html);
          handleInput();
        }}
        onKeyDown={event => {
          if (event.key !== 'Shift') setPicture(null);
          if (event.target !== event.currentTarget || event.key === 'Shift') return;
          const navigate = allowTabNavigation.current;
          allowTabNavigation.current = event.key === 'Escape';
          if (event.key === 'Escape') {
            event.stopPropagation();
            return;
          }
          if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
            && exitEmptyDocumentTask(event.currentTarget)) {
            event.preventDefault();
            handleInput();
            return;
          }
          if (event.key !== 'Tab' || navigate || event.altKey || event.ctrlKey || event.metaKey) return;
          event.preventDefault();
          if (!indentDocumentList(event.currentTarget, event.shiftKey)) {
            document.execCommand(event.shiftKey ? 'outdent' : 'indent');
          }
          handleInput();
        }}
        onClick={event => {
          const target = event.target;
          setPicture(target instanceof HTMLImageElement && target.matches('img[data-writing-image]') ? target : null);
        }}
        onFocus={() => setIsFocused(true)}
        onBlur={() => { setIsFocused(false); allowTabNavigation.current = false; }}
        data-placeholder={placeholder}
        suppressContentEditableWarning
      /></WritingPages>
      <PictureTools image={picture} formattingToolbar={toolbarRef} onChange={changePicture} onClose={() => setPicture(null)}
        onRemove={() => { if (picture) replacePicture(picture, ''); }} />
    </div>
  );
};

export default RichTextEditor;
