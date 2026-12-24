import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import api from '../services/api';
import ErrorMessage from './ErrorMessage';

type FileOption = { id: string; file_name: string; folder_name?: string | null };
export const documentAttachmentKeys = [['document-checklist'], ['uploaded-documents'], ['linkable-immigration-files']] as const;

export default function ImmigrationAttachment({ item, privateFiles, close }: {
  item: { id: string; document_name: string; required_for_stage: string | null };
  privateFiles: FileOption[]; close: () => void;
}) {
  const client = useQueryClient();
  const [source, setSource] = useState<'documents' | 'private' | 'upload'>('documents');
  const [selected, setSelected] = useState('');
  const [file, setFile] = useState<File>();
  const [uploaded, setUploaded] = useState<string>();
  const [expiry, setExpiry] = useState('');
  const [resolution, setResolution] = useState('');
  const [permission, setPermission] = useState(false);
  const files = useQuery({
    queryKey: ['linkable-immigration-files'],
    queryFn: ({ signal }) => api.get<FileOption[]>('/documents/linkable-files', { signal }).then(response => response.data),
    enabled: source === 'documents',
  });
  const attach = useMutation({
    mutationFn: async (resolvedDate?: string) => {
      let id = source === 'upload' ? uploaded : selected;
      if (source === 'upload' && !id && file) {
        const data = new FormData();
        data.set('file', file);
        data.set('document_type', item.document_name);
        if (item.required_for_stage) data.set('linked_stage', item.required_for_stage);
        if (expiry) data.set('expiry_date', expiry);
        const { data: saved } = await api.post<{ id: string }>('/uploaded-documents', data);
        id = saved.id;
        setUploaded(id);
        void client.invalidateQueries({ queryKey: ['uploaded-documents'] });
      }
      await api.put(`/document-checklist/${item.id}/attachment`, {
        source: source === 'documents' ? 'documents' : 'private', file_id: id,
        permission: 'confirmed', expiry_date: resolvedDate,
      });
    },
    onSuccess: async () => {
      await Promise.all(documentAttachmentKeys.map(queryKey => client.invalidateQueries({ queryKey })));
      close();
    },
    onError: () => setResolution(''),
  });
  const failure = isAxiosError<{ error?: string; dates?: string[] }>(attach.error) ? attach.error.response?.data : undefined;
  const dates = failure?.dates;
  const options = source === 'documents' ? files.data : privateFiles;
  return <form className="immigration-form" onSubmit={event => {
    event.preventDefault();
    if (permission && !attach.isPending && (source === 'upload' ? file || uploaded : selected) && (!dates || dates.includes(resolution))) {
      attach.mutate(dates ? resolution : undefined);
    }
  }}>
    <h3>Attach to {item.document_name}</h3>
    <fieldset disabled={attach.isPending}>
      <label>File source <select autoFocus value={source} disabled={!!uploaded} onChange={event => {
        const value = event.target.value;
        if (value === 'documents' || value === 'private' || value === 'upload') setSource(value);
        setSelected(''); setExpiry(''); setPermission(false); attach.reset();
      }}>
        <option value="documents">Choose from Documents</option>
        <option value="private">Choose a private case file</option>
        <option value="upload">Upload new private file</option>
      </select></label>
      {source === 'documents' && files.isPending && <p role="status">Loading files…</p>}
      {source === 'documents' && files.isError && <ErrorMessage message="Could not load eligible files." onRetry={() => void files.refetch()} />}
      {source === 'upload' ? uploaded ? <p>File uploaded privately. Finish attaching it below.</p> :
        <label>File <input required type="file" onChange={event => setFile(event.target.files?.[0])} /></label>
        : <label>File <select required value={selected} onChange={event => {
          setSelected(event.target.value); setExpiry(''); attach.reset();
        }}>
          <option value="">Choose a file</option>
          {options?.map(option => <option key={option.id} value={option.id}>
            {option.file_name}{option.folder_name ? ` · ${option.folder_name}` : ''}
          </option>)}
        </select></label>}
      {dates ? <label>Which expiry should this document use?
        <select required value={resolution} onChange={event => setResolution(event.target.value)}>
          <option value="">Choose the authoritative expiry</option>
          {dates.map((date, index) => <option key={date} value={date}>{date} ({index ? 'file' : 'checklist'})</option>)}
        </select>
      </label> : source === 'upload' && !uploaded && <label>File expiry <input type="date" value={expiry}
        onChange={event => setExpiry(event.target.value)} /></label>}
      <label><input required type="checkbox" checked={permission} onChange={event => setPermission(event.target.checked)} />{' '}
        I confirm this file can be used in this Immigration checklist. Private files stay in Immigration.</label>
    </fieldset>
    {attach.isError && <p role="alert">{failure?.error ?? 'Could not attach the file. Try again.'}</p>}
    <div className="daily-actions">
      <button className="btn-primary" disabled={attach.isPending}>{attach.isPending ? 'Attaching…' : 'Attach file'}</button>
      <button type="button" className="btn-secondary" disabled={attach.isPending} onClick={close}>Cancel</button>
    </div>
  </form>;
}
