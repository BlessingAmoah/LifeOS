import { useCallback, useEffect, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { isAxiosError } from 'axios';
import { journalApi, journalError, journalKinds, journalTitle, type JournalDraft, type JournalEntry, type JournalFolder, type JournalSummary } from '../api/journal';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import ConfirmationDialog from '../components/ConfirmationDialog';
import ErrorMessage from '../components/ErrorMessage';

const extensions = [StarterKit.configure({
  heading: { levels: [2, 3] },
  blockquote: false, code: false, codeBlock: false, horizontalRule: false,
  link: false, strike: false, underline: false,
}), TableKit.configure({ table: { renderWrapper: true } })];
const symbols = ['%', '$', '¢', '€', '£', '₵', '₦', '¥', '₹', '₩', '₽', '₱', '₫', '₺', '₴', '₿'];
const prompts = {
  diary: 'What happened today, and how did it feel?',
  reflection: 'What did I learn, and what would I do differently?',
  meditation: 'What did I notice during my practice today?',
};
const draftWarning = 'Leave this entry without saving the latest changes?';
const contentSize = (draft: JournalDraft) => new TextEncoder().encode(JSON.stringify(draft.content)).length;
const asDraft = ({ folder_id, kind, title, subtitle, content }: JournalEntry): JournalDraft =>
  ({ folder_id, kind, title, subtitle, content });

export default function JournalEditor({ initial, folders, onClose, onSaved, onTrash, onReload }: {
  initial: JournalEntry;
  folders: JournalFolder[];
  onClose: () => void;
  onSaved: () => void;
  onTrash: (entry: JournalSummary) => Promise<void>;
  onReload: (id: string) => Promise<void>;
}) {
  const [record, setRecord] = useState(initial);
  const [draft, setDraft] = useState(() => asDraft(initial));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ message: string; conflict: boolean } | null>(null);
  const [actionError, setActionError] = useState('');
  const [changingTrash, setChangingTrash] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [reloading, setReloading] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(asDraft(record));
  const readOnly = Boolean(record.trashed_at);
  const warning = dirty || saving ? draftWarning : null;
  const confirmDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(warning);
  const editor = useEditor({
    extensions, content: initial.content, editable: !readOnly,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { role: 'textbox', 'aria-label': 'Entry body', 'aria-multiline': 'true' } },
    onUpdate: ({ editor: current }) => setDraft(value => ({ ...value, content: current.getJSON() })),
  });
  useEffect(() => {
    editor?.setEditable(!readOnly && !changingTrash, false);
  }, [editor, readOnly, changingTrash]);

  const save = useCallback(async () => {
    if (contentSize(draft) > 80_000) {
      setFailure({ message: 'This entry is too long to save. Shorten it or split it into smaller entries.', conflict: false });
      return;
    }
    setSaving(true);
    try {
      const saved = await journalApi.save(record.id, record.revision, draft);
      setRecord({ ...saved, content: draft.content });
      setFailure(null);
      onSaved();
    } catch (error) {
      const conflict = isAxiosError<{ code?: string }>(error) && error.response?.data?.code === 'JOURNAL_REVISION_CONFLICT';
      setFailure({ conflict, message: journalError(error, 'Could not save your entry. Your draft is still open.') });
    } finally { setSaving(false); }
  }, [draft, record.id, record.revision, onSaved]);

  useEffect(() => {
    if (!dirty || saving || failure || readOnly) return;
    const timer = window.setTimeout(() => { void save(); }, 750);
    return () => window.clearTimeout(timer);
  }, [dirty, saving, failure, readOnly, save]);

  const reload = () => confirmDiscard(warning, () => {
    setReloading(true);
    setActionError('');
    void onReload(record.id).catch(() => setActionError('Could not reload the latest entry. Your draft is still open.'))
      .finally(() => setReloading(false));
  });
  const trash = async () => {
    setConfirmTrash(false);
    setChangingTrash(true);
    setActionError('');
    try { await onTrash(record); }
    catch (error) { setActionError(journalError(error, 'Could not send this entry to Trash.')); }
    finally { setChangingTrash(false); }
  };
  const field = <K extends keyof JournalDraft>(key: K, value: JournalDraft[K]) =>
    setDraft(current => ({ ...current, [key]: value }));

  return <>
    <div className="journal-row">
      <button type="button" className="btn-secondary" disabled={saving || changingTrash}
        onClick={() => confirmDiscard(warning, onClose)}>Back to entries</button>
      <p role="status">{readOnly ? 'In Trash' : failure ? 'Not saved' : saving ? 'Saving…'
        : dirty ? 'Unsaved changes' : record.revision ? 'Saved' : 'New entry'}</p>
    </div>
    <h2>{journalTitle(draft)}</h2>
    {record.revision > 0 && <p className="journal-date">Created <time dateTime={record.created_at}>
      {new Date(record.created_at).toLocaleDateString()}</time></p>}
    {failure && <ErrorMessage message={failure.message}
      onRetry={failure.conflict ? undefined : () => setFailure(null)} />}
    {failure?.conflict && <button className="btn-secondary" type="button" disabled={reloading} onClick={reload}>Reload latest entry</button>}
    {actionError && <ErrorMessage message={actionError} />}
    <div className="journal-fields">
      <label>Title<input maxLength={160} value={draft.title} readOnly={readOnly || changingTrash} onChange={event => field('title', event.target.value)} /></label>
      <label>Subtitle<input maxLength={240} value={draft.subtitle} readOnly={readOnly || changingTrash} onChange={event => field('subtitle', event.target.value)} /></label>
      <label>Entry type<select disabled={readOnly || changingTrash} value={draft.kind}
        onChange={event => field('kind', event.target.value as JournalDraft['kind'])}>
        {Object.entries(journalKinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label>Move to<select disabled={readOnly || changingTrash} value={draft.folder_id ?? ''}
        onChange={event => field('folder_id', event.target.value || null)}>
        <option value="">Unfiled</option>
        {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select></label>
    </div>
    {!readOnly && draft.kind !== 'note' && editor?.isEmpty && <p className="journal-date">Optional prompt: {prompts[draft.kind]}</p>}
    {!readOnly && editor && <div className="journal-toolbar" role="group" aria-label="Text formatting">
      {[
        { label: 'Bold', active: editor.isActive('bold'), apply: () => editor.chain().focus().toggleBold().run() },
        { label: 'Italic', active: editor.isActive('italic'), apply: () => editor.chain().focus().toggleItalic().run() },
        { label: 'Heading', active: editor.isActive('heading', { level: 2 }), apply: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
        { label: 'Subheading', active: editor.isActive('heading', { level: 3 }), apply: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
        { label: 'Bullets', active: editor.isActive('bulletList'), apply: () => editor.chain().focus().toggleBulletList().run() },
        { label: 'Numbering', active: editor.isActive('orderedList'), apply: () => editor.chain().focus().toggleOrderedList().run() },
        { label: 'Undo', disabled: !editor.can().undo(), apply: () => editor.chain().focus().undo().run() },
        { label: 'Redo', disabled: !editor.can().redo(), apply: () => editor.chain().focus().redo().run() },
      ].map(({ label, active, apply, disabled }) => <button key={label} type="button" className="btn-secondary"
        aria-pressed={active} disabled={disabled || changingTrash} onClick={apply}>{label}</button>)}
      <select aria-label="Insert symbol" value="" disabled={changingTrash} onChange={event => {
        if (event.target.value) editor.chain().focus().insertContent({ type: 'text', text: event.target.value }).run();
      }}>
        <option value="">Insert symbol</option>
        {symbols.map(symbol => <option key={symbol}>{symbol}</option>)}
      </select>
    </div>}
    {!readOnly && editor && <div className="journal-row" role="group" aria-label="Table controls">
      {!editor.isActive('table') ? <button className="btn-secondary" type="button" disabled={changingTrash}
        onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}>Insert table</button>
        : [
          { label: 'Add row', can: editor.can().addRowAfter(), apply: () => editor.chain().focus().addRowAfter().run() },
          { label: 'Add column', can: editor.can().addColumnAfter(), apply: () => editor.chain().focus().addColumnAfter().run() },
          { label: 'Delete row', can: editor.can().deleteRow(), apply: () => editor.chain().focus().deleteRow().run() },
          { label: 'Delete column', can: editor.can().deleteColumn(), apply: () => editor.chain().focus().deleteColumn().run() },
          { label: 'Delete table', can: editor.can().deleteTable(), apply: () => editor.chain().focus().deleteTable().run() },
        ].map(({ label, can, apply }) => <button key={label} type="button" className="btn-secondary"
          disabled={!can || changingTrash} onClick={apply}>{label}</button>)}
    </div>}
    <EditorContent editor={editor} className="journal-body" />
    {!readOnly && record.revision > 0 && <button type="button" className="btn-danger"
      disabled={dirty || saving || changingTrash} onClick={() => setConfirmTrash(true)}>Send to Trash</button>}
    {confirmTrash && <ConfirmationDialog title="Send entry to Trash?"
      consequence="You can restore this entry from Trash." confirmLabel="Send to Trash"
      onCancel={() => setConfirmTrash(false)} onConfirm={() => { void trash(); }} />}
  </>;
}
