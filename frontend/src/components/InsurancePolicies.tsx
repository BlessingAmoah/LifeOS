import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
import EmptyState from './EmptyState';
import CardActions from './CardActions';
import ShortHelp from './ShortHelp';
import DetailPanel from './DetailPanel';
import { financialCurrencies, financeErrorMessage, financeMoney, refreshFinance } from '../utils/finance';
import {
  policyTypes, policyStatuses, premiumFrequencies, renewalNotice,
  type InsurancePolicy, type PolicyType, type PolicyStatus, type PremiumFrequency,
} from '../utils/insurance';
import './InsurancePolicies.css';

interface PolicyForm {
  name: string;
  policy_type: PolicyType;
  insurer_name: string;
  policy_suffix: string;
  currency: string;
  premium_amount: string;
  premium_frequency: PremiumFrequency | '';
  coverage_amount: string;
  cash_value: string;
  cash_value_as_of: string;
  start_date: string;
  end_date: string;
  renewal_date: string;
  status: PolicyStatus;
  notes: string;
}
const newForm = (): PolicyForm => ({
  name: '', policy_type: 'life', insurer_name: '', policy_suffix: '', currency: 'USD',
  premium_amount: '', premium_frequency: '', coverage_amount: '', cash_value: '', cash_value_as_of: '', start_date: '',
  end_date: '', renewal_date: '', status: 'active', notes: '',
});

const policyPremium = (policy: InsurancePolicy) => policy.premium_amount === null ? 'Not recorded'
  : `${financeMoney(policy.currency, policy.premium_amount)} / ${premiumFrequencies.find(([value]) => value === policy.premium_frequency)?.[1] ?? 'frequency not recorded'}`;
const policyStatus = (policy: InsurancePolicy) => policy.is_archived ? 'Archived'
  : policyStatuses.find(([value]) => value === policy.status)?.[1];
const policyType = (policy: InsurancePolicy) => policyTypes.find(([value]) => value === policy.policy_type)?.[1];
const wideInsurance = '(min-width: 1100px)';

export function InsurancePolicyAmounts({ policy }: { policy: InsurancePolicy }) {
  const { currency } = policy;
  return <>
    <div><dt>Premium</dt><dd>{policy.premium_amount === null ? 'N/A (not recorded)' : `${currency} ${policy.premium_amount} / ${premiumFrequencies.find(([value]) => value === policy.premium_frequency)?.[1]}`}</dd></div>
    <div><dt>Coverage amount</dt><dd>{policy.coverage_amount === null ? 'N/A (not recorded)' : `${currency} ${policy.coverage_amount}`}</dd></div>
    {policy.policy_type === 'life' && <div><dt>Cash value</dt><dd>
      {financeMoney(currency, policy.cash_value ?? null, 'Not recorded')}
      {policy.cash_value_as_of && <> · <time dateTime={policy.cash_value_as_of}>{policy.cash_value_as_of}</time>
        {policy.is_archived || policy.status !== 'active' ? ' · Not counted' : ' · Counts toward Live Net Worth'}</>}
    </dd></div>}
  </>;
}

export default function InsurancePolicies() {
  const client = useQueryClient();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<PolicyType | 'all'>('all');
  const [filterStatus, setFilterStatus] = useState<PolicyStatus | 'all'>('all');
  const [editing, setEditing] = useState<InsurancePolicy | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(newForm);
  const [notice, setNotice] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wide, setWide] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const panelFocus = useRef<HTMLButtonElement>(null);
  const selectionTrigger = useRef<HTMLButtonElement | null>(null);
  const policyName = useRef<HTMLInputElement>(null);
  const policies = useQuery<InsurancePolicy[]>({
    queryKey: ['insurance-policies', includeArchived, filterType, filterStatus],
    queryFn: () => {
      const params = new URLSearchParams({ include_archived: String(includeArchived) });
      if (filterType !== 'all') params.set('policy_type', filterType);
      if (filterStatus !== 'all') params.set('status', filterStatus);
      return api.get(`/insurance-policies?${params}`).then(response => response.data);
    },
  });
  const searchTerm = search.trim().toLocaleLowerCase();
  const visible = (policies.data ?? []).filter(policy =>
    `${policy.name} ${policy.insurer_name} ${policyType(policy)}`.toLocaleLowerCase().includes(searchTerm));
  const selected = visible.find(policy => policy.id === selectedId);
  const now = new Date();
  const highlightedRenewal = visible.filter(policy => policy.renewal_date && !policy.is_archived
    && Number.isFinite(Date.parse(policy.renewal_date)) && renewalNotice(policy, now))
    .sort((a, b) => a.renewal_date!.localeCompare(b.renewal_date!))[0];

  useEffect(() => {
    const media = window.matchMedia(wideInsurance);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const visibleSelectionId = selected?.id;
  useEffect(() => {
    if (!visibleSelectionId) return;
    if (wide) panelFocus.current?.focus();
    else if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [visibleSelectionId, wide]);
  useEffect(() => {
    if (showForm) policyName.current?.focus();
  }, [showForm, editing]);
  const closeDetails = (restoreFocus = true) => {
    dialog.current?.close();
    setSelectedId(null);
    if (restoreFocus) selectionTrigger.current?.focus();
  };
  const openDetails = (policy: InsurancePolicy, trigger: HTMLButtonElement) => {
    selectionTrigger.current = trigger;
    if (policy.id === selectedId) panelFocus.current?.focus();
    else setSelectedId(policy.id);
  };
  const refresh = () => { void refreshFinance(client, 'insurance'); };
  const save = useMutation({
    mutationFn: () => {
      const metadata = {
        ...form, policy_suffix: form.policy_suffix || null,
        premium_amount: form.premium_amount || null, premium_frequency: form.premium_frequency || null,
        coverage_amount: form.coverage_amount || null, start_date: form.start_date || null,
        cash_value: form.policy_type === 'life' ? form.cash_value || null : null,
        cash_value_as_of: form.policy_type === 'life' ? form.cash_value_as_of || null : null,
        end_date: form.end_date || null, renewal_date: form.renewal_date || null, notes: form.notes.trim() || null,
      };
      return editing ? api.put(`/insurance-policies/${editing.id}`, metadata) : api.post('/insurance-policies', metadata);
    },
    onSuccess: () => { refresh(); setShowForm(false); setEditing(null); setNotice('Policy saved.'); },
  });
  const archive = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      api.patch(`/insurance-policies/${id}`, { is_archived: archived }),
    onSuccess: (_, variables) => { refresh(); setNotice(variables.archived ? 'Policy archived. Its details are preserved.' : 'Policy restored.'); },
  });
  const openForm = (policy: InsurancePolicy | null) => {
    if (selectedId) closeDetails(false);
    save.reset();
    setNotice('');
    setEditing(policy);
    setForm(policy ? {
      name: policy.name, policy_type: policy.policy_type, insurer_name: policy.insurer_name,
      policy_suffix: policy.policy_suffix ?? '', currency: policy.currency,
      premium_amount: policy.premium_amount ?? '', premium_frequency: policy.premium_frequency ?? '',
      coverage_amount: policy.coverage_amount ?? '', start_date: policy.start_date ?? '',
      cash_value: policy.cash_value ?? '', cash_value_as_of: policy.cash_value_as_of ?? '',
      end_date: policy.end_date ?? '', renewal_date: policy.renewal_date ?? '', status: policy.status, notes: policy.notes ?? '',
    } : newForm());
    setShowForm(true);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(); };
  const details = selected && <>
    <div className="insurance-detail-heading">
      <div><h3 id="insurance-policy-detail-heading">{selected.name}</h3><p>{selected.insurer_name}</p></div>
      <button type="button" className="btn-secondary" ref={panelFocus} aria-label="Close policy details"
        onClick={() => closeDetails()}>Close</button>
    </div>
    <p>{policyType(selected)} · Recorded status: <strong>{policyStatus(selected)}</strong></p>
    {renewalNotice(selected, now) && <p className="insurance-renewal">{renewalNotice(selected, now)}</p>}
    {!selected.is_archived && selected.status === 'active' && selected.end_date && selected.end_date < now.toISOString().slice(0, 10) &&
      <p className="insurance-renewal">Coverage end date has passed. Review the recorded status.</p>}
    <dl className="insurance-details">
      <div><dt>Insurer</dt><dd>{selected.insurer_name}</dd></div>
      <InsurancePolicyAmounts policy={selected} />
      <div><dt>Policy reference</dt><dd>{selected.policy_suffix ? `Ending in ${selected.policy_suffix}` : 'Not recorded'}</dd></div>
      <div><dt>Coverage starts</dt><dd>{selected.start_date ?? 'Not recorded'}</dd></div>
      <div><dt>Coverage ends</dt><dd>{selected.end_date ?? 'Not recorded'}</dd></div>
      <div><dt>Renewal date</dt><dd>{selected.renewal_date ?? 'Not recorded'}</dd></div>
    </dl>
    {selected.notes && <p className="insurance-notes">{selected.notes}</p>}
    {!selected.is_archived && <button type="button" className="btn-primary" disabled={save.isPending || archive.isPending}
      onClick={() => openForm(selected)}>Edit policy</button>}
  </>;

  return (
    <section className="insurance-policies" aria-label="Manual insurance policies">
      <div className="budget-workspace-heading">
        <div className="finance-overview-title"><h2>Insurance</h2><p className="finance-muted">Track recorded coverage, premiums, and renewal dates.</p></div>
        <button type="button" className="btn-primary" disabled={save.isPending || archive.isPending} onClick={() => openForm(null)}>Add Policy</button>
      </div>
      <div className="section-help">
        <p>Manual tracking · Coverage not verified · Renewal dates in UTC, no automatic alerts</p>
        <ShortHelp term="what insurance counts toward net worth">Only the cash value of active, unarchived life policies counts. A policy with $50,000 coverage and $2,000 cash value adds $2,000, not $50,000. Premiums do not count.</ShortHelp>
      </div>
      <p role="status">{notice}</p>
      {archive.error && <ErrorMessage message={financeErrorMessage(archive.error)} />}
      {showForm && (
        <form className="financial-form" onSubmit={submit}>
          <fieldset className="insurance-fieldset" disabled={save.isPending || archive.isPending}>
            <h3>{editing ? 'Edit Policy' : 'New Policy'}</h3>
            <div className="insurance-fields">
              <div className="form-group"><label htmlFor="policy-name">Policy nickname</label><input id="policy-name" ref={policyName} required maxLength={100} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></div>
              <div className="form-group"><label htmlFor="policy-type">Policy type</label><select id="policy-type" value={form.policy_type} onChange={event => setForm({ ...form, policy_type: event.target.value as PolicyType })}>{policyTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
              <div className="form-group"><label htmlFor="policy-insurer">Insurer name</label><input id="policy-insurer" required maxLength={100} value={form.insurer_name} onChange={event => setForm({ ...form, insurer_name: event.target.value })} /></div>
              <div className="form-group"><label htmlFor="policy-suffix">Last four reference characters (optional)</label><input id="policy-suffix" pattern="[A-Za-z0-9]{4}" maxLength={4} value={form.policy_suffix} onChange={event => setForm({ ...form, policy_suffix: event.target.value })} /><p>Only the last four letters/digits, not a full policy number.</p></div>
              <div className="form-group"><label htmlFor="policy-currency">Currency</label><select id="policy-currency" value={form.currency} onChange={event => setForm({ ...form, currency: event.target.value })}>{financialCurrencies.map(currency => <option key={currency} value={currency}>{currency === 'GHS' ? 'GHS - Ghanaian cedi' : currency}</option>)}</select><p>Labels the entered amounts. Changing currency does not convert them.</p></div>
              <div className="form-group"><label htmlFor="policy-status">Recorded status</label><select id="policy-status" value={form.status} onChange={event => setForm({ ...form, status: event.target.value as PolicyStatus })}>{policyStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
              <div className="form-group"><label htmlFor="policy-premium">Premium amount (optional)</label><input id="policy-premium" type="number" min="0" step="0.01" required={form.premium_frequency !== ''} value={form.premium_amount} onChange={event => setForm({ ...form, premium_amount: event.target.value })} /><p>Leave blank if unknown. Enter zero only for an actual zero premium.</p></div>
              <div className="form-group"><label htmlFor="policy-frequency">Premium frequency</label><select id="policy-frequency" required={form.premium_amount !== ''} value={form.premium_frequency} onChange={event => setForm({ ...form, premium_frequency: event.target.value as PremiumFrequency | '' })}><option value="">Not recorded</option>{premiumFrequencies.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
              <div className="form-group"><label htmlFor="policy-coverage">Coverage amount (optional)</label><input id="policy-coverage" type="number" min="0" step="0.01" value={form.coverage_amount} onChange={event => setForm({ ...form, coverage_amount: event.target.value })} /></div>
              {form.policy_type === 'life' && <>
                <div className="form-group">
                  <label htmlFor="policy-cash-value">Cash value (optional)</label>
                  <input id="policy-cash-value" aria-describedby="policy-cash-value-warning" type="number" min="0" step="0.01" required={form.cash_value_as_of !== ''} value={form.cash_value} onChange={event => setForm({ ...form, cash_value: event.target.value })} />
                  <p id="policy-cash-value-warning">Leave blank if already counted in Accounts.</p>
                  <DetailPanel title="Which policy value should I enter?" trigger="See cash value example">{() =>
                    <p>Example: If your statement shows a cash value of 10,000, a surrender value of 8,000 and a death benefit of 100,000, enter 10,000 in the policy currency. Surrender value is what you would receive if you canceled, and the death benefit is what the policy pays to beneficiaries.</p>
                  }</DetailPanel>
                </div>
                <div className="form-group">
                  <label htmlFor="policy-cash-date">Cash value as of</label>
                  <input id="policy-cash-date" type="date" max={new Date().toISOString().slice(0, 10)} required={form.cash_value !== ''} value={form.cash_value_as_of} onChange={event => setForm({ ...form, cash_value_as_of: event.target.value })} />
                </div>
              </>}
              <div className="form-group"><label htmlFor="policy-start">Coverage start date (optional)</label><input id="policy-start" type="date" value={form.start_date} onChange={event => setForm({ ...form, start_date: event.target.value })} /></div>
              <div className="form-group"><label htmlFor="policy-end">Coverage end date (optional)</label><input id="policy-end" type="date" min={form.start_date || undefined} value={form.end_date} onChange={event => setForm({ ...form, end_date: event.target.value })} /></div>
              <div className="form-group"><label htmlFor="policy-renewal">Renewal date (optional)</label><input id="policy-renewal" type="date" value={form.renewal_date} onChange={event => setForm({ ...form, renewal_date: event.target.value })} /></div>
            </div>
            <div className="form-group"><label htmlFor="policy-notes">Notes (optional)</label><textarea id="policy-notes" rows={3} maxLength={2000} value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} /><p>Do not enter medical information or beneficiary details.</p></div>
            {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
            <div className="insurance-actions"><button className="btn-primary">{save.isPending ? 'Saving...' : 'Save Policy'}</button><button type="button" className="btn-secondary" onClick={() => setShowForm(false)}>Cancel</button></div>
          </fieldset>
        </form>
      )}
      <div className="insurance-workspace" data-selected={!!selected && wide}>
        <div className="insurance-directory">
          {!policies.error && highlightedRenewal && <div className="insurance-renewal insurance-renewal-banner">
            <div><strong>{highlightedRenewal.name} · {renewalNotice(highlightedRenewal, now)}</strong>
              <p>Recorded renewal: <time dateTime={highlightedRenewal.renewal_date!}>{highlightedRenewal.renewal_date}</time></p></div>
            <button type="button" className="btn-secondary" onClick={event => openDetails(highlightedRenewal, event.currentTarget)}>View policy</button>
          </div>}
          <div className="insurance-filters">
            <label>Search policies<input type="search" value={search} onChange={event => { setSelectedId(null); setSearch(event.target.value); }} /></label>
            <label>Filter by policy type<select value={filterType} onChange={event => { setSelectedId(null); setFilterType(event.target.value as PolicyType | 'all'); }}><option value="all">All types</option>{policyTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>Filter by status<select value={filterStatus} onChange={event => { setSelectedId(null); setFilterStatus(event.target.value as PolicyStatus | 'all'); }}><option value="all">All statuses</option>{policyStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="insurance-archive-filter"><input type="checkbox" checked={includeArchived} onChange={event => { setSelectedId(null); setIncludeArchived(event.target.checked); }} /> Include archived policies</label>
          </div>
          {policies.isLoading ? <LoadingSpinner message="Loading insurance policies..." /> :
            policies.error ? <ErrorMessage message={financeErrorMessage(policies.error)} onRetry={() => { void policies.refetch(); }} /> :
          visible.length ? [...new Set(visible.map(policy => policy.currency))].map(currency => (
            <section key={currency} aria-label={`${currency} insurance policies`}>
              <h3>{currency} policies</h3>
              <table className="insurance-ledger">
                <thead><tr><th scope="col">Policy</th><th scope="col">Status</th><th scope="col">Premium</th><th scope="col">Renewal</th>
                  <th scope="col" aria-label="Actions" /></tr></thead>
                <tbody>{visible.filter(policy => policy.currency === currency).map(policy => (
                  <tr key={policy.id} data-selected={policy.id === selected?.id || undefined}>
                    <th scope="row"><button type="button" className="insurance-policy-trigger" aria-expanded={policy.id === selected?.id}
                      onClick={event => openDetails(policy, event.currentTarget)}><strong>{policy.name}</strong><small>{policy.insurer_name} · {policyType(policy)}</small></button></th>
                    <td><small className="insurance-mobile-label" aria-hidden="true">Status</small><span className="finance-badge" data-active={!policy.is_archived && policy.status === 'active'}>{policyStatus(policy)}</span></td>
                    <td><small className="insurance-mobile-label" aria-hidden="true">Premium</small><span>{policyPremium(policy)}</span></td>
                    <td><small className="insurance-mobile-label" aria-hidden="true">Renewal</small>{policy.renewal_date ? <time dateTime={policy.renewal_date}>{policy.renewal_date}</time> : 'Not recorded'}
                      {renewalNotice(policy, now) && <small>{renewalNotice(policy, now)}</small>}</td>
                    <td><CardActions name={policy.name}>{close => <>
                      <button type="button" className="btn-secondary" aria-label={`Edit ${policy.name}`}
                        disabled={policy.is_archived || save.isPending || archive.isPending}
                        onClick={() => { close(); openForm(policy); }}>Edit</button>
                      <button type="button" className="btn-secondary" aria-label={`${policy.is_archived ? 'Restore' : 'Archive'} ${policy.name}`}
                        disabled={save.isPending || archive.isPending}
                        onClick={() => {
                          close();
                          if (selectedId === policy.id) setSelectedId(null);
                          archive.mutate({ id: policy.id, archived: !policy.is_archived });
                        }}>
                        {policy.is_archived ? 'Restore' : 'Archive'}
                      </button>
                    </>}</CardActions></td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
          )) : <EmptyState title="No insurance policies found" message="Add a manually tracked policy or adjust the filters. Existing financial records are unchanged." />}
        </div>
        {selected && (wide
          ? <aside className="insurance-detail" aria-labelledby="insurance-policy-detail-heading" onKeyDown={event => {
            if (event.key === 'Escape') { event.stopPropagation(); closeDetails(); }
          }}>{details}</aside>
          : <dialog ref={dialog} className="insurance-detail" aria-labelledby="insurance-policy-detail-heading"
            onCancel={event => { event.preventDefault(); closeDetails(); }}>{details}</dialog>)}
      </div>
    </section>
  );
}
