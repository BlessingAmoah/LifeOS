import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import ConfirmButton from './ConfirmButton';

export type WorkspaceColumn = { id: string; name: string; values: Record<string, string> };
export const workspaceApi = '/budgets/workspace';

export function BudgetWorkspaceColumns({ scope, children, inline = false }: {
  scope: string; children: (columns: WorkspaceColumn[], tools: ReactNode) => ReactNode; inline?: boolean;
}) {
  const client = useQueryClient();
  const key = ['budget-workspace', 'columns', scope];
  const columns = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => (await api.get<WorkspaceColumn[]>(`${workspaceApi}/columns/${scope}`, { signal })).data,
  });
  const [name, setName] = useState('');
  const change = useMutation({
    mutationFn: ({ id, label }: { id?: string; label?: string }) => id
      ? api.delete(`${workspaceApi}/columns/${id}`)
      : api.post(`${workspaceApi}/columns/${scope}`, { name: label }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const fields = Array.isArray(columns.data) ? columns.data : [];
  const tools = <div className="budget-field-tools">
      <DetailPanel title="Extra columns" trigger="+ Column" triggerLabel="Add or manage Budget columns"
        onOpen={() => { setName(''); change.reset(); }}>
        {() => <>
          <p>Extra columns store text only. They do not change amounts or totals.</p>
          <form className="budget-tracker-form" onSubmit={event => {
            event.preventDefault();
            if (name.trim()) change.mutate({ label: name }, { onSuccess: () => setName('') });
          }}>
            <label>Column name<input required maxLength={40} value={name} onChange={event => setName(event.target.value)} /></label>
            <button className="btn-primary" disabled={change.isPending}>Add column</button>
          </form>
          {!!fields.length && <ul>{fields.map(field => <li key={field.id}>{field.name}{' '}
            <ConfirmButton className="btn-secondary" disabled={change.isPending} confirmationTitle={`Delete ${field.name}?`}
              consequence="Only the text in this extra column will be removed." confirmLabel="Delete column"
              onConfirm={() => change.mutate({ id: field.id })}>Remove {field.name}</ConfirmButton>
          </li>)}</ul>}
          {change.error && <ErrorMessage message={financeErrorMessage(change.error)} />}
        </>}
      </DetailPanel>
      {columns.error && <ErrorMessage message={financeErrorMessage(columns.error)} onRetry={() => void columns.refetch()} />}
    </div>;
  return <>
    {!inline && tools}
    {children(fields, tools)}
  </>;
}

function ColumnValue({ column, row, label }: { column: WorkspaceColumn; row: string; label: string }) {
  const client = useQueryClient();
  const saved = Object.prototype.hasOwnProperty.call(column.values, row) ? column.values[row] : '';
  const [value, setValue] = useState(saved);
  const save = useMutation({
    mutationFn: () => api.put(`${workspaceApi}/cells/${column.id}`, { row_key: row, value }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['budget-workspace', 'columns'] }),
  });
  return <DetailPanel title={`${column.name} · ${label}`} trigger={saved || 'Add text'} triggerLabel={`Edit ${column.name} for ${label}`}
    onOpen={() => { setValue(saved); save.reset(); }}>
    {close => <form className="budget-tracker-form" onSubmit={event => {
      event.preventDefault();
      save.mutate(undefined, { onSuccess: close });
    }}>
      <label>{column.name}<textarea maxLength={300} value={value} onChange={event => setValue(event.target.value)} /></label>
      <button className="btn-primary" disabled={save.isPending}>Save text</button>
      {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
    </form>}
  </DetailPanel>;
}

export const columnHeads = (columns: WorkspaceColumn[]) => columns.map(column => <th key={column.id} scope="col">{column.name}</th>);
export const columnCells = (columns: WorkspaceColumn[], row: string, label: string) =>
  columns.map(column => <td key={column.id} className="budget-custom-cell"><ColumnValue column={column} row={row} label={label} /></td>);
export const columnFields = (columns: WorkspaceColumn[], row: string, label: string) =>
  columns.map(column => <div key={column.id} className="budget-custom-cell">
    <span>{column.name}</span> <ColumnValue column={column} row={row} label={label} />
  </div>);
