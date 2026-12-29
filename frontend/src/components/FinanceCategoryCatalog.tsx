import { useState } from 'react';
import { useAuthStore } from '../context/AuthContext';
import { financeCategoryKinds, financeCategoryLabels, type FinanceCategoryKind } from '../data/budgetCategories';
import { useAddFinanceCategory, useFinanceCategories } from '../hooks/useFinanceCategories';
import { financeErrorMessage } from '../utils/finance';
import DetailPanel from './DetailPanel';
import FinanceLayoutToggle from './FinanceLayoutToggle';

export function FinanceCategoryOptions({ labels, value, placeholder = 'Choose category' }: { labels: string[]; value?: string; placeholder?: string }) {
  return <>
    <option value="">{placeholder}</option>
    {value && !labels.includes(value) && <option value={value}>{value} (saved)</option>}
    {labels.map(label => <option key={label}>{label}</option>)}
  </>;
}

export function AddFinanceCategory({ kind, onAdded, trigger = 'Add category' }: {
  kind: FinanceCategoryKind; onAdded?: (label: string) => void; trigger?: string;
}) {
  const [label, setLabel] = useState('');
  const add = useAddFinanceCategory(onAdded);
  return <DetailPanel title={`Add ${financeCategoryLabels[kind].toLowerCase()} category`} trigger={trigger}
    onOpen={() => { setLabel(''); add.reset(); }} centered>
    {close => {
      const submit = () => { if (label.trim() && !add.isPending) add.mutate({ kind, label }, { onSuccess: close }); };
      return <>
        <p>Available in every Finance dropdown for this type.</p>
        <label className="form-group">Category name
          <input value={label} maxLength={100} onChange={event => setLabel(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); submit(); } }} />
        </label>
        {add.isError && <p role="alert">{financeErrorMessage(add.error)}</p>}
        <button type="button" className="btn-primary" onClick={submit} disabled={!label.trim() || add.isPending}>Save category</button>
      </>;
    }}
  </DetailPanel>;
}

export default function FinanceCategoryCatalog() {
  const { catalog, categories } = useFinanceCategories();
  const [kind, setKind] = useState<FinanceCategoryKind>('expense');
  const owner = useAuthStore(state => state.user?.id);
  const key = `lifeos-finance-category-grid:${owner}`;
  const [grid, setGrid] = useState(() => {
    try { return localStorage.getItem(key) === 'true'; } catch { return false; }
  });
  return <section className="financial-card">
    <h2>Category catalog</h2>
    <p>Built-in categories are fixed. Add a custom category to use it across Finance for the same entry type.</p>
    <div className="finance-actions">
      <label>Category type <select value={kind} onChange={event => setKind(event.target.value as FinanceCategoryKind)}>
        {financeCategoryKinds.map(item => <option key={item} value={item}>{financeCategoryLabels[item]}</option>)}
      </select></label>
      <AddFinanceCategory kind={kind} />
      <FinanceLayoutToggle grid={grid} onToggle={() => {
        setGrid(!grid);
        try { localStorage.setItem(key, String(!grid)); } catch { /* Layout still works for this visit. */ }
      }} />
    </div>
    {catalog.isError && <p role="status">Could not load custom categories. <button type="button" onClick={() => void catalog.refetch()}>Retry</button></p>}
    <ul className="dashboard-card-list finance-category-catalog" data-grid={grid} role="list">
      {categories(kind).map(row => <li key={row.label}><strong>{row.label}</strong> <small>{row.custom ? 'Custom' : 'Built-in'}</small></li>)}
    </ul>
  </section>;
}
