import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { format } from 'date-fns';
import { EditorContent, Mark, useEditor, type JSONContent } from '@tiptap/react';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import WritingPages from '../components/WritingPages';
import { isWritingFont, writingFonts } from '../components/writingFonts';
import WritingInserts, { clipboardPicture, pastedPicture } from '../components/WritingInserts';
import WritingAlignIcon from '../components/WritingAlignIcon';
import PictureTools, { type PicturePatch } from '../components/PictureTools';
import { journalWritingTools } from '../components/JournalWritingTools';
import { isWritingAlignment, isWritingSize, writingAlignments, writingSizes } from '../components/writingMedia';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { journalApi, journalError, journalKinds, journalTitle, type JournalDraft, type JournalEntry, type JournalFolder, type JournalSummary } from '../api/journal';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import NavigationArrow from '../components/NavigationArrow';
import ConfirmationDialog from '../components/ConfirmationDialog';
import ErrorMessage from '../components/ErrorMessage';
import ShortHelp from '../components/ShortHelp';
import DetailPanel from '../components/DetailPanel';
import ReviewGuideButton from '../components/ReviewGuideButton';
import { useQuery } from '@tanstack/react-query';
import JournalDropdown from './JournalDropdown';
import JournalMoveDialog from './JournalMoveDialog';
import WritingFocus from '../components/WritingFocus';
import { useRecentRecord } from '../hooks/useWorkspacePreferences';
import { journalClipboardHTML, pasteJournalList } from '../utils/journalListPaste';
import { indentJournalText } from '../utils/journalIndent';
import { reviewWriteupPeriod, separateEarlierScorecardNotes } from '../utils/reviewWriteup';
import { journalReviewControls } from '../components/JournalReviewControls';

const colorGroups = {
  Warm: {
    red: 'Red', burgundy: 'Burgundy', pink: 'Pink', coral: 'Coral', peach: 'Peach', orange: 'Orange',
    amber: 'Amber', gold: 'Gold', yellow: 'Yellow', brown: 'Brown',
  },
  Cool: {
    lime: 'Lime', green: 'Green', mint: 'Mint', teal: 'Teal', sky: 'Sky', blue: 'Blue', navy: 'Navy',
    indigo: 'Indigo', purple: 'Purple', lavender: 'Lavender',
  },
  Neutral: { gray: 'Gray', slate: 'Slate', charcoal: 'Charcoal', beige: 'Beige' },
} as const;
const colors = { ...colorGroups.Warm, ...colorGroups.Cool, ...colorGroups.Neutral };
type Color = keyof typeof colors;
const readColor = (value: unknown): Color | undefined =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(colors, value) ? value as Color : undefined;
const colorMark = (name: 'ink' | 'highlight', tag: 'span' | 'mark') => {
  const attr = `data-journal-${name}`;
  return Mark.create({
    name,
    addAttributes: () => ({ color: {
      default: null,
      parseHTML: (element: HTMLElement) => readColor(element.getAttribute(attr)) ?? null,
      renderHTML: attributes => readColor(attributes.color) ? { [attr]: attributes.color } : {},
    } }),
    parseHTML: () => [{ tag: `${tag}[${attr}]`, getAttrs: node => readColor(node.getAttribute(attr)) ? null : false }],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  });
};
const fontMark = Mark.create({
  name: 'fontFamily',
  addAttributes: () => ({ font: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-journal-font'),
    renderHTML: ({ font }) => isWritingFont(font) ? { 'data-journal-font': font } : {},
  } }),
  parseHTML: () => [{
    tag: 'span[data-journal-font]',
    getAttrs: node => isWritingFont(node.getAttribute('data-journal-font')) ? null : false,
  }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});
const headingStyles = [
  [0, 'Paragraph'], [1, 'Main heading'], [2, 'Subheading 1'], [3, 'Subheading 2'],
  [4, 'Subheading 3'], [5, 'Subheading 4'], [6, 'Subheading 5'],
] as const;
const extensions = [StarterKit.configure({
  heading: { levels: [1, 2, 3, 4, 5, 6] },
  blockquote: false, code: false, codeBlock: false, horizontalRule: false,
  link: false, underline: false,
}), TaskList, TaskItem.configure({ nested: true, HTMLAttributes: { 'data-type': 'taskItem' } }),
TableKit.configure({ table: { renderWrapper: true } }), colorMark('ink', 'span'), colorMark('highlight', 'mark'), fontMark, ...journalWritingTools];
const symbols = ['%', '$', '¢', '€', '£', '₵', '₦', '¥', '₹', '₩', '₽', '₱', '₫', '₺', '₴', '₿'];
const prompts = {
  diary: 'What happened today, and how did it feel?',
  reflection: 'What did I learn, and what would I do differently?',
  meditation: 'What did I notice during my practice today?',
};
type FormatButton = { label: string; icon: ReactNode; active?: boolean; apply: () => void; disabled?: boolean; pictureAlignment?: boolean };
const draftWarning = 'Leave this entry without saving the latest changes?';
const asDraft = ({ folder_id, kind, title, subtitle, content }: JournalEntry): JournalDraft =>
  ({ folder_id, kind, title, subtitle, content });
const withoutDefaultAlignment = ({ attrs, content, ...node }: JSONContent): JSONContent => {
  const kept = attrs && Object.fromEntries(Object.entries(attrs).filter(([key, value]) =>
    key === 'textAlign' ? isWritingAlignment(value) : key !== 'width' || value !== null));
  return { ...node, ...(kept && Object.keys(kept).length && { attrs: kept }), ...(content && { content: content.map(withoutDefaultAlignment) }) };
};
const relatedModules = {
  identity: 'Identity', personal: 'Personal growth', 'christian-life': 'Christian life', employment: 'Employment',
  finance: 'Finance', health: 'Health', immigration: 'Immigration', 'evidence-of-grace': 'Grace Log',
} as const;
const relatedModule = (value: unknown): keyof typeof relatedModules | undefined =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(relatedModules, value) ? value as keyof typeof relatedModules : undefined;
const withMetadata = ({ attrs: _attrs, ...content }: JSONContent, attrs?: Record<string, unknown>): JSONContent => {
  const paper = readColor(attrs?.paper);
  const related = relatedModule(attrs?.related);
  return paper || related ? { ...content, attrs: { ...(paper && { paper }), ...(related && { related }) } } : content;
};
export type JournalRecovery = { record: JournalEntry; draft: JournalDraft };

function JournalVersion({ label, draft, folders }: { label: string; draft: JournalDraft; folders: JournalFolder[] }) {
  const preview = useEditor({ extensions, content: withMetadata(draft.content), editable: false });
  return <section className="journal-version" aria-label={label}>
    <h4>{label}</h4>
    <p><strong>{journalTitle(draft)}</strong></p>
    {draft.subtitle && <p>{draft.subtitle}</p>}
    <p>Folder: {draft.folder_id ? folders.find(folder => folder.id === draft.folder_id)?.name ?? 'Unavailable folder' : 'Journal (no folder)'}</p>
    <div className="journal-body" data-journal-paper={readColor(draft.content.attrs?.paper)}>
      <EditorContent editor={preview} />
    </div>
  </section>;
}

function JournalConflictPreview({ id, draft, folders }: { id: string; draft: JournalDraft; folders: JournalFolder[] }) {
  const latest = useQuery({ queryKey: ['journal', 'conflict-preview', id], staleTime: 0, gcTime: 0,
    queryFn: ({ signal }) => journalApi.entry(id, signal),
  });
  const saved = latest.data;
  const differences = saved ? [
    draft.title !== saved.title && 'Title',
    (draft.subtitle ?? '') !== (saved.subtitle ?? '') && 'Subtitle',
    draft.folder_id !== saved.folder_id && 'Folder',
    !sameContent(draft.content, saved.content) && 'Formatted content',
  ].filter(Boolean) : [];
  return <>
    {saved && !latest.isFetching && !latest.isError && <p role="status">{differences.length
      ? `Differences: ${differences.join(', ')}.` : 'Title, subtitle, folder and formatted content are the same.'}</p>}
    <div className="journal-version-grid">
      <JournalVersion label="Your unsaved draft" draft={draft} folders={folders} />
      {latest.isFetching ? <p role="status">Loading the latest saved version…</p>
        : latest.isError ? <ErrorMessage message="Could not load the saved version. Your draft is unchanged."
          onRetry={() => void latest.refetch()} />
          : saved && <JournalVersion key={saved.revision} label="Latest saved version" draft={saved} folders={folders} />}
    </div>
  </>;
}

function sameContent(first: JSONContent, second: JSONContent) {
  const normalize = (value: unknown): unknown => Array.isArray(value) ? value.map(normalize)
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, normalize(child)])) : value;
  return JSON.stringify(normalize(withMetadata(first, first.attrs))) === JSON.stringify(normalize(withMetadata(second, second.attrs)));
}

// Network and server errors retry after 5, 10 and 30 seconds, then every minute.
const retryDelays = [5000, 10000, 30000];
type SaveFailure = { message: string; conflict: boolean; transient: boolean; attempt: number; draft: JournalDraft };

export default function JournalEditor({ initial, folders, backLabel, onClose, onSaved, onTrash, onReload, recovery, onRecovery, closeNavigates }: {
  initial: JournalEntry;
  folders: JournalFolder[];
  backLabel: string;
  onClose: () => void;
  onSaved: (saved: JournalSummary) => void;
  onTrash?: (entry: JournalSummary) => Promise<void>;
  onReload: (id: string) => Promise<void>;
  recovery?: JournalRecovery | null;
  onRecovery?: (id: string, value: JournalRecovery | null) => void;
  closeNavigates?: boolean;
}) {
  const reviewPeriod = reviewWriteupPeriod(initial.id);
  const editorExtensions = useMemo(() => reviewPeriod ? [...extensions, journalReviewControls(reviewPeriod)] : extensions, [reviewPeriod]);
  const [record, setRecord] = useState(() => reviewPeriod
    ? { ...initial, content: separateEarlierScorecardNotes(reviewPeriod, initial.content) } : initial);
  const [draft, setDraft] = useState(() => !recovery ? asDraft(record)
    : reviewPeriod ? { ...recovery.draft, content: separateEarlierScorecardNotes(reviewPeriod, recovery.draft.content) } : recovery.draft);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [actionError, setActionError] = useState('');
  const [changingTrash, setChangingTrash] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [moving, setMoving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState<JournalDraft>();
  const tabHelpId = useId();
  const detailsId = useId();
  const allowTabNavigation = useRef(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(asDraft(record));
  const readOnly = Boolean(record.trashed_at);
  useRecentRecord(record.revision > 0 && !readOnly ? `/dashboard/journal?entry=${encodeURIComponent(record.id)}` : undefined,
    journalTitle(record));
  const warning = dirty || saving ? draftWarning : null;
  const confirmDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(warning, undefined, undefined, undefined, undefined, saving);
  const [hiddenPicture, setHiddenPicture] = useState<number>();
  const editor = useEditor({
    extensions: editorExtensions, content: withMetadata(draft.content), editable: !readOnly,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': 'Entry body', 'aria-multiline': 'true',
        ...(readOnly ? {} : { 'aria-describedby': tabHelpId }) },
      handlePaste: (view, event, slice) => {
        const file = clipboardPicture(event.clipboardData);
        if (!file) return pasteJournalList(view, event, slice);
        void pastedPicture(file).then(media => {
          const picture = view.state.schema.nodes.writingImage;
          if (media && picture && !view.isDestroyed && view.editable) {
            view.dispatch(view.state.tr.replaceSelectionWith(picture.create(media)).scrollIntoView());
          }
        });
        return true;
      },
      transformPastedHTML: journalClipboardHTML,
      handleKeyDown: indentJournalText,
      handleDOMEvents: {
        keydown: (_view, event) => {
          if (event.key === 'Shift') return false;
          const navigate = allowTabNavigation.current && event.key === 'Tab';
          allowTabNavigation.current = event.key === 'Escape';
          if (navigate && event.shiftKey) {
            const controls = toolbarRef.current?.querySelectorAll<HTMLElement>('button:enabled, select:enabled, summary');
            const previous = controls && Array.from(controls).reverse().find(control => control.getClientRects().length > 0);
            if (previous) {
              event.preventDefault();
              previous.focus();
            }
          }
          return navigate;
        },
        blur: () => { allowTabNavigation.current = false; return false; },
      },
    },
    onUpdate: ({ editor: current }) => setDraft(value => ({
      ...value, content: withMetadata(withoutDefaultAlignment(current.getJSON()), value.content.attrs),
    })),
    onSelectionUpdate: () => setHiddenPicture(undefined),
  });
  const pictureAt = editor && !readOnly && editor.state.selection instanceof NodeSelection
    && editor.state.selection.node.type.name === 'writingImage' && editor.state.selection.from !== hiddenPicture
    ? editor.state.selection.from : undefined;
  const pictureNode = pictureAt === undefined ? null : editor?.view.nodeDOM(pictureAt);
  const changePicture = (patch: PicturePatch) => {
    const node = pictureAt === undefined ? null : editor?.state.doc.nodeAt(pictureAt);
    if (!editor || pictureAt === undefined || node?.type.name !== 'writingImage') return;
    const tr = editor.state.tr.setNodeMarkup(pictureAt, undefined, { ...node.attrs, ...patch });
    editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pictureAt)));
  };
  useEffect(() => {
    editor?.setEditable(!readOnly && !changingTrash, false);
  }, [editor, readOnly, changingTrash]);
  useEffect(() => {
    if (dirty && !readOnly) onRecovery?.(record.id, { record, draft });
  }, [dirty, readOnly, draft, record, onRecovery]);

  const save = useCallback(async () => {
    setSaving(true);
    try {
      const saved = await journalApi.save(record.id, record.revision, draft);
      setRecord({ ...saved, content: draft.content });
      if (saved.folder_id !== draft.folder_id) setDraft(current => ({ ...current, folder_id: saved.folder_id }));
      onRecovery?.(record.id, null);
      setFailure(null);
      onSaved(saved);
    } catch (error) {
      const response = isAxiosError<{ code?: string }>(error) ? error.response : undefined;
      const conflict = response?.data?.code === 'JOURNAL_REVISION_CONFLICT';
      const message = response?.status === 413 ? 'This draft exceeds the server’s upload size limit. Your draft is still open.'
        : journalError(error, 'Could not save your entry. Your draft is still open.');
      const transient = !conflict && (!response || response.status >= 500 || [408, 429].includes(response.status));
      setFailure(previous => ({ conflict, message, transient, draft,
        attempt: previous?.transient && transient ? previous.attempt + 1 : 0 }));
    } finally { setSaving(false); }
  }, [draft, record.id, record.revision, onSaved, onRecovery]);

  useEffect(() => {
    if (!dirty || saving || readOnly || (failure && !failure.transient)) return;
    // Typing after a failed save retries soon; otherwise wait for the next backoff step.
    const delay = failure?.draft === draft ? retryDelays[failure.attempt] ?? 60000 : 750;
    const timer = window.setTimeout(() => { void save(); }, delay);
    return () => window.clearTimeout(timer);
  }, [dirty, saving, failure, readOnly, save, draft]);

  const reload = () => confirmDiscard(warning, () => {
    setReloading(true);
    setActionError('');
    void onReload(record.id).catch(() => setActionError('Could not reload the latest entry. Your draft is still open.'))
      .finally(() => setReloading(false));
  });
  const copyConflictDraft = async () => {
    setActionError('');
    try {
      await navigator.clipboard.writeText([draft.title, draft.subtitle, editor?.getText({ blockSeparator: '\n\n' })]
        .filter(Boolean).join('\n\n'));
      setCopiedDraft(draft);
    } catch {
      setActionError('Could not copy the draft. It is still open; select and copy the text manually before reloading.');
    }
  };
  const trash = async () => {
    setConfirmTrash(false);
    setChangingTrash(true);
    setActionError('');
    try { await onTrash?.(record); }
    catch (error) { setActionError(journalError(error, 'Could not send this entry to Trash.')); }
    finally { setChangingTrash(false); }
  };
  const field = <K extends keyof JournalDraft>(key: K, value: JournalDraft[K]) =>
    setDraft(current => ({ ...current, [key]: value }));
  const related = relatedModule(draft.content.attrs?.related);
  const folderName = folders.find(folder => folder.id === draft.folder_id)?.name ??
    (reviewPeriod && initial.revision === 0 ? 'Reflection & Review' : 'Unfiled');
  const status = readOnly ? 'In trash' : saving ? 'Saving…' : failure ? 'Not saved'
    : dirty ? 'Unsaved changes' : record.revision ? 'Saved' : 'New entry';
  const words = editor?.getText({ blockSeparator: '\n' }).match(/\S+/g)?.length ?? 0;
  const formatting = editor && (() => editor.chain().focus(undefined, { scrollIntoView: false }));

  return <WritingFocus actions={focusButton => <header className="journal-panel journal-editor-header">
    <div>
      <p className="journal-editor-context">Journal / {folderName}</p>
      <h2>{readOnly ? 'View entry' : record.revision ? 'Edit entry' : 'Write in Journal'}</h2>
    </div>
    <div className="journal-editor-actions">
      <button type="button" className="navigation-arrow" aria-label={backLabel} title={backLabel}
        disabled={saving || changingTrash} onClick={() => closeNavigates ? onClose() : confirmDiscard(warning, () => {
          if (dirty) onRecovery?.(record.id, null);
          onClose();
        })}><NavigationArrow /><span>{closeNavigates ? 'Review' : backLabel === 'Back to entries' ? 'Folder' : 'Journal'}</span></button>
      {focusButton}
      {!closeNavigates && reviewPeriod && <ReviewGuideButton period={reviewPeriod} />}
      {!readOnly && onTrash && <JournalDropdown icon label="Entry options">{close => <>
        <button type="button" disabled={changingTrash} onClick={() => { close(); setMoving(true); }}>Move to folder</button>
        {record.revision > 0 && <button type="button" disabled={dirty || saving || changingTrash}
          onClick={() => { close(); setConfirmTrash(true); }}>Send to trash</button>}
      </>}</JournalDropdown>}
    </div>
  </header>}>
    {failure && !failure.transient && <ErrorMessage message={failure.message}
      onRetry={failure.conflict ? undefined : () => setFailure(null)} />}
    {failure?.conflict && <div className="journal-row">
      <DetailPanel title="Compare Journal versions" trigger="Compare versions">
        {() => <JournalConflictPreview id={record.id} draft={draft} folders={folders} />}
      </DetailPanel>
      <button className="btn-secondary" type="button" disabled={reloading} onClick={() => void copyConflictDraft()}>Copy draft text</button>
      <button className="btn-secondary" type="button" disabled={reloading} onClick={reload}>Reload latest entry</button>
      {copiedDraft === draft && <span role="status">Draft text copied.</span>}
    </div>}
    {actionError && <ErrorMessage message={actionError} />}
    <div className="journal-editor-workspace">
    <div className="journal-editor-canvas">
    <section className="journal-panel journal-editor-writing" aria-label="Writing canvas">
    <div className="journal-editor-metadata">
      <label>Title<input maxLength={160} value={draft.title} readOnly={readOnly || changingTrash} onChange={event => field('title', event.target.value)} /></label>
      {!readOnly && editor && <DetailPanel title="Journal keyboard shortcuts" trigger="ⓘ" triggerLabel="Journal keyboard shortcuts">
        {() => <p>Use Tab to indent or Shift+Tab to outdent. In a table, Tab moves between cells.
          Press Escape, then Tab or Shift+Tab, to leave the editor.</p>}
      </DetailPanel>}
    </div>
    {!readOnly && <span className="visually-hidden" id={tabHelpId}>Press Escape, then Tab or Shift+Tab, to leave the editor.</span>}
    {!readOnly && editor && formatting && <div ref={toolbarRef} className="journal-toolbar" role="group" aria-label="Text formatting">
      <select aria-label="Heading style" value={headingStyles.find(([level]) => level !== 0 && editor.isActive('heading', { level }))?.[0] ?? 0}
        disabled={changingTrash || (!editor.can().setHeading({ level: 1 }) && !editor.isActive('heading'))} onChange={event => {
          const style = headingStyles.find(([level]) => String(level) === event.target.value);
          if (!style) return;
          const chain = formatting();
          if (style[0] === 0) chain.setParagraph().run();
          else chain.setHeading({ level: style[0] }).run();
        }}>
        {headingStyles.map(([level, label]) => <option key={level} value={level}>{label}</option>)}
      </select>
      <select className="journal-font-picker" aria-label="Font family" title="Font family" value="" disabled={changingTrash}
        onChange={event => {
          const font = event.target.value;
          if (font === 'default') formatting().unsetMark('fontFamily').run();
          else if (isWritingFont(font)) formatting().setMark('fontFamily', { font }).run();
        }}>
        <option value="">Font</option>
        <option value="default">Default font</option>
        {Object.entries(writingFonts).map(([font, label]) => <option key={font} value={font}>{label}</option>)}
      </select>
      <select aria-label="Font size" title="Font size" value="" disabled={changingTrash}
        onChange={event => {
          const points = Number(event.target.value);
          if (event.target.value === 'default') formatting().unsetMark('fontSize').run();
          else if (isWritingSize(points)) formatting().setMark('fontSize', { points }).run();
        }}>
        <option value="">Size</option><option value="default">Default size</option>
        {writingSizes.map(size => <option key={size} value={size}>{size} pt</option>)}
      </select>
      {[
        { label: 'Bold', icon: <b>B</b>, active: editor.isActive('bold'), apply: () => formatting().toggleBold().run() },
        { label: 'Italic', icon: <i>I</i>, active: editor.isActive('italic'), apply: () => formatting().toggleItalic().run() },
        { label: 'Strikethrough', icon: <s>S</s>, active: editor.isActive('strike'), disabled: editor.state.selection.empty || !editor.can().toggleStrike(),
          apply: () => formatting().toggleStrike().run() },
        { label: 'Bullets', icon: '•≡', active: editor.isActive('bulletList'), apply: () => formatting().toggleBulletList().run() },
        { label: 'Numbering', icon: '1≡', active: editor.isActive('orderedList'), apply: () => formatting().toggleOrderedList().run() },
        { label: 'Checklist', icon: '☑', active: editor.isActive('taskList'), apply: () => formatting().toggleTaskList().run() },
        { label: 'Indent list item', icon: '⇥', disabled: !editor.can().sinkListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem'),
          apply: () => formatting().sinkListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem').run() },
        { label: 'Outdent list item', icon: '⇤', disabled: !editor.can().liftListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem'),
          apply: () => formatting().liftListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem').run() },
        ...writingAlignments.map(side => ({
          label: `Align ${side}`, icon: <WritingAlignIcon side={side} />, pictureAlignment: true,
          active: ((pictureAt === undefined
            ? editor.getAttributes(editor.isActive('heading') ? 'heading' : 'paragraph').textAlign
            : editor.state.doc.nodeAt(pictureAt)?.attrs.textAlign) ?? 'left') === side,
          apply: () => {
            const textAlign = isWritingAlignment(side) ? side : null;
            if (pictureAt !== undefined) {
              changePicture({ textAlign });
              editor.view.focus();
              return;
            }
            formatting().updateAttributes('paragraph', { textAlign }).updateAttributes('heading', { textAlign }).run();
          },
        })),
        { label: 'Undo', icon: '↶', disabled: !editor.can().undo(), apply: () => formatting().undo().run() },
        { label: 'Redo', icon: '↷', disabled: !editor.can().redo(), apply: () => formatting().redo().run() },
      ].map(({ label, icon, active, apply, disabled, pictureAlignment }: FormatButton) => <button key={label} type="button" className="btn-secondary journal-format-icon"
        data-picture-alignment={pictureAlignment}
        aria-label={label} title={label} aria-pressed={active} disabled={disabled || changingTrash} onClick={apply}>
        <span aria-hidden="true">{icon}</span>
      </button>)}
      <select className="journal-symbol-picker" aria-label="Insert symbol" title="Insert symbol" value="" disabled={changingTrash} onChange={event => {
        if (event.target.value) formatting().insertContent({ type: 'text', text: event.target.value }).run();
      }}>
        <option value="">Ω</option>
        {symbols.map(symbol => <option key={symbol}>{symbol}</option>)}
      </select>
      <JournalDropdown label="Colors">{close => <div className="journal-color-options">
        {([['ink', 'Text color'], ['highlight', 'Text highlight'], ['paper', 'Page background']] as const).map(([type, label]) =>
          <label key={type}>{label}<select disabled={changingTrash}
            value={(type === 'paper' ? readColor(draft.content.attrs?.paper) : readColor(editor.getAttributes(type).color)) ?? ''}
            onChange={event => {
              const color = readColor(event.target.value);
              if (type === 'paper') setDraft(current => ({ ...current, content: withMetadata(current.content, { ...current.content.attrs, paper: color }) }));
              else {
                close();
                const chain = formatting();
                if (color) chain.setMark(type, { color }).run();
                else chain.unsetMark(type).run();
              }
            }}>
            <option value="">{type === 'highlight' ? 'None' : 'Default'}</option>
            {Object.entries(colorGroups).map(([group, palette]) => <optgroup key={group} label={group}>
              {Object.entries(palette).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </optgroup>)}
          </select></label>)}
      </div>}</JournalDropdown>
      <WritingInserts disabled={changingTrash}
        remember={() => editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ')}
        insertMedia={media => {
          const { $to } = editor.state.selection;
          const boundary = $to.depth ? $to.after(1) : $to.pos;
          formatting().insertContentAt(boundary, [{ type: 'writingImage', attrs: media }, { type: 'paragraph' }]).run();
        }}
        insertLink={({ href, label }) => {
          const { from, to } = editor.state.selection;
          if (from !== to && editor.state.doc.textBetween(from, to, ' ') === label) {
            formatting().setMark('writingLink', { href }).run();
          } else formatting().insertContent({ type: 'text', text: label, marks: [{ type: 'writingLink', attrs: { href } }] }).run();
        }} />
      {!editor.isActive('table') ? <button className="btn-secondary journal-format-icon" type="button"
        aria-label="Insert table" title="Insert table" disabled={changingTrash}
        onClick={() => formatting().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}>
        <span aria-hidden="true">▦</span>
      </button>
        : <div className="journal-table-controls" role="group" aria-label="Table controls">{[
          { label: 'Add row', can: editor.can().addRowAfter(), apply: () => formatting().addRowAfter().run() },
          { label: 'Add column', can: editor.can().addColumnAfter(), apply: () => formatting().addColumnAfter().run() },
          { label: 'Delete row', can: editor.can().deleteRow(), apply: () => formatting().deleteRow().run() },
          { label: 'Delete column', can: editor.can().deleteColumn(), apply: () => formatting().deleteColumn().run() },
          { label: 'Delete table', can: editor.can().deleteTable(), apply: () => formatting().deleteTable().run() },
        ].map(({ label, can, apply }) => <button key={label} type="button" className="btn-secondary"
          disabled={!can || changingTrash} onClick={apply}>{label}</button>)}</div>}
    </div>}
    <WritingPages selector=".tiptap" placeCaret={(node, offset) => {
      if (!editor) return;
      const position = editor.view.posAtDOM(node, offset);
      editor.view.dispatch(editor.state.tr.setSelection(Selection.near(editor.state.doc.resolve(position))));
      editor.view.focus();
    }}>
      <EditorContent editor={editor} className="journal-body" data-journal-paper={readColor(draft.content.attrs?.paper)} />
      <PictureTools image={pictureNode instanceof HTMLImageElement ? pictureNode : null} formattingToolbar={toolbarRef} onChange={changePicture}
        onClose={() => setHiddenPicture(pictureAt)} onRemove={() => {
          if (editor && pictureAt !== undefined) editor.chain().focus().deleteRange({ from: pictureAt, to: pictureAt + 1 }).run();
        }} />
    </WritingPages>
    <div className="journal-editor-footer">
      <span className="journal-save-status"><span role="status">{status}</span>
        {failure?.transient && !saving && <>
          <ShortHelp term="saving">Retrying automatically.</ShortHelp>
          <button type="button" className="journal-retry" aria-label="Retry saving now" title="Retry saving now"
            onClick={() => void save()}><span aria-hidden="true">↻</span></button>
        </>}</span>
      <span>{words} {words === 1 ? 'word' : 'words'}</span>
    </div>
    </section>
    <aside className="journal-panel journal-editor-details" aria-labelledby={detailsId}>
      <h2 id={detailsId}>Entry details</h2>
      <div className="journal-fields">
        <label>Entry type<select disabled={readOnly || changingTrash} value={draft.kind}
          onChange={event => field('kind', event.target.value as JournalDraft['kind'])}>
          {Object.entries(journalKinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Subtitle<input maxLength={240} value={draft.subtitle} readOnly={readOnly || changingTrash} onChange={event => field('subtitle', event.target.value)} /></label>
        {!readOnly && <label>Related module (optional) <select value={related ?? ''} disabled={changingTrash}
          onChange={event => {
            const value = event.target.value;
            setDraft(current => ({ ...current, content: withMetadata(current.content, { ...current.content.attrs, related: value }) }));
          }}>
          <option value="">None</option>{Object.entries(relatedModules).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>}
        {related && <Link to={`/dashboard/${related}`}>Open {relatedModules[related]}</Link>}
        <p className="journal-date">Folder: {folderName}</p>
        {!readOnly && draft.kind !== 'note' && editor?.isEmpty && <p className="journal-date">Optional prompt: {prompts[draft.kind]}</p>}
        {record.revision > 0 && <p className="journal-date">Created <time dateTime={record.created_at}>
          {format(new Date(record.created_at), 'MMM d, yyyy')}</time></p>}
      </div>
    </aside>
    </div>
    </div>
    {moving && <JournalMoveDialog currentFolder={draft.folder_id} folders={folders} onClose={() => setMoving(false)}
      onMove={target => field('folder_id', target)} />}
    {confirmTrash && <ConfirmationDialog title="Send entry to trash?"
      consequence="You can restore this entry from Trash." confirmLabel="Send to trash"
      onCancel={() => setConfirmTrash(false)} onConfirm={() => { void trash(); }} />}
  </WritingFocus>;
}
