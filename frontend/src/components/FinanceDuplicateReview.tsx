import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { financeErrorMessage, financeMoney } from '../utils/finance';
import DetailPanel from './DetailPanel';

type Match = { id: string; description: string | null; category: string; amount: string; currency: string;
  transaction_date: string; bank_identified: boolean };

function Review({ id, excluded, close, onChange }: { id: string; excluded: boolean; close: () => void; onChange: () => void }) {
  const [keepId, setKeepId] = useState('');
  const [checked, setChecked] = useState(false);
  const matches = useQuery({
    queryKey: ['transaction-duplicate-candidates', id], enabled: !excluded, staleTime: 0,
    queryFn: async ({ signal }) => (await api.get<Match[]>(`/transactions/${id}/report-duplicates`, { signal })).data,
  });
  const save = useMutation({
    mutationFn: () => excluded ? api.delete(`/transactions/${id}/report-duplicate`)
      : api.put(`/transactions/${id}/report-duplicate`, { keep_id: keepId, source_checked: checked }),
    onSuccess: () => { onChange(); close(); },
  });
  const candidates = Array.isArray(matches.data) ? matches.data : [];
  return <>
    {excluded ? <p>Include this transaction in reports again. Its ledger entry and account balance will not change.</p> : <>
      <p>Matches share an account, date, currency and amount. Compare both records against your statement or receipt.
        Same-amount payments may be separate transactions.</p>
      {matches.isPending && <p role="status">Checking for matches…</p>}
      {matches.isError && <p role="alert">{financeErrorMessage(matches.error)}</p>}
      {matches.isSuccess && !candidates.length && <p>No eligible match found. Both entries remain in reports.</p>}
      {!!candidates.length && <>
        <label className="form-group">Transaction to keep in reports
          <select value={keepId} onChange={event => { setKeepId(event.target.value); setChecked(false); }}>
            <option value="">Choose transaction</option>
            {candidates.map(row => <option key={row.id} value={row.id}>
              {row.transaction_date} · {row.description || row.category} · {financeMoney(row.currency, row.amount)}
              {row.bank_identified ? ' · Bank transaction ID recorded' : ''} · {row.id.slice(0, 8)}
            </option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={checked} disabled={!keepId} onChange={event => setChecked(event.target.checked)} />
          {' '}I checked the source and confirmed these are the same payment.</label>
      </>}
    </>}
    {save.isError && <p role="alert">{financeErrorMessage(save.error)}</p>}
    <button className="btn-primary" type="button" disabled={save.isPending ||
      (!excluded && (!checked || !candidates.some(row => row.id === keepId)))}
      onClick={() => save.mutate()}>{excluded ? 'Restore to reports' : 'Exclude from reports'}</button>
  </>;
}

export default function FinanceDuplicateReview({ id, title, excluded, onChange }: {
  id: string; title: string; excluded: boolean; onChange: () => void;
}) {
  return <DetailPanel title={`${excluded ? 'Restore to reports' : 'Review possible duplicate'}: ${title}`}
    trigger={excluded ? 'Undo reporting exclusion' : 'Review possible duplicate'} centered>
    {close => <Review id={id} excluded={excluded} close={close} onChange={onChange} />}
  </DetailPanel>;
}
